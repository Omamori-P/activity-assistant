import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const source = path.resolve(process.argv[2] || "");
const destination = path.resolve(process.argv[3] || path.join("data", "restored.db"));

if (!source) throw new Error("用法：node scripts/restore-database.mjs <备份.db> [恢复目标.db]");
if (!fs.existsSync(source)) throw new Error(`备份文件不存在：${source}`);
if (fs.existsSync(destination)) throw new Error(`恢复目标已存在，为避免覆盖数据已停止：${destination}`);
fs.mkdirSync(path.dirname(destination), { recursive: true });

const db = new DatabaseSync(source, { readOnly: true });
try {
  const integrity = db.prepare("PRAGMA integrity_check").get();
  if (integrity.integrity_check !== "ok") throw new Error("备份文件完整性检查失败");
  db.prepare("VACUUM INTO ?").run(destination);
} finally {
  db.close();
}

console.log(JSON.stringify({ restored: destination, integrity: "ok" }));
console.log("请停止应用，将 DATABASE_PATH 指向恢复目标后重新启动。脚本不会覆盖当前数据库。");
