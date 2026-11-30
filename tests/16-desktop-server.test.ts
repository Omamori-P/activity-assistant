import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DesktopServer } from "../desktop/src/server";

const directories: string[] = [];

function createServerDirectory() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "activity-assistant-desktop-server-"));
  directories.push(directory);
  fs.writeFileSync(path.join(directory, "server.js"), `
const http = require("node:http");
http.createServer((request, response) => {
  if (request.url !== "/api/health") {
    response.writeHead(404).end();
    return;
  }
  response.writeHead(200, { "content-type": "application/json" });
  response.end(JSON.stringify({
    databasePath: process.env.DATABASE_PATH,
    hasApiKey: Boolean(process.env.DEEPSEEK_API_KEY),
    hostname: process.env.HOSTNAME,
    nodeEnv: process.env.NODE_ENV,
  }));
}).listen(Number(process.env.PORT), process.env.HOSTNAME);
`, "utf8");
  return directory;
}

afterEach(() => {
  for (const directory of directories.splice(0)) {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

describe("桌面本地服务", () => {
  it("启动子进程、等待健康检查并在停止后释放端口", async () => {
    const serverDirectory = createServerDirectory();
    const databasePath = path.join(serverDirectory, "data", "activity.db");
    const server = new DesktopServer({
      nodePath: process.execPath,
      serverDirectory,
      preferredPort: 32145,
      hostname: "127.0.0.1",
      env: {
        DATABASE_PATH: databasePath,
        DEEPSEEK_API_KEY: "sk-desktop-test",
        NODE_ENV: "production",
      },
    });

    try {
      const status = await server.start();
      const response = await fetch(`${status.origin}/api/health`);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        databasePath,
        hasApiKey: true,
        hostname: "127.0.0.1",
        nodeEnv: "production",
      });
    } finally {
      await server.stop();
    }

    await expect(fetch(`${server.origin}/api/health`)).rejects.toThrow();
  });
});
