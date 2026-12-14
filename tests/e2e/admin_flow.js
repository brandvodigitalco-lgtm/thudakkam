// Phase 5 end-to-end test: admin & platform management across the admin dashboard (port 3003) and
// the member portal (port 3001). Needs the admin authenticator enrolled by web_smoke.js (its secret
// is read from E2E_OUT/admin-secret.txt) and the synthetic seed (seed_dev_data with
// DEV_SEED_PASSWORD). Synthetic data only. The script tidies up after earlier runs, so it can be
// run again; profile review needs the seeded submitted profile (candidate.three), which this script
// returns to "submitted" at the end.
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
const SECRET_FILE = path.join(OUT, "admin-secret.txt");
if (!fs.existsSync(SECRET_FILE)) throw new Error("Run web_smoke.js first: it enrols the admin authenticator.");

const results = [];
const check = (name, ok, extra = "") => results.push(`${ok ? "PASS" : "FAIL"} ${name} ${extra}`);
const visible = (locator, timeout = 10000) => locator.first().waitFor({ timeout }).then(() => true, () => false);
const shot = (page, name) => page.screenshot({ path: path.join(OUT, `admin-${name}.png`), fullPage: true });
const stamp = Date.now().toString(36);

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

/** Click and wait for the BFF call to finish; returns the response status. */
async function act(page, urlPart, click) {
  const [resp] = await Promise.all([
    page.waitForResponse((r) => r.url().includes(urlPart) && r.request().method() !== "GET"),
    click(),
  ]);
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

async function settle(page) {
  await page.waitForLoadState("networkidle").catch(() => undefined);
}

async function dialogConfirm(page, fieldLabel, text, buttonName) {
  const dialog = page.getByRole("dialog");
  if (fieldLabel) await dialog.getByLabel(fieldLabel).fill(text);
  return dialog.getByRole("button", { name: buttonName });
}

(async () => {
  const browser = await chromium.launch();
  const ctx = () => browser.newContext({ viewport: { width: 1280, height: 900 } });
  const cand = await (await ctx()).newPage();
  const adm = await (await ctx()).newPage();
  const asha = await (await ctx()).newPage();
  let savedLimits = null;
  try {
    await signIn(adm, ADMIN, "superadmin@example.test");
    await adm.getByLabel("Authenticator code").fill(totp(fs.readFileSync(SECRET_FILE, "utf8").trim(), 1));
    await adm.getByRole("button", { name: "Verify" }).click();
    await adm.waitForURL((u) => u.pathname === "/en/dashboard", { timeout: 15000 });
    await signIn(cand, PORTAL, "candidate.one@example.test", /\/(en\/)?(account|candidate\/profile)/);
    check("admin (with authenticator) and candidate signed in", true);

    // ---- tidy up earlier runs: maintenance off, earlier open reports closed
    const settingsNow = await bff(adm, "GET", "admin/settings/");
    const maint = settingsNow.json.data.items.find((i) => i.key === "platform.maintenance_mode");
    if (maint.value) {
      await bff(adm, "PATCH", "admin/settings/", { values: { "platform.maintenance_mode": false }, reason_code: "e2e", reason_text: "E2E cleanup" });
    }
    // Repeated runs would hit the real per-day limits; raise them for this run and restore them at the end.
    const LIMITS = ["verification.submissions_per_day", "support.cases_per_day", "moderation.reports_per_day"];
    savedLimits = Object.fromEntries(LIMITS.map((k) => [k, settingsNow.json.data.items.find((i) => i.key === k).value]));
    await bff(adm, "PATCH", "admin/settings/", { values: Object.fromEntries(LIMITS.map((k) => [k, 100])), reason_code: "e2e", reason_text: "E2E run" });
    for (const status of ["open", "under_review"]) {
      const open = await bff(adm, "GET", `admin/reports/?status=${status}`);
      for (const r of open.json.data) {
        await bff(adm, "POST", `admin/reports/${r.id}/take/`, {});
        await bff(adm, "POST", `admin/reports/${r.id}/close/`, { outcome: "dismissed", note: "E2E cleanup", malicious: false });
      }
    }

    // ---- dashboard shows live figures and the work queues
    await adm.goto(`${ADMIN}/en/dashboard`);
    check("dashboard shows work queues", await visible(adm.getByText("Identity checks waiting")));
    check("dashboard shows recent admin actions", await visible(adm.getByText("Recent admin actions")));
    await shot(adm, "01-dashboard");

    // ---- candidate: profile status and identity verification upload
    await cand.goto(`${PORTAL}/en/candidate/profile`);
    check("candidate sees profile status", await visible(cand.getByText("Your profile is approved and visible to other members.")));
    await cand.goto(`${PORTAL}/en/candidate/verification`);
    await settle(cand);
    const withdraw = cand.getByRole("button", { name: "Withdraw" });
    if (await withdraw.count()) {
      await act(cand, "/withdraw", () => withdraw.first().click());
      await settle(cand);
    }
    const png = await cand.screenshot({ clip: { x: 0, y: 0, width: 320, height: 200 } });
    await cand.getByLabel("Document type").selectOption("passport");
    await cand.getByLabel("Front of the document").setInputFiles({ name: "front.png", mimeType: "image/png", buffer: png });
    const up = await act(cand, "/candidate/verification", () => cand.getByRole("button", { name: "Send for verification" }).click());
    check("candidate uploads identity document", up === 201, `status=${up}`);
    check("verification is waiting for review", await visible(cand.getByText("Our team is checking your document.")));
    await shot(cand, "02-candidate-verification");

    // ---- candidate: support request and a report
    await cand.goto(`${PORTAL}/en/support`);
    await cand.getByRole("button", { name: "New request" }).click();
    await cand.getByLabel("Topic").selectOption("account");
    await cand.getByLabel("Subject").fill(`E2E question ${stamp}`);
    await cand.getByLabel("Describe your question").fill("Synthetic end-to-end support question.");
    const [caseResp] = await Promise.all([
      cand.waitForResponse((r) => r.url().includes("/api/backend/support/cases") && r.request().method() === "POST"),
      cand.getByRole("button", { name: "Send request" }).click(),
    ]);
    const caseId = (await caseResp.json()).data?.id;
    check("candidate opens a support request", caseResp.status() === 201 && !!caseId, `status=${caseResp.status()}`);

    const search = await bff(cand, "GET", "candidate/search/");
    const target = (search.json?.data ?? [])[0];
    const report = target
      ? await bff(cand, "POST", "reports/", { category: "other", description: `Synthetic E2E report ${stamp}.`, profile_id: target.id })
      : { status: 0 };
    const reportId = report.json?.data?.id;
    check("candidate files a report", report.status === 201 && !!reportId, `status=${report.status}`);
    await cand.goto(`${PORTAL}/en/account/reports`);
    check("candidate sees own report", await visible(cand.getByText("Reports you have made")) && (await visible(cand.getByText("Something else"))));

    // ---- admin: identity verification (take, view document, ask to upload again)
    const vlist = await bff(adm, "GET", "admin/verification/?status=pending");
    const vcase = vlist.json.data.find((c) => c.document_type === "passport");
    await adm.goto(`${ADMIN}/en/verification/${vcase.id}`);
    check("verification documents hidden until taken", !(await visible(adm.getByRole("button", { name: "Show front" }), 2000)));
    const take = await act(adm, "/assign", () => adm.getByRole("button", { name: "Take this case" }).click());
    check("admin takes verification case", take === 200, `status=${take}`);
    await adm.getByRole("button", { name: "Show front" }).click();
    const loaded = await adm
      .waitForFunction(() => {
        const el = document.querySelector('img[alt="Identity document image"]');
        return !!el && el.complete && el.naturalWidth > 0;
      }, null, { timeout: 15000 })
      .then(() => true, () => false);
    check("document streams to the assigned reviewer", loaded);
    await shot(adm, "03-verification");
    await adm.getByRole("button", { name: "Ask to upload again" }).first().click();
    const vbtn = await dialogConfirm(adm, "Reason (the member will see this)", "Please upload a sharper photo.", /Ask to upload again|Confirm/);
    const vdec = await act(adm, "/decision", () => vbtn.last().click());
    check("admin asks for a new upload", vdec === 200, `status=${vdec}`);
    await cand.goto(`${PORTAL}/en/candidate/verification`);
    check("candidate sees resubmission request", await visible(cand.getByText("Please upload a clearer copy of your document.")));

    // ---- admin: report → warning → resolved
    await adm.goto(`${ADMIN}/en/reports/${reportId}`);
    check("report detail hides reporter contact", !(await adm.locator("main").innerText().catch(() => "")).includes("900000000"));
    const rtake = await act(adm, "/take", () => adm.getByRole("button", { name: "Take this case" }).click());
    check("admin takes report", rtake === 200, `status=${rtake}`);
    await adm.getByLabel("Action").selectOption("warning");
    await adm.getByLabel("Reason (the member will see this)").fill("Synthetic warning from the E2E test.");
    const warn = await act(adm, "/admin/moderation/actions", () => adm.getByRole("button", { name: "Apply" }).click());
    check("admin applies a warning", warn === 201, `status=${warn}`);
    await adm.getByRole("button", { name: "Resolve" }).click();
    const rbtn = await dialogConfirm(adm, "Note (required)", "Warning given.", "Confirm");
    const rclose = await act(adm, "/close", () => rbtn.click());
    check("admin resolves report", rclose === 200, `status=${rclose}`);
    await settle(adm);
    // Lift the warning again so later runs start from a clean account.
    const lift = adm.getByRole("button", { name: "Lift" });
    if (await lift.count()) {
      await lift.first().click();
      const lbtn = await dialogConfirm(adm, "Reason", "E2E cleanup", "Confirm");
      await act(adm, "/lift", () => lbtn.click());
    }
    await shot(adm, "04-report");

    // ---- admin: support reply and internal note
    await adm.goto(`${ADMIN}/en/support/${caseId}`);
    await adm.getByLabel("Internal note (staff only)").check();
    await adm.getByLabel("Internal note", { exact: true }).fill(`Internal E2E note ${stamp}`);
    const note = await act(adm, "/messages", () => adm.getByRole("button", { name: "Add note" }).click());
    check("admin adds internal note", note === 201, `status=${note}`);
    await adm.getByLabel("Internal note (staff only)").uncheck();
    await adm.getByLabel("Reply to the member").fill(`Hello from support ${stamp}`);
    const reply = await act(adm, "/messages", () => adm.getByRole("button", { name: "Send reply" }).click());
    check("admin replies to member", reply === 201, `status=${reply}`);
    await shot(adm, "05-support");
    await cand.goto(`${PORTAL}/en/support/${caseId}`);
    check("member sees the reply", await visible(cand.getByText(`Hello from support ${stamp}`)));
    check("member never sees the internal note", !(await cand.locator("body").innerText()).includes(`Internal E2E note ${stamp}`));
    await shot(cand, "06-member-support");

    // ---- maintenance mode through the settings page, then undo from the history
    await adm.goto(`${ADMIN}/en/settings`);
    await adm.getByLabel("Maintenance mode").selectOption("true");
    await adm.getByRole("button", { name: /Review 1 change/ }).click();
    const sbtn = await dialogConfirm(adm, "Reason", "E2E maintenance check", "Confirm");
    const save = await act(adm, "/admin/settings", () => sbtn.click());
    check("admin turns maintenance on", save === 200, `status=${save}`);
    await cand.goto(`${PORTAL}/en/account`);
    const blocked = await bff(cand, "GET", "notifications/");
    check("member API answers 503 during maintenance", blocked.status === 503, `status=${blocked.status}`);
    check("member sees maintenance banner", await visible(cand.getByText("Thudakkam is down for maintenance. Please try again in a little while.")));
    await shot(cand, "07-maintenance");
    await adm.reload();
    await settle(adm);
    await adm.getByRole("button", { name: "Undo this change" }).first().click();
    const ubtn = await dialogConfirm(adm, "Reason", "E2E done", "Confirm");
    const undo = await act(adm, "/rollback", () => ubtn.click());
    check("admin undoes the change from history", undo === 200, `status=${undo}`);
    const after = await bff(cand, "GET", "notifications/");
    check("members are back after undo", after.status === 200, `status=${after.status}`);
    await shot(adm, "08-settings");

    // ---- profile review: ask for changes; the candidate resubmits
    const plist = await bff(adm, "GET", "admin/profiles/?status=submitted");
    const pending = plist.json.data.find((p) => (p.display_name || "").includes("Asha"));
    if (pending) {
      await adm.goto(`${ADMIN}/en/profiles/${pending.id}`);
      check("profile detail renders", await visible(adm.getByText("Review summary")));
      await adm.getByRole("button", { name: "Ask for changes" }).first().click();
      const pbtn = await dialogConfirm(adm, "Reason (the member will see this)", "Please add more about your family.", /Ask for changes|Confirm/);
      const pdec = await act(adm, "/decision", () => pbtn.last().click());
      check("admin asks for profile changes", pdec === 200, `status=${pdec}`);
      await shot(adm, "09-profile");
      await signIn(asha, PORTAL, "candidate.three@example.test", /\/(en\/)?(account|candidate\/profile)/);
      await asha.goto(`${PORTAL}/en/candidate/profile`);
      check("candidate sees requested changes", await visible(asha.getByText("Please add more about your family.")));
      const resub = await act(asha, "/candidate/profile/submit", () => asha.getByRole("button", { name: "Submit for review" }).click());
      check("candidate resubmits profile", resub === 200, `status=${resub}`);
    } else {
      results.push("SKIP profile review (no submitted synthetic profile: re-run seed_dev_data)");
    }

    // ---- roles, Malayalam and narrow screens
    await adm.goto(`${ADMIN}/en/roles`);
    check("roles page renders", await visible(adm.getByText("Super admins always have every permission.")));
    await shot(adm, "10-roles");
    await adm.goto(`${ADMIN}/ml/dashboard`);
    await settle(adm);
    check("Malayalam admin dashboard", /[ഀ-ൿ]{3,}/.test(await adm.locator("main").innerText()));
    await adm.setViewportSize({ width: 390, height: 844 });
    for (const p of ["reports", "verification", "support"]) {
      await adm.goto(`${ADMIN}/en/${p}`);
      await settle(adm);
      const overflow = await adm.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      check(`no horizontal scroll at 390px on /${p}`, overflow <= 1, `overflow=${overflow}`);
    }
    await shot(adm, "11-mobile");
  } catch (error) {
    check("unexpected error", false, String(error).split("\n")[0]);
    await shot(adm, "zz-admin-error").catch(() => undefined);
    await shot(cand, "zz-candidate-error").catch(() => undefined);
  } finally {
    if (savedLimits) {
      await bff(adm, "PATCH", "admin/settings/", { values: savedLimits, reason_code: "e2e", reason_text: "E2E run finished" }).catch(() => undefined);
    }
    await browser.close();
  }
  console.log(results.join("\n"));
  const failed = results.filter((r) => r.startsWith("FAIL")).length;
  const passed = results.filter((r) => r.startsWith("PASS")).length;
  console.log(`\n${passed}/${passed + failed} passed`);
  process.exit(failed ? 1 : 0);
})();
