// End-to-end test of the Phase 2 candidate journey on the member portal (port 3001), with the
// admin dashboard (port 3003) for approval. Synthetic data only: it registers a throwaway
// candidate on every run and uses the seed_dev_data users (Arjun Candidate, +919000000002).
// Needs the same stack as web_smoke.js and the admin authenticator it enrolled
// (E2E_OUT/admin-secret.txt). See documentation/TESTING.md.
//
// register → profile editor → looking-for warning → preferences → privacy → photo → submit →
// admin approval → discovery → member profile (no contact details) → interest → the other
// member accepts → connection offers messaging (Phase 7) without contact details → IDOR check →
// Malayalam → 390px.
const { chromium } = require("playwright");
const { fillSignInId } = require("./signin");
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const zlib = require("zlib");

const OUT = process.env.E2E_OUT || path.join(os.tmpdir(), "thudakkam-e2e");
fs.mkdirSync(OUT, { recursive: true });
const PORTAL = process.env.PORTAL_URL || "http://localhost:3001";
const ADMIN = process.env.ADMIN_URL || "http://localhost:3003";
const SEED_PASSWORD = process.env.DEV_SEED_PASSWORD;
if (!SEED_PASSWORD) throw new Error("Set DEV_SEED_PASSWORD to the password used for seed_dev_data.");
const SECRET_FILE = path.join(OUT, "admin-secret.txt");
if (!fs.existsSync(SECRET_FILE)) throw new Error("Run web_smoke.js first: it enrols the admin authenticator.");
const PASSWORD = "Synthetic-e2e-pass-" + crypto.randomBytes(4).toString("hex");
// Other members see the display name only ("Arjun C."), never the full name.
const OTHER = { phone: "+919000000002", email: "candidate.two@example.test", name: "Arjun C.", fullName: "Arjun Candidate", city: "Thrissur" };

const results = [];
const check = (name, ok, extra = "") => results.push(`${ok ? "PASS" : "FAIL"} ${name} ${extra}`);
const visible = (locator, timeout = 10000) => locator.first().waitFor({ timeout }).then(() => true, () => false);
const shot = (page, name) => page.screenshot({ path: path.join(OUT, `candidate-${name}.png`), fullPage: true });

function totp(secret, offset = 0) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const c of secret.replace(/=+$/, "")) bits += alphabet.indexOf(c).toString(2).padStart(5, "0");
  const key = Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000) + offset));
  const h = crypto.createHmac("sha1", key).update(counter).digest();
  const o = h[h.length - 1] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, "0");
}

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

/** A call through the app's own BFF from inside the signed-in page (same cookies and CSRF token). */
function bff(page, method, apiPath, body) {
  return page.evaluate(
    async ({ method, apiPath, body }) => {
      const name = document.querySelector('meta[name="csrf-cookie"]')?.content ?? "th-csrf";
      const csrf = document.cookie.split("; ").find((c) => c.startsWith(`${name}=`))?.split("=")[1] ?? "";
      const res = await fetch(`/api/backend/${apiPath}`, {
        method,
        headers: { Accept: "application/json", "Content-Type": "application/json", "x-csrf-token": decodeURIComponent(csrf) },
        body: body ? JSON.stringify(body) : undefined,
      });
      return { status: res.status, json: await res.json().catch(() => null) };
    },
    { method, apiPath, body },
  );
}

const section = (page, heading) => page.locator("section").filter({ has: page.getByRole("heading", { name: heading, exact: true }) });
const settle = (page) => page.waitForLoadState("networkidle").catch(() => undefined);

(async () => {
  const browser = await chromium.launch();
  const ctx = () => browser.newContext({ viewport: { width: 1280, height: 900 } });
  const me = await (await ctx()).newPage();
  const errors = [];
  me.on("pageerror", (e) => errors.push(e.message));
  const stamp = String(Date.now()).slice(-8);
  const phone = "97" + stamp;
  const displayName = `Meera ${stamp.slice(-4)}`;

  try {
    // ---- 1. register as a candidate (password + mandatory mobile OTP, D-16)
    await me.goto(`${PORTAL}/en/register`);
    await me.getByLabel("Mobile number").fill(phone);
    const regCode = await devCode(me, "/api/auth/send-otp", () => me.getByRole("button", { name: "Send code" }).click());
    await me.getByLabel("Verification code").fill(regCode);
    await me.getByRole("button", { name: "Verify" }).click();
    await me.getByLabel("Full name").fill("Synthetic Candidate");
    await me.getByLabel("Email", { exact: true }).fill(`cand${stamp}@example.test`);
    await me.getByLabel("Myself").check();
    await me.getByLabel("Choose a password").fill(PASSWORD);
    await me.getByLabel("Type it again").fill(PASSWORD);
    await me.getByLabel("I'm 18 or older").check();
    await me.getByLabel(/I've read and agree/).check();
    await me.getByRole("button", { name: "Create account" }).click();
    await me.waitForURL(/\/en\/(account|candidate\/onboarding)/, { timeout: 15000 });
    check("register candidate → account", true);

    // ---- 2. profile editor: draft, missing fields, looking-for warning
    await me.getByRole("link", { name: /My workspace|Candidate workspace|workspace/i }).first().click().catch(() => me.goto(`${PORTAL}/en/candidate/profile`));
    if (!me.url().includes("/candidate/profile")) await me.goto(`${PORTAL}/en/candidate/profile`);
    await settle(me);
    check("profile page shows draft status", await visible(me.getByText("Draft", { exact: false })));
    check("missing fields listed", await visible(me.getByText("Still needed before you can send it")));
    check("looking-for warning shown", await visible(me.getByText("Tell us who you're looking for")));
    check("submit disabled while required fields are missing", await me.getByRole("button", { name: "Submit for review" }).isDisabled());
    await shot(me, "01-profile-draft");

    const basics = section(me, "Basic details");
    await basics.getByRole("button", { name: "Edit" }).click();
    await basics.getByLabel(/^Name shown on your profile/).fill(displayName);
    await basics.getByLabel(/^Gender/).selectOption("woman");
    await basics.getByLabel(/^Date of birth/).fill("1996-03-11");
    await basics.getByLabel(/^Marital status/).selectOption("never_married");
    check("basic details saved", (await act(me, "/candidate/profile", () => basics.getByRole("button", { name: "Save" }).click())) === 200);

    const location = section(me, "Where you live");
    await location.getByRole("button", { name: "Edit" }).click();
    const country = location.getByLabel(/^Country/);
    await country.locator("option", { hasText: "India" }).first().waitFor({ state: "attached", timeout: 10000 });
    await country.selectOption({ label: "India" });
    await location.getByLabel(/^City/).fill("Kottayam");
    check("location saved", (await act(me, "/candidate/profile", () => location.getByRole("button", { name: "Save" }).click())) === 200);
    await settle(me);
    check("submit enabled once required fields are filled", await me.getByRole("button", { name: "Submit for review" }).isEnabled());
    check("optional cultural fields not required", !(await me.getByText(/Still needed before you can send it/).isVisible()));

    // ---- 3. preferences: looking for (required for discovery, not for approval)
    await me.goto(`${PORTAL}/en/candidate/preferences`);
    await settle(me);
    check("preferences warn about looking-for", await visible(me.getByText(/Choose at least one option under/)));
    await me.getByLabel("Man", { exact: true }).check();
    check("sub-community and rashi preferences offered", (await me.getByText("Sub-castes").count()) > 0 && (await me.getByText("Rashis").count()) > 0);
    check("preferences saved", (await act(me, "/candidate/preferences", () => me.getByRole("button", { name: "Save" }).click())) === 200);
    await shot(me, "02-preferences");

    // ---- 4. privacy: horoscope/community only for me; persisted on reload
    await me.goto(`${PORTAL}/en/candidate/privacy`);
    await me.getByLabel("Religion, community and horoscope").selectOption("only_me");
    check("privacy saved", (await act(me, "/candidate/privacy", () => me.getByRole("button", { name: "Save" }).click())) === 200);
    await me.reload();
    await settle(me);
    check("privacy persisted", (await me.getByLabel("Religion, community and horoscope").inputValue()) === "only_me");
    check("contact visibility defaults to nobody", (await me.getByLabel("Contact details").inputValue()) === "nobody");
    await shot(me, "03-privacy");

    // ---- 5. photo upload (pending until moderated)
    await me.goto(`${PORTAL}/en/candidate/photos`);
    await settle(me);
    const status = await act(me, "/candidate/photos", () => me.locator("#th-my-photo").setInputFiles({ name: "synthetic.png", mimeType: "image/png", buffer: pngBytes() }));
    check("photo uploaded", status === 201, `(${status})`);
    check("photo awaits moderation", await visible(me.getByText("Pending")));

    // ---- 6. submit for review; discovery stays closed until approval
    await me.goto(`${PORTAL}/en/candidate/profile`);
    await settle(me);
    check("profile submitted", (await act(me, "/candidate/profile/submit", () => me.getByRole("button", { name: "Submit for review" }).click())) === 200);
    await me.goto(`${PORTAL}/en/candidate/discover`);
    check("discovery closed before approval", await visible(me.getByText("You'll see matches once you're approved")));
    const search = await bff(me, "GET", "candidate/search/");
    check("search API refuses unapproved profile", search.status >= 400, `(${search.status})`);
    const own = (await bff(me, "GET", "candidate/profile/")).json.data;

    // ---- 7. a moderator approves (admin dashboard BFF, authenticator MFA)
    const adm = await (await ctx()).newPage();
    await signIn(adm, ADMIN, "superadmin@example.test", SEED_PASSWORD);
    await adm.getByLabel("Authenticator code").fill(totp(fs.readFileSync(SECRET_FILE, "utf8").trim(), 1));
    await adm.getByRole("button", { name: "Verify" }).click();
    await adm.waitForURL((u) => u.pathname === "/en/dashboard", { timeout: 15000 });
    const decision = await bff(adm, "POST", `admin/profiles/${own.id}/decision/`, { decision: "approve", version: own.version });
    check("moderator approved the profile", decision.status === 200, `(${decision.status} ${decision.json?.error?.code ?? ""})`);
    await adm.context().close();

    // ---- 8. discovery: eligible members, member profile without contact details
    await me.goto(`${PORTAL}/en/candidate/discover`);
    await settle(me);
    check("discovery open after approval", await visible(me.getByText(/You'll see approved members who suit/)));
    check("recommendations tab shown first", (await me.getByRole("tab", { name: "For you" }).getAttribute("aria-selected")) === "true");
    await me.goto(`${PORTAL}/en/candidate/search`);
    await settle(me);
    await me.getByRole("button", { name: "More filters" }).click();
    await me.locator("form").filter({ has: me.getByRole("button", { name: "Search", exact: true }) }).getByLabel("City or town").fill(OTHER.city);
    await Promise.all([me.waitForResponse((r) => r.url().includes("/candidate/search") && r.url().includes("city=")), me.getByRole("button", { name: "Search", exact: true }).click()]);
    await settle(me);
    const arjun = me.locator("article").filter({ hasText: OTHER.name });
    check("eligible member listed", await visible(arjun));
    check("sub-community and rashi filters present", (await me.getByLabel("Sub-caste").count()) > 0 && (await me.getByLabel("Rashi").count()) > 0);
    await shot(me, "04-discover");
    await arjun.getByRole("link", { name: new RegExp(OTHER.name) }).click();
    await me.waitForURL(/\/candidate\/profiles\//);
    await settle(me);
    const body = await me.locator("main").innerText();
    check("member profile has no contact details or full name", !body.includes(OTHER.phone) && !body.includes(OTHER.email) && !body.includes("9000000002") && !body.includes(OTHER.fullName));
    const arjunId = me.url().split("/profiles/")[1].replace(/\/$/, "");

    // ---- 9. send interest; duplicates refused
    const sent = await act(me, "/candidate/interests", () => me.getByRole("button", { name: "Send interest" }).click());
    check("interest sent", sent === 201, `(${sent})`);
    const dup = await bff(me, "POST", "candidate/interests/", { profile_id: arjunId });
    check("duplicate interest refused", dup.status === 409, `(${dup.status} ${dup.json?.error?.code ?? ""})`);
    const conn0 = await bff(me, "GET", "candidate/connections/");
    check("no connection before acceptance", conn0.json.data.every((c) => c.profile.id !== arjunId));

    // ---- 10. the other member accepts in their portal
    const other = await (await ctx()).newPage();
    await signIn(other, PORTAL, OTHER.email, SEED_PASSWORD, /\/en\/(account|candidate)/);
    await other.goto(`${PORTAL}/en/candidate/interests`);
    await other.getByRole("tab", { name: "Received" }).click();
    const card = other.locator("article").filter({ hasText: displayName });
    check("recipient sees the interest", await visible(card));
    check("interest accepted", (await act(other, "/accept", () => card.getByRole("button", { name: "Accept" }).click())) === 200);
    await other.context().close();

    // ---- 11. connection: messaging offered after mutual acceptance (Phase 7), no contact details
    await me.goto(`${PORTAL}/en/candidate/connections`);
    await settle(me);
    const conn = me.locator("article").filter({ hasText: OTHER.name });
    check("connection listed after mutual acceptance", await visible(conn));
    check("messaging offered after mutual acceptance", await visible(conn.getByRole("link", { name: "Send a message" })));
    const connText = await me.locator("main").innerText();
    check("connection shows no contact details", !connText.includes(OTHER.phone) && !connText.includes(OTHER.email));
    const connApi = JSON.stringify((await bff(me, "GET", "candidate/connections/")).json);
    check("connections API carries no contact fields", !/"(phone|email)"/.test(connApi) && !connApi.includes("9000000002"));
    await shot(me, "05-connections");

    // ---- 12. IDOR and shortlist
    const random = await bff(me, "GET", `candidate/profiles/${crypto.randomUUID()}/`);
    check("unknown profile id → 404", random.status === 404);
    const sl = await bff(me, "POST", "candidate/shortlist/", { profile_id: arjunId });
    check("shortlist add", sl.status === 201);
    await me.goto(`${PORTAL}/en/candidate/shortlist`);
    const slCard = me.locator("article").filter({ hasText: OTHER.name });
    check("shortlist shows member", await visible(slCard));
    check("shortlist remove", (await act(me, "/candidate/shortlist/", () => slCard.getByRole("button", { name: "Remove" }).click())) === 200);

    // ---- 13. Malayalam and small screens
    await me.goto(`${PORTAL}/ml/candidate/discover`);
    check("malayalam discovery", await visible(me.getByRole("heading", { name: "മാച്ചുകൾ" })));
    await me.goto(`${PORTAL}/ml/candidate/privacy`);
    check("malayalam privacy", await visible(me.getByText("ആർക്ക് എന്തൊക്കെ കാണാം")));
    await me.setViewportSize({ width: 390, height: 844 });
    for (const p of ["profile", "discover", "privacy", "connections"]) {
      await me.goto(`${PORTAL}/en/candidate/${p}`);
      await settle(me);
      const wide = await me.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
      check(`no horizontal scroll at 390px (${p})`, !wide);
    }
    await shot(me, "06-mobile");
    check("no page errors", errors.length === 0, errors.join(" | "));
  } catch (error) {
    results.push(`FAIL unexpected: ${error.message.split("\n")[0]}`);
    await shot(me, "error").catch(() => undefined);
  } finally {
    await browser.close();
  }
  console.log(results.join("\n"));
  console.log(`Screenshots: ${OUT}`);
  process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
})();
