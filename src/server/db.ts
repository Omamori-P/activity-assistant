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
      selected_plan_version_id TEXT,
      final_pack_id TEXT,
      preferences_open INTEGER NOT NULL DEFAULT 0,
      is_demo INTEGER NOT NULL DEFAULT 0,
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

    CREATE TABLE IF NOT EXISTS plan_versions (
      id TEXT PRIMARY KEY,
      activity_id TEXT NOT NULL,
      brief_version INTEGER NOT NULL,
      version INTEGER NOT NULL,
      source_kind TEXT NOT NULL,
      plan_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(activity_id, version),
      FOREIGN KEY(activity_id) REFERENCES activities(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_plan_versions_activity
      ON plan_versions(activity_id, version DESC);

    CREATE TABLE IF NOT EXISTS red_team_reviews (
      id TEXT PRIMARY KEY,
      activity_id TEXT NOT NULL,
      plan_version_id TEXT NOT NULL,
      prompt TEXT NOT NULL,
      raw_response TEXT,
      summary TEXT,
      schema_valid INTEGER NOT NULL DEFAULT 0,
      business_valid INTEGER NOT NULL DEFAULT 0,
      duration_ms INTEGER NOT NULL,
      status TEXT NOT NULL,
      error TEXT,
      request_id TEXT,
      valid INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      FOREIGN KEY(activity_id) REFERENCES activities(id) ON DELETE CASCADE,
      FOREIGN KEY(plan_version_id) REFERENCES plan_versions(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_red_team_reviews_version
      ON red_team_reviews(plan_version_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS review_issues (
      id TEXT PRIMARY KEY,
      review_id TEXT NOT NULL,
      position INTEGER NOT NULL,
      perspective TEXT NOT NULL,
      description TEXT NOT NULL,
      severity TEXT NOT NULL,
      rationale TEXT NOT NULL,
      recommendation TEXT NOT NULL,
      blocking INTEGER NOT NULL,
      needs_verification INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL,
      resolution_note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      FOREIGN KEY(review_id) REFERENCES red_team_reviews(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS final_packs (
      id TEXT PRIMARY KEY,
      activity_id TEXT NOT NULL,
      revision INTEGER NOT NULL,
      plan_version_id TEXT NOT NULL,
      review_id TEXT NOT NULL,
      pack_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(activity_id, revision),
      FOREIGN KEY(activity_id) REFERENCES activities(id) ON DELETE CASCADE,
      FOREIGN KEY(plan_version_id) REFERENCES plan_versions(id),
      FOREIGN KEY(review_id) REFERENCES red_team_reviews(id)
    );

    CREATE INDEX IF NOT EXISTS idx_final_packs_activity
      ON final_packs(activity_id, revision DESC);

    CREATE TABLE IF NOT EXISTS ai_generations (
      id TEXT PRIMARY KEY,
      activity_id TEXT NOT NULL,
      brief_version INTEGER NOT NULL,
      plan_version_id TEXT,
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

    CREATE TABLE IF NOT EXISTS deletion_events (
      id TEXT PRIMARY KEY,
      activity_id TEXT NOT NULL,
      trigger_kind TEXT NOT NULL,
      record_counts_json TEXT NOT NULL,
      deleted_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_deletion_events_deleted
      ON deletion_events(deleted_at DESC);
  `);

  const activityColumns = db.prepare("PRAGMA table_info(activities)").all() as Array<{ name: string }>;
  if (!activityColumns.some((column) => column.name === "selected_plan_version_id")) {
    db.exec("ALTER TABLE activities ADD COLUMN selected_plan_version_id TEXT");
  }
  if (!activityColumns.some((column) => column.name === "final_pack_id")) {
    db.exec("ALTER TABLE activities ADD COLUMN final_pack_id TEXT");
  }
  if (!activityColumns.some((column) => column.name === "is_demo")) {
    db.exec("ALTER TABLE activities ADD COLUMN is_demo INTEGER NOT NULL DEFAULT 0");
  }
  const generationColumns = db.prepare("PRAGMA table_info(ai_generations)").all() as Array<{ name: string }>;
  if (!generationColumns.some((column) => column.name === "plan_version_id")) {
    db.exec("ALTER TABLE ai_generations ADD COLUMN plan_version_id TEXT");
  }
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
