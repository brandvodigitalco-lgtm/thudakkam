// Runs as the web workspace's `prepare` script, i.e. after `npm install`.
// Hostinger's Web App setup only offers a fixed list of build commands, so each
// Hostinger app sets THUDAKKAM_APP to the workspace it serves and this builds it.
// Without THUDAKKAM_APP (local installs, CI) it does nothing.
import { spawnSync } from "node:child_process";

const APPS = ["public_website", "individual_portal", "broker_dashboard", "admin_dashboard"];
const app = (process.env.THUDAKKAM_APP ?? "").trim();

if (!app) process.exit(0);
if (!APPS.includes(app)) {
  console.error(`THUDAKKAM_APP must be one of: ${APPS.join(", ")} (got "${app}").`);
  process.exit(1);
}
console.log(`Building ${app} for Hostinger...`);
const result = spawnSync("npm", ["run", "build", `--workspace=${app}`], { stdio: "inherit" });
process.exit(result.status ?? 1);
