import { createProxyHandlers } from "@thudakkam/shared/server/proxy-handler";

import { bff } from "@/bff.config";

export const { GET, POST, PUT, PATCH, DELETE } = createProxyHandlers(bff);
