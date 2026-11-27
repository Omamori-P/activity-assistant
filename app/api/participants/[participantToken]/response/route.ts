import { handleRouteError, HttpError, json, readJson } from "@/server/http";
import { submitPreference } from "@/server/preferences";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ participantToken: string }> },
) {
  try {
    const { participantToken } = await params;
    const browserId = request.headers.get("x-browser-id");
    if (!browserId || browserId.length < 8 || browserId.length > 100) {
      throw new HttpError("缺少有效的浏览器标识", 400);
    }
    return json(await Promise.resolve(submitPreference(participantToken, browserId, await readJson(request))));
  } catch (error) {
    return handleRouteError(error);
  }
}
