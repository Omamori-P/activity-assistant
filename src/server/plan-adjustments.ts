import { randomUUID } from "node:crypto";
import { z, ZodError } from "zod";
import {
  AiGenerationError,
  buildPlanAdjustmentPrompt,
  type PlanAdjustmentAiClient,
} from "@/server/ai";
import { insertAiGeneration } from "@/server/ai-generations";
import { assertActivityEditable, getActivityById, type ActivityRecord } from "@/server/activities";
import { coordinatePlan } from "@/server/coordination";
import { getDb, inTransaction } from "@/server/db";
import { HttpError } from "@/server/http";
import { normalizePlanBudget } from "@/server/plans";
import {
  appendPlanVersion,
  getCurrentPlanVersion,
  validatePlanForVersion,
  type PlanVersion,
} from "@/server/plan-versions";
import {
  createPreferenceSnapshot,
  getPreferenceSnapshot,
  getPreferenceSummary,
  isPreferenceSnapshotCurrent,
  type PreferenceSummary,
} from "@/server/preferences";
import {
  adjustmentSuggestionSchema,
  hardConflictLinkSchema,
  planSchema,
  type AdjustmentSuggestion,
  type HardConflictLink,
  type Plan,
} from "@/server/schemas";

export interface PlanAdjustmentRecord {
  id: string;
  planVersionId: string;
  preferenceSnapshotId: string;
  generationId: string;
  suggestion: Omit<AdjustmentSuggestion, "plan" | "hardConflictLinks"> & { plan: Plan; hardConflictLinks: HardConflictLink[] };
  status: "pending" | "adopted" | "discarded" | "stale";
  createdAt: string;
  decidedAt: string | null;
}

interface AdjustmentRow {
  id: string;
  plan_version_id: string;
  preference_snapshot_id: string;
  generation_id: string;
  suggestion_json: string;
  status: PlanAdjustmentRecord["status"];
  created_at: string;
  decided_at: string | null;
}

const confirmSchema = z.object({
  adjustmentId: z.string().min(1),
  plan: planSchema,
  hardConflictLinks: z.array(hardConflictLinkSchema).max(200),
});

function mapAdjustment(row: AdjustmentRow): PlanAdjustmentRecord {
  const suggestion = JSON.parse(row.suggestion_json) as AdjustmentSuggestion;
  return {
    id: row.id,
    planVersionId: row.plan_version_id,
    preferenceSnapshotId: row.preference_snapshot_id,
    generationId: row.generation_id,
    suggestion: {
      ...suggestion,
      plan: { ...suggestion.plan, totalBudget: normalizePlanBudget(suggestion.plan).totalBudget },
      hardConflictLinks: suggestion.hardConflictLinks as unknown as HardConflictLink[],
    },
    status: row.status,
    createdAt: row.created_at,
    decidedAt: row.decided_at,
  };
}

function getAdjustment(activity: ActivityRecord, adjustmentId: string): PlanAdjustmentRecord {
  const row = getDb().prepare("SELECT * FROM plan_adjustments WHERE id = ? AND activity_id = ?").get(adjustmentId, activity.id) as AdjustmentRow | undefined;
  if (!row) throw new HttpError("方案调整建议不存在", 404);
  return mapAdjustment(row);
}

export function getAdjustmentState(activity: ActivityRecord): {
  canGenerate: boolean;
  disabledReason: string | null;
  latest: PlanAdjustmentRecord | null;
  history: PlanAdjustmentRecord[];
} {
  const current = getCurrentPlanVersion(activity);
  const summary = getPreferenceSummary(activity.id);
  const disabledReason = !current
    ? "请先选择活动方案"
    : !activity.preferencesClosed || activity.preferencesOpen
      ? "请先关闭偏好收集"
      : !summary.sampleSufficient
        ? "至少需要 3 份有效回答"
        : activity.status === "finalized"
          ? "执行包已锁定"
          : null;
  const rows = getDb().prepare("SELECT * FROM plan_adjustments WHERE activity_id = ? ORDER BY created_at DESC").all(activity.id) as unknown as AdjustmentRow[];
  const history = rows.map(mapAdjustment);
  const latest = history.find((record) => record.status === "pending" && record.planVersionId === current?.id
    && isPreferenceSnapshotCurrent(getPreferenceSnapshot(record.preferenceSnapshotId, activity), activity)) ?? null;
  return { canGenerate: !disabledReason, disabledReason, latest, history };
}

function aiPreferences(summary: PreferenceSummary) {
  return {
    total: summary.total,
    sampleSufficient: summary.sampleSufficient,
    dimensions: summary.dimensions,
    softConflicts: summary.softConflicts,
    hardConflicts: summary.hardConflicts.map((conflict, index) => ({
      conflictKey: `conflict-${index + 1}`,
      type: conflict.type,
      text: conflict.text,
    })),
  };
}

function validateSuggestion(
  activity: ActivityRecord,
  current: PlanVersion,
  summary: PreferenceSummary,
  parsed: z.infer<typeof adjustmentSuggestionSchema>,
): PlanAdjustmentRecord["suggestion"] {
  if (parsed.unresolvedConstraints.length) throw new HttpError("AI 建议仍包含无法满足的硬约束", 422);
  if (parsed.plan.kind !== current.sourceKind) throw new HttpError("AI 调整必须保留原方案类型", 422);
  const links: HardConflictLink[] = [];
  for (const link of parsed.hardConflictLinks) {
    const index = Number(link.conflictKey.replace("conflict-", "")) - 1;
    const conflict = summary.hardConflicts[index];
    if (!conflict || link.conflictKey !== `conflict-${index + 1}`) throw new HttpError("AI 建议包含未知硬冲突", 422);
    links.push({ conflictId: conflict.conflictId, responseId: conflict.responseId, riskId: link.riskId });
  }
  const plan = validatePlanForVersion(activity, current, summary, parsed.plan, links);
  if (links.length !== summary.hardConflicts.length) throw new HttpError("AI 建议未覆盖全部硬冲突", 422);
  if (coordinatePlan(plan, summary, links).blocking) throw new HttpError("AI 建议无法满足全部硬冲突", 422);
  return { ...parsed, plan, hardConflictLinks: links };
}

export async function generatePlanAdjustment(activity: ActivityRecord, client: PlanAdjustmentAiClient): Promise<PlanAdjustmentRecord> {
  assertActivityEditable(activity);
  const current = getCurrentPlanVersion(activity);
  const summary = getPreferenceSummary(activity.id);
  if (!current) throw new HttpError("请先选择活动方案", 409);
  if (activity.preferencesOpen || !activity.preferencesClosed) throw new HttpError("请先关闭偏好收集", 409);
  if (!summary.sampleSufficient) throw new HttpError("至少需要 3 份有效回答才能生成调整建议", 409);
  const snapshot = createPreferenceSnapshot(activity);
  const preferences = aiPreferences(summary);
  const prompt = buildPlanAdjustmentPrompt({ brief: activity.brief, plan: current.plan, preferences });
  const startedAt = Date.now();
  let rawResponse: string | undefined;
  let requestId: string | undefined;
  let schemaValid = false;
  let businessValid = false;
  try {
    const result = await client.adjustPlan({ brief: activity.brief, plan: current.plan, preferences });
    const latestActivity = getActivityById(activity.id)!;
    if (
      latestActivity.preferencesOpen
      || latestActivity.status === "finalized"
      || latestActivity.selectedPlanVersionId !== current.id
      || !isPreferenceSnapshotCurrent(snapshot, latestActivity)
    ) {
      throw new HttpError("方案或偏好已变化，请重新生成调整建议", 409);
    }
    rawResponse = result.raw;
    requestId = result.requestId;
    const parsedJson = JSON.parse(rawResponse);
    schemaValid = adjustmentSuggestionSchema.safeParse(parsedJson).success;
    const parsed = adjustmentSuggestionSchema.parse(parsedJson);
    const suggestion = validateSuggestion(activity, current, summary, parsed);
    businessValid = true;
    const id = randomUUID();
    const now = new Date().toISOString();
    inTransaction(() => {
      const generationId = insertAiGeneration({
        activity, planVersionId: current.id, kind: "plan_adjustment", prompt: result.prompt, rawResponse, schemaValid, businessValid,
        durationMs: Date.now() - startedAt, status: "success", requestId,
      });
      getDb().prepare("UPDATE plan_adjustments SET status = 'stale', decided_at = ? WHERE activity_id = ? AND status = 'pending'").run(now, activity.id);
      getDb().prepare(
        "INSERT INTO plan_adjustments (id, activity_id, plan_version_id, preference_snapshot_id, generation_id, suggestion_json, status, created_at) VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)",
      ).run(id, activity.id, current.id, snapshot.id, generationId, JSON.stringify(suggestion), now);
    });
    return getAdjustment(activity, id);
  } catch (error) {
    if (error instanceof AiGenerationError) {
      rawResponse = error.rawResponse ?? rawResponse;
      requestId = error.requestId ?? requestId;
    }
    insertAiGeneration({
      activity, planVersionId: current.id, kind: "plan_adjustment", prompt, rawResponse, schemaValid, businessValid,
      durationMs: Date.now() - startedAt, status: "failed",
      error: error instanceof Error ? error.message : "AI 方案调整失败", requestId,
    });
    if (error instanceof ZodError) throw new HttpError("AI 输出结构不符合调整建议契约", 422);
    if (error instanceof HttpError) throw error;
    throw new HttpError(error instanceof Error ? error.message : "AI 方案调整失败", 502);
  }
}

export function confirmPlanAdjustment(activity: ActivityRecord, input: unknown): PlanVersion {
  assertActivityEditable(activity);
  const parsed = confirmSchema.parse(input);
  const record = getAdjustment(activity, parsed.adjustmentId);
  const current = getCurrentPlanVersion(activity);
  if (!current || record.status !== "pending" || record.planVersionId !== current.id) throw new HttpError("调整建议已过期或当前方案已变化", 409);
  const snapshot = getPreferenceSnapshot(record.preferenceSnapshotId, activity);
  if (!isPreferenceSnapshotCurrent(snapshot, activity)) {
    getDb().prepare("UPDATE plan_adjustments SET status = 'stale', decided_at = ? WHERE id = ?").run(new Date().toISOString(), record.id);
    throw new HttpError("偏好快照已过期，请重新生成调整建议", 409);
  }
  if (parsed.plan.kind !== current.sourceKind) throw new HttpError("只能确认当前方案类型的调整", 422);
  const summary = getPreferenceSummary(activity.id);
  const plan = validatePlanForVersion(activity, current, summary, parsed.plan, parsed.hardConflictLinks);
  if (coordinatePlan(plan, summary, parsed.hardConflictLinks).blocking) throw new HttpError("请先覆盖全部硬冲突再确认调整", 422);
  return appendPlanVersion(activity, {
    plan,
    sourceType: "ai_preference_adjustment",
    parentVersionId: current.id,
    preferenceSnapshotId: snapshot!.id,
    adjustmentId: record.id,
    hardConflictLinks: parsed.hardConflictLinks,
    beforeCommit: () => getDb().prepare("UPDATE plan_adjustments SET status = 'adopted', decided_at = ? WHERE id = ?").run(new Date().toISOString(), record.id),
  });
}

export function discardPlanAdjustment(activity: ActivityRecord, adjustmentId: string): PlanAdjustmentRecord {
  assertActivityEditable(activity);
  const record = getAdjustment(activity, adjustmentId);
  if (record.status !== "pending") throw new HttpError("只能丢弃待确认建议", 409);
  getDb().prepare("UPDATE plan_adjustments SET status = 'discarded', decided_at = ? WHERE id = ?").run(new Date().toISOString(), adjustmentId);
  return getAdjustment(activity, adjustmentId);
}
