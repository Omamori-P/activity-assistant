import { updateBrief } from "@/server/activities";
import { handleRouteError, json, readJson } from "@/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ organizerToken: string }> },
) {
  try {
    const { organizerToken } = await params;
    const activity = updateBrief(organizerToken, await readJson(request));
    return json({ activity });
  } catch (error) {
    return handleRouteError(error);
  }
}
