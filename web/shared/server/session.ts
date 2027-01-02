/** Server-component helpers: read the signed-in user from the access cookie. */
import { cookies, headers } from "next/headers";

import type { Me } from "../lib/types";
import { backendUrl, type BffConfig, cookieNames } from "./config";

export async function getSession(config: BffConfig): Promise<Me | null> {
  const jar = await cookies();
  const access = jar.get(cookieNames(config.app).access)?.value;
  if (!access) return null;
  const language = (await headers()).get("accept-language") ?? "en";
  try {
    const response = await fetch(`${backendUrl()}/api/v1/auth/me/`, {
      headers: { Authorization: `Bearer ${access}`, Accept: "application/json", "Accept-Language": language },
      cache: "no-store",
    });
    if (!response.ok) return null;
    const me = ((await response.json()) as { data: Me }).data;
    return me.workspaces.some((w) => config.workspaces.includes(w)) ? me : null;
  } catch {
    return null;
  }
}

export async function csrfCookieName(config: BffConfig): Promise<string> {
  return cookieNames(config.app).csrf;
}

/** Signed-in GET against the backend for server components; null when it can't be read. */
export async function sessionGet<T>(config: BffConfig, path: string): Promise<T | null> {
  const access = (await cookies()).get(cookieNames(config.app).access)?.value;
  if (!access) return null;
  try {
    const response = await fetch(`${backendUrl()}/api/v1/${path}`, {
      headers: { Authorization: `Bearer ${access}`, Accept: "application/json" },
      cache: "no-store",
    });
    if (!response.ok) return null;
    return ((await response.json()) as { data: T }).data;
  } catch {
    return null;
  }
}

/** Public, unauthenticated GET against the backend (CMS pages, reference data). */
export async function publicGet<T>(path: string, locale: string): Promise<T | null> {
  try {
    const response = await fetch(`${backendUrl()}/api/v1/${path}`, {
      headers: { Accept: "application/json", "Accept-Language": locale },
      next: { revalidate: 300 },
    });
    if (!response.ok) return null;
    return ((await response.json()) as { data: T }).data;
  } catch {
    return null;
  }
}
