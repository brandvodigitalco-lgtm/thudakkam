import { isIP } from "node:net";

import type { FastifyRequest } from "fastify";

import { config } from "../config.js";
import type { Language } from "./i18n.js";

export interface AuthUser {
  id: string;
  sessionId: string;
  roles: Set<string>;
  amr: string[];
}

declare module "fastify" {
  interface FastifyRequest {
    lang: Language;
    clientIp: string | null;
    requestId: string;
    user: AuthUser | null;
  }
}

/** The client's address. With N trusted proxies, the Nth entry from the right of X-Forwarded-For. */
export function clientIp(remote: string | undefined, forwarded: string | undefined, proxies = config.numProxies): string | null {
  const direct = remote ? remote.replace(/^::ffff:/, "") : null;
  if (proxies > 0 && forwarded) {
    const hops = forwarded.split(",").map((hop) => hop.trim()).filter(Boolean);
    const candidate = hops[hops.length - Math.min(proxies, hops.length)];
    if (candidate && isIP(candidate)) return candidate;
  }
  return direct;
}

const BROWSERS: [string, string][] = [
  ["Edg/", "Edge"], ["OPR/", "Opera"], ["SamsungBrowser/", "Samsung Internet"], ["Firefox/", "Firefox"],
  ["FxiOS/", "Firefox"], ["CriOS/", "Chrome"], ["Chrome/", "Chrome"], ["Safari/", "Safari"],
];
const SYSTEMS: [string, string][] = [
  ["Android", "Android"], ["iPhone", "iPhone"], ["iPad", "iPad"], ["Windows", "Windows"],
  ["Mac OS X", "macOS"], ["CrOS", "ChromeOS"], ["Linux", "Linux"],
];

/** A short label such as "Chrome on Android" for the signed-in devices list. */
export function describeUserAgent(userAgent: string): string {
  const browser = BROWSERS.find(([marker]) => userAgent.includes(marker))?.[1] ?? "";
  const system = SYSTEMS.find(([marker]) => userAgent.includes(marker))?.[1] ?? "";
  return browser && system ? `${browser} on ${system}` : browser || system;
}

export function userAgent(request: FastifyRequest): string {
  return String(request.headers["user-agent"] ?? "").slice(0, 300);
}
