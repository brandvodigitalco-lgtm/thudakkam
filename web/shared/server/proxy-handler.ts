/**
 * Authenticated proxy: app/api/backend/[...path]/route.ts → /api/v1/<path>/ on the backend.
 * Only allow-listed prefixes are reachable; access tokens are attached server-side and refreshed
 * once on expiry (rotating the refresh cookie).
 */
import { type NextRequest, NextResponse } from "next/server";

import { MAX_UPLOAD_BYTES, backend, backendRaw, clearAuthCookies, errorResult, refreshTokens, setAuthCookies } from "./backend";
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

    const contentType = request.headers.get("content-type") ?? "";
    const isUpload = request.method === "POST" && contentType.startsWith("multipart/form-data");
    const isBinary = request.method === "GET" && (config.binaryPaths ?? []).some((re) => re.test(path));
    if (isUpload || isBinary) {
      if (isUpload && !(config.uploadPaths ?? []).some((re) => re.test(path))) return reply(404, "not_found", "Not found.");
      return raw(request, path, isUpload, contentType);
    }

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

    if ((config.publicPaths ?? []).some((prefix) => path.startsWith(prefix))) {
      const result = await call(undefined);
      return NextResponse.json(result.body, { status: result.status === 204 ? 200 : result.status });
    }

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

  async function raw(request: NextRequest, path: string, isUpload: boolean, contentType: string): Promise<NextResponse> {
    let payload: ArrayBuffer | undefined;
    if (isUpload) {
      const declared = Number(request.headers.get("content-length") ?? "0");
      if (declared > MAX_UPLOAD_BYTES) {
        return NextResponse.json(errorResult(413, "file_too_large", "The file is too large.").body, { status: 413 });
      }
      payload = await request.arrayBuffer();
      if (payload.byteLength > MAX_UPLOAD_BYTES) {
        return NextResponse.json(errorResult(413, "file_too_large", "The file is too large.").body, { status: 413 });
      }
    }
    const call = (access?: string) =>
      backendRaw(path, {
        method: request.method,
        access,
        request,
        body: payload,
        contentType: isUpload ? contentType : undefined,
        query: isUpload ? undefined : request.nextUrl.searchParams,
      });
    let access = request.cookies.get(names.access)?.value;
    const refresh = request.cookies.get(names.refresh)?.value;
    let upstream = await call(access);
    let rotated = null;
    if (upstream.status === 401 && refresh) {
      rotated = await refreshTokens(refresh, request);
      if (rotated) {
        access = rotated.access;
        upstream = await call(access);
      }
    }
    const headers = new Headers();
    const type = upstream.headers.get("content-type");
    if (type) headers.set("content-type", type);
    const disposition = upstream.headers.get("content-disposition");
    if (disposition) headers.set("content-disposition", disposition);
    const policy = upstream.headers.get("content-security-policy");
    if (policy) headers.set("content-security-policy", policy);
    headers.set("cache-control", upstream.headers.get("cache-control") ?? "private, no-store");
    headers.set("x-content-type-options", "nosniff");
    const response = new NextResponse(upstream.body, { status: upstream.status, headers });
    if (rotated) setAuthCookies(response, config.app, rotated);
    else if (upstream.status === 401) clearAuthCookies(response, config.app);
    return response;
  }

  return { GET: handle, POST: handle, PUT: handle, PATCH: handle, DELETE: handle };
}
