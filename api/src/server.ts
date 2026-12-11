/** Entry point for Hostinger's Node.js hosting (and `npm start`). */
import { assertProductionConfig, config } from "./config.js";
import { drainDeliveryQueue } from "./notifications/delivery.js";
import { createServer } from "./routes.js";

assertProductionConfig();
const app = createServer();
await app.listen({ port: config.port, host: process.env.HOST ?? "0.0.0.0" });

// Send queued email/SMS/push within seconds while the app is running; the cron job
// (dist/jobs.js every-minute) covers the time the app is asleep or restarting.
let draining = false;
const timer = setInterval(() => {
  if (draining) return;
  draining = true;
  drainDeliveryQueue(20)
    .catch((error: unknown) => app.log.warn({ error: error instanceof Error ? error.constructor.name : "Error" }, "notification delivery run failed"))
    .finally(() => {
      draining = false;
    });
}, 5_000);
timer.unref();
