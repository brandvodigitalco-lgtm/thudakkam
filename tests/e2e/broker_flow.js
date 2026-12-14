// Phase 4 end-to-end test: broker ⇄ candidate consent flow across the broker dashboard (port
// 3002) and the portal (port 3001), plus the admin broker pages (port 3003) when web_smoke.js has
// already enrolled the admin authenticator (its secret is read from E2E_OUT/admin-secret.txt).
// Synthetic data only: run seed_dev_data with DEV_SEED_PASSWORD first (it seeds an approved
// synthetic broker). The script cleans up its previous runs so it can be re-run.
const { chromium } = require("playwright");
const { fillSignInId } = require("./signin");
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");

const OUT = process.env.E2E_OUT || path.join(os.tmpdir(), "thudakkam-e2e");
fs.mkdirSync(OUT, { recursive: true });
const PORTAL = process.env.PORTAL_URL || "http://localhost:3001";
const BROKER = process.env.BROKER_URL || "http://localhost:3002";
const ADMIN = process.env.ADMIN_URL || "http://localhost:3003";
const SEED_PASSWORD = process.env.DEV_SEED_PASSWORD;
if (!SEED_PASSWORD) throw new Error("Set DEV_SEED_PASSWORD to the password used for seed_dev_data.");

const results = [];
const check = (name, ok, extra = "") => results.push(`${ok ? "PASS" : "FAIL"} ${name} ${extra}`);
const visible = (locator, timeout = 10000) => locator.first().waitFor({ timeout }).then(() => true, () => false);
const shot = (page, name) => page.screenshot({ path: path.join(OUT, `broker-${name}.png`), fullPage: true });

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

async function drain(page, button, run) {
  for (let n = await button.count(); n > 0; n = await button.count()) {
    await run();
    for (let i = 0; i < 50 && (await button.count()) >= n; i++) await page.waitForTimeout(200);
  }
}

async function settle(page) {
  await page.waitForLoadState("networkidle").catch(() => undefined);
}

(async () => {
  const browser = await chromium.launch();
  const cand = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  const brok = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  try {
    await signIn(cand, PORTAL, "candidate.one@example.test", /\/(en\/)?(account|candidate\/profile)/);
    await signIn(brok, BROKER, "broker@example.test", /\/en\/dashboard/);
    check("candidate and broker signed in", true);
    check("approved broker sees overview", await visible(brok.getByRole("heading", { level: 1, name: "Overview" })));
    await shot(brok, "01-overview");

    // ---- clean up earlier runs
    await cand.goto(`${PORTAL}/en/candidate/brokers`);
    await settle(cand);
    await drain(cand, cand.getByRole("button", { name: "Choose what they can do" }), async () => {
      await cand.getByRole("button", { name: "Choose what they can do" }).first().click();
      await cand.getByRole("button", { name: "Remove broker" }).first().click();
      await act(cand, "/revoke", () => cand.getByRole("dialog").getByRole("button", { name: "Remove broker" }).click());
    });
    await cand.goto(`${PORTAL}/en/candidate/interests`);
    await cand.getByRole("tab", { name: "Sent" }).click();
    await settle(cand);
    await drain(cand, cand.getByRole("button", { name: "Withdraw" }), () =>
      act(cand, "/api/backend/candidate/interests/", () => cand.getByRole("button", { name: "Withdraw" }).first().click()),
    );
    await brok.goto(`${BROKER}/en/dashboard/invitations`);
    await settle(brok);
    await drain(brok, brok.getByRole("button", { name: "Withdraw" }), async () => {
      await brok.getByRole("button", { name: "Withdraw" }).first().click();
      await act(brok, "/revoke", () => brok.getByRole("dialog").getByRole("button", { name: "Withdraw" }).click());
    });

    // ---- invitation: only the candidate can accept, and accepting grants nothing
    await brok.getByLabel("Client name (for you)").fill("Anu (E2E)");
    await brok.getByLabel("Send by").selectOption("phone");
    await brok.getByLabel("Mobile number").fill("+919000000001");
    const inv = await act(brok, "/brokers/invitations", () => brok.getByRole("button", { name: "Send invitation" }).click());
    check("broker sends invitation", inv === 201, `status=${inv}`);
    await settle(brok);
    check("invitation shows masked contact only", !(await brok.locator("main").innerText()).includes("9000000001"));
    await shot(brok, "02-invitations");

    await cand.goto(`${PORTAL}/en/candidate/brokers`);
    await settle(cand);
    check("candidate sees invitation", await visible(cand.getByText(/Joseph Broker.*would like to help/)));
    const acc = await act(cand, "/accept", () => cand.getByRole("button", { name: "Accept" }).first().click());
    check("candidate accepts", acc === 200, `status=${acc}`);
    await settle(cand);
    check("no permissions after accepting", await visible(cand.getByText("This broker can't do anything yet")));

    await brok.goto(`${BROKER}/en/dashboard/clients`);
    await settle(brok);
    await brok.getByRole("link", { name: "Anu (E2E)" }).first().click();
    await brok.waitForURL(/\/dashboard\/clients\/[0-9a-f-]+/);
    const workspaceUrl = brok.url().split("?")[0];
    await settle(brok);
    check("workspace shows no permissions", await visible(brok.getByText("No permissions granted yet.")));
    await brok.getByRole("tab", { name: /Profile/ }).click();
    check("profile tab locked without consent", await visible(brok.getByText(/hasn't given you “View profile”/)));
    await shot(brok, "03-locked");

    // ---- candidate grants least-privilege permissions
    await cand.getByRole("button", { name: "Choose what they can do" }).first().click();
    for (const label of ["View profile", "Suggest matches", "See interest status"]) await cand.getByLabel(label).check();
    const grant = await act(cand, "/permissions", () => cand.getByRole("button", { name: "Save", exact: true }).click());
    check("candidate grants permissions", grant === 200, `status=${grant}`);
    await shot(cand, "04-permissions");

    await brok.goto(`${workspaceUrl}?tab=profile`);
    await settle(brok);
    check("broker views profile after consent", await visible(brok.getByText("You can view this profile")));
    check("no edit without edit permission", (await brok.getByRole("button", { name: "Edit" }).count()) === 0);

    // ---- assisted matching: save, share; the candidate decides
    await brok.getByRole("tab", { name: "Find matches" }).click();
    await settle(brok);
    const card = brok.locator("article").filter({ hasText: "Arjun" }).first();
    check("eligible match found", await visible(card));
    check("no interest button without send permission", (await card.getByRole("button", { name: "Send interest for client" }).count()) === 0);
    await card.getByRole("button", { name: "Save as suggestion" }).click();
    await brok.getByRole("dialog").getByLabel("Note for your client").fill("Same city, similar background.");
    const sv = await act(brok, "/suggestions", () => brok.getByRole("dialog").getByRole("button", { name: "Save as suggestion" }).click());
    check("suggestion saved", sv === 201, `status=${sv}`);
    await brok.getByRole("tab", { name: "Suggestions" }).click();
    await settle(brok);
    const sh = await act(brok, "/share", () => brok.getByRole("button", { name: "Share with client" }).first().click());
    check("suggestion shared", sh === 200, `status=${sh}`);
    await shot(brok, "05-suggestions");

    await cand.goto(`${PORTAL}/en/candidate/brokers`);
    await settle(cand);
    check("candidate sees shared suggestion", await visible(cand.getByText(/Suggested by Joseph Broker/)));
    const ap = await act(cand, "/approve", () => cand.getByRole("button", { name: "Send interest" }).first().click());
    check("candidate approves suggestion (sends interest)", ap === 200, `status=${ap}`);
    await settle(cand);
    check("broker activity visible to candidate", await visible(cand.getByText("Shared a suggestion")));
    await shot(cand, "06-candidate-brokers");

    await brok.goto(`${workspaceUrl}?tab=interests`);
    await settle(brok);
    const statusText = await brok.locator("main").innerText();
    check("broker sees interest status only", statusText.includes("Sent") && !/Accept|Decline/.test((await brok.locator("main button").allInnerTexts()).join(" ")));

    // ---- plan page: free plan, server-side limits, no unapproved prices
    await brok.goto(`${BROKER}/en/dashboard/plan`);
    await settle(brok);
    const planText = await brok.locator("main").innerText();
    check("plan and usage shown", planText.includes("Usage on Free") && planText.includes("Client usage counts"));
    // Phase 6: real prices are still undecided (D-2). The only prices offered are seed_dev_data
    // placeholders, and each must carry the "Test price" label.
    const priceButtons = await brok.getByRole("button", { name: /month/ }).count();
    const testLabels = await brok.getByText("Test price", { exact: true }).count();
    check("only placeholder prices offered, each labelled", priceButtons === testLabels, `prices=${priceButtons} labelled=${testLabels}`);
    await shot(brok, "07-plan");

    // ---- Malayalam and mobile layout
    await brok.goto(`${BROKER}/ml/dashboard/clients`);
    await settle(brok);
    const ml = await brok.locator("body").innerText();
    check("Malayalam broker UI", ml.includes("ക്ലയന്റുകൾ") && ml.includes("ക്ഷണങ്ങൾ"));
    await brok.setViewportSize({ width: 390, height: 844 });
    await brok.goto(`${workspaceUrl}?tab=overview`);
    await settle(brok);
    const overflow = await brok.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    check("no horizontal scroll at 390px", overflow <= 1, `overflow=${overflow}`);
    await shot(brok, "08-mobile");
    await brok.setViewportSize({ width: 1280, height: 900 });

    // ---- revocation is immediate
    await cand.getByRole("button", { name: "Choose what they can do" }).first().click();
    await cand.getByRole("button", { name: "Remove broker" }).first().click();
    const rv = await act(cand, "/revoke", () => cand.getByRole("dialog").getByRole("button", { name: "Remove broker" }).click());
    check("candidate removes broker", rv === 200, `status=${rv}`);
    await brok.goto(`${workspaceUrl}?tab=profile`);
    await settle(brok);
    check("broker loses access immediately", !(await visible(brok.getByText("You can view this profile"), 3000)));
    await shot(brok, "09-revoked");

    // ---- admin broker pages (needs the authenticator enrolled by web_smoke.js)
    const secretFile = path.join(OUT, "admin-secret.txt");
    if (fs.existsSync(secretFile)) {
      const adm = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
      await signIn(adm, ADMIN, "superadmin@example.test");
      await adm.getByLabel("Authenticator code").fill(totp(fs.readFileSync(secretFile, "utf8").trim(), 1));
      await adm.getByRole("button", { name: "Verify" }).click();
      await adm.waitForURL((u) => u.pathname === "/en/dashboard", { timeout: 15000 });
      await adm.goto(`${ADMIN}/en/brokers`);
      await adm.getByLabel("Status").selectOption("approved");
      await adm.getByRole("link", { name: "Joseph Broker" }).first().click();
      check("admin broker detail", await visible(adm.getByText("Synthetic Marriage Bureau")));
      check("admin can suspend approved broker", await visible(adm.getByRole("button", { name: "Suspend" })));
      await shot(adm, "10-admin-broker");
      await adm.goto(`${ADMIN}/en/plans`);
      await adm.getByLabel("Audience").selectOption("broker");
      check("admin plans page", await visible(adm.getByText(/\(broker_starter\)/)));
      await shot(adm, "11-admin-plans");
    } else {
      results.push("SKIP admin broker pages (run web_smoke.js first to enrol the admin authenticator)");
    }
  } catch (error) {
    check("unexpected error", false, String(error).split("\n")[0]);
    await shot(brok, "zz-broker-error").catch(() => undefined);
    await shot(cand, "zz-candidate-error").catch(() => undefined);
  } finally {
    await browser.close();
  }
  console.log(results.join("\n"));
  const failed = results.filter((r) => r.startsWith("FAIL")).length;
  console.log(`\n${results.length - failed}/${results.length - results.filter((r) => r.startsWith("SKIP")).length} passed`);
  process.exit(failed ? 1 : 0);
})();
