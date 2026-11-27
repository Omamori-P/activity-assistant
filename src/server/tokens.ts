import { createHash, randomBytes } from "node:crypto";

export function generateToken(): string {
  return randomBytes(24).toString("base64url");
}

export function hashBrowserId(browserId: string): string {
  return createHash("sha256").update(browserId).digest("hex");
}
