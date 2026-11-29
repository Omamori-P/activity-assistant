import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { closeDb, getDb } from "@/server/db";
import { openAiResponse, validPlansPayload, validReviewPayload } from "./ai-fixtures";
import { validBrief } from "./fixtures";

const testDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "activity-assistant-08-"));
process.env.DATABASE_PATH = path.join(testDirectory, "test.db");
process.env.DEEPSEEK_API_KEY = "test-key";

let createActivityPOST: typeof import("../app/api/activities/route").POST;
let plansPOST: typeof import("../app/api/activities/[organizerToken]/plans/route").POST;
let planVersionPOST: typeof import("../app/api/activities/[organizerToken]/plan-version/route").POST;
let planVersionPUT: typeof import("../app/api/activities/[organizerToken]/plan-version/route").PUT;
let preferencesPOST: typeof import("../app/api/activities/[organizerToken]/preferences/route").POST;
let reviewsPOST: typeof import("../app/api/activities/[organizerToken]/reviews/route").POST;
let issuePATCH: typeof import("../app/api/activities/[organizerToken]/reviews/[issueId]/route").PATCH;
let participantPUT: typeof import("../app/api/participants/[participantToken]/response/route").PUT;
let finalPackGET: typeof import("../app/api/activities/[organizerToken]/final-pack/route").GET;
let finalPackPOST: typeof import("../app/api/activities/[organizerToken]/final-pack/route").POST;
let finalPackRevisionPOST: typeof import("../app/api/activities/[organizerToken]/final-pack/revision/route").POST;
let finalPackExportGET: typeof import("../app/api/activities/[organizerToken]/final-pack/export/route").GET;

beforeAll(async () => {
  ({ POST: createActivityPOST } = await import("../app/api/activities/route"));
  ({ POST: plansPOST } = await import("../app/api/activities/[organizerToken]/plans/route"));
  ({ POST: planVersionPOST, PUT: planVersionPUT } = await import("../app/api/activities/[organizerToken]/plan-version/route"));
  ({ POST: preferencesPOST } = await import("../app/api/activities/[organizerToken]/preferences/route"));
  ({ POST: reviewsPOST } = await import("../app/api/activities/[organizerToken]/reviews/route"));
  ({ PATCH: issuePATCH } = await import("../app/api/activities/[organizerToken]/reviews/[issueId]/route"));
  ({ PUT: participantPUT } = await import("../app/api/participants/[participantToken]/response/route"));
  ({ GET: finalPackGET, POST: finalPackPOST } = await import("../app/api/activities/[organizerToken]/final-pack/route"));
  ({ POST: finalPackRevisionPOST } = await import("../app/api/activities/[organizerToken]/final-pack/revision/route"));
  ({ GET: finalPackExportGET } = await import("../app/api/activities/[organizerToken]/final-pack/export/route"));
});

beforeEach(() => {
  getDb().exec("DELETE FROM plan_adjustments; DELETE FROM preference_snapshots; DELETE FROM final_packs; DELETE FROM review_issues; DELETE FROM red_team_reviews; DELETE FROM plan_versions; DELETE FROM preference_responses; DELETE FROM ai_generations; DELETE FROM plans; DELETE FROM brief_versions; DELETE FROM activities;");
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

async function createSelectedActivity() {
  const brief = validBrief();
  const created = await createActivityPOST(new Request("http://localhost/api/activities", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(brief),
  }));
  const activity = await created.json();
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(openAiResponse(JSON.stringify(validPlansPayload(brief)))));
  await plansPOST(new Request(`http://localhost/api/activities/${activity.organizerToken}/plans`, {
    method: "POST",
  }), organizerContext(activity.organizerToken));
  const selected = await planVersionPOST(new Request(`http://localhost/api/activities/${activity.organizerToken}/plan-version`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ kind: "高参与版" }),
  }), organizerContext(activity.organizerToken));
  const version = (await selected.json()).current;
  return { activity, version };
}

async function generateReview(activity: { organizerToken: string }) {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(openAiResponse(JSON.stringify(validReviewPayload()), "review-request")));
  const generated = await reviewsPOST(new Request(`http://localhost/api/activities/${activity.organizerToken}/reviews`, {
    method: "POST",
  }), organizerContext(activity.organizerToken));
  return (await generated.json()).review;
}

async function resolveReviewIssues(activity: { organizerToken: string }, review: { issues: Array<{ id: string; severity: string; perspective: string }> }) {
  for (const issue of review.issues) {
    const accepted = issue.severity === "P2" && issue.perspective === "参与者体验";
    await issuePATCH(new Request(`http://localhost/api/activities/${activity.organizerToken}/reviews/${issue.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ status: accepted ? "accepted_risk" : "resolved", note: accepted ? "主持人改为自愿分享" : "已处理并完成彩排" }),
    }), { params: Promise.resolve({ organizerToken: activity.organizerToken, issueId: issue.id }) });
  }
}

async function createReadyActivity() {
  const selected = await createSelectedActivity();
  const { activity } = selected;
  let version = selected.version;
  await preferencesPOST(new Request(`http://localhost/api/activities/${activity.organizerToken}/preferences`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ open: true }),
  }), organizerContext(activity.organizerToken));
  await preferencesPOST(new Request(`http://localhost/api/activities/${activity.organizerToken}/preferences`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ open: false }),
  }), organizerContext(activity.organizerToken));
  const coordinated = await planVersionPUT(new Request(`http://localhost/api/activities/${activity.organizerToken}/plan-version`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ plan: version.plan, hardConflictLinks: [] }),
  }), organizerContext(activity.organizerToken));
  version = (await coordinated.json()).current;
  const review = await generateReview(activity);
  await resolveReviewIssues(activity, review);
  return { activity, version, review };
}

const expectedSections = [
  "overview",
  "finalPlan",
  "timeline",
  "budget",
  "materials",
  "tasks",
  "preferenceCoordination",
  "redTeam",
  "checklist",
  "notifications",
];

describe("工单 08：定稿、执行包与导出", () => {
  it("满足条件后定稿，锁定十部分执行包并关闭参与者写操作", async () => {
    const { activity, version: initialVersion } = await createReadyActivity();
    await preferencesPOST(new Request(`http://localhost/api/activities/${activity.organizerToken}/preferences`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ open: true }),
    }), organizerContext(activity.organizerToken));
    const beforeFinalize = await participantPUT(new Request(`http://localhost/api/participants/${activity.participantToken}/response`, {
      method: "PUT",
      headers: { "content-type": "application/json", "x-browser-id": "browser-existing" },
      body: JSON.stringify({ availableTimes: ["2026-12-03T19:00"], preferredForms: ["互动游戏"] }),
    }), participantContext(activity.participantToken));
    expect(beforeFinalize.status).toBe(200);
    await preferencesPOST(new Request(`http://localhost/api/activities/${activity.organizerToken}/preferences`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ open: false }),
    }), organizerContext(activity.organizerToken));
    const coordinated = await planVersionPUT(new Request(`http://localhost/api/activities/${activity.organizerToken}/plan-version`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ plan: initialVersion.plan, hardConflictLinks: initialVersion.hardConflictLinks }),
    }), organizerContext(activity.organizerToken));
    const version = (await coordinated.json()).current;
    const review = await generateReview(activity);
    await resolveReviewIssues(activity, review);

    const response = await finalPackPOST(new Request(`http://localhost/api/activities/${activity.organizerToken}/final-pack`, {
      method: "POST",
    }), organizerContext(activity.organizerToken));

    expect(response.status, JSON.stringify(await response.clone().json())).toBe(201);
    const body = await response.json();
    expect(Object.keys(body.pack.sections)).toEqual(expectedSections);
    expect(body.pack.revision).toBe(1);
    expect(body.pack.planVersion).toEqual(expect.objectContaining({ id: version.id, version: version.version }));
    expect(body.pack.review).toEqual(expect.objectContaining({ id: review.id, createdAt: review.createdAt }));
    expect(body.activity.status).toBe("finalized");
    expect(body.activity.preferencesOpen).toBe(false);

    const current = await finalPackGET(new Request(`http://localhost/api/activities/${activity.organizerToken}/final-pack`), organizerContext(activity.organizerToken));
    expect((await current.json()).pack.id).toBe(body.pack.id);

    const participant = await participantPUT(new Request(`http://localhost/api/participants/${activity.participantToken}/response`, {
      method: "PUT",
      headers: { "content-type": "application/json", "x-browser-id": "browser-existing" },
      body: JSON.stringify({ availableTimes: ["2026-12-03T20:00"], preferredForms: ["分享交流"] }),
    }), participantContext(activity.participantToken));
    expect(participant.status).toBe(403);
  });

  it("没有当前版本评审时拒绝定稿", async () => {
    const { activity } = await createSelectedActivity();
    const response = await finalPackPOST(new Request(`http://localhost/api/activities/${activity.organizerToken}/final-pack`, {
      method: "POST",
    }), organizerContext(activity.organizerToken));
    expect(response.status).toBe(409);
    expect((await response.json()).error).toContain("尚无有效红队评审");
  });

  it("从未主动关闭偏好或关闭后未重新协调时拒绝定稿", async () => {
    const { activity } = await createSelectedActivity();
    const review = await generateReview(activity);
    await resolveReviewIssues(activity, review);
    const neverClosed = await finalPackPOST(new Request(`http://localhost/api/activities/${activity.organizerToken}/final-pack`, {
      method: "POST",
    }), organizerContext(activity.organizerToken));
    expect(neverClosed.status).toBe(409);
    expect((await neverClosed.json()).error).toContain("主动关闭");

    await preferencesPOST(new Request(`http://localhost/api/activities/${activity.organizerToken}/preferences`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ open: true }),
    }), organizerContext(activity.organizerToken));
    await preferencesPOST(new Request(`http://localhost/api/activities/${activity.organizerToken}/preferences`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ open: false }),
    }), organizerContext(activity.organizerToken));
    const staleReview = await finalPackPOST(new Request(`http://localhost/api/activities/${activity.organizerToken}/final-pack`, {
      method: "POST",
    }), organizerContext(activity.organizerToken));
    expect(staleReview.status).toBe(409);
    expect((await staleReview.json()).error).toContain("偏好已变化");
  });

  it("待处理 P0/P1 和 P2 拒绝定稿并定位到问题", async () => {
    const { activity } = await createSelectedActivity();
    const review = await generateReview(activity);
    const p0 = review.issues.find((issue: { severity: string }) => issue.severity === "P0");
    const p2 = review.issues.find((issue: { severity: string }) => issue.severity === "P2");

    const response = await finalPackPOST(new Request(`http://localhost/api/activities/${activity.organizerToken}/final-pack`, {
      method: "POST",
    }), organizerContext(activity.organizerToken));
    expect(response.status).toBe(409);
    const body = await response.json();
    expect(body.error).toContain(p0.description);
    expect(body.error).toContain(p0.id.slice(0, 8));
    expect(body.error).toContain(p2.description);

    const state = await finalPackGET(new Request(`http://localhost/api/activities/${activity.organizerToken}/final-pack`), organizerContext(activity.organizerToken));
    expect((await state.json()).readiness.blockingIssues).toEqual(expect.arrayContaining([
      expect.objectContaining({ issueId: p0.id }),
      expect.objectContaining({ issueId: p2.id }),
    ]));
  });

  it("遗留数据中的已接受 P0 仍拒绝定稿", async () => {
    const { activity } = await createSelectedActivity();
    const review = await generateReview(activity);
    const p0 = review.issues.find((issue: { severity: string }) => issue.severity === "P0");
    // 当前 API 拒绝接受 P0；这里仅构造遗留脏数据，断言仍全部通过 HTTP 观察。
    getDb().prepare("UPDATE review_issues SET status = 'accepted_risk', resolution_note = '异常历史数据' WHERE id = ?").run(p0.id);

    const response = await finalPackPOST(new Request(`http://localhost/api/activities/${activity.organizerToken}/final-pack`, {
      method: "POST",
    }), organizerContext(activity.organizerToken));
    expect(response.status).toBe(409);
    expect((await response.json()).error).toContain(p0.id.slice(0, 8));
  });

  it("Markdown 与 JSON 导出始终使用同一锁定版本和评审", async () => {
    const { activity } = await createReadyActivity();
    const finalized = await finalPackPOST(new Request(`http://localhost/api/activities/${activity.organizerToken}/final-pack`, {
      method: "POST",
    }), organizerContext(activity.organizerToken));
    const { pack } = await finalized.json();

    const repeated = await finalPackPOST(new Request(`http://localhost/api/activities/${activity.organizerToken}/final-pack`, {
      method: "POST",
    }), organizerContext(activity.organizerToken));
    expect(repeated.status, JSON.stringify(await repeated.clone().json())).toBe(200);
    expect((await repeated.json()).pack.id).toBe(pack.id);

    const jsonResponse = await finalPackExportGET(new Request(`http://localhost/api/activities/${activity.organizerToken}/final-pack/export?format=json`), organizerContext(activity.organizerToken));
    expect(jsonResponse.headers.get("content-type")).toContain("application/json");
    expect(jsonResponse.headers.get("content-disposition")).toContain(`activity-execution-pack-r${pack.revision}.json`);
    const exportedJson = await jsonResponse.json();
    expect(exportedJson.id).toBe(pack.id);
    expect(exportedJson.planVersion.id).toBe(pack.planVersion.id);
    expect(exportedJson.review.id).toBe(pack.review.id);

    const markdownResponse = await finalPackExportGET(new Request(`http://localhost/api/activities/${activity.organizerToken}/final-pack/export?format=markdown`), organizerContext(activity.organizerToken));
    expect(markdownResponse.headers.get("content-type")).toContain("text/markdown");
    const markdown = await markdownResponse.text();
    expect(markdown.match(/^## \d+\./gm)).toHaveLength(10);
    expect(markdown).toContain(`锁定方案 v${pack.planVersion.version}`);
    expect(markdown).toContain(pack.review.createdAt);
    expect(markdown).toContain(pack.sections.finalPlan.name);
    expect(markdown).toContain("主持人改为自愿分享");
    expect(markdown).toContain("来源链与偏好快照依据");
    expect(markdown).toContain(`v${pack.planVersion.version}`);
    expect(markdown).toContain(pack.sections.preferenceCoordination.preferenceSnapshot?.id.slice(0, 8));

    const invalid = await finalPackExportGET(new Request(`http://localhost/api/activities/${activity.organizerToken}/final-pack/export?format=pdf`), organizerContext(activity.organizerToken));
    expect(invalid.status).toBe(422);
  });

  it("旧实验执行包缺少追溯结构时拒绝兼容读取", async () => {
    const { activity } = await createReadyActivity();
    const finalized = await finalPackPOST(new Request(`http://localhost/api/activities/${activity.organizerToken}/final-pack`, {
      method: "POST",
    }), organizerContext(activity.organizerToken));
    const { pack } = await finalized.json();
    getDb().prepare("UPDATE final_packs SET pack_json = json_remove(pack_json, '$.sections.preferenceCoordination.provenance') WHERE id = ?").run(pack.id);
    const response = await finalPackGET(new Request(`http://localhost/api/activities/${activity.organizerToken}/final-pack`), organizerContext(activity.organizerToken));
    expect(response.status).toBe(409);
    expect((await response.json()).error).toContain("旧实验执行包");
  });

  it("定稿内容不可覆盖，复制修订版后保留历史并重新评审", async () => {
    const { activity, version, review } = await createReadyActivity();
    const finalized = await finalPackPOST(new Request(`http://localhost/api/activities/${activity.organizerToken}/final-pack`, {
      method: "POST",
    }), organizerContext(activity.organizerToken));
    const firstPack = (await finalized.json()).pack;

    const blockedEdit = await planVersionPUT(new Request(`http://localhost/api/activities/${activity.organizerToken}/plan-version`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...version.plan, name: "不能覆盖已定稿方案" }),
    }), organizerContext(activity.organizerToken));
    expect(blockedEdit.status).toBe(409);

    const revision = await finalPackRevisionPOST(new Request(`http://localhost/api/activities/${activity.organizerToken}/final-pack/revision`, {
      method: "POST",
    }), organizerContext(activity.organizerToken));
    expect(revision.status).toBe(201);
    const revisionBody = await revision.json();
    expect(revisionBody.version.version).toBe(version.version + 1);
    expect(revisionBody.activity.status).toBe("plan_selected");
    expect(revisionBody.state.pack).toBeNull();
    expect(revisionBody.state.history).toEqual([expect.objectContaining({ id: firstPack.id, review: expect.objectContaining({ id: review.id }) })]);

    const edited = await planVersionPUT(new Request(`http://localhost/api/activities/${activity.organizerToken}/plan-version`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...revisionBody.version.plan, name: "修订后手动编辑版" }),
    }), organizerContext(activity.organizerToken));
    expect(edited.status).toBe(200);
    const editedBody = await edited.json();
    const unlockedState = await finalPackGET(new Request(`http://localhost/api/activities/${activity.organizerToken}/final-pack`), organizerContext(activity.organizerToken));
    expect((await unlockedState.json()).pack).toBeNull();

    const secondReview = await generateReview(activity);
    expect(secondReview.id).not.toBe(review.id);
    await resolveReviewIssues(activity, secondReview);
    const secondFinal = await finalPackPOST(new Request(`http://localhost/api/activities/${activity.organizerToken}/final-pack`, {
      method: "POST",
    }), organizerContext(activity.organizerToken));
    expect(secondFinal.status).toBe(201);
    const secondBody = await secondFinal.json();
    expect(secondBody.pack.revision).toBe(2);
    expect(secondBody.pack.id).not.toBe(firstPack.id);
    expect(secondBody.pack.planVersion.id).toBe(editedBody.current.id);
    expect(secondBody.pack.review.id).toBe(secondReview.id);

    const state = await finalPackGET(new Request(`http://localhost/api/activities/${activity.organizerToken}/final-pack`), organizerContext(activity.organizerToken));
    expect((await state.json()).history.map((pack: { id: string }) => pack.id)).toEqual([secondBody.pack.id, firstPack.id]);
  });
});
