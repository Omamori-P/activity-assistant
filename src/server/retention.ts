import { randomUUID } from "node:crypto";
import { getDb, inTransaction } from "@/server/db";

const RETENTION_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

const childTables = {
  finalPacks: "final_packs",
  reviewIssues: "review_issues",
  reviews: "red_team_reviews",
  planAdjustments: "plan_adjustments",
  planVersions: "plan_versions",
  preferenceSnapshots: "preference_snapshots",
  preferences: "preference_responses",
  aiGenerations: "ai_generations",
  plans: "plans",
  briefVersions: "brief_versions",
} as const;

type DeletionCounts = Record<keyof typeof childTables | "activities", number>;

function activityScope(table: string): string {
  return table === "review_issues"
    ? "review_id IN (SELECT id FROM red_team_reviews WHERE activity_id = ?)"
    : "activity_id = ?";
}

export interface DeletionEvent {
  id: string;
  activityId: string;
  trigger: "organizer" | "retention";
  counts: DeletionCounts;
  deletedAt: string;
}

export function deleteActivityData(activityId: string, trigger: DeletionEvent["trigger"]): DeletionEvent {
  return inTransaction(() => {
    const db = getDb();
    const counts = {} as DeletionCounts;
    for (const [key, table] of Object.entries(childTables)) {
      const where = activityScope(table);
      counts[key as keyof typeof childTables] = Number(
        (db.prepare(`SELECT COUNT(*) AS count FROM ${table} WHERE ${where}`).get(activityId) as { count: number }).count,
      );
      db.prepare(`DELETE FROM ${table} WHERE ${where}`).run(activityId);
    }
    counts.activities = Number((db.prepare("SELECT COUNT(*) AS count FROM activities WHERE id = ?").get(activityId) as { count: number }).count);
    if (!counts.activities) throw new Error("活动不存在");

    db.prepare("DELETE FROM activities WHERE id = ?").run(activityId);

    const event: DeletionEvent = {
      id: randomUUID(),
      activityId,
      trigger,
      counts,
      deletedAt: new Date().toISOString(),
    };
    db.prepare("INSERT INTO deletion_events (id, activity_id, trigger_kind, record_counts_json, deleted_at) VALUES (?, ?, ?, ?, ?)")
      .run(event.id, event.activityId, event.trigger, JSON.stringify(event.counts), event.deletedAt);
    return event;
  });
}

export function purgeExpiredActivities(now = new Date()): DeletionEvent[] {
  const cutoff = new Date(now.getTime() - RETENTION_DAYS * DAY_MS).toISOString();
  const rows = getDb().prepare("SELECT id FROM activities WHERE event_date <= ? ORDER BY event_date").all(cutoff) as Array<{ id: string }>;
  return rows.map((row) => deleteActivityData(row.id, "retention"));
}

export function getDeletionHistory(): DeletionEvent[] {
  const rows = getDb().prepare("SELECT * FROM deletion_events ORDER BY deleted_at DESC LIMIT 100").all() as Array<{
    id: string;
    activity_id: string;
    trigger_kind: DeletionEvent["trigger"];
    record_counts_json: string;
    deleted_at: string;
  }>;
  return rows.map((row) => ({
    id: row.id,
    activityId: row.activity_id,
    trigger: row.trigger_kind,
    counts: JSON.parse(row.record_counts_json),
    deletedAt: row.deleted_at,
  }));
}
