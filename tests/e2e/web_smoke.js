// End-to-end smoke test of the four web apps against a running local stack.
// Synthetic data only: it registers a throwaway account and uses the seed_dev_data users.
// Needs ENVIRONMENT=development and SMS_PROVIDER=console (the API then returns dev_code),
// the backend with NUM_PROXIES=1, and the apps on ports 3000-3003. See documentation/TESTING.md.
const { chromium } = require("playwright");
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");

const OUT = process.env.E2E_OUT || path.join(os.tmpdir(), "thudakkam-e2e");
fs.mkdirSync(OUT, { recursive: true });
const URLS = {
  public: process.env.PUBLIC_URL || "http://localhost:3000",
  portal: process.env.PORTAL_URL || "http://localhost:3001",
  broker: process.env.BROKER_URL || "http://localhost:3002",
  admin: process.env.ADMIN_URL || "http://localhost:3003",
};

function totp(secret, offset = 0) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const c of secret.replace(/=+$/, "")) bits += alphabet.indexOf(c).toString(2).padStart(5, "0");
  const key = Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000) + offset));
  const h = crypto.createHmac("sha1", key).update(counter).digest();
  const o = h[h.length - 1] & 15;
  return String(((h.readUInt32BE(o) & 0x7fffffff) % 1e6)).padStart(6, "0");
}

async function otpFrom(page, trigger) {
  const [resp] = await Promise.all([page.waitForResponse((r) => r.url().includes("/api/auth/send-otp")), trigger()]);
  const body = await resp.json();
  if (!body.data?.dev_code) throw new Error("no dev_code: " + JSON.stringify(body));
  return body.data.dev_code;
}

const results = [];
const check = (name, ok, extra = "") => { results.push(`${ok ? "PASS" : "FAIL"} ${name} ${extra}`); };

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));

  // 1. Register on the individual portal
  const phone = "98" + String(Date.now()).slice(-8);
  await page.goto(`${URLS.portal}/en/register`);
  await page.getByLabel("Mobile number").fill(phone);
  const regCode = await otpFrom(page, () => page.getByRole("button", { name: "Send code" }).click());
  await page.getByLabel("Verification code").fill(regCode);
  await page.getByRole("button", { name: "Verify" }).click();
  await page.getByLabel("Full name").fill("Synthetic Tester");
  await page.getByLabel("Email address").fill(`tester${phone}@example.test`);
  await page.getByLabel("A parent or guardian").check();
  await page.getByLabel("I confirm that I am 18").check();
  await page.getByLabel(/I have read and accept/).check();
  await page.screenshot({ path: `${OUT}/01-register-details.png`, fullPage: true });
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL("**/en/account", { timeout: 15000 });
  check("register → account", await page.getByRole("heading", { name: /Welcome, Synthetic Tester/ }).isVisible());
  check("guardian note shown", await page.getByText(/As a guardian/).isVisible());
  await page.getByText("Chrome on Linux").first().waitFor({ timeout: 10000 });
  await page.screenshot({ path: `${OUT}/02-account.png`, fullPage: true });
  const cookies = await ctx.cookies();
  const access = cookies.find((c) => c.name === "th-portal-access");
  check("access cookie HttpOnly+Strict", access && access.httpOnly && access.sameSite === "Strict");
  const html = await page.content();
  check("no JWT in page", !/eyJ[A-Za-z0-9_-]{10,}\./.test(html));

  // 2. Update details, then sign out and sign back in
  await page.getByLabel("Full name").fill("Synthetic Tester Two");
  await page.getByRole("button", { name: "Save" }).first().click();
  await page.getByText("Your details have been updated.").first().waitFor({ timeout: 10000 });
  check("details saved", true);
  await page.getByRole("button", { name: "Sign out" }).first().click();
  await page.waitForURL("**/en/login");
  await page.goto(`${URLS.portal}/en/account`);
  check("account protected after logout", page.url().includes("/en/login"));
  await page.getByLabel("Mobile number").fill(phone);
  const loginCode = await otpFrom(page, () => page.getByRole("button", { name: "Send code" }).click());
  await page.getByLabel("Verification code").fill(loginCode);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL("**/en/account", { timeout: 15000 });
  check("login → account", await page.getByRole("heading", { name: /Synthetic Tester Two/ }).isVisible());

  // 3. Malayalam
  await page.getByRole("link", { name: /Switch language/ }).click();
  await page.waitForURL("**/ml/account");
  check("malayalam UI", await page.getByRole("heading", { name: /സ്വാഗതം/ }).isVisible());
  await page.screenshot({ path: `${OUT}/03-account-ml.png`, fullPage: true });

  // 4. A broker cannot use the portal
  const ctx2 = await browser.newContext();
  const p2 = await ctx2.newPage();
  await p2.goto(`${URLS.portal}/en/login`);
  await p2.getByLabel("Mobile number").fill("9000000004");
  const bcode = await otpFrom(p2, () => p2.getByRole("button", { name: "Send code" }).click());
  await p2.getByLabel("Verification code").fill(bcode);
  await p2.getByRole("button", { name: "Sign in" }).click();
  await p2.getByText(/cannot use this application/).waitFor({ timeout: 10000 });
  check("broker blocked from portal", !(await ctx2.cookies()).some((c) => c.name === "th-portal-access" && c.value));

  // 5. Broker dashboard sign-in works for the broker
  await p2.goto(`${URLS.broker}/en/login`);
  await p2.getByLabel("Mobile number").fill("9000000004");
  await p2.waitForTimeout(31000); // OTP resend cool-down for the same number
  const bcode2 = await otpFrom(p2, () => p2.getByRole("button", { name: "Send code" }).click());
  await p2.getByLabel("Verification code").fill(bcode2);
  await p2.getByRole("button", { name: "Sign in" }).click();
  await p2.waitForURL("**/en/dashboard", { timeout: 15000 });
  check("broker dashboard", await p2.getByRole("heading", { name: "Broker dashboard" }).isVisible());
  await p2.screenshot({ path: `${OUT}/04-broker.png`, fullPage: true });

  // 6. Admin: OTP + authenticator enrolment
  const ctx3 = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const p3 = await ctx3.newPage();
  p3.on("pageerror", (e) => errors.push(e.message));
  await p3.goto(`${URLS.admin}/en/login`);
  await p3.getByLabel("Mobile number").fill("9000000009");
  const acode = await otpFrom(p3, () => p3.getByRole("button", { name: "Send code" }).click());
  await p3.getByLabel("Verification code").fill(acode);
  await p3.getByRole("button", { name: "Sign in" }).click();
  const setupHeading = p3.getByRole("heading", { name: "Set up your authenticator" });
  const verifyHeading = p3.getByRole("heading", { name: "Authenticator check" });
  await Promise.race([setupHeading.waitFor(), verifyHeading.waitFor()]);
  if (await setupHeading.isVisible()) {
    await p3.locator("code").first().waitFor();
    await p3.screenshot({ path: `${OUT}/05-admin-mfa-setup.png`, fullPage: true });
    const secret = (await p3.locator("code").first().textContent()).trim();
    fs.writeFileSync(`${OUT}/admin-secret.txt`, secret);
    await p3.getByLabel("Authenticator code").fill(totp(secret));
    await p3.getByRole("button", { name: "Verify" }).click();
    await p3.getByRole("heading", { name: "Save your recovery codes" }).waitFor();
    check("recovery codes shown", (await p3.locator("ul li").count()) === 8);
    await p3.getByRole("button", { name: "I have saved my codes" }).click();
  } else {
    const secret = fs.readFileSync(`${OUT}/admin-secret.txt`, "utf8").trim();
    await p3.getByLabel("Authenticator code").fill(totp(secret, 1));
    await p3.getByRole("button", { name: "Verify" }).click();
  }
  await p3.waitForURL("**/en/dashboard", { timeout: 15000 });
  await p3.getByText("Total users").waitFor();
  check("admin dashboard", true);
  await p3.screenshot({ path: `${OUT}/06-admin-dashboard.png`, fullPage: true });
  await p3.getByRole("link", { name: "Users" }).click();
  await p3.getByRole("link", { name: "Synthetic Tester Two" }).first().click();
  await p3.getByText("Viewing this record has been recorded").waitFor();
  await p3.getByRole("button", { name: "Suspend account" }).click();
  await p3.getByRole("dialog").getByRole("button", { name: "Confirm" }).click();
  await p3.getByText("The account has been suspended.").first().waitFor();
  check("status updates without reload", await p3.getByRole("button", { name: "Reactivate account" }).isVisible());
  check("admin suspend", true);
  await p3.screenshot({ path: `${OUT}/07-admin-user.png`, fullPage: true });

  // The suspended user's session ends immediately
  await page.reload();
  await page.waitForURL("**/login**", { timeout: 15000 });
  check("suspended user signed out", page.url().includes("/login"));

  await p3.getByRole("link", { name: "Platform settings" }).click();
  await p3.getByText("auth.password_mode").waitFor();
  await p3.screenshot({ path: `${OUT}/08-admin-settings.png`, fullPage: true });
  await p3.getByRole("link", { name: "Audit log" }).click();
  await p3.getByText("admin.user_suspended").first().waitFor();
  check("audit log shows suspension", true);

  // 7. Public website (Malayalam, mobile width)
  const ctx4 = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
  const p4 = await ctx4.newPage();
  await p4.goto(`${URLS.public}/ml`);
  check("public ml", await p4.getByRole("heading", { level: 1 }).isVisible());
  await p4.screenshot({ path: `${OUT}/09-public-ml-mobile.png`, fullPage: true });
  const overflow = await p4.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  check("no horizontal scroll at 390px", !overflow);

  check("no page errors", errors.length === 0, errors.join(" | "));
  console.log(results.join("\n"));
  console.log(`Screenshots: ${OUT}`);
  await browser.close();
  if (results.some((r) => r.startsWith("FAIL"))) process.exit(1);
})().catch((e) => { console.log(results.join("\n")); console.error("E2E ERROR:", e.message); process.exit(1); });
