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
