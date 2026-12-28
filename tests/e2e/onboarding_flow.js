// End-to-end test of the guided onboarding on the member portal (port 3001). Synthetic data only:
// it registers a throwaway candidate on every run. Needs the local stack in documentation/TESTING.md.
//
// register (page 1 of 9) → basics → caste → personal → work and place → family → about you, already
// started → who you're looking for → photo and send → notice on return → 390px. Until the profile
// is sent, the rest of the site leads back to sign-up.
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
/** Tap an answer in a short list of buttons. */
const tap = (page, question, answer) => page.getByRole("radiogroup", { name: question }).getByRole("radio", { name: answer, exact: true }).check({ force: true });
/** Choose from a list once it has loaded. */
async function pick(page, label, option) {
  const list = page.getByLabel(label);
  await list.locator("option", { hasText: option }).first().waitFor({ state: "attached", timeout: 10000 });
  await list.selectOption({ label: option });
}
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
    check("page 2 of 9 shown", await visible(page.getByText("Step 2 of 9")));
    await settle(page);
    await shot(page, "01-basics");

    // ---- 2. the rest of the site waits until sign-up is done
    await page.goto(`${PORTAL}/candidate/discover`);
    await page.waitForURL(/\/candidate\/onboarding/, { timeout: 15000 });
    check("unfinished sign-up leads back to its page", await visible(stepHeading(page, "Basic details")));
    check("no menu before sign-up is done", (await page.getByRole("link", { name: "Messages" }).count()) === 0);

    // ---- 3. basics: says what is missing, then saves through the version-checked PATCH
    await page.getByLabel(/^Name shown on your profile/).fill(`Lekha ${stamp.slice(-4)}`);
    await next(page).click();
    check("missing details are named next to the box", await visible(page.getByText("Please choose one.")));
    await page.getByLabel(/^Date of birth/).fill("1997-05-20");
    await tap(page, "Gender", "Woman");
    await pick(page, /^Religion/, "Hindu");
    await pick(page, /^Mother tongue/, "Malayalam");
    const [patch] = await Promise.all([
      page.waitForResponse((r) => r.url().endsWith("/api/backend/candidate/profile") && r.request().method() === "PATCH"),
      next(page).click(),
    ]);
    check("basics saved (PATCH 200)", patch.status() === 200);
    check("save carries the profile version", typeof patch.request().postDataJSON().version === "number");
    check("moved to the next page", await visible(stepHeading(page, "Caste and horoscope")));
    check("focus moved to the page heading", await page.waitForFunction(() => document.activeElement?.tagName === "H2", null, { timeout: 3000 }).then(() => true, () => false));

    // ---- 4. an unchanged page advances without saving
    let patched = false;
    const watch = (r) => { if (r.method() === "PATCH") patched = true; };
    await page.getByRole("button", { name: "Back" }).click();
    await stepHeading(page, "Basic details").waitFor();
    page.on("request", watch);
    await next(page).click();
    check("unchanged page advances", await visible(stepHeading(page, "Caste and horoscope")));
    check("unchanged page sent no PATCH", !patched);
    page.off("request", watch);

    // ---- 5. caste and horoscope: only the caste is needed; Christians and Muslims get no horoscope
    await page.getByRole("button", { name: "Back" }).click();
    await pick(page, /^Religion/, "Christian");
    await act(page, "/candidate/profile", () => next(page).click());
    check("Christians see a page without horoscope", (await visible(stepHeading(page, "Your community"))) && (await page.getByLabel(/^Gothram/).count()) === 0);
    await page.getByRole("button", { name: "Back" }).click();
    await pick(page, /^Religion/, "Hindu");
    await act(page, "/candidate/profile", () => next(page).click());
    check("Hindus are asked for the horoscope", await visible(page.getByLabel(/^Gothram/)));
    const caste = page.getByLabel(/^Community/);
    await caste.locator("option", { hasText: "Nair" }).first().waitFor({ state: "attached", timeout: 10000 });
    const castes = await caste.locator("option").allTextContents();
    check("full Hindu caste list", castes.length > 130, `(${castes.length - 1})`);
    check("Other comes last", castes.at(-1) === "Other");
    await pick(page, /^Community/, "Nair");
    await pick(page, /^Sub-caste/, "Menon");
    await page.getByLabel(/^Gothram/).fill("Synthetic gothram");
    await tap(page, "Suddha jadhagam", "Yes");
    await tap(page, "Dosham", "Don't know");
    await shot(page, "02-caste");
    check("caste saved", (await act(page, "/candidate/profile", () => next(page).click())) === 200);

    // ---- 6. personal
    check("personal page shown", await visible(stepHeading(page, "Personal details")));
    await tap(page, "Marital status", "Never married");
    await page.getByLabel(/^Height/).selectOption({ label: "5 ft 5 in (165 cm)" });
    await tap(page, "Food habits", "Vegetarian");
    await tap(page, "Smoking", "No");
    await tap(page, "Drinking", "No");
    await shot(page, "03-personal");
    check("personal saved", (await act(page, "/candidate/profile", () => next(page).click())) === 200);

    // ---- 7. work and place
    check("work page shown", await visible(stepHeading(page, "Work and where you live")));
    await page.getByLabel(/^Education/).selectOption("masters");
    await page.getByLabel(/^Second degree/).fill("B.Ed");
    await tap(page, "Works in", "Defence");
    await page.getByLabel(/^Job/).fill("Teacher");
    await pick(page, /^Country/, "India");
    await pick(page, /^State/, "Kerala");
    await page.getByLabel(/^City/).fill("Alappuzha");
    await next(page).click();
    check("asks about relocating", await visible(page.getByText("Please choose one.")));
    await tap(page, /^Willing to|^Open to|move/i, "Maybe");
    await shot(page, "04-work");
    check("work saved", (await act(page, "/candidate/profile", () => next(page).click())) === 200);

    // ---- 8. coming back later continues where they stopped
    await page.goto(`${PORTAL}/candidate/onboarding`);
    check("continues at the first open page", await visible(stepHeading(page, "Your family")));
    await tap(page, "Family type", "Nuclear family");
    await tap(page, "Family status", "Middle class");
    await tap(page, "Family values", "Moderate");
    await shot(page, "05-family");
    check("family saved", (await act(page, "/candidate/profile", () => next(page).click())) === 200);

    // ---- 9. about you is already started
    check("about page shown", await visible(stepHeading(page, "About you")));
    const about = await page.getByLabel(/^About/).inputValue();
    check("about you is started from their answers", /live in Alappuzha\. I have a master's degree\. I work as a Teacher\. My mother tongue is Malayalam\./.test(about), about);
    await shot(page, "06-about");
    check("about saved", (await act(page, "/candidate/profile", () => next(page).click())) === 200);

    // ---- 10. who you're looking for, then the other choices as rows
    check("preferences page shown", await visible(stepHeading(page, "Who you're looking for")));
    await next(page).click();
    check("asks who you're looking for", await visible(page.getByText("Choose who you're looking for.")));
    await page.getByLabel("Man", { exact: true }).check();
    check("the message goes away once answered", (await page.getByText("Choose who you're looking for.").count()) === 0);
    await page.getByLabel("Minimum age").selectOption("26");
    await shot(page, "07-preferences");
    check("preferences saved", (await act(page, "/candidate/preferences", () => next(page).click())) === 200);
    check("more choices can be left on Any", await visible(page.getByText("leave it on Any and continue")));
    await shot(page, "08-more-preferences");
    await page.getByRole("button", { name: "Continue", exact: true }).click();

    // ---- 11. photo and send
    check("last page shown", await visible(stepHeading(page, "Photo and send")));
    const status = await act(page, "/candidate/photos", () =>
      page.locator("#th-onboarding-photo").setInputFiles({ name: "synthetic.png", mimeType: "image/png", buffer: pngBytes() }),
    );
    check("photo uploaded", status === 201 || status === 200, `(${status})`);
    check("ready to send", await visible(page.getByText("All set")));
    check("doesn't ask again who you're looking for", (await page.getByText("Tell us who you're looking for").count()) === 0);
    await shot(page, "09-finish");
    check("submitted", (await act(page, "/candidate/profile/submit", () => page.getByRole("button", { name: "Submit for review" }).click())) === 200);
    await page.waitForURL(/\/candidate\/profile/, { timeout: 15000 });
    check("lands on profile page after submit", true);
    await settle(page);
    check("the menu is there after sign-up", await visible(page.getByRole("link", { name: "Messages" })));
    await shot(page, "10-profile");

    // ---- 12. partner preferences: one row at a time
    await page.goto(`${PORTAL}/en/candidate/preferences`);
    check("age row reads in words", await visible(page.getByText("26 or more years")));
    await page.getByRole("button", { name: "Edit Food habits" }).click();
    await page.getByLabel("Vegetarian", { exact: true }).check();
    await page.getByLabel("This is a must").check();
    await shot(page, "11-preference-editor");
    check("row saved", (await act(page, "/candidate/preferences", () => page.getByRole("button", { name: "Save", exact: true }).click())) === 200);
    check("editor closes and shows the must", await visible(page.getByText("Must", { exact: true })));
    await page.getByRole("button", { name: "Edit Community / caste" }).click();
    check("long lists can be searched", await visible(page.getByLabel("Search this list")));
    await page.getByRole("button", { name: "Cancel" }).click();
    await shot(page, "12-preferences");

    // ---- 13. returning to the wizard after submitting shows a notice, not the forms
    await page.goto(`${PORTAL}/en/candidate/onboarding`);
    check("already-submitted notice", await visible(page.getByText("already sent your profile")));

    // ---- 14. Raw keys (Malayalam when it is switched on) and 390px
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
    await shot(page, "13-mobile");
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
