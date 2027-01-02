/** Per-app BFF configuration (edge-safe: no Node-only imports). */
import type { AccountType, Workspace } from "../lib/types";

export type AppId = "public" | "portal" | "broker" | "admin";

export interface BffConfig {
  app: AppId;
  /** The signed-in user must have at least one of these workspaces. */
  workspaces: Workspace[];
  /** Account types this app may register (empty = no registration). */
  accountTypes: AccountType[];
  /** Admin dashboard only: privileged users complete TOTP MFA here. */
  supportsMfa: boolean;
  /** Backend path prefixes (relative to /api/v1/) that the authenticated proxy may reach. */
  proxyAllow: string[];
  /** Allow-listed prefixes that are public on the backend (e.g. signed appeal links). The proxy
   * never attaches the session to these, so a stale or revoked session cannot get in the way and
   * no account is tied to the call. */
  publicPaths?: string[];
  /** Paths (relative to /api/v1/, full match) that accept multipart photo uploads. */
  uploadPaths?: RegExp[];
  /** Paths (full match) whose GET response is a file streamed back as-is (e.g. photos). */
  binaryPaths?: RegExp[];
  /** Page paths (after the locale) that require a session. */
  protectedPrefixes: string[];
  loginPath: string;
  homePath: string;
}

export const isProduction = process.env.NODE_ENV === "production" && process.env.COOKIE_SECURE !== "false";

export function cookieNames(app: AppId) {
  // __Host- cookies are Secure, host-only and path=/ (no subdomain can overwrite them).
  const prefix = isProduction ? `__Host-th-${app}-` : `th-${app}-`;
  return {
    access: `${prefix}access`,
    refresh: `${prefix}refresh`,
    mfa: `${prefix}mfa`,
    login: `${prefix}login`,
    registration: `${prefix}reg`,
    csrf: `${prefix}csrf`,
    locale: "th-locale",
  };
}

/**
 * Read a URL setting. Development falls back to the local default; a production server or build
 * refuses to fall back, so a missing setting can never ship links that point at localhost.
 * Local production-mode runs (COOKIE_SECURE=false) and CI builds (ALLOW_LOCALHOST_URLS=true) may fall back.
 */
export function requiredUrl(name: string, devDefault: string): string {
  const value = process.env[name]?.trim();
  if (value) {
    let parsed: URL;
    try {
      parsed = new URL(value);
    } catch {
      throw new Error(`${name} must be an absolute http(s) URL, got "${value}".`);
    }
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      throw new Error(`${name} must be an absolute http(s) URL, got "${value}".`);
    }
    return value.replace(/\/$/, "");
  }
  if (isProduction && process.env.ALLOW_LOCALHOST_URLS !== "true") {
    throw new Error(`${name} is not set. Production needs the real URL (see documentation/DEPLOYMENT_RUNBOOK.md).`);
  }
  return devDefault;
}

export function backendUrl(): string {
  return requiredUrl("BACKEND_URL", "http://localhost:8000");
}

/** Decode a JWT payload without verifying it — used only to decide when to refresh. */
export function jwtExpiry(token: string | undefined): number | null {
  if (!token) return null;
  const part = token.split(".")[1];
  if (!part) return null;
  try {
    const json = atob(part.replace(/-/g, "+").replace(/_/g, "/"));
    const exp = (JSON.parse(json) as { exp?: number }).exp;
    return typeof exp === "number" ? exp : null;
  } catch {
    return null;
  }
}

export function needsRefresh(access: string | undefined, skewSeconds = 30): boolean {
  const exp = jwtExpiry(access);
  return exp === null || exp - skewSeconds <= Date.now() / 1000;
}
