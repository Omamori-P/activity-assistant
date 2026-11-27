import { requireOrganizerActivity } from "@/server/activities";
import { finalizeActivity, getFinalPackState } from "@/server/final-pack";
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
    return json(getFinalPackState(activity));
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ organizerToken: string }> },
) {
  try {
    const { organizerToken } = await params;
    const activity = requireOrganizerActivity(organizerToken);
    const result = finalizeActivity(activity);
    return json(result, result.created ? 201 : 200);
  } catch (error) {
    return handleRouteError(error);
  }
}
