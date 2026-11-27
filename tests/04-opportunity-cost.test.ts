import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { closeDb, getDb } from "@/server/db";
import { openAiResponse, validPlansPayload } from "./ai-fixtures";
import { validBrief } from "./fixtures";

const testDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "activity-assistant-04-"));
process.env.DATABASE_PATH = path.join(testDirectory, "test.db");
process.env.DEEPSEEK_API_KEY = "test-key";

let createActivityPOST: typeof import("../app/api/activities/route").POST;
let plansPOST: typeof import("../app/api/activities/[organizerToken]/plans/route").POST;
let opportunityGET: typeof import("../app/api/activities/[organizerToken]/opportunity-cost/route").GET;

beforeAll(async () => {
  ({ POST: createActivityPOST } = await import("../app/api/activities/route"));
  ({ POST: plansPOST } = await import("../app/api/activities/[organizerToken]/plans/route"));
  ({ GET: opportunityGET } = await import("../app/api/activities/[organizerToken]/opportunity-cost/route"));
});

beforeEach(() => {
  getDb().exec("DELETE FROM preference_responses; DELETE FROM ai_generations; DELETE FROM plans; DELETE FROM brief_versions; DELETE FROM activities;");
});

afterEach(() => {
  vi.unstubAllGlobals();
});

afterAll(() => {
  closeDb();
  fs.rmSync(testDirectory, { recursive: true, force: true });
});

async function createActivityWithPlans() {
  const createdResponse = await createActivityPOST(new Request("http://localhost/api/activities", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(validBrief()),
  }));
  const created = await createdResponse.json();
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(openAiResponse(JSON.stringify(validPlansPayload(validBrief())))));
  const context = { params: Promise.resolve({ organizerToken: created.organizerToken }) };
  const response = await plansPOST(new Request(`http://localhost/api/activities/${created.organizerToken}/plans`, { method: "POST" }), context);
  return { created, plansResponse: response, context };
}

describe("工单 04：三方案机会成本比选", () => {
  it("以最低成本和最短准备时间为基线计算差额", async () => {
    const { created, context } = await createActivityWithPlans();
    const response = await opportunityGET(new Request(`http://localhost/api/activities/${created.organizerToken}/opportunity-cost`), context);

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.opportunityCost.rows).toHaveLength(3);
    expect(body.opportunityCost.lowestBudget).toBe(Math.min(...body.opportunityCost.rows.map((row: { plan: { totalBudget: number } }) => row.plan.totalBudget)));
    expect(body.opportunityCost.shortestPrepHours).toBe(2);
    const baseline = body.opportunityCost.rows.find((row: { isLowestCost: boolean }) => row.isLowestCost);
    expect(baseline.budgetDelta).toBe(0);
    const highEngagement = body.opportunityCost.rows.find((row: { plan: { kind: string } }) => row.plan.kind === "高参与版");
    expect(highEngagement.budgetDelta).toBeGreaterThan(0);
    expect(highEngagement.prepDelta).toBeGreaterThan(0);
    expect(highEngagement.benefit).toBeTruthy();
    expect(highEngagement.sacrifice).toBeTruthy();
  });

  it("没有方案时返回空结果", async () => {
    const createdResponse = await createActivityPOST(new Request("http://localhost/api/activities", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(validBrief()),
    }));
    const created = await createdResponse.json();
    const response = await opportunityGET(
      new Request(`http://localhost/api/activities/${created.organizerToken}/opportunity-cost`),
      { params: Promise.resolve({ organizerToken: created.organizerToken }) },
    );
    expect(response.status).toBe(200);
    expect((await response.json()).opportunityCost).toBeNull();
  });
});
