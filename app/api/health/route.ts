import { getDb } from "@/server/db";
import { json } from "@/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  getDb().prepare("SELECT 1 AS ok").get();
  return json({ status: "ok", database: "ok" });
}
