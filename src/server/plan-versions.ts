import { randomUUID } from "node:crypto";
import type { PlanVersionSource } from "@/lib/plan-source";
import { assertActivityEditable, getActivityById, type ActivityRecord } from "@/server/activities";
import { getDb, inTransaction } from "@/server/db";
import { HttpError } from "@/server/http";
import { getLatestPlans, normalizePlanBudget } from "@/server/plans";
import {
  createPreferenceSnapshot,
  getPreferenceSnapshot,
  getPreferenceSummary,
  isPreferenceSnapshotCurrent,
  type PreferenceSnapshot,
  type PreferenceSummary,
} from "@/server/preferences";
import { invalidateActivityReviews } from "@/server/review-invalidation";
import {
  planSchema,
  planVersionInputSchema,
  type HardConflictLink,
  type Plan,
  type PlanDraft,
  type PlanKind,
} from "@/server/schemas";


export interface PlanProvenance {
  id: string;
  version: number;
  sourceType: PlanVersionSource;
  parentVersionId: string | null;
  preferenceSnapshotId: string | null;
  adjustmentId: string | null;
  createdAt: string;
}

export interface PlanVersion extends PlanProvenance {
  sourceKind: PlanKind;
  plan: Plan;
  hardConflictLinks: HardConflictLink[];
  preferenceSnapshot: PreferenceSnapshot | null;
  preferenceStatus: "current" | "changed" | "not_coordinated";
  provenance: PlanProvenance[];
}

interface PlanVersionRow {
  id: string;
  version: number;
  source_kind: PlanKind;
  source_type: PlanVersionSource;
  parent_version_id: string | null;
  preference_snapshot_id: string | null;
  adjustment_id: string | null;
  conflict_links_json: string;
  plan_json: string;
  created_at: string;
}

function mapPlanVersion(row: PlanVersionRow, activity: ActivityRecord): PlanVersion {
  const snapshot = getPreferenceSnapshot(row.preference_snapshot_id, activity);
  const version: PlanVersion = {
    id: row.id,
    version: row.version,
    sourceKind: row.source_kind,
    sourceType: row.source_type,
    parentVersionId: row.parent_version_id,
    preferenceSnapshotId: row.preference_snapshot_id,
    adjustmentId: row.adjustment_id,
    hardConflictLinks: JSON.parse(row.conflict_links_json) as HardConflictLink[],
    plan: JSON.parse(row.plan_json) as Plan,
    createdAt: row.created_at,
    preferenceSnapshot: snapshot,
    preferenceStatus: snapshot ? (isPreferenceSnapshotCurrent(snapshot, activity) ? "current" : "changed") : "not_coordinated",
    provenance: [],
  };
  return version;
}

function withProvenance(version: PlanVersion, activity: ActivityRecord): PlanVersion {
  const chain: PlanProvenance[] = [];
  const visited = new Set<string>();
  let row: PlanVersionRow | null = readVersion(activity, version.id);
  while (row && !visited.has(row.id)) {
    visited.add(row.id);
    chain.push({
      id: row.id,
      version: row.version,
      sourceType: row.source_type,
      parentVersionId: row.parent_version_id,
      preferenceSnapshotId: row.preference_snapshot_id,
      adjustmentId: row.adjustment_id,
      createdAt: row.created_at,
    });
    row = row.parent_version_id ? readVersion(activity, row.parent_version_id) : null;
  }
  return { ...version, provenance: chain.reverse() };
}

function readVersion(activity: ActivityRecord, versionId: string): PlanVersionRow {
  const row = getDb().prepare("SELECT * FROM plan_versions WHERE id = ? AND activity_id = ?").get(versionId, activity.id) as PlanVersionRow | undefined;
  if (!row) throw new HttpError("方案版本不存在", 404);
  if (row.source_type === "legacy_unsupported") throw new HttpError("旧实验方案版本不支持读取，请重新生成方案", 409);
  return row;
}

export function getCurrentPlanVersion(activity: ActivityRecord): PlanVersion | null {
  if (!activity.selectedPlanVersionId) return null;
  return withProvenance(mapPlanVersion(readVersion(activity, activity.selectedPlanVersionId), activity), activity);
}

export function getPlanVersionHistory(activity: ActivityRecord): PlanVersion[] {
  const rows = getDb().prepare("SELECT * FROM plan_versions WHERE activity_id = ? ORDER BY version").all(activity.id) as unknown as PlanVersionRow[];
  return rows.map((row) => {
    if (row.source_type === "legacy_unsupported") throw new HttpError("存在旧实验方案版本，请重新生成方案", 409);
    return mapPlanVersion(row, activity);
  });
}

export function assignRiskIds(plan: Plan, current: PlanVersion | null): Plan {
  const explicitIds = new Set(plan.risks.flatMap((risk) => risk.id ? [risk.id] : []));
  if (explicitIds.size !== plan.risks.filter((risk) => risk.id).length) {
    throw new HttpError("风险预案标识不能重复", 422);
  }
  const usedIds = new Set<string>();
  const risksByIdentity = new Map<string, string[]>();
  for (const risk of current?.plan.risks ?? []) {
    if (!risk.id || explicitIds.has(risk.id)) continue;
    const key = JSON.stringify([risk.trigger, risk.action]);
    risksByIdentity.set(key, [...(risksByIdentity.get(key) ?? []), risk.id]);
  }
  const risks = plan.risks.map((risk) => {
    const key = JSON.stringify([risk.trigger, risk.action]);
    const candidates = risksByIdentity.get(key) ?? [];
    const id = risk.id ?? candidates.shift() ?? `risk-${randomUUID()}`;
    if (usedIds.has(id)) throw new HttpError("风险预案标识不能重复", 422);
    usedIds.add(id);
    return { ...risk, id };
  });
  return { ...plan, risks };
}

export function validateConflictLinks(
  plan: Plan,
  links: HardConflictLink[],
  conflicts: Array<Pick<HardConflictLink, "conflictId" | "responseId">>,
): void {
  const risks = new Set(plan.risks.map((risk) => risk.id));
  const conflictPairs = new Set(conflicts.map((conflict) => `${conflict.conflictId}:${conflict.responseId}`));
  const coveredConflicts = new Set<string>();
  for (const link of links) {
    if (!risks.has(link.riskId)) throw new HttpError("硬冲突关联的风险动作不存在", 422);
    if (!conflictPairs.has(`${link.conflictId}:${link.responseId}`)) throw new HttpError("硬冲突关联不存在或回答标识不匹配", 422);
    if (coveredConflicts.has(link.conflictId)) throw new HttpError("每条硬冲突只能关联一个风险动作", 422);
    coveredConflicts.add(link.conflictId);
  }
}

export function validatePlanForVersion(
  activity: ActivityRecord,
  current: PlanVersion,
  summary: PreferenceSummary,
  draft: PlanDraft,
  links: HardConflictLink[],
): Plan {
  const plan = assignRiskIds(normalizePlanBudget(draft), current);
  if (plan.totalBudget > activity.brief.budget) {
    throw new HttpError(`方案总预算 ¥${plan.totalBudget} 超过活动预算 ¥${activity.brief.budget}`, 422);
  }
  validateConflictLinks(plan, links, summary.hardConflicts);
  return plan;
}

export function appendPlanVersion(activity: ActivityRecord, input: {
  plan: Plan;
  sourceType: PlanVersionSource;
  parentVersionId: string | null;
  preferenceSnapshotId: string | null;
  adjustmentId: string | null;
  hardConflictLinks: HardConflictLink[];
  beforeCommit?: () => void;
}): PlanVersion {
  const db = getDb();
  const nextVersion = (db.prepare("SELECT MAX(version) AS version FROM plan_versions WHERE activity_id = ?").get(activity.id) as { version: number | null }).version ?? 0;
  const id = randomUUID();
  const now = new Date().toISOString();
  inTransaction(() => {
    db.prepare(
      `INSERT INTO plan_versions
       (id, activity_id, brief_version, version, source_kind, source_type, parent_version_id, preference_snapshot_id, adjustment_id, conflict_links_json, plan_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(id, activity.id, activity.currentBriefVersion, nextVersion + 1, input.plan.kind, input.sourceType, input.parentVersionId, input.preferenceSnapshotId, input.adjustmentId, JSON.stringify(input.hardConflictLinks), JSON.stringify(input.plan), now);
    db.prepare("UPDATE activities SET selected_plan_version_id = ?, status = ?, final_pack_id = ?, updated_at = ? WHERE id = ?")
      .run(id, activity.preferencesOpen ? "preferences_open" : "plan_selected", input.sourceType === "final_pack_revision" ? null : activity.finalPackId, now, activity.id);
    invalidateActivityReviews(activity.id);
    input.beforeCommit?.();
    getDb().prepare("UPDATE plan_adjustments SET status = 'stale', decided_at = ? WHERE activity_id = ? AND status = 'pending'").run(now, activity.id);
  });
  return getCurrentPlanVersion(getActivityById(activity.id)!)!;
}

export function selectPlanVersion(activity: ActivityRecord, input: unknown): PlanVersion {
  assertActivityEditable(activity);
  const parsed = planSchema.pick({ kind: true }).parse(input);
  const plans = getLatestPlans(activity.id, activity.currentBriefVersion);
  const plan = plans.find((candidate) => candidate.kind === parsed.kind);
  if (!plan) throw new HttpError("当前简报没有该候选方案，请重新生成", 409);
  const current = getCurrentPlanVersion(activity);
  if (current?.sourceKind === parsed.kind) return current;
  const identifiedPlan = assignRiskIds(normalizePlanBudget(plan), null);
  return appendPlanVersion(activity, {
    plan: identifiedPlan,
    sourceType: "candidate_selection",
    parentVersionId: null,
    preferenceSnapshotId: null,
    adjustmentId: null,
    hardConflictLinks: [],
  });
}

export function savePlanVersion(activity: ActivityRecord, input: unknown): PlanVersion {
  assertActivityEditable(activity);
  const current = getCurrentPlanVersion(activity);
  if (!current) throw new HttpError("请先选择一个候选方案", 409);
  const raw = input && typeof input === "object" && "plan" in input
    ? planVersionInputSchema.parse(input)
    : { plan: planSchema.parse(input), hardConflictLinks: [] };
  if (raw.plan.kind !== current.sourceKind) throw new HttpError("只能编辑当前选中的方案", 409);
  const summary = getPreferenceSummary(activity.id);
  const plan = validatePlanForVersion(activity, current, summary, raw.plan, raw.hardConflictLinks);
  const covered = new Set(raw.hardConflictLinks.map((link) => link.conflictId));
  if (summary.hardConflicts.some((conflict) => !covered.has(conflict.conflictId))) {
    throw new HttpError("请先覆盖全部硬冲突再保存方案", 422);
  }
  let preferenceSnapshotId = current.preferenceSnapshotId;
  if (!activity.preferencesOpen && !isPreferenceSnapshotCurrent(current.preferenceSnapshot, activity)) {
    const snapshot = createPreferenceSnapshot(activity);
    preferenceSnapshotId = snapshot.id;
  }
  return appendPlanVersion(activity, {
    plan,
    sourceType: "manual_edit",
    parentVersionId: current.id,
    preferenceSnapshotId,
    adjustmentId: current.adjustmentId,
    hardConflictLinks: raw.hardConflictLinks,
  });
}
