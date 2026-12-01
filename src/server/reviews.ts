import { randomUUID } from "node:crypto";
import { AiGenerationError, buildRedTeamPrompt, type RedTeamAiClient } from "@/server/ai";
import { insertAiGeneration } from "@/server/ai-generations";
import type { ActivityRecord } from "@/server/activities";
import { assertActivityEditable } from "@/server/activities";
import { coordinatePlan } from "@/server/coordination";
import { getDb, inTransaction } from "@/server/db";
import { HttpError } from "@/server/http";
import { getCurrentPlanVersion } from "@/server/plan-versions";
import { getPreferenceSummary, isPreferenceSnapshotCurrent } from "@/server/preferences";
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

const reviewTextLabels: Record<string, string> = {
  name: "活动名称",
  dateTime: "活动时间",
  type: "活动类型",
  goal: "活动目标",
  participantCount: "参与人数",
  budget: "总预算",
  durationHours: "活动时长",
  venueType: "场地类型",
  preparationDays: "准备天数",
  organizerCount: "组织者人数",
  candidateTimes: "候选时间",
  dietaryNeeds: "饮食需求",
  accessibilityNeeds: "无障碍需求",
  unacceptableItems: "不可接受事项",
  otherConstraints: "其他限制",
  brief: "活动简报",
  plan: "活动方案",
  review: "偏好协调结论",
  kind: "方案类型",
  theme: "活动主题",
  suitableFor: "适用场景",
  flow: "活动流程",
  participationThreshold: "参与门槛",
  prepHours: "准备时间",
  totalBudget: "方案总价",
  budgetItems: "预算明细",
  category: "费用类别",
  quantity: "数量",
  unitPrice: "单价",
  materials: "物料清单",
  tasks: "分工任务",
  title: "任务名称",
  owner: "负责人",
  deadline: "截止时间",
  deliverable: "交付物",
  risks: "风险预案",
  id: "编号",
  trigger: "触发条件",
  action: "应对动作",
  opportunityCost: "机会成本",
  benefit: "收益",
  sacrifice: "牺牲",
  needsVerification: "待核实事项",
  summary: "总体结论",
  perspective: "评审视角",
  description: "具体风险",
  severity: "严重程度",
  rationale: "判断依据",
  recommendation: "修改建议",
  blocking: "是否阻断定稿",
  status: "处理状态",
  resolutionNote: "处理说明",
  availableTimes: "可参加时间",
  preferredForms: "偏好形式",
  dietaryRestrictions: "饮食限制",
  notes: "补充说明",
  hardConflictLinks: "硬冲突关联",
  conflictId: "冲突编号",
  responseId: "回答编号",
  riskId: "风险编号",
  conflictKey: "冲突键",
  changeSummary: "改动说明",
  unresolvedConstraints: "未解决约束",
};

function humanizeReviewText(value: string): string {
  let text = value.trim();
  text = text.replace(/`([^`]+)`/g, (_match, token: string) => {
    const field = token.split(".").pop() ?? token;
    return reviewTextLabels[field] ?? token;
  });
  text = text.replace(/\b(?:[A-Za-z_$][\w$]*\.)+([A-Za-z_$][\w$]*)\b/g, (match, field: string) => reviewTextLabels[field] ?? match);
  for (const [field, label] of Object.entries(reviewTextLabels)) {
    text = text.replace(new RegExp(`\\b${field}\\b`, "g"), label);
  }
  return text
    .replace(/待核实事项\s*(?:为|是|=|:|：)\s*true\b/gi, "需要人工核实")
    .replace(/待核实事项\s*(?:为|是|=|:|：)\s*false\b/gi, "无需人工核实")
    .replace(/是否阻断定稿\s*(?:为|是|=|:|：)\s*true\b/gi, "会阻断定稿")
    .replace(/是否阻断定稿\s*(?:为|是|=|:|：)\s*false\b/gi, "不会阻断定稿")
    .replace(/处理状态\s*(?:为|是|=|:|：)\s*open\b/gi, "待处理")
    .replace(/处理状态\s*(?:为|是|=|:|：)\s*resolved\b/gi, "已解决")
    .replace(/处理状态\s*(?:为|是|=|:|：)\s*accepted_risk\b/gi, "已接受风险")
    .replace(/准备时间\s*(?:为|是|=|:|：)?\s*(\d+(?:\.\d+)?)(\s*小时)?/gi, (_match, hours: string, unit?: string) => unit ? `准备时间 ${hours}${unit}` : `准备时间 ${hours} 小时`);
}

function mapReview(row: ReviewRow, issueRows: IssueRow[]): PlanReview {
  return {
    id: row.id,
    planVersionId: row.plan_version_id,
    summary: humanizeReviewText(row.summary),
    valid: row.valid === 1,
    createdAt: row.created_at,
    issues: issueRows.map((issue) => ({
      id: issue.id,
      perspective: issue.perspective,
      description: humanizeReviewText(issue.description),
      severity: issue.severity,
      rationale: humanizeReviewText(issue.rationale),
      recommendation: humanizeReviewText(issue.recommendation),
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
  if (!activity.preferencesClosed || activity.preferencesOpen) blockers.push("请先主动关闭偏好收集");
  const version = getCurrentPlanVersion(activity);
  if (!version) blockers.push("请先选择活动方案");
  if (version && activity.preferencesClosed && !version.preferenceSnapshotId) {
    blockers.push("偏好已变化，请重新协调并保存当前方案版本");
  }
  if (version?.preferenceSnapshotId && !isPreferenceSnapshotCurrent(version.preferenceSnapshot, activity)) {
    blockers.push("偏好已变化，请重新协调并保存当前方案版本");
  }
  const review = getCurrentReview(activity);
  if (version && !review) blockers.push("当前方案版本尚无有效红队评审");
  const coordination = version ? coordinatePlan(version.plan, getPreferenceSummary(activity.id), version.hardConflictLinks) : null;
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
  return {
    ...review,
    summary: humanizeReviewText(review.summary),
    issues: review.issues.map((issue) => ({
      ...issue,
      description: humanizeReviewText(issue.description),
      rationale: humanizeReviewText(issue.rationale),
      recommendation: humanizeReviewText(issue.recommendation),
    })),
  };
}

export async function generateReviewForActivity(
  activity: ActivityRecord,
  client: RedTeamAiClient,
): Promise<PlanReview> {
  assertActivityEditable(activity);
  const version = getCurrentPlanVersion(activity);
  if (!version) throw new HttpError("请先选择一个候选方案", 409);
  const coordination = coordinatePlan(version.plan, getPreferenceSummary(activity.id), version.hardConflictLinks);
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
      insertAiGeneration({
        activity,
        planVersionId: version.id,
        kind: "red_team",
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
    insertAiGeneration({
      activity,
      planVersionId: version.id,
      kind: "red_team",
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
