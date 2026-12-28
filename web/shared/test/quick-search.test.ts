// @vitest-environment node
import { NextRequest } from "next/server";

import { EMPTY_SEARCH, searchFromParams, searchQuery } from "../components/profile/search";
import type { BffConfig } from "../server/config";
import { createMiddleware } from "../server/middleware";

/* The public homepage's quick search is a GET form to the portal's Discover page. These tests
 * cover the two pieces that make it work: the filters survive the sign-in redirect, and Discover
 * accepts only known filter keys from the link. */

const portal: BffConfig = {
  app: "portal",
  workspaces: ["candidate", "guardian"],
  accountTypes: ["candidate", "guardian"],
  supportsMfa: false,
  proxyAllow: [],
  protectedPrefixes: ["/candidate"],
  loginPath: "/login",
  homePath: "/account",
};

describe("sign-in redirect", () => {
  it("keeps the search filters in next= when a signed-out visitor follows the quick search", async () => {
    const middleware = createMiddleware(portal);
    const res = await middleware(new NextRequest("http://localhost:3001/candidate/discover?age_min=25&age_max=32&city=Kochi"));
    expect(res.status).toBe(307);
    const location = new URL(res.headers.get("location")!);
    expect(location.pathname).toBe("/login");
    expect(location.searchParams.get("next")).toBe("/candidate/discover?age_min=25&age_max=32&city=Kochi");
  });

  it("sends old /en and switched-off /ml addresses to the plain address, keeping the query", async () => {
    for (const prefix of ["/en", "/ml"]) {
      const res = await createMiddleware(portal)(new NextRequest(`http://localhost:3001${prefix}/candidate/discover?city=Kochi`));
      expect(res.status).toBe(307);
      const location = new URL(res.headers.get("location")!);
      expect(location.pathname).toBe("/candidate/discover");
      expect(location.search).toBe("?city=Kochi");
    }
    const home = await createMiddleware(portal)(new NextRequest("http://localhost:3001/en"));
    expect(new URL(home.headers.get("location")!).pathname).toBe("/");
  });

  it("serves a plain address from the English pages without redirecting", async () => {
    const req = new NextRequest("http://localhost:3001/", { headers: { cookie: "th-locale=ml", "accept-language": "ml-IN,ml;q=0.9" } });
    const res = await createMiddleware(portal)(req);
    expect(res.headers.get("location")).toBeNull();
    expect(new URL(res.headers.get("x-middleware-rewrite")!).pathname).toBe("/en");
    expect(res.headers.get("Content-Language")).toBe("en");
  });

  it("still redirects a plain protected path with just the path", async () => {
    const res = await createMiddleware(portal)(new NextRequest("http://localhost:3001/candidate/profile"));
    expect(new URL(res.headers.get("location")!).searchParams.get("next")).toBe("/candidate/profile");
  });
});

describe("searchFromParams", () => {
  it("reads known filters, trims them and ignores empty and unknown keys", () => {
    const form = searchFromParams(new URLSearchParams("age_min=25&age_max=&city=%20Kochi%20&religion=r1&token=abc&phone=1"));
    expect(form).toEqual({ ...EMPTY_SEARCH, age_min: "25", city: "Kochi", religion: "r1" });
    expect(searchQuery(form!)).toBe("age_min=25&religion=r1&city=Kochi");
  });

  it("returns null when the link carries no filters", () => {
    expect(searchFromParams(new URLSearchParams("age_min=&city="))).toBeNull();
    expect(searchFromParams(new URLSearchParams(""))).toBeNull();
  });

  it("caps very long values", () => {
    const form = searchFromParams(new URLSearchParams(`city=${"k".repeat(500)}`));
    expect(form?.city).toHaveLength(100);
  });
});
