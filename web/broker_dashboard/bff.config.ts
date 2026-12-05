import type { BffConfig } from "@thudakkam/shared/server/config";

export const bff: BffConfig = {
  app: "broker",
  workspaces: ["broker"],
  accountTypes: ["broker_owner"],
  supportsMfa: false,
  proxyAllow: ["brokers/", "reports/", "support/", "account/", "reference/", "notifications/", "auth/me/", "auth/config/", "auth/sessions/", "auth/send-otp/", "auth/password/", "auth/email/change/", "auth/logout-all/"],
  protectedPrefixes: ["/dashboard"],
  loginPath: "/login",
  homePath: "/dashboard",
};
