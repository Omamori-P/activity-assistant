import { timingSafeEqual } from "node:crypto";
import { getDeletionHistory, purgeExpiredActivities } from "@/server/retention";
import { handleRouteError, HttpError, json } from "@/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function requireMaintenanceToken(request: Request): void {
  const expected = process.env.RETENTION_ADMIN_TOKEN;
  if (!expected) throw new HttpError("尚未配置 RETENTION_ADMIN_TOKEN", 503);
  const authorization = request.headers.get("authorization") ?? "";
  const provided = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
  const expectedBytes = Buffer.from(expected);
  const providedBytes = Buffer.from(provided);
  if (expectedBytes.length !== providedBytes.length || !timingSafeEqual(expectedBytes, providedBytes)) {
    throw new HttpError("维护令牌无效", 401);
  }
}

export async function POST(request: Request) {
  try {
    requireMaintenanceToken(request);
    const events = purgeExpiredActivities();
    const history = new URL(request.url).searchParams.get("history") === "1" ? getDeletionHistory() : undefined;
    console.info(`活动保留清理完成：删除 ${events.length} 个到期活动`);
    return json({ deletedCount: events.length, events, ...(history ? { history } : {}) });
  } catch (error) {
    return handleRouteError(error);
  }
}
