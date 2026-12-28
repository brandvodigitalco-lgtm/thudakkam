import * as WebBrowser from "expo-web-browser";
import { router } from "expo-router";
import { useEffect, useState } from "react";

import { api } from "../../api/client";
import { deviceInfo, useSession } from "../../auth/session";
import type { AuthConfig, IssuedTokens } from "../../auth/types";
import { config } from "../../config";
import { useI18n } from "../../i18n";
import { errorMessage, fieldError } from "../../lib/errors";
import { toIndianE164 } from "../../lib/phone";
import { useCountdown } from "../../lib/useCountdown";
import { Body, Button, Checkbox, Choice, Field, Notice, Screen, Title } from "../../ui";
import { CodeStep } from "../../ui/CodeStep";

type Step = "phone" | "code" | "details";
type AccountType = "candidate" | "guardian";

export default function Register() {
  const { t, language } = useI18n();
  const { signIn } = useSession();
  const [authConfig, setAuthConfig] = useState<AuthConfig | null>(null);
  const [step, setStep] = useState<Step>("phone");
  const [phoneInput, setPhoneInput] = useState("");
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [devCode, setDevCode] = useState<string | undefined>();
  const [verificationToken, setVerificationToken] = useState("");
  const [accountType, setAccountType] = useState<AccountType>("candidate");
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [adult, setAdult] = useState(false);
  const [terms, setTerms] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [localError, setLocalError] = useState<Record<string, string>>({});
  const [resendIn, startCountdown] = useCountdown();

  useEffect(() => {
    api<AuthConfig>("auth/config/", { auth: false })
      .then(({ data }) => setAuthConfig(data))
      .catch(setError);
  }, []);

  async function run(task: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await task();
    } catch (caught) {
      setError(caught);
    } finally {
      setBusy(false);
    }
  }

  const sendCode = () => {
    const normalised = toIndianE164(phoneInput);
    if (!normalised) {
      setLocalError({ phone: t("auth.phoneOnly") });
      return;
    }
    setLocalError({});
    return run(async () => {
      const { data } = await api<{ resend_available_in: number; dev_code?: string }>("auth/send-otp/", {
        auth: false,
        body: { phone: normalised, purpose: "register" },
      });
      setPhone(normalised);
      setDevCode(data.dev_code);
      setCode("");
      setStep("code");
      startCountdown(data.resend_available_in);
    });
  };

  const verifyCode = () =>
    run(async () => {
      const { data } = await api<{ verification_token: string }>("auth/verify-otp/", {
        auth: false,
        body: { phone, purpose: "register", code },
      });
      setVerificationToken(data.verification_token);
      setStep("details");
    });

  const create = () => {
    const problems: Record<string, string> = {};
    const minLength = authConfig?.password_min_length ?? 10;
    if (fullName.trim().length < 2) problems.full_name = t("mobile.required");
    if (!email.includes("@")) problems.email = t("mobile.required");
    if (password.length < minLength) problems.password = t("auth.passwordRules");
    if (password !== confirm) problems.confirm = t("auth.passwordMismatch");
    setLocalError(problems);
    if (Object.keys(problems).length || !adult || !terms || !authConfig) return;
    return run(async () => {
      const { data } = await api<{ tokens: IssuedTokens }>("auth/register/", {
        auth: false,
        body: {
          verification_token: verificationToken,
          full_name: fullName.trim(),
          email: email.trim(),
          account_type: accountType,
          preferred_language: language,
          is_adult_confirmed: adult,
          terms_version: authConfig.terms_version,
          password,
          ...deviceInfo,
        },
      });
      await signIn(data.tokens);
    });
  };

  const field = (name: string) => localError[name] ?? fieldError(error, name);
  const formError = error && !["phone", "code", "full_name", "email", "password"].some((name) => fieldError(error, name));
  const legal = (slug: "terms" | "privacy") =>
    WebBrowser.openBrowserAsync(`${config.publicSiteUrl}/${language}/legal/${slug}`).catch(() => undefined);

  if (authConfig && !authConfig.registration_enabled) {
    return (
      <Screen>
        <Title>{t("auth.registerTitle")}</Title>
        <Notice>{t("mobile.registrationClosed")}</Notice>
      </Screen>
    );
  }

  return (
    <Screen>
      <Title>{step === "details" ? t("auth.detailsTitle") : t("auth.registerTitle")}</Title>
      {step === "phone" ? (
        <>
          <Body muted>{t("auth.registerSubtitle")}</Body>
          {formError ? <Notice kind="error">{errorMessage(error, t)}</Notice> : null}
          <Field
            testID="register-phone"
            label={t("auth.phoneLabel")}
            hint={t("auth.phoneHint")}
            placeholder={t("mobile.phonePlaceholder")}
            value={phoneInput}
            onChangeText={setPhoneInput}
            keyboardType="phone-pad"
            autoComplete="tel"
            textContentType="telephoneNumber"
            error={field("phone")}
            onSubmitEditing={sendCode}
          />
          <Button testID="register-send" label={t("auth.sendCode")} onPress={sendCode} busy={busy} disabled={!phoneInput.trim()} />
          <Button variant="link" label={`${t("auth.haveAccount")} ${t("common.signIn")}`} onPress={() => router.replace("/login")} />
        </>
      ) : step === "code" ? (
        <CodeStep
          phone={phone}
          code={code}
          onChangeCode={setCode}
          onSubmit={verifyCode}
          onResend={sendCode}
          onBack={() => setStep("phone")}
          backLabel={t("auth.changeNumber")}
          resendIn={resendIn}
          busy={busy}
          devCode={devCode}
          error={error ? field("code") ?? errorMessage(error, t) : undefined}
        />
      ) : (
        <>
          <Notice kind="success">{t("auth.verified")}</Notice>
          {formError ? <Notice kind="error">{errorMessage(error, t)}</Notice> : null}
          <Body>{t("mobile.registerFor")}</Body>
          {(["candidate", "guardian"] as const).map((type) => (
            <Choice
              key={type}
              testID={`account-${type}`}
              label={t(`auth.accountType_${type}`)}
              hint={t(`auth.accountType_${type}_hint`)}
              selected={accountType === type}
              onPress={() => setAccountType(type)}
            />
          ))}
          <Body muted>{t("mobile.brokerOnWeb")}</Body>
          <Field
            testID="register-name"
            label={t("auth.fullName")}
            value={fullName}
            onChangeText={setFullName}
            autoComplete="name"
            textContentType="name"
            error={field("full_name")}
          />
          <Field
            testID="register-email"
            label={t("auth.email")}
            hint={t("auth.emailHint")}
            value={email}
            onChangeText={setEmail}
            keyboardType="email-address"
            autoCapitalize="none"
            autoComplete="email"
            textContentType="emailAddress"
            error={field("email")}
          />
          <Field
            testID="register-password"
            label={t("auth.createPassword")}
            hint={t("auth.passwordRules")}
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            autoComplete="new-password"
            textContentType="newPassword"
            error={field("password")}
          />
          <Field
            testID="register-confirm"
            label={t("auth.confirmPassword")}
            value={confirm}
            onChangeText={setConfirm}
            secureTextEntry
            autoComplete="new-password"
            textContentType="newPassword"
            error={field("confirm")}
          />
          <Checkbox testID="register-adult" label={t("auth.adultConfirm")} checked={adult} onChange={setAdult} />
          <Checkbox
            testID="register-terms"
            label={t("auth.termsAccept", { version: authConfig?.terms_version ?? "" })}
            checked={terms}
            onChange={setTerms}
          />
          <Button variant="link" label={t("auth.readTerms")} onPress={() => legal("terms")} />
          <Button variant="link" label={t("auth.readPrivacy")} onPress={() => legal("privacy")} />
          <Button
            testID="register-submit"
            label={t("auth.createAccount")}
            onPress={create}
            busy={busy}
            disabled={!adult || !terms || !authConfig}
          />
        </>
      )}
    </Screen>
  );
}
