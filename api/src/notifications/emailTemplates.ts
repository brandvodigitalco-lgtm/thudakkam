/**
 * Branded HTML emails. Every email keeps a plain-text part (the admin-editable text template), and
 * the HTML is built from tables with inline styles so it renders the same in Gmail, Outlook and
 * Apple Mail. Images travel inside the email as inline attachments (cid:), so they show without
 * the reader allowing remote images and nothing is fetched from our servers when it is opened.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import type { Purpose } from "../auth/otp.js";

export interface InlineImage {
  cid: string;
  filename: string;
  content: Buffer;
  contentType: string;
}

export interface EmailContent {
  subject: string;
  text: string;
  html: string;
  images: InlineImage[];
}

type Lang = "en" | "ml";

const ASSETS = join(dirname(fileURLToPath(import.meta.url)), "../../assets/email");
let cachedImages: InlineImage[] | null = null;

function images(): InlineImage[] {
  cachedImages ??= [
    { cid: "th-mark@thudakkam.in", filename: "thudakkam.png", content: readFileSync(join(ASSETS, "mark-on-dark.png")), contentType: "image/png" },
    { cid: "th-lock@thudakkam.in", filename: "lock.png", content: readFileSync(join(ASSETS, "lock-badge.png")), contentType: "image/png" },
  ];
  return cachedImages;
}

const COPY: Record<Lang, {
  subject: Record<Purpose, string>;
  heading: Record<Purpose, string>;
  intro: Record<Purpose, string>;
  codeLabel: string;
  expires: (minutes: number) => string;
  preheader: (code: string, minutes: number) => string;
  neverShare: string;
  notYou: string;
  noReply: string;
  tagline: string;
}> = {
  en: {
    subject: {
      register: "Your Thudakkam sign-up code",
      login: "Your Thudakkam sign-in code",
      phone_change: "Confirm your new mobile number",
      email_verify: "Confirm your email address",
      guardian_invite: "Your Thudakkam invitation code",
      broker_invite: "Your Thudakkam invitation code",
      step_up: "Confirm it's you",
      password_reset: "Reset your Thudakkam password",
    },
    heading: {
      register: "Welcome to Thudakkam",
      login: "Here's your sign-in code",
      phone_change: "Confirm your new number",
      email_verify: "Confirm your email",
      guardian_invite: "Your invitation code",
      broker_invite: "Your invitation code",
      step_up: "Confirm it's you",
      password_reset: "Reset your password",
    },
    intro: {
      register: "Enter this code to finish creating your account.",
      login: "Enter this code to sign in to your account.",
      phone_change: "Enter this code to confirm the change to your mobile number.",
      email_verify: "Enter this code to confirm this email address.",
      guardian_invite: "Enter this code to accept the family invitation.",
      broker_invite: "Enter this code to accept the broker invitation.",
      step_up: "You're changing something important on your account. Enter this code to continue.",
      password_reset: "Enter this code to choose a new password.",
    },
    codeLabel: "Your code",
    expires: (m) => `This code works for ${m} minutes and can be used once.`,
    preheader: (code, m) => `${code} is your code. It expires in ${m} minutes.`,
    neverShare: "Never share this code with anyone, not even someone who says they work for Thudakkam. We will never ask you for it.",
    notYou: "Didn't ask for this code? You can ignore this email.",
    noReply: "This is an automatic email. Please don't reply to it.",
    tagline: "A New Beginning. A Companion for Life.",
  },
  ml: {
    subject: {
      register: "തുടക്കത്തിൽ ചേരാനുള്ള OTP",
      login: "തുടക്കത്തിൽ ലോഗിൻ ചെയ്യാനുള്ള OTP",
      phone_change: "പുതിയ മൊബൈൽ നമ്പർ സ്ഥിരീകരിക്കൂ",
      email_verify: "ഇമെയിൽ വിലാസം സ്ഥിരീകരിക്കൂ",
      guardian_invite: "തുടക്കത്തിലേക്കുള്ള ക്ഷണത്തിന്റെ OTP",
      broker_invite: "തുടക്കത്തിലേക്കുള്ള ക്ഷണത്തിന്റെ OTP",
      step_up: "ഇത് നിങ്ങൾ തന്നെയാണെന്ന് ഉറപ്പാക്കൂ",
      password_reset: "തുടക്കം പാസ്‌വേഡ് മാറ്റാനുള്ള OTP",
    },
    heading: {
      register: "തുടക്കത്തിലേക്ക് സ്വാഗതം",
      login: "ലോഗിൻ ചെയ്യാനുള്ള OTP",
      phone_change: "പുതിയ നമ്പർ സ്ഥിരീകരിക്കൂ",
      email_verify: "ഇമെയിൽ സ്ഥിരീകരിക്കൂ",
      guardian_invite: "ക്ഷണത്തിന്റെ OTP",
      broker_invite: "ക്ഷണത്തിന്റെ OTP",
      step_up: "ഇത് നിങ്ങൾ തന്നെയാണെന്ന് ഉറപ്പാക്കൂ",
      password_reset: "പാസ്‌വേഡ് മാറ്റാം",
    },
    intro: {
      register: "അക്കൗണ്ട് തുടങ്ങാൻ ഈ OTP നൽകൂ.",
      login: "ലോഗിൻ ചെയ്യാൻ ഈ OTP നൽകൂ.",
      phone_change: "മൊബൈൽ നമ്പർ മാറ്റം സ്ഥിരീകരിക്കാൻ ഈ OTP നൽകൂ.",
      email_verify: "ഈ ഇമെയിൽ വിലാസം സ്ഥിരീകരിക്കാൻ ഈ OTP നൽകൂ.",
      guardian_invite: "കുടുംബത്തിന്റെ ക്ഷണം സ്വീകരിക്കാൻ ഈ OTP നൽകൂ.",
      broker_invite: "ബ്രോക്കറുടെ ക്ഷണം സ്വീകരിക്കാൻ ഈ OTP നൽകൂ.",
      step_up: "അക്കൗണ്ടിൽ ഒരു പ്രധാന മാറ്റം വരുത്തുകയാണ്. തുടരാൻ ഈ OTP നൽകൂ.",
      password_reset: "പുതിയ പാസ്‌വേഡ് തിരഞ്ഞെടുക്കാൻ ഈ OTP നൽകൂ.",
    },
    codeLabel: "നിങ്ങളുടെ OTP",
    expires: (m) => `ഈ OTP ${m} മിനിറ്റ് മാത്രം. ഒരു തവണയേ ഉപയോഗിക്കാനാകൂ.`,
    preheader: (code, m) => `${code} ആണ് നിങ്ങളുടെ OTP. ${m} മിനിറ്റിനുള്ളിൽ ഉപയോഗിക്കൂ.`,
    neverShare: "ഈ OTP ആരുമായും പങ്കുവെക്കരുത്. തുടക്കത്തിൽ നിന്നാണെന്ന് പറഞ്ഞാലും. ഞങ്ങൾ ഒരിക്കലും ഇത് ചോദിക്കില്ല.",
    notYou: "നിങ്ങൾ ഈ OTP ചോദിച്ചിട്ടില്ലെങ്കിൽ ഈ ഇമെയിൽ അവഗണിക്കാം.",
    noReply: "ഇത് സ്വയം അയച്ച ഇമെയിലാണ്. ഇതിന് മറുപടി അയക്കരുത്.",
    tagline: "ഒരു പുതിയ തുടക്കം. ജീവിതയാത്രയിൽ കൂടെ ഒരാൾ.",
  },
};

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const MAROON = "#540C24";
const GOLD = "#D4A853";
const GOLD_SOFT = "#FBF6E7";
const INK = "#17213A";
const MUTED = "#56607A";
const CANVAS = "#F4F1EA";
const SANS = "'Segoe UI', Roboto, Helvetica, Arial, 'Noto Sans Malayalam', sans-serif";
const SERIF = "Georgia, 'Times New Roman', serif";

/** The one-time code email: logo header, large code, expiry, and a short safety note. */
export function otpEmail(opts: { code: string; minutes: number; purpose: Purpose; language: string; text: string }): EmailContent {
  const lang: Lang = opts.language === "ml" ? "ml" : "en";
  const c = COPY[lang];
  const code = esc(opts.code);
  const year = new Date().getFullYear();
  const html = `<!DOCTYPE html>
<html lang="${lang}" xmlns="http://www.w3.org/1999/xhtml">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${esc(c.subject[opts.purpose])}</title>
</head>
<body style="margin:0;padding:0;background:${CANVAS};-webkit-text-size-adjust:100%;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:${CANVAS};font-size:1px;line-height:1px;">${esc(c.preheader(opts.code, opts.minutes))}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${CANVAS};">
  <tr><td align="center" style="padding:32px 12px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;background:#FFFFFF;border-radius:20px;overflow:hidden;border:1px solid #E6E0D2;">
      <tr><td align="center" style="background:${MAROON};padding:28px 24px 24px;">
        <img src="cid:th-mark@thudakkam.in" width="56" height="56" alt="" style="display:block;border:0;width:56px;height:56px;">
        <div style="font-family:${SERIF};font-style:italic;font-size:26px;line-height:1.2;color:#FFFFFF;padding-top:8px;">Thudakkam</div>
        <div style="font-family:${SANS};font-size:11px;letter-spacing:3px;text-transform:uppercase;color:#EED790;padding-top:4px;">Matrimony</div>
      </td></tr>
      <tr><td style="height:4px;line-height:4px;font-size:0;background:${GOLD};">&nbsp;</td></tr>
      <tr><td align="center" style="padding:36px 32px 8px;">
        <img src="cid:th-lock@thudakkam.in" width="48" height="48" alt="" style="display:block;border:0;width:48px;height:48px;">
        <h1 style="margin:18px 0 0;font-family:${SANS};font-size:24px;line-height:1.35;font-weight:700;color:${MAROON};">${esc(c.heading[opts.purpose])}</h1>
        <p style="margin:10px 0 0;font-family:${SANS};font-size:16px;line-height:1.6;color:${MUTED};">${esc(c.intro[opts.purpose])}</p>
      </td></tr>
      <tr><td align="center" style="padding:24px 32px 8px;">
        <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="background:${GOLD_SOFT};border:1px solid ${GOLD};border-radius:14px;">
          <tr><td align="center" style="padding:14px 28px 6px;font-family:${SANS};font-size:12px;letter-spacing:1px;text-transform:uppercase;color:#8A6A1F;">${esc(c.codeLabel)}</td></tr>
          <tr><td align="center" style="padding:0 28px 16px;font-family:'Courier New', Courier, monospace;font-size:36px;line-height:1.2;font-weight:700;letter-spacing:10px;color:${MAROON};">${code}</td></tr>
        </table>
        <p style="margin:14px 0 0;font-family:${SANS};font-size:14px;line-height:1.6;color:${MUTED};">${esc(c.expires(opts.minutes))}</p>
      </td></tr>
      <tr><td style="padding:24px 32px 32px;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#F6F8FB;border-radius:12px;">
          <tr><td style="padding:16px 18px;font-family:${SANS};font-size:14px;line-height:1.6;color:${INK};">
            <strong style="color:${MAROON};">${esc(c.neverShare)}</strong><br>
            <span style="color:${MUTED};">${esc(c.notYou)}</span>
          </td></tr>
        </table>
      </td></tr>
    </table>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;">
      <tr><td align="center" style="padding:20px 24px 0;font-family:${SERIF};font-style:italic;font-size:15px;color:${MAROON};">${esc(c.tagline)}</td></tr>
      <tr><td align="center" style="padding:8px 24px 0;font-family:${SANS};font-size:12px;line-height:1.6;color:${MUTED};">
        <a href="https://thudakkam.in" style="color:${MUTED};text-decoration:underline;">thudakkam.in</a> &middot; ${esc(c.noReply)}<br>&copy; ${year} Thudakkam
      </td></tr>
    </table>
  </td></tr>
</table>
</body>
</html>`;
  return { subject: c.subject[opts.purpose], text: opts.text, html, images: images() };
}
