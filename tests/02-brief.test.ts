import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { closeDb, getDb } from "@/server/db";
import { validBrief } from "./fixtures";

const testDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "activity-assistant-02-"));
process.env.DATABASE_PATH = path.join(testDirectory, "test.db");

let POST: typeof import("../app/api/activities/route").POST;
let GET: typeof import("../app/api/activities/[organizerToken]/route").GET;
let PATCH: typeof import("../app/api/activities/[organizerToken]/brief/route").PATCH;

beforeAll(async () => {
  ({ POST } = await import("../app/api/activities/route"));
  ({ GET } = await import("../app/api/activities/[organizerToken]/route"));
  ({ PATCH } = await import("../app/api/activities/[organizerToken]/brief/route"));
});

beforeEach(() => {
  getDb().exec("DELETE FROM preference_responses; DELETE FROM ai_generations; DELETE FROM plans; DELETE FROM brief_versions; DELETE FROM activities;");
});

afterAll(() => {
  closeDb();
  fs.rmSync(testDirectory, { recursive: true, force: true });
});

function context(token: string) {
  return { params: Promise.resolve({ organizerToken: token }) };
}

describe("工单 02：创建活动与活动简报", () => {
  it("填写九项必填字段后创建活动并生成双令牌", async () => {
    const response = await POST(new Request("http://localhost/api/activities", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(validBrief()),
    }));

    expect(response.status).toBe(201);
    const body = await response.json();
    expect(body.activity.status).toBe("draft");
    expect(body.activity.brief.participantCount).toBe(30);
    expect(body.organizerToken).toBeTruthy();
    expect(body.participantToken).toBeTruthy();
    expect(body.organizerToken).not.toBe(body.participantToken);
  });

  it("缺少预算时返回校验错误", async () => {
    const { budget: _budget, ...brief } = validBrief();
    const response = await POST(new Request("http://localhost/api/activities", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(brief),
    }));

    expect(response.status).toBe(422);
    const body = await response.json();
    expect(body.error).toBe("输入校验失败");
  });

  it("参与人数低于 20 时拒绝创建", async () => {
    const response = await POST(new Request("http://localhost/api/activities", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(validBrief({ participantCount: 19 })),
    }));

    expect(response.status).toBe(422);
  });

  it("组织者令牌可读取活动，参与者令牌不能读取组织者视图", async () => {
    const created = await POST(new Request("http://localhost/api/activities", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(validBrief()),
    }));
    const body = await created.json();

    const organizerResponse = await GET(new Request(`http://localhost/api/activities/${body.organizerToken}`), context(body.organizerToken));
    expect(organizerResponse.status).toBe(200);
    expect((await organizerResponse.json()).activity.brief.name).toBe("30 人班级破冰");

    const participantResponse = await GET(new Request(`http://localhost/api/activities/${body.participantToken}`), context(body.participantToken));
    expect(participantResponse.status).toBe(404);
  });

  it("修改简报生成新版本并保留旧版本", async () => {
    const created = await POST(new Request("http://localhost/api/activities", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(validBrief()),
    }));
    const body = await created.json();

    const response = await PATCH(new Request(`http://localhost/api/activities/${body.organizerToken}/brief`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(validBrief({ name: "30 人班级破冰 · 修订", budget: 320 })),
    }), context(body.organizerToken));

    expect(response.status).toBe(200);
    const updated = await response.json();
    expect(updated.activity.currentBriefVersion).toBe(2);
    expect(updated.activity.brief.budget).toBe(320);
    const versions = getDb().prepare("SELECT COUNT(*) AS count FROM brief_versions WHERE activity_id = ?").get(body.activity.id) as { count: number };
    expect(versions.count).toBe(2);
  });
});
