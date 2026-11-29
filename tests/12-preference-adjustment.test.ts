import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { closeDb, getDb } from "@/server/db";
import { openAiResponse, validPlansPayload, validReviewPayload } from "./ai-fixtures";
import { validBrief } from "./fixtures";

const testDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "activity-assistant-12-"));
process.env.DATABASE_PATH = path.join(testDirectory, "test.db");
process.env.DEEPSEEK_API_KEY = "test-key";

let createActivityPOST: typeof import("../app/api/activities/route").POST;
let plansPOST: typeof import("../app/api/activities/[organizerToken]/plans/route").POST;
let planVersionGET: typeof import("../app/api/activities/[organizerToken]/plan-version/route").GET;
let planVersionPOST: typeof import("../app/api/activities/[organizerToken]/plan-version/route").POST;
let planVersionPUT: typeof import("../app/api/activities/[organizerToken]/plan-version/route").PUT;
let preferencesPOST: typeof import("../app/api/activities/[organizerToken]/preferences/route").POST;
let responsePUT: typeof import("../app/api/participants/[participantToken]/response/route").PUT;
let adjustmentPOST: typeof import("../app/api/activities/[organizerToken]/plan-adjustment/route").POST;
let adjustmentGET: typeof import("../app/api/activities/[organizerToken]/plan-adjustment/route").GET;
let adjustmentPUT: typeof import("../app/api/activities/[organizerToken]/plan-adjustment/route").PUT;
let adjustmentDELETE: typeof import("../app/api/activities/[organizerToken]/plan-adjustment/route").DELETE;
let reviewPOST: typeof import("../app/api/activities/[organizerToken]/reviews/route").POST;
let reviewIssuePATCH: typeof import("../app/api/activities/[organizerToken]/reviews/[issueId]/route").PATCH;
let finalizePOST: typeof import("../app/api/activities/[organizerToken]/final-pack/route").POST;

beforeAll(async () => {
  ({ POST: createActivityPOST } = await import("../app/api/activities/route"));
  ({ POST: plansPOST } = await import("../app/api/activities/[organizerToken]/plans/route"));
  ({ GET: planVersionGET, POST: planVersionPOST, PUT: planVersionPUT } = await import("../app/api/activities/[organizerToken]/plan-version/route"));
  ({ POST: preferencesPOST } = await import("../app/api/activities/[organizerToken]/preferences/route"));
  ({ PUT: responsePUT } = await import("../app/api/participants/[participantToken]/response/route"));
  ({ POST: adjustmentPOST, GET: adjustmentGET, PUT: adjustmentPUT, DELETE: adjustmentDELETE } = await import("../app/api/activities/[organizerToken]/plan-adjustment/route"));
  ({ POST: reviewPOST } = await import("../app/api/activities/[organizerToken]/reviews/route"));
  ({ PATCH: reviewIssuePATCH } = await import("../app/api/activities/[organizerToken]/reviews/[issueId]/route"));
  ({ POST: finalizePOST } = await import("../app/api/activities/[organizerToken]/final-pack/route"));
});

beforeEach(() => {
  getDb().exec("DELETE FROM preference_responses; DELETE FROM plan_adjustments; DELETE FROM preference_snapshots; DELETE FROM ai_generations; DELETE FROM final_packs; DELETE FROM red_team_reviews; DELETE FROM plan_versions; DELETE FROM plans; DELETE FROM brief_versions; DELETE FROM activities;");
});

afterEach(() => vi.unstubAllGlobals());
afterAll(() => {
  closeDb();
  fs.rmSync(testDirectory, { recursive: true, force: true });
});

function context(organizerToken: string) {
  return { params: Promise.resolve({ organizerToken }) };
}

async function request(handler: (request: Request, context: { params: Promise<{ organizerToken: string }> }) => Promise<Response>, token: string, method = "GET", body?: unknown) {
  return handler(new Request(`http://localhost/api/activities/${token}`, {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  }), context(token));
}

async function prepare(count = 3, conflict = true) {
  const created = await createActivityPOST(new Request("http://localhost/api/activities", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(validBrief()),
  }));
  const activity = await created.json();
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(openAiResponse(JSON.stringify(validPlansPayload(validBrief())))));
  await request(plansPOST, activity.organizerToken, "POST");
  await request(planVersionPOST, activity.organizerToken, "POST", { kind: "高参与版" });
  await request(preferencesPOST, activity.organizerToken, "POST", { open: true });
  for (let index = 0; index < count; index += 1) {
    await responsePUT(new Request(`http://localhost/api/participants/${activity.participantToken}/response`, {
      method: "PUT", headers: { "content-type": "application/json", "x-browser-id": `adjust-${index}` },
      body: JSON.stringify({ availableTimes: [index < 2 ? "2026-12-03T19:00" : "2026-12-03T20:00"], preferredForms: ["互动游戏"], dietaryRestrictions: conflict && index === 0 ? "花生过敏" : "", unacceptableItems: "", accessibilityNeeds: "", notes: "不得进入 AI 提示词的补充说明" }),
    }), { params: Promise.resolve({ participantToken: activity.participantToken }) });
  }
  await request(preferencesPOST, activity.organizerToken, "POST", { open: false });
  return activity;
}

function adjustmentPayload(plan: Record<string, unknown>, conflictCovered = true) {
  const risks = [...(plan.risks as Array<Record<string, unknown>>), ...(conflictCovered ? [{ id: "risk-new", trigger: "饮食限制", action: "采购前逐项核对配料表，不提供含花生食品", owner: "组织者 B" }] : [])];
  return {
    plan: { ...plan, name: "偏好调整版", risks },
    changeSummary: "按多数时间微调开场，并显式覆盖饮食限制。",
    unresolvedConstraints: [],
    hardConflictLinks: conflictCovered ? [{ conflictKey: "conflict-1", riskId: "risk-new" }] : [],
  };
}

describe("工单 15—18：偏好调整、冲突覆盖与追溯", () => {
  it("从未主动关闭偏好时拒绝生成 AI 调整建议", async () => {
    const created = await createActivityPOST(new Request("http://localhost/api/activities", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(validBrief()),
    }));
    const activity = await created.json();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(openAiResponse(JSON.stringify(validPlansPayload(validBrief())))));
    await request(plansPOST, activity.organizerToken, "POST");
    await request(planVersionPOST, activity.organizerToken, "POST", { kind: "高参与版" });
    await request(preferencesPOST, activity.organizerToken, "POST", { open: true });
    for (let index = 0; index < 3; index += 1) {
      await responsePUT(new Request(`http://localhost/api/participants/${activity.participantToken}/response`, {
        method: "PUT", headers: { "content-type": "application/json", "x-browser-id": `never-closed-${index}` },
        body: JSON.stringify({ availableTimes: ["2026-12-03T19:00"], preferredForms: ["互动游戏"], dietaryRestrictions: "", unacceptableItems: "", accessibilityNeeds: "", notes: "" }),
      }), { params: Promise.resolve({ participantToken: activity.participantToken }) });
    }
    await request(preferencesPOST, activity.organizerToken, "POST", { open: false });
    getDb().prepare("UPDATE activities SET preferences_closed = 0 WHERE organizer_token = ?").run(activity.organizerToken);
    vi.mocked(fetch).mockClear();
    const state = await (await request(adjustmentGET, activity.organizerToken)).json();
    expect(state.canGenerate).toBe(false);
    expect(state.disabledReason).toBe("请先关闭偏好收集");
    expect((await request(adjustmentPOST, activity.organizerToken, "POST")).status).toBe(409);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("建议提交失败时只保留失败审计，不留下成功 generation", async () => {
    const activity = await prepare(3, false);
    const current = (await (await request(planVersionGET, activity.organizerToken)).json()).current;
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(openAiResponse(JSON.stringify(adjustmentPayload(current.plan, false)))));
    getDb().exec("CREATE TRIGGER fail_adjustment BEFORE INSERT ON plan_adjustments BEGIN SELECT RAISE(ABORT, 'injected adjustment failure'); END;");
    try {
      expect((await request(adjustmentPOST, activity.organizerToken, "POST")).status).toBe(502);
      expect(getDb().prepare("SELECT COUNT(*) AS count FROM ai_generations WHERE kind = 'plan_adjustment'").get()).toEqual({ count: 1 });
      expect(getDb().prepare("SELECT status FROM ai_generations WHERE kind = 'plan_adjustment'").get()).toEqual({ status: "failed" });
      expect(getDb().prepare("SELECT COUNT(*) AS count FROM plan_adjustments").get()).toEqual({ count: 0 });
    } finally {
      getDb().exec("DROP TRIGGER fail_adjustment");
    }
  });

  it("未关闭或样本不足时拒绝生成，成功后保留隔离提示与建议记录", async () => {
    const activity = await prepare(3, false);
    await request(preferencesPOST, activity.organizerToken, "POST", { open: true });
    expect((await request(adjustmentPOST, activity.organizerToken, "POST")).status).toBe(409);
    await request(preferencesPOST, activity.organizerToken, "POST", { open: false });
    const current = (await (await request(planVersionGET, activity.organizerToken)).json()).current;
    const payload = adjustmentPayload(current.plan, false);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(openAiResponse(JSON.stringify(payload), "req-adjust")));
    const generated = await request(adjustmentPOST, activity.organizerToken, "POST");
    expect(generated.status, JSON.stringify(await generated.clone().json())).toBe(200);
    const body = await generated.json();
    expect(body.suggestion.plan.totalBudget).toBe(current.plan.totalBudget);
    const adjustmentState = await (await request(adjustmentGET, activity.organizerToken)).json();
    expect(adjustmentState.latest?.id).toBe(body.adjustment.id);
    expect(adjustmentState.latest?.status).toBe("pending");
    const generation = getDb().prepare("SELECT * FROM ai_generations WHERE kind = 'plan_adjustment' ORDER BY created_at DESC LIMIT 1").get() as { prompt: string; raw_response: string; request_id: string };
    expect(generation.prompt).not.toContain("不得进入 AI 提示词");
    expect(generation.prompt).not.toContain("adjust-0");
    expect(generation.prompt).not.toContain(current.id);
    expect(generation.raw_response).toBe(JSON.stringify(payload));
    expect(generation.request_id).toBe("req-adjust");
  });

  it("样本不足和 AI 超时不改变当前方案，并保留明确失败原因", async () => {
    const insufficient = await prepare(2, false);
    vi.mocked(fetch).mockClear();
    const insufficientState = await (await request(adjustmentGET, insufficient.organizerToken)).json();
    expect(insufficientState.canGenerate).toBe(false);
    expect(insufficientState.disabledReason).toBe("至少需要 3 份有效回答");
    expect((await request(adjustmentPOST, insufficient.organizerToken, "POST")).status).toBe(409);
    expect(fetch).not.toHaveBeenCalled();

    const activity = await prepare(3, false);
    const current = (await (await request(planVersionGET, activity.organizerToken)).json()).current;
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new DOMException("模拟超时", "TimeoutError")));
    const timedOut = await request(adjustmentPOST, activity.organizerToken, "POST");
    expect(timedOut.status).toBe(502);
    expect((await timedOut.json()).error).toContain("模拟超时");
    expect(fetch).toHaveBeenCalledTimes(2);
    expect((await (await request(planVersionGET, activity.organizerToken)).json()).current.id).toBe(current.id);
    expect(getDb().prepare("SELECT status FROM ai_generations WHERE kind = 'plan_adjustment'").get()).toEqual({ status: "failed" });
  });

  it("结构化关联决定硬冲突覆盖，非法或重复关联不产生部分版本", async () => {
    const activity = await prepare();
    const current = (await (await request(planVersionGET, activity.organizerToken)).json()).current;
    const riskId = "risk-diet";
    const withRisk = { ...current.plan, risks: [...current.plan.risks, { id: riskId, trigger: "饮食", action: "核对配料表并替换含花生食品", owner: "组织者 B" }] };
    const coordination = (await (await request(planVersionGET, activity.organizerToken)).json()).coordination;
    const conflict = coordination.hardConflicts[0];
    const invalid = await request(planVersionPUT, activity.organizerToken, "PUT", { plan: withRisk, hardConflictLinks: [{ conflictId: conflict.conflictId, responseId: conflict.responseId, riskId: "missing" }] });
    expect(invalid.status).toBe(422);
    const duplicate = await request(planVersionPUT, activity.organizerToken, "PUT", { plan: withRisk, hardConflictLinks: [{ conflictId: conflict.conflictId, responseId: conflict.responseId, riskId }, { conflictId: conflict.conflictId, responseId: conflict.responseId, riskId }] });
    expect(duplicate.status).toBe(422);
    const multiAction = await request(planVersionPUT, activity.organizerToken, "PUT", { plan: withRisk, hardConflictLinks: [{ conflictId: conflict.conflictId, responseId: conflict.responseId, riskId }, { conflictId: conflict.conflictId, responseId: conflict.responseId, riskId: withRisk.risks[0].id }] });
    expect(multiAction.status).toBe(422);
    expect((await (await request(planVersionGET, activity.organizerToken)).json()).history).toHaveLength(1);
    const saved = await request(planVersionPUT, activity.organizerToken, "PUT", { plan: withRisk, hardConflictLinks: [{ conflictId: conflict.conflictId, responseId: conflict.responseId, riskId }] });
    expect(saved.status, JSON.stringify(await saved.clone().json())).toBe(200);
    const state = await (await request(planVersionGET, activity.organizerToken)).json();
    expect(state.coordination.blocking).toBe(false);
    expect(state.current.sourceType).toBe("manual_edit");
    expect(state.current.parentVersionId).toBe(current.id);
    const cancelled = await request(planVersionPUT, activity.organizerToken, "PUT", { plan: withRisk, hardConflictLinks: [] });
    expect(cancelled.status).toBe(422);
    expect((await (await request(planVersionGET, activity.organizerToken)).json()).history).toHaveLength(2);
    expect((await (await request(planVersionGET, activity.organizerToken)).json()).coordination.blocking).toBe(false);
  });

  it("参与者修改限制文本后旧冲突关联失效，必须重新覆盖", async () => {
    const activity = await prepare();
    const current = (await (await request(planVersionGET, activity.organizerToken)).json()).current;
    const riskId = "risk-diet";
    const withRisk = { ...current.plan, risks: [...current.plan.risks, { id: riskId, trigger: "饮食", action: "核对配料表并替换含花生食品", owner: "组织者 B" }] };
    const originalConflict = (await (await request(planVersionGET, activity.organizerToken)).json()).coordination.hardConflicts[0];
    const saved = await request(planVersionPUT, activity.organizerToken, "PUT", { plan: withRisk, hardConflictLinks: [{ conflictId: originalConflict.conflictId, responseId: originalConflict.responseId, riskId }] });
    expect(saved.status).toBe(200);

    await request(preferencesPOST, activity.organizerToken, "POST", { open: true });
    const changed = await responsePUT(new Request(`http://localhost/api/participants/${activity.participantToken}/response`, {
      method: "PUT", headers: { "content-type": "application/json", "x-browser-id": "adjust-0" },
      body: JSON.stringify({ availableTimes: ["2026-12-03T19:00"], preferredForms: ["互动游戏"], dietaryRestrictions: "海鲜过敏", unacceptableItems: "", accessibilityNeeds: "", notes: "" }),
    }), { params: Promise.resolve({ participantToken: activity.participantToken }) });
    expect(changed.status).toBe(200);
    await request(preferencesPOST, activity.organizerToken, "POST", { open: false });

    const state = await (await request(planVersionGET, activity.organizerToken)).json();
    expect(state.current.preferenceStatus).toBe("changed");
    expect(state.coordination.blocking).toBe(true);
    expect(state.coordination.hardConflicts[0].addressed).toBe(false);
    expect(state.coordination.hardConflicts[0].conflictId).not.toBe(originalConflict.conflictId);
    const staleLink = await request(planVersionPUT, activity.organizerToken, "PUT", { plan: withRisk, hardConflictLinks: [{ conflictId: originalConflict.conflictId, responseId: originalConflict.responseId, riskId }] });
    expect(staleLink.status).toBe(422);
    expect((await (await request(planVersionGET, activity.organizerToken)).json()).history).toHaveLength(2);
  });

  it("确认建议生成 AI 来源版本，重新开启使未采纳建议过期，保存版本保留来源链", async () => {
    const activity = await prepare();
    const initial = (await (await request(planVersionGET, activity.organizerToken)).json()).current;
    const payload = adjustmentPayload(initial.plan);
    payload.hardConflictLinks = [{ conflictKey: "conflict-1", riskId: "risk-new" }];
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(openAiResponse(JSON.stringify(payload))));
    const generatedResponse = await request(adjustmentPOST, activity.organizerToken, "POST");
    expect(generatedResponse.status, JSON.stringify(await generatedResponse.clone().json())).toBe(200);
    const generated = await generatedResponse.json();
    const confirmed = await request(adjustmentPUT, activity.organizerToken, "PUT", { adjustmentId: generated.adjustment.id, plan: { ...generated.suggestion.plan, theme: "组织者二次编辑" }, hardConflictLinks: generated.suggestion.hardConflictLinks });
    expect(confirmed.status).toBe(200);
    const aiVersion = (await confirmed.json()).current;
    expect(aiVersion.sourceType).toBe("ai_preference_adjustment");
    expect(aiVersion.parentVersionId).toBe(initial.id);
    expect(aiVersion.adjustmentId).toBe(generated.adjustment.id);
    const refined = await request(planVersionPUT, activity.organizerToken, "PUT", { plan: aiVersion.plan, hardConflictLinks: aiVersion.hardConflictLinks });
    expect(refined.status).toBe(200);
    const state = await (await request(planVersionGET, activity.organizerToken)).json();
    expect(state.current.sourceType).toBe("manual_edit");
    expect(state.current.adjustmentId).toBe(aiVersion.adjustmentId);
    expect(state.current.preferenceSnapshotId).toBe(aiVersion.preferenceSnapshotId);
    expect(state.history).toHaveLength(3);
    expect((getDb().prepare("SELECT status FROM plan_adjustments WHERE id = ?").get(generated.adjustment.id) as { status: string }).status).toBe("adopted");

    const second = adjustmentPayload(initial.plan);
    second.hardConflictLinks = [{ conflictKey: "conflict-1", riskId: "risk-new" }];
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(openAiResponse(JSON.stringify(second))));
    const pending = (await (await request(adjustmentPOST, activity.organizerToken, "POST")).json()).adjustment;
    await request(preferencesPOST, activity.organizerToken, "POST", { open: true });
    const expired = await request(adjustmentPUT, activity.organizerToken, "PUT", { adjustmentId: pending.id, plan: pending.suggestion.plan, hardConflictLinks: pending.suggestion.hardConflictLinks });
    expect(expired.status).toBe(409);
    expect((getDb().prepare("SELECT status FROM plan_adjustments WHERE id = ?").get(pending.id) as { status: string }).status).toBe("stale");
  });

  it("方案变化或 AI 返回前版本变化都会作废待确认建议", async () => {
    const activity = await prepare(3, false);
    const current = (await (await request(planVersionGET, activity.organizerToken)).json()).current;
    const payload = adjustmentPayload(current.plan, false);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(openAiResponse(JSON.stringify(payload))));
    const generated = (await (await request(adjustmentPOST, activity.organizerToken, "POST")).json()).adjustment;
    await request(planVersionPUT, activity.organizerToken, "PUT", { plan: current.plan, hardConflictLinks: [] });
    expect((await (await request(adjustmentGET, activity.organizerToken)).json()).latest).toBeNull();
    expect((getDb().prepare("SELECT status FROM plan_adjustments WHERE id = ?").get(generated.id) as { status: string }).status).toBe("stale");

    let release!: (response: Response) => void;
    const delayed = new Promise<Response>((resolve) => { release = resolve; });
    vi.stubGlobal("fetch", vi.fn(() => delayed));
    const pendingRequest = request(adjustmentPOST, activity.organizerToken, "POST");
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
    const changed = (await (await request(planVersionGET, activity.organizerToken)).json()).current;
    await request(planVersionPUT, activity.organizerToken, "PUT", { plan: changed.plan, hardConflictLinks: [] });
    release(openAiResponse(JSON.stringify({ ...payload, plan: changed.plan, hardConflictLinks: [] })));
    expect((await pendingRequest).status).toBe(409);
    expect(getDb().prepare("SELECT COUNT(*) AS count FROM plan_adjustments WHERE status = 'pending'").get()).toEqual({ count: 0 });
  });

  it("丢弃建议不产生版本；非法请求体返回 422 而非 500", async () => {
    const activity = await prepare();
    const nullBody = await request(adjustmentDELETE, activity.organizerToken, "DELETE", null);
    expect(nullBody.status).toBe(422);
    const current = (await (await request(planVersionGET, activity.organizerToken)).json()).current;
    const valid = adjustmentPayload(current.plan);
    valid.hardConflictLinks = [{ conflictKey: "conflict-1", riskId: "risk-new" }];
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(openAiResponse(JSON.stringify(valid))));
    const generated = await (await request(adjustmentPOST, activity.organizerToken, "POST")).json();
    expect((await request(adjustmentDELETE, activity.organizerToken, "DELETE", { adjustmentId: generated.adjustment.id })).status).toBe(200);
    expect((await (await request(planVersionGET, activity.organizerToken)).json()).history).toHaveLength(1);

    for (const payload of [
      { ...valid, plan: { ...valid.plan, kind: "省钱版" } },
      { ...valid, plan: { ...valid.plan, budgetItems: [{ category: "物料", name: "超预算", quantity: 1, unitPrice: 1000 }] } },
      { ...valid, unresolvedConstraints: ["无法满足饮食限制"], hardConflictLinks: [] },
      { ...valid, plan: { ...valid.plan, risks: [] } },
    ]) {
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(openAiResponse(JSON.stringify(payload))));
      expect((await request(adjustmentPOST, activity.organizerToken, "POST")).status).toBe(422);
    }
    expect((await (await request(planVersionGET, activity.organizerToken)).json()).current.id).toBe(current.id);
  });

  it("定稿要求主动关闭、重新协调和当前版本评审，执行包保留来源与快照", async () => {
    const activity = await prepare();
    const current = (await (await request(planVersionGET, activity.organizerToken)).json()).current;
    const payload = adjustmentPayload(current.plan);
    payload.hardConflictLinks = [{ conflictKey: "conflict-1", riskId: "risk-new" }];
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(openAiResponse(JSON.stringify(payload))));
    const generated = await (await request(adjustmentPOST, activity.organizerToken, "POST")).json();
    await request(adjustmentPUT, activity.organizerToken, "PUT", { adjustmentId: generated.adjustment.id, plan: generated.suggestion.plan, hardConflictLinks: generated.suggestion.hardConflictLinks });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(openAiResponse(JSON.stringify(validReviewPayload()))));
    expect((await request(reviewPOST, activity.organizerToken, "POST")).status).toBe(200);
    const review = (await getDb().prepare("SELECT id FROM red_team_reviews WHERE valid = 1").get() as { id: string }).id;
    for (const issue of getDb().prepare("SELECT id, severity, perspective FROM review_issues WHERE review_id = ?").all(review) as Array<{ id: string; severity: string; perspective: string }>) {
      const accepted = issue.severity === "P2" && issue.perspective === "参与者体验";
      await reviewIssuePATCH(new Request(`http://localhost/api/activities/${activity.organizerToken}/reviews/${issue.id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ status: accepted ? "accepted_risk" : "resolved", note: accepted ? "保留替代角色" : "已核实并完成处理" }) }), { params: Promise.resolve({ organizerToken: activity.organizerToken, issueId: issue.id }) });
    }
    await request(preferencesPOST, activity.organizerToken, "POST", { open: true });
    expect((await request(finalizePOST, activity.organizerToken, "POST")).status).toBe(409);
    await request(preferencesPOST, activity.organizerToken, "POST", { open: false });
    expect((await request(finalizePOST, activity.organizerToken, "POST")).status).toBe(409);
    const version = (await (await request(planVersionGET, activity.organizerToken)).json()).current;
    await request(planVersionPUT, activity.organizerToken, "PUT", { plan: version.plan, hardConflictLinks: version.hardConflictLinks });
    expect((await request(finalizePOST, activity.organizerToken, "POST")).status).toBe(409);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(openAiResponse(JSON.stringify(validReviewPayload()))));
    await request(reviewPOST, activity.organizerToken, "POST");
    const review2 = (await getDb().prepare("SELECT id FROM red_team_reviews WHERE valid = 1").get() as { id: string }).id;
    for (const issue of getDb().prepare("SELECT id, severity, perspective FROM review_issues WHERE review_id = ?").all(review2) as Array<{ id: string; severity: string; perspective: string }>) {
      const accepted = issue.severity === "P2" && issue.perspective === "参与者体验";
      await reviewIssuePATCH(new Request(`http://localhost/api/activities/${activity.organizerToken}/reviews/${issue.id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ status: accepted ? "accepted_risk" : "resolved", note: accepted ? "保留替代角色" : "已核实并完成处理" }) }), { params: Promise.resolve({ organizerToken: activity.organizerToken, issueId: issue.id }) });
    }
    expect((await request(finalizePOST, activity.organizerToken, "POST")).status).toBe(201);
    const pack = getDb().prepare("SELECT pack_json FROM final_packs ORDER BY created_at DESC LIMIT 1").get() as { pack_json: string };
    expect(pack.pack_json).toContain("preferenceSnapshot");
    expect(pack.pack_json).toContain("provenance");
  });
});
