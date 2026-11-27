import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { closeDb, getDb } from "@/server/db";
import { openAiResponse, validPlansPayload } from "./ai-fixtures";
import { validBrief } from "./fixtures";

const testDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "activity-assistant-09-"));
process.env.DATABASE_PATH = path.join(testDirectory, "test.db");
process.env.DEEPSEEK_API_KEY = "test-key";
process.env.RETENTION_ADMIN_TOKEN = "test-retention-token";

let createActivityPOST: typeof import("../app/api/activities/route").POST;
let activityGET: typeof import("../app/api/activities/[organizerToken]/route").GET;
let activityDELETE: typeof import("../app/api/activities/[organizerToken]/route").DELETE;
let plansPOST: typeof import("../app/api/activities/[organizerToken]/plans/route").POST;
let preferencesPOST: typeof import("../app/api/activities/[organizerToken]/preferences/route").POST;
let participantGET: typeof import("../app/api/participants/[participantToken]/route").GET;
let finalPackExportGET: typeof import("../app/api/activities/[organizerToken]/final-pack/export/route").GET;
let retentionPOST: typeof import("../app/api/maintenance/retention/route").POST;

beforeAll(async () => {
  ({ POST: createActivityPOST } = await import("../app/api/activities/route"));
  ({ GET: activityGET, DELETE: activityDELETE } = await import("../app/api/activities/[organizerToken]/route"));
  ({ POST: plansPOST } = await import("../app/api/activities/[organizerToken]/plans/route"));
  ({ POST: preferencesPOST } = await import("../app/api/activities/[organizerToken]/preferences/route"));
  ({ GET: participantGET } = await import("../app/api/participants/[participantToken]/route"));
  ({ GET: finalPackExportGET } = await import("../app/api/activities/[organizerToken]/final-pack/export/route"));
  ({ POST: retentionPOST } = await import("../app/api/maintenance/retention/route"));
});

beforeEach(() => {
  getDb().exec("DELETE FROM deletion_events; DELETE FROM final_packs; DELETE FROM review_issues; DELETE FROM red_team_reviews; DELETE FROM plan_versions; DELETE FROM preference_responses; DELETE FROM ai_generations; DELETE FROM plans; DELETE FROM brief_versions; DELETE FROM activities;");
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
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

function retentionRequest(path = "", token = process.env.RETENTION_ADMIN_TOKEN) {
  return new Request(`http://localhost/api/maintenance/retention${path}`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}` },
  });
}

async function createActivity(dateTime = validBrief().dateTime) {
  const response = await createActivityPOST(new Request("http://localhost/api/activities", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(validBrief({ dateTime })),
  }));
  expect(response.status, await response.clone().text()).toBe(201);
  return (await response.json()).activity;
}

describe("工单 09：数据删除与保留策略", () => {
  it("维护清理接口拒绝未授权调用", async () => {
    const unauthorized = await retentionPOST(retentionRequest("", ""));
    expect(unauthorized.status).toBe(401);
    const wrongToken = await retentionPOST(retentionRequest("", "wrong-token"));
    expect(wrongToken.status).toBe(401);
    vi.stubEnv("RETENTION_ADMIN_TOKEN", "");
    const unconfigured = await retentionPOST(retentionRequest());
    expect(unconfigured.status).toBe(503);
  });

  it("组织者立即删除后级联清理并使参与者与导出链接失效", async () => {
    const activity = await createActivity();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(openAiResponse(JSON.stringify(validPlansPayload(activity.brief)))));
    await plansPOST(new Request(`http://localhost/api/activities/${activity.organizerToken}/plans`, { method: "POST" }), organizerContext(activity.organizerToken));
    await preferencesPOST(new Request(`http://localhost/api/activities/${activity.organizerToken}/preferences`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ open: true }),
    }), organizerContext(activity.organizerToken));

    const deleted = await activityDELETE(new Request(`http://localhost/api/activities/${activity.organizerToken}`, { method: "DELETE" }), organizerContext(activity.organizerToken));
    expect(deleted.status).toBe(200);
    const body = await deleted.json();
    expect(body.deletion).toEqual(expect.objectContaining({
      trigger: "organizer",
      activityId: activity.id,
      counts: expect.objectContaining({ activities: 1, briefVersions: 1, plans: 3, preferences: 0, aiGenerations: 1 }),
    }));
    expect(JSON.stringify(body)).not.toContain(activity.organizerToken);
    expect(JSON.stringify(body)).not.toContain(activity.participantToken);

    const organizer = await activityGET(new Request(`http://localhost/api/activities/${activity.organizerToken}`), organizerContext(activity.organizerToken));
    const participant = await participantGET(new Request(`http://localhost/api/participants/${activity.participantToken}`, { headers: { "x-browser-id": "browser-after-delete" } }), participantContext(activity.participantToken));
    const exported = await finalPackExportGET(new Request(`http://localhost/api/activities/${activity.organizerToken}/final-pack/export?format=json`), organizerContext(activity.organizerToken));
    expect([organizer.status, participant.status, exported.status]).toEqual([404, 404, 404]);

    const repeated = await activityDELETE(new Request(`http://localhost/api/activities/${activity.organizerToken}`, { method: "DELETE" }), organizerContext(activity.organizerToken));
    expect(repeated.status).toBe(404);
  });

  it("只删除活动日期已过 30 天的数据，清理可重复执行且保留脱敏审计", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-28T00:00:00.000Z"));
    const expired = await createActivity("2026-10-29T00:00");
    const retained = await createActivity("2026-10-29T00:01");

    const first = await retentionPOST(retentionRequest());
    expect(first.status).toBe(200);
    const firstBody = await first.json();
    expect(firstBody.deletedCount).toBe(1);
    expect(firstBody.events).toEqual([
      expect.objectContaining({ trigger: "retention", activityId: expired.id, counts: expect.objectContaining({ activities: 1 }) }),
    ]);
    expect(JSON.stringify(firstBody)).not.toContain(expired.organizerToken);
    expect(JSON.stringify(firstBody)).not.toContain(expired.participantToken);

    const second = await retentionPOST(retentionRequest());
    expect(await second.json()).toEqual({ deletedCount: 0, events: [] });
    expect((await activityGET(new Request(`http://localhost/api/activities/${expired.organizerToken}`), organizerContext(expired.organizerToken))).status).toBe(404);
    expect((await activityGET(new Request(`http://localhost/api/activities/${retained.organizerToken}`), organizerContext(retained.organizerToken))).status).toBe(200);

    const audit = await retentionPOST(retentionRequest("?history=1"));
    expect((await audit.json()).history).toEqual([
      expect.objectContaining({ id: firstBody.events[0].id, trigger: "retention", activityId: expired.id }),
    ]);
  });
});
