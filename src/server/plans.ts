import { randomUUID } from "node:crypto";
import { AiGenerationError, buildPlanPrompt, type PlanAiClient } from "@/server/ai";
import { assertActivityEditable, type ActivityRecord } from "@/server/activities";
import { getDb, inTransaction } from "@/server/db";
import { HttpError } from "@/server/http";
import {
  planKinds,
  plansSchema,
  type Brief,
  type Plan,
  type PlanDraft,
} from "@/server/schemas";
import { invalidateActivityReviews } from "@/server/review-invalidation";

interface PlanRow {
  plan_json: string;
}

function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function normalizePlanBudget(plan: PlanDraft): Plan {
  const items = plan.budgetItems.filter((item) => item.category !== "预备金");
  const subtotal = roundMoney(items.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0));
  const contingency = roundMoney(subtotal * 0.1);
  return {
    ...plan,
    budgetItems: [
      ...items,
      { category: "预备金", name: "预备金", quantity: 1, unitPrice: contingency },
    ],
    totalBudget: roundMoney(subtotal + contingency),
  };
}

function validateBusinessRules(input: unknown, brief: Brief): Plan[] {
  const parsed = plansSchema.safeParse(input);
  if (!parsed.success) {
    throw new HttpError("AI 输出结构不符合方案契约", 422);
  }

  const drafts = parsed.data.plans;
  const kinds = new Set(drafts.map((plan) => plan.kind));
  if (kinds.size !== 3 || planKinds.some((kind) => !kinds.has(kind))) {
    throw new HttpError("三个方案必须分别包含省钱版、高参与版和易执行版", 422);
  }
  if (new Set(drafts.map((plan) => plan.name)).size !== 3) {
    throw new HttpError("三个方案名称不能重复", 422);
  }
  if (new Set(drafts.map((plan) => JSON.stringify(plan.flow))).size !== 3) {
    throw new HttpError("三个方案流程不能完全相同", 422);
  }

  const plans = drafts.map(normalizePlanBudget);
  const overBudget = plans.find((plan) => plan.totalBudget > brief.budget);
  if (overBudget) {
    throw new HttpError(`${overBudget.kind}总预算 ¥${overBudget.totalBudget} 超过活动预算 ¥${brief.budget}`, 422);
  }
  return plans;
}

function insertGenerationRecord(input: {
  activityId: string;
  briefVersion: number;
  prompt: string;
  rawResponse?: string;
  schemaValid: boolean;
  businessValid: boolean;
  durationMs: number;
  status: "success" | "failed";
  error?: string;
  requestId?: string;
}): string {
  const id = randomUUID();
  getDb()
    .prepare(
      `INSERT INTO ai_generations
       (id, activity_id, brief_version, kind, prompt, raw_response, schema_valid, business_valid, duration_ms, status, error, request_id, created_at)
       VALUES (?, ?, ?, 'plans', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      id,
      input.activityId,
      input.briefVersion,
      input.prompt,
      input.rawResponse ?? null,
      input.schemaValid ? 1 : 0,
      input.businessValid ? 1 : 0,
      input.durationMs,
      input.status,
      input.error ?? null,
      input.requestId ?? null,
      new Date().toISOString(),
    );
  return id;
}

export async function generatePlansForActivity(
  activity: ActivityRecord,
  client: PlanAiClient,
): Promise<Plan[]> {
  assertActivityEditable(activity);
  const startedAt = Date.now();
  let rawResponse: string | undefined;
  let requestId: string | undefined;
  let schemaValid = false;
  let businessValid = false;

  try {
    const result = await client.generatePlans(activity.brief);
    rawResponse = result.raw;
    requestId = result.requestId;
    const parsedJson = JSON.parse(rawResponse);
    schemaValid = plansSchema.safeParse(parsedJson).success;
    const plans = validateBusinessRules(parsedJson, activity.brief);
    businessValid = true;
    const durationMs = Date.now() - startedAt;
    const generationId = insertGenerationRecord({
      activityId: activity.id,
      briefVersion: activity.currentBriefVersion,
      prompt: result.prompt,
      rawResponse,
      schemaValid,
      businessValid,
      durationMs,
      status: "success",
      requestId,
    });

    inTransaction(() => {
      const insertPlan = getDb().prepare(
        `INSERT INTO plans
         (id, activity_id, brief_version, generation_id, kind, name, total_budget, prep_hours, plan_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      const now = new Date().toISOString();
      for (const plan of plans) {
        insertPlan.run(
          randomUUID(),
          activity.id,
          activity.currentBriefVersion,
          generationId,
          plan.kind,
          plan.name,
          plan.totalBudget,
          plan.prepHours,
          JSON.stringify(plan),
          now,
        );
      }
      getDb()
        .prepare("UPDATE activities SET status = 'plans_generated', selected_plan_version_id = NULL, preferences_open = 0, updated_at = ? WHERE id = ?")
        .run(now, activity.id);
      invalidateActivityReviews(activity.id);
    });

    return plans;
  } catch (error) {
    const durationMs = Date.now() - startedAt;
    if (error instanceof AiGenerationError) {
      rawResponse = error.rawResponse ?? rawResponse;
      requestId = error.requestId ?? requestId;
    }
    const message = error instanceof Error ? error.message : "AI 生成失败";
    insertGenerationRecord({
      activityId: activity.id,
      briefVersion: activity.currentBriefVersion,
      prompt: buildPlanPrompt(activity.brief),
      rawResponse,
      schemaValid,
      businessValid,
      durationMs,
      status: "failed",
      error: message,
      requestId,
    });
    if (error instanceof HttpError) throw error;
    throw new HttpError(message, 502);
  }
}

export function getLatestPlans(activityId: string, briefVersion: number): Plan[] {
  const generation = getDb()
    .prepare(
      `SELECT id FROM ai_generations
       WHERE activity_id = ? AND brief_version = ? AND kind = 'plans' AND status = 'success'
       ORDER BY created_at DESC LIMIT 1`,
    )
    .get(activityId, briefVersion) as { id: string } | undefined;
  if (!generation) return [];

  const rows = getDb()
    .prepare("SELECT plan_json FROM plans WHERE activity_id = ? AND brief_version = ? AND generation_id = ? ORDER BY kind")
    .all(activityId, briefVersion, generation.id) as unknown as PlanRow[];
  return rows.map((row) => JSON.parse(row.plan_json) as Plan);
}
