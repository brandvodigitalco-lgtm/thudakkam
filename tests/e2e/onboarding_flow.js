// End-to-end test of the guided onboarding on the member portal (port 3001). Synthetic data only:
// it registers a throwaway candidate on every run. Needs the local stack in documentation/TESTING.md.
//
// register → lands on onboarding → basics saved with version → unchanged step advances without a
// PATCH → home → preferences → photo → review → submit → notice on return → Malayalam → 390px.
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
    await page.getByLabel("Mobile number").fill(phone);
    const regCode = await devCode(page, "/api/auth/send-otp", () => page.getByRole("button", { name: "Send code" }).click());
    await page.getByLabel("Verification code").fill(regCode);
    await page.getByRole("button", { name: "Verify" }).click();
    await page.getByLabel("Full name").fill("Synthetic Onboarding");
    await page.getByLabel("Email address").fill(`onb${stamp}@example.test`);
    await page.getByLabel("Myself").check();
    await page.getByLabel("Create a password").fill(PASSWORD);
    await page.getByLabel("Confirm password").fill(PASSWORD);
    await page.getByLabel("I confirm that I am 18").check();
    await page.getByLabel(/I have read and accept/).check();
    await page.getByRole("button", { name: "Create account" }).click();
    await page.waitForURL(/\/en\/candidate\/onboarding/, { timeout: 15000 });
    check("register lands on guided setup", true);
    check("step 1 of 7 shown", await visible(page.getByText("Step 1 of 7")));
    await settle(page);
    await shot(page, "01-basics");

    // ---- 2. step 1 saves through the version-checked PATCH
    await page.getByLabel(/^Display name/).fill(`Lekha ${stamp.slice(-4)}`);
    await page.getByLabel(/^Gender/).selectOption("woman");
    await page.getByLabel(/^Date of birth/).fill("1997-05-20");
    await page.getByLabel(/^Marital status/).selectOption("never_married");
    const [patch] = await Promise.all([
      page.waitForResponse((r) => r.url().endsWith("/api/backend/candidate/profile") && r.request().method() === "PATCH"),
      next(page).click(),
    ]);
    check("basics saved (PATCH 200)", patch.status() === 200);
    check("PATCH carried the profile version", typeof patch.request().postDataJSON().version === "number");
    check("moved to faith step", await visible(stepHeading(page, "Faith and horoscope")));
    check("focus moved to the step heading", await page.evaluate(() => document.activeElement?.tagName === "H2"));

    // ---- 3. an unchanged step advances without saving
    let patched = false;
    const watch = (r) => { if (r.method() === "PATCH") patched = true; };
    page.on("request", watch);
    await next(page).click();
    check("unchanged step advances", await visible(stepHeading(page, "Education and work")));
    check("unchanged step sent no PATCH", !patched);
    page.off("request", watch);
    await next(page).click();

    // ---- 4. home: location is required
    check("home step shown", await visible(stepHeading(page, "Home and family")));
    const country = page.getByLabel(/^Country/);
    await country.locator("option", { hasText: "India" }).first().waitFor({ state: "attached", timeout: 10000 });
    await country.selectOption({ label: "India" });
    await page.getByLabel(/^City/).fill("Alappuzha");
    check("home saved", (await act(page, "/candidate/profile", () => next(page).click())) === 200);

    // ---- 5. preferences
    check("preferences step shown", await visible(stepHeading(page, "Partner preferences")));
    await page.getByLabel("Man", { exact: true }).check();
    await page.getByLabel("Minimum age").fill("26");
    check("preferences saved", (await act(page, "/candidate/preferences", () => next(page).click())) === 200);

    // ---- 6. photos
    check("photos step shown", await visible(stepHeading(page, "Photos")));
    check("no-photo hint shown", await visible(page.getByText("You have not added a photo yet")));
    const status = await act(page, "/candidate/photos", () =>
      page.locator("#th-onboarding-photo").setInputFiles({ name: "synthetic.png", mimeType: "image/png", buffer: pngBytes() }),
    );
    check("photo uploaded", status === 201 || status === 200, `(${status})`);
    await shot(page, "02-photos");
    await page.getByRole("button", { name: "Continue", exact: true }).click();

    // ---- 7. review and submit
    check("review step shown", await visible(stepHeading(page, "Review and submit")));
    check("ready for review", await visible(page.getByText("Ready for review")));
    await shot(page, "03-review");
    check("submitted", (await act(page, "/candidate/profile/submit", () => page.getByRole("button", { name: "Submit for review" }).click())) === 200);
    await page.waitForURL(/\/en\/candidate\/profile/, { timeout: 15000 });
    check("lands on profile page after submit", true);

    // ---- 8. returning to the wizard after submitting shows a notice, not the forms
    await page.goto(`${PORTAL}/en/candidate/onboarding`);
    check("already-submitted notice", await visible(page.getByText("already been submitted")));

    // ---- 9. Malayalam and 390px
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
