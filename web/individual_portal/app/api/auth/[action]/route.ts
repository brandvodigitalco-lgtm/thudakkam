import { createAuthHandlers } from "@thudakkam/shared/server/auth-handler";

import { bff } from "@/bff.config";

export const { GET, POST } = createAuthHandlers(bff);
