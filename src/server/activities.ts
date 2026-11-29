import { randomUUID } from "node:crypto";
import { getDb, inTransaction } from "@/server/db";
import { HttpError } from "@/server/http";
import { briefSchema, type Brief } from "@/server/schemas";
import { invalidateActivityReviews } from "@/server/review-invalidation";
import { purgeExpiredActivities } from "@/server/retention";
import { generateToken } from "@/server/tokens";
import { createPreferenceSnapshot, invalidatePreferenceSnapshots } from "@/server/preferences";

export type ActivityStatus =
  | "draft"
  | "plans_generated"
  | "preferences_open"
  | "preferences_closed"
  | "plan_selected"
  | "finalized";

export interface ActivityRecord {
  id: string;
  organizerToken: string;
  participantToken: string;
  status: ActivityStatus;
  currentBriefVersion: number;
  selectedPlanVersionId: string | null;
  finalPackId: string | null;
  preferencesOpen: boolean;
  preferencesClosed: boolean;
  preferenceGeneration: number;
  isDemo: boolean;
  eventDate: string;
  createdAt: string;
  updatedAt: string;
  brief: Brief;
}

interface ActivityRow {
  id: string;
  organizer_token: string;
  participant_token: string;
  status: ActivityStatus;
  current_brief_version: number;
  selected_plan_version_id: string | null;
  final_pack_id: string | null;
  preferences_open: number;
  preferences_closed: number;
  preference_generation: number;
  is_demo: number;
  event_date: string;
  created_at: string;
  updated_at: string;
  brief_json: string;
}

function mapActivity(row: ActivityRow): ActivityRecord {
  return {
    id: row.id,
    organizerToken: row.organizer_token,
    participantToken: row.participant_token,
    status: row.status,
    currentBriefVersion: row.current_brief_version,
    selectedPlanVersionId: row.selected_plan_version_id,
    finalPackId: row.final_pack_id,
    preferencesOpen: row.preferences_open === 1,
    preferencesClosed: row.preferences_closed === 1,
    preferenceGeneration: row.preference_generation,
    isDemo: row.is_demo === 1,
    eventDate: row.event_date,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    brief: briefSchema.parse(JSON.parse(row.brief_json)),
  };
}

function selectActivity(where: string, value: string, runRetention = true): ActivityRecord | null {
  if (runRetention) purgeExpiredActivities();
  const row = getDb()
    .prepare(
      `SELECT a.*, b.brief_json
       FROM activities a
       JOIN brief_versions b
         ON b.activity_id = a.id AND b.version = a.current_brief_version
       WHERE ${where}`,
    )
    .get(value) as ActivityRow | undefined;
  return row ? mapActivity(row) : null;
}

export function createActivity(input: unknown): ActivityRecord {
  const brief = briefSchema.parse(input);
  const db = getDb();
  const id = randomUUID();
  const organizerToken = generateToken();
  const participantToken = generateToken();
  const now = new Date().toISOString();

  inTransaction(() => {
    db.prepare(
      `INSERT INTO activities
       (id, organizer_token, participant_token, status, current_brief_version, preferences_open, event_date, created_at, updated_at)
       VALUES (?, ?, ?, 'draft', 1, 0, ?, ?, ?)`,
    ).run(id, organizerToken, participantToken, brief.dateTime, now, now);
    db.prepare(
      `INSERT INTO brief_versions (id, activity_id, version, brief_json, created_at)
       VALUES (?, ?, 1, ?, ?)`,
    ).run(randomUUID(), id, JSON.stringify(brief), now);
  });

  return selectActivity("a.id = ?", id, false)!;
}

export function markActivityAsDemo(activityId: string): ActivityRecord {
  getDb().prepare("UPDATE activities SET is_demo = 1, updated_at = ? WHERE id = ?")
    .run(new Date().toISOString(), activityId);
  return getActivityById(activityId)!;
}

export function getActivityByOrganizerToken(token: string): ActivityRecord | null {
  return selectActivity("a.organizer_token = ?", token);
}

export function requireOrganizerActivity(token: string): ActivityRecord {
  const activity = getActivityByOrganizerToken(token);
  if (!activity) throw new HttpError("活动不存在或组织者令牌无效", 404);
  return activity;
}

export function assertActivityEditable(activity: ActivityRecord): void {
  if (activity.status === "finalized") {
    throw new HttpError("执行包已锁定，请先复制为新版本并重新评审", 409);
  }
}

export function getActivityByParticipantToken(token: string): ActivityRecord | null {
  return selectActivity("a.participant_token = ?", token);
}

export function getActivityById(id: string): ActivityRecord | null {
  return selectActivity("a.id = ?", id);
}

export function updateBrief(token: string, input: unknown): ActivityRecord {
  const activity = getActivityByOrganizerToken(token);
  if (!activity) throw new HttpError("活动不存在或组织者令牌无效", 404);
  assertActivityEditable(activity);
  const brief = briefSchema.parse(input);
  const db = getDb();
  const now = new Date().toISOString();
  const nextVersion = activity.currentBriefVersion + 1;

  inTransaction(() => {
    db.prepare(
      `INSERT INTO brief_versions (id, activity_id, version, brief_json, created_at)
       VALUES (?, ?, ?, ?, ?)`,
    ).run(randomUUID(), activity.id, nextVersion, JSON.stringify(brief), now);
    db.prepare(
      `UPDATE activities
       SET current_brief_version = ?, selected_plan_version_id = NULL, status = 'draft', preferences_open = 0, preferences_closed = 0, event_date = ?, updated_at = ?
       WHERE id = ?`,
    ).run(nextVersion, brief.dateTime, now, activity.id);
    invalidateActivityReviews(activity.id);
    invalidatePreferenceSnapshots(activity.id);
    db.prepare("UPDATE activities SET preference_generation = preference_generation + 1 WHERE id = ?").run(activity.id);
  });

  return getActivityByOrganizerToken(token)!;
}

export function setPreferencesOpen(token: string, open: boolean): ActivityRecord {
  const activity = getActivityByOrganizerToken(token);
  if (!activity) throw new HttpError("活动不存在或组织者令牌无效", 404);
  assertActivityEditable(activity);
  if (open && activity.status === "draft") {
    throw new HttpError("请先生成三个方案，再开启偏好收集", 409);
  }

  const now = new Date().toISOString();
  const updated: ActivityRecord = {
    ...activity,
    preferencesOpen: open,
    preferencesClosed: !open,
    preferenceGeneration: activity.preferenceGeneration + (open ? 1 : 0),
    status: open
      ? "preferences_open"
      : activity.status === "preferences_open"
        ? "preferences_closed"
        : activity.status,
    updatedAt: now,
  };
  inTransaction(() => {
    getDb()
      .prepare(
        `UPDATE activities
         SET preferences_open = ?, preferences_closed = ?, preference_generation = ?, status = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(open ? 1 : 0, open ? 0 : 1, updated.preferenceGeneration, updated.status, now, activity.id);
    if (open) invalidatePreferenceSnapshots(activity.id);
    else createPreferenceSnapshot(updated);
  });
  return getActivityByOrganizerToken(token)!;
}

export function publicActivity(activity: ActivityRecord) {
  return {
    id: activity.id,
    name: activity.brief.name,
    dateTime: activity.brief.dateTime,
    type: activity.brief.type,
    goal: activity.brief.goal,
    participantCount: activity.brief.participantCount,
    venueType: activity.brief.venueType,
    preferencesOpen: activity.preferencesOpen,
    status: activity.status,
    synthetic: activity.isDemo,
  };
}
