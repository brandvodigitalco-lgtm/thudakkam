import { api, ApiError, setFetch, setLanguage, setSessionExpiredHandler } from "../api/client";
import { readTokens, saveTokens } from "../api/tokens";
import { canUseApp } from "../auth/types";

type Call = { url: string; init: RequestInit };

function respond(status: number, body: unknown): Response {
  return { status, ok: status >= 200 && status < 300, json: async () => body } as Response;
}

function mockFetch(responses: Response[]): Call[] {
  const calls: Call[] = [];
  setFetch((async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const next = responses.shift();
    if (!next) throw new Error("no more responses");
    return next;
  }) as unknown as typeof fetch);
  return calls;
}

beforeEach(() => {
  (jest.requireMock("expo-secure-store") as { __reset: () => void }).__reset();
  setLanguage("en");
  setSessionExpiredHandler(null);
});

describe("api", () => {
  it("unwraps the envelope and sends the token and language", async () => {
    await saveTokens({ access: "A1", refresh: "R1" });
    setLanguage("ml");
    const calls = mockFetch([respond(200, { success: true, data: { id: 1 }, message: "ok" })]);
    const result = await api<{ id: number }>("auth/me/", { query: { page: 2, empty: "" } });
    expect(result.data).toEqual({ id: 1 });
    expect(calls[0].url).toBe("http://10.0.2.2:8000/api/v1/auth/me/?page=2");
    const headers = calls[0].init.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer A1");
    expect(headers["Accept-Language"]).toBe("ml");
  });

  it("does not send a token on sign-in calls", async () => {
    await saveTokens({ access: "A1", refresh: "R1" });
    const calls = mockFetch([respond(200, { success: true, data: {} })]);
    await api("auth/login/", { auth: false, body: { identifier: "x", password: "y" } });
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBeUndefined();
    expect(calls[0].init.method).toBe("POST");
  });

  it("turns error envelopes into ApiError with field messages", async () => {
    mockFetch([
      respond(400, {
        success: false,
        message: "Please check the form.",
        error: { code: "validation_error", details: { email: ["Enter a valid email address."] } },
      }),
    ]);
    const error = await api("auth/register/", { auth: false, body: {} }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).code).toBe("validation_error");
    expect((error as ApiError).field("email")).toBe("Enter a valid email address.");
  });

  it("reports network failures as status 0", async () => {
    setFetch((async () => {
      throw new TypeError("Network request failed");
    }) as unknown as typeof fetch);
    await expect(api("auth/config/", { auth: false })).rejects.toMatchObject({ status: 0, code: "network_error" });
  });

  it("refreshes an expired token once and retries", async () => {
    await saveTokens({ access: "OLD", refresh: "R1" });
    const calls = mockFetch([
      respond(401, { success: false, error: { code: "token_not_valid" } }),
      respond(200, { success: true, data: { tokens: { access: "NEW", refresh: "R2" } } }),
      respond(200, { success: true, data: { ok: true } }),
    ]);
    const result = await api("auth/me/");
    expect(result.data).toEqual({ ok: true });
    expect(JSON.parse(calls[1].init.body as string)).toEqual({ refresh: "R1" });
    expect((calls[2].init.headers as Record<string, string>).Authorization).toBe("Bearer NEW");
    expect(await readTokens()).toEqual({ access: "NEW", refresh: "R2" });
  });

  it("signs out when the refresh token is no longer valid", async () => {
    await saveTokens({ access: "OLD", refresh: "R1" });
    const expired = jest.fn();
    setSessionExpiredHandler(expired);
    mockFetch([
      respond(401, { success: false, error: { code: "token_not_valid" } }),
      respond(401, { success: false, error: { code: "token_not_valid" } }),
      respond(401, { success: false, error: { code: "token_not_valid" } }),
    ]);
    await expect(api("auth/me/")).rejects.toBeInstanceOf(ApiError);
    expect(expired).toHaveBeenCalledTimes(1);
    expect(await readTokens()).toBeNull();
  });

  it("refuses paths that could leave the API", async () => {
    await expect(api("/admin/")).rejects.toMatchObject({ code: "invalid_path" });
    await expect(api("auth/../../x")).rejects.toMatchObject({ code: "invalid_path" });
  });
});

describe("canUseApp", () => {
  it("lets members and families in, but not brokers or admins", () => {
    expect(canUseApp({ workspaces: ["candidate"] })).toBe(true);
    expect(canUseApp({ workspaces: ["guardian"] })).toBe(true);
    expect(canUseApp({ workspaces: ["broker"] })).toBe(false);
    expect(canUseApp({ workspaces: ["admin"] })).toBe(false);
  });
});
