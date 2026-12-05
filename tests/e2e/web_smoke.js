// End-to-end smoke test of the four web apps against a running local stack.
// Synthetic data only: it registers a throwaway account and uses the seed_dev_data users.
// Needs ENVIRONMENT=development and SMS_PROVIDER=console (the API then returns dev_code),
// the backend with NUM_PROXIES=1, the apps on ports 3000-3003, and the seed users created with
// DEV_SEED_PASSWORD set to the same value as in this process. See documentation/TESTING.md.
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

const SEED_PASSWORD = process.env.DEV_SEED_PASSWORD;
if (!SEED_PASSWORD) throw new Error("Set DEV_SEED_PASSWORD to the password used for seed_dev_data.");
const TESTER_PASSWORD = "Synthetic-e2e-pass-" + crypto.randomBytes(4).toString("hex");
const TESTER_PASSWORD_2 = TESTER_PASSWORD + "-changed";
const TESTER_PASSWORD_3 = TESTER_PASSWORD + "-reset";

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

async function otpFrom(page, urlPart, trigger) {
  const [resp] = await Promise.all([page.waitForResponse((r) => r.url().includes(urlPart) && r.request().method() === "POST"), trigger()]);
  const body = await resp.json();
  if (!body.data?.dev_code) throw new Error("no dev_code: " + JSON.stringify(body));
  return body.data.dev_code;
}

/** D-16: mobile number or email + password, then the mobile OTP. Returns once the OTP is submitted. */
async function signIn(page, identifier, password) {
  await page.getByLabel("Mobile number or email").fill(identifier);
  await page.getByLabel("Password", { exact: true }).fill(password);
  const code = await otpFrom(page, "/api/auth/login", () => page.getByRole("button", { name: "Continue" }).click());
  await page.getByLabel("Verification code").fill(code);
  await page.getByRole("button", { name: "Sign in" }).click();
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
  const regCode = await otpFrom(page, "/api/auth/send-otp", () => page.getByRole("button", { name: "Send code" }).click());
  await page.getByLabel("Verification code").fill(regCode);
  await page.getByRole("button", { name: "Verify" }).click();
  await page.getByLabel("Full name").fill("Synthetic Tester");
  await page.getByLabel("Email address").fill(`tester${phone}@example.test`);
  await page.getByLabel("A parent or guardian").check();
  await page.getByLabel("Create a password").fill(TESTER_PASSWORD);
  await page.getByLabel("Confirm password").fill(TESTER_PASSWORD);
  await page.getByLabel("I confirm that I am 18").check();
  await page.getByLabel(/I have read and accept/).check();
  await page.screenshot({ path: `${OUT}/01-register-details.png`, fullPage: true });
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL((u) => u.pathname === "/en/account", { timeout: 15000 });
  check("register → account", await page.getByRole("heading", { name: /Welcome, Synthetic Tester/ }).isVisible());
  check("family workspace link shown", await page.getByRole("link", { name: /Family workspace/ }).isVisible());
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
  // Password alone never signs in: a wrong password gets a generic error and no code is sent.
  await page.getByLabel("Mobile number or email").fill(phone);
  await page.getByLabel("Password", { exact: true }).fill("not-the-password-1");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByText(/password, is incorrect/i).first().waitFor({ timeout: 10000 });
  check("wrong password rejected", !(await page.getByLabel("Verification code").isVisible()));
  await signIn(page, `tester${phone}@example.test`, TESTER_PASSWORD);
  await page.waitForURL((u) => u.pathname === "/en/account", { timeout: 15000 });
  check("email + password + OTP → account", await page.getByRole("heading", { name: /Synthetic Tester Two/ }).isVisible());

  // Change password: current password + new password + step-up code
  const passwordCard = page.locator("section", { has: page.getByRole("heading", { name: "Password", exact: true }) });
  await passwordCard.getByRole("button", { name: "Change password" }).click();
  await passwordCard.getByLabel("Current password").fill(TESTER_PASSWORD);
  await passwordCard.getByLabel("New password").fill(TESTER_PASSWORD_2);
  await passwordCard.getByLabel("Confirm password").fill(TESTER_PASSWORD_2);
  const stepUp = await otpFrom(page, "/api/backend/auth/send-otp", () => passwordCard.getByRole("button", { name: "Send code to my mobile" }).click());
  await passwordCard.getByLabel("Verification code").fill(stepUp);
  await passwordCard.getByRole("button", { name: "Save" }).click();
  await page.getByText(/password has been changed/i).first().waitFor({ timeout: 10000 });
  check("password changed", true);
  await page.screenshot({ path: `${OUT}/02b-password-changed.png`, fullPage: true });

  // Forgot password (signed out, in a fresh browser): SMS code + email code + new password
  const ctxReset = await browser.newContext();
  const pr = await ctxReset.newPage();
  await pr.goto(`${URLS.portal}/en/login`);
  await pr.getByRole("link", { name: "Forgot your password?" }).click();
  await pr.waitForURL("**/en/forgot-password");
  await pr.getByLabel("Mobile number or email").fill(phone);
  const [resetResp] = await Promise.all([
    pr.waitForResponse((r) => r.url().includes("/api/auth/password-reset-request")),
    pr.getByRole("button", { name: "Send codes" }).click(),
  ]);
  const devCodes = (await resetResp.json()).data.dev_codes;
  if (!devCodes) throw new Error("no dev_codes from password reset request");
  await pr.getByLabel("Code sent to your mobile").fill(devCodes.sms);
  await pr.getByLabel("Code sent to your email").fill(devCodes.email);
  await pr.getByLabel("New password").fill(TESTER_PASSWORD_3);
  await pr.getByLabel("Confirm password").fill(TESTER_PASSWORD_3);
  await pr.screenshot({ path: `${OUT}/02c-reset-password.png`, fullPage: true });
  await pr.getByRole("button", { name: "Reset password" }).click();
  await pr.getByText(/password has been reset/i).first().waitFor({ timeout: 10000 });
  check("password reset", true);
  await ctxReset.close();

  // The reset signed out every device, including this one.
  await page.reload();
  await page.waitForURL("**/login**", { timeout: 15000 });
  check("reset signs out other devices", page.url().includes("/login"));
  await signIn(page, phone, TESTER_PASSWORD_3);
  await page.waitForURL((u) => u.pathname === "/en/account", { timeout: 15000 });
  check("sign in with reset password", await page.getByRole("heading", { name: /Synthetic Tester Two/ }).isVisible());

  // 3. Malayalam
  await page.getByRole("link", { name: /Switch language/ }).click();
  await page.waitForURL((u) => u.pathname === "/ml/account");
  check("malayalam UI", await page.getByRole("heading", { name: /സ്വാഗതം/ }).isVisible());
  await page.screenshot({ path: `${OUT}/03-account-ml.png`, fullPage: true });

  // 4. A broker cannot use the portal
  const ctx2 = await browser.newContext();
  const p2 = await ctx2.newPage();
  await p2.goto(`${URLS.portal}/en/login`);
  await signIn(p2, "9000000004", SEED_PASSWORD);
  await p2.getByText(/cannot use this application/).waitFor({ timeout: 10000 });
  check("broker blocked from portal", !(await ctx2.cookies()).some((c) => c.name === "th-portal-access" && c.value));

  // 5. Broker dashboard sign-in works for the broker
  await p2.goto(`${URLS.broker}/en/login`);
  await p2.waitForTimeout(31000); // OTP resend cool-down for the same number
  await signIn(p2, "9000000004", SEED_PASSWORD);
  await p2.waitForURL((u) => u.pathname === "/en/dashboard", { timeout: 15000 });
  const brokerHeading = p2.getByRole("heading", { level: 1, name: /^(Overview|Broker application)$/ });
  check("broker dashboard", await brokerHeading.waitFor({ timeout: 10000 }).then(() => true, () => false));
  await p2.screenshot({ path: `${OUT}/04-broker.png`, fullPage: true });

  // 6. Admin: password + OTP + authenticator enrolment
  const ctx3 = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const p3 = await ctx3.newPage();
  p3.on("pageerror", (e) => errors.push(e.message));
  await p3.goto(`${URLS.admin}/en/login`);
  await signIn(p3, "9000000009", SEED_PASSWORD);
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
  await p3.waitForURL((u) => u.pathname === "/en/dashboard", { timeout: 15000 });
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
  await p3.getByText("auth.login_challenge_ttl_seconds").waitFor();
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
