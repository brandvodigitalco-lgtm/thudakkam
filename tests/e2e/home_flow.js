#!/usr/bin/env node
/* Public homepage end to end, against a running LOCAL stack (synthetic data only).
 * Prerequisites as in TESTING.md §5: backend in development with SMS_PROVIDER=console,
 * `seed_dev_data` run with DEV_SEED_PASSWORD, the public site on PUBLIC_URL and the portal on
 * PORTAL_URL. Checks the sections, both languages, phone and desktop layouts, the mobile menu,
 * and that the quick search survives sign-in and opens Discover with its filters.
 *
 *   DEV_SEED_PASSWORD='…' node tests/e2e/home_flow.js
 */
const { chromium } = require("playwright");
const { fillSignInId } = require("./signin");

const PUBLIC = process.env.PUBLIC_URL || "http://localhost:3000";
const PORTAL = process.env.PORTAL_URL || "http://localhost:3001";
const PASSWORD = process.env.DEV_SEED_PASSWORD;
const OUT = process.env.E2E_OUT || "/tmp";
if (!PASSWORD) {
  console.error("Set DEV_SEED_PASSWORD (the synthetic seed password).");
  process.exit(2);
}

let failures = 0;
function check(name, ok) {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}`);
  if (!ok) failures += 1;
}

(async () => {
  const browser = await chromium.launch();
  try {
    // Desktop, English
    const desk = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await desk.goto(`${PUBLIC}/en`, { waitUntil: "networkidle" });
    check("hero heading", await desk.getByRole("heading", { level: 1 }).isVisible());
    for (const name of ["Your first step starts here", "Getting started is simple", "Your privacy. Your choices. Always.", "Matchmaking that respects what matters to you", "Family can be part of the journey", "A few things you might want to know"]) {
      check(`section: ${name}`, await desk.getByRole("heading", { name }).isVisible());
    }
    check("religions loaded from the backend", (await desk.locator("#qs-religion option").count()) > 1);
    check("no profiles, counts or stories on the public page", (await desk.locator("img[src*='/photos/']").count()) === 0);
    await desk.getByText("Who can see my profile?").click();
    check("FAQ answer opens", await desk.getByText(/only signed-in members who match your preferences/).isVisible());
    check("hero promises", await desk.getByRole("list", { name: "Our promises" }).isVisible());
    // Language switch: visible in the desktop header, keeps the #section and query.
    await desk.goto(`${PUBLIC}/en?ref=e2e#faq`, { waitUntil: "networkidle" });
    const toMl = desk.locator("header").getByRole("link", { name: /^മലയാളം/ });
    check("desktop header shows the Malayalam switch", await toMl.isVisible());
    await toMl.hover();
    await Promise.all([desk.waitForURL(/\/ml\?ref=e2e#faq$/), toMl.click()]);
    check("switch keeps the query and #faq, html lang is ml", (await desk.getAttribute("html", "lang")) === "ml");
    await desk.goto(`${PUBLIC}/en`, { waitUntil: "networkidle" });
    await desk.getByText("Me, as a parent or guardian", { exact: true }).click();
    check("sign-up card: family note shown for a parent", await desk.getByText(/creates their own profile and then invites you/).isVisible());
    await Promise.all([desk.waitForURL(/\/en\/register\?for=family$/, { waitUntil: "commit" }), desk.getByRole("button", { name: "Create free account" }).click({ noWaitAfter: true })]);
    await desk.waitForLoadState("networkidle");
    // The account type is asked after the mobile number is verified: use a fresh synthetic number.
    await desk.getByLabel("Mobile number").fill(`98${String(Date.now()).slice(-8)}`);
    const [otp] = await Promise.all([
      desk.waitForResponse((r) => r.url().includes("/api/auth/send-otp") && r.request().method() === "POST"),
      desk.getByRole("button", { name: "Send code" }).click(),
    ]);
    await desk.getByLabel("Verification code").fill((await otp.json()).data?.dev_code ?? "");
    await desk.getByRole("button", { name: "Verify" }).click();
    await desk.getByRole("radio", { name: /A parent or guardian/ }).waitFor();
    check("sign-up card opens registration with the parent account type chosen", await desk.getByRole("radio", { name: /A parent or guardian/ }).isChecked());
    await desk.goto(`${PUBLIC}/en`, { waitUntil: "networkidle" });
    check("desktop: no horizontal scroll", (await desk.evaluate(() => document.documentElement.scrollWidth)) <= 1440);

    // Phone, Malayalam, mobile menu
    const phone = await browser.newPage({ viewport: { width: 360, height: 780 } });
    await phone.goto(`${PUBLIC}/ml`, { waitUntil: "networkidle" });
    check("Malayalam hero", await phone.getByRole("heading", { level: 1 }).isVisible());
    check("phone 360 px: no horizontal scroll", (await phone.evaluate(() => document.documentElement.scrollWidth)) <= 360);
    check("phone header shows the English switch", await phone.locator("header").getByRole("link", { name: /^English/ }).first().isVisible());
    await phone.getByRole("button", { name: "മെനു തുറക്കൂ" }).click();
    check("mobile menu opens", await phone.locator("#th-menu").getByRole("link", { name: "സംശയങ്ങൾ" }).isVisible());
    check("mobile menu has the language option", await phone.locator("#th-menu").getByRole("link", { name: /^English/ }).isVisible());
    await phone.screenshot({ path: `${OUT}/home-ml-menu.png` });

    // Quick search → sign in → Discover with filters
    await desk.selectOption("#qs-age-min", "21");
    await desk.selectOption("#qs-age-max", "40");
    await Promise.all([desk.waitForURL(/\/en\/login\?next=/, { waitUntil: "commit" }), desk.getByRole("button", { name: "Find matches" }).click({ noWaitAfter: true })]);
    await desk.getByRole("textbox", { name: "Mobile number", exact: true }).waitFor();
    const next = new URL(desk.url()).searchParams.get("next");
    check("signed-out search goes to sign-in and keeps the filters", next === "/en/candidate/discover?age_min=21&age_max=40");
    await fillSignInId(desk, "9000000001");
    await desk.getByLabel("Password", { exact: true }).fill(PASSWORD);
    const [resp] = await Promise.all([
      desk.waitForResponse((r) => r.url().includes("/api/auth/login") && r.request().method() === "POST"),
      desk.getByRole("button", { name: "Continue" }).click(),
    ]);
    const code = (await resp.json()).data?.dev_code;
    await desk.getByLabel("Verification code").fill(code);
    const [search] = await Promise.all([
      desk.waitForResponse((r) => r.url().includes("/api/backend/candidate/search"), { timeout: 20000 }),
      desk.getByRole("button", { name: "Sign in" }).click(),
    ]);
    const params = new URL(search.url()).searchParams;
    check("Search page searched with the homepage filters", params.get("age_min") === "21" && params.get("age_max") === "40");
    check("filters removed from the address bar after use", !desk.url().includes("age_min"));
    check("filters shown in the search form", (await desk.getByLabel("Minimum age").inputValue()) === "21");
  } catch (err) {
    console.error(err);
    failures += 1;
  } finally {
    await browser.close();
  }
  console.log(failures ? `${failures} check(s) failed` : "All checks passed");
  process.exit(failures ? 1 : 0);
})();
