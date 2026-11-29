import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { closeDb, getDb } from "@/server/db";
import type { Plan } from "@/server/schemas";
import { openAiResponse, validPlansPayload } from "./ai-fixtures";
import { validBrief } from "./fixtures";

const testDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "activity-assistant-06-"));
process.env.DATABASE_PATH = path.join(testDirectory, "test.db");
process.env.DEEPSEEK_API_KEY = "test-key";

let createActivityPOST: typeof import("../app/api/activities/route").POST;
let plansPOST: typeof import("../app/api/activities/[organizerToken]/plans/route").POST;
let planVersionGET: typeof import("../app/api/activities/[organizerToken]/plan-version/route").GET;
let planVersionPOST: typeof import("../app/api/activities/[organizerToken]/plan-version/route").POST;
let planVersionPUT: typeof import("../app/api/activities/[organizerToken]/plan-version/route").PUT;
let preferencesPOST: typeof import("../app/api/activities/[organizerToken]/preferences/route").POST;
let responsePUT: typeof import("../app/api/participants/[participantToken]/response/route").PUT;

beforeAll(async () => {
  ({ POST: createActivityPOST } = await import("../app/api/activities/route"));
  ({ POST: plansPOST } = await import("../app/api/activities/[organizerToken]/plans/route"));
  ({ GET: planVersionGET, POST: planVersionPOST, PUT: planVersionPUT } = await import("../app/api/activities/[organizerToken]/plan-version/route"));
  ({ POST: preferencesPOST } = await import("../app/api/activities/[organizerToken]/preferences/route"));
  ({ PUT: responsePUT } = await import("../app/api/participants/[participantToken]/response/route"));
});

beforeEach(() => {
  getDb().exec("DELETE FROM preference_responses; DELETE FROM plan_adjustments; DELETE FROM preference_snapshots; DELETE FROM ai_generations; DELETE FROM red_team_reviews; DELETE FROM final_packs; DELETE FROM plan_versions; DELETE FROM plans; DELETE FROM brief_versions; DELETE FROM activities;");
});

afterEach(() => {
  vi.unstubAllGlobals();
});

afterAll(() => {
  closeDb();
  fs.rmSync(testDirectory, { recursive: true, force: true });
});

function context(token: string) {
  return { params: Promise.resolve({ organizerToken: token }) };
}

async function createActivityWithPlans() {
  const created = await createActivityPOST(new Request("http://localhost/api/activities", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(validBrief()),
  }));
  const body = await created.json();
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(openAiResponse(JSON.stringify(validPlansPayload(validBrief())))));
  const response = await plansPOST(new Request(`http://localhost/api/activities/${body.organizerToken}/plans`, {
    method: "POST",
  }), context(body.organizerToken));
  expect(response.status).toBe(200);
  return body;
}

describe("工单 06：方案选择与版本管理", () => {
  it("选择方案后保存修改会生成不可覆盖的新版本并保留历史", async () => {
    const created = await createActivityWithPlans();
    const initial = await planVersionGET(new Request(`http://localhost/api/activities/${created.organizerToken}/plan-version`), context(created.organizerToken));
    expect(initial.status).toBe(200);
    expect((await initial.json()).current).toBeNull();

    const selected = await planVersionPOST(new Request(`http://localhost/api/activities/${created.organizerToken}/plan-version`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind: "高参与版" }),
    }), context(created.organizerToken));
    expect(selected.status).toBe(200);
    const selectedBody = await selected.json();
    expect(selectedBody.current.version).toBe(1);
    expect(selectedBody.current.plan.kind).toBe("高参与版");

    const editedPlan = { ...selectedBody.current.plan, name: "三人成队·修订", prepHours: 4 };
    const saved = await planVersionPUT(new Request(`http://localhost/api/activities/${created.organizerToken}/plan-version`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(editedPlan),
    }), context(created.organizerToken));
    expect(saved.status).toBe(200);
    const savedBody = await saved.json();
    expect(savedBody.current.version).toBe(2);
    expect(savedBody.current.plan.name).toBe("三人成队·修订");
    expect(savedBody.history).toHaveLength(2);
    expect(savedBody.history[0].plan.name).toBe("三人成队");
  });

  it("风险动作重排且省略 ID 时按动作内容保留原关联身份", async () => {
    const created = await createActivityWithPlans();
    const selected = await planVersionPOST(new Request(`http://localhost/api/activities/${created.organizerToken}/plan-version`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind: "高参与版" }),
    }), context(created.organizerToken));
    const current = (await selected.json()).current;
    const seeded = await planVersionPUT(new Request(`http://localhost/api/activities/${created.organizerToken}/plan-version`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        ...current.plan,
        risks: [
          { trigger: "饮食限制", action: "核对配料表并替换含花生食品", owner: "组织者" },
          { trigger: "无障碍需求", action: "清空通道并设置低位任务桌", owner: "组织者" },
        ],
      }),
    }), context(created.organizerToken));
    expect(seeded.status).toBe(200);
    const seededBody = await seeded.json();
    const originalIds = new Map(seededBody.current.plan.risks.map((risk: { action: string; id: string }) => [risk.action, risk.id]));
    const reordered: Array<Omit<Plan["risks"][number], "id">> = [...seededBody.current.plan.risks].reverse().map(({ id: _id, ...risk }: Plan["risks"][number]) => risk);
    const saved = await planVersionPUT(new Request(`http://localhost/api/activities/${created.organizerToken}/plan-version`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...current.plan, risks: reordered }),
    }), context(created.organizerToken));
    expect(saved.status).toBe(200);
    const risks = (await saved.json()).current.plan.risks as Array<{ action: string; id: string }>;
    expect(risks.map((risk) => risk.id)).toEqual(reordered.map((risk: { action: string }) => originalIds.get(risk.action)));
  });

  it("样本不足时不把最高项表述为多数偏好", async () => {
    const created = await createActivityWithPlans();
    await planVersionPOST(new Request(`http://localhost/api/activities/${created.organizerToken}/plan-version`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind: "省钱版" }),
    }), context(created.organizerToken));
    const response = await planVersionGET(new Request(`http://localhost/api/activities/${created.organizerToken}/plan-version`), context(created.organizerToken));
    const body = await response.json();
    expect(body.coordination.summary).toContain("样本不足，暂不形成多数结论");
    expect(body.coordination.summary).not.toContain("可参加时间：暂无");
  });

  it("选中方案结合偏好给出硬冲突阻断和软冲突协调结论", async () => {
    const created = await createActivityWithPlans();
    await preferencesPOST(new Request(`http://localhost/api/activities/${created.organizerToken}/preferences`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ open: true }),
    }), context(created.organizerToken));
    for (let index = 0; index < 4; index += 1) {
      await responsePUT(new Request(`http://localhost/api/participants/${created.participantToken}/response`, {
        method: "PUT",
        headers: { "content-type": "application/json", "x-browser-id": `coordination-${index}` },
        body: JSON.stringify({
          availableTimes: [index < 2 ? "2026-12-03T19:00" : "2026-12-03T20:00"],
          preferredForms: [index < 3 ? "互动游戏" : "分享交流"],
          dietaryRestrictions: index === 0 ? "花生过敏" : "",
          unacceptableItems: "",
          accessibilityNeeds: index === 0 ? "需要无障碍通道" : "",
          notes: "",
        }),
      }), { params: Promise.resolve({ participantToken: created.participantToken }) });
    }
    const selected = await planVersionPOST(new Request(`http://localhost/api/activities/${created.organizerToken}/plan-version`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind: "高参与版" }),
    }), context(created.organizerToken));
    const selectedBody = await selected.json();
    const misleadingPlan = {
      ...selectedBody.current.plan,
      risks: [{ trigger: "饮食与无障碍", action: "仅确认花生过敏和需要无障碍通道", owner: "组织者" }],
    };
    expect((await planVersionPUT(new Request(`http://localhost/api/activities/${created.organizerToken}/plan-version`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(misleadingPlan),
    }), context(created.organizerToken))).status).toBe(422);

    const response = await planVersionGET(new Request(`http://localhost/api/activities/${created.organizerToken}/plan-version`), context(created.organizerToken));
    const body = await response.json();
    expect(body.coordination.blocking).toBe(true);
    expect(body.coordination.hardConflicts).toHaveLength(2);
    expect(body.coordination.hardConflicts.every((item: { addressed: boolean }) => !item.addressed)).toBe(true);
    expect(body.coordination.softConflicts[0]).toEqual(expect.objectContaining({ dimension: "可参加时间", majority: "未形成多数偏好", minority: "2026-12-03T20:00（2 份）" }));
    expect(body.coordination.summary).toContain("可参加时间：未形成多数偏好");
    expect(body.coordination.summary).toContain("多数偏好");
    expect(body.coordination.summary).toContain("替代安排");

    const resolvedPlan = {
      ...misleadingPlan,
      risks: [
        { id: "risk-diet", trigger: "饮食限制", action: "核对配料表并替换含花生食品", owner: "组织者" },
        { id: "risk-access", trigger: "无障碍需求", action: "清空通道并设置低位任务桌", owner: "组织者" },
      ],
    };
    const partialLinks = [{
      conflictId: body.coordination.hardConflicts.find((conflict: { type: string }) => conflict.type === "饮食限制").conflictId,
      responseId: body.coordination.hardConflicts.find((conflict: { type: string }) => conflict.type === "饮食限制").responseId,
      riskId: "risk-diet",
    }];
    expect((await planVersionPUT(new Request(`http://localhost/api/activities/${created.organizerToken}/plan-version`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ plan: resolvedPlan, hardConflictLinks: partialLinks }),
    }), context(created.organizerToken))).status).toBe(422);
    const partial = await planVersionGET(new Request(`http://localhost/api/activities/${created.organizerToken}/plan-version`), context(created.organizerToken));
    const partialState = await partial.json();
    expect(partialState.coordination.blocking).toBe(true);
    expect(partialState.coordination.hardConflicts.map((conflict: { addressed: boolean }) => conflict.addressed)).toEqual([false, false]);

    const hardConflictLinks = body.coordination.hardConflicts.map((conflict: { conflictId: string; responseId: string; type: string }) => ({
      conflictId: conflict.conflictId,
      responseId: conflict.responseId,
      riskId: conflict.type === "饮食限制" ? "risk-diet" : "risk-access",
    }));
    await planVersionPUT(new Request(`http://localhost/api/activities/${created.organizerToken}/plan-version`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ plan: resolvedPlan, hardConflictLinks }),
    }), context(created.organizerToken));
    const resolved = await planVersionGET(new Request(`http://localhost/api/activities/${created.organizerToken}/plan-version`), context(created.organizerToken));
    expect((await resolved.json()).coordination.blocking).toBe(false);
  });
});
