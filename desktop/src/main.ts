import { app, BrowserWindow, dialog, ipcMain, safeStorage, shell } from "electron";
import type { IpcMainInvokeEvent } from "electron";
import fs from "node:fs/promises";
import { networkInterfaces } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getLanOrigins, getParticipantBaseUrl } from "./network.js";
import { DesktopServer } from "./server.js";
import { SettingsStore } from "./settings.js";
import type { DesktopStatus } from "./shared.js";

const dataDirectory = path.join(app.getPath("appData"), "AI Activity Planner");
app.setPath("userData", dataDirectory);

let mainWindow: BrowserWindow | null = null;
let server: DesktopServer | null = null;
let settings: SettingsStore;
let quitting = false;
let firewallPromptShown = false;

function getRuntimePaths() {
  if (app.isPackaged) {
    return {
      nodePath: path.join(process.resourcesPath, "runtime", "node.exe"),
      serverDirectory: path.join(process.resourcesPath, "server"),
      iconPath: path.join(process.resourcesPath, "icon.png"),
    };
  }
  return {
    nodePath: process.env.DESKTOP_NODE_PATH || "node",
    serverDirectory: process.env.DESKTOP_SERVER_DIR || path.join(process.cwd(), ".desktop-build", "server"),
    iconPath: path.join(process.cwd(), "desktop", "assets", "icon.png"),
  };
}

async function createConfiguredServer(lanEnabled: boolean, port: number): Promise<DesktopServer> {
  const apiKey = await settings.getApiKey();
  return new DesktopServer({
    nodePath: getRuntimePaths().nodePath,
    serverDirectory: getRuntimePaths().serverDirectory,
    preferredPort: port,
    hostname: lanEnabled ? "0.0.0.0" : "127.0.0.1",
    env: {
      DATABASE_PATH: path.join(dataDirectory, "data", "activity.db"),
      DEEPSEEK_API_KEY: apiKey ?? "",
      DEEPSEEK_MODEL: "deepseek-flash",
      DEEPSEEK_BASE_URL: "https://api.deepseek.com",
      RETENTION_AUTO_PURGE: "1",
      NODE_ENV: "production",
    },
  });
}

async function getStatus(): Promise<DesktopStatus> {
  if (!server) throw new Error("本地服务尚未启动");
  const state = await settings.getState();
  const lanOrigins = state.lanEnabled ? getLanOrigins(server.port, networkInterfaces()) : [];
  return {
    origin: server.origin,
    port: server.port,
    lanEnabled: state.lanEnabled,
    lanOrigins,
    participantBaseUrl: getParticipantBaseUrl({ port: server.port, lanEnabled: state.lanEnabled, interfaces: networkInterfaces() }),
    hasApiKey: state.hasApiKey,
    encryptionAvailable: await safeStorage.isAsyncEncryptionAvailable(),
    dataDirectory,
  };
}

async function restartServer(): Promise<DesktopStatus> {
  const state = await settings.getState();
  await server?.stop();
  const nextServer = await createConfiguredServer(state.lanEnabled, state.port);
  try {
    await nextServer.start();
    server = nextServer;
    if (server.port !== state.port) await settings.setPort(server.port);
    return getStatus();
  } catch (error) {
    await nextServer.stop();
    throw error;
  }
}

function isTrustedSender(event: IpcMainInvokeEvent): boolean {
  if (!mainWindow || event.sender !== mainWindow.webContents || !server) return false;
  try {
    if (!event.senderFrame) return false;
    return new URL(event.senderFrame.url).origin === server.origin;
  } catch {
    return false;
  }
}

function requireTrustedSender(event: IpcMainInvokeEvent): void {
  if (!isTrustedSender(event)) throw new Error("不受信任的桌面请求");
}

function pdfFileName(value: unknown): string {
  const base = path.basename(typeof value === "string" ? value : "").replace(/\.pdf$/i, "");
  const safe = base
    .replace(/[<>:"/\\|?*\u0000-\u001F]/g, "-")
    .replace(/^[. ]+/, "")
    .replace(/[. ]+$/, "")
    .slice(0, 80);
  return `${safe || "执行包"}.pdf`;
}

async function createWindow(): Promise<void> {
  if (mainWindow) {
    mainWindow.show();
    mainWindow.focus();
    return;
  }
  const status = await getStatus();
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 1000,
    minWidth: 1024,
    minHeight: 720,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: "#0b1020",
    icon: getRuntimePaths().iconPath,
    title: "AI 活动策划助手",
    webPreferences: {
      preload: fileURLToPath(new URL("./preload.cjs", import.meta.url)),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  mainWindow.once("ready-to-show", () => mainWindow?.show());
  mainWindow.on("closed", () => {
    mainWindow = null;
  });
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://")) void shell.openExternal(url);
    return { action: "deny" };
  });
  mainWindow.webContents.session.on("will-download", (_event, item) => {
    const filename = path.basename(item.getFilename());
    item.setSavePath(path.join(app.getPath("downloads"), filename));
  });
  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (new URL(url).origin !== status.origin) {
      event.preventDefault();
      if (url.startsWith("https://")) void shell.openExternal(url);
    }
  });
  await mainWindow.loadURL(`${status.origin}/`);
}

function registerIpc(): void {
  ipcMain.handle("desktop:get-status", (event) => {
    requireTrustedSender(event);
    return getStatus();
  });
  ipcMain.handle("desktop:save-api-key", async (event, apiKey: unknown) => {
    requireTrustedSender(event);
    if (typeof apiKey !== "string" || apiKey.length > 512) throw new Error("API Key 格式无效");
    await settings.setApiKey(apiKey);
    const status = await restartServer();
    return status;
  });
  ipcMain.handle("desktop:clear-api-key", async (event) => {
    requireTrustedSender(event);
    await settings.clearApiKey();
    return restartServer();
  });
  ipcMain.handle("desktop:set-lan-enabled", async (event, enabled: unknown) => {
    requireTrustedSender(event);
    if (typeof enabled !== "boolean") throw new Error("局域网开关参数无效");
    if (enabled && getLanOrigins(server?.port ?? 32145, networkInterfaces()).length === 0) {
      throw new Error("未检测到可用局域网地址，请连接网络后重试");
    }
    await settings.setLanEnabled(enabled);
    const status = await restartServer();
    if (enabled && !firewallPromptShown) {
      firewallPromptShown = true;
      await dialog.showMessageBox(mainWindow!, {
        type: "info",
        title: "允许局域网参与者",
        message: "本地服务已允许局域网访问",
        detail: "若手机无法打开参与者链接，请在 Windows 防火墙中允许本应用访问专用网络。参与者链接本身是访问凭证，请只发给活动参与者。",
      });
    }
    return status;
  });
  ipcMain.handle("desktop:get-participant-base-url", (event) => {
    requireTrustedSender(event);
    return getStatus().then((status) => status.participantBaseUrl);
  });
  ipcMain.handle("desktop:open-data-directory", async (event) => {
    requireTrustedSender(event);
    await fs.mkdir(dataDirectory, { recursive: true });
    await shell.openPath(dataDirectory);
  });
  ipcMain.handle("desktop:save-pdf", async (event, fileName: unknown) => {
    requireTrustedSender(event);
    const window = BrowserWindow.fromWebContents(event.sender);
    if (!window) throw new Error("桌面窗口不可用");

    const pdf = await window.webContents.printToPDF({ printBackground: true });
    const result = await dialog.showSaveDialog(window, {
      title: "另存执行包 PDF",
      defaultPath: pdfFileName(fileName),
      filters: [{ name: "PDF 文件", extensions: ["pdf"] }],
    });
    if (result.canceled || !result.filePath) return { saved: false };

    await fs.writeFile(result.filePath, pdf);
    return { saved: true, filePath: result.filePath };
  });
}

async function bootstrap(): Promise<void> {
  await app.whenReady();
  settings = new SettingsStore({
    directory: dataDirectory,
    crypto: {
      isAvailable: () => safeStorage.isAsyncEncryptionAvailable(),
      encrypt: (value) => safeStorage.encryptStringAsync(value),
      decrypt: async (value) => (await safeStorage.decryptStringAsync(value)).result,
    },
  });
  const state = await settings.getState();
  server = await createConfiguredServer(state.lanEnabled, state.port);
  await server.start();
  if (server.port !== state.port) await settings.setPort(server.port);
  registerIpc();
  await createWindow();
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (mainWindow) {
      mainWindow.show();
      mainWindow.focus();
    }
  });
  app.on("window-all-closed", () => app.quit());
  app.on("before-quit", (event) => {
    if (quitting) return;
    event.preventDefault();
    void (async () => {
      try {
        await server?.stop();
      } finally {
        quitting = true;
        app.quit();
      }
    })();
  });
  void bootstrap().catch((error: unknown) => {
    dialog.showErrorBox("AI 活动策划助手启动失败", error instanceof Error ? error.message : String(error));
    app.quit();
  });
}
