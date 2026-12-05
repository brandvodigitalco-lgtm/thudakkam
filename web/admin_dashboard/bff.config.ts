import type { BffConfig } from "@thudakkam/shared/server/config";

export const bff: BffConfig = {
  app: "admin",
  workspaces: ["admin"],
  accountTypes: [],
  supportsMfa: true,
  proxyAllow: ["admin/", "auth/me/"],
  protectedPrefixes: ["/dashboard", "/users", "/brokers", "/plans", "/audit", "/reference", "/translations", "/cms", "/settings"],
  loginPath: "/login",
  homePath: "/dashboard",
};
