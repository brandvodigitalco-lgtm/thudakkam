/** Message templates (same text as the Django backend's templates registry). `{name}` placeholders. */
import { translate, type Language } from "../core/i18n.js";

const TEMPLATES: Record<string, string> = {
  "otp.sms": "{code} is your THUDAKKAM verification code. It expires in {minutes} minutes. Do not share it with anyone.",
};

export function render(key: string, language: Language, params: Record<string, string | number>): string {
  const template = TEMPLATES[key];
  if (!template) throw new Error(`Unknown template ${key}`);
  return translate(language, template).replace(/\{(\w+)\}/g, (match, name: string) => (name in params ? String(params[name]) : match));
}
