import { DeepSeekRedTeamAiClient } from "@/server/ai";
import { requireOrganizerActivity } from "@/server/activities";
import { handleRouteError, json } from "@/server/http";
import {
  generateReviewForActivity,
  getCurrentReview,
  getLatestReview,
  getReviewReadiness,
} from "@/server/reviews";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ organizerToken: string }> },
) {
  try {
    const { organizerToken } = await params;
    const activity = requireOrganizerActivity(organizerToken);
    return json({
      review: getCurrentReview(activity),
      latestReview: getLatestReview(activity),
      readiness: getReviewReadiness(activity),
    });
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
    const review = await generateReviewForActivity(activity, new DeepSeekRedTeamAiClient());
    return json({ review, readiness: getReviewReadiness(activity) });
  } catch (error) {
    return handleRouteError(error);
  }
}
