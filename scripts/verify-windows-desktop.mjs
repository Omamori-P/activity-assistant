import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const executable = process.env.DESKTOP_TEST_EXE;
const installer = process.env.DESKTOP_TEST_INSTALLER;
const uninstall = process.env.DESKTOP_TEST_UNINSTALL === "1";
const debugPort = 9333;
const servicePort = 32145;
const testKey = "sk-desktop-verification-only";
const outputDirectory = path.join(root, "evaluation", "windows-desktop");
const settingsPath = path.join(process.env.APPDATA, "AI Activity Planner", "settings.json");

assert(executable && fs.existsSync(executable), "DESKTOP_TEST_EXE must point to the installed app executable");
fs.mkdirSync(outputDirectory, { recursive: true });

let app = null;
let cdp = null;
const evidence = {
  startedAt: new Date().toISOString(),
  executable,
  installerHash: installer && fs.existsSync(installer) ? createHash("sha256").update(fs.readFileSync(installer)).digest("hex") : null,
  checks: [],
  browserLogs: [],
};

function record(name, details = {}) {
  evidence.checks.push({ name, ...details });
  console.log(`PASS ${name}${Object.keys(details).length ? ` ${JSON.stringify(details)}` : ""}`);
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitUntil(check, timeoutMs = 30_000, label = "condition") {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const value = await check();
      if (value) return value;
    } catch (error) {
      lastError = error;
    }
    await delay(200);
  }
  throw new Error(`Timeout waiting for ${label}${lastError ? `: ${lastError.message}` : ""}`);
}

function portOpen(port) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: "127.0.0.1", port });
    socket.setTimeout(500);
    socket.once("connect", () => { socket.destroy(); resolve(true); });
    socket.once("error", () => resolve(false));
    socket.once("timeout", () => { socket.destroy(); resolve(false); });
  });
}

async function healthy() {
  try {
    const response = await fetch(`http://127.0.0.1:${servicePort}/api/health`, { signal: AbortSignal.timeout(1000) });
    return response.ok ? response.json() : false;
  } catch {
    return false;
  }
}

function nodeServerPids() {
  const output = execFileSync("powershell", ["-NoProfile", "-Command", "Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Where-Object { $_.CommandLine -like '*server.js*' } | Select-Object -ExpandProperty ProcessId"], { encoding: "utf8" });
  return output.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).sort();
}

class Cdp {
  constructor(url) {
    this.url = url;
    this.socket = new WebSocket(url);
    this.id = 0;
    this.pending = new Map();
  }

  async open() {
    await new Promise((resolve, reject) => {
      this.socket.onopen = resolve;
      this.socket.onerror = reject;
    });
    this.socket.onmessage = (event) => {
      const message = JSON.parse(event.data);
      if (message.method === "Runtime.exceptionThrown") {
        evidence.browserLogs.push({ type: "exception", details: message.params.exceptionDetails });
      } else if (message.method === "Runtime.consoleAPICalled") {
        evidence.browserLogs.push({ type: message.params.type, args: message.params.args.map((arg) => arg.value ?? arg.description) });
      }
      if (!message.id || !this.pending.has(message.id)) return;
      const { resolve, reject } = this.pending.get(message.id);
      this.pending.delete(message.id);
      if (message.error) reject(new Error(JSON.stringify(message.error)));
      else resolve(message.result);
    };
    await this.send("Runtime.enable");
    await this.send("Page.enable");
  }

  send(method, params = {}) {
    const id = ++this.id;
    this.socket.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }));
  }

  async evaluate(expression, awaitPromise = false) {
    const response = await this.send("Runtime.evaluate", { expression, awaitPromise, returnByValue: true });
    if (response.exceptionDetails) throw new Error(response.exceptionDetails.text);
    return response.result.value;
  }

  async waitFor(expression, timeoutMs = 30_000) {
    return waitUntil(async () => {
      try { return await this.evaluate(expression, true); } catch { return false; }
    }, timeoutMs, expression);
  }

  async screenshot(filename) {
    const response = await this.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
    const target = path.join(outputDirectory, filename);
    fs.writeFileSync(target, Buffer.from(response.data, "base64"));
    return target;
  }

  close() {
    this.socket.close();
  }
}

async function connect() {
  const targets = await waitUntil(async () => {
    try {
      const response = await fetch(`http://127.0.0.1:${debugPort}/json/list`, { signal: AbortSignal.timeout(1000) });
      if (!response.ok) return null;
      const list = await response.json();
      return list.find((target) => target.type === "page" && target.url.startsWith(`http://127.0.0.1:${servicePort}`)) ?? null;
    } catch { return null; }
  }, 30_000, "Electron DevTools page");
  cdp = new Cdp(targets.webSocketDebuggerUrl);
  await cdp.open();
  return cdp;
}

async function launch() {
  app = spawn(executable, [`--remote-debugging-port=${debugPort}`], { stdio: "ignore" });
  const health = await waitUntil(healthy, 45_000, "desktop health endpoint");
  record("installed-app-starts", { pid: app.pid, health });
  await connect();
}

async function stop() {
  if (cdp) {
    void cdp.send("Browser.close").catch(() => {});
    cdp.close();
    cdp = null;
  } else if (app && app.exitCode === null) {
    execFileSync("taskkill", ["/PID", String(app.pid), "/T", "/F"], { stdio: "ignore" });
  }
  if (app) await waitUntil(() => app.exitCode !== null, 15_000, "Electron process exit");
  await waitUntil(async () => !(await portOpen(servicePort)), 15_000, "local service shutdown");
  app = null;
}

async function waitForExit(child) {
  return new Promise((resolve, reject) => {
    child.once("exit", (code) => code === 0 ? resolve() : reject(new Error(`Dialog helper exited ${code}`)));
  });
}

async function main() {
  const baselineNodePids = nodeServerPids();
  await launch();
  await cdp.waitFor("typeof window.activityDesktop === 'object'");
  const initial = await cdp.evaluate("window.activityDesktop.getStatus()", true);
  assert.equal(initial.lanEnabled, false);
  assert.equal(initial.hasApiKey, false);
  assert.equal(initial.encryptionAvailable, true);
  record("desktop-bridge-and-defaults", initial);
  const homeScreenshot = await cdp.screenshot("01-home.png");

  await cdp.evaluate("Array.from(document.querySelectorAll('button')).find((button) => button.textContent.includes('一键载入演示活动与偏好'))?.click()");
  await cdp.waitFor("location.pathname.startsWith('/a/') && document.body.innerText.includes('三人成队')");
  const organizerToken = new URL(await cdp.evaluate("location.href")).pathname.split("/")[2];
  const organizerResponse = await fetch(`http://127.0.0.1:${servicePort}/api/activities/${organizerToken}`);
  assert.equal(organizerResponse.status, 200);
  const organizer = await organizerResponse.json();
  assert.equal(organizer.activity.brief.name, "30 人班级破冰");
  const demoScreenshot = await cdp.screenshot("02-demo.png");
  record("one-click-demo", { organizerToken, activityName: organizer.activity.brief.name, homeScreenshot, demoScreenshot });

  await cdp.waitFor("Array.from(document.querySelectorAll('button')).some((button) => button.textContent.trim() === '桌面设置')");
  assert.equal(await cdp.evaluate("(() => { const button = Array.from(document.querySelectorAll('button')).find((item) => item.textContent.trim() === '桌面设置'); if (!button) return false; button.click(); return true; })()"), true);
  await delay(500);
  await cdp.waitFor("Boolean(document.querySelector('dialog[open]') && document.querySelector('#desktop-api-key'))", 10_000);
  await cdp.evaluate(`(() => { const input = document.querySelector('#desktop-api-key'); const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; setter.call(input, ${JSON.stringify(testKey)}); input.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await cdp.waitFor("Array.from(document.querySelectorAll('dialog[open] button')).some((button) => button.textContent.includes('保存并重启本地服务') && !button.disabled)");
  await cdp.evaluate("Array.from(document.querySelectorAll('dialog[open] button')).find((button) => button.textContent.includes('保存并重启本地服务'))?.click()");
  await waitUntil(() => {
    try { return JSON.parse(fs.readFileSync(settingsPath, "utf8")).apiKeyEncrypted; } catch { return false; }
  }, 30_000, "encrypted API key setting");
  const settings = JSON.parse(fs.readFileSync(settingsPath, "utf8"));
  assert(!fs.readFileSync(settingsPath, "utf8").includes(testKey));
  await waitUntil(healthy, 45_000, "restarted desktop health endpoint");
  await cdp.send("Page.reload", { ignoreCache: true });
  await cdp.waitFor("typeof window.activityDesktop === 'object' && document.body.innerText.includes('桌面设置')");
  assert.equal((await cdp.evaluate("window.activityDesktop.getStatus()", true)).hasApiKey, true);
  record("api-key-encrypted", { encryptedBytes: Buffer.from(settings.apiKeyEncrypted, "base64").length, plaintextAbsent: true });

  await stop();
  assert.deepEqual(nodeServerPids(), baselineNodePids);
  record("window-close-stops-sidecar", { nodeServerPids: baselineNodePids });

  await launch();
  const persisted = await cdp.evaluate("window.activityDesktop.getStatus()", true);
  assert.equal(persisted.hasApiKey, true);
  const persistedActivity = await (await fetch(`http://127.0.0.1:${servicePort}/api/activities/${organizerToken}`)).json();
  assert.equal(persistedActivity.activity.brief.name, "30 人班级破冰");
  const restartScreenshot = await cdp.screenshot("03-restart.png");
  record("restart-persistence", { hasApiKey: persisted.hasApiKey, activityName: persistedActivity.activity.brief.name, restartScreenshot });

  await cdp.waitFor("Array.from(document.querySelectorAll('button')).some((button) => button.textContent.trim() === '桌面设置')");
  await cdp.evaluate("Array.from(document.querySelectorAll('button')).find((button) => button.textContent.trim() === '桌面设置')?.click()");
  await cdp.waitFor("Boolean(document.querySelector('dialog[open] input[type=checkbox]'))");
  const dialogHelper = spawn("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(root, "scripts", "dismiss-desktop-dialog.ps1"), "-ProcessId", String(app.pid)], { stdio: ["ignore", "ignore", "ignore"] });
  await cdp.evaluate("document.querySelector('dialog[open] input[type=checkbox]').click()");
  await waitForExit(dialogHelper);
  await waitUntil(() => {
    try { return JSON.parse(fs.readFileSync(settingsPath, "utf8")).lanEnabled; } catch { return false; }
  }, 30_000, "LAN setting");
  await waitUntil(healthy, 45_000, "LAN desktop health endpoint");
  await cdp.send("Page.reload", { ignoreCache: true });
  await cdp.waitFor("typeof window.activityDesktop === 'object' && document.body.innerText.includes('桌面设置')");
  const lan = await cdp.evaluate("window.activityDesktop.getStatus()", true);
  assert.equal(lan.lanEnabled, true);
  assert(lan.lanOrigins.length > 0, "LAN origins should be available");
  assert(!lan.participantBaseUrl.includes("127.0.0.1"));
  const lanHealth = await fetch(`${lan.participantBaseUrl}/api/health`);
  assert.equal(lanHealth.status, 200);
  const lanScreenshot = await cdp.screenshot("04-lan.png");
  record("lan-participant-access", { participantBaseUrl: lan.participantBaseUrl, lanOrigins: lan.lanOrigins, lanScreenshot });

  await cdp.evaluate("window.activityDesktop.setLanEnabled(false)", true);
  await waitUntil(() => {
    try { return !JSON.parse(fs.readFileSync(settingsPath, "utf8")).lanEnabled; } catch { return false; }
  }, 30_000, "LAN disabled setting");
  await cdp.send("Page.reload", { ignoreCache: true });
  await cdp.waitFor("typeof window.activityDesktop === 'object'");
  await cdp.evaluate("window.activityDesktop.clearApiKey()", true);
  await waitUntil(() => {
    try { return JSON.parse(fs.readFileSync(settingsPath, "utf8")).apiKeyEncrypted === null; } catch { return false; }
  }, 30_000, "API key cleared");
  record("settings-clear", { lanEnabled: false, hasApiKey: false });

  await stop();
  assert.deepEqual(nodeServerPids(), baselineNodePids);

  if (uninstall) {
    const uninstaller = path.join(path.dirname(executable), "Uninstall AI 活动策划助手.exe");
    assert(fs.existsSync(uninstaller), "Uninstaller must exist");
    const child = spawn(uninstaller, ["/S"], { stdio: "ignore" });
    const code = await new Promise((resolve) => child.once("exit", resolve));
    assert.equal(code, 0);
    await waitUntil(() => !fs.existsSync(executable), 60_000, "uninstaller removes executable");
    assert.equal(fs.existsSync(path.join(process.env.APPDATA, "AI Activity Planner")), true);
    record("uninstall-retains-user-data", { executableRemoved: true, userDataRetained: true });
  }

  evidence.finishedAt = new Date().toISOString();
  evidence.passed = true;
}

try {
  await main();
} catch (error) {
  evidence.finishedAt = new Date().toISOString();
  evidence.passed = false;
  evidence.error = error.stack;
  console.error(error.stack);
  process.exitCode = 1;
} finally {
  try { await stop(); } catch (error) { console.error(`Cleanup failed: ${error.message}`); process.exitCode = 1; }
  fs.writeFileSync(path.join(outputDirectory, "acceptance.json"), `${JSON.stringify(evidence, null, 2)}\n`);
}
