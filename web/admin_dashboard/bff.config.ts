import type { BffConfig } from "@thudakkam/shared/server/config";

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

export const bff: BffConfig = {
  app: "admin",
  workspaces: ["admin"],
  accountTypes: [],
  supportsMfa: true,
  proxyAllow: ["admin/", "auth/me/"],
  // Profile photos and identity documents are streamed (never a storage URL); the backend checks
  // the permission (and, for documents, the assigned reviewer) and audits every opening.
  binaryPaths: [new RegExp(`^admin/photos/${UUID}/file/$`), new RegExp(`^admin/verification/${UUID}/documents/${UUID}/$`), new RegExp(`^admin/success-stories/${UUID}/photo/$`)],
  protectedPrefixes: [
    "/dashboard",
    "/users",
    "/brokers",
    "/plans",
    "/subscriptions",
    "/payments",
    "/audit",
    "/reference",
    "/translations",
    "/cms",
    "/settings",
    "/profiles",
    "/verification",
    "/reports",
    "/support",
    "/deletion-requests",
    "/roles",
    "/notifications",
    "/success-stories",
  ],
  loginPath: "/login",
  homePath: "/dashboard",
};
