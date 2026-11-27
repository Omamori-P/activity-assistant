import { requireOrganizerActivity } from "@/server/activities";
import { handleRouteError, json, readJson } from "@/server/http";
import { getReviewReadiness, updateReviewIssue } from "@/server/reviews";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ organizerToken: string; issueId: string }> },
) {
  try {
    const { organizerToken, issueId } = await params;
    const activity = requireOrganizerActivity(organizerToken);
    const review = updateReviewIssue(activity, issueId, await readJson(request));
    return json({ review, readiness: getReviewReadiness(activity) });
  } catch (error) {
    return handleRouteError(error);
  }
}
