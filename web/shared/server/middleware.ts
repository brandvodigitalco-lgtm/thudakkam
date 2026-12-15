/**
 * Next.js middleware factory: locale prefix, CSRF cookie, silent token refresh and route guards.
 * Runs on the Edge runtime — Web APIs only.
 */
import { type NextRequest, NextResponse } from "next/server";

import { defaultLocale, isEnabledLocale, isLocale, isMultilingual, type Locale, localePath } from "../i18n";
import { refreshTokens, setAuthCookies, setCsrfCookie } from "./backend";
import { type BffConfig, cookieNames, needsRefresh } from "./config";

function preferredLocale(request: NextRequest): Locale {
  const saved = request.cookies.get("th-locale")?.value;
  if (isLocale(saved) && isEnabledLocale(saved)) return saved;
  const header = request.headers.get("accept-language") ?? "";
  return /(^|,)\s*ml\b/i.test(header) && isEnabledLocale("ml") ? "ml" : defaultLocale;
}

function randomToken(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Rebuild the Cookie header so server components in this request see refreshed tokens. */
function withCookies(request: NextRequest, updates: Record<string, string>): Headers {
  const headers = new Headers(request.headers);
  const jar = new Map(request.cookies.getAll().map((c) => [c.name, c.value]));
  for (const [name, value] of Object.entries(updates)) jar.set(name, value);
  headers.set("cookie", [...jar].map(([n, v]) => `${n}=${v}`).join("; "));
  return headers;
}

export function createMiddleware(config: BffConfig) {
  const names = cookieNames(config.app);

  return async function middleware(request: NextRequest): Promise<NextResponse> {
    const { pathname, search } = request.nextUrl;
    const first = pathname.split("/")[1];

    // One language only: addresses have no /en part. Old /en (or /ml) links redirect to the
    // plain address (307, so switching Malayalam back on later is not blocked by cached
    // redirects), and plain addresses are served from the English pages behind the scenes.
    let rewriteTo: URL | null = null;
    if (!isMultilingual) {
      if (isLocale(first)) {
        const url = request.nextUrl.clone();
        url.pathname = pathname.slice(first.length + 1) || "/";
        url.search = search;
        return NextResponse.redirect(url, 307);
      }
      rewriteTo = request.nextUrl.clone();
      rewriteTo.pathname = `/${defaultLocale}${pathname === "/" ? "" : pathname}`;
      rewriteTo.search = search;
    } else if (!isLocale(first)) {
      const url = request.nextUrl.clone();
      url.pathname = `/${preferredLocale(request)}${pathname === "/" ? "" : pathname}`;
      url.search = search;
      return NextResponse.redirect(url);
    }
    if (isMultilingual && !isEnabledLocale(first)) {
      // A language that is switched off: show the same page in the default language.
      const url = request.nextUrl.clone();
      url.pathname = `/${defaultLocale}${pathname.slice((first ?? "").length + 1)}`;
      url.search = search;
      return NextResponse.redirect(url);
    }
    const locale: Locale = rewriteTo ? defaultLocale : (first as Locale);
    const rest = rewriteTo ? pathname : pathname.slice(locale.length + 1) || "/";

    let access = request.cookies.get(names.access)?.value;
    const refresh = request.cookies.get(names.refresh)?.value;
    const updates: Record<string, string> = {};
    let rotated = null;
    let refreshFailed = false;
    if (refresh && needsRefresh(access)) {
      rotated = await refreshTokens(refresh, request);
      if (rotated) {
        access = rotated.access;
        updates[names.access] = rotated.access;
        updates[names.refresh] = rotated.refresh;
      } else {
        access = undefined;
        refreshFailed = true;
      }
    }

    const isProtected = config.protectedPrefixes.some((p) => rest === p || rest.startsWith(`${p}/`));
    let response: NextResponse;
    if (isProtected && !access) {
      const url = request.nextUrl.clone();
      url.pathname = localePath(locale, config.loginPath);
      // Keep the query (e.g. search filters from the public homepage) so it survives sign-in.
      url.search = `?next=${encodeURIComponent(pathname + search)}`;
      response = NextResponse.redirect(url);
    } else {
      const init = { request: { headers: withCookies(request, updates) } };
      response = rewriteTo ? NextResponse.rewrite(rewriteTo, init) : NextResponse.next(init);
    }

    if (rotated) setAuthCookies(response, config.app, rotated);
    if (refreshFailed) {
      for (const name of [names.access, names.refresh]) response.cookies.delete(name);
    }
    if (!request.cookies.get(names.csrf)) setCsrfCookie(response, config.app, randomToken());
    if (request.cookies.get(names.locale)?.value !== locale) {
      response.cookies.set(names.locale, locale, { path: "/", sameSite: "lax", maxAge: 365 * 24 * 3600 });
    }
    response.headers.set("Content-Language", locale);
    return response;
  };
}

export const middlewareMatcher = ["/((?!api/|_next/|favicon|icon|apple-icon|robots.txt|sitemap.xml|brand/).*)"];
