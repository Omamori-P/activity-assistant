import { NextResponse } from "next/server";
import { requireOrganizerActivity } from "@/server/activities";
import { getCurrentFinalPack, renderFinalPackMarkdown } from "@/server/final-pack";
import { handleRouteError, HttpError } from "@/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ organizerToken: string }> },
) {
  try {
    const { organizerToken } = await params;
    const activity = requireOrganizerActivity(organizerToken);
    const pack = getCurrentFinalPack(activity);
    if (!pack) throw new HttpError("请先定稿并生成执行包", 409);
    const format = new URL(request.url).searchParams.get("format") ?? "json";
    const filename = `activity-execution-pack-r${pack.revision}`;
    if (format === "json") {
      return new NextResponse(JSON.stringify(pack, null, 2), {
        headers: {
          "content-type": "application/json; charset=utf-8",
          "content-disposition": `attachment; filename="${filename}.json"`,
        },
      });
    }
    if (format === "markdown") {
      return new NextResponse(renderFinalPackMarkdown(pack), {
        headers: {
          "content-type": "text/markdown; charset=utf-8",
          "content-disposition": `attachment; filename="${filename}.md"`,
        },
      });
    }
    throw new HttpError("导出格式仅支持 json 或 markdown", 422);
  } catch (error) {
    return handleRouteError(error);
  }
}
