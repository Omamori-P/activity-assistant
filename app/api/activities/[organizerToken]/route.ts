import { requireOrganizerActivity } from "@/server/activities";
import { handleRouteError, json } from "@/server/http";
import { deleteActivityData } from "@/server/retention";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ organizerToken: string }> },
) {
  try {
    const { organizerToken } = await params;
    const activity = requireOrganizerActivity(organizerToken);
    return json({ activity });
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ organizerToken: string }> },
) {
  try {
    const { organizerToken } = await params;
    const activity = requireOrganizerActivity(organizerToken);
    const deletion = deleteActivityData(activity.id, "organizer");
    console.info(`活动删除完成：删除 ${deletion.counts.activities} 个活动及其关联数据`);
    return json({ deletion });
  } catch (error) {
    return handleRouteError(error);
  }
}
