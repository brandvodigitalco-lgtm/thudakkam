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

  it("portal streams only the member's own success-story photo, and never the public or admin story routes", () => {
    const id = "0b9f1c3e-8f4a-4c2d-9e7b-1a2b3c4d5e6f";
    expect(allows(portal.proxyAllow, "success-stories/mine/")).toBe(true);
    expect((portal.binaryPaths ?? []).some((re) => re.test(`success-stories/${id}/photo/`))).toBe(true);
    expect((portal.uploadPaths ?? []).some((re) => re.test(`success-stories/${id}/photo/`))).toBe(true);
    expect(allows(portal.proxyAllow, "admin/success-stories/")).toBe(false);
    expect((admin.binaryPaths ?? []).some((re) => re.test(`admin/success-stories/${id}/photo/`))).toBe(true);
  });

  it("admin reaches broker management only through admin routes, with MFA", () => {
    expect(allows(admin.proxyAllow, "admin/brokers/")).toBe(true);
    expect(allows(admin.proxyAllow, "admin/plans/")).toBe(true);
    expect(allows(admin.proxyAllow, "brokers/clients/")).toBe(false);
    expect(admin.supportsMfa).toBe(true);
    expect(admin.protectedPrefixes).toEqual(expect.arrayContaining(["/brokers", "/plans"]));
  });

  it("Phase 5: member support, reports and deletion requests in portal and broker apps", () => {
    for (const app of [portal, broker]) {
      for (const path of ["reports/", "support/cases/", "account/deletion-request/"]) expect(allows(app.proxyAllow, path)).toBe(true);
      expect(allows(app.proxyAllow, "admin/support/")).toBe(false);
    }
    expect(allows(broker.proxyAllow, "candidate/verification/")).toBe(false);
    expect(portal.protectedPrefixes).toContain("/support");
  });

  it("identity documents upload only through the candidate route and stream only in admin", () => {
    const id = "0f1e2d3c-4b5a-4968-8776-655443322110";
    const uploads = (cfg: typeof portal, path: string) => (cfg.uploadPaths ?? []).some((re) => re.test(path));
    const binary = (cfg: typeof portal, path: string) => (cfg.binaryPaths ?? []).some((re) => re.test(path));
    expect(uploads(portal, "candidate/verification/")).toBe(true);
    expect(uploads(broker, "candidate/verification/")).toBe(false);
    expect(binary(admin, `admin/verification/${id}/documents/${id}/`)).toBe(true);
    expect(binary(admin, `admin/photos/${id}/file/`)).toBe(true);
    expect(binary(portal, `admin/verification/${id}/documents/${id}/`)).toBe(false);
    expect(allows(portal.proxyAllow, `admin/verification/${id}/`)).toBe(false);
    expect(admin.protectedPrefixes).toEqual(expect.arrayContaining(["/verification", "/reports", "/support", "/roles"]));
  });

  it("Phase 6: billing is reachable from member apps, receipts stream, admin billing is protected", () => {
    const id = "0f1e2d3c-4b5a-4968-8776-655443322110";
    const binary = (cfg: typeof portal, path: string) => (cfg.binaryPaths ?? []).some((re) => re.test(path));
    for (const app of [portal, broker]) {
      for (const path of ["billing/", "billing/checkout/", `billing/orders/${id}/`, "billing/invoices/"]) expect(allows(app.proxyAllow, path)).toBe(true);
      expect(binary(app, `billing/invoices/${id}/download/`)).toBe(true);
      expect(binary(app, `billing/invoices/../download/`)).toBe(false);
      expect(allows(app.proxyAllow, "admin/payments/")).toBe(false);
    }
    expect(binary(admin, `billing/invoices/${id}/download/`)).toBe(false);
    expect(allows(admin.proxyAllow, "billing/")).toBe(false);
    expect(allows(admin.proxyAllow, "admin/payments/")).toBe(true);
    expect(admin.protectedPrefixes).toEqual(expect.arrayContaining(["/plans", "/subscriptions", "/payments"]));
  });
});
