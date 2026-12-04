import type { NextRequest } from "next/server";

import { type AppId, cookieNames } from "./config";

export const CSRF_HEADER = "x-csrf-token";

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Double-submit token + same-origin check for every state-changing BFF request. */
export function csrfOk(request: NextRequest, app: AppId): boolean {
  if (request.method === "GET" || request.method === "HEAD") return true;
  const cookie = request.cookies.get(cookieNames(app).csrf)?.value ?? "";
  const header = request.headers.get(CSRF_HEADER) ?? "";
  if (cookie.length < 16 || !constantTimeEqual(cookie, header)) return false;
  const origin = request.headers.get("origin");
  if (origin) {
    const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
    try {
      if (new URL(origin).host !== host) return false;
    } catch {
      return false;
    }
  }
  return true;
}
