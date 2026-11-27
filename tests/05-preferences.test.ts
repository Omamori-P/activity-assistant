import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { closeDb, getDb } from "@/server/db";
import { openAiResponse, validPlansPayload } from "./ai-fixtures";
import { validBrief } from "./fixtures";

const testDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "activity-assistant-05-"));
process.env.DATABASE_PATH = path.join(testDirectory, "test.db");
process.env.DEEPSEEK_API_KEY = "test-key";

let createActivityPOST: typeof import("../app/api/activities/route").POST;
let plansPOST: typeof import("../app/api/activities/[organizerToken]/plans/route").POST;
let preferencesPOST: typeof import("../app/api/activities/[organizerToken]/preferences/route").POST;
let preferencesGET: typeof import("../app/api/activities/[organizerToken]/preferences/route").GET;
let participantGET: typeof import("../app/api/participants/[participantToken]/route").GET;
let responsePUT: typeof import("../app/api/participants/[participantToken]/response/route").PUT;

beforeAll(async () => {
  ({ POST: createActivityPOST } = await import("../app/api/activities/route"));
  ({ POST: plansPOST } = await import("../app/api/activities/[organizerToken]/plans/route"));
  ({ POST: preferencesPOST, GET: preferencesGET } = await import("../app/api/activities/[organizerToken]/preferences/route"));
  ({ GET: participantGET } = await import("../app/api/participants/[participantToken]/route"));
  ({ PUT: responsePUT } = await import("../app/api/participants/[participantToken]/response/route"));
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

function organizerContext(token: string) {
  return { params: Promise.resolve({ organizerToken: token }) };
}

function participantContext(token: string) {
  return { params: Promise.resolve({ participantToken: token }) };
}

async function createActivityWithPlans() {
  const created = await createActivityPOST(new Request("http://localhost/api/activities", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(validBrief()),
  }));
  const body = await created.json();
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(openAiResponse(JSON.stringify(validPlansPayload(validBrief())))));
  const plansResponse = await plansPOST(new Request(`http://localhost/api/activities/${body.organizerToken}/plans`, {
    method: "POST",
  }), organizerContext(body.organizerToken));
  expect(plansResponse.status).toBe(200);
  return body;
}

async function openPreferences(organizerToken: string, open = true) {
  return preferencesPOST(new Request(`http://localhost/api/activities/${organizerToken}/preferences`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ open }),
  }), organizerContext(organizerToken));
}

function answers(time = "2026-12-03T19:00", overrides: Record<string, unknown> = {}) {
  return {
    availableTimes: [time],
    preferredForms: ["互动游戏"],
    dietaryRestrictions: "",
    unacceptableItems: "",
    accessibilityNeeds: "",
    notes: "",
    ...overrides,
  };
}

function putResponse(participantToken: string, browserId: string, body: unknown) {
  return responsePUT(new Request(`http://localhost/api/participants/${participantToken}/response`, {
    method: "PUT",
    headers: { "content-type": "application/json", "x-browser-id": browserId },
    body: JSON.stringify(body),
  }), participantContext(participantToken));
}

async function summary(organizerToken: string) {
  const response = await preferencesGET(new Request(`http://localhost/api/activities/${organizerToken}/preferences`), organizerContext(organizerToken));
  expect(response.status).toBe(200);
  return (await response.json()).summary;
}

describe("工单 05：参与者偏好收集与冲突协调", () => {
  it("未生成方案时不能开启收集，参与者令牌不能读取组织者汇总", async () => {
    const created = await createActivityPOST(new Request("http://localhost/api/activities", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(validBrief()),
    }));
    const body = await created.json();

    expect((await openPreferences(body.organizerToken)).status).toBe(409);
    const forbidden = await preferencesGET(new Request(`http://localhost/api/activities/${body.participantToken}/preferences`), organizerContext(body.participantToken));
    expect(forbidden.status).toBe(404);
    const missingBrowser = await participantGET(new Request(`http://localhost/api/participants/${body.participantToken}`), participantContext(body.participantToken));
    expect(missingBrowser.status).toBe(400);
  });

  it("匿名提交、同浏览器修改、样本阈值、多数偏好和硬冲突均正确", async () => {
    const created = await createActivityWithPlans();
    await openPreferences(created.organizerToken);

    expect((await putResponse(created.participantToken, "browser-one", answers("2026-12-03T19:00", { dietaryRestrictions: "花生过敏", accessibilityNeeds: "需要无障碍通道" }))).status).toBe(200);
    expect((await summary(created.organizerToken)).sampleSufficient).toBe(false);
    await putResponse(created.participantToken, "browser-two", answers());
    await putResponse(created.participantToken, "browser-three", answers());

    const beforeUpdate = await summary(created.organizerToken);
    expect(beforeUpdate.total).toBe(3);
    expect(beforeUpdate.sampleSufficient).toBe(true);
    expect(beforeUpdate.dimensions[0].majority).toBe("2026-12-03T19:00");
    expect(beforeUpdate.hardConflicts).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: "饮食限制", text: "花生过敏" }),
      expect.objectContaining({ type: "无障碍需求", text: "需要无障碍通道" }),
    ]));
    expect(beforeUpdate.hardConflicts).toHaveLength(2);

    const updated = await putResponse(created.participantToken, "browser-one", answers("2026-12-03T20:00", { dietaryRestrictions: "素食", notes: "更新回答" }));
    expect(updated.status).toBe(200);
    expect((await updated.json()).updated).toBe(true);
    const afterUpdate = await summary(created.organizerToken);
    expect(afterUpdate.total).toBe(3);
    expect(afterUpdate.dimensions[0].options.find((option: { label: string }) => option.label === "2026-12-03T19:00").percentage).toBe(66.7);
    expect(afterUpdate.hardConflicts[0].text).toBe("素食");
  });

  it("关闭收集后拒绝写入，重新开启后同浏览器可继续修改", async () => {
    const created = await createActivityWithPlans();
    await openPreferences(created.organizerToken);
    await putResponse(created.participantToken, "browser-close", answers());

    expect((await openPreferences(created.organizerToken, false)).status).toBe(200);
    expect((await putResponse(created.participantToken, "browser-close", answers("2026-12-03T20:00"))).status).toBe(403);
    expect((await openPreferences(created.organizerToken, true)).status).toBe(200);
    expect((await putResponse(created.participantToken, "browser-close", answers("2026-12-03T20:00"))).status).toBe(200);
  });

  it("前两名差距不超过 10 个百分点时标记偏好接近", async () => {
    const created = await createActivityWithPlans();
    await openPreferences(created.organizerToken);
    for (let index = 0; index < 8; index += 1) {
      await putResponse(created.participantToken, `close-browser-${index}`, answers(index < 4 ? "2026-12-03T19:00" : "2026-12-03T20:00"));
    }

    const result = await summary(created.organizerToken);
    expect(result.dimensions[0].majority).toBeNull();
    expect(result.dimensions[0].close).toBe(true);
    expect(result.dimensions[0].status).toBe("偏好接近");
    expect(result.softConflicts).toContainEqual({ dimension: "可参加时间", reason: "前两名占比差距不超过 10 个百分点" });
  });

  it("达到 100 份后拒绝新的匿名回答", async () => {
    const created = await createActivityWithPlans();
    await openPreferences(created.organizerToken);
    const insert = getDb().prepare(
      `INSERT INTO preference_responses (id, activity_id, browser_id_hash, answers_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    );
    for (let index = 0; index < 100; index += 1) {
      const now = new Date().toISOString();
      insert.run(randomUUID(), created.activity.id, randomUUID(), JSON.stringify(answers()), now, now);
    }

    expect((await putResponse(created.participantToken, "browser-overflow", answers())).status).toBe(409);
    expect((await summary(created.organizerToken)).total).toBe(100);
  });
});
