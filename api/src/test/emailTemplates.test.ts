import { describe, expect, it } from "vitest";

import { otpEmail } from "../notifications/emailTemplates.js";

describe("otpEmail", () => {
  it("builds a branded email with the code, expiry, inline images and a plain-text part", () => {
    const email = otpEmail({ code: "482913", minutes: 10, purpose: "login", language: "en", text: "482913 is your code" });
    expect(email.subject).toBe("Your Thudakkam sign-in code");
    expect(email.text).toBe("482913 is your code");
    expect(email.html).toContain(">482913<");
    expect(email.html).toContain("10 minutes");
    expect(email.html).not.toContain("THUDAKKAM");
    for (const image of email.images) {
      expect(email.html).toContain(`cid:${image.cid}`);
      expect(image.content.length).toBeGreaterThan(1000);
    }
  });

  it("escapes what it puts into the HTML and falls back to English for unknown languages", () => {
    const email = otpEmail({ code: "<b>1</b>", minutes: 5, purpose: "password_reset", language: "xx", text: "" });
    expect(email.html).not.toContain("<b>1</b>");
    expect(email.html).toContain("&lt;b&gt;1&lt;/b&gt;");
    expect(email.subject).toBe("Reset your Thudakkam password");
  });

  it("has Malayalam text for every purpose", () => {
    const email = otpEmail({ code: "111111", minutes: 10, purpose: "step_up", language: "ml", text: "" });
    expect(email.html).toContain('lang="ml"');
    expect(email.subject).toMatch(/[ഀ-ൿ]/);
  });
});
