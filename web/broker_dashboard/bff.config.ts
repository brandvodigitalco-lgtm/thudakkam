import type { BffConfig } from "@thudakkam/shared/server/config";

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

export const bff: BffConfig = {
  app: "broker",
  workspaces: ["broker"],
  accountTypes: ["broker_owner"],
  supportsMfa: false,
  proxyAllow: ["brokers/", "billing/", "reports/", "support/", "account/", "reference/", "notifications/", "auth/me/", "auth/config/", "auth/sessions/", "auth/send-otp/", "auth/password/", "auth/email/change/", "auth/logout-all/"],
  binaryPaths: [new RegExp(`^billing/invoices/${UUID}/download/$`)],
  protectedPrefixes: ["/dashboard"],
  loginPath: "/login",
  homePath: "/dashboard",
};
