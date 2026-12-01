import fs from "node:fs/promises";
import path from "node:path";
import { z } from "zod";

const persistedSettingsSchema = z.object({
  version: z.literal(1),
  lanEnabled: z.boolean(),
  port: z.number().int().min(1024).max(65535),
  apiKeyEncrypted: z.string().nullable(),
});

export interface DesktopSettingsState {
  version: 1;
  lanEnabled: boolean;
  port: number;
  hasApiKey: boolean;
}

export interface SettingsCrypto {
  isAvailable(): Promise<boolean>;
  encrypt(value: string): Promise<Buffer>;
  decrypt(value: Buffer): Promise<string>;
}

interface SettingsStoreOptions {
  directory: string;
  crypto: SettingsCrypto;
}

type PersistedSettings = z.infer<typeof persistedSettingsSchema>;

const defaultSettings: PersistedSettings = {
  version: 1,
  lanEnabled: false,
  port: 32145,
  apiKeyEncrypted: null,
};

export class SettingsStore {
  readonly directory: string;
  private readonly crypto: SettingsCrypto;

  constructor(options: SettingsStoreOptions) {
    this.directory = options.directory;
    this.crypto = options.crypto;
  }

  async getState(): Promise<DesktopSettingsState> {
    const settings = await this.read();
    return {
      version: 1,
      lanEnabled: settings.lanEnabled,
      port: settings.port,
      hasApiKey: settings.apiKeyEncrypted !== null,
    };
  }

  async getApiKey(): Promise<string | undefined> {
    const settings = await this.read();
    if (!settings.apiKeyEncrypted) return undefined;
    return this.crypto.decrypt(Buffer.from(settings.apiKeyEncrypted, "base64"));
  }

  async setApiKey(apiKey: string): Promise<DesktopSettingsState> {
    const value = apiKey.trim();
    if (!value) throw new Error("请输入 API Key");
    if (!await this.crypto.isAvailable()) throw new Error("当前 Windows 用户无法启用凭证加密");
    const settings = await this.read();
    settings.apiKeyEncrypted = Buffer.from(await this.crypto.encrypt(value)).toString("base64");
    await this.write(settings);
    return this.getState();
  }

  async clearApiKey(): Promise<DesktopSettingsState> {
    const settings = await this.read();
    settings.apiKeyEncrypted = null;
    await this.write(settings);
    return this.getState();
  }

  async setLanEnabled(enabled: boolean): Promise<DesktopSettingsState> {
    const settings = await this.read();
    settings.lanEnabled = enabled;
    await this.write(settings);
    return this.getState();
  }

  async setPort(port: number): Promise<DesktopSettingsState> {
    if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error("端口必须是 1024—65535 的整数");
    const settings = await this.read();
    settings.port = port;
    await this.write(settings);
    return this.getState();
  }

  private async read(): Promise<PersistedSettings> {
    let raw: string;
    try {
      raw = await fs.readFile(path.join(this.directory, "settings.json"), "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return { ...defaultSettings };
      throw error;
    }
    return persistedSettingsSchema.parse(JSON.parse(raw));
  }

  private async write(settings: PersistedSettings): Promise<void> {
    await fs.mkdir(this.directory, { recursive: true });
    const filePath = path.join(this.directory, "settings.json");
    const temporaryPath = `${filePath}.tmp`;
    await fs.writeFile(temporaryPath, `${JSON.stringify(settings, null, 2)}\n`, "utf8");
    await fs.rename(temporaryPath, filePath);
  }
}
