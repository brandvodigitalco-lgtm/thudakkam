/** Fill the sign-in form's "Mobile number | Email" switch with a phone number or an email. */
async function fillSignInId(page, identifier) {
  const id = String(identifier);
  if (id.includes("@")) {
    // A click before the page has hydrated does nothing, so retry until the tab is selected.
    const tab = page.getByRole("tab", { name: "Email" });
    for (let i = 0; i < 20 && (await tab.getAttribute("aria-selected")) !== "true"; i++) {
      await tab.click();
      await page.waitForTimeout(250);
    }
    await page.getByRole("textbox", { name: "Email", exact: true }).fill(id);
  } else {
    await page.getByRole("textbox", { name: "Mobile number", exact: true }).fill(id.replace(/^\+91/, ""));
  }
}

module.exports = { fillSignInId };
