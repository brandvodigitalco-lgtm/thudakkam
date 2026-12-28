import mobileEn from "../i18n/mobile.en.json";
import mobileMl from "../i18n/mobile.ml.json";
import { hasKey, translate } from "../i18n/translate";

describe("translate", () => {
  it("reads shared web text and app-only text", () => {
    expect(translate("en", "auth.signInTitle")).toBe("Sign in");
    expect(translate("en", "mobile.home")).toBe("Home");
    expect(translate("ml", "mobile.home")).toBe("ഹോം");
  });

  it("fills in parameters and leaves unknown ones alone", () => {
    expect(translate("en", "mobile.homeGreeting", { name: "Anu" })).toBe("Hello, Anu");
    expect(translate("en", "mobile.homeGreeting")).toBe("Hello, {name}");
  });

  it("falls back to the key when text is missing", () => {
    expect(translate("ml", "nope.missing")).toBe("nope.missing");
  });

  it("has the same app-only keys and parameters in English and Malayalam", () => {
    expect(Object.keys(mobileMl).sort()).toEqual(Object.keys(mobileEn).sort());
    const params = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();
    for (const [key, text] of Object.entries(mobileEn)) {
      expect(params((mobileMl as Record<string, string>)[key])).toEqual(params(text));
    }
  });

  it("never uses the election/job word for a profile owner", () => {
    for (const text of Object.values(mobileMl)) {
      expect(text).not.toMatch(/സ്ഥാനാർത്ഥി|ഉദ്യോഗാർത്ഥി/);
    }
  });

  it("finds every shared key the screens use", () => {
    const used = [
      "auth.codeHint", "auth.codeLabel", "auth.verify", "auth.resendIn", "auth.resendCode", "auth.signInTitle",
      "auth.signInSubtitle", "auth.identifierLabel", "auth.identifierHint", "auth.passwordLabel", "auth.continue",
      "auth.forgotPassword", "auth.noAccount", "auth.startOver", "auth.registerTitle", "auth.registerSubtitle",
      "auth.detailsTitle", "auth.phoneLabel", "auth.phoneHint", "auth.phoneOnly", "auth.sendCode", "auth.haveAccount",
      "auth.changeNumber", "auth.verified", "auth.accountType_candidate", "auth.accountType_candidate_hint",
      "auth.accountType_guardian", "auth.accountType_guardian_hint", "auth.fullName", "auth.email", "auth.emailHint",
      "auth.createPassword", "auth.passwordRules", "auth.confirmPassword", "auth.passwordMismatch", "auth.adultConfirm",
      "auth.termsAccept", "auth.readTerms", "auth.readPrivacy", "auth.createAccount", "auth.resetTitle",
      "auth.resetIntro", "auth.resetSendCodes", "auth.resetCodesIntro", "auth.smsCodeLabel", "auth.emailCodeLabel",
      "auth.newPassword", "auth.resetSubmit", "auth.resetDone", "auth.resendCodes", "auth.backToSignIn",
      "account.title", "account.details", "account.phone", "account.phoneFixed", "account.emailTitle",
      "account.detailsSaved", "account.sessionsTitle", "account.sessionsIntro", "account.unknownDevice",
      "account.thisDevice", "account.lastActive", "account.signOutDevice", "account.signOutAll",
      "common.register", "common.signIn", "common.signOut", "common.cancel", "common.save", "common.language",
      "common.english", "common.malayalam", "common.back", "errors.network", "errors.generic",
      "errors.sessionExpired", "errors.use_admin_dashboard",
    ];
    for (const key of used) {
      expect([key, hasKey("en", key)]).toEqual([key, true]);
      expect([key, hasKey("ml", key)]).toEqual([key, true]);
    }
  });
});
