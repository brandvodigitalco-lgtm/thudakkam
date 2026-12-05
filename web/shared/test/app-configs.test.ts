import { describe, expect, it } from "vitest";

import { bff as admin } from "../../admin_dashboard/bff.config";
import { bff as broker } from "../../broker_dashboard/bff.config";
import { bff as portal } from "../../individual_portal/bff.config";

/* Each app's BFF forwards only its own API prefixes. The backend enforces roles anyway; this
 * keeps a browser session of one app from reaching another app's API through its proxy. */

const allows = (list: string[], path: string) => list.some((prefix) => path.startsWith(prefix));

describe("app BFF allowlists", () => {
  it("broker dashboard reaches broker APIs only", () => {
    expect(allows(broker.proxyAllow, "brokers/clients/")).toBe(true);
    expect(allows(broker.proxyAllow, "notifications/read-all/")).toBe(true);
    for (const path of ["candidate/profile/", "candidate/brokers/", "guardians/candidates/", "admin/brokers/", "photos/x/"]) {
      expect(allows(broker.proxyAllow, path)).toBe(false);
    }
    expect(broker.accountTypes).toEqual(["broker_owner"]);
  });

  it("portal reaches candidate broker APIs but not the broker dashboard API", () => {
    expect(allows(portal.proxyAllow, "candidate/brokers/")).toBe(true);
    expect(allows(portal.proxyAllow, "brokers/clients/")).toBe(false);
    expect(allows(portal.proxyAllow, "admin/brokers/")).toBe(false);
    expect(portal.protectedPrefixes).toContain("/brokers");
  });

  it("admin reaches broker management only through admin routes, with MFA", () => {
    expect(allows(admin.proxyAllow, "admin/brokers/")).toBe(true);
    expect(allows(admin.proxyAllow, "admin/plans/")).toBe(true);
    expect(allows(admin.proxyAllow, "brokers/clients/")).toBe(false);
    expect(admin.supportsMfa).toBe(true);
    expect(admin.protectedPrefixes).toEqual(expect.arrayContaining(["/brokers", "/plans"]));
  });
});
