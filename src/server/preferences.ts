import { getActivityByParticipantToken, publicActivity, type ActivityRecord } from "@/server/activities";
import { getDb } from "@/server/db";
import { HttpError } from "@/server/http";
import { preferenceAnswersSchema, type PreferenceAnswers } from "@/server/schemas";
import { hashBrowserId } from "@/server/tokens";
import { randomUUID } from "node:crypto";
import { createHash } from "node:crypto";

interface PreferenceRow {
  id: string;
  answers_json: string;
}

export interface PreferenceOptionStat {
  label: string;
  count: number;
  percentage: number;
}

export interface PreferenceDimensionStat {
  key: "availableTimes" | "preferredForms";
  label: string;
  options: PreferenceOptionStat[];
  majority: string | null;
  close: boolean;
  status: "样本不足" | "多数偏好" | "偏好接近" | "无多数偏好";
}

export interface PreferenceSummary {
  total: number;
  sampleSufficient: boolean;
  dimensions: PreferenceDimensionStat[];
  hardConflicts: Array<{ conflictId: string; responseId: string; type: string; text: string }>;
  softConflicts: Array<{ dimension: string; reason: string }>;
}

const rateLimits = new Map<string, number[]>();

function assertRateLimit(key: string): void {
  const now = Date.now();
  const recent = (rateLimits.get(key) ?? []).filter((timestamp) => now - timestamp < 60_000);
  if (recent.length >= 20) throw new HttpError("提交过于频繁，请稍后再试", 429);
  recent.push(now);
  rateLimits.set(key, recent);
}

function getParticipantActivity(token: string): ActivityRecord {
  const activity = getActivityByParticipantToken(token);
  if (!activity) throw new HttpError("参与者链接无效", 404);
  return activity;
}

export function submitPreference(participantToken: string, browserId: string, input: unknown) {
  const activity = getParticipantActivity(participantToken);
  if (!activity.preferencesOpen) throw new HttpError("偏好收集已结束，不能新增或修改回答", 403);
  const answers = preferenceAnswersSchema.parse(input);
  const browserHash = hashBrowserId(browserId);
  assertRateLimit(`${participantToken}:${browserHash}`);

  const db = getDb();
  const existing = db.prepare(
    "SELECT id FROM preference_responses WHERE activity_id = ? AND browser_id_hash = ?",
  ).get(activity.id, browserHash) as { id: string } | undefined;

  if (!existing) {
    const count = db.prepare("SELECT COUNT(*) AS count FROM preference_responses WHERE activity_id = ?").get(activity.id) as { count: number };
    if (count.count >= 100) throw new HttpError("本活动偏好回答已达到 100 份上限", 409);
  }

  const now = new Date().toISOString();
  if (existing) {
    db.prepare(
      "UPDATE preference_responses SET answers_json = ?, updated_at = ? WHERE id = ?",
    ).run(JSON.stringify(answers), now, existing.id);
    return { responseId: existing.id, updatedAt: now, updated: true };
  }

  const id = crypto.randomUUID();
  db.prepare(
    `INSERT INTO preference_responses (id, activity_id, browser_id_hash, answers_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(id, activity.id, browserHash, JSON.stringify(answers), now, now);
  return { responseId: id, updatedAt: now, updated: false };
}

export function getPreferenceResponse(participantToken: string, browserId: string): PreferenceAnswers | null {
  const activity = getParticipantActivity(participantToken);
  const row = getDb().prepare(
    "SELECT answers_json FROM preference_responses WHERE activity_id = ? AND browser_id_hash = ?",
  ).get(activity.id, hashBrowserId(browserId)) as { answers_json: string } | undefined;
  return row ? preferenceAnswersSchema.parse(JSON.parse(row.answers_json)) : null;
}

function buildDimension(
  rows: PreferenceRow[],
  key: "availableTimes" | "preferredForms",
  label: string,
): PreferenceDimensionStat {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const answers = JSON.parse(row.answers_json) as PreferenceAnswers;
    for (const option of new Set(answers[key])) {
      counts.set(option, (counts.get(option) ?? 0) + 1);
    }
  }
  const total = rows.length;
  const options = [...counts.entries()]
    .map(([option, count]) => ({ label: option, count, percentage: total ? Math.round((count / total) * 1000) / 10 : 0 }))
    .sort((left, right) => right.count - left.count || left.label.localeCompare(right.label));
  const sampleSufficient = total >= 3;
  const majority = sampleSufficient ? options.find((option) => option.count * 2 > total)?.label ?? null : null;
  const close = sampleSufficient && options.length >= 2 && ((options[0].count - options[1].count) / total) * 100 <= 10;
  const status: PreferenceDimensionStat["status"] = !sampleSufficient
    ? "样本不足"
    : majority
      ? "多数偏好"
      : close
        ? "偏好接近"
        : "无多数偏好";
  return { key, label, options, majority, close, status };
}

export function getPreferenceSummary(activityId: string): PreferenceSummary {
  const rows = getDb().prepare(
    "SELECT id, answers_json FROM preference_responses WHERE activity_id = ? ORDER BY updated_at",
  ).all(activityId) as unknown as PreferenceRow[];
  const dimensions = [
    buildDimension(rows, "availableTimes", "可参加时间"),
    buildDimension(rows, "preferredForms", "活动形式"),
  ];
  const hardConflicts: PreferenceSummary["hardConflicts"] = [];
  const addConflict = (responseId: string, type: string, text: string) => {
    // 限制文本变化后必须重新覆盖，不能沿用旧风险关联。
    const conflictId = createHash("sha256").update(`${responseId}\0${type}\0${text}`).digest("hex");
    hardConflicts.push({ conflictId, responseId, type, text });
  };
  for (const row of rows) {
    const answers = JSON.parse(row.answers_json) as PreferenceAnswers;
    if (answers.dietaryRestrictions) {
      addConflict(row.id, "饮食限制", answers.dietaryRestrictions);
    }
    if (answers.unacceptableItems) {
      addConflict(row.id, "不能接受的项目", answers.unacceptableItems);
    }
    if (answers.accessibilityNeeds) {
      addConflict(row.id, "无障碍需求", answers.accessibilityNeeds);
    }
  }
  const softConflicts = dimensions
    .filter((dimension) => dimension.status === "偏好接近" || dimension.status === "无多数偏好")
    .map((dimension) => ({
      dimension: dimension.label,
      reason: dimension.status === "偏好接近" ? "前两名占比差距不超过 10 个百分点" : "没有选项占比超过 50%",
    }));
  return { total: rows.length, sampleSufficient: rows.length >= 3, dimensions, hardConflicts, softConflicts };
}

export interface PreferenceSnapshot {
  id: string;
  total: number;
  summary: PreferenceSummary;
  contentHash: string;
  preferenceGeneration: number;
  createdAt: string;
  invalidatedAt: string | null;
}

interface PreferenceSnapshotRow {
  id: string;
  total: number;
  summary_json: string;
  content_hash: string;
  preference_generation: number;
  created_at: string;
  invalidated_at: string | null;
}

export function preferenceContentHash(summary: PreferenceSummary): string {
  return createHash("sha256").update(JSON.stringify(summary)).digest("hex");
}

function mapSnapshot(row: PreferenceSnapshotRow): PreferenceSnapshot {
  return {
    id: row.id,
    total: row.total,
    summary: JSON.parse(row.summary_json) as PreferenceSummary,
    contentHash: row.content_hash,
    preferenceGeneration: row.preference_generation,
    createdAt: row.created_at,
    invalidatedAt: row.invalidated_at,
  };
}

export function createPreferenceSnapshot(activity: ActivityRecord): PreferenceSnapshot {
  const summary = getPreferenceSummary(activity.id);
  const now = new Date().toISOString();
  const id = randomUUID();
  getDb().prepare(
    "INSERT INTO preference_snapshots (id, activity_id, preference_generation, total, summary_json, content_hash, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
  ).run(id, activity.id, activity.preferenceGeneration, summary.total, JSON.stringify(summary), preferenceContentHash(summary), now);
  return mapSnapshot(getDb().prepare("SELECT * FROM preference_snapshots WHERE id = ?").get(id) as unknown as PreferenceSnapshotRow);
}

export function getPreferenceSnapshot(snapshotId: string | null, activity: ActivityRecord): PreferenceSnapshot | null {
  if (!snapshotId) return null;
  const row = getDb().prepare("SELECT * FROM preference_snapshots WHERE id = ? AND activity_id = ?").get(snapshotId, activity.id) as PreferenceSnapshotRow | undefined;
  return row ? mapSnapshot(row) : null;
}

export function isPreferenceSnapshotCurrent(snapshot: PreferenceSnapshot | null, activity: ActivityRecord): boolean {
  if (!snapshot || activity.preferencesOpen || snapshot.invalidatedAt) return false;
  if (snapshot.preferenceGeneration !== activity.preferenceGeneration) return false;
  return snapshot.contentHash === preferenceContentHash(getPreferenceSummary(activity.id));
}

export function invalidatePreferenceSnapshots(activityId: string): void {
  const now = new Date().toISOString();
  getDb().prepare("UPDATE preference_snapshots SET invalidated_at = COALESCE(invalidated_at, ?) WHERE activity_id = ? AND invalidated_at IS NULL").run(now, activityId);
  getDb().prepare("UPDATE plan_adjustments SET status = 'stale', decided_at = ? WHERE activity_id = ? AND status = 'pending'").run(now, activityId);
}

export function participantFormOptions(activity: ActivityRecord) {
  return {
    activity: publicActivity(activity),
    timeOptions: activity.brief.candidateTimes?.length ? activity.brief.candidateTimes : [activity.brief.dateTime],
    formOptions: ["互动游戏", "分享交流", "动手制作", "户外运动", "轻松聊天"],
  };
}
