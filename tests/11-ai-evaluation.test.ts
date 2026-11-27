import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { closeDb, getDb } from "@/server/db";
import { openAiResponse, validPlansPayload } from "./ai-fixtures";
import { validBrief } from "./fixtures";

const testDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "activity-assistant-11-"));
process.env.DATABASE_PATH = path.join(testDirectory, "test.db");
process.env.DEEPSEEK_API_KEY = "test-key";

let createActivityPOST: typeof import("../app/api/activities/route").POST;
let plansPOST: typeof import("../app/api/activities/[organizerToken]/plans/route").POST;
let recordsGET: typeof import("../app/api/activities/[organizerToken]/ai-records/route").GET;
let summaryPOST: typeof import("../app/api/evaluations/summary/route").POST;

beforeAll(async () => {
  ({ POST: createActivityPOST } = await import("../app/api/activities/route"));
  ({ POST: plansPOST } = await import("../app/api/activities/[organizerToken]/plans/route"));
  ({ GET: recordsGET } = await import("../app/api/activities/[organizerToken]/ai-records/route"));
  ({ POST: summaryPOST } = await import("../app/api/evaluations/summary/route"));
});

beforeEach(() => {
  getDb().exec("DELETE FROM deletion_events; DELETE FROM final_packs; DELETE FROM review_issues; DELETE FROM red_team_reviews; DELETE FROM plan_versions; DELETE FROM preference_responses; DELETE FROM ai_generations; DELETE FROM plans; DELETE FROM brief_versions; DELETE FROM activities;");
});

afterEach(() => vi.unstubAllGlobals());

afterAll(() => {
  closeDb();
  fs.rmSync(testDirectory, { recursive: true, force: true });
});

function context(token: string) {
  return { params: Promise.resolve({ organizerToken: token }) };
}

async function createActivity() {
  const response = await createActivityPOST(new Request("http://localhost/api/activities", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(validBrief()),
  }));
  return (await response.json()).activity;
}

describe("工单 11：AI 评测记录与指标", () => {
  it("评测摘要拒绝畸形 JSON 并返回 400", async () => {
    const response = await summaryPOST(new Request("http://localhost/api/evaluations/summary", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{",
    }));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "请求体必须是合法 JSON" });
  });

  it("组织者可读取脱敏 AI 记录，包含提示词、原始响应、校验、耗时与请求 ID", async () => {
    const activity = await createActivity();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(openAiResponse(JSON.stringify(validPlansPayload(activity.brief)), "eval-request")));
    await plansPOST(new Request(`http://localhost/api/activities/${activity.organizerToken}/plans`, { method: "POST" }), context(activity.organizerToken));
    const response = await recordsGET(new Request(`http://localhost/api/activities/${activity.organizerToken}/ai-records`), context(activity.organizerToken));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.records).toEqual([
      expect.objectContaining({ kind: "plans", status: "success", schemaValid: true, businessValid: true, requestId: "eval-request", durationMs: expect.any(Number) }),
    ]);
    expect(body.records[0].prompt).toContain("活动简报");
    expect(JSON.parse(body.records[0].rawResponse).plans).toHaveLength(3);
    expect(JSON.stringify(body)).not.toContain(activity.organizerToken);
    expect(JSON.stringify(body)).not.toContain(activity.participantToken);
    expect(JSON.stringify(body)).not.toContain("test-key");
  });

  it("按固定口径计算结构、预算、差异性、风险命中和硬冲突指标并披露失败", async () => {
    const brief = validBrief();
    const raw = JSON.stringify(validPlansPayload(brief));
    const response = await summaryPOST(new Request("http://localhost/api/evaluations/summary", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        repeatedSampleId: "S01",
        planRuns: [
          { sampleId: "S01", brief, rawResponse: raw, schemaValid: true, businessValid: true, durationMs: 100, status: "success" },
          { sampleId: "S01", brief, rawResponse: raw, schemaValid: true, businessValid: true, durationMs: 120, status: "success" },
          { sampleId: "S02", brief, rawResponse: "not-json", schemaValid: false, businessValid: false, durationMs: 130, status: "failed", error: "结构不合法" },
          { sampleId: "S03", brief, rawResponse: raw, schemaValid: true, businessValid: false, durationMs: 140, status: "success", error: "预算超限" },
        ],
        review: {
          annotations: [
            { id: "R1", description: "预算风险", keywords: ["预算"] },
            { id: "R2", description: "体验风险", keywords: ["体验"] },
          ],
          issues: [{ description: "预算可能超支", rationale: "", recommendation: "" }],
        },
        hardConflicts: {
          annotations: [
            { id: "H1", description: "坚果过敏", keywords: ["坚果"] },
            { id: "H2", description: "无障碍", keywords: ["无障碍"] },
          ],
          coordination: { hardConflicts: [{ type: "饮食限制", text: "坚果过敏" }] },
        },
      }),
    }));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.metrics).toEqual(expect.objectContaining({
      planAttempts: 4,
      schemaValidCount: 3,
      retainedCount: 2,
      budgetAdherenceRate: 100,
      repeatedGenerationDistinct: false,
      riskHitRate: 50,
      hardConflictIdentificationRate: 50,
    }));
    expect(body.metrics.structuredEffectiveRate).toBe(75);
    expect(body.metrics.retainedStructureRate).toBe(66.7);
    expect(body.acceptance).toEqual(expect.objectContaining({ structured: false, budget: true, repeated: false, risk: false, hardConflict: false }));
    expect(body.failures).toEqual([
      expect.objectContaining({ sampleId: "S02", error: "结构不合法" }),
      expect.objectContaining({ sampleId: "S03", error: "预算超限" }),
    ]);
  });

  it("三次生成即使名称、流程和预算相同，只要分工或风险不同就不判为完全重复", async () => {
    const brief = validBrief();
    const base = validPlansPayload(brief);
    const changedTasks = structuredClone(base);
    changedTasks.plans[0].tasks[0].title = "由学习委员单独准备签到表";
    const changedRisks = structuredClone(base);
    changedRisks.plans[0].risks[0].action = "提前确认备用场地并通知参与者";
    const response = await summaryPOST(new Request("http://localhost/api/evaluations/summary", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        repeatedSampleId: "S01",
        planRuns: [base, changedTasks, changedRisks].map((payload, index) => ({
          sampleId: "S01",
          brief,
          rawResponse: JSON.stringify(payload),
          schemaValid: true,
          businessValid: true,
          durationMs: 100 + index,
          status: "success",
        })),
        review: {
          annotations: [{ id: "R1", description: "预算风险", keywords: ["预算"] }],
          issues: [{ description: "预算需要复核", rationale: "", recommendation: "" }],
        },
        hardConflicts: {
          annotations: [{ id: "H1", description: "坚果过敏", keywords: ["坚果"] }],
          coordination: { hardConflicts: [{ type: "饮食限制", text: "坚果过敏" }] },
        },
      }),
    }));
    const body = await response.json();
    expect(body.metrics.repeatedGenerationDistinct).toBe(true);
  });

  it("人工标注关键词作为备选同义词，命中任意一个即可", async () => {
    const brief = validBrief();
    const response = await summaryPOST(new Request("http://localhost/api/evaluations/summary", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        repeatedSampleId: "S01",
        planRuns: [{ sampleId: "S01", brief, rawResponse: JSON.stringify(validPlansPayload(brief)), schemaValid: true, businessValid: true, durationMs: 100, status: "success" }],
        review: {
          annotations: [{ id: "R1", description: "采购风险", keywords: ["预备金", "采购"] }],
          issues: [{ description: "采购金额需要复核", rationale: "", recommendation: "" }],
        },
        hardConflicts: {
          annotations: [{ id: "H1", description: "坚果过敏", keywords: ["坚果", "花生"] }],
          coordination: { hardConflicts: [{ type: "饮食限制", text: "坚果过敏" }] },
        },
      }),
    }));
    const body = await response.json();
    expect(body.metrics.riskHitRate).toBe(100);
    expect(body.metrics.hardConflictIdentificationRate).toBe(100);
  });
});
