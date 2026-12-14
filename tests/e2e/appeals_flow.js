#!/usr/bin/env node
/* Profile pause/resume and appeals, end to end, against a running LOCAL stack.
 *
 * Synthetic data only. Prerequisites as in TESTING.md §5: backend in development with
 * SMS_PROVIDER=console, `seed_dev_data` run with DEV_SEED_PASSWORD, the portal on PORTAL_URL.
 * The script gives the synthetic candidate +91 90000 00001 a "warning" through the backend's own
 * moderation service (run with `manage.py shell` in backend/, using the same environment as the
 * backend), then drives the portal in English and Malayalam.
 *
 *   DEV_SEED_PASSWORD='…' node tests/e2e/appeals_flow.js
 */
const { spawnSync } = require("node:child_process");
const path = require("node:path");
const { chromium } = require("playwright");
const { fillSignInId } = require("./signin");

const PORTAL = process.env.PORTAL_URL || "http://localhost:3001";
const PASSWORD = process.env.DEV_SEED_PASSWORD;
const CANDIDATE = "+919000000001";
if (!PASSWORD) {
  console.error("Set DEV_SEED_PASSWORD (the synthetic seed password).");
  process.exit(2);
}

let failures = 0;
function check(name, ok) {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}`);
  if (!ok) failures += 1;
}

function giveWarning() {
  const code = `
from authentication.models import User
from moderation import services
target = User.objects.get(phone="${CANDIDATE}")
actor = User.objects.get(phone="+919000000005")
a = services.take_action(target_id=target.pk, action="warning", reason="E2E synthetic warning", actor=actor, actor_role="moderator")
from candidates import services as profiles
p = target.candidate_profile
if p.status == "paused":  # left paused by an interrupted earlier run
    profiles.resume_profile(p, actor=target)
print(a.pk)
`;
  const r = spawnSync("python", ["manage.py", "shell", "-c", code], { cwd: path.join(__dirname, "..", "..", "backend"), encoding: "utf8" });
  if (r.status !== 0) throw new Error(`could not create the synthetic warning:\n${r.stderr}`);
}

async function devCode(page, urlPart, trigger) {
  const [resp] = await Promise.all([page.waitForResponse((r) => r.url().includes(urlPart) && r.request().method() === "POST"), trigger()]);
  const code = (await resp.json()).data?.dev_code;
  if (!code) throw new Error("no dev_code from " + urlPart);
  return code;
}

async function signIn(page) {
  await page.goto(`${PORTAL}/en/login`);
  await fillSignInId(page, CANDIDATE.slice(3));
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  const code = await devCode(page, "/api/auth/login", () => page.getByRole("button", { name: "Continue" }).click());
  await page.getByLabel("Verification code").fill(code);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL(/\/(en\/)?(account|candidate\/profile)/, { timeout: 15000 });
}

(async () => {
  giveWarning();
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  try {
    await signIn(page);

    // Pause / resume
    await page.goto(`${PORTAL}/en/candidate/profile`);
    await page.getByRole("heading", { name: "Who can see your profile" }).waitFor();
    check("visibility card shown for an approved profile", true);
    await page.getByRole("button", { name: "Pause my profile" }).click();
    check("pause asks for confirmation", await page.getByText("Pause your profile?").isVisible());
    const [pause] = await Promise.all([
      page.waitForResponse((r) => r.url().includes("/candidate/profile/pause") && r.request().method() === "POST"),
      page.getByRole("button", { name: "Pause profile" }).click(),
    ]);
    check("pause accepted by the backend", pause.status() === 200);
    await page.getByRole("button", { name: "Show my profile again" }).waitFor();
    check("profile shows as paused", await page.getByRole("button", { name: "Show my profile again" }).isVisible());

    await page.goto(`${PORTAL}/en/candidate/discover`);
    await page.getByText(/Your profile is paused/).first().waitFor({ timeout: 10000 });
    check("discovery explains the profile is paused", true);

    await page.goto(`${PORTAL}/en/candidate/profile`);
    const [resume] = await Promise.all([
      page.waitForResponse((r) => r.url().includes("/candidate/profile/resume") && r.request().method() === "POST"),
      page.getByRole("button", { name: "Show my profile again" }).click(),
    ]);
    check("resume accepted by the backend", resume.status() === 200);
    await page.getByRole("button", { name: "Pause my profile" }).waitFor();

    // Restrictions and appeals
    await page.goto(`${PORTAL}/en/account/appeals`);
    await page.getByRole("heading", { name: "Account limits and appeals" }).waitFor();
    const item = page.locator("li").filter({ hasText: "Warning" }).filter({ has: page.getByRole("button", { name: "Appeal" }) }).first();
    await item.waitFor({ timeout: 10000 });
    check("new warning listed and can be appealed", await item.isVisible());
    check("internal reason never shown", !(await page.getByText("E2E synthetic warning").isVisible()));
    await item.getByRole("button", { name: "Appeal" }).click();
    await page.getByLabel("Why should we review this decision?").fill("short");
    await page.getByRole("button", { name: "Send appeal" }).click();
    check("short statement refused in the browser", await page.getByText("Please write at least 20 characters.").isVisible());
    await page.getByLabel("Why should we review this decision?").fill("This warning was meant for a different synthetic member.");
    const [sent] = await Promise.all([
      page.waitForResponse((r) => r.url().includes("/account/appeals") && r.request().method() === "POST"),
      page.getByRole("button", { name: "Send appeal" }).click(),
    ]);
    check("appeal accepted by the backend", sent.status() === 201);
    await page.getByText("This warning was meant for a different synthetic member.").first().waitFor();
    check("appeal appears under Your appeals as under review", await page.getByText("Under review").first().isVisible());

    // Malayalam
    await page.goto(`${PORTAL}/ml/account/appeals`);
    await page.getByRole("heading", { name: "നിയന്ത്രണങ്ങളും അപ്പീലുകളും" }).waitFor();
    check("Malayalam page renders", await page.getByText("നിങ്ങളുടെ അപ്പീലുകൾ").isVisible());
    const width = await page.evaluate(() => document.documentElement.scrollWidth);
    check("no horizontal scroll at 390 px", width <= 390);
  } catch (err) {
    console.error(err);
    failures += 1;
  } finally {
    await browser.close();
  }
  console.log(failures ? `${failures} check(s) failed` : "All checks passed");
  process.exit(failures ? 1 : 0);
})();
