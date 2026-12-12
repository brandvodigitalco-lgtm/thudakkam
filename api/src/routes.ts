import type { FastifyInstance } from "fastify";

import { addMethodNotAllowed, buildApp } from "./app.js";
import { registerAuth } from "./modules/auth.js";
import { registerAccount } from "./modules/account.js";
import { registerAccountExport } from "./modules/accountExport.js";
import { registerAdminProfiles } from "./modules/adminProfiles.js";
import { registerAdminCore } from "./modules/adminCore.js";
import { registerAdminBilling } from "./modules/adminBilling.js";
import { registerAdminPlatform } from "./modules/adminPlatform.js";
import { registerBilling } from "./modules/billing.js";
import { registerAdminUsers } from "./modules/adminUsers.js";
import { registerAuthConfig } from "./modules/authConfig.js";
import { registerCandidate } from "./modules/candidate.js";
import { registerBrokers } from "./modules/brokers.js";
import { registerDiscovery } from "./modules/discovery.js";
import { registerFamily } from "./modules/family.js";
import { registerGuardians } from "./modules/guardians.js";
import { registerInterests } from "./modules/interests.js";
import { registerMatchmaking } from "./modules/matchmaking.js";
import { registerMessaging } from "./modules/messaging.js";
import { registerModeration } from "./modules/moderation.js";
import { registerNotifications } from "./modules/notifications.js";
import { registerReference } from "./modules/reference.js";
import { registerSuccessStories } from "./modules/successStories.js";
import { registerSupport } from "./modules/support.js";
import { registerVerification } from "./modules/verification.js";

/** The full API. Each module adds its endpoints here as it is ported from the Django backend. */
export function createServer(): FastifyInstance {
  const app = buildApp();
  registerAuthConfig(app);
  registerAuth(app);
  registerAccount(app);
  registerAccountExport(app);
  registerReference(app);
  registerCandidate(app);
  registerDiscovery(app);
  registerInterests(app);
  registerMatchmaking(app);
  registerMessaging(app);
  registerNotifications(app);
  registerGuardians(app);
  registerFamily(app);
  registerBrokers(app);
  registerVerification(app);
  registerModeration(app);
  registerSupport(app);
  registerSuccessStories(app);
  registerAdminProfiles(app);
  registerAdminUsers(app);
  registerAdminCore(app);
  registerAdminPlatform(app);
  registerAdminBilling(app);
  registerBilling(app);
  addMethodNotAllowed(app);
  return app;
}
