/** Entry point for Hostinger's Node.js hosting (and `npm start`). */
import { assertProductionConfig, config } from "./config.js";
import { migrate } from "./db/migrate.js";
import { pool } from "./db/pool.js";
import { drainDeliveryQueue } from "./notifications/delivery.js";
import { createServer } from "./routes.js";

// No top-level await: Hostinger's LiteSpeed runner (lsnode.js) loads this file with require(),
// which Node refuses for ES modules that use top-level await (ERR_REQUIRE_ASYNC_MODULE).
async function main(): Promise<void> {
  assertProductionConfig();

  // Hostinger web hosting cannot run commands after a deploy, so the app applies pending database
  // migrations itself before it accepts requests (an advisory lock keeps two starts from racing).
  if (process.env.MIGRATE_ON_START === "true") {
    const client = await pool.connect();
    try {
      await migrate(client, (line) => console.log(`migrate: ${line}`));
    } finally {
      client.release();
    }
  }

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
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? `${error.name}: ${error.message}` : "API failed to start");
  process.exit(1);
});
