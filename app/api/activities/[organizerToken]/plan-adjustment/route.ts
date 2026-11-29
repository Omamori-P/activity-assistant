import { z } from "zod";
import { DeepSeekPlanAdjustmentAiClient } from "@/server/ai";
import { requireOrganizerActivity } from "@/server/activities";
import { handleRouteError, json, readJson } from "@/server/http";
import {
  confirmPlanAdjustment,
  discardPlanAdjustment,
  generatePlanAdjustment,
  getAdjustmentState,
} from "@/server/plan-adjustments";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ organizerToken: string }> };

export async function GET(_request: Request, { params }: Context) {
  try {
    const activity = requireOrganizerActivity((await params).organizerToken);
    return json(getAdjustmentState(activity));
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function POST(_request: Request, { params }: Context) {
  try {
    const activity = requireOrganizerActivity((await params).organizerToken);
    const adjustment = await generatePlanAdjustment(activity, new DeepSeekPlanAdjustmentAiClient());
    return json({ adjustment, suggestion: adjustment.suggestion });
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function PUT(request: Request, { params }: Context) {
  try {
    const activity = requireOrganizerActivity((await params).organizerToken);
    return json({ current: confirmPlanAdjustment(activity, await readJson(request)) });
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function DELETE(request: Request, { params }: Context) {
  try {
    const activity = requireOrganizerActivity((await params).organizerToken);
    const body = z.object({ adjustmentId: z.string().trim().min(1) }).parse(await readJson(request));
    return json({ suggestion: discardPlanAdjustment(activity, body.adjustmentId) });
  } catch (error) {
    return handleRouteError(error);
  }
}
