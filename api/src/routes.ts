import type { FastifyInstance } from "fastify";

import { addMethodNotAllowed, buildApp } from "./app.js";
import { registerAuth } from "./modules/auth.js";
import { registerAccount } from "./modules/account.js";
import { registerAuthConfig } from "./modules/authConfig.js";

/** The full API. Each module adds its endpoints here as it is ported from the Django backend. */
export function createServer(): FastifyInstance {
  const app = buildApp();
  registerAuthConfig(app);
  registerAuth(app);
  registerAccount(app);
  addMethodNotAllowed(app);
  return app;
}
