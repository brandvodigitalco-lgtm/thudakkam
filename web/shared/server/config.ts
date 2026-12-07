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

export function backendUrl(): string {
  return (process.env.BACKEND_URL ?? "http://localhost:8000").replace(/\/$/, "");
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
