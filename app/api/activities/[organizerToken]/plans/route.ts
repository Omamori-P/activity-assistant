import { DeepSeekPlanAiClient } from "@/server/ai";
import { requireOrganizerActivity } from "@/server/activities";
import { handleRouteError, json } from "@/server/http";
import { generatePlansForActivity, getLatestPlans } from "@/server/plans";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ organizerToken: string }> },
) {
  try {
    const { organizerToken } = await params;
    const activity = requireOrganizerActivity(organizerToken);
    return json({ plans: getLatestPlans(activity.id, activity.currentBriefVersion) });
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
    const plans = await generatePlansForActivity(activity, new DeepSeekPlanAiClient());
    return json({ plans });
  } catch (error) {
    return handleRouteError(error);
  }
}
