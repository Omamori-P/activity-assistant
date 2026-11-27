import { createActivity } from "@/server/activities";
import { handleRouteError, json, readJson } from "@/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const activity = createActivity(await readJson(request));
    return json({
      activity,
      organizerToken: activity.organizerToken,
      participantToken: activity.participantToken,
    }, 201);
  } catch (error) {
    return handleRouteError(error);
  }
}
