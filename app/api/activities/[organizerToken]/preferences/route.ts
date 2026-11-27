import { requireOrganizerActivity, setPreferencesOpen } from "@/server/activities";
import { handleRouteError, HttpError, json, readJson } from "@/server/http";
import { getPreferenceSummary } from "@/server/preferences";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ organizerToken: string }> },
) {
  try {
    const { organizerToken } = await params;
    const activity = requireOrganizerActivity(organizerToken);
    return json({ activity, summary: getPreferenceSummary(activity.id) });
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ organizerToken: string }> },
) {
  try {
    const { organizerToken } = await params;
    const body = (await readJson(request)) as { open?: unknown };
    if (typeof body.open !== "boolean") throw new HttpError("open 必须是布尔值", 422);
    return json({ activity: setPreferencesOpen(organizerToken, body.open) });
  } catch (error) {
    return handleRouteError(error);
  }
}
