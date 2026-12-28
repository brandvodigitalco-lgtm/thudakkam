// End-to-end test of the photo-first Discover page on the member portal (port 3001). Synthetic
// data only: signs in as the seed_dev_data candidate (+919000000001) with DEV_SEED_PASSWORD.
//
// home → recommendations first → verified badge only where the API says so → arrow keys to search →
// open a profile → recently viewed → Malayalam → 390px.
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
const ME = { phone: "+919000000001" };

const results = [];
const check = (name, ok, extra = "") => results.push(`${ok ? "PASS" : "FAIL"} ${name} ${extra}`);
const visible = (locator, timeout = 10000) => locator.first().waitFor({ timeout }).then(() => true, () => false);
const shot = (page, name) => page.screenshot({ path: path.join(OUT, `discover-${name}.png`), fullPage: true });

async function devCode(page, urlPart, trigger) {
  const [resp] = await Promise.all([page.waitForResponse((r) => r.url().includes(urlPart) && r.request().method() === "POST"), trigger()]);
  const code = (await resp.json()).data?.dev_code;
  if (!code) throw new Error("no dev_code from " + urlPart);
  return code;
}

async function signIn(page, base, identifier, password, landing) {
  await page.goto(`${base}/en/login`);
  await fillSignInId(page, identifier);
  await page.getByLabel("Password", { exact: true }).fill(password);
  const code = await devCode(page, "/api/auth/login", () => page.getByRole("button", { name: "Continue" }).click());
  await page.getByLabel("Verification code").fill(code);
  await page.getByRole("button", { name: "Sign in" }).click();
  if (landing) await page.waitForURL(landing, { timeout: 15000 });
}

/** Click and wait for the BFF call to finish; returns the response status. */
async function act(page, urlPart, click) {
  const [resp] = await Promise.all([page.waitForResponse((r) => r.url().includes(urlPart) && r.request().method() !== "GET"), click()]);
  return resp.status();
}


const settle = (page) => page.waitForLoadState("networkidle").catch(() => undefined);

(async () => {
  const browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  try {
    await signIn(page, PORTAL, ME.phone, SEED_PASSWORD, /\/en\/(account|candidate)/);
    await page.goto(`${PORTAL}/en/candidate/home`);
    await settle(page);
    check("home greets the member by display name", await visible(page.getByRole("heading", { level: 1 })));
    check("home shows the recommendations rail", await visible(page.getByRole("heading", { level: 2, name: "For you", exact: true })));
    await shot(page, "00-home");
    const [rec] = await Promise.all([
      page.waitForResponse((r) => r.url().includes("/api/backend/candidate/recommendations")),
      page.goto(`${PORTAL}/en/candidate/discover`),
    ]);
    await settle(page);
    const recJson = await rec.json();
    check("recommendations requested first", rec.status() === 200, `(${rec.status()})`);
    check("recommended tab selected", (await page.getByRole("tab", { name: "For you" }).getAttribute("aria-selected")) === "true");
    const cards = page.locator("article");
    const n = recJson.data.length;
    check("one photo card per recommendation", (await cards.count()) === n, `(${n})`);
    const verifiedFromApi = recJson.data.filter((c) => c.verified?.identity || (c.reasons || []).includes("identity_verified")).length;
    check("verified badge only where the backend said so", (await page.locator("article").getByText("ID verified", { exact: true }).count()) === verifiedFromApi, `(${verifiedFromApi})`);
    check("no numeric score shown", !(await page.locator("main").innerText()).match(/score/i));
    await shot(page, "01-recommended");

    // keyboard: arrow keys move between tabs
    await page.getByRole("tab", { name: "For you" }).focus();
    await page.keyboard.press("ArrowRight");
    check("arrow key opens the next section", (await page.getByRole("tab", { name: "Mutual matches" }).getAttribute("aria-selected")) === "true");

    // the search page: quick and advanced filters, results as photo cards
    await Promise.all([page.waitForResponse((r) => r.url().includes("/api/backend/candidate/search")), page.goto(`${PORTAL}/en/candidate/search`)]);
    await settle(page);
    check("search shows the filters", await visible(page.getByRole("button", { name: "Search", exact: true })));
    await page.getByRole("button", { name: "More filters" }).click();
    check("advanced filters grouped", await visible(page.getByText("Education and work", { exact: true })));
    check("result count shown", await visible(page.getByText(/profiles? found/)));
    check("search results as photo cards", (await cards.count()) > 0);
    await shot(page, "02-search");

    // open a profile, then it appears under recently viewed
    const first = cards.first();
    const name = (await first.locator("h3").innerText()).split(",")[0].trim();
    await first.locator("h3 a").click();
    await page.waitForURL(/\/candidate\/profiles\//);
    await settle(page);
    check("profile opens from the card", true);
    await page.goto(`${PORTAL}/en/candidate/discover`);
    await page.getByRole("tab", { name: "Viewed by you" }).click();
    await settle(page);
    check("opened profile listed under recently viewed", await visible(page.locator("article").filter({ hasText: name })));

    // Malayalam and phone width
    await page.goto(`${PORTAL}/ml/candidate/discover`);
    await settle(page);
    check("Malayalam tabs translated", !(await page.locator("main").innerText()).includes("me.discover"));
    await shot(page, "03-ml");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${PORTAL}/en/candidate/discover`);
    await settle(page);
    const wide = await page.evaluate(() => [...document.querySelectorAll("main *")].filter((e) => e.getBoundingClientRect().right > 391).slice(0, 4).map((e) => `${e.tagName}.${String(e.className).slice(0, 40)}`));
    check("discover fits 390px (main)", wide.length === 0, wide.join(" | "));
    const tabbar = page.getByRole("navigation", { name: "Quick links" });
    check("bottom tab bar on phones", await tabbar.isVisible());
    check("Discover is the current tab", (await tabbar.getByRole("link", { name: "Discover" }).getAttribute("aria-current")) === "page");
    await page.getByRole("button", { name: "Menu" }).click();
    check("menu opens as a slide-over", await visible(page.locator("#th-sidebar")));
    await page.keyboard.press("Escape");
    check("Escape closes the menu", (await page.locator("#th-sidebar").count()) === 0);
    await shot(page, "04-mobile");
  } catch (e) {
    check("unexpected error", false, e.message);
    await shot(page, "zz-error").catch(() => undefined);
  }
  check("no page errors", errors.length === 0, errors.join(" | "));
  await browser.close();
  console.log(results.join("\n"));
  process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
})();
