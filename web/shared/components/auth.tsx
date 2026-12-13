"use client";

import QRCode from "qrcode";
import { type FormEvent, useEffect, useState } from "react";

import { ApiError, api } from "../lib/api";
import type { AccountType, AuthConfig, Me } from "../lib/types";
import { Alert } from "./display";
import { StepIndicator } from "./layout";
import { useApiQuery, useErrorMessage } from "./hooks";
import { isMultilingual } from "../i18n";
import { useI18n } from "./i18n-context";
import { OTPInput, PhoneInput, maskPhone, toE164India } from "./inputs";
import { Button, Checkbox, FormField, Input, RadioCard, Select } from "./primitives";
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

function PhoneForm({ byEmail, onSent }: { byEmail: boolean; onSent: (phone: string, email: string, resendIn: number) => void }) {
  const { t, locale } = useI18n();
  const errorMessage = useErrorMessage();
  const [digits, setDigits] = useState("");
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string>();
  const [emailError, setEmailError] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(undefined);
    setEmailError(undefined);
    const phone = toE164India(digits);
    const address = email.trim().toLowerCase();
    setBusy(true);
    try {
      const result = await api<{ resend_available_in: number }>("/api/auth/send-otp", {
        method: "POST",
        body: byEmail ? { phone, email: address } : { phone },
        locale,
      });
      onSent(phone, address, result.data.resend_available_in ?? 30);
    } catch (err) {
      if (err instanceof ApiError && err.field("email")) setEmailError(err.field("email"));
      else setError(err instanceof ApiError ? (err.field("phone") ?? errorMessage(err)) : errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate className="space-y-5">
      <FormField label={t("auth.phoneLabel")} hint={byEmail ? t("auth.phoneHintEmailCodes") : t("auth.phoneHint")} error={error}>
        <PhoneInput value={digits} onChange={(e) => setDigits(e.target.value)} required autoFocus />
      </FormField>
      {byEmail && (
        <FormField label={t("auth.email")} hint={t("auth.emailCodeHint")} error={emailError}>
          <Input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </FormField>
      )}
      <Button
        type="submit"
        block
        loading={busy}
        disabled={digits.replace(/\D/g, "").length < 10 || (byEmail && !looksLikeEmail(email))}
      >
        {t("auth.sendCode")}
      </Button>
    </form>
  );
}

/** Sign-up with an email only: the code goes to the email and no mobile number is asked. */
function EmailForm({ onSent }: { onSent: (email: string, resendIn: number) => void }) {
  const { t, locale } = useI18n();
  const errorMessage = useErrorMessage();
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(undefined);
    const address = email.trim().toLowerCase();
    setBusy(true);
    try {
      const result = await api<{ resend_available_in: number }>("/api/auth/send-otp", { method: "POST", body: { email: address }, locale });
      onSent(address, result.data.resend_available_in ?? 30);
    } catch (err) {
      setError(err instanceof ApiError ? (err.field("email") ?? errorMessage(err)) : errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate className="space-y-5">
      <FormField label={t("auth.email")} hint={t("auth.emailCodeHint")} error={error}>
        <Input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />
      </FormField>
      <Button type="submit" block loading={busy} disabled={!looksLikeEmail(email)}>
        {t("auth.sendCode")}
      </Button>
    </form>
  );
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

type RegisterStep = "phone" | "code" | "details";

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
  const [step, setStep] = useState<RegisterStep>("phone");
  // Sign up with a mobile number or with only an email. With a mobile number the code still goes
  // by email while codes go by email (see the API's OTP_CHANNEL).
  const [method, setMethod] = useState<"phone" | "email">("phone");
  const byEmail = method === "email" || codesByEmail(config.data);
  const [phone, setPhone] = useState("");
  const [verifiedEmail, setVerifiedEmail] = useState("");
  const [code, setCode] = useState("");
  const [remaining, restart] = useCountdown();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [form, setForm] = useState({
    full_name: "",
    email: "",
    account_type: accountTypes[0] as AccountType,
    preferred_language: locale,
    password: "",
    confirm: "",
    adult: false,
    terms: false,
  });
  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) => setForm((f) => ({ ...f, [key]: value }));

  /** Who the code went to: the email (with the mobile, if one was given), or the mobile. */
  const codeTarget = byEmail ? (method === "phone" ? { phone, email: verifiedEmail } : { email: verifiedEmail }) : { phone };

  async function verify(e: FormEvent) {
    e.preventDefault();
    setError(undefined);
    setBusy(true);
    try {
      await api("/api/auth/verify-otp", { method: "POST", body: { ...codeTarget, code }, locale });
      if (byEmail) set("email", verifiedEmail);
      setStep("details");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function register(e: FormEvent) {
    e.preventDefault();
    setError(undefined);
    setFieldErrors({});
    setBusy(true);
    try {
      const result = await api<{ me: Me }>("/api/auth/register", {
        method: "POST",
        body: {
          full_name: form.full_name,
          email: form.email,
          account_type: form.account_type,
          preferred_language: form.preferred_language,
          is_adult_confirmed: form.adult,
          terms_version: config.data?.terms_version,
          password: form.password,
        },
        locale,
      });
      onRegistered(result.data.me);
    } catch (err) {
      if (err instanceof ApiError) {
        const fields: Record<string, string> = {};
        for (const name of ["full_name", "email", "password", "is_adult_confirmed", "terms_version", "account_type"]) {
          const message = err.field(name);
          if (message) fields[name] = message;
        }
        setFieldErrors(fields);
        if (err.code === "verification_token_invalid") setStep("phone");
        if (!Object.keys(fields).length) setError(errorMessage(err));
      } else setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const firstStep = method === "email" ? t("auth.stepEmail") : byEmail ? t("auth.stepContact") : t("auth.stepPhone");
  const progress = <StepIndicator steps={[firstStep, t("auth.stepCode"), t("auth.stepDetails")]} current={step === "phone" ? 0 : step === "code" ? 1 : 2} />;

  if (step === "phone") {
    return (
      <div className="space-y-5">
        {progress}
        <div>
          <h1 className="text-2xl font-semibold">{t("auth.registerTitle")}</h1>
          <p className="mt-1 text-muted">{t(byEmail ? "auth.registerSubtitleEmail" : "auth.registerSubtitle")}</p>
        </div>
        {error && <Alert tone="danger">{error}</Alert>}
        <SegmentedTabs
          idPrefix="register"
          label={t("auth.registerWith")}
          tabs={[
            { key: "phone", label: t("auth.phoneLabel") },
            { key: "email", label: t("auth.email") },
          ]}
          value={method}
          onChange={(key) => { setMethod(key); setError(undefined); }}
        />
        <div role="tabpanel" id={`register-panel-${method}`} aria-labelledby={`register-tab-${method}`}>
          {!config.data ? null : method === "email" ? (
            <EmailForm
              key="email"
              onSent={(mail, wait) => { setPhone(""); setVerifiedEmail(mail); restart(wait); setError(undefined); setStep("code"); }}
            />
          ) : (
            <PhoneForm
              key="phone"
              byEmail={byEmail}
              onSent={(p, mail, wait) => { setPhone(p); setVerifiedEmail(mail); restart(wait); setError(undefined); setStep("code"); }}
            />
          )}
        </div>
      </div>
    );
  }

  if (step === "code") {
    return (
      <form onSubmit={verify} noValidate className="space-y-5">
        {progress}
        <h1 className="text-2xl font-semibold">{t("auth.codeLabel")}</h1>
        {error && <Alert tone="danger">{error}</Alert>}
        <FormField
          label={t("auth.codeLabel")}
          hint={byEmail ? t("auth.codeHintEmail", { email: maskEmail(verifiedEmail) }) : t("auth.codeHint", { phone: maskPhone(phone) })}
        >
          <OTPInput value={code} onChange={(e) => setCode(e.target.value)} autoFocus />
        </FormField>
        <Button type="submit" block loading={busy} disabled={code.length !== 6}>{t("auth.verify")}</Button>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <ResendButton
            remaining={remaining}
            restart={restart}
            send={async () => {
              const result = await api<{ resend_available_in: number }>("/api/auth/send-otp", {
                method: "POST",
                body: codeTarget,
                locale,
              });
              return result.data.resend_available_in ?? 30;
            }}
          />
          <Button variant="ghost" onClick={() => { setStep("phone"); setCode(""); }}>
            {method === "email" ? t("auth.changeEmail") : byEmail ? t("auth.changeDetails") : t("auth.changeNumber")}
          </Button>
        </div>
      </form>
    );
  }

  return (
    <form onSubmit={register} noValidate className="space-y-5">
      {progress}
      <div>
        <h1 className="text-2xl font-semibold">{t("auth.detailsTitle")}</h1>
        <p className="mt-1 text-sm text-success">
          {byEmail ? `${t("auth.emailVerified")} ${maskEmail(verifiedEmail)}` : `${t("auth.verified")} ${maskPhone(phone)}`}
        </p>
      </div>
      {error && <Alert tone="danger">{error}</Alert>}
      <FormField label={t("auth.fullName")} error={fieldErrors.full_name}>
        <Input autoComplete="name" value={form.full_name} onChange={(e) => set("full_name", e.target.value)} required />
      </FormField>
      <FormField label={t("auth.email")} hint={t("auth.emailHint")} error={fieldErrors.email}>
        <Input type="email" autoComplete="email" value={form.email} onChange={(e) => set("email", e.target.value)} readOnly={byEmail} required />
      </FormField>
      {accountTypes.length > 1 && (
        <fieldset className="space-y-2">
          <legend className="mb-1 font-medium">{t("auth.accountType")}</legend>
          {accountTypes.map((type) => (
            <RadioCard
              key={type}
              name="account_type"
              value={type}
              checked={form.account_type === type}
              onChange={(v) => set("account_type", v as AccountType)}
              label={t(`auth.accountType_${type}`)}
              hint={type === "broker_owner" ? undefined : t(`auth.accountType_${type}_hint`)}
            />
          ))}
        </fieldset>
      )}
      {/* Hidden while English is the only language offered (see enabledLocales). */}
      {isMultilingual && (
      <FormField label={t("auth.preferredLanguage")}>
        <Select value={form.preferred_language} onChange={(e) => set("preferred_language", e.target.value as typeof locale)}>
          <option value="en">English</option>
          <option value="ml">മലയാളം</option>
        </Select>
      </FormField>
      )}
      <PasswordPair
        label={t("auth.createPassword")}
        password={form.password}
        confirm={form.confirm}
        onPassword={(v) => set("password", v)}
        onConfirm={(v) => set("confirm", v)}
        error={fieldErrors.password}
      />
      <Checkbox label={t("auth.adultConfirm")} checked={form.adult} onChange={(e) => set("adult", e.target.checked)} />
      {fieldErrors.is_adult_confirmed && <p className="text-sm text-danger" role="alert">{fieldErrors.is_adult_confirmed}</p>}
      <Checkbox
        label={t("auth.termsAccept", { version: config.data?.terms_version ?? "" })}
        hint={
          <span className="flex flex-wrap gap-x-4">
            <a href={termsHref} target="_blank" rel="noopener noreferrer">{t("auth.readTerms")}</a>
            <a href={privacyHref} target="_blank" rel="noopener noreferrer">{t("auth.readPrivacy")}</a>
          </span>
        }
        checked={form.terms}
        onChange={(e) => set("terms", e.target.checked)}
      />
      {fieldErrors.terms_version && <p className="text-sm text-danger" role="alert">{fieldErrors.terms_version}</p>}
      <Button type="submit" block loading={busy} disabled={
          !form.full_name || !form.email || !form.password || form.password !== form.confirm || !form.adult || !form.terms || !config.data
        }>
        {t("auth.createAccount")}
      </Button>
    </form>
  );
}
