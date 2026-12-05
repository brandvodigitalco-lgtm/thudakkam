/** Server-to-backend calls and auth cookie handling for route handlers and middleware. */
import type { NextRequest, NextResponse } from "next/server";

import type { Envelope } from "../lib/types";
import { type AppId, backendUrl, cookieNames, isProduction } from "./config";

export interface Tokens {
  access: string;
  refresh: string;
  access_expires_in: number;
  session_id: string;
}

export interface BackendResult<T = unknown> {
  status: number;
  body: Envelope<T>;
}

const SAFE_PATH = /^[a-z0-9\-_/]+\/$/i;

export interface BackendCall {
  method?: string;
  body?: unknown;
  access?: string;
  request?: NextRequest;
  query?: URLSearchParams;
}

function forwardedHeaders(request?: NextRequest): Record<string, string> {
  if (!request) return {};
  const headers: Record<string, string> = {};
  const language = request.headers.get("accept-language");
  if (language) headers["Accept-Language"] = language;
  const agent = request.headers.get("user-agent");
  if (agent) headers["User-Agent"] = agent.slice(0, 300);
  // The backend trusts X-Forwarded-For only for its configured NUM_PROXIES hops.
  const chain = request.headers.get("x-forwarded-for");
  const realIp = request.headers.get("x-real-ip");
  if (chain) headers["X-Forwarded-For"] = chain;
  else if (realIp) headers["X-Forwarded-For"] = realIp;
  const requestId = request.headers.get("x-request-id");
  if (requestId) headers["X-Request-ID"] = requestId.slice(0, 64);
  // Lets the backend recognise a retried checkout or refund instead of creating a second one.
  const idempotencyKey = request.headers.get("idempotency-key");
  if (idempotencyKey && /^[A-Za-z0-9-]{1,64}$/.test(idempotencyKey)) headers["Idempotency-Key"] = idempotencyKey;
  return headers;
}

/** Call /api/v1/<path>. `path` must be relative, e.g. "auth/me/". */
export async function backend<T = unknown>(path: string, call: BackendCall = {}): Promise<BackendResult<T>> {
  if (!SAFE_PATH.test(path) || path.includes("..") || path.startsWith("/")) {
    return errorResult(400, "invalid_path", "Invalid path");
  }
  const headers: Record<string, string> = { Accept: "application/json", ...forwardedHeaders(call.request) };
  if (call.body !== undefined) headers["Content-Type"] = "application/json";
  if (call.access) headers.Authorization = `Bearer ${call.access}`;
  let response: Response;
  try {
    const query = call.query && [...call.query.keys()].length ? `?${call.query.toString()}` : "";
    response = await fetch(`${backendUrl()}/api/v1/${path}${query}`, {
      method: call.method ?? "GET",
      headers,
      body: call.body === undefined ? undefined : JSON.stringify(call.body),
      cache: "no-store",
      redirect: "manual",
    });
  } catch {
    return errorResult(503, "backend_unavailable", "The service is temporarily unavailable.");
  }
  if (response.status === 204) return { status: 204, body: { success: true, message: "", data: null as T } };
  try {
    return { status: response.status, body: (await response.json()) as Envelope<T> };
  } catch {
    return errorResult(502, "bad_gateway", "Unexpected response from the service.");
  }
}

/** Whole multipart request cap at the BFF. Identity verification sends a front and a back image
 *  (each limited to `verification.max_document_mb` by the backend), so the cap allows two. */
export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;

/** Raw pass-through for photo uploads (multipart) and photo downloads (binary). The path must
 *  already be allow-listed by the caller; the access token is attached server-side. */
export async function backendRaw(
  path: string,
  call: { method: string; access?: string; request?: NextRequest; body?: ArrayBuffer; contentType?: string; query?: URLSearchParams },
): Promise<Response> {
  if (!SAFE_PATH.test(path) || path.includes("..") || path.startsWith("/")) {
    return new Response(null, { status: 400 });
  }
  const headers: Record<string, string> = { ...forwardedHeaders(call.request) };
  if (call.contentType) headers["Content-Type"] = call.contentType;
  if (call.access) headers.Authorization = `Bearer ${call.access}`;
  try {
    const search = call.query && [...call.query.keys()].length ? `?${call.query.toString()}` : "";
    return await fetch(`${backendUrl()}/api/v1/${path}${search}`, {
      method: call.method,
      headers,
      body: call.body,
      cache: "no-store",
      redirect: "manual",
    });
  } catch {
    return new Response(JSON.stringify(errorResult(503, "backend_unavailable", "The service is temporarily unavailable.").body), {
      status: 503,
      headers: { "content-type": "application/json" },
    });
  }
}

export function errorResult<T>(status: number, code: string, message: string): BackendResult<T> {
  return { status, body: { success: false, message, data: null as T, error: { code, details: {} } } };
}

const REFRESH_MAX_AGE = 14 * 24 * 3600;

function baseCookie(maxAge: number, httpOnly = true) {
  return { httpOnly, secure: isProduction, sameSite: "strict" as const, path: "/", maxAge };
}

export function setAuthCookies(response: NextResponse, app: AppId, tokens: Tokens): void {
  const names = cookieNames(app);
  response.cookies.set(names.access, tokens.access, baseCookie(tokens.access_expires_in));
  response.cookies.set(names.refresh, tokens.refresh, baseCookie(REFRESH_MAX_AGE));
}

export function clearAuthCookies(response: NextResponse, app: AppId): void {
  const names = cookieNames(app);
  for (const name of [names.access, names.refresh, names.mfa, names.registration, names.login]) {
    response.cookies.set(name, "", baseCookie(0));
  }
}

export function setShortCookie(response: NextResponse, name: string, value: string, maxAge: number): void {
  response.cookies.set(name, value, baseCookie(maxAge));
}

export function setCsrfCookie(response: NextResponse, app: AppId, value: string): void {
  // Readable by the page (double-submit token); SameSite=Strict keeps it off cross-site requests.
  response.cookies.set(cookieNames(app).csrf, value, baseCookie(REFRESH_MAX_AGE, false));
}

export async function refreshTokens(refresh: string, request?: NextRequest): Promise<Tokens | null> {
  const result = await backend<{ tokens: Tokens }>("auth/refresh/", {
    method: "POST",
    body: { refresh },
    request,
  });
  return result.status === 200 && result.body.success ? result.body.data.tokens : null;
}
