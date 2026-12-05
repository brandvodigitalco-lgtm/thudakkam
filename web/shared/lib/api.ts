"use client";

import type { Envelope, PageMeta } from "./types";

export const CSRF_HEADER = "x-csrf-token";

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code: string,
    public readonly details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = "ApiError";
  }

  /** First message for a form field, if the backend reported one. */
  field(name: string): string | undefined {
    const value = this.details[name];
    if (Array.isArray(value)) return String(value[0]);
    return undefined;
  }
}

function readCookie(name: string): string | undefined {
  if (typeof document === "undefined") return undefined;
  const match = document.cookie.split("; ").find((c) => c.startsWith(`${name}=`));
  return match ? decodeURIComponent(match.slice(name.length + 1)) : undefined;
}

export interface ApiOptions {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  locale?: string;
  signal?: AbortSignal;
  /** Sent as Idempotency-Key so a retried request is recognised by the backend. */
  idempotencyKey?: string;
}

export interface ApiResult<T> {
  data: T;
  message: string;
  meta?: PageMeta;
}

/** Call this app's BFF (same origin). Adds the CSRF token and parses the standard envelope. */
export async function api<T = unknown>(path: string, options: ApiOptions = {}): Promise<ApiResult<T>> {
  const method = options.method ?? "GET";
  const headers: Record<string, string> = { Accept: "application/json" };
  if (options.locale) headers["Accept-Language"] = options.locale;
  if (options.idempotencyKey) headers["Idempotency-Key"] = options.idempotencyKey;
  if (method !== "GET") {
    headers["Content-Type"] = "application/json";
    headers[CSRF_HEADER] = readCookie(csrfCookieName()) ?? "";
  }
  let response: Response;
  try {
    response = await fetch(path, {
      method,
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      credentials: "same-origin",
      cache: "no-store",
      signal: options.signal,
    });
  } catch {
    throw new ApiError("network", 0, "network_error");
  }
  let payload: Envelope<T> | null = null;
  try {
    payload = (await response.json()) as Envelope<T>;
  } catch {
    payload = null;
  }
  if (!response.ok || !payload || payload.success === false) {
    throw new ApiError(
      payload?.message || response.statusText || "error",
      response.status,
      payload?.error?.code ?? "server_error",
      (payload?.error?.details as Record<string, unknown>) ?? {},
    );
  }
  return { data: payload.data, message: payload.message, meta: payload.meta };
}

/** Upload a file (multipart) through the BFF; only allow-listed upload paths are accepted. */
export async function upload<T = unknown>(path: string, field: string, file: File, locale?: string): Promise<ApiResult<T>> {
  const form = new FormData();
  form.append(field, file);
  return uploadForm<T>(path, form, locale);
}

/** Send a multipart form (several files and text fields) through the BFF upload path. */
export async function uploadForm<T = unknown>(path: string, form: FormData, locale?: string): Promise<ApiResult<T>> {
  const headers: Record<string, string> = { Accept: "application/json", [CSRF_HEADER]: readCookie(csrfCookieName()) ?? "" };
  if (locale) headers["Accept-Language"] = locale;
  let response: Response;
  try {
    response = await fetch(path, { method: "POST", headers, body: form, credentials: "same-origin", cache: "no-store" });
  } catch {
    throw new ApiError("network", 0, "network_error");
  }
  let payload: Envelope<T> | null = null;
  try {
    payload = (await response.json()) as Envelope<T>;
  } catch {
    payload = null;
  }
  if (!response.ok || !payload || payload.success === false) {
    throw new ApiError(payload?.message || response.statusText || "error", response.status, payload?.error?.code ?? "server_error",
      (payload?.error?.details as Record<string, unknown>) ?? {});
  }
  return { data: payload.data, message: payload.message, meta: payload.meta };
}

/** The CSRF cookie name is published by the server in a meta tag so prefixes stay in one place. */
function csrfCookieName(): string {
  if (typeof document === "undefined") return "th-csrf";
  return document.querySelector<HTMLMetaElement>('meta[name="csrf-cookie"]')?.content ?? "th-csrf";
}
