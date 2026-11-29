import { requireOrganizerActivity } from "@/server/activities";
import { coordinatePlan } from "@/server/coordination";
import { handleRouteError, json, readJson } from "@/server/http";
import {
  getCurrentPlanVersion,
  getPlanVersionHistory,
  savePlanVersion,
  selectPlanVersion,
} from "@/server/plan-versions";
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
    const current = getCurrentPlanVersion(activity);
    return json({
      current,
      history: getPlanVersionHistory(activity),
      coordination: current ? coordinatePlan(current.plan, getPreferenceSummary(activity.id), current.hardConflictLinks) : null,
      preferenceSnapshot: current?.preferenceSnapshot ?? null,
      provenance: current?.provenance ?? [],
    });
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
    const activity = requireOrganizerActivity(organizerToken);
    const current = selectPlanVersion(activity, await readJson(request));
    return json({ current, history: getPlanVersionHistory(activity) });
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ organizerToken: string }> },
) {
  try {
    const { organizerToken } = await params;
    const activity = requireOrganizerActivity(organizerToken);
    const current = savePlanVersion(activity, await readJson(request));
    return json({ current, history: getPlanVersionHistory(activity) });
  } catch (error) {
    return handleRouteError(error);
  }
}
