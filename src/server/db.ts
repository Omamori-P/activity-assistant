import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

let database: DatabaseSync | null = null;

function migrate(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS activities (
      id TEXT PRIMARY KEY,
      organizer_token TEXT NOT NULL UNIQUE,
      participant_token TEXT NOT NULL UNIQUE,
      status TEXT NOT NULL,
      current_brief_version INTEGER NOT NULL DEFAULT 1,
      preferences_open INTEGER NOT NULL DEFAULT 0,
      event_date TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS brief_versions (
      id TEXT PRIMARY KEY,
      activity_id TEXT NOT NULL,
      version INTEGER NOT NULL,
      brief_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(activity_id, version),
      FOREIGN KEY(activity_id) REFERENCES activities(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS plans (
      id TEXT PRIMARY KEY,
      activity_id TEXT NOT NULL,
      brief_version INTEGER NOT NULL,
      generation_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      name TEXT NOT NULL,
      total_budget REAL NOT NULL,
      prep_hours REAL NOT NULL,
      plan_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY(activity_id) REFERENCES activities(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_plans_activity_brief
      ON plans(activity_id, brief_version, generation_id);

    CREATE TABLE IF NOT EXISTS ai_generations (
      id TEXT PRIMARY KEY,
      activity_id TEXT NOT NULL,
      brief_version INTEGER NOT NULL,
      kind TEXT NOT NULL,
      prompt TEXT NOT NULL,
      raw_response TEXT,
      schema_valid INTEGER NOT NULL DEFAULT 0,
      business_valid INTEGER NOT NULL DEFAULT 0,
      duration_ms INTEGER NOT NULL,
      status TEXT NOT NULL,
      error TEXT,
      request_id TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY(activity_id) REFERENCES activities(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS preference_responses (
      id TEXT PRIMARY KEY,
      activity_id TEXT NOT NULL,
      browser_id_hash TEXT NOT NULL,
      answers_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(activity_id, browser_id_hash),
      FOREIGN KEY(activity_id) REFERENCES activities(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_preferences_activity
      ON preference_responses(activity_id, updated_at);
  `);
}

export function getDb(): DatabaseSync {
  if (database) return database;

  const databasePath = process.env.DATABASE_PATH || path.join(process.cwd(), "data", "activity.db");
  fs.mkdirSync(path.dirname(databasePath), { recursive: true });
  database = new DatabaseSync(databasePath);
  database.exec("PRAGMA journal_mode = WAL;");
  database.exec("PRAGMA foreign_keys = ON;");
  migrate(database);
  return database;
}

export function closeDb(): void {
  database?.close();
  database = null;
}

export function inTransaction<T>(operation: () => T): T {
  const db = getDb();
  db.exec("BEGIN");
  try {
    const result = operation();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
