import { router } from "expo-router";
import { useState } from "react";

import { api } from "../../api/client";
import { useI18n } from "../../i18n";
import { errorMessage, fieldError } from "../../lib/errors";
import { normaliseIdentifier } from "../../lib/phone";
import { Body, Button, Field, Notice, Screen, Title } from "../../ui";

export default function ResetPassword() {
  const { t } = useI18n();
  const [identifier, setIdentifier] = useState("");
  const [sent, setSent] = useState(false);
  const [smsCode, setSmsCode] = useState("");
  const [emailCode, setEmailCode] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [mismatch, setMismatch] = useState(false);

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

  const request = () =>
    run(async () => {
      await api("auth/password/reset/request/", { auth: false, body: { identifier: normaliseIdentifier(identifier) } });
      setSent(true);
    });

  const reset = () => {
    setMismatch(password !== confirm);
    if (password !== confirm) return;
    return run(async () => {
      await api("auth/password/reset/", {
        auth: false,
        body: { identifier: normaliseIdentifier(identifier), sms_code: smsCode, email_code: emailCode, new_password: password },
      });
      setDone(true);
    });
  };

  const digits = (value: string) => value.replace(/\D/g, "").slice(0, 6);
  const formError = error && !["sms_code", "email_code", "new_password", "identifier"].some((name) => fieldError(error, name));

  return (
    <Screen>
      <Title>{t("auth.resetTitle")}</Title>
      {done ? (
        <>
          <Notice kind="success">{t("auth.resetDone")}</Notice>
          <Button label={t("auth.backToSignIn")} onPress={() => router.replace("/login")} />
        </>
      ) : (
        <>
          {formError ? <Notice kind="error">{errorMessage(error, t)}</Notice> : null}
          {!sent ? (
            <>
              <Body muted>{t("auth.resetIntro")}</Body>
              <Field
                testID="reset-identifier"
                label={t("auth.identifierLabel")}
                value={identifier}
                onChangeText={setIdentifier}
                autoCapitalize="none"
                keyboardType="email-address"
                error={fieldError(error, "identifier")}
              />
              <Button testID="reset-send" label={t("auth.resetSendCodes")} onPress={request} busy={busy} disabled={!identifier.trim()} />
            </>
          ) : (
            <>
              <Body muted>{t("auth.resetCodesIntro")}</Body>
              <Field
                testID="reset-sms"
                label={t("auth.smsCodeLabel")}
                value={smsCode}
                onChangeText={(value) => setSmsCode(digits(value))}
                keyboardType="number-pad"
                autoComplete="sms-otp"
                error={fieldError(error, "sms_code")}
              />
              <Field
                testID="reset-email"
                label={t("auth.emailCodeLabel")}
                value={emailCode}
                onChangeText={(value) => setEmailCode(digits(value))}
                keyboardType="number-pad"
                error={fieldError(error, "email_code")}
              />
              <Field
                testID="reset-password"
                label={t("auth.newPassword")}
                hint={t("auth.passwordRules")}
                value={password}
                onChangeText={setPassword}
                secureTextEntry
                autoComplete="new-password"
                error={fieldError(error, "new_password")}
              />
              <Field
                testID="reset-confirm"
                label={t("auth.confirmPassword")}
                value={confirm}
                onChangeText={setConfirm}
                secureTextEntry
                autoComplete="new-password"
                error={mismatch ? t("auth.passwordMismatch") : undefined}
              />
              <Button
                testID="reset-submit"
                label={t("auth.resetSubmit")}
                onPress={reset}
                busy={busy}
                disabled={smsCode.length !== 6 || emailCode.length !== 6 || !password}
              />
              <Button variant="link" label={t("auth.resendCodes")} onPress={request} disabled={busy} />
            </>
          )}
          <Button variant="link" label={t("auth.backToSignIn")} onPress={() => router.replace("/login")} />
        </>
      )}
    </Screen>
  );
}
