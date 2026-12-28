import { awakeTargets } from "../scripts/keep-awake.mjs";

describe("keep-awake", () => {
  const urls = { PUBLIC_SITE_URL: "https://a.test", PORTAL_URL: "https://b.test", BROKER_URL: "https://c.test", BACKEND_URL: "https://d.test" };

  it("visits every app and the API on Hostinger", () => {
    expect(awakeTargets({ ...urls, THUDAKKAM_APP: "public_website" })).toEqual(["https://a.test/_up", "https://b.test/_up", "https://c.test/_up", "https://d.test/api/v1/auth/config/"]);
  });

  it("does nothing elsewhere, and never calls plain http addresses", () => {
    expect(awakeTargets(urls)).toEqual([]);
    expect(awakeTargets({ THUDAKKAM_APP: "x", PORTAL_URL: "http://localhost:3001" })).toEqual([]);
  });
});
