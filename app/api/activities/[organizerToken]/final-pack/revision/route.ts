import { requireOrganizerActivity } from "@/server/activities";
import { createFinalPackRevision, getFinalPackState } from "@/server/final-pack";
import { handleRouteError, json } from "@/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ organizerToken: string }> },
) {
  try {
    const { organizerToken } = await params;
    const activity = requireOrganizerActivity(organizerToken);
    const result = createFinalPackRevision(activity);
    return json({ ...result, state: getFinalPackState(result.activity) }, 201);
  } catch (error) {
    return handleRouteError(error);
  }
}
