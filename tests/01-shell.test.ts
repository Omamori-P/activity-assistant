import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { closeDb } from "@/server/db";

const testDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "activity-assistant-01-"));
process.env.DATABASE_PATH = path.join(testDirectory, "test.db");

let GET: typeof import("../app/api/health/route").GET;

beforeAll(async () => {
  ({ GET } = await import("../app/api/health/route"));
});

afterAll(() => {
  closeDb();
  fs.rmSync(testDirectory, { recursive: true, force: true });
});

describe("工单 01：运行骨架", () => {
  it("健康检查返回应用与数据库状态", async () => {
    const response = await GET();
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ status: "ok", database: "ok" });
  });

  it("健康检查可重复调用", async () => {
    const first = await GET();
    const second = await GET();
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
  });
});
