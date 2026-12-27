"use client";

import QRCode from "qrcode";
import { Fragment, type FormEvent, useEffect, useState } from "react";

import { ApiError, api } from "../lib/api";
import type { AccountType, AuthConfig, Me } from "../lib/types";
import { Alert } from "./display";
import { useApiQuery, useErrorMessage } from "./hooks";
import { isMultilingual } from "../i18n";
import { useI18n } from "./i18n-context";
import { OTPInput, PasswordInput, PhoneInput, maskPhone, toE164India } from "./inputs";
import { Button, Checkbox, FormField, Input, Select, cx } from "./primitives";
import { SegmentedTabs } from "./segmented";

function useCountdown(): [number, (seconds: number) => void] {
  const [remaining, setRemaining] = useState(0);
  useEffect(() => {
    if (remaining <= 0) return;
    const timer = setTimeout(() => setRemaining((r) => r - 1), 1000);
    return () => clearTimeout(timer);
  }, [remaining]);
  return [remaining, setRemaining];
}

/** True while codes go by email (stop-gap until WhatsApp is set up; see the API's OTP_CHANNEL). */
const codesByEmail = (config?: AuthConfig) => config?.code_channel === "email";

const looksLikeEmail = (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());

/** Masked email for "we sent a code to …" text. */
function maskEmail(email: string): string {
  const [name = "", domain = ""] = email.trim().toLowerCase().split("@");
  return `${name.slice(0, 2)}•••@${domain}`;
}

/** Countdown text, then a resend button that runs `send` and restarts the countdown. */
function ResendButton({
  remaining,
  restart,
  send,
  label,
}: {
  remaining: number;
  restart: (s: number) => void;
  send: () => Promise<number>;
  label?: string;
}) {
  const { t } = useI18n();
  const errorMessage = useErrorMessage();
  const [error, setError] = useState<string>();
  if (remaining > 0) {
    return (
      <p className="text-sm text-muted" aria-live="polite">
        {t("auth.resendIn", { seconds: remaining })}
      </p>
    );
  }
  return (
    <div>
      <Button
        variant="ghost"
        onClick={async () => {
          setError(undefined);
          try {
            restart(await send());
          } catch (err) {
            setError(errorMessage(err));
          }
        }}
      >
        {label ?? t("auth.resendCode")}
      </Button>
      {error && <p className="text-sm text-danger" role="alert">{error}</p>}
    </div>
  );
}

function PasswordPair({
  password,
  confirm,
  onPassword,
  onConfirm,
  label,
  error,
}: {
  password: string;
  confirm: string;
  onPassword: (v: string) => void;
  onConfirm: (v: string) => void;
  label: string;
  error?: string;
}) {
  const { t } = useI18n();
  const mismatch = confirm.length > 0 && confirm !== password;
  return (
    <>
      <FormField label={label} hint={t("auth.passwordRules")} error={error}>
        <Input type="password" autoComplete="new-password" value={password} onChange={(e) => onPassword(e.target.value)} required />
      </FormField>
      <FormField label={t("auth.confirmPassword")} error={mismatch ? t("auth.passwordMismatch") : undefined}>
        <Input type="password" autoComplete="new-password" value={confirm} onChange={(e) => onConfirm(e.target.value)} required />
      </FormField>
    </>
  );
}

type OtpStep = { status: "otp_required"; phone_hint: string; code_channel?: "sms" | "email"; resend_available_in: number };
type SignInStep = "credentials" | "code" | "mfa-setup" | "mfa-verify" | "recovery";

/**
 * Sign-in (D-16, final): mobile number or email + password, then a code sent to the registered mobile.
 * Administrators then use their authenticator app (enrolled at first sign-in).
 */
export function SignInFlow({ onSignedIn, forgotPasswordHref }: { onSignedIn: (me: Me) => void; forgotPasswordHref: string }) {
  const { t, locale } = useI18n();
  const errorMessage = useErrorMessage();
  const [step, setStep] = useState<SignInStep>("credentials");
  const authConfig = useApiQuery<AuthConfig>("/api/auth/config");
  const [method, setMethod] = useState<"phone" | "email">("phone");
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [phoneHint, setPhoneHint] = useState("");
  const [hintByEmail, setHintByEmail] = useState(false);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [remaining, restart] = useCountdown();
  const [setup, setSetup] = useState<{ secret: string; qr: string }>();
  const [mfaCode, setMfaCode] = useState("");
  const [useRecovery, setUseRecovery] = useState(false);
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [signedIn, setSignedIn] = useState<Me>();

  function startOver(message?: string) {
    setStep("credentials");
    setCode("");
    setPassword("");
    setError(message);
  }

  async function startMfaSetup() {
    const result = await api<{ secret: string; otpauth_uri: string }>("/api/auth/mfa-setup", { method: "POST", body: {}, locale });
    const qr = await QRCode.toDataURL(result.data.otpauth_uri, { margin: 1, width: 220 });
    setSetup({ secret: result.data.secret, qr });
  }

  async function submitCredentials(e: FormEvent) {
    e.preventDefault();
    setError(undefined);
    setBusy(true);
    try {
      const id = method === "phone" ? toE164India(identifier) : identifier.trim().toLowerCase();
      const result = await api<OtpStep>("/api/auth/login", { method: "POST", body: { identifier: id, password }, locale });
      setPhoneHint(result.data.phone_hint);
      setHintByEmail(result.data.code_channel === "email");
      restart(result.data.resend_available_in ?? 30);
      setCode("");
      setStep("code");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function submitCode(e: FormEvent) {
    e.preventDefault();
    setError(undefined);
    setBusy(true);
    try {
      const result = await api<{ status: string; me?: Me }>("/api/auth/login-verify", { method: "POST", body: { code }, locale });
      if (result.data.status === "signed_in" && result.data.me) onSignedIn(result.data.me);
      else if (result.data.status === "mfa_setup_required") {
        await startMfaSetup();
        setStep("mfa-setup");
      } else if (result.data.status === "mfa_required") setStep("mfa-verify");
    } catch (err) {
      if (err instanceof ApiError && err.code === "login_challenge_invalid") startOver(errorMessage(err));
      else setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function submitMfa(e: FormEvent) {
    e.preventDefault();
    setError(undefined);
    setBusy(true);
    try {
      const action = step === "mfa-setup" ? "mfa-confirm" : "mfa-verify";
      const body = useRecovery && step === "mfa-verify" ? { recovery_code: mfaCode } : { code: mfaCode };
      const result = await api<{ me: Me; recovery_codes?: string[] }>(`/api/auth/${action}`, { method: "POST", body, locale });
      if (result.data.recovery_codes?.length) {
        setRecoveryCodes(result.data.recovery_codes);
        setSignedIn(result.data.me);
        setStep("recovery");
      } else onSignedIn(result.data.me);
    } catch (err) {
      if (err instanceof ApiError && err.code === "mfa_challenge_invalid") startOver(errorMessage(err));
      else setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  if (step === "credentials") {
    return (
      <form onSubmit={submitCredentials} noValidate className="space-y-5">
        <div>
          <h1 className="text-2xl font-semibold">{t("auth.signInTitle")}</h1>
          <p className="mt-1 text-muted">{t(codesByEmail(authConfig.data) ? "auth.signInSubtitleEmail" : "auth.signInSubtitle")}</p>
        </div>
        {error && <Alert tone="danger">{error}</Alert>}
        <SegmentedTabs
          idPrefix="signin"
          label={t("auth.signInWith")}
          tabs={[
            { key: "phone", label: t("auth.phoneLabel") },
            { key: "email", label: t("auth.email") },
          ]}
          value={method}
          onChange={(key) => { setMethod(key); setIdentifier(""); }}
        />
        <div role="tabpanel" id={`signin-panel-${method}`} aria-labelledby={`signin-tab-${method}`}>
          {method === "phone" ? (
            <FormField label={t("auth.phoneLabel")} hint={t("auth.signInPhoneHint")}>
              <PhoneInput autoComplete="username" value={identifier} onChange={(e) => setIdentifier(e.target.value)} required />
            </FormField>
          ) : (
            <FormField label={t("auth.email")} hint={t("auth.signInEmailHint")}>
              <Input type="email" autoComplete="username" value={identifier} onChange={(e) => setIdentifier(e.target.value)} required />
            </FormField>
          )}
        </div>
        <FormField label={t("auth.passwordLabel")}>
          <Input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        </FormField>
        <Button
          type="submit"
          block
          loading={busy}
          disabled={(method === "phone" ? identifier.replace(/\D/g, "").length < 10 : !looksLikeEmail(identifier)) || !password}
        >
          {t("auth.continue")}
        </Button>
        <p className="text-center">
          <a href={forgotPasswordHref}>{t("auth.forgotPassword")}</a>
        </p>
      </form>
    );
  }

  if (step === "code") {
    return (
      <form onSubmit={submitCode} noValidate className="space-y-5">
        <h1 className="text-2xl font-semibold">{t("auth.codeLabel")}</h1>
        {error && <Alert tone="danger">{error}</Alert>}
        <FormField label={t("auth.codeLabel")} hint={t(hintByEmail ? "auth.codeHintEmail" : "auth.codeHint", { phone: phoneHint, email: phoneHint })}>
          <OTPInput value={code} onChange={(e) => setCode(e.target.value)} autoFocus required />
        </FormField>
        <Button type="submit" block loading={busy} disabled={code.length !== 6}>
          {t("common.signIn")}
        </Button>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <ResendButton
            remaining={remaining}
            restart={restart}
            send={async () => {
              try {
                const result = await api<OtpStep>("/api/auth/login-resend", { method: "POST", body: {}, locale });
                return result.data.resend_available_in ?? 30;
              } catch (err) {
                if (err instanceof ApiError && err.code === "login_challenge_invalid") startOver(errorMessage(err));
                throw err;
              }
            }}
          />
          <Button variant="ghost" onClick={() => startOver()}>
            {t("auth.startOver")}
          </Button>
        </div>
      </form>
    );
  }

  if (step === "recovery") {
    return (
      <div className="space-y-5">
        <h1 className="text-2xl font-semibold">{t("auth.recoveryCodesTitle")}</h1>
        <p className="text-muted">{t("auth.recoveryCodesIntro")}</p>
        <ul className="grid grid-cols-2 gap-2 rounded-md bg-bg p-4 font-mono text-lg">
          {recoveryCodes.map((c) => <li key={c}>{c}</li>)}
        </ul>
        <Button block onClick={() => signedIn && onSignedIn(signedIn)}>{t("auth.recoveryCodesDone")}</Button>
      </div>
    );
  }

  const isSetup = step === "mfa-setup";
  return (
    <form onSubmit={submitMfa} noValidate className="space-y-5">
      <h1 className="text-2xl font-semibold">{isSetup ? t("auth.mfaSetupTitle") : t("auth.mfaVerifyTitle")}</h1>
      <p className="text-muted">{isSetup ? t("auth.mfaSetupIntro") : t("auth.mfaVerifyIntro")}</p>
      {error && <Alert tone="danger">{error}</Alert>}
      {isSetup && setup && (
        <div className="space-y-3 text-center">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={setup.qr} alt={t("auth.mfaQrAlt")} width={220} height={220} className="mx-auto rounded-md bg-white p-2" />
          <p className="text-sm text-muted">{t("auth.mfaSecretLabel")}</p>
          <code className="block break-all rounded-md bg-bg p-2 font-mono text-base">{setup.secret}</code>
        </div>
      )}
      {useRecovery && !isSetup ? (
        <FormField label={t("auth.recoveryCodeLabel")}>
          <Input value={mfaCode} onChange={(e) => setMfaCode(e.target.value.trim())} autoComplete="off" autoFocus />
        </FormField>
      ) : (
        <FormField label={t("auth.mfaCodeLabel")}>
          <OTPInput value={mfaCode} onChange={(e) => setMfaCode(e.target.value)} autoFocus />
        </FormField>
      )}
      <Button type="submit" block loading={busy} disabled={useRecovery ? mfaCode.length < 8 : mfaCode.length !== 6}>
        {t("auth.verify")}
      </Button>
      {!isSetup && (
        <Button variant="ghost" block onClick={() => { setUseRecovery((v) => !v); setMfaCode(""); }}>
          {useRecovery ? t("auth.useAuthenticator") : t("auth.useRecoveryCode")}
        </Button>
      )}
    </form>
  );
}

/**
 * Account recovery: one code by SMS to the registered mobile AND one by email, plus a new password.
 * Every session is signed out afterwards; signing in again still needs the password and a mobile OTP.
 */
export function ResetPasswordFlow({ signInHref }: { signInHref: string }) {
  const { t, locale } = useI18n();
  const errorMessage = useErrorMessage();
  const config = useApiQuery<AuthConfig>("/api/auth/config");
  const byEmail = codesByEmail(config.data);
  const [step, setStep] = useState<"identifier" | "codes" | "done">("identifier");
  const [identifier, setIdentifier] = useState("");
  const [smsCode, setSmsCode] = useState("");
  const [emailCode, setEmailCode] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string>();
  const [passwordError, setPasswordError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [remaining, restart] = useCountdown();

  async function requestCodes(): Promise<number> {
    const result = await api<{ resend_available_in?: number }>("/api/auth/password-reset-request", {
      method: "POST",
      body: { identifier: identifier.trim() },
      locale,
    });
    return result.data?.resend_available_in ?? 60;
  }

  async function submitIdentifier(e: FormEvent) {
    e.preventDefault();
    setError(undefined);
    setBusy(true);
    try {
      restart(await requestCodes());
      setStep("codes");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function submitReset(e: FormEvent) {
    e.preventDefault();
    setError(undefined);
    setPasswordError(undefined);
    setBusy(true);
    try {
      await api("/api/auth/password-reset", {
        method: "POST",
        body: byEmail
          ? { identifier: identifier.trim(), email_code: emailCode, new_password: password }
          : { identifier: identifier.trim(), sms_code: smsCode, email_code: emailCode, new_password: password },
        locale,
      });
      setStep("done");
    } catch (err) {
      const field = err instanceof ApiError ? (err.field("new_password") ?? err.field("password")) : undefined;
      if (field) setPasswordError(field);
      else setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  if (step === "done") {
    return (
      <div className="space-y-5">
        <h1 className="text-2xl font-semibold">{t("auth.resetTitle")}</h1>
        <Alert tone="success">{t("auth.resetDone")}</Alert>
        <a href={signInHref} className="block text-center">{t("auth.backToSignIn")}</a>
      </div>
    );
  }

  if (step === "identifier") {
    return (
      <form onSubmit={submitIdentifier} noValidate className="space-y-5">
        <div>
          <h1 className="text-2xl font-semibold">{t("auth.resetTitle")}</h1>
          <p className="mt-1 text-muted">{t(byEmail ? "auth.resetIntroEmail" : "auth.resetIntro")}</p>
        </div>
        {error && <Alert tone="danger">{error}</Alert>}
        <FormField label={t("auth.identifierLabel")} hint={t("auth.identifierHint")}>
          <Input autoComplete="username" value={identifier} onChange={(e) => setIdentifier(e.target.value)} required autoFocus />
        </FormField>
        <Button type="submit" block loading={busy} disabled={!identifier.trim()}>{t("auth.resetSendCodes")}</Button>
        <a href={signInHref} className="block text-center">{t("auth.backToSignIn")}</a>
      </form>
    );
  }

  return (
    <form onSubmit={submitReset} noValidate className="space-y-5">
      <div>
        <h1 className="text-2xl font-semibold">{t("auth.resetTitle")}</h1>
        <p className="mt-1 text-muted">{t(byEmail ? "auth.resetCodeIntroEmail" : "auth.resetCodesIntro")}</p>
      </div>
      {error && <Alert tone="danger">{error}</Alert>}
      {!byEmail && (
        <FormField label={t("auth.smsCodeLabel")}>
          <OTPInput value={smsCode} onChange={(e) => setSmsCode(e.target.value)} autoFocus />
        </FormField>
      )}
      <FormField label={t("auth.emailCodeLabel")}>
        <OTPInput value={emailCode} onChange={(e) => setEmailCode(e.target.value)} autoFocus={byEmail} />
      </FormField>
      <PasswordPair
        label={t("auth.newPassword")}
        password={password}
        confirm={confirm}
        onPassword={setPassword}
        onConfirm={setConfirm}
        error={passwordError}
      />
      <Button
        type="submit"
        block
        loading={busy}
        disabled={(!byEmail && smsCode.length !== 6) || emailCode.length !== 6 || !password || password !== confirm}
      >
        {t("auth.resetSubmit")}
      </Button>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <ResendButton remaining={remaining} restart={restart} send={requestCodes} label={byEmail ? t("auth.resendCode") : t("auth.resendCodes")} />
        <Button variant="ghost" onClick={() => { setStep("identifier"); setSmsCode(""); setEmailCode(""); }}>
          {t("auth.startOver")}
        </Button>
      </div>
    </form>
  );
}

/** Password policy length (the API checks the rest: common words, personal details). */
const PASSWORD_MIN = 10;
const REGISTER_FIELDS = ["full_name", "phone", "email", "password", "account_type"] as const;

/**
 * Sign-up in two screens: everything we ask on the first, the 6-digit code on the second.
 * A mobile number and an email are always asked (owner's choice, 2026-12-15). While codes go by
 * email (see the API's OTP_CHANNEL) the code goes to the email, otherwise to the mobile.
 * The password lives only in this component's memory until the code is confirmed.
 */
export function RegisterFlow({
  accountTypes,
  termsHref,
  privacyHref,
  onRegistered,
}: {
  accountTypes: AccountType[];
  termsHref: string;
  privacyHref: string;
  onRegistered: (me: Me) => void;
}) {
  const { t, locale } = useI18n();
  const errorMessage = useErrorMessage();
  const config = useApiQuery<AuthConfig>("/api/auth/config");
  const byEmail = codesByEmail(config.data);
  const [step, setStep] = useState<"details" | "code">("details");
  const [form, setForm] = useState({
    full_name: "",
    phone: "",
    email: "",
    account_type: accountTypes[0] as AccountType,
    preferred_language: locale,
    password: "",
    agree: false,
  });
  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    setFieldErrors((e) => ({ ...e, [key]: "" }));
  };
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState("");
  const [remaining, restart] = useCountdown();
  // The mobile and email the last confirmed code was for. If creating the account fails after
  // that (say the password is too common), fixing it doesn't need another code.
  const [confirmedFor, setConfirmedFor] = useState<string>();

  const phone = toE164India(form.phone);
  const email = form.email.trim().toLowerCase();
  const codeTarget = byEmail ? { phone, email } : { phone };
  const targetKey = JSON.stringify(codeTarget);

  /** Move to the first screen and show what the API said, next to its field where possible. */
  function showProblem(err: unknown) {
    const fields: Record<string, string> = {};
    if (err instanceof ApiError) {
      for (const name of REGISTER_FIELDS) {
        const message = err.field(name);
        if (message) fields[name] = message;
      }
      const agree = err.field("is_adult_confirmed") ?? err.field("terms_version");
      if (agree) fields.agree = agree;
      if (err.code === "phone_taken") fields.phone = err.message;
      if (err.code === "email_taken") fields.email = err.message;
      if (err.code === "verification_token_invalid") setConfirmedFor(undefined);
    }
    setFieldErrors(fields);
    setError(Object.keys(fields).length ? undefined : errorMessage(err));
    setStep("details");
  }

  async function createAccount() {
    try {
      const result = await api<{ me: Me }>("/api/auth/register", {
        method: "POST",
        body: {
          full_name: form.full_name.trim(),
          email,
          account_type: form.account_type,
          preferred_language: form.preferred_language,
          is_adult_confirmed: form.agree,
          terms_version: config.data?.terms_version,
          password: form.password,
        },
        locale,
      });
      onRegistered(result.data.me);
    } catch (err) {
      showProblem(err);
    }
  }

  async function sendCode(): Promise<number> {
    const result = await api<{ resend_available_in: number }>("/api/auth/send-otp", { method: "POST", body: codeTarget, locale });
    return result.data.resend_available_in ?? 30;
  }

  async function submitDetails(e: FormEvent) {
    e.preventDefault();
    const missing: Record<string, string> = {};
    if (!form.full_name.trim()) missing.full_name = t("auth.need.name");
    if (phone.length !== 13) missing.phone = t("auth.need.phone");
    if (!looksLikeEmail(form.email)) missing.email = t("auth.need.email");
    if (form.password.length < PASSWORD_MIN) missing.password = t("auth.need.password");
    if (!form.agree) missing.agree = t("auth.need.agree");
    setFieldErrors(missing);
    setError(undefined);
    if (Object.keys(missing).length) {
      // Take people to the first thing to fix.
      const formEl = e.currentTarget as HTMLFormElement;
      requestAnimationFrame(() => formEl.querySelector<HTMLElement>("[aria-invalid=true]")?.focus());
      return;
    }
    setBusy(true);
    try {
      if (confirmedFor === targetKey) await createAccount();
      else {
        restart(await sendCode());
        setCode("");
        setStep("code");
      }
    } catch (err) {
      showProblem(err);
    } finally {
      setBusy(false);
    }
  }

  async function submitCode(e: FormEvent) {
    e.preventDefault();
    setError(undefined);
    setBusy(true);
    try {
      await api("/api/auth/verify-otp", { method: "POST", body: { ...codeTarget, code }, locale });
      setConfirmedFor(targetKey);
      await createAccount();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  if (step === "code") {
    return (
      <form onSubmit={submitCode} noValidate className="space-y-5">
        <h1 className="text-2xl font-semibold">{t(byEmail ? "auth.checkEmailTitle" : "auth.checkPhoneTitle")}</h1>
        {error && <Alert tone="danger">{error}</Alert>}
        <FormField
          label={t("auth.codeLabel")}
          hint={byEmail ? t("auth.codeHintEmail", { email: maskEmail(email) }) : t("auth.codeHint", { phone: maskPhone(phone) })}
        >
          <OTPInput value={code} onChange={(e) => setCode(e.target.value)} autoFocus />
        </FormField>
        <Button type="submit" block loading={busy} disabled={code.length !== 6}>
          {t("auth.verifyAndCreate")}
        </Button>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <ResendButton remaining={remaining} restart={restart} send={sendCode} />
          <Button variant="ghost" onClick={() => { setStep("details"); setCode(""); setError(undefined); }}>
            {byEmail ? t("auth.changeDetails") : t("auth.changeNumber")}
          </Button>
        </div>
      </form>
    );
  }

  const link = (href: string, label: string) => (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {label}
    </a>
  );
  const agreement = t("auth.agree").split(/(\{terms\}|\{privacy\})/).map((part, i) => (
    <Fragment key={i}>
      {part === "{terms}" ? link(termsHref, t("auth.termsLink")) : part === "{privacy}" ? link(privacyHref, t("auth.privacyLink")) : part}
    </Fragment>
  ));

  return (
    <form onSubmit={submitDetails} noValidate className="space-y-5">
      <div>
        <h1 className="text-2xl font-semibold">{t("auth.registerTitle")}</h1>
        <p className="mt-1 text-muted">{t(byEmail ? "auth.registerIntroEmail" : "auth.registerIntro")}</p>
      </div>
      {error && <Alert tone="danger">{error}</Alert>}
      {accountTypes.length > 1 && (
        <fieldset>
          <legend className="mb-2 font-medium">{t("auth.accountType")}</legend>
          <div className="flex flex-wrap gap-2">
            {accountTypes.map((type) => (
              <label
                key={type}
                className={cx(
                  "inline-flex min-h-touch cursor-pointer items-center rounded-full border px-5 font-medium has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2",
                  form.account_type === type ? "border-primary bg-primary text-primary-fg" : "border-line bg-surface text-fg",
                )}
              >
                <input type="radio" name="account_type" value={type} checked={form.account_type === type} onChange={() => set("account_type", type)} className="sr-only" />
                {t(`auth.accountType_${type}`)}
              </label>
            ))}
          </div>
          {form.account_type === "guardian" && <p className="mt-2 text-sm text-muted">{t("auth.accountType_guardian_hint")}</p>}
          {fieldErrors.account_type && <p className="mt-2 text-sm font-medium text-danger" role="alert">{fieldErrors.account_type}</p>}
        </fieldset>
      )}
      <FormField label={t("auth.yourName")} error={fieldErrors.full_name || undefined}>
        <Input autoComplete="name" value={form.full_name} onChange={(e) => set("full_name", e.target.value)} required />
      </FormField>
      <FormField label={t("auth.phoneLabel")} hint={t("auth.phonePrivate")} error={fieldErrors.phone || undefined}>
        <PhoneInput value={form.phone} onChange={(e) => set("phone", e.target.value)} required />
      </FormField>
      <FormField label={t("auth.email")} hint={byEmail ? t("auth.emailShort") : undefined} error={fieldErrors.email || undefined}>
        <Input type="email" autoComplete="email" value={form.email} onChange={(e) => set("email", e.target.value)} required />
      </FormField>
      <FormField label={t("auth.createPassword")} hint={t("auth.passwordShort")} error={fieldErrors.password || undefined}>
        <PasswordInput autoComplete="new-password" value={form.password} onChange={(e) => set("password", e.target.value)} required />
      </FormField>
      {/* Hidden while English is the only language offered (see enabledLocales). */}
      {isMultilingual && (
        <FormField label={t("auth.preferredLanguage")}>
          <Select value={form.preferred_language} onChange={(e) => set("preferred_language", e.target.value as typeof locale)}>
            <option value="en">English</option>
            <option value="ml">മലയാളം</option>
          </Select>
        </FormField>
      )}
      <div>
        <Checkbox label={agreement} checked={form.agree} aria-invalid={fieldErrors.agree ? true : undefined} onChange={(e) => set("agree", e.target.checked)} />
        {fieldErrors.agree && <p className="mt-1 text-sm font-medium text-danger" role="alert">{fieldErrors.agree}</p>}
      </div>
      <Button type="submit" block loading={busy} disabled={!config.data}>
        {t("auth.registerFree")}
      </Button>
    </form>
  );
}
