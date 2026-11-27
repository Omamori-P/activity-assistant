import { randomUUID } from "node:crypto";
import { assertActivityEditable, type ActivityRecord } from "@/server/activities";
import { getDb, inTransaction } from "@/server/db";
import { HttpError } from "@/server/http";
import { getLatestPlans, normalizePlanBudget } from "@/server/plans";
import { planSchema, type Plan, type PlanKind } from "@/server/schemas";
import { invalidateActivityReviews } from "@/server/review-invalidation";

export interface PlanVersion {
  id: string;
  version: number;
  sourceKind: PlanKind;
  plan: Plan;
  createdAt: string;
}

interface PlanVersionRow {
  id: string;
  version: number;
  source_kind: PlanKind;
  plan_json: string;
  created_at: string;
}

function mapPlanVersion(row: PlanVersionRow): PlanVersion {
  return {
    id: row.id,
    version: row.version,
    sourceKind: row.source_kind,
    plan: JSON.parse(row.plan_json) as Plan,
    createdAt: row.created_at,
  };
}

export function getCurrentPlanVersion(activity: ActivityRecord): PlanVersion | null {
  if (!activity.selectedPlanVersionId) return null;
  const row = getDb()
    .prepare("SELECT * FROM plan_versions WHERE id = ? AND activity_id = ?")
    .get(activity.selectedPlanVersionId, activity.id) as PlanVersionRow | undefined;
  return row ? mapPlanVersion(row) : null;
}

export function getPlanVersionHistory(activity: ActivityRecord): PlanVersion[] {
  const rows = getDb()
    .prepare("SELECT * FROM plan_versions WHERE activity_id = ? ORDER BY version")
    .all(activity.id) as unknown as PlanVersionRow[];
  return rows.map(mapPlanVersion);
}

export function selectPlanVersion(activity: ActivityRecord, input: unknown): PlanVersion {
  assertActivityEditable(activity);
  const parsed = planSchema.pick({ kind: true }).parse(input);
  const plans = getLatestPlans(activity.id, activity.currentBriefVersion);
  const plan = plans.find((candidate) => candidate.kind === parsed.kind);
  if (!plan) throw new HttpError("当前简报没有该候选方案，请重新生成", 409);

  const current = getCurrentPlanVersion(activity);
  if (current?.sourceKind === parsed.kind) return current;

  const db = getDb();
  const nextVersion = (db.prepare("SELECT MAX(version) AS version FROM plan_versions WHERE activity_id = ?").get(activity.id) as { version: number | null }).version ?? 0;
  const id = randomUUID();
  const now = new Date().toISOString();
  inTransaction(() => {
    db.prepare(
      `INSERT INTO plan_versions (id, activity_id, brief_version, version, source_kind, plan_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(id, activity.id, activity.currentBriefVersion, nextVersion + 1, plan.kind, JSON.stringify(plan), now);
    db.prepare(
      "UPDATE activities SET selected_plan_version_id = ?, status = ?, updated_at = ? WHERE id = ?",
    ).run(id, activity.preferencesOpen ? "preferences_open" : "plan_selected", now, activity.id);
    invalidateActivityReviews(activity.id);
  });
  return { id, version: nextVersion + 1, sourceKind: plan.kind, plan, createdAt: now };
}

export function savePlanVersion(activity: ActivityRecord, input: unknown): PlanVersion {
  assertActivityEditable(activity);
  const current = getCurrentPlanVersion(activity);
  if (!current) throw new HttpError("请先选择一个候选方案", 409);
  const draft = planSchema.parse(input);
  if (draft.kind !== current.sourceKind) throw new HttpError("只能编辑当前选中的方案", 409);
  const plan = normalizePlanBudget(draft);
  if (plan.totalBudget > activity.brief.budget) {
    throw new HttpError(`方案总预算 ¥${plan.totalBudget} 超过活动预算 ¥${activity.brief.budget}`, 422);
  }

  const db = getDb();
  const id = randomUUID();
  const now = new Date().toISOString();
  const version = current.version + 1;
  inTransaction(() => {
    db.prepare(
      `INSERT INTO plan_versions (id, activity_id, brief_version, version, source_kind, plan_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(id, activity.id, activity.currentBriefVersion, version, plan.kind, JSON.stringify(plan), now);
    db.prepare(
      "UPDATE activities SET selected_plan_version_id = ?, status = ?, updated_at = ? WHERE id = ?",
    ).run(id, activity.preferencesOpen ? "preferences_open" : "plan_selected", now, activity.id);
    invalidateActivityReviews(activity.id);
  });
  return { id, version, sourceKind: plan.kind, plan, createdAt: now };
}
