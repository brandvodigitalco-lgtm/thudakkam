import type { BffConfig } from "@thudakkam/shared/server/config";

/** The public website has no sign-in; middleware only handles the locale prefix. */
export const bff: BffConfig = {
  app: "public",
  workspaces: [],
  accountTypes: [],
  supportsMfa: false,
  proxyAllow: [],
  protectedPrefixes: [],
  loginPath: "/",
  homePath: "/",
};
