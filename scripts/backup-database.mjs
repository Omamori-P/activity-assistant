import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const source = path.resolve(process.env.DATABASE_PATH || path.join("data", "activity.db"));
const destination = path.resolve(process.argv[2] || path.join("backups", `activity-${new Date().toISOString().replace(/[:.]/g, "-")}.db`));

if (!fs.existsSync(source)) throw new Error(`数据库不存在：${source}`);
if (fs.existsSync(destination)) throw new Error(`备份目标已存在，请换一个文件名：${destination}`);
fs.mkdirSync(path.dirname(destination), { recursive: true });

const db = new DatabaseSync(source, { readOnly: true });
try {
  const integrity = db.prepare("PRAGMA integrity_check").get();
  if (integrity.integrity_check !== "ok") throw new Error("源数据库完整性检查失败");
  db.prepare("VACUUM INTO ?").run(destination);
  const backup = new DatabaseSync(destination, { readOnly: true });
  const backupIntegrity = backup.prepare("PRAGMA integrity_check").get();
  backup.close();
  if (backupIntegrity.integrity_check !== "ok") throw new Error("备份数据库完整性检查失败");
} finally {
  db.close();
}

console.log(JSON.stringify({ backup: destination, bytes: fs.statSync(destination).size, integrity: "ok" }));
