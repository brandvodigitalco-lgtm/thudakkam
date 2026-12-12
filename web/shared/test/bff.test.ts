// @vitest-environment node
import { NextRequest } from "next/server";

import { createAuthHandlers } from "../server/auth-handler";
import type { BffConfig } from "../server/config";
import { createProxyHandlers } from "../server/proxy-handler";

const portal: BffConfig = {
  app: "portal",
  workspaces: ["candidate", "guardian"],
  accountTypes: ["candidate", "guardian"],
  supportsMfa: false,
  proxyAllow: ["auth/me/", "auth/sessions/", "appeal-link/"],
  publicPaths: ["appeal-link/"],
  protectedPrefixes: ["/account"],
  loginPath: "/login",
  homePath: "/account",
};

const CSRF = "a".repeat(32);
const tokens = { access: "acc", refresh: "ref", access_expires_in: 600, session_id: "s1" };

function request(path: string, init: { method?: string; body?: unknown; cookies?: Record<string, string>; csrf?: string | null; origin?: string } = {}) {
  const cookies = { "th-portal-csrf": CSRF, ...init.cookies };
  const headers = new Headers({
    host: "localhost:3001",
    cookie: Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join("; "),
    "content-type": "application/json",
  });
  if (init.csrf !== null) headers.set("x-csrf-token", init.csrf ?? CSRF);
  if (init.origin) headers.set("origin", init.origin);
  return new NextRequest(`http://localhost:3001${path}`, {
    method: init.method ?? "POST",
    headers,
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
}

function envelope(data: unknown, status = 200) {
  return new Response(JSON.stringify({ success: status < 400, message: "", data, error: status >= 400 ? { code: "x", details: {} } : undefined }), {
    status,
    headers: { "content-type": "application/json" },
  });
}

const params = (action: string) => ({ params: Promise.resolve({ action }) });

describe("auth handler", () => {
  const { POST } = createAuthHandlers(portal);
  let calls: { url: string; init: RequestInit }[];

  beforeEach(() => {
    calls = [];
  });
  afterEach(() => vi.unstubAllGlobals());

  function stubBackend(routes: Record<string, () => Response>) {
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      const path = url.replace(/^.*\/api\/v1\//, "");
      const route = routes[path];
      return route ? route() : envelope(null, 404);
    }));
  }

  it("rejects requests without a matching CSRF token", async () => {
    stubBackend({});
    const res = await POST(request("/api/auth/login", { body: {}, csrf: "b".repeat(32) }), params("login"));
    expect(res.status).toBe(403);
    expect(calls).toHaveLength(0);
  });

  it("rejects cross-origin requests even with a token", async () => {
    stubBackend({});
    const res = await POST(request("/api/auth/login", { body: {}, origin: "https://evil.example" }), params("login"));
    expect(res.status).toBe(403);
  });

  const loginStep = { otp_required: true, challenge: "login-challenge", phone_hint: "+91 ••••••• 001", expires_in: 300, resend_available_in: 30 };

  it("password step keeps the login challenge in an HttpOnly cookie and asks for the OTP", async () => {
    stubBackend({ "auth/login/": () => envelope(loginStep) });
    const res = await POST(request("/api/auth/login", { body: { identifier: "asha@example.test", password: "pw", extra: "x" } }), params("login"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.status).toBe("otp_required");
    expect(JSON.stringify(body)).not.toContain("login-challenge");
    expect(res.headers.getSetCookie().join("\n")).toMatch(/th-portal-login=login-challenge;.*HttpOnly/i);
    const sent = JSON.parse(String(calls[0]?.init.body));
    expect(sent).toEqual({ identifier: "asha@example.test", password: "pw" });
  });

  it("OTP step needs the login cookie; there is no OTP-only sign-in", async () => {
    stubBackend({});
    const res = await POST(request("/api/auth/login-verify", { body: { code: "123456" } }), params("login-verify"));
    expect(res.status).toBe(401);
    expect((await res.json()).error.code).toBe("login_challenge_invalid");
    expect(calls).toHaveLength(0);
  });

  it("sign-in OTPs cannot be requested through send-otp", async () => {
    stubBackend({ "auth/send-otp/": () => envelope({ resend_available_in: 30 }) });
    await POST(request("/api/auth/send-otp", { body: { phone: "+919800000001", purpose: "login" } }), params("send-otp"));
    expect(JSON.parse(String(calls[0]?.init.body)).purpose).toBe("register");
  });

  it("passes the email through for sign-up codes sent by email, and keeps the verification token in a cookie", async () => {
    stubBackend({
      "auth/send-otp/": () => envelope({ resend_available_in: 30, code_channel: "email" }),
      "auth/verify-otp/": () => envelope({ verification_token: "vt", expires_in: 900, code_channel: "email" }),
    });
    await POST(request("/api/auth/send-otp", { body: { phone: "+919800000001", email: "a@example.test", extra: "x" } }), params("send-otp"));
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({ phone: "+919800000001", email: "a@example.test", purpose: "register" });
    const res = await POST(
      request("/api/auth/verify-otp", { body: { phone: "+919800000001", email: "a@example.test", code: "123456" } }),
      params("verify-otp"),
    );
    expect(JSON.parse(String(calls[1]?.init.body))).toEqual({ phone: "+919800000001", email: "a@example.test", code: "123456", purpose: "register" });
    expect(JSON.stringify(await res.json())).not.toContain("vt");
    expect(res.headers.get("set-cookie")).toContain("HttpOnly");
  });

  it("stores tokens only in HttpOnly cookies and never returns them", async () => {
    stubBackend({
      "auth/login/verify/": () => envelope({ tokens }),
      "auth/me/": () => envelope({ id: "u1", workspaces: ["candidate"] }),
    });
    const res = await POST(
      request("/api/auth/login-verify", { body: { code: "123456" }, cookies: { "th-portal-login": "login-challenge" } }),
      params("login-verify"),
    );
    expect(res.status).toBe(200);
    const sent = JSON.parse(String(calls[0]?.init.body));
    expect(sent).toMatchObject({ challenge: "login-challenge", code: "123456", platform: "web" });
    const body = await res.json();
    expect(JSON.stringify(body)).not.toContain("acc");
    const setCookie = res.headers.getSetCookie().join("\n");
    expect(setCookie).toMatch(/th-portal-access=acc;.*HttpOnly/i);
    expect(setCookie).toMatch(/th-portal-refresh=ref;.*HttpOnly/i);
    expect(setCookie).toMatch(/SameSite=strict/i);
    expect(setCookie).toMatch(/th-portal-login=;/);
  });

  it("revokes the session when the account does not belong in this app", async () => {
    stubBackend({
      "auth/login/verify/": () => envelope({ tokens }),
      "auth/me/": () => envelope({ id: "u1", workspaces: ["broker"] }),
      "auth/logout/": () => envelope(null),
    });
    const res = await POST(
      request("/api/auth/login-verify", { body: { code: "123456" }, cookies: { "th-portal-login": "c" } }),
      params("login-verify"),
    );
    expect(res.status).toBe(403);
    expect((await res.json()).error.code).toBe("workspace_forbidden");
    expect(calls.some((c) => c.url.endsWith("auth/logout/"))).toBe(true);
    expect(res.headers.getSetCookie().join("\n")).not.toMatch(/th-portal-access=acc/);
  });

  it("refuses MFA challenges in apps without MFA support", async () => {
    stubBackend({ "auth/login/verify/": () => envelope({ mfa_required: true, challenge: "secret-challenge" }) });
    const res = await POST(
      request("/api/auth/login-verify", { body: { code: "123456" }, cookies: { "th-portal-login": "c" } }),
      params("login-verify"),
    );
    expect(res.status).toBe(403);
    expect(JSON.stringify(await res.json())).not.toContain("secret-challenge");
  });

  it("password reset forwards only the expected fields", async () => {
    stubBackend({ "auth/password/reset/": () => envelope(null) });
    const res = await POST(
      request("/api/auth/password-reset", {
        body: { identifier: "+919800000001", sms_code: "111111", email_code: "222222", new_password: "pw", role: "super_admin" },
      }),
      params("password-reset"),
    );
    expect(res.status).toBe(200);
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
      identifier: "+919800000001",
      sms_code: "111111",
      email_code: "222222",
      new_password: "pw",
    });
  });

  it("only registers allowed account types and uses the HttpOnly verification cookie", async () => {
    stubBackend({ "auth/register/": () => envelope({ tokens }, 201), "auth/me/": () => envelope({ workspaces: ["guardian"] }) });
    const broker = await POST(request("/api/auth/register", { body: { account_type: "broker_owner" }, cookies: { "th-portal-reg": "v" } }), params("register"));
    expect(broker.status).toBe(400);
    const ok = await POST(request("/api/auth/register", { body: { account_type: "guardian" }, cookies: { "th-portal-reg": "signed-token" } }), params("register"));
    expect(ok.status).toBe(200);
    const sent = JSON.parse(String(calls.find((c) => c.url.endsWith("auth/register/"))?.init.body));
    expect(sent.verification_token).toBe("signed-token");
    expect(sent.account_type).toBe("guardian");
  });
});

describe("proxy handler", () => {
  const handlers = createProxyHandlers(portal);
  afterEach(() => vi.unstubAllGlobals());
  const ctx = (...path: string[]) => ({ params: Promise.resolve({ path }) });

  it("blocks paths outside the allow-list", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const res = await handlers.GET(request("/api/backend/admin/users", { method: "GET" }), ctx("admin", "users"));
    expect(res.status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects traversal-looking segments", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const res = await handlers.GET(request("/x", { method: "GET" }), ctx("auth", "..", "admin"));
    expect(res.status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("attaches the access token server-side and refreshes once on 401", async () => {
    const seen: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
      const auth = (init.headers as Record<string, string>).Authorization ?? "";
      seen.push(`${url.replace(/^.*\/api\/v1\//, "")} ${auth}`);
      if (url.endsWith("auth/refresh/")) return envelope({ tokens: { ...tokens, access: "new-acc", refresh: "new-ref" } });
      return auth === "Bearer new-acc" ? envelope({ id: "u1" }) : envelope(null, 401);
    }));
    const res = await handlers.GET(
      request("/api/backend/auth/me", { method: "GET", cookies: { "th-portal-access": "old", "th-portal-refresh": "ref" } }),
      ctx("auth", "me"),
    );
    expect(res.status).toBe(200);
    expect(seen).toEqual(["auth/me/ Bearer old", "auth/refresh/ ", "auth/me/ Bearer new-acc"]);
    expect(res.headers.getSetCookie().join("\n")).toMatch(/th-portal-refresh=new-ref/);
  });
});

describe("proxy handler: public paths", () => {
  const handlers = createProxyHandlers(portal);
  afterEach(() => vi.unstubAllGlobals());
  const ctx = (...path: string[]) => ({ params: Promise.resolve({ path }) });

  it("never attaches or refreshes a session on public paths, and leaves session cookies alone", async () => {
    const seen: { url: string; auth: string; body: string }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
      seen.push({ url: url.replace(/^.*\/api\/v1\//, ""), auth: (init.headers as Record<string, string>).Authorization ?? "", body: String(init.body) });
      return envelope(null, 400);
    }));
    const res = await handlers.POST(
      request("/api/backend/appeal-link/check", { body: { token: "signed.token" }, cookies: { "th-portal-access": "revoked", "th-portal-refresh": "ref" } }),
      ctx("appeal-link", "check"),
    );
    expect(res.status).toBe(400);
    expect(seen).toEqual([{ url: "appeal-link/check/", auth: "", body: JSON.stringify({ token: "signed.token" }) }]);
    expect(res.headers.getSetCookie()).toEqual([]);
  });

  it("still requires the CSRF token", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const res = await handlers.POST(request("/api/backend/appeal-link", { body: { token: "t" }, csrf: null }), ctx("appeal-link"));
    expect(res.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("proxy handler: PUT, uploads and binary files", () => {
  const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
  const photoId = "0b6a3c3e-1f2a-4c55-9f0e-2d7c9b1e4a10";
  // Mirrors individual_portal/bff.config.ts for the Phase 3 routes.
  const handlers = createProxyHandlers({
    ...portal,
    proxyAllow: ["candidate/", "guardians/", "photos/"],
    uploadPaths: [/^candidate\/photos\/$/, new RegExp(`^guardians/candidates/${UUID}/photos/$`)],
    binaryPaths: [new RegExp(`^photos/${UUID}/$`)],
  });
  afterEach(() => vi.unstubAllGlobals());
  const ctx = (...path: string[]) => ({ params: Promise.resolve({ path }) });
  const signedIn = { "th-portal-access": "acc" };

  function multipart(path: string, bytes: number, init: { csrf?: string | null; declared?: number } = {}) {
    const boundary = "----thudakkam";
    const body = `--${boundary}\r\nContent-Disposition: form-data; name="image"; filename="a.png"\r\nContent-Type: image/png\r\n\r\n${"x".repeat(bytes)}\r\n--${boundary}--\r\n`;
    const headers = new Headers({
      host: "localhost:3001",
      cookie: `th-portal-csrf=${CSRF}; th-portal-access=acc`,
      "content-type": `multipart/form-data; boundary=${boundary}`,
    });
    if (init.declared !== undefined) headers.set("content-length", String(init.declared));
    if (init.csrf !== null) headers.set("x-csrf-token", init.csrf ?? CSRF);
    return new NextRequest(`http://localhost:3001${path}`, { method: "POST", headers, body });
  }

  it("forwards PUT with its JSON body", async () => {
    const fetchMock = vi.fn(async () => envelope({ ok: true }));
    vi.stubGlobal("fetch", fetchMock);
    const grants = { grants: [{ scope: "view_profile", fields: [] }] };
    const res = await handlers.PUT(
      request("/api/backend/candidate/family/guardians/x/permissions", { method: "PUT", body: grants, cookies: signedIn }),
      ctx("candidate", "family", "guardians", photoId, "permissions"),
    );
    expect(res.status).toBe(200);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toMatch(/\/api\/v1\/candidate\/family\/guardians\/.+\/permissions\/$/);
    expect(init.method).toBe("PUT");
    expect(JSON.parse(String(init.body))).toEqual(grants);
  });

  it("passes multipart uploads through unchanged on allow-listed upload paths", async () => {
    const fetchMock = vi.fn(async () => envelope({ id: photoId }, 201));
    vi.stubGlobal("fetch", fetchMock);
    const res = await handlers.POST(multipart("/api/backend/candidate/photos", 100), ctx("candidate", "photos"));
    expect(res.status).toBe(201);
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const headers = init.headers as Record<string, string>;
    expect(headers["Content-Type"]).toMatch(/^multipart\/form-data; boundary=----thudakkam$/);
    expect(headers.Authorization).toBe("Bearer acc");
    expect(new TextDecoder().decode(init.body as ArrayBuffer)).toContain('name="image"');
  });

  it("refuses multipart bodies on paths that do not accept uploads", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const res = await handlers.POST(multipart("/api/backend/candidate/profile", 10), ctx("candidate", "profile"));
    expect(res.status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects oversized uploads before contacting the backend", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const res = await handlers.POST(multipart("/api/backend/candidate/photos", 10, { declared: 50 * 1024 * 1024 }), ctx("candidate", "photos"));
    expect(res.status).toBe(413);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("requires the CSRF token for uploads", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const res = await handlers.POST(multipart("/api/backend/candidate/photos", 10, { csrf: null }), ctx("candidate", "photos"));
    expect(res.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("streams photo bytes with private caching and nosniff, never as JSON", async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    const fetchMock = vi.fn(async () => new Response(png, { status: 200, headers: { "content-type": "image/png", "cache-control": "private, max-age=300" } }));
    vi.stubGlobal("fetch", fetchMock);
    const res = await handlers.GET(request(`/api/backend/photos/${photoId}`, { method: "GET", cookies: signedIn }), ctx("photos", photoId));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(res.headers.get("cache-control")).toBe("private, max-age=300");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(png);
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer acc");
  });

  it("passes the backend's 404 through for photos the user may not see", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => envelope(null, 404)));
    const res = await handlers.GET(request(`/api/backend/photos/${photoId}`, { method: "GET", cookies: signedIn }), ctx("photos", photoId));
    expect(res.status).toBe(404);
  });
});
