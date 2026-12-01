import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const buildDirectory = path.join(root, ".desktop-build");
const serverDirectory = path.join(buildDirectory, "server");
const runtimeDirectory = path.join(buildDirectory, "runtime");
const standaloneDirectory = path.join(root, ".next", "standalone");
const staticDirectory = path.join(root, ".next", "static");

if (process.platform !== "win32" || process.arch !== "x64") {
  throw new Error("Windows x64 桌面安装包必须在 Windows x64 的 Node.js 22 环境中构建");
}
if (Number(process.versions.node.split(".")[0]) !== 22) {
  throw new Error(`需要 Node.js 22，当前为 ${process.version}`);
}

await fs.rm(buildDirectory, { recursive: true, force: true });
await fs.mkdir(runtimeDirectory, { recursive: true });
await fs.cp(standaloneDirectory, serverDirectory, { recursive: true });
await fs.cp(staticDirectory, path.join(serverDirectory, ".next", "static"), { recursive: true });
await fs.rename(path.join(serverDirectory, "node_modules"), path.join(serverDirectory, "dependencies"));
await fs.copyFile(process.execPath, path.join(runtimeDirectory, "node.exe"));
await fs.writeFile(path.join(buildDirectory, "build-info.json"), `${JSON.stringify({
  nodeVersion: process.version,
  platform: process.platform,
  arch: process.arch,
}, null, 2)}\n`, "utf8");

console.log(`桌面运行产物已准备：${serverDirectory}`);
console.log(`Node sidecar 已准备：${path.join(runtimeDirectory, "node.exe")}`);
