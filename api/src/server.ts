/** Entry point for Hostinger's Node.js hosting (and `npm start`). */
import { assertProductionConfig, config } from "./config.js";
import { createServer } from "./routes.js";

assertProductionConfig();
const app = createServer();
await app.listen({ port: config.port, host: process.env.HOST ?? "0.0.0.0" });
