/** WhatsApp Cloud API sender: request shape, language fallback and error handling (fetch is stubbed; no real message is sent). */
import { afterEach, describe, expect, it, vi } from "vitest";

import { config } from "../config.js";
import { PhoneDeliveryError, sendSms, whatsAppPayload } from "../notifications/providers.js";

const saved = { provider: config.smsProvider, wa: { ...config.whatsapp } };
afterEach(() => {
  config.smsProvider = saved.provider;
  Object.assign(config.whatsapp, saved.wa);
  vi.unstubAllGlobals();
});

function useWhatsApp(extra: Partial<typeof config.whatsapp> = {}) {
  config.smsProvider = "whatsapp";
  Object.assign(config.whatsapp, { token: "test-token", phoneNumberId: "1234567890", otpTemplate: "thudakkam_login_code", messageTemplate: "", languages: ["en", "ml"], ...extra });
}

describe("WhatsApp sender", () => {
  it("sends a sign-in code as the authentication template with the copy-code button", async () => {
    useWhatsApp();
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ messages: [{ id: "wamid.x" }] }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    await sendSms("+919000000001", "Your code is 123456", "otp", { code: "123456", language: "ml" });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`https://graph.facebook.com/${config.whatsapp.apiVersion}/1234567890/messages`);
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer test-token");
    const body = JSON.parse(String(init.body));
    expect(body.to).toBe("919000000001");
    expect(body.template.name).toBe("thudakkam_login_code");
    expect(body.template.language.code).toBe("ml");
    expect(body.template.components[0].parameters[0].text).toBe("123456");
    expect(body.template.components[1]).toMatchObject({ type: "button", sub_type: "url", index: "0" });
  });

  it("falls back to the first approved language", () => {
    useWhatsApp({ languages: ["en"] });
    expect((whatsAppPayload("+91900", "x", "otp", { code: "1", language: "ml" })!.template as { language: { code: string } }).language.code).toBe("en");
  });

  it("other texts need a utility template, flattened to one line", () => {
    useWhatsApp();
    expect(whatsAppPayload("+91900", "Hello", "guardian_invitation", {})).toBeNull();
    useWhatsApp({ messageTemplate: "thudakkam_notice" });
    const body = whatsAppPayload("+91900", "Line one\n\nLine   two", "guardian_invitation", {})!;
    expect((body.template as { components: { parameters: { text: string }[] }[] }).components[0]!.parameters[0]!.text).toBe("Line one Line two");
  });

  it("reports Meta errors without echoing the response body", async () => {
    useWhatsApp();
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: { code: 131026, message: "to +919000000001 failed" } }), { status: 400 })));
    const error = await sendSms("+919000000001", "x", "otp", { code: "1" }).catch((e: unknown) => e as Error);
    expect(error).toBeInstanceOf(PhoneDeliveryError);
    expect((error as Error).message).toBe("WhatsApp send failed status=400 code=131026");
  });
});
