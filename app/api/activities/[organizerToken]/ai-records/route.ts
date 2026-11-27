import { requireOrganizerActivity } from "@/server/activities";
import { getDb } from "@/server/db";
import { handleRouteError, json } from "@/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ organizerToken: string }> },
) {
  try {
    const { organizerToken } = await params;
    const activity = requireOrganizerActivity(organizerToken);
    const rows = getDb().prepare(
      `SELECT id, brief_version, plan_version_id, kind, prompt, raw_response,
              schema_valid, business_valid, duration_ms, status, error, request_id, created_at
       FROM ai_generations WHERE activity_id = ? ORDER BY created_at`,
    ).all(activity.id) as Array<{
      id: string;
      brief_version: number;
      plan_version_id: string | null;
      kind: string;
      prompt: string;
      raw_response: string | null;
      schema_valid: number;
      business_valid: number;
      duration_ms: number;
      status: string;
      error: string | null;
      request_id: string | null;
      created_at: string;
    }>;
    return json({
      records: rows.map((row) => ({
        id: row.id,
        briefVersion: row.brief_version,
        planVersionId: row.plan_version_id,
        kind: row.kind,
        prompt: row.prompt,
        rawResponse: row.raw_response,
        schemaValid: row.schema_valid === 1,
        businessValid: row.business_valid === 1,
        durationMs: row.duration_ms,
        status: row.status,
        error: row.error,
        requestId: row.request_id,
        createdAt: row.created_at,
      })),
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
