import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { closeDb, getDb } from "@/server/db";
import { DEMO_MARKER } from "@/server/demo-data";
import { validBrief } from "./fixtures";

const testDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "activity-assistant-10-"));
process.env.DATABASE_PATH = path.join(testDirectory, "test.db");

let demoPOST: typeof import("../app/api/demo/route").POST;
let createActivityPOST: typeof import("../app/api/activities/route").POST;
let activityGET: typeof import("../app/api/activities/[organizerToken]/route").GET;
let plansGET: typeof import("../app/api/activities/[organizerToken]/plans/route").GET;
let opportunityGET: typeof import("../app/api/activities/[organizerToken]/opportunity-cost/route").GET;
let preferencesGET: typeof import("../app/api/activities/[organizerToken]/preferences/route").GET;
let reviewsGET: typeof import("../app/api/activities/[organizerToken]/reviews/route").GET;
let finalPackGET: typeof import("../app/api/activities/[organizerToken]/final-pack/route").GET;
let planVersionGET: typeof import("../app/api/activities/[organizerToken]/plan-version/route").GET;
let adjustmentGET: typeof import("../app/api/activities/[organizerToken]/plan-adjustment/route").GET;

beforeAll(async () => {
  ({ POST: demoPOST } = await import("../app/api/demo/route"));
  ({ POST: createActivityPOST } = await import("../app/api/activities/route"));
  ({ GET: activityGET } = await import("../app/api/activities/[organizerToken]/route"));
  ({ GET: plansGET } = await import("../app/api/activities/[organizerToken]/plans/route"));
  ({ GET: opportunityGET } = await import("../app/api/activities/[organizerToken]/opportunity-cost/route"));
  ({ GET: preferencesGET } = await import("../app/api/activities/[organizerToken]/preferences/route"));
  ({ GET: reviewsGET } = await import("../app/api/activities/[organizerToken]/reviews/route"));
  ({ GET: finalPackGET } = await import("../app/api/activities/[organizerToken]/final-pack/route"));
  ({ GET: planVersionGET } = await import("../app/api/activities/[organizerToken]/plan-version/route"));
  ({ GET: adjustmentGET } = await import("../app/api/activities/[organizerToken]/plan-adjustment/route"));
});

beforeEach(() => {
  getDb().exec("DELETE FROM deletion_events; DELETE FROM plan_adjustments; DELETE FROM preference_snapshots; DELETE FROM final_packs; DELETE FROM review_issues; DELETE FROM red_team_reviews; DELETE FROM plan_versions; DELETE FROM preference_responses; DELETE FROM ai_generations; DELETE FROM plans; DELETE FROM brief_versions; DELETE FROM activities;");
});

afterEach(() => vi.restoreAllMocks());

afterAll(() => {
  closeDb();
  fs.rmSync(testDirectory, { recursive: true, force: true });
});

function context(token: string) {
  return { params: Promise.resolve({ organizerToken: token }) };
}

async function getJson(response: Response) {
  expect(response.status).toBe(200);
  return response.json();
}

describe("工单 10：合成演示数据与完整演示链路", () => {
  it("一键生成三方案和 8 份已关闭偏好，停在可继续 AI 调整的初始停点", async () => {
    const response = await demoPOST(new Request("http://localhost/api/demo", { method: "POST" }));
    expect(response.status).toBe(201);
    const { activity } = await response.json();
    expect(activity.brief).toEqual(expect.objectContaining({ name: "30 人班级破冰", participantCount: 30, budget: 300, durationHours: 2, venueType: "教室", organizerCount: 3, preparationDays: 3 }));
    expect(activity.status).toBe("preferences_closed");
    expect(activity.preferencesOpen).toBe(false);
    expect(activity.preferencesClosed).toBe(true);
    expect(activity.isDemo).toBe(true);

    const plans = await getJson(await plansGET(new Request(`http://localhost/api/activities/${activity.organizerToken}/plans`), context(activity.organizerToken)));
    expect(new Set(plans.plans.map((plan: { kind: string }) => plan.kind))).toEqual(new Set(["省钱版", "高参与版", "易执行版"]));
    expect(new Set(plans.plans.map((plan: { totalBudget: number }) => plan.totalBudget)).size).toBe(3);
    const costs = await getJson(await opportunityGET(new Request(`http://localhost/api/activities/${activity.organizerToken}/opportunity-cost`), context(activity.organizerToken)));
    expect(costs.opportunityCost.rows).toHaveLength(3);

    const preferences = await getJson(await preferencesGET(new Request(`http://localhost/api/activities/${activity.organizerToken}/preferences`), context(activity.organizerToken)));
    expect(preferences.summary.total).toBe(8);
    expect(preferences.summary.hardConflicts.length).toBeGreaterThanOrEqual(3);
    expect(preferences.summary.softConflicts.length).toBeGreaterThanOrEqual(1);

    const reviews = await getJson(await reviewsGET(new Request(`http://localhost/api/activities/${activity.organizerToken}/reviews`), context(activity.organizerToken)));
    expect(reviews.review).toBeNull();
    const state = await getJson(await finalPackGET(new Request(`http://localhost/api/activities/${activity.organizerToken}/final-pack`), context(activity.organizerToken)));
    expect(state.pack).toBeNull();
    expect(state.history).toEqual([]);
    expect(state.readiness.canFinalize).toBe(false);
    const versions = await getJson(await planVersionGET(new Request(`http://localhost/api/activities/${activity.organizerToken}/plan-version`), context(activity.organizerToken)));
    expect(versions.current.plan.name).toBe("三人成队");
    expect(versions.current.provenance.map((item: { sourceType: string }) => item.sourceType)).toEqual(["candidate_selection"]);
    const adjustments = await getJson(await adjustmentGET(new Request(`http://localhost/api/activities/${activity.organizerToken}/plan-adjustment`), context(activity.organizerToken)));
    expect(adjustments.canGenerate).toBe(true);
    expect(adjustments.latest).toBeNull();
    expect(adjustments.history).toEqual([]);
  });

  it("每次载入都恢复为偏好已关闭的初始停点，显式重置也重建演示", async () => {
    const first = await (await demoPOST(new Request("http://localhost/api/demo", { method: "POST" }))).json();
    getDb().prepare("UPDATE activities SET status = 'finalized' WHERE id = ?").run(first.activity.id);

    const reloaded = await demoPOST(new Request("http://localhost/api/demo", { method: "POST" }));
    expect(reloaded.status).toBe(201);
    const reloadedBody = await reloaded.json();
    expect(reloadedBody.activity.id).not.toBe(first.activity.id);
    expect(reloadedBody.activity.status).toBe("preferences_closed");
    expect(getDb().prepare("SELECT COUNT(*) AS count FROM activities WHERE id = ?").get(first.activity.id)).toEqual({ count: 0 });
    expect(getDb().prepare("SELECT record_counts_json FROM deletion_events ORDER BY deleted_at DESC LIMIT 1").get()).toEqual({
      record_counts_json: expect.stringContaining('"activities":1'),
    });

    const reset = await demoPOST(new Request("http://localhost/api/demo?reset=1", { method: "POST" }));
    expect(reset.status).toBe(201);
    const resetBody = await reset.json();
    expect(resetBody.activity.id).not.toBe(reloadedBody.activity.id);
    expect(resetBody.activity.status).toBe("preferences_closed");
  });

  it("普通活动即使填写相同演示标记，也不会被公开重置接口删除", async () => {
    const created = await createActivityPOST(new Request("http://localhost/api/activities", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(validBrief({ otherConstraints: `普通活动；${DEMO_MARKER}` })),
    }));
    expect(created.status).toBe(201);
    const { activity } = await created.json();
    expect(activity.isDemo).toBe(false);

    const reset = await demoPOST(new Request("http://localhost/api/demo?reset=1", { method: "POST" }));
    expect(reset.status).toBe(201);
    const retained = await activityGET(new Request(`http://localhost/api/activities/${activity.organizerToken}`), context(activity.organizerToken));
    expect(retained.status).toBe(200);
  });

  it("旧格式演示自动重建且只删除演示活动，普通活动保持不变", async () => {
    const first = await (await demoPOST(new Request("http://localhost/api/demo", { method: "POST" }))).json();
    const ordinaryResponse = await createActivityPOST(new Request("http://localhost/api/activities", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(validBrief()),
    }));
    const ordinaryActivity = (await ordinaryResponse.json()).activity;
    getDb().prepare("UPDATE plan_versions SET source_type = 'legacy_unsupported' WHERE id = ?").run(first.activity.selectedPlanVersionId);
    getDb().prepare("UPDATE activities SET status = 'finalized' WHERE id = ?").run(first.activity.id);

    const rebuilt = await demoPOST(new Request("http://localhost/api/demo", { method: "POST" }));
    expect(rebuilt.status).toBe(201);
    const rebuiltBody = await rebuilt.json();
    expect(rebuiltBody.activity.id).not.toBe(first.activity.id);
    expect(rebuiltBody.activity.status).toBe("preferences_closed");
    expect((await activityGET(new Request(`http://localhost/api/activities/${first.activity.organizerToken}`), context(first.activity.organizerToken))).status).toBe(404);
    expect((await activityGET(new Request(`http://localhost/api/activities/${ordinaryActivity.organizerToken}`), context(ordinaryActivity.organizerToken))).status).toBe(200);
    const state = await getJson(await finalPackGET(new Request(`http://localhost/api/activities/${rebuiltBody.activity.organizerToken}/final-pack`), context(rebuiltBody.activity.organizerToken)));
    expect(state.pack).toBeNull();
    expect(state.readiness.canFinalize).toBe(false);
  });
});
