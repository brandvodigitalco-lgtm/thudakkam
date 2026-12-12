import { jwtExpiry, needsRefresh } from "../server/config";
import { toE164India } from "../components/inputs";

function token(payload: object): string {
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  return `${b64({ alg: "HS256" })}.${b64(payload)}.sig`;
}

describe("token expiry", () => {
  it("reads exp without verifying", () => {
    expect(jwtExpiry(token({ exp: 123 }))).toBe(123);
    expect(jwtExpiry("garbage")).toBeNull();
  });

  it("refreshes when missing, malformed or about to expire", () => {
    const now = Math.floor(Date.now() / 1000);
    expect(needsRefresh(undefined)).toBe(true);
    expect(needsRefresh(token({ exp: now + 10 }))).toBe(true);
    expect(needsRefresh(token({ exp: now + 600 }))).toBe(false);
  });
});

describe("phone formatting", () => {
  it("normalises Indian national numbers to E.164", () => {
    expect(toE164India("98765 43210")).toBe("+919876543210");
    expect(toE164India("098765-43210")).toBe("+919876543210");
    expect(toE164India("919876543210")).toBe("+919876543210");
  });
});

describe("URL settings", () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
    vi.resetModules();
  });

  async function load(env: Record<string, string | undefined>) {
    process.env = { ...saved, ...env } as NodeJS.ProcessEnv;
    vi.resetModules();
    return import("../server/config");
  }

  it("uses the local default in development", async () => {
    const { requiredUrl } = await load({ NODE_ENV: "development", PORTAL_URL: undefined });
    expect(requiredUrl("PORTAL_URL", "http://localhost:3001")).toBe("http://localhost:3001");
  });

  it("refuses to fall back to localhost in production", async () => {
    const { requiredUrl } = await load({
      NODE_ENV: "production",
      COOKIE_SECURE: undefined,
      ALLOW_LOCALHOST_URLS: undefined,
      PORTAL_URL: undefined,
    });
    expect(() => requiredUrl("PORTAL_URL", "http://localhost:3001")).toThrow(/PORTAL_URL is not set/);
  });

  it("allows the fallback for CI builds and local production runs", async () => {
    const ci = await load({ NODE_ENV: "production", ALLOW_LOCALHOST_URLS: "true", PORTAL_URL: undefined });
    expect(ci.requiredUrl("PORTAL_URL", "http://localhost:3001")).toBe("http://localhost:3001");
    const local = await load({ NODE_ENV: "production", COOKIE_SECURE: "false", PORTAL_URL: undefined });
    expect(local.requiredUrl("PORTAL_URL", "http://localhost:3001")).toBe("http://localhost:3001");
  });

  it("uses the configured URL without a trailing slash and rejects bad values", async () => {
    const { requiredUrl } = await load({ NODE_ENV: "production", BACKEND_URL: "https://api.example.test/" });
    expect(requiredUrl("BACKEND_URL", "http://localhost:8000")).toBe("https://api.example.test");
    process.env.BACKEND_URL = "api.example.test";
    expect(() => requiredUrl("BACKEND_URL", "http://localhost:8000")).toThrow(/absolute http/);
  });
});
