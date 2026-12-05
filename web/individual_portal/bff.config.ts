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
  ],
  uploadPaths: [new RegExp(`^candidate/photos/$`), new RegExp(`^candidate/verification/$`), new RegExp(`^guardians/candidates/${UUID}/photos/$`)],
  binaryPaths: [new RegExp(`^photos/${UUID}/$`)],
  protectedPrefixes: ["/account", "/guardian", "/candidate", "/family", "/brokers", "/support"],
  loginPath: "/login",
  homePath: "/account",
};
