import en from "../i18n/en.json";
import ml from "../i18n/ml.json";
import { isLocale, switchLocalePath, translate } from "../i18n";

function keys(obj: object, prefix = ""): string[] {
  return Object.entries(obj).flatMap(([k, v]) => (typeof v === "object" ? keys(v, `${prefix}${k}.`) : [`${prefix}${k}`]));
}

describe("i18n", () => {
  it("has identical keys in English and Malayalam", () => {
    expect(keys(ml).sort()).toEqual(keys(en).sort());
  });

  it("interpolates placeholders and falls back to the key", () => {
    expect(translate("en", "common.pageOf", { page: 2, total: 5 })).toBe("Page 2 of 5");
    expect(translate("ml", "common.pageOf", { page: 2, total: 5 })).toBe("പേജ് 2 / 5");
    expect(translate("en", "does.not.exist")).toBe("does.not.exist");
  });

  it("switches the locale segment of a path", () => {
    expect(switchLocalePath("/en/account", "ml")).toBe("/ml/account");
    expect(switchLocalePath("/ml", "en")).toBe("/en");
    expect(switchLocalePath("/", "ml")).toBe("/ml");
    expect(isLocale("ta")).toBe(false);
  });
});
