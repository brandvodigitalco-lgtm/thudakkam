// End-to-end test of the guided onboarding on the member portal (port 3001). Synthetic data only:
// it registers a throwaway candidate on every run. Needs the local stack in documentation/TESTING.md.
//
// register → lands on onboarding → about you saved with version → unchanged step advances without
// a PATCH → your life → who you're looking for → photo and send → notice on return → 390px.
const { chromium } = require("playwright");
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const zlib = require("zlib");

const OUT = process.env.E2E_OUT || path.join(os.tmpdir(), "thudakkam-e2e");
fs.mkdirSync(OUT, { recursive: true });
const PORTAL = process.env.PORTAL_URL || "http://localhost:3001";
const PASSWORD = "Synthetic-e2e-pass-" + crypto.randomBytes(4).toString("hex");

const results = [];
const check = (name, ok, extra = "") => results.push(`${ok ? "PASS" : "FAIL"} ${name} ${extra}`);
const visible = (locator, timeout = 10000) => locator.first().waitFor({ timeout }).then(() => true, () => false);
const shot = (page, name) => page.screenshot({ path: path.join(OUT, `onboarding-${name}.png`), fullPage: true });

/** A small valid PNG (synthetic, solid colour). */
function pngBytes(w = 64, h = 64) {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf) => {
    let c = 0xffffffff;
    for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(w * 3, 0)]);
  for (let x = 0; x < w; x++) row.set([30, 60, 160], 1 + x * 3);
  const raw = Buffer.concat(Array.from({ length: h }, () => row));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

async function devCode(page, urlPart, trigger) {
  const [resp] = await Promise.all([page.waitForResponse((r) => r.url().includes(urlPart) && r.request().method() === "POST"), trigger()]);
  const code = (await resp.json()).data?.dev_code;
  if (!code) throw new Error("no dev_code from " + urlPart);
  return code;
}

/** Click and wait for the BFF call to finish; returns the response status. */
async function act(page, urlPart, click) {
  const [resp] = await Promise.all([page.waitForResponse((r) => r.url().includes(urlPart) && r.request().method() !== "GET"), click()]);
  return resp.status();
}


const settle = (page) => page.waitForLoadState("networkidle").catch(() => undefined);
const next = (page) => page.getByRole("button", { name: "Save and continue" });
const stepHeading = (page, name) => page.getByRole("heading", { level: 2, name, exact: true });

(async () => {
  const browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const stamp = String(Date.now()).slice(-8);
  const phone = "96" + stamp;

  try {
    // ---- 1. a new candidate lands on the guided setup right after registering
    await page.goto(`${PORTAL}/en/register`);
    await page.getByLabel("Myself").check({ force: true });
    await page.getByLabel("Your name").fill("Synthetic Onboarding");
    await page.getByLabel("Mobile number").fill(phone);
    await page.getByLabel("Email", { exact: true }).fill(`onb${stamp}@example.test`);
    await page.getByLabel("Create a password").fill(PASSWORD);
    await page.getByLabel(/I'm 18 or older/).check();
    const regCode = await devCode(page, "/api/auth/send-otp", () => page.getByRole("button", { name: "Register free" }).click());
    await page.getByLabel("Verification code").fill(regCode);
    await page.getByRole("button", { name: "Confirm and continue" }).click();
    await page.waitForURL(/\/candidate\/onboarding/, { timeout: 15000 });
    check("register lands on guided setup", true);
    check("step 1 of 4 shown", await visible(page.getByText("Step 1 of 4")));
    await settle(page);
    await shot(page, "01-about");

    // ---- 2. step 1 says what is missing, then saves through the version-checked PATCH
    await page.getByLabel(/^Name shown on your profile/).fill(`Lekha ${stamp.slice(-4)}`);
    await next(page).click();
    check("missing details are named", await visible(page.getByText(/^Please fill in: Gender/)));
    await page.getByLabel(/^Gender/).selectOption("woman");
    await page.getByLabel(/^Date of birth/).fill("1997-05-20");
    await page.getByLabel(/^Marital status/).selectOption("never_married");
    await page.getByLabel(/^Height/).selectOption({ label: "5 ft 5 in (165 cm)" });
    const [patch] = await Promise.all([
      page.waitForResponse((r) => r.url().endsWith("/api/backend/candidate/profile") && r.request().method() === "PATCH"),
      next(page).click(),
    ]);
    check("about you saved (PATCH 200)", patch.status() === 200);
    check("PATCH carried the profile version", typeof patch.request().postDataJSON().version === "number");
    check("moved to the next step", await visible(stepHeading(page, "Your life")));
    check("focus moved to the step heading", await page.evaluate(() => document.activeElement?.tagName === "H2"));

    // ---- 3. an unchanged step advances without saving
    let patched = false;
    const watch = (r) => { if (r.method() === "PATCH") patched = true; };
    await page.getByRole("button", { name: "Back" }).click();
    await stepHeading(page, "About you").waitFor();
    page.on("request", watch);
    await next(page).click();
    check("unchanged step advances", await visible(stepHeading(page, "Your life")));
    check("unchanged step sent no PATCH", !patched);
    page.off("request", watch);

    // ---- 4. your life: location is required
    const country = page.getByLabel(/^Country/);
    await country.locator("option", { hasText: "India" }).first().waitFor({ state: "attached", timeout: 10000 });
    await country.selectOption({ label: "India" });
    await page.getByLabel(/^City/).fill("Alappuzha");
    await shot(page, "02-life");
    check("your life saved", (await act(page, "/candidate/profile", () => next(page).click())) === 200);

    // ---- 5. who you're looking for
    check("preferences step shown", await visible(stepHeading(page, "Who you're looking for")));
    await next(page).click();
    check("asks who you're looking for", await visible(page.getByText("Choose who you're looking for.")));
    await page.getByLabel("Man", { exact: true }).check();
    await page.getByLabel("Minimum age").selectOption("26");
    await shot(page, "03-preferences");
    check("preferences saved", (await act(page, "/candidate/preferences", () => next(page).click())) === 200);

    // ---- 6. photo and send
    check("last step shown", await visible(stepHeading(page, "Photo and send")));
    const status = await act(page, "/candidate/photos", () =>
      page.locator("#th-onboarding-photo").setInputFiles({ name: "synthetic.png", mimeType: "image/png", buffer: pngBytes() }),
    );
    check("photo uploaded", status === 201 || status === 200, `(${status})`);
    check("ready to send", await visible(page.getByText("All set")));
    await shot(page, "04-finish");
    check("submitted", (await act(page, "/candidate/profile/submit", () => page.getByRole("button", { name: "Submit for review" }).click())) === 200);
    await page.waitForURL(/\/candidate\/profile/, { timeout: 15000 });
    check("lands on profile page after submit", true);
    await settle(page);
    await shot(page, "05-profile");

    // ---- 7. partner preferences: one row at a time
    await page.goto(`${PORTAL}/en/candidate/preferences`);
    check("age row reads in words", await visible(page.getByText("26 or more years")));
    await page.getByRole("button", { name: "Edit Food habits" }).click();
    await page.getByLabel("Vegetarian", { exact: true }).check();
    await page.getByLabel("This is a must").check();
    await shot(page, "06-preference-editor");
    check("row saved", (await act(page, "/candidate/preferences", () => page.getByRole("button", { name: "Save", exact: true }).click())) === 200);
    check("editor closes and shows the must", await visible(page.getByText("Must", { exact: true })));
    await page.getByRole("button", { name: "Edit Community / caste" }).click();
    check("long lists can be searched", await visible(page.getByLabel("Search this list")));
    await page.getByRole("button", { name: "Cancel" }).click();
    await shot(page, "07-preferences");

    // ---- 8. returning to the wizard after submitting shows a notice, not the forms
    await page.goto(`${PORTAL}/en/candidate/onboarding`);
    check("already-submitted notice", await visible(page.getByText("already sent your profile")));

    // ---- 9. Raw keys (Malayalam when it is switched on) and 390px
    await page.goto(`${PORTAL}/ml/candidate/onboarding`);
    await settle(page);
    check("Malayalam page has no raw keys", !(await page.locator("body").innerText()).includes("onboarding."));
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${PORTAL}/en/candidate/onboarding`);
    await settle(page);
    const wide = await page.evaluate(() =>
      [...document.querySelectorAll("body *")]
        .filter((e) => e.getBoundingClientRect().right > 391)
        .slice(0, 5)
        .map((e) => `${e.tagName}.${String(e.className).slice(0, 50)}`),
    );
    check("no horizontal scroll at 390px", await page.evaluate(() => document.documentElement.scrollWidth <= 390), wide.join(" | "));
    await shot(page, "04-mobile");
    check("no private data in the URL", !page.url().includes(phone));
  } catch (e) {
    check("unexpected error", false, e.message);
    await shot(page, "zz-error").catch(() => undefined);
  }
  check("no page errors", errors.length === 0, errors.join(" | "));
  await browser.close();
  console.log(results.join("\n"));
  process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
})();
