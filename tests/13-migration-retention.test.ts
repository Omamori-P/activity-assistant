import { afterAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { closeDb, getDb } from "@/server/db";
import { createActivity, getActivityById } from "@/server/activities";
import { getPlanVersionHistory } from "@/server/plan-versions";
import { deleteActivityData, getDeletionHistory } from "@/server/retention";
import { validBrief } from "./fixtures";

const directory = fs.mkdtempSync(path.join(os.tmpdir(), "activity-assistant-13-"));
const databasePath = path.join(directory, "upgrade.db");
process.env.DATABASE_PATH = databasePath;

afterAll(() => {
  closeDb();
  fs.rmSync(directory, { recursive: true, force: true });
});

describe("工单 15：原库升级与级联清理", () => {
  it("在当前结构基础上去掉新增结构后再次打开会原地补齐且保留既有活动", () => {
    const db = getDb();
    const activity = createActivity(validBrief());
    const now = new Date().toISOString();
    db.prepare("INSERT INTO plan_versions (id, activity_id, brief_version, version, source_kind, plan_json, created_at) VALUES ('legacy-version', ?, 1, 1, '省钱版', '{}', ?)").run(activity.id, now);
    db.exec("DROP TABLE IF EXISTS preference_snapshots; DROP TABLE IF EXISTS plan_adjustments; ALTER TABLE plan_versions DROP COLUMN source_type; ALTER TABLE plan_versions DROP COLUMN parent_version_id; ALTER TABLE plan_versions DROP COLUMN preference_snapshot_id; ALTER TABLE plan_versions DROP COLUMN adjustment_id; ALTER TABLE plan_versions DROP COLUMN conflict_links_json; ALTER TABLE activities DROP COLUMN preferences_closed;");
    const before = fs.statSync(databasePath).ino;
    closeDb();
    getDb();
    expect(fs.statSync(databasePath).ino).toBe(before);
    expect((getDb().prepare("SELECT id FROM activities WHERE id = ?").get(activity.id) as { id: string }).id).toBe(activity.id);
    const columns = getDb().prepare("PRAGMA table_info(plan_versions)").all() as Array<{ name: string }>;
    expect(columns.map((column) => column.name)).toEqual(expect.arrayContaining(["source_type", "parent_version_id", "preference_snapshot_id", "adjustment_id", "conflict_links_json"]));
    const legacy = getDb().prepare("SELECT plan_json, source_type, conflict_links_json FROM plan_versions WHERE id = 'legacy-version'").get() as { plan_json: string; source_type: string; conflict_links_json: string };
    expect(legacy).toEqual({ plan_json: "{}", source_type: "legacy_unsupported", conflict_links_json: "[]" });
    expect(() => getPlanVersionHistory(getActivityById(activity.id)!)).toThrow("旧实验方案版本");
    expect(getDb().prepare("SELECT preferences_closed FROM activities WHERE id = ?").get(activity.id)).toEqual({ preferences_closed: 0 });
    closeDb();
    getDb();
    expect(getDb().prepare("SELECT COUNT(*) AS count FROM plan_versions WHERE id = 'legacy-version'").get()).toEqual({ count: 1 });
    const snapshot = getDb().prepare("SELECT name FROM sqlite_master WHERE name = 'preference_snapshots'").get();
    const adjustment = getDb().prepare("SELECT name FROM sqlite_master WHERE name = 'plan_adjustments'").get();
    expect(snapshot).toBeTruthy();
    expect(adjustment).toBeTruthy();
    const probe = new DatabaseSync(databasePath);
    expect(probe.prepare("SELECT name FROM sqlite_master WHERE name = 'activities'").get()).toBeTruthy();
    probe.close();
  });

  it("已有版本格式但缺少标记时拒绝兼容读取旧方案", () => {
    const db = getDb();
    const activity = createActivity(validBrief());
    db.prepare("INSERT INTO plan_versions (id, activity_id, brief_version, version, source_kind, source_type, plan_json, created_at) VALUES ('unmarked-version', ?, 1, 1, '省钱版', 'candidate_selection', '{}', ?)").run(activity.id, new Date().toISOString());
    db.exec("DELETE FROM schema_meta WHERE key = 'plan_version_format'");
    closeDb();
    getDb();
    expect(getDb().prepare("SELECT source_type FROM plan_versions WHERE id = 'unmarked-version'").get()).toEqual({ source_type: "legacy_unsupported" });
    expect(() => getPlanVersionHistory(getActivityById(activity.id)!)).toThrow("旧实验方案版本");
  });

  it("删除活动时快照与建议进入审计计数且不残留", () => {
    const db = getDb();
    const activity = createActivity(validBrief());
    const now = new Date().toISOString();
    db.prepare("INSERT INTO ai_generations (id, activity_id, brief_version, kind, prompt, duration_ms, status, created_at) VALUES ('generation-test', ?, 1, 'plan_adjustment', '{}', 1, 'success', ?)").run(activity.id, now);
    db.prepare("INSERT INTO plan_versions (id, activity_id, brief_version, version, source_kind, plan_json, created_at) VALUES ('version-test', ?, 1, 1, '省钱版', '{}', ?)").run(activity.id, now);
    db.prepare("INSERT INTO preference_snapshots (id, activity_id, total, summary_json, content_hash, created_at) VALUES (?, ?, 3, '{}', 'hash', ?)").run("snapshot-test", activity.id, now);
    db.prepare("INSERT INTO plan_adjustments (id, activity_id, plan_version_id, preference_snapshot_id, generation_id, suggestion_json, status, created_at) VALUES (?, ?, 'version-test', 'snapshot-test', 'generation-test', '{}', 'pending', ?)").run("adjustment-test", activity.id, now);
    const event = deleteActivityData(activity.id, "organizer");
    expect(event.counts.preferenceSnapshots).toBe(1);
    expect(event.counts.planAdjustments).toBe(1);
    expect(db.prepare("SELECT COUNT(*) AS count FROM preference_snapshots").get()).toEqual({ count: 0 });
    expect(db.prepare("SELECT COUNT(*) AS count FROM plan_adjustments").get()).toEqual({ count: 0 });
    expect(getDeletionHistory()[0].counts.planAdjustments).toBe(1);
  });
});
