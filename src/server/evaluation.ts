import { z } from "zod";
import { normalizePlanBudget } from "@/server/plans";
import { briefSchema, plansSchema } from "@/server/schemas";

const annotationSchema = z.object({
  id: z.string(),
  description: z.string(),
  keywords: z.array(z.string().min(1)).min(1),
});

const planRunSchema = z.object({
  sampleId: z.string(),
  brief: briefSchema,
  rawResponse: z.string().nullable(),
  schemaValid: z.boolean(),
  businessValid: z.boolean(),
  durationMs: z.number().nonnegative(),
  status: z.enum(["success", "failed"]),
  error: z.string().nullable().optional(),
  requestId: z.string().nullable().optional(),
});

const summarySchema = z.object({
  repeatedSampleId: z.string(),
  planRuns: z.array(planRunSchema).min(1).max(100),
  review: z.object({
    annotations: z.array(annotationSchema).min(1),
    issues: z.array(z.object({ description: z.string(), rationale: z.string(), recommendation: z.string() })).min(1),
  }),
  hardConflicts: z.object({
    annotations: z.array(annotationSchema).min(1),
    coordination: z.object({ hardConflicts: z.array(z.object({ type: z.string(), text: z.string() })) }),
  }),
});

function rate(hit: number, total: number): number {
  return total ? Math.round((hit / total) * 1000) / 10 : 0;
}

function includesKeywords(text: string, keywords: string[]): boolean {
  const normalized = text.toLowerCase();
  return keywords.some((keyword) => normalized.includes(keyword.toLowerCase()));
}

export function summarizeEvaluation(input: unknown) {
  const data = summarySchema.parse(input);
  let schemaValidCount = 0;
  let retainedCount = 0;
  let compliantPlans = 0;
  let parsedPlans = 0;
  const failures: Array<{ sampleId: string; error: string }> = [];
  const signatures = new Map<string, string[]>();

  const runs = data.planRuns.map((run) => {
    let parsed: ReturnType<typeof plansSchema.safeParse>;
    try {
      parsed = plansSchema.safeParse(JSON.parse(run.rawResponse ?? ""));
    } catch {
      parsed = { success: false } as ReturnType<typeof plansSchema.safeParse>;
    }
    const structureValid = run.schemaValid && parsed.success;
    if (structureValid) schemaValidCount += 1;
    const retained = structureValid && run.businessValid && run.status === "success";
    if (retained) retainedCount += 1;

    let planNames: string[] = [];
    let budgetCompliant = false;
    if (parsed.success) {
      const plans = parsed.data.plans.map(normalizePlanBudget);
      planNames = plans.map((plan) => plan.name);
      const compliant = plans.filter((plan) => plan.totalBudget <= run.brief.budget).length;
      compliantPlans += compliant;
      parsedPlans += plans.length;
      budgetCompliant = compliant === plans.length;
      const signature = JSON.stringify(plans);
      signatures.set(run.sampleId, [...(signatures.get(run.sampleId) ?? []), signature]);
    }
    if (!retained) failures.push({ sampleId: run.sampleId, error: run.error || (structureValid ? "业务规则校验失败" : "结构校验失败") });
    return { sampleId: run.sampleId, structureValid, retained, budgetCompliant, planNames, durationMs: run.durationMs, requestId: run.requestId ?? null };
  });

  const repeated = signatures.get(data.repeatedSampleId) ?? [];
  const repeatedGenerationDistinct = repeated.length === 3 && new Set(repeated).size === 3;
  const issueTexts = data.review.issues.map((issue) => `${issue.description} ${issue.rationale} ${issue.recommendation}`);
  const riskMatches = data.review.annotations.map((annotation) => ({
    id: annotation.id,
    description: annotation.description,
    hit: issueTexts.some((text) => includesKeywords(text, annotation.keywords)),
  }));
  const hardConflictMatches = data.hardConflicts.annotations.map((annotation) => ({
    id: annotation.id,
    description: annotation.description,
    hit: data.hardConflicts.coordination.hardConflicts.some((conflict) => includesKeywords(`${conflict.type} ${conflict.text}`, annotation.keywords)),
  }));
  const metrics = {
    planAttempts: data.planRuns.length,
    schemaValidCount,
    retainedCount,
    structuredEffectiveRate: rate(schemaValidCount, data.planRuns.length),
    retainedStructureRate: rate(retainedCount, schemaValidCount),
    budgetAdherenceRate: rate(compliantPlans, parsedPlans),
    repeatedGenerationDistinct,
    riskHitRate: rate(riskMatches.filter((match) => match.hit).length, riskMatches.length),
    hardConflictIdentificationRate: rate(hardConflictMatches.filter((match) => match.hit).length, hardConflictMatches.length),
  };
  const acceptance = {
    structured: metrics.structuredEffectiveRate === 100 && metrics.retainedStructureRate === 100,
    budget: metrics.budgetAdherenceRate >= 90,
    repeated: metrics.repeatedGenerationDistinct,
    risk: metrics.riskHitRate >= 80,
    hardConflict: metrics.hardConflictIdentificationRate === 100,
  };
  return { metrics, acceptance, runs, failures, riskMatches, hardConflictMatches };
}
