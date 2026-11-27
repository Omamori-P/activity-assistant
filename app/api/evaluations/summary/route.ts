import { summarizeEvaluation } from "@/server/evaluation";
import { handleRouteError, json, readJson } from "@/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  return json({ model: process.env.DEEPSEEK_MODEL ?? "deepseek-flash", realAi: true });
}

export async function POST(request: Request) {
  try {
    return json(summarizeEvaluation(await readJson(request)));
  } catch (error) {
    return handleRouteError(error);
  }
}
