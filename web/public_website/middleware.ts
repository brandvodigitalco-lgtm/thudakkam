import { createMiddleware } from "@thudakkam/shared/server/middleware";

import { bff } from "./bff.config";

export const middleware = createMiddleware(bff);

export const config = {
  matcher: ["/((?!api/|_next/|favicon|brand/|robots.txt|sitemap.xml).*)"],
};
