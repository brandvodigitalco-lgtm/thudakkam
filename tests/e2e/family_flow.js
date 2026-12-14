// Phase 3 end-to-end test: guardian ⇄ candidate consent flow through the portal (port 3001).
// Synthetic data only (seed_dev_data users and profiles). Same prerequisites as web_smoke.js;
// run seed_dev_data with DEV_SEED_PASSWORD first. The script cleans up its own previous runs
// (ends old family links, cancels invitations, withdraws interests) so it can be re-run.
const { chromium } = require("playwright");
const { fillSignInId } = require("./signin");
const fs = require("fs");
const os = require("os");
const path = require("path");

const OUT = process.env.E2E_OUT || path.join(os.tmpdir(), "thudakkam-e2e");
fs.mkdirSync(OUT, { recursive: true });
const PORTAL = process.env.PORTAL_URL || "http://localhost:3001";
const SEED_PASSWORD = process.env.DEV_SEED_PASSWORD;
if (!SEED_PASSWORD) throw new Error("Set DEV_SEED_PASSWORD to the password used for seed_dev_data.");

const results = [];
const check = (name, ok, extra = "") => results.push(`${ok ? "PASS" : "FAIL"} ${name} ${extra}`);
const visible = (locator) => locator.first().waitFor({ timeout: 10000 }).then(() => true, () => false);
const shot = (page, name) => page.screenshot({ path: path.join(OUT, `family-${name}.png`), fullPage: true });

async function signIn(page, identifier) {
  await page.goto(`${PORTAL}/en/login`);
  await fillSignInId(page, identifier);
  await page.getByLabel("Password", { exact: true }).fill(SEED_PASSWORD);
  const [resp] = await Promise.all([
    page.waitForResponse((r) => r.url().includes("/api/auth/login") && r.request().method() === "POST"),
    page.getByRole("button", { name: "Continue" }).click(),
  ]);
  const code = (await resp.json()).data?.dev_code;
  if (!code) throw new Error("no dev_code");
  await page.getByLabel("Verification code").fill(code);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL(/\/(en\/)?(account|candidate\/profile)/);
}

/** Click and wait for the BFF call to finish; returns the response status. */
async function act(page, urlPart, click) {
  const [resp] = await Promise.all([
    page.waitForResponse((r) => r.url().includes(urlPart) && r.request().method() !== "GET"),
    click(),
  ]);
  return resp.status();
}

/** Repeat an action until no matching button is left, waiting for the list to refresh each time. */
async function drain(page, button, run) {
  for (let n = await button.count(); n > 0; n = await button.count()) {
    await run();
    for (let i = 0; i < 50 && (await button.count()) >= n; i++) await page.waitForTimeout(200);
  }
}

async function settle(page) {
  await page.waitForLoadState("networkidle").catch(() => undefined);
}

(async () => {
  const browser = await chromium.launch();
  const cand = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  const guard = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  try {
    await signIn(cand, "candidate.one@example.test");
    await signIn(guard, "guardian@example.test");
    check("both users signed in", true);

    // ---- clean up earlier runs
    await cand.goto(`${PORTAL}/en/candidate/family`);
    await settle(cand);
    await drain(cand, cand.getByRole("button", { name: "Choose what they can do" }), async () => {
      await cand.getByRole("button", { name: "Choose what they can do" }).first().click();
      await cand.getByRole("button", { name: "Remove", exact: true }).click();
      await act(cand, "/revoke", () => cand.getByRole("button", { name: "Yes, remove" }).click());
    });
    for (const box of ["Waiting for your OK", "Sent"]) {
      await cand.goto(`${PORTAL}/en/candidate/interests`);
      await cand.getByRole("tab", { name: box }).click();
      await settle(cand);
      const label = box === "Sent" ? "Withdraw" : "Discard";
      await drain(cand, cand.getByRole("button", { name: label }), () =>
        act(cand, "/api/backend/candidate/interests/", () => cand.getByRole("button", { name: label }).first().click()),
      );
    }
    await guard.goto(`${PORTAL}/en/guardian/invitations`);
    await settle(guard);
    await drain(guard, guard.getByRole("button", { name: "Cancel invitation" }), () =>
      act(guard, "/cancel", () => guard.getByRole("button", { name: "Cancel invitation" }).first().click()),
    );

    // ---- P3-04 dashboard entry from the account page
    await guard.goto(`${PORTAL}/en/account`);
    await guard.getByRole("link", { name: /Family space/ }).click();
    await guard.waitForURL(/\/en\/guardian$/);
    check("guardian dashboard opens", await guard.getByRole("heading", { name: /Hello, Sreedevi/ }).isVisible());
    await shot(guard, "01-guardian-overview");

    // ---- P3-02 invitation by mobile number
    await guard.goto(`${PORTAL}/en/guardian/invitations`);
    await guard.getByLabel("Mobile number", { exact: true }).first().fill("9000000001");
    await guard.getByLabel("Your relationship to them").selectOption("mother");
    const sent = await act(guard, "/api/backend/guardians/invitations", () => guard.getByRole("button", { name: "Send invitation" }).click());
    check("invitation sent", sent === 201, `status=${sent}`);
    await settle(guard);
    check("invitation list shows masked contact only", (await guard.locator("main").innerText()).includes("•") && !(await guard.locator("main").innerText()).includes("9000000001"));
    await shot(guard, "02-invitations");

    // ---- candidate accepts: zero scopes
    await cand.goto(`${PORTAL}/en/candidate/family`);
    await settle(cand);
    check("candidate sees invitation", await cand.getByText(/Sreedevi Guardian \(Mother\) would like to help/).isVisible());
    await shot(cand, "03-candidate-invitation");
    const accepted = await act(cand, "/accept", () => cand.getByRole("button", { name: "Accept", exact: true }).click());
    check("candidate accepts invitation", accepted === 201, `status=${accepted}`);
    await settle(cand);
    check("acceptance grants no permissions", await visible(cand.getByText(/You haven't given any permissions yet/)));

    // ---- guardian: linked but locked
    await guard.goto(`${PORTAL}/en/guardian/candidates`);
    await guard.getByRole("link", { name: /Open/ }).first().click();
    await guard.waitForURL(/\/guardian\/candidates\/[0-9a-f-]{36}/);
    const workspaceUrl = guard.url().split("?")[0];
    await guard.getByRole("tab", { name: /^Profile/ }).click();
    check("profile tab locked without scope", await guard.getByText("Not permitted", { exact: true }).isVisible());
    await shot(guard, "04-locked");

    // ---- P3-03 candidate grants scopes (dependencies auto-ticked)
    await cand.getByRole("button", { name: "Choose what they can do" }).click();
    await cand.getByLabel("Edit profile").check();
    check("granting edit_profile also ticks view_profile", await cand.getByLabel("See the profile").isChecked());
    for (const scope of ["Search for matches", "Suggest people", "Manage shortlist", "Get interests ready", "See how interests are going", "Family notes"]) {
      await cand.getByLabel(scope, { exact: true }).check();
    }
    await cand.getByLabel("Horoscope").uncheck();
    const saved = await act(cand, "/permissions", () => cand.getByRole("button", { name: "Save", exact: true }).click());
    check("permissions saved", saved === 200, `status=${saved}`);
    await shot(cand, "05-permissions");

    // ---- P3-05 profile assistance
    await guard.goto(`${workspaceUrl}?tab=profile`);
    await settle(guard);
    const identity = guard.locator("section, div").filter({ has: guard.getByRole("heading", { name: "Basic details" }) }).last();
    check("identity section is suggestion-only", (await identity.getByRole("button", { name: "Edit" }).count()) === 0);
    const horoscope = guard.locator("section, div").filter({ has: guard.getByRole("heading", { name: "Horoscope" }) }).last();
    check("ungranted section not editable", (await horoscope.getByRole("button", { name: "Edit" }).count()) === 0);
    const personal = guard.locator("section, div").filter({ has: guard.getByRole("heading", { name: "Personal" }) }).last();
    await personal.getByRole("button", { name: "Edit" }).click();
    const height = guard.getByLabel(/Height \(cm\)/);
    await height.fill((await height.inputValue()) === "161" ? "162" : "161"); // always a real change on re-runs
    const edited = await act(guard, "/profile", () => guard.getByRole("button", { name: "Save" }).click());
    check("guardian edits granted section", edited === 200, `status=${edited}`);
    await settle(guard);
    await identity.getByRole("button", { name: "Suggest a change" }).click();
    const displayName = guard.getByLabel("Name shown on your profile");
    await displayName.fill((await displayName.inputValue()) === "Anu K." ? "Anu C." : "Anu K.");
    const suggested = await act(guard, "/suggestions", () => guard.getByRole("button", { name: "Send suggestion" }).click());
    check("guardian suggests identity change", suggested === 201, `status=${suggested}`);
    // A direct identity edit is refused by the API even if attempted.
    const forced = await guard.evaluate(async (url) => {
      const csrf = document.cookie.split("; ").find((c) => c.startsWith("th-portal-csrf="))?.split("=")[1] ?? "";
      const r = await fetch(url, { method: "PATCH", headers: { "content-type": "application/json", "x-csrf-token": csrf }, body: JSON.stringify({ display_name: "X" }) });
      return [r.status, (await r.json()).error?.code];
    }, `/api/backend/guardians/candidates/${workspaceUrl.split("/").pop()}/profile`);
    check("direct identity edit refused", forced[0] === 403 && forced[1] === "suggestion_only", JSON.stringify(forced));
    await shot(guard, "06-profile");

    await cand.goto(`${PORTAL}/en/candidate/family/suggestions`);
    await settle(cand);
    const acc = await act(cand, "/accept", () => cand.getByRole("button", { name: "Accept change" }).first().click());
    check("candidate accepts suggestion", acc === 200, `status=${acc}`);
    await cand.goto(`${PORTAL}/en/candidate/history`);
    await settle(cand);
    const history = await cand.locator("main").innerText();
    check("history records guardian edit", history.includes("Height (cm)") && history.includes("Sreedevi Guardian"));
    await shot(cand, "07-history");

    // ---- P3-06/07/08 discovery, suggestion, shortlist, prepared interest
    await guard.goto(`${workspaceUrl}?tab=discovery`);
    await settle(guard);
    const card = guard.locator("article").filter({ hasText: "Arjun" }).first();
    check("discovery shows mutually eligible profile", await card.isVisible());
    // The shortlist belongs to the candidate and outlives family links, so an earlier run may have added Arjun.
    if (await card.getByRole("button", { name: "Add to shortlist" }).count()) {
      await act(guard, "/shortlist", () => card.getByRole("button", { name: "Add to shortlist" }).click());
      await settle(guard);
    }
    check("profile is on the shared shortlist", await visible(guard.locator("article").filter({ hasText: "Arjun" }).getByText("Shortlisted")));
    await card.getByRole("button", { name: "Suggest to candidate" }).click();
    const sg = await act(guard, "/match-suggestions", () => guard.getByRole("dialog").getByRole("button", { name: "Send suggestion" }).click());
    check("match suggested", sg === 201, `status=${sg}`);
    await settle(guard);
    const prep = await act(guard, "/interests", () => guard.locator("article").filter({ hasText: "Arjun" }).first().getByRole("button", { name: "Prepare interest" }).click());
    check("interest prepared (waits for candidate)", prep === 201, `status=${prep}`);
    await shot(guard, "08-discovery");

    await cand.goto(`${PORTAL}/en/candidate/interests`);
    await settle(cand);
    check("prepared interest awaits candidate", await cand.getByText("Prepared by family").first().isVisible());
    const ap = await act(cand, "/approve", () => cand.getByRole("button", { name: "Approve and send" }).first().click());
    check("candidate approves prepared interest", ap === 200, `status=${ap}`);
    await shot(cand, "09-interests");

    await guard.goto(`${workspaceUrl}?tab=interests`);
    await settle(guard);
    const interestsText = await guard.locator("main").innerText();
    check("guardian sees status only", interestsText.includes("Sent") && !/accept/i.test(await guard.locator("main button").allInnerTexts().then((t) => t.join(" "))));

    // ---- P3-09 notifications + ML
    await guard.goto(`${PORTAL}/ml/guardian/notifications`);
    await settle(guard);
    const ml = await guard.locator("body").innerText();
    check("Malayalam guardian UI", ml.includes("കുടുംബത്തിന്റെ പേജ്") && ml.includes("അറിയിപ്പുകൾ"));
    await shot(guard, "10-ml-notifications");

    // ---- mobile layout
    await guard.setViewportSize({ width: 390, height: 844 });
    await guard.goto(`${workspaceUrl}?tab=overview`);
    await settle(guard);
    const overflow = await guard.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    const wide = overflow > 1 ? await guard.evaluate(() => [...document.querySelectorAll("body *")].filter((e) => { if (e.getBoundingClientRect().right <= window.innerWidth + 1) return false; for (let a = e.parentElement; a; a = a.parentElement) { if (/(auto|scroll|hidden)/.test(getComputedStyle(a).overflowX)) return false; } return true; }).slice(0, 4).map((e) => `${e.tagName}.${String(e.className).slice(0, 40)} "${(e.textContent || "").trim().slice(0, 30)}"`).join(" | ")) : "";
    check("no horizontal scroll at 390px", overflow <= 1, `overflow=${overflow} ${wide}`);
    await shot(guard, "11-mobile");
    await guard.setViewportSize({ width: 1280, height: 900 });

    // ---- revocation is immediate
    await cand.goto(`${PORTAL}/en/candidate/family`);
    await settle(cand);
    await cand.getByRole("button", { name: "Choose what they can do" }).click();
    await cand.getByRole("button", { name: "Remove", exact: true }).click();
    const rv = await act(cand, "/revoke", () => cand.getByRole("button", { name: "Yes, remove" }).click());
    check("candidate ends link", rv === 200, `status=${rv}`);
    await guard.goto(`${workspaceUrl}?tab=profile`);
    await settle(guard);
    check("guardian loses access immediately", await guard.getByText(/no longer active/).isVisible());
    await shot(guard, "12-revoked");
  } catch (error) {
    check("unexpected error", false, String(error).split("\n")[0]);
    await shot(guard, "zz-guardian-error").catch(() => undefined);
    await shot(cand, "zz-candidate-error").catch(() => undefined);
  } finally {
    await browser.close();
  }
  console.log(results.join("\n"));
  const failed = results.filter((r) => r.startsWith("FAIL")).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
})();
