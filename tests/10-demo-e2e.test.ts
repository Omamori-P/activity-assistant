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
  it("一键生成包含三方案、8 份偏好、硬软冲突、已处理评审和十部分执行包的合成活动", async () => {
    const response = await demoPOST(new Request("http://localhost/api/demo", { method: "POST" }));
    expect(response.status).toBe(201);
    const { activity } = await response.json();
    expect(activity.brief).toEqual(expect.objectContaining({ name: "30 人班级破冰", participantCount: 30, budget: 300, durationHours: 2, venueType: "教室", organizerCount: 3, preparationDays: 3 }));
    expect(activity.status).toBe("finalized");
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
    expect(reviews.review.issues).toEqual(expect.arrayContaining([
      expect.objectContaining({ severity: "P1", status: "resolved" }),
      expect.objectContaining({ severity: "P2", status: "accepted_risk", resolutionNote: expect.stringMatching(/.+/) }),
    ]));
    const state = await getJson(await finalPackGET(new Request(`http://localhost/api/activities/${activity.organizerToken}/final-pack`), context(activity.organizerToken)));
    expect(Object.keys(state.pack.sections)).toHaveLength(10);
    expect(state.pack.synthetic).toBe(true);
    expect(state.pack.sections.preferenceCoordination.blocking).toBe(false);
    expect(state.pack.sections.redTeam.issues.some((issue: { status: string }) => issue.status === "accepted_risk")).toBe(true);
    const versions = await getJson(await planVersionGET(new Request(`http://localhost/api/activities/${activity.organizerToken}/plan-version`), context(activity.organizerToken)));
    expect(versions.current.plan.name).toBe("三人成队·偏好调整版");
    expect(versions.current.preferenceStatus).toBe("current");
    expect(versions.current.provenance.map((item: { sourceType: string }) => item.sourceType)).toEqual(["candidate_selection", "ai_preference_adjustment"]);
    expect(state.pack.sections.preferenceCoordination.provenance.some((item: { sourceType: string }) => item.sourceType === "ai_preference_adjustment")).toBe(true);
    const adjustments = await getJson(await adjustmentGET(new Request(`http://localhost/api/activities/${activity.organizerToken}/plan-adjustment`), context(activity.organizerToken)));
    expect(adjustments.history).toHaveLength(1);
    expect(adjustments.history[0].status).toBe("adopted");
    expect(adjustments.history[0].suggestion.plan.name).toBe("三人成队·偏好调整版");
  });

  it("非重置载入不删除未完成的旧演示，只有显式重置才重建", async () => {
    const first = await (await demoPOST(new Request("http://localhost/api/demo", { method: "POST" }))).json();
    getDb().prepare("UPDATE activities SET status = 'plan_selected', final_pack_id = NULL WHERE id = ?").run(first.activity.id);
    const reused = await demoPOST(new Request("http://localhost/api/demo", { method: "POST" }));
    expect(reused.status).toBe(200);
    const reusedBody = await reused.json();
    expect(reusedBody.activity.id).toBe(first.activity.id);
    expect(reusedBody.activity.status).toBe("plan_selected");
    expect((await activityGET(new Request(`http://localhost/api/activities/${first.activity.organizerToken}`), context(first.activity.organizerToken))).status).toBe(200);

    const reset = await (await demoPOST(new Request("http://localhost/api/demo?reset=1", { method: "POST" }))).json();
    expect(reset.activity.id).not.toBe(first.activity.id);
    expect(reset.activity.status).toBe("finalized");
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

  it("重复载入不新增活动，显式重置只重建合成演示", async () => {
    const first = await (await demoPOST(new Request("http://localhost/api/demo", { method: "POST" }))).json();
    const second = await (await demoPOST(new Request("http://localhost/api/demo", { method: "POST" }))).json();
    expect(second.activity.id).toBe(first.activity.id);

    const ordinary = await createActivityPOST(new Request("http://localhost/api/activities", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(validBrief()),
    }));
    const ordinaryActivity = (await ordinary.json()).activity;
    const deleted = await import("../app/api/activities/[organizerToken]/route");
    await deleted.DELETE(new Request("http://localhost/api/activities/x", { method: "DELETE" }), context(first.activity.organizerToken));
    const reset = await demoPOST(new Request("http://localhost/api/demo?reset=1", { method: "POST" }));
    expect(reset.status).toBe(201);
    const resetBody = await reset.json();
    expect(resetBody.activity.id).not.toBe(first.activity.id);
    expect((await activityGET(new Request(`http://localhost/api/activities/${ordinaryActivity.organizerToken}`), context(ordinaryActivity.organizerToken))).status).toBe(200);
    const state = await getJson(await finalPackGET(new Request(`http://localhost/api/activities/${resetBody.activity.organizerToken}/final-pack`), context(resetBody.activity.organizerToken)));
    expect(state.pack.revision).toBe(1);
    expect(state.pack.sections.preferenceCoordination.blocking).toBe(false);
  });
});
