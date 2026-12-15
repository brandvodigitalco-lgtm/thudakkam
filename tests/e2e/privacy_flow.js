// Phase 8 end-to-end test: self-service data export, accessibility basics and responsive layout
// on the member portal (3001), broker dashboard (3002), admin dashboard (3003) and public site
// (3000). Synthetic data only: the seed_dev_data accounts. Run after messaging_flow.js so Anu has
// a conversation with Arjun.
//
// export: step-up code → JSON file downloaded → contains Anu's own data and her own message,
// never Arjun's messages, contact details or secrets; Malayalam account page.
// accessibility: every visible form control has an accessible name; images have alt text;
// the sign-in form works with the keyboard alone; one <h1> per page; <html lang> matches.
// responsive: no horizontal scrolling at 390px on the main pages of every app.
const { chromium } = require("playwright");
const { fillSignInId } = require("./signin");
const fs = require("fs");
const os = require("os");
const path = require("path");

const OUT = process.env.E2E_OUT || path.join(os.tmpdir(), "thudakkam-e2e");
fs.mkdirSync(OUT, { recursive: true });
const PUBLIC = process.env.PUBLIC_URL || "http://localhost:3000";
const PORTAL = process.env.PORTAL_URL || "http://localhost:3001";
const BROKER = process.env.BROKER_URL || "http://localhost:3002";
const ADMIN = process.env.ADMIN_URL || "http://localhost:3003";
const SEED_PASSWORD = process.env.DEV_SEED_PASSWORD;
if (!SEED_PASSWORD) throw new Error("Set DEV_SEED_PASSWORD to the password used for seed_dev_data.");

const results = [];
const check = (name, ok, extra = "") => results.push(`${ok ? "PASS" : "FAIL"} ${name} ${extra}`);
const shot = (page, name) => page.screenshot({ path: path.join(OUT, `privacy-${name}.png`), fullPage: true });
const settle = (page) => page.waitForLoadState("networkidle").catch(() => undefined);

async function signIn(page, base, identifier, landing) {
  await page.goto(`${base}/en/login`);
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
  if (landing) await page.waitForURL(landing, { timeout: 15000 });
}

/** Accessibility basics that need no extra library. Returns a list of problems. */
async function a11yProblems(page) {
  return page.evaluate(() => {
    const problems = [];
    const shown = (el) => {
      const s = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      // checkVisibility also covers content inside a closed <details> menu.
      if (el.checkVisibility && !el.checkVisibility({ contentVisibilityAuto: true, visibilityProperty: true })) return false;
      return s.visibility !== "hidden" && s.display !== "none" && r.width > 0 && r.height > 0;
    };
    const name = (el) => {
      if (el.getAttribute("aria-label") || el.getAttribute("aria-labelledby") || el.title) return true;
      if (el.id && document.querySelector(`label[for="${CSS.escape(el.id)}"]`)) return true;
      if (el.closest("label")) return true;
      if (["BUTTON", "A"].includes(el.tagName)) return (el.innerText || "").trim().length > 0 || !!el.querySelector("img[alt]:not([alt=''])");
      return false;
    };
    for (const el of document.querySelectorAll("input:not([type=hidden]), select, textarea, button, a[href]")) {
      if (shown(el) && !name(el)) problems.push(`no accessible name: <${el.tagName.toLowerCase()} ${el.outerHTML.slice(0, 80)}>`);
    }
    for (const img of document.querySelectorAll("img")) {
      if (!img.hasAttribute("alt")) problems.push(`img without alt: ${img.src.slice(0, 60)}`);
    }
    const h1 = [...document.querySelectorAll("h1")].filter(shown).length;
    if (h1 !== 1) problems.push(`${h1} visible <h1> elements`);
    if (!document.documentElement.lang) problems.push("<html> has no lang");
    return problems;
  });
}

async function noHorizontalScroll(page) {
  return page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
}

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
  const anu = await ctx.newPage();
  try {
    // ---------------------------------------------------------------- keyboard-only sign-in
    await anu.goto(`${PORTAL}/en/login`);
    await settle(anu);
    const loginProblems = await a11yProblems(anu);
    check("portal login: labels, alt text, one h1, lang", loginProblems.length === 0, loginProblems.join("; "));
    await fillSignInId(anu, "x@example.test");
    await anu.getByRole("textbox", { name: "Email", exact: true }).fill("");
    await anu.getByRole("textbox", { name: "Email", exact: true }).focus();
    await anu.keyboard.type("candidate.one@example.test");
    await anu.keyboard.press("Tab");
    const passwordFocused = await anu.evaluate(() => document.activeElement?.getAttribute("type") === "password");
    check("Tab moves from identifier to password", passwordFocused);
    await anu.keyboard.type(SEED_PASSWORD);
    const [resp] = await Promise.all([
      anu.waitForResponse((r) => r.url().includes("/api/auth/login") && r.request().method() === "POST"),
      anu.keyboard.press("Enter"),
    ]);
    const code = (await resp.json()).data?.dev_code;
    check("Enter submits the sign-in form", resp.status() === 200 && !!code);
    await anu.getByLabel("Verification code").focus();
    await anu.keyboard.type(code);
    await anu.keyboard.press("Enter");
    await anu.waitForURL(/\/(en\/)?(account|candidate\/profile)/, { timeout: 15000 });
    check("keyboard-only sign-in reaches the account page", true);

    // ---------------------------------------------------------------- data export
    await settle(anu);
    const card = anu.locator("section, div").filter({ has: anu.getByRole("heading", { name: "Download my data" }) }).last();
    check("account page offers Download my data", await card.isVisible());
    const accountProblems = await a11yProblems(anu);
    check("account page: labels, alt text, one h1, lang", accountProblems.length === 0, accountProblems.join("; "));
    const [sent] = await Promise.all([
      anu.waitForResponse((r) => r.url().includes("/auth/send-otp") && r.request().method() === "POST"),
      card.getByRole("button", { name: "Text me a code" }).click(),
    ]);
    const stepUp = (await sent.json()).data?.dev_code;
    check("step-up code sent", sent.status() === 200 && !!stepUp);
    await card.getByLabel("Verification code").fill(stepUp);
    const [download] = await Promise.all([
      anu.waitForEvent("download", { timeout: 15000 }),
      card.getByRole("button", { name: "Download (JSON file)" }).click(),
    ]);
    const file = path.join(OUT, "privacy-export.json");
    await download.saveAs(file);
    const data = JSON.parse(fs.readFileSync(file, "utf8"));
    check("downloaded file is named for the member's data", /^thudakkam-my-data-\d{4}-\d{2}-\d{2}\.json$/.test(download.suggestedFilename()));
    check("export has the account and candidate profile", data.account?.email === "candidate.one@example.test" && !!data.candidate?.profile?.id);
    const sentBodies = (data.candidate?.messages_sent || []).map((m) => m.body);
    check("export has Anu's own messages", sentBodies.some((b) => b.includes("reply")), `${sentBodies.length} message(s)`);
    const text = JSON.stringify(data);
    check("export has none of Arjun's messages", !text.includes("Hello Anu, synthetic test"));
    check("export has no other member's contact details", !text.includes("candidate.two@example.test") && !text.includes("+919000000002"));
    check("export has no hashes, secrets or tokens", !/"[a-z_]*(hash|secret|encrypted|token)[a-z_]*"\s*:/i.test(text));
    await shot(anu, "account-export");

    // ---------------------------------------------------------------- Malayalam
    await anu.goto(`${PORTAL}/ml/account`);
    await settle(anu);
    check("Malayalam account page shows the export card", await anu.getByRole("heading", { name: "എന്റെ ഡാറ്റ ഡൗൺലോഡ് ചെയ്യൂ" }).isVisible());
    check("<html lang> is ml", (await anu.evaluate(() => document.documentElement.lang)) === "ml");
    await shot(anu, "account-ml");

    // ---------------------------------------------------------------- 390px layouts
    const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const p = await phone.newPage();
    for (const url of [`${PUBLIC}/en`, `${PUBLIC}/ml`, `${PORTAL}/en/login`, `${BROKER}/en/login`, `${ADMIN}/en/login`]) {
      await p.goto(url);
      await settle(p);
      check(`390px no horizontal scroll ${url.replace(/http:\/\/localhost:/, ":")}`, await noHorizontalScroll(p));
      const problems = await a11yProblems(p);
      check(`a11y basics ${url.replace(/http:\/\/localhost:/, ":")}`, problems.length === 0, problems.join("; "));
    }
    await signIn(p, PORTAL, "candidate.one@example.test", /\/(en\/)?(account|candidate\/profile)/);
    for (const route of ["account", "candidate/profile", "candidate/discover", "candidate/interests", "candidate/messages", "candidate/notifications", "candidate/subscription"]) {
      await p.goto(`${PORTAL}/en/${route}`);
      await settle(p);
      check(`390px portal /${route} no horizontal scroll`, await noHorizontalScroll(p));
    }
    await shot(p, "portal-390");
  } catch (err) {
    check("E2E ERROR", false, String(err).slice(0, 300));
    await shot(anu, "error").catch(() => undefined);
  } finally {
    await browser.close();
  }
  console.log(results.join("\n"));
  const failed = results.filter((r) => r.startsWith("FAIL")).length;
  console.log(`${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
})();
