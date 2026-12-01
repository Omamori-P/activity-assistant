import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { SettingsStore } from "../desktop/src/settings";

const directories: string[] = [];

function createStore(directory = fs.mkdtempSync(path.join(os.tmpdir(), "activity-assistant-desktop-settings-"))) {
  directories.push(directory);
  return new SettingsStore({
    directory,
    crypto: {
      isAvailable: async () => true,
      encrypt: async (value) => Buffer.from(`encrypted:${value}`, "utf8"),
      decrypt: async (value) => value.toString("utf8").replace(/^encrypted:/, ""),
    },
  });
}

afterEach(() => {
  for (const directory of directories.splice(0)) {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

describe("桌面设置存储", () => {
  it("加密保存 API Key，读取状态时不返回密钥", async () => {
    const store = createStore();

    await store.setApiKey("sk-desktop-test");

    const persisted = fs.readFileSync(path.join(store.directory, "settings.json"), "utf8");
    expect(persisted).not.toContain("sk-desktop-test");
    expect(await store.getApiKey()).toBe("sk-desktop-test");
    expect(await store.getState()).toEqual({
      version: 1,
      lanEnabled: false,
      port: 32145,
      hasApiKey: true,
    });
  });

  it("清除 API Key 后不再保留可解密凭证", async () => {
    const store = createStore();
    await store.setApiKey("sk-desktop-test");

    await store.clearApiKey();

    expect(await store.getApiKey()).toBeUndefined();
    expect((await store.getState()).hasApiKey).toBe(false);
    expect(fs.readFileSync(path.join(store.directory, "settings.json"), "utf8")).not.toContain("encrypted:sk-desktop-test");
  });

  it("持久化局域网开关和本地服务端口", async () => {
    const store = createStore();

    await store.setLanEnabled(true);
    await store.setPort(32200);

    const reloaded = createStore(store.directory);
    expect(await reloaded.getState()).toEqual({
      version: 1,
      lanEnabled: true,
      port: 32200,
      hasApiKey: false,
    });
  });
});
