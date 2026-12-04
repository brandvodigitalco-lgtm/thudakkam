/**
 * Authenticated proxy: app/api/backend/[...path]/route.ts → /api/v1/<path>/ on the backend.
 * Only allow-listed prefixes are reachable; access tokens are attached server-side and refreshed
 * once on expiry (rotating the refresh cookie).
 */
import { type NextRequest, NextResponse } from "next/server";

import { backend, clearAuthCookies, errorResult, refreshTokens, setAuthCookies } from "./backend";
import { type BffConfig, cookieNames } from "./config";
import { csrfOk } from "./csrf";

type Context = { params: Promise<{ path: string[] }> };

export function createProxyHandlers(config: BffConfig) {
  const names = cookieNames(config.app);

  async function handle(request: NextRequest, context: Context): Promise<NextResponse> {
    const reply = (status: number, code: string, message: string) => {
      const r = errorResult(status, code, message);
      return NextResponse.json(r.body, { status });
    };
    if (!csrfOk(request, config.app)) return reply(403, "csrf_failed", "Please refresh the page and try again.");

    const { path: segments } = await context.params;
    if (!segments.length || segments.some((s) => !/^[a-z0-9\-_]+$/i.test(s))) {
      return reply(404, "not_found", "Not found.");
    }
    const path = `${segments.join("/")}/`;
    if (!config.proxyAllow.some((prefix) => path.startsWith(prefix))) return reply(404, "not_found", "Not found.");

    let body: unknown = undefined;
    if (request.method !== "GET" && request.method !== "HEAD") {
      try {
        body = await request.json();
      } catch {
        body = {};
      }
    }
    const call = (access?: string) =>
      backend(path, { method: request.method, body, access, request, query: request.nextUrl.searchParams });

    let access = request.cookies.get(names.access)?.value;
    const refresh = request.cookies.get(names.refresh)?.value;
    let result = await call(access);
    let rotated = null;
    if (result.status === 401 && refresh && result.body.error?.code !== "session_revoked") {
      rotated = await refreshTokens(refresh, request);
      if (rotated) {
        access = rotated.access;
        result = await call(access);
      }
    }
    const response = NextResponse.json(result.body, { status: result.status === 204 ? 200 : result.status });
    if (rotated) setAuthCookies(response, config.app, rotated);
    else if (result.status === 401) clearAuthCookies(response, config.app);
    return response;
  }

  return { GET: handle, POST: handle, PATCH: handle, DELETE: handle };
}
