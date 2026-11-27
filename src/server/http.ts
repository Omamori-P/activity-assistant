import { NextResponse } from "next/server";
import { ZodError } from "zod";

export class HttpError extends Error {
  constructor(message: string, public readonly status = 400) {
    super(message);
    this.name = "HttpError";
  }
}

export function json(data: unknown, status = 200): NextResponse {
  return NextResponse.json(data, { status });
}

export function errorJson(message: string, status = 400, details?: unknown): NextResponse {
  return NextResponse.json({ error: message, details }, { status });
}

export function handleRouteError(error: unknown): NextResponse {
  if (error instanceof ZodError) {
    return errorJson("输入校验失败", 422, error.flatten());
  }
  if (error instanceof HttpError) {
    return errorJson(error.message, error.status);
  }
  if (error instanceof Error) {
    return errorJson(error.message, 500);
  }
  return errorJson("服务器内部错误", 500);
}

export async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    throw new HttpError("请求体必须是合法 JSON", 400);
  }
}
