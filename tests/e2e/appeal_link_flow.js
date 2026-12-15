#!/usr/bin/env node
/* Signed appeal link for a suspended member, end to end, against a running LOCAL stack.
 * Synthetic data only. Needs the backend with the appeal-link routes, `seed_dev_data`, and the
 * portal on PORTAL_URL. The script suspends the synthetic candidate +91 90000 00002 through the
 * backend's own moderation service (`manage.py shell` in BACKEND_DIR, default backend/, with the
 * backend's environment), then opens the link the suspension notice would carry.
 *
 *   node tests/e2e/appeal_link_flow.js
 */
const { spawnSync } = require("node:child_process");
const path = require("node:path");
const { chromium } = require("playwright");

const PORTAL = process.env.PORTAL_URL || "http://localhost:3001";
const BACKEND_DIR = process.env.BACKEND_DIR || path.join(__dirname, "..", "..", "backend");

let failures = 0;
function check(name, ok) {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}`);
  if (!ok) failures += 1;
}

function suspendAndLink() {
  const code = `
from authentication.models import User
from moderation import services, appeal_links
target = User.objects.get(phone="+919000000002")
actor = User.objects.get(phone="+919000000005")
a = services.take_action(target_id=target.pk, action="temporary_suspension", days=7, reason="E2E synthetic suspension", actor=actor, actor_role="moderator")
print("TOKEN=" + appeal_links.make_token(a))
`;
  const r = spawnSync("python", ["manage.py", "shell", "-c", code], { cwd: BACKEND_DIR, encoding: "utf8" });
  const m = /TOKEN=(\S+)/.exec(r.stdout || "");
  if (r.status !== 0 || !m) throw new Error(`could not create the synthetic suspension:\n${r.stderr}`);
  return m[1];
}

function lift() {
  const code = `
from authentication.models import User
from moderation.models import ModerationAction
from moderation import services
actor = User.objects.get(phone="+919000000005")
for a in ModerationAction.objects.filter(target_user__phone="+919000000002", lifted_at__isnull=True):
    services.lift_action(a.pk, reason="E2E cleanup", actor=actor, actor_role="moderator")
`;
  spawnSync("python", ["manage.py", "shell", "-c", code], { cwd: BACKEND_DIR, encoding: "utf8" });
}

(async () => {
  const token = suspendAndLink();
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    const urls = [];
    page.on("request", (r) => urls.push(r.url()));
    await page.goto(`${PORTAL}/appeal?token=${encodeURIComponent(token)}`);
    await page.getByText("Temporary suspension").waitFor({ timeout: 15000 });
    check("suspension shown without signing in", true);
    check("token removed from the address bar", !page.url().includes("token="));
    check("internal reason never shown", !(await page.getByText("E2E synthetic suspension").isVisible()));
    const leaked = urls.filter((u) => u.includes(token.slice(0, 20)) && !u.includes("/appeal?token="));
    if (leaked.length) console.log("leaked:", leaked);
    check("token only in the link itself, never in other requests", leaked.length === 0);
    await page.getByLabel("Why should we review this decision?").fill("I did not send the messages that were reported.");
    const [resp] = await Promise.all([
      page.waitForResponse((r) => r.url().endsWith("/api/backend/appeal-link") && r.request().method() === "POST"),
      page.getByRole("button", { name: "Send appeal" }).click(),
    ]);
    check("appeal accepted by the backend", resp.status() === 201);
    check("confirmation shown", await page.getByText("Your appeal has been sent. We will email you the outcome.").isVisible());
    check("no horizontal scroll at 390 px", (await page.evaluate(() => document.documentElement.scrollWidth)) <= 390);

    const again = await browser.newPage();
    await again.goto(`${PORTAL}/ml/appeal?token=${encodeURIComponent(token)}`);
    await again.getByText("നിങ്ങളുടെ അപ്പീൽ അയച്ചു. തീരുമാനം ഇമെയിലിൽ അറിയിക്കും.").waitFor({ timeout: 15000 });
    check("reopened link shows the appeal was sent, in Malayalam", true);
    check("reopened link offers no second appeal", (await again.getByRole("button", { name: "അപ്പീൽ അയക്കൂ" }).count()) === 0);

    const bad = await browser.newPage();
    await bad.goto(`${PORTAL}/en/appeal?token=not-a-real-token`);
    await bad.getByText("This link cannot be used").waitFor({ timeout: 15000 });
    check("forged link refused", true);
  } catch (err) {
    console.error(err);
    failures += 1;
  } finally {
    await browser.close();
    lift();
  }
  console.log(failures ? `${failures} check(s) failed` : "All checks passed");
  process.exit(failures ? 1 : 0);
})();
