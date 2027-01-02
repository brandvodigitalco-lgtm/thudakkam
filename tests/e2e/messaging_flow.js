// Phase 7 end-to-end test: candidate messaging and the notification centre on the member portal
// (port 3001), plus the admin notification tools (port 3003) when web_smoke.js has enrolled the
// admin authenticator. Synthetic data only: the seed_dev_data candidates Anu (candidate.one) and
// Arjun (candidate.two), and the seeded guardian. Re-runnable: an existing conversation is reused.
//
// interest accepted → conversation opens → Arjun sends → Anu's notification has no message text →
// Anu reads and replies (text rendered as text, never HTML) → read status → guardian and foreign
// ids are refused → notification settings (essential locked) → Malayalam → 390px → admin preview,
// schedule and cancel an announcement → delivery and provider pages.
const { chromium } = require("playwright");
const { fillSignInId } = require("./signin");
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");

const OUT = process.env.E2E_OUT || path.join(os.tmpdir(), "thudakkam-e2e");
fs.mkdirSync(OUT, { recursive: true });
const PORTAL = process.env.PORTAL_URL || "http://localhost:3001";
const ADMIN = process.env.ADMIN_URL || "http://localhost:3003";
const SEED_PASSWORD = process.env.DEV_SEED_PASSWORD;
if (!SEED_PASSWORD) throw new Error("Set DEV_SEED_PASSWORD to the password used for seed_dev_data.");

const RECEIVED_TAB = "Received";
const results = [];
const check = (name, ok, extra = "") => results.push(`${ok ? "PASS" : "FAIL"} ${name} ${extra}`);
const visible = (locator, timeout = 10000) => locator.first().waitFor({ timeout }).then(() => true, () => false);
const shot = (page, name) => page.screenshot({ path: path.join(OUT, `messaging-${name}.png`), fullPage: true });
const settle = (page) => page.waitForLoadState("networkidle").catch(() => undefined);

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

async function act(page, urlPart, click) {
  const [resp] = await Promise.all([
    page.waitForResponse((r) => r.url().includes(urlPart) && r.request().method() !== "GET"),
    click(),
  ]);
  return resp.status();
}

(async () => {
  const browser = await chromium.launch();
  const anu = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  const arjun = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  const fam = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  let alerted = false;
  anu.on("dialog", (d) => { alerted = true; d.dismiss(); });
  arjun.on("dialog", (d) => { alerted = true; d.dismiss(); });
  const tag = crypto.randomBytes(3).toString("hex");
  const hello = `Hello Anu, synthetic test ${tag}`;
  const reply = `<img src=x onerror=alert(1)> reply ${tag}`;
  try {
    await signIn(anu, PORTAL, "candidate.one@example.test", /\/(en\/)?(account|candidate\/profile)/);
    await signIn(arjun, PORTAL, "candidate.two@example.test", /\/(en\/)?(account|candidate\/profile)/);
    check("both candidates signed in", true);

    // ---- mutual acceptance opens the conversation (an earlier run may already have done it)
    await arjun.goto(`${PORTAL}/en/candidate/connections`);
    await settle(arjun);
    let messageLink = arjun.locator("article").filter({ hasText: "Anu" }).getByRole("link", { name: "Send a message" });
    if (!(await visible(messageLink, 3000))) {
      await anu.goto(`${PORTAL}/en/candidate/messages`);
      await settle(anu);
      check("no conversation before mutual acceptance", (await anu.getByRole("link", { name: /Arjun/ }).count()) === 0);
      await arjun.goto(`${PORTAL}/en/candidate/interests`);
      await settle(arjun);
      await arjun.getByRole("tab", { name: RECEIVED_TAB }).click();
      await settle(arjun);
      const card = arjun.locator("article").filter({ hasText: "Anu" }).first();
      if (await visible(card.getByRole("button", { name: "Accept" }), 5000)) {
        const st = await act(arjun, "/accept", () => card.getByRole("button", { name: "Accept" }).click());
        check("Arjun accepts Anu's interest", st === 200, `status=${st}`);
      } else {
        check("an open interest from Anu exists (run broker_flow or candidate_flow first)", false);
      }
      await arjun.goto(`${PORTAL}/en/candidate/connections`);
      await settle(arjun);
      messageLink = arjun.locator("article").filter({ hasText: "Anu" }).getByRole("link", { name: "Send a message" });
    }
    check("connection offers messaging", await visible(messageLink));
    await messageLink.first().click();
    await arjun.waitForURL(/\/candidate\/messages\/[0-9a-f-]{36}$/);
    const conversationId = arjun.url().split("/").pop();
    // Display name is the first name and an initial; the initial depends on earlier flows' edits.
    check("conversation page opens", await visible(arjun.getByRole("heading", { level: 1, name: /^Anu [A-Z]\.$/ })));
    check("privacy reminder shown", await visible(arjun.getByText(/Don't share things like your phone number/)));

    await arjun.getByLabel("Type a message").fill(hello);
    const sent = await act(arjun, "/messages", () => arjun.getByRole("button", { name: "Send", exact: true }).click());
    check("Arjun sends a message", sent === 201, `status=${sent}`);
    check("own message shown as sent", await visible(arjun.locator("li").filter({ hasText: hello }).getByText("Sent")));
    await shot(arjun, "01-arjun-sent");

    // ---- Anu: notification without message text, then reads and replies
    await anu.goto(`${PORTAL}/en/candidate/notifications`);
    await settle(anu);
    await anu.getByLabel("Show").selectOption("messages");
    await settle(anu);
    check("message notification listed", await visible(anu.getByText("Arjun C. sent you a message. Open THUDAKKAM to read it.")));
    check("notification has no message text", !(await anu.locator("main").innerText()).includes(tag));
    check("settings: security email locked", await anu.locator("fieldset").filter({ hasText: "Security" }).getByLabel("Email").isDisabled());
    check("settings: SMS shown as not available", await visible(anu.getByText("Not available yet")));
    await shot(anu, "02-anu-notifications");
    await anu.goto(`${PORTAL}/en/candidate/messages`);
    await settle(anu);
    const row = anu.getByRole("link", { name: /Arjun C\./ });
    check("conversation listed with unread badge", await visible(row.getByText(/new$/)));
    await row.first().click();
    check("Anu reads the message", await visible(anu.getByText(hello)));
    await anu.getByLabel("Type a message").fill(reply);
    const r2 = await act(anu, "/messages", () => anu.getByRole("button", { name: "Send", exact: true }).click());
    check("Anu replies", r2 === 201, `status=${r2}`);
    check("markup shown as text, not run", await visible(anu.getByText(reply)) && !alerted);
    check("no injected image element", (await anu.locator('section img[src="x"]').count()) === 0);
    await shot(anu, "03-anu-reply");

    await arjun.reload();
    await settle(arjun);
    check("Arjun sees the reply", await visible(arjun.getByText(reply)));
    check("Arjun's message shows read", await visible(arjun.locator("li").filter({ hasText: hello }).getByText("Seen")));

    // ---- refused access: unknown id, guardian, API tampering
    await anu.goto(`${PORTAL}/en/candidate/messages/${crypto.randomUUID()}`);
    check("unknown conversation id refused", await visible(anu.getByText("We couldn't find this chat.")));
    await signIn(fam, PORTAL, "guardian@example.test");
    await fam.waitForURL(/\/en\/(account|guardian)/, { timeout: 15000 });
    const g = await fam.request.get(`${PORTAL}/api/backend/candidate/conversations/${conversationId}/messages`);
    const gText = await g.text();
    check("guardian cannot read the conversation", [403, 404].includes(g.status()) && !gText.includes(tag), `status=${g.status()}`);
    const gs = await fam.request.post(`${PORTAL}/api/backend/candidate/conversations/${conversationId}/messages`, { data: { body: "guardian attempt" } });
    check("guardian cannot send", [403, 404].includes(gs.status()), `status=${gs.status()}`);

    // ---- Malayalam and 390px
    await anu.goto(`${PORTAL}/ml/candidate/messages`);
    await settle(anu);
    check("Malayalam messages page", (await anu.locator("main").innerText()).includes("മെസേജുകൾ"));
    await anu.setViewportSize({ width: 390, height: 844 });
    await anu.goto(`${PORTAL}/en/candidate/messages/${conversationId}`);
    await settle(anu);
    const overflow = await anu.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    check("no horizontal scroll at 390px", overflow <= 1, `overflow=${overflow}`);
    await shot(anu, "04-mobile");

    // ---- admin notification tools
    const secretFile = path.join(OUT, "admin-secret.txt");
    if (fs.existsSync(secretFile)) {
      const adm = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
      await signIn(adm, ADMIN, "superadmin@example.test");
      await adm.getByLabel("Authenticator code").fill(totp(fs.readFileSync(secretFile, "utf8").trim(), 1));
      await adm.getByRole("button", { name: "Verify" }).click();
      await adm.waitForURL((u) => u.pathname === "/en/dashboard", { timeout: 15000 });
      await adm.goto(`${ADMIN}/en/notifications`);
      await settle(adm);
      check("provider status shown", await visible(adm.getByRole("cell", { name: "Simulated" })));
      check("delivery stats shown", await visible(adm.getByText("Recent failures").or(adm.getByText("No failures in this period."))));
      check("admin page has no message text", !(await adm.locator("main").innerText()).includes(tag));
      await adm.getByLabel("Who receives it").selectOption("candidates");
      await adm.getByLabel("Title (English)").fill(`Scheduled test ${tag}`);
      await adm.getByLabel("Title (Malayalam)").fill(`പരീക്ഷണം ${tag}`);
      await adm.getByLabel("Message (English)").fill("Synthetic scheduled announcement.");
      await adm.getByLabel("Message (Malayalam)").fill("സിന്തറ്റിക് അറിയിപ്പ്.");
      const later = new Date(Date.now() + 3 * 3600 * 1000);
      const local = new Date(later.getTime() - later.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
      await adm.getByLabel("Publish at (optional)").fill(local);
      await adm.getByRole("button", { name: "Preview" }).click();
      check("preview in both languages", await visible(adm.getByText(`പരീക്ഷണം ${tag}`)) && await visible(adm.getByText(/members will see this in the app/)));
      await adm.getByRole("button", { name: "Schedule announcement" }).click();
      const sc = await act(adm, "/announcements", () => adm.getByRole("dialog").getByRole("button", { name: /Confirm|Schedule/ }).last().click());
      check("announcement scheduled", sc === 201, `status=${sc}`);
      const annRow = adm.getByRole("row").filter({ hasText: `Scheduled test ${tag}` });
      check("scheduled status shown", await visible(annRow.getByText("Scheduled")));
      await annRow.getByRole("button", { name: "Cancel announcement" }).click();
      await adm.getByRole("dialog").getByLabel(/Reason/).fill("Synthetic test cleanup");
      const cc = await act(adm, "/cancel", () => adm.getByRole("dialog").getByRole("button", { name: /Confirm|Cancel announcement/ }).last().click());
      check("scheduled announcement cancelled", cc === 200, `status=${cc}`);
      check("cancelled status shown", await visible(adm.getByRole("row").filter({ hasText: `Scheduled test ${tag}` }).getByText("Cancelled")));
      await shot(adm, "05-admin-notifications");
    } else {
      results.push("SKIP admin notification pages (run web_smoke.js first to enrol the admin authenticator)");
    }
  } catch (error) {
    check("unexpected error", false, String(error).split("\n")[0]);
    await shot(anu, "zz-anu-error").catch(() => undefined);
    await shot(arjun, "zz-arjun-error").catch(() => undefined);
  } finally {
    await browser.close();
  }
  console.log(results.join("\n"));
  const failed = results.filter((r) => r.startsWith("FAIL")).length;
  console.log(`\n${results.length - failed}/${results.length - results.filter((r) => r.startsWith("SKIP")).length} passed`);
  process.exit(failed ? 1 : 0);
})();
