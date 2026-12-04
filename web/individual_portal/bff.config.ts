import type { BffConfig } from "@thudakkam/shared/server/config";

export const bff: BffConfig = {
  app: "portal",
  workspaces: ["candidate", "guardian"],
  accountTypes: ["candidate", "guardian"],
  supportsMfa: false,
  proxyAllow: ["auth/me/", "auth/config/", "auth/sessions/", "auth/send-otp/", "auth/password/", "auth/email/change/", "auth/logout-all/"],
  protectedPrefixes: ["/account"],
  loginPath: "/login",
  homePath: "/account",
};
