import { handleRouteError, HttpError, json } from "@/server/http";
import { getPreferenceResponse, participantFormOptions } from "@/server/preferences";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ participantToken: string }> },
) {
  try {
    const { participantToken } = await params;
    const browserId = request.headers.get("x-browser-id");
    if (!browserId || browserId.length < 8 || browserId.length > 100) {
      throw new HttpError("缺少有效的浏览器标识", 400);
    }
    const { getActivityByParticipantToken } = await import("@/server/activities");
    const activity = getActivityByParticipantToken(participantToken);
    if (!activity) throw new HttpError("参与者链接无效", 404);
    return json({ ...participantFormOptions(activity), response: getPreferenceResponse(participantToken, browserId) });
  } catch (error) {
    return handleRouteError(error);
  }
}
