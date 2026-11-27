import { randomUUID } from "node:crypto";
import { AiGenerationError, buildRedTeamPrompt, type RedTeamAiClient } from "@/server/ai";
import type { ActivityRecord } from "@/server/activities";
import { assertActivityEditable } from "@/server/activities";
import { coordinatePlan } from "@/server/coordination";
import { getDb, inTransaction } from "@/server/db";
import { HttpError } from "@/server/http";
import { getCurrentPlanVersion } from "@/server/plan-versions";
import { getPreferenceSummary } from "@/server/preferences";
import { invalidateActivityReviews } from "@/server/review-invalidation";
import {
  reviewPerspectives,
  reviewIssueUpdateSchema,
  reviewSchema,
  type Review,
  type ReviewIssueInput,
} from "@/server/schemas";

export interface ReviewIssue extends ReviewIssueInput {
  id: string;
}

export interface PlanReview extends Review {
  id: string;
  planVersionId: string;
  valid: boolean;
  createdAt: string;
  issues: ReviewIssue[];
}

export interface ReviewReadiness {
  canFinalize: boolean;
  blockers: string[];
  blockingIssues: Array<{
    issueId: string;
    severity: ReviewIssueInput["severity"];
    description: string;
    status: ReviewIssueInput["status"];
  }>;
}

interface ReviewRow {
  id: string;
  plan_version_id: string;
  summary: string;
  valid: number;
  created_at: string;
}

interface IssueRow {
  id: string;
  position: number;
  perspective: ReviewIssueInput["perspective"];
  description: string;
  severity: ReviewIssueInput["severity"];
  rationale: string;
  recommendation: string;
  blocking: number;
  needs_verification: number;
  status: ReviewIssueInput["status"];
  resolution_note: string;
}

function mapReview(row: ReviewRow, issueRows: IssueRow[]): PlanReview {
  return {
    id: row.id,
    planVersionId: row.plan_version_id,
    summary: row.summary,
    valid: row.valid === 1,
    createdAt: row.created_at,
    issues: issueRows.map((issue) => ({
      id: issue.id,
      perspective: issue.perspective,
      description: issue.description,
      severity: issue.severity,
      rationale: issue.rationale,
      recommendation: issue.recommendation,
      blocking: issue.blocking === 1,
      needsVerification: issue.needs_verification === 1,
      status: issue.status,
      resolutionNote: issue.resolution_note,
    })),
  };
}

function getIssues(reviewId: string): IssueRow[] {
  return getDb().prepare("SELECT * FROM review_issues WHERE review_id = ? ORDER BY position").all(reviewId) as unknown as IssueRow[];
}

export function getCurrentReview(activity: ActivityRecord): PlanReview | null {
  const row = getDb().prepare(
    `SELECT * FROM red_team_reviews
     WHERE activity_id = ? AND plan_version_id = ? AND valid = 1 AND status = 'success'
     ORDER BY created_at DESC LIMIT 1`,
  ).get(activity.id, activity.selectedPlanVersionId) as ReviewRow | undefined;
  return row ? mapReview(row, getIssues(row.id)) : null;
}

export function getLatestReview(activity: ActivityRecord): PlanReview | null {
  const row = getDb().prepare(
    "SELECT * FROM red_team_reviews WHERE activity_id = ? ORDER BY created_at DESC LIMIT 1",
  ).get(activity.id) as ReviewRow | undefined;
  return row ? mapReview(row, getIssues(row.id)) : null;
}

export function getReviewReadiness(activity: ActivityRecord): ReviewReadiness {
  const blockers: string[] = [];
  const blockingIssues: ReviewReadiness["blockingIssues"] = [];
  const version = getCurrentPlanVersion(activity);
  if (!version) blockers.push("请先选择活动方案");
  const review = getCurrentReview(activity);
  if (version && !review) blockers.push("当前方案版本尚无有效红队评审");
  const coordination = version ? coordinatePlan(version.plan, getPreferenceSummary(activity.id)) : null;
  if (coordination?.blocking) blockers.push("仍有未解决的饮食、安全或无障碍硬冲突");
  for (const issue of review?.issues ?? []) {
    const unresolvedBlocker = issue.severity !== "P2" && (issue.status === "open" || issue.status === "accepted_risk");
    const unresolvedP2 = issue.severity === "P2" && issue.status === "open";
    const missingAcceptanceNote = issue.severity === "P2" && issue.status === "accepted_risk" && !issue.resolutionNote;
    if (!unresolvedBlocker && !unresolvedP2 && !missingAcceptanceNote) continue;
    blockingIssues.push({ issueId: issue.id, severity: issue.severity, description: issue.description, status: issue.status });
    blockers.push(`${issue.severity} 问题未完成处理：${issue.description}（${issue.id.slice(0, 8)}）`);
  }
  return { canFinalize: blockers.length === 0, blockers, blockingIssues };
}

function validateReview(input: unknown): Review {
  const review = reviewSchema.parse(input);
  const perspectives = new Set(review.issues.map((issue) => issue.perspective));
  if (reviewPerspectives.some((perspective) => !perspectives.has(perspective))) {
    throw new HttpError("红队评审必须覆盖四个视角", 422);
  }
  if (review.issues.some((issue) => issue.blocking !== (issue.severity !== "P2"))) {
    throw new HttpError("P0/P1 必须是阻断问题，P2 必须是非阻断问题", 422);
  }
  if (review.issues.some((issue) => issue.status !== "open" || issue.resolutionNote !== "")) {
    throw new HttpError("AI 生成的评审问题必须为未处理状态", 422);
  }
  return review;
}

function insertGeneration(input: {
  activity: ActivityRecord;
  planVersionId: string;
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
  getDb().prepare(
    `INSERT INTO ai_generations
     (id, activity_id, brief_version, plan_version_id, kind, prompt, raw_response, schema_valid, business_valid, duration_ms, status, error, request_id, created_at)
     VALUES (?, ?, ?, ?, 'red_team', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.activity.id,
    input.activity.currentBriefVersion,
    input.planVersionId,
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

export async function generateReviewForActivity(
  activity: ActivityRecord,
  client: RedTeamAiClient,
): Promise<PlanReview> {
  assertActivityEditable(activity);
  const version = getCurrentPlanVersion(activity);
  if (!version) throw new HttpError("请先选择一个候选方案", 409);
  const coordination = coordinatePlan(version.plan, getPreferenceSummary(activity.id));
  const prompt = buildRedTeamPrompt({ brief: activity.brief, plan: version.plan, review: coordination });
  const startedAt = Date.now();
  let rawResponse: string | undefined;
  let requestId: string | undefined;
  let schemaValid = false;
  let businessValid = false;

  try {
    const result = await client.reviewPlan({ brief: activity.brief, plan: version.plan, review: coordination });
    rawResponse = result.raw;
    requestId = result.requestId;
    const parsed = JSON.parse(rawResponse);
    schemaValid = reviewSchema.safeParse(parsed).success;
    const review = validateReview(parsed);
    businessValid = true;
    const id = randomUUID();
    const now = new Date().toISOString();

    inTransaction(() => {
      insertGeneration({
        activity,
        planVersionId: version.id,
        prompt: result.prompt,
        rawResponse,
        schemaValid,
        businessValid,
        durationMs: Date.now() - startedAt,
        status: "success",
        requestId,
      });
      invalidateActivityReviews(activity.id);
      getDb().prepare(
        `INSERT INTO red_team_reviews
         (id, activity_id, plan_version_id, prompt, raw_response, summary, schema_valid, business_valid, duration_ms, status, request_id, valid, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'success', ?, 1, ?)`,
      ).run(id, activity.id, version.id, result.prompt, result.raw, review.summary, 1, 1, Date.now() - startedAt, requestId ?? null, now);
      const insertIssue = getDb().prepare(
        `INSERT INTO review_issues
         (id, review_id, position, perspective, description, severity, rationale, recommendation, blocking, needs_verification, status, resolution_note, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      review.issues.forEach((issue, position) => {
        insertIssue.run(
          randomUUID(), id, position, issue.perspective, issue.description, issue.severity,
          issue.rationale, issue.recommendation, issue.blocking ? 1 : 0, issue.needsVerification ? 1 : 0,
          issue.status, issue.resolutionNote, now,
        );
      });
    });
    return getCurrentReview(activity)!;
  } catch (error) {
    if (error instanceof AiGenerationError) {
      rawResponse = error.rawResponse ?? rawResponse;
      requestId = error.requestId ?? requestId;
    }
    const message = error instanceof Error ? error.message : "红队评审失败";
    insertGeneration({
      activity,
      planVersionId: version.id,
      prompt,
      rawResponse,
      schemaValid,
      businessValid,
      durationMs: Date.now() - startedAt,
      status: "failed",
      error: message,
      requestId,
    });
    if (error instanceof HttpError && error.status !== 502) throw error;
    throw new HttpError(message, 502);
  }
}

export function updateReviewIssue(
  activity: ActivityRecord,
  issueId: string,
  input: unknown,
): PlanReview {
  assertActivityEditable(activity);
  const review = getCurrentReview(activity);
  if (!review) throw new HttpError("当前方案版本没有有效评审", 409);
  const issue = review.issues.find((candidate) => candidate.id === issueId);
  if (!issue) throw new HttpError("评审问题不存在", 404);
  const update = reviewIssueUpdateSchema.parse(input);
  if (update.status === "accepted_risk" && issue.severity !== "P2") {
    throw new HttpError("P0/P1 问题必须解决，不能接受风险", 409);
  }
  if (update.status === "accepted_risk" && !update.note) {
    throw new HttpError("接受 P2 风险时必须填写原因", 422);
  }
  getDb().prepare("UPDATE review_issues SET status = ?, resolution_note = ? WHERE id = ?")
    .run(update.status, update.note, issueId);
  return getCurrentReview(activity)!;
}
