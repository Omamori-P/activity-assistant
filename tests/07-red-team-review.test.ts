import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { closeDb, getDb } from "@/server/db";
import { openAiResponse, validPlansPayload, validReviewPayload } from "./ai-fixtures";
import { validBrief } from "./fixtures";

const testDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "activity-assistant-07-"));
process.env.DATABASE_PATH = path.join(testDirectory, "test.db");
process.env.DEEPSEEK_API_KEY = "test-key";

let createActivityPOST: typeof import("../app/api/activities/route").POST;
let plansPOST: typeof import("../app/api/activities/[organizerToken]/plans/route").POST;
let planVersionPOST: typeof import("../app/api/activities/[organizerToken]/plan-version/route").POST;
let planVersionGET: typeof import("../app/api/activities/[organizerToken]/plan-version/route").GET;
let planVersionPUT: typeof import("../app/api/activities/[organizerToken]/plan-version/route").PUT;
let preferencesPOST: typeof import("../app/api/activities/[organizerToken]/preferences/route").POST;
let reviewsGET: typeof import("../app/api/activities/[organizerToken]/reviews/route").GET;
let reviewsPOST: typeof import("../app/api/activities/[organizerToken]/reviews/route").POST;
let issuePATCH: typeof import("../app/api/activities/[organizerToken]/reviews/[issueId]/route").PATCH;

beforeAll(async () => {
  ({ POST: createActivityPOST } = await import("../app/api/activities/route"));
  ({ POST: plansPOST } = await import("../app/api/activities/[organizerToken]/plans/route"));
  ({ POST: planVersionPOST, GET: planVersionGET, PUT: planVersionPUT } = await import("../app/api/activities/[organizerToken]/plan-version/route"));
  ({ POST: preferencesPOST } = await import("../app/api/activities/[organizerToken]/preferences/route"));
  ({ GET: reviewsGET, POST: reviewsPOST } = await import("../app/api/activities/[organizerToken]/reviews/route"));
  ({ PATCH: issuePATCH } = await import("../app/api/activities/[organizerToken]/reviews/[issueId]/route"));
});

beforeEach(() => {
  getDb().exec("DELETE FROM review_issues; DELETE FROM red_team_reviews; DELETE FROM plan_versions; DELETE FROM preference_responses; DELETE FROM ai_generations; DELETE FROM plans; DELETE FROM brief_versions; DELETE FROM activities;");
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

afterAll(() => {
  closeDb();
  fs.rmSync(testDirectory, { recursive: true, force: true });
});

function context(token: string) {
  return { params: Promise.resolve({ organizerToken: token }) };
}

async function createSelectedActivity() {
  const created = await createActivityPOST(new Request("http://localhost/api/activities", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(validBrief()),
  }));
  const body = await created.json();
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(openAiResponse(JSON.stringify(validPlansPayload(validBrief())))));
  await plansPOST(new Request(`http://localhost/api/activities/${body.organizerToken}/plans`, {
    method: "POST",
  }), context(body.organizerToken));
  await planVersionPOST(new Request(`http://localhost/api/activities/${body.organizerToken}/plan-version`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ kind: "高参与版" }),
  }), context(body.organizerToken));
  return body;
}

describe("工单 07：AI 红队评审与问题处理", () => {
  it("生成四视角结构化评审并保存 AI 记录", async () => {
    const created = await createSelectedActivity();
    const fetchMock = vi.fn().mockResolvedValue(openAiResponse(JSON.stringify(validReviewPayload()), "review-request"));
    vi.stubGlobal("fetch", fetchMock);

    const response = await reviewsPOST(new Request(`http://localhost/api/activities/${created.organizerToken}/reviews`, {
      method: "POST",
    }), context(created.organizerToken));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.review.issues).toHaveLength(4);
    expect(new Set(body.review.issues.map((issue: { perspective: string }) => issue.perspective)).size).toBe(4);
    expect(body.readiness.canFinalize).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const record = getDb().prepare("SELECT * FROM ai_generations WHERE activity_id = ? AND kind = 'red_team'").get(created.activity.id) as {
      status: string;
      schema_valid: number;
      business_valid: number;
      request_id: string;
      plan_version_id: string;
    };
    expect(record.status).toBe("success");
    expect(record.schema_valid).toBe(1);
    expect(record.business_valid).toBe(1);
    expect(record.request_id).toBe("review-request");
    expect(record.plan_version_id).toBeTruthy();
  });

  it("P0/P1 不能接受风险，P2 填写原因后才可接受", async () => {
    const created = await createSelectedActivity();
    expect((await preferencesPOST(new Request(`http://localhost/api/activities/${created.organizerToken}/preferences`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ open: false }),
    }), context(created.organizerToken))).status).toBe(200);
    const version = await planVersionGET(new Request(`http://localhost/api/activities/${created.organizerToken}/plan-version`), context(created.organizerToken));
    expect((await planVersionPUT(new Request(`http://localhost/api/activities/${created.organizerToken}/plan-version`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ plan: (await version.json()).current.plan }),
    }), context(created.organizerToken))).status).toBe(200);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(openAiResponse(JSON.stringify(validReviewPayload()))));
    const generated = await reviewsPOST(new Request(`http://localhost/api/activities/${created.organizerToken}/reviews`, {
      method: "POST",
    }), context(created.organizerToken));
    const { review } = await generated.json();
    const p0 = review.issues.find((issue: { severity: string }) => issue.severity === "P0");
    const p1 = review.issues.find((issue: { severity: string }) => issue.severity === "P1");
    const p2 = review.issues.find((issue: { severity: string }) => issue.severity === "P2");

    const rejectP0 = await issuePATCH(new Request(`http://localhost/api/activities/${created.organizerToken}/reviews/${p0.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ status: "accepted_risk", note: "不能接受" }),
    }), { params: Promise.resolve({ organizerToken: created.organizerToken, issueId: p0.id }) });
    expect(rejectP0.status).toBe(409);

    const resolveP0 = await issuePATCH(new Request(`http://localhost/api/activities/${created.organizerToken}/reviews/${p0.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ status: "resolved", note: "已补充安全说明" }),
    }), { params: Promise.resolve({ organizerToken: created.organizerToken, issueId: p0.id }) });
    expect(resolveP0.status).toBe(200);
    expect((await issuePATCH(new Request(`http://localhost/api/activities/${created.organizerToken}/reviews/${p1.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ status: "resolved", note: "已调整预算" }),
    }), { params: Promise.resolve({ organizerToken: created.organizerToken, issueId: p1.id }) })).status).toBe(200);

    const acceptWithoutNote = await issuePATCH(new Request(`http://localhost/api/activities/${created.organizerToken}/reviews/${p2.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ status: "accepted_risk", note: "" }),
    }), { params: Promise.resolve({ organizerToken: created.organizerToken, issueId: p2.id }) });
    expect(acceptWithoutNote.status).toBe(422);

    const acceptP2 = await issuePATCH(new Request(`http://localhost/api/activities/${created.organizerToken}/reviews/${p2.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ status: "accepted_risk", note: "现场由主持人灵活调整" }),
    }), { params: Promise.resolve({ organizerToken: created.organizerToken, issueId: p2.id }) });
    expect(acceptP2.status).toBe(200);

    const remainingP2 = review.issues.find((issue: { severity: string; id: string }) => issue.severity === "P2" && issue.id !== p2.id);
    await issuePATCH(new Request(`http://localhost/api/activities/${created.organizerToken}/reviews/${remainingP2.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ status: "resolved", note: "已优化执行顺序" }),
    }), { params: Promise.resolve({ organizerToken: created.organizerToken, issueId: remainingP2.id }) });

    const readiness = await reviewsGET(new Request(`http://localhost/api/activities/${created.organizerToken}/reviews`), context(created.organizerToken));
    expect((await readiness.json()).readiness.canFinalize).toBe(true);
  });

  it("修改当前方案会使旧评审失效并要求重新评审", async () => {
    const created = await createSelectedActivity();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(openAiResponse(JSON.stringify(validReviewPayload()))));
    const generated = await reviewsPOST(new Request(`http://localhost/api/activities/${created.organizerToken}/reviews`, { method: "POST" }), context(created.organizerToken));
    const { review } = await generated.json();
    const version = await planVersionPOST(new Request(`http://localhost/api/activities/${created.organizerToken}/plan-version`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind: "高参与版" }),
    }), context(created.organizerToken));
    const edited = await planVersionPUT(new Request(`http://localhost/api/activities/${created.organizerToken}/plan-version`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...(await version.json()).current.plan, name: "修订后的方案" }),
    }), context(created.organizerToken));
    expect(edited.status).toBe(200);

    const current = await reviewsGET(new Request(`http://localhost/api/activities/${created.organizerToken}/reviews`), context(created.organizerToken));
    const body = await current.json();
    expect(body.review).toBeNull();
    expect(body.latestReview.id).toBe(review.id);
    expect(body.latestReview.valid).toBe(false);
    expect(body.readiness.canFinalize).toBe(false);
  });

  it("红队评审响应超过 60 秒但低于 120 秒时仍能成功", async () => {
    const created = await createSelectedActivity();
    vi.useFakeTimers();
    vi.spyOn(AbortSignal, "timeout").mockImplementation((delay) => {
      const controller = new AbortController();
      setTimeout(() => controller.abort(new DOMException("The operation was aborted due to timeout", "TimeoutError")), delay);
      return controller.signal;
    });
    const fetchMock = vi.fn((_url: string | URL | Request, init?: RequestInit) => new Promise<Response>((resolve, reject) => {
      const timer = setTimeout(() => resolve(openAiResponse(JSON.stringify(validReviewPayload()), "slow-review-request")), 65_000);
      init?.signal?.addEventListener("abort", () => {
        clearTimeout(timer);
        reject(init.signal?.reason);
      }, { once: true });
    }));
    vi.stubGlobal("fetch", fetchMock);

    const pendingResponse = reviewsPOST(new Request(`http://localhost/api/activities/${created.organizerToken}/reviews`, {
      method: "POST",
    }), context(created.organizerToken));
    await vi.advanceTimersByTimeAsync(125_000);
    const response = await pendingResponse;
    expect(response.status, JSON.stringify(await response.clone().json())).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect((await response.json()).review.issues).toHaveLength(4);
  });

  it("红队评审关闭思考模式以避免长响应被中断", async () => {
    const created = await createSelectedActivity();
    const fetchMock = vi.fn().mockResolvedValue(openAiResponse(JSON.stringify(validReviewPayload())));
    vi.stubGlobal("fetch", fetchMock);

    const response = await reviewsPOST(new Request(`http://localhost/api/activities/${created.organizerToken}/reviews`, {
      method: "POST",
    }), context(created.organizerToken));

    expect(response.status).toBe(200);
    const requestBody = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    expect(requestBody.thinking).toEqual({ type: "disabled" });
    expect(requestBody.response_format).toEqual({ type: "json_object" });
  });

  it("红队依据禁止字段名并改为自然语言", async () => {
    const created = await createSelectedActivity();
    const payload = validReviewPayload();
    payload.issues[0].rationale = "`plan.prepHours` 为 3.5，与 3 名组织者、3 天准备期组合，任务卡需要在活动前一天完成。";
    payload.issues[1].rationale = "`plan.needsVerification` 列明桌椅、通道和零食三项外部事实尚未核实。";
    const fetchMock = vi.fn().mockResolvedValue(openAiResponse(JSON.stringify(payload)));
    vi.stubGlobal("fetch", fetchMock);

    const response = await reviewsPOST(new Request(`http://localhost/api/activities/${created.organizerToken}/reviews`, {
      method: "POST",
    }), context(created.organizerToken));

    expect(response.status).toBe(200);
    const { review } = await response.json();
    expect(review.issues[0].rationale).toContain("准备时间 3.5 小时");
    expect(review.issues[1].rationale).toContain("待核实事项");
    expect(review.issues.map((issue: { rationale: string }) => issue.rationale).join("\n")).not.toMatch(/prepHours|needsVerification|plan\.|`/);
    const requestBody = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    expect(requestBody.messages[1].content).toContain("禁止出现 JSON 字段名、变量名或参数名");
  });

  it("历史评审依据中的字段名在读取时也会转换为自然语言", async () => {
    const created = await createSelectedActivity();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(openAiResponse(JSON.stringify(validReviewPayload()))));
    const generated = await reviewsPOST(new Request(`http://localhost/api/activities/${created.organizerToken}/reviews`, {
      method: "POST",
    }), context(created.organizerToken));
    const { review } = await generated.json();
    getDb().prepare("UPDATE review_issues SET rationale = ? WHERE id = ?").run("prepHours 3.5，需要提前完成准备。", review.issues[0].id);

    const response = await reviewsGET(new Request(`http://localhost/api/activities/${created.organizerToken}/reviews`), context(created.organizerToken));
    const body = await response.json();
    expect(body.review.issues[0].rationale).toBe("准备时间 3.5 小时，需要提前完成准备。");
  });

  it("AI 输出非法时重试一次并保留失败记录", async () => {
    const created = await createSelectedActivity();
    const fetchMock = vi.fn().mockResolvedValue(openAiResponse("not-json"));
    vi.stubGlobal("fetch", fetchMock);

    const response = await reviewsPOST(new Request(`http://localhost/api/activities/${created.organizerToken}/reviews`, {
      method: "POST",
    }), context(created.organizerToken));
    expect(response.status).toBe(502);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const record = getDb().prepare("SELECT status FROM ai_generations WHERE activity_id = ? AND kind = 'red_team'").get(created.activity.id) as { status: string };
    expect(record.status).toBe("failed");
  });
});
