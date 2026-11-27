import { getActivityByParticipantToken, publicActivity, type ActivityRecord } from "@/server/activities";
import { getDb } from "@/server/db";
import { HttpError } from "@/server/http";
import { preferenceAnswersSchema, type PreferenceAnswers } from "@/server/schemas";
import { hashBrowserId } from "@/server/tokens";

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
  hardConflicts: Array<{ responseId: string; type: string; text: string }>;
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
  for (const row of rows) {
    const answers = JSON.parse(row.answers_json) as PreferenceAnswers;
    if (answers.dietaryRestrictions) {
      hardConflicts.push({ responseId: row.id.slice(0, 8), type: "饮食限制", text: answers.dietaryRestrictions });
    }
    if (answers.unacceptableItems) {
      hardConflicts.push({ responseId: row.id.slice(0, 8), type: "不能接受的项目", text: answers.unacceptableItems });
    }
    if (answers.accessibilityNeeds) {
      hardConflicts.push({ responseId: row.id.slice(0, 8), type: "无障碍需求", text: answers.accessibilityNeeds });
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

export function participantFormOptions(activity: ActivityRecord) {
  return {
    activity: publicActivity(activity),
    timeOptions: activity.brief.candidateTimes?.length ? activity.brief.candidateTimes : [activity.brief.dateTime],
    formOptions: ["互动游戏", "分享交流", "动手制作", "户外运动", "轻松聊天"],
  };
}
