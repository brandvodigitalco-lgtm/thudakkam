import { config } from "../config";
import { clearTokens, readTokens, saveTokens, type Tokens } from "./tokens";

/** An error from the API's `{success, data, error}` envelope, or a network failure (status 0). */
export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message = "",
    public readonly fields: Record<string, string[]> = {},
  ) {
    super(message || code);
    this.name = "ApiError";
  }

  /** First message the API gave for a form field, if any. */
  field(name: string): string | undefined {
    return this.fields[name]?.[0];
  }
}

export interface ApiResult<T> {
  data: T;
  message: string;
  meta?: { next?: string | null; previous?: string | null; count?: number; [key: string]: unknown };
}

export interface RequestOptions {
  method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  body?: unknown;
  /** false for sign-in and registration calls, which must not carry a token. */
  auth?: boolean;
  query?: Record<string, string | number | boolean | undefined | null>;
  /** Multipart upload (photos). Sent as-is; Content-Type is set by fetch. */
  form?: FormData;
}

type Fetch = typeof fetch;

let language = "en";
let onSessionExpired: (() => void) | null = null;
let refreshing: Promise<boolean> | null = null;
let fetchImpl: Fetch = (...args) => fetch(...args);

export function setLanguage(value: string): void {
  language = value;
}

export function setSessionExpiredHandler(handler: (() => void) | null): void {
  onSessionExpired = handler;
}

/** Tests only. */
export function setFetch(impl: Fetch): void {
  fetchImpl = impl;
}

function buildUrl(path: string, query?: RequestOptions["query"]): string {
  if (path.startsWith("/") || path.includes("..")) throw new ApiError(0, "invalid_path");
  const url = new URL(path, config.apiBaseUrl);
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined && value !== null && value !== "") url.searchParams.set(key, String(value));
  }
  return url.toString();
}

async function parse<T>(response: Response): Promise<ApiResult<T>> {
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  if (!body || typeof body !== "object") {
    throw new ApiError(response.status, response.status >= 500 ? "server_error" : "unknown");
  }
  const envelope = body as {
    success?: boolean;
    data?: T;
    message?: string;
    meta?: ApiResult<T>["meta"];
    error?: { code?: string; details?: Record<string, unknown> };
  };
  if (response.ok && envelope.success) {
    return { data: envelope.data as T, message: envelope.message ?? "", meta: envelope.meta };
  }
  const fields: Record<string, string[]> = {};
  for (const [key, value] of Object.entries(envelope.error?.details ?? {})) {
    if (Array.isArray(value)) fields[key] = value.map(String);
  }
  throw new ApiError(response.status, envelope.error?.code ?? "unknown", envelope.message ?? "", fields);
}

async function refreshOnce(): Promise<boolean> {
  refreshing ??= (async () => {
    const stored = await readTokens();
    if (!stored) return false;
    try {
      const response = await fetchImpl(buildUrl("auth/refresh/"), {
        method: "POST",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify({ refresh: stored.refresh }),
      });
      if (response.status !== 200) return false;
      const result = await parse<{ tokens: Tokens }>(response);
      await saveTokens(result.data.tokens);
      return true;
    } catch {
      return false;
    }
  })().finally(() => {
    refreshing = null;
  });
  return refreshing;
}

/** Call `/api/v1/<path>`. Refreshes an expired access token once, then signs out. */
export async function api<T = unknown>(path: string, options: RequestOptions = {}, retried = false): Promise<ApiResult<T>> {
  const method = options.method ?? (options.body !== undefined || options.form ? "POST" : "GET");
  const useAuth = options.auth ?? true;
  const stored = useAuth ? await readTokens() : null;
  const headers: Record<string, string> = { Accept: "application/json", "Accept-Language": language };
  if (stored) headers.Authorization = `Bearer ${stored.access}`;
  let body: BodyInit | undefined;
  if (options.form) {
    body = options.form;
  } else if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(options.body);
  }
  const url = buildUrl(path, options.query);
  let response: Response;
  try {
    response = await fetchImpl(url, { method, headers, body });
  } catch {
    throw new ApiError(0, "network_error");
  }
  if (response.status === 401 && stored && !retried) {
    if (await refreshOnce()) return api<T>(path, options, true);
    await clearTokens();
    onSessionExpired?.();
  }
  return parse<T>(response);
}
