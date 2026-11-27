import { requireOrganizerActivity } from "@/server/activities";
import { handleRouteError, json } from "@/server/http";
import { calculateOpportunityCost } from "@/server/opportunity-cost";
import { getLatestPlans } from "@/server/plans";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ organizerToken: string }> },
) {
  try {
    const { organizerToken } = await params;
    const activity = requireOrganizerActivity(organizerToken);
    const plans = getLatestPlans(activity.id, activity.currentBriefVersion);
    return json({ opportunityCost: calculateOpportunityCost(plans) });
  } catch (error) {
    return handleRouteError(error);
  }
}
