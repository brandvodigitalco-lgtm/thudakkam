// Production server for one Next.js app, for hosts that start a Node entry file instead of a
// command (Hostinger web hosting). Same behaviour as `next start`. Port: PORT, default 3000.
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";

import next from "next";

import { UP_PATH, keepAwake } from "./keep-awake.mjs";

export async function serve(appUrl) {
  const dir = fileURLToPath(new URL(".", appUrl));
  const port = Number(process.env.PORT || 3000);
  const app = next({ dev: false, dir });
  await app.prepare();
  const handle = app.getRequestHandler();
  createServer((req, res) => {
    if (req.url === UP_PATH) {
      res.writeHead(204, { "Cache-Control": "no-store" }).end();
      return;
    }
    handle(req, res);
  }).listen(port, () => {
    console.log(`Ready on port ${port} (${dir})`);
    keepAwake();
  });
}
