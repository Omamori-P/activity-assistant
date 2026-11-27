import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { closeDb, getDb } from "@/server/db";
import { openAiResponse, validPlansPayload } from "./ai-fixtures";
import { validBrief } from "./fixtures";

const testDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "activity-assistant-03-"));
process.env.DATABASE_PATH = path.join(testDirectory, "test.db");
process.env.DEEPSEEK_API_KEY = "test-key";

let createActivityPOST: typeof import("../app/api/activities/route").POST;
let plansPOST: typeof import("../app/api/activities/[organizerToken]/plans/route").POST;

beforeAll(async () => {
  ({ POST: createActivityPOST } = await import("../app/api/activities/route"));
  ({ POST: plansPOST } = await import("../app/api/activities/[organizerToken]/plans/route"));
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

async function createActivity() {
  const response = await createActivityPOST(new Request("http://localhost/api/activities", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(validBrief()),
  }));
  return response.json();
}

function plansContext(token: string) {
  return { params: Promise.resolve({ organizerToken: token }) };
}

describe("工单 03：生成三个方案与 AI 记录", () => {
  it("真实路径调用 AI 并保存三个通过校验的方案", async () => {
    const created = await createActivity();
    const payload = validPlansPayload(validBrief());
    const fetchMock = vi.fn().mockResolvedValue(openAiResponse(JSON.stringify(payload)));
    vi.stubGlobal("fetch", fetchMock);

    const response = await plansPOST(new Request(`http://localhost/api/activities/${created.organizerToken}/plans`, {
      method: "POST",
    }), plansContext(created.organizerToken));

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.plans).toHaveLength(3);
    expect(new Set(body.plans.map((plan: { kind: string }) => plan.kind)).size).toBe(3);
    expect(body.plans.every((plan: { totalBudget: number }) => plan.totalBudget <= 300)).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const record = getDb().prepare("SELECT * FROM ai_generations WHERE activity_id = ?").get(created.activity.id) as {
      status: string;
      schema_valid: number;
      business_valid: number;
      request_id: string;
    };
    expect(record.status).toBe("success");
    expect(record.schema_valid).toBe(1);
    expect(record.business_valid).toBe(1);
    expect(record.request_id).toBe("req-test");
  });

  it("AI 返回非法 JSON 时重试一次后成功", async () => {
    const created = await createActivity();
    const payload = validPlansPayload(validBrief());
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(openAiResponse("not-json"))
      .mockResolvedValueOnce(openAiResponse(JSON.stringify(payload)));
    vi.stubGlobal("fetch", fetchMock);

    const response = await plansPOST(new Request(`http://localhost/api/activities/${created.organizerToken}/plans`, {
      method: "POST",
    }), plansContext(created.organizerToken));

    expect(response.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("重试后仍失败时记录失败且不生成假方案", async () => {
    const created = await createActivity();
    const fetchMock = vi.fn().mockResolvedValue(openAiResponse("not-json"));
    vi.stubGlobal("fetch", fetchMock);

    const response = await plansPOST(new Request(`http://localhost/api/activities/${created.organizerToken}/plans`, {
      method: "POST",
    }), plansContext(created.organizerToken));

    expect(response.status).toBe(502);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const planCount = getDb().prepare("SELECT COUNT(*) AS count FROM plans WHERE activity_id = ?").get(created.activity.id) as { count: number };
    const record = getDb().prepare("SELECT status FROM ai_generations WHERE activity_id = ?").get(created.activity.id) as { status: string };
    expect(planCount.count).toBe(0);
    expect(record.status).toBe("failed");
  });

  it("方案超过活动预算时拒绝保存", async () => {
    const created = await createActivity();
    const payload = validPlansPayload(validBrief());
    payload.plans[0].budgetItems = [{ category: "物料", name: "超预算物品", quantity: 1, unitPrice: 1000 }];
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(openAiResponse(JSON.stringify(payload))));

    const response = await plansPOST(new Request(`http://localhost/api/activities/${created.organizerToken}/plans`, {
      method: "POST",
    }), plansContext(created.organizerToken));

    expect(response.status).toBe(422);
    const planCount = getDb().prepare("SELECT COUNT(*) AS count FROM plans WHERE activity_id = ?").get(created.activity.id) as { count: number };
    expect(planCount.count).toBe(0);
  });

  it("三个方案种类重复时拒绝保存", async () => {
    const created = await createActivity();
    const payload = validPlansPayload(validBrief());
    payload.plans[1].kind = "省钱版";
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(openAiResponse(JSON.stringify(payload))));

    const response = await plansPOST(new Request(`http://localhost/api/activities/${created.organizerToken}/plans`, {
      method: "POST",
    }), plansContext(created.organizerToken));

    expect(response.status).toBe(422);
  });
});
