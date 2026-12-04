"use client";

import QRCode from "qrcode";
import { type FormEvent, useEffect, useState } from "react";

import { ApiError, api } from "../lib/api";
import type { AccountType, AuthConfig, Me } from "../lib/types";
import { Alert } from "./display";
import { useApiQuery, useErrorMessage } from "./hooks";
import { useI18n } from "./i18n-context";
import { OTPInput, PhoneInput, maskPhone, toE164India } from "./inputs";
import { Button, Checkbox, FormField, Input, RadioCard, Select } from "./primitives";

function useCountdown(): [number, (seconds: number) => void] {
  const [remaining, setRemaining] = useState(0);
  useEffect(() => {
    if (remaining <= 0) return;
    const timer = setTimeout(() => setRemaining((r) => r - 1), 1000);
    return () => clearTimeout(timer);
  }, [remaining]);
  return [remaining, setRemaining];
}

function PhoneForm({ purpose, onSent }: { purpose: "login" | "register"; onSent: (phone: string, resendIn: number) => void }) {
  const { t, locale } = useI18n();
  const errorMessage = useErrorMessage();
  const [digits, setDigits] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(undefined);
    const phone = toE164India(digits);
    setBusy(true);
    try {
      const result = await api<{ resend_available_in: number }>("/api/auth/send-otp", {
        method: "POST",
        body: { phone, purpose },
        locale,
      });
      onSent(phone, result.data.resend_available_in ?? 30);
    } catch (err) {
      setError(err instanceof ApiError ? (err.field("phone") ?? errorMessage(err)) : errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate className="space-y-5">
      <FormField label={t("auth.phoneLabel")} hint={t("auth.phoneHint")} error={error}>
        <PhoneInput value={digits} onChange={(e) => setDigits(e.target.value)} required autoFocus />
      </FormField>
      <Button type="submit" block loading={busy} disabled={digits.replace(/\D/g, "").length < 10}>
        {t("auth.sendCode")}
      </Button>
    </form>
  );
}

function ResendButton({ phone, purpose, remaining, restart }: { phone: string; purpose: "login" | "register"; remaining: number; restart: (s: number) => void }) {
  const { t, locale } = useI18n();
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
            const result = await api<{ resend_available_in: number }>("/api/auth/send-otp", { method: "POST", body: { phone, purpose }, locale });
            restart(result.data.resend_available_in ?? 30);
          } catch (err) {
            setError(errorMessage(err));
          }
        }}
      >
        {t("auth.resendCode")}
      </Button>
      {error && <p className="text-sm text-danger" role="alert">{error}</p>}
    </div>
  );
}

type SignInStep = "phone" | "code" | "mfa-setup" | "mfa-verify" | "recovery";

/** Mobile OTP sign-in (D-16), plus TOTP enrolment/verification when the app supports MFA. */
export function SignInFlow({ onSignedIn }: { onSignedIn: (me: Me) => void }) {
  const { t, locale } = useI18n();
  const errorMessage = useErrorMessage();
  const [step, setStep] = useState<SignInStep>("phone");
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [needsPassword, setNeedsPassword] = useState(false);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [remaining, restart] = useCountdown();
  const [setup, setSetup] = useState<{ secret: string; qr: string }>();
  const [mfaCode, setMfaCode] = useState("");
  const [useRecovery, setUseRecovery] = useState(false);
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [signedIn, setSignedIn] = useState<Me>();

  async function startMfaSetup() {
    const result = await api<{ secret: string; otpauth_uri: string }>("/api/auth/mfa-setup", { method: "POST", body: {}, locale });
    const qr = await QRCode.toDataURL(result.data.otpauth_uri, { margin: 1, width: 220 });
    setSetup({ secret: result.data.secret, qr });
  }

  async function submitCode(e: FormEvent) {
    e.preventDefault();
    setError(undefined);
    setBusy(true);
    try {
      const result = await api<{ status: string; me?: Me }>("/api/auth/login", {
        method: "POST",
        body: { phone, code, ...(needsPassword ? { password } : {}) },
        locale,
      });
      if (result.data.status === "signed_in" && result.data.me) onSignedIn(result.data.me);
      else if (result.data.status === "mfa_setup_required") {
        await startMfaSetup();
        setStep("mfa-setup");
      } else if (result.data.status === "mfa_required") setStep("mfa-verify");
    } catch (err) {
      if (err instanceof ApiError && err.code === "password_required") {
        setNeedsPassword(true);
        setError(t("auth.passwordHint"));
      } else setError(errorMessage(err));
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
      if (err instanceof ApiError && err.code === "mfa_challenge_invalid") {
        setStep("phone");
        setCode("");
      }
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  if (step === "phone") {
    return (
      <div className="space-y-5">
        <div>
          <h1 className="text-2xl font-semibold">{t("auth.signInTitle")}</h1>
          <p className="mt-1 text-muted">{t("auth.signInSubtitle")}</p>
        </div>
        {error && <Alert tone="danger">{error}</Alert>}
        <PhoneForm
          purpose="login"
          onSent={(p, wait) => {
            setPhone(p);
            restart(wait);
            setError(undefined);
            setStep("code");
          }}
        />
      </div>
    );
  }

  if (step === "code") {
    return (
      <form onSubmit={submitCode} noValidate className="space-y-5">
        <h1 className="text-2xl font-semibold">{t("auth.codeLabel")}</h1>
        {error && <Alert tone={needsPassword && !password ? "info" : "danger"}>{error}</Alert>}
        <FormField label={t("auth.codeLabel")} hint={t("auth.codeHint", { phone: maskPhone(phone) })}>
          <OTPInput value={code} onChange={(e) => setCode(e.target.value)} autoFocus required />
        </FormField>
        {needsPassword && (
          <FormField label={t("auth.passwordLabel")}>
            <Input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
          </FormField>
        )}
        <Button type="submit" block loading={busy} disabled={code.length !== 6 || (needsPassword && !password)}>
          {t("common.signIn")}
        </Button>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <ResendButton phone={phone} purpose="login" remaining={remaining} restart={restart} />
          <Button variant="ghost" onClick={() => { setStep("phone"); setCode(""); setError(undefined); }}>
            {t("auth.changeNumber")}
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
  const [phone, setPhone] = useState("");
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
    adult: false,
    terms: false,
  });
  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) => setForm((f) => ({ ...f, [key]: value }));

  async function verify(e: FormEvent) {
    e.preventDefault();
    setError(undefined);
    setBusy(true);
    try {
      await api("/api/auth/verify-otp", { method: "POST", body: { phone, code }, locale });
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
          ...(form.password ? { password: form.password } : {}),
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

  if (step === "phone") {
    return (
      <div className="space-y-5">
        <div>
          <h1 className="text-2xl font-semibold">{t("auth.registerTitle")}</h1>
          <p className="mt-1 text-muted">{t("auth.registerSubtitle")}</p>
        </div>
        {error && <Alert tone="danger">{error}</Alert>}
        <PhoneForm purpose="register" onSent={(p, wait) => { setPhone(p); restart(wait); setError(undefined); setStep("code"); }} />
      </div>
    );
  }

  if (step === "code") {
    return (
      <form onSubmit={verify} noValidate className="space-y-5">
        <h1 className="text-2xl font-semibold">{t("auth.codeLabel")}</h1>
        {error && <Alert tone="danger">{error}</Alert>}
        <FormField label={t("auth.codeLabel")} hint={t("auth.codeHint", { phone: maskPhone(phone) })}>
          <OTPInput value={code} onChange={(e) => setCode(e.target.value)} autoFocus />
        </FormField>
        <Button type="submit" block loading={busy} disabled={code.length !== 6}>{t("auth.verify")}</Button>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <ResendButton phone={phone} purpose="register" remaining={remaining} restart={restart} />
          <Button variant="ghost" onClick={() => { setStep("phone"); setCode(""); }}>{t("auth.changeNumber")}</Button>
        </div>
      </form>
    );
  }

  const passwordAllowed = config.data && config.data.password_mode !== "disabled";
  return (
    <form onSubmit={register} noValidate className="space-y-5">
      <div>
        <h1 className="text-2xl font-semibold">{t("auth.detailsTitle")}</h1>
        <p className="mt-1 text-sm text-success">{t("auth.verified")} {maskPhone(phone)}</p>
      </div>
      {error && <Alert tone="danger">{error}</Alert>}
      <FormField label={t("auth.fullName")} error={fieldErrors.full_name}>
        <Input autoComplete="name" value={form.full_name} onChange={(e) => set("full_name", e.target.value)} required />
      </FormField>
      <FormField label={t("auth.email")} hint={t("auth.emailHint")} error={fieldErrors.email}>
        <Input type="email" autoComplete="email" value={form.email} onChange={(e) => set("email", e.target.value)} required />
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
      <FormField label={t("auth.preferredLanguage")}>
        <Select value={form.preferred_language} onChange={(e) => set("preferred_language", e.target.value as typeof locale)}>
          <option value="en">English</option>
          <option value="ml">മലയാളം</option>
        </Select>
      </FormField>
      {passwordAllowed && (
        <FormField label={t("auth.passwordLabel")} optionalLabel={t("common.optional")} hint={t("account.passwordRules")} error={fieldErrors.password}>
          <Input type="password" autoComplete="new-password" value={form.password} onChange={(e) => set("password", e.target.value)} />
        </FormField>
      )}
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
      <Button type="submit" block loading={busy} disabled={!form.full_name || !form.email || !form.adult || !form.terms || !config.data}>
        {t("auth.createAccount")}
      </Button>
    </form>
  );
}
