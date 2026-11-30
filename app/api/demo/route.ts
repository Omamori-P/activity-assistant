import { ensureDemoActivity } from "@/server/demo";
import { handleRouteError, json } from "@/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(_request: Request) {
  try {
    const { activity } = await ensureDemoActivity();
    return json({
      activity,
      organizerToken: activity.organizerToken,
      participantToken: activity.participantToken,
      synthetic: true,
    }, 201);
  } catch (error) {
    return handleRouteError(error);
  }
}
