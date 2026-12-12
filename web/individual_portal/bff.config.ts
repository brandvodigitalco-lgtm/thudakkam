import type { BffConfig } from "@thudakkam/shared/server/config";

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

export const bff: BffConfig = {
  app: "portal",
  workspaces: ["candidate", "guardian"],
  accountTypes: ["candidate", "guardian"],
  supportsMfa: false,
  proxyAllow: [
    "auth/me/",
    "auth/config/",
    "auth/sessions/",
    "auth/send-otp/",
    "auth/password/",
    "auth/email/change/",
    "auth/logout-all/",
    "reference/",
    "notifications/",
    "candidate/",
    "guardians/",
    "photos/",
    "reports/",
    "support/",
    "account/",
    "billing/",
    "appeal-link/",
    "success-stories/",
  ],
  // Signed appeal links for suspended members, who cannot sign in (POST only; token in the body).
  publicPaths: ["appeal-link/"],
  uploadPaths: [new RegExp(`^candidate/photos/$`), new RegExp(`^candidate/verification/$`), new RegExp(`^guardians/candidates/${UUID}/photos/$`), new RegExp(`^success-stories/${UUID}/photo/$`)],
  binaryPaths: [new RegExp(`^photos/${UUID}/$`), new RegExp(`^billing/invoices/${UUID}/download/$`), new RegExp(`^success-stories/${UUID}/photo/$`)],
  protectedPrefixes: ["/account", "/guardian", "/candidate", "/family", "/brokers", "/support"],
  loginPath: "/login",
  homePath: "/account",
};
