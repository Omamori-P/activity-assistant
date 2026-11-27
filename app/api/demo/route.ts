import { ensureDemoActivity } from "@/server/demo";
import { handleRouteError, json } from "@/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const reset = new URL(request.url).searchParams.get("reset") === "1";
    const { activity, created } = await ensureDemoActivity(reset);
    return json({
      activity,
      organizerToken: activity.organizerToken,
      participantToken: activity.participantToken,
      synthetic: true,
    }, created ? 201 : 200);
  } catch (error) {
    return handleRouteError(error);
  }
}
