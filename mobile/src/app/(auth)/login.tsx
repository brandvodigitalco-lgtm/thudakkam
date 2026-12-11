import { router } from "expo-router";
import { useState } from "react";

import { api, ApiError } from "../../api/client";
import { deviceInfo, useSession } from "../../auth/session";
import type { IssuedTokens, LoginChallenge } from "../../auth/types";
import { useI18n } from "../../i18n";
import { errorMessage, fieldError } from "../../lib/errors";
import { normaliseIdentifier } from "../../lib/phone";
import { useCountdown } from "../../lib/useCountdown";
import { Body, Button, Field, Notice, Screen, Title } from "../../ui";
import { CodeStep } from "../../ui/CodeStep";

export default function Login() {
  const { t } = useI18n();
  const { signIn, notice, clearNotice } = useSession();
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [challenge, setChallenge] = useState<LoginChallenge | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [resendIn, startCountdown] = useCountdown();

  async function run(task: () => Promise<void>) {
    setBusy(true);
    setError(null);
    clearNotice();
    try {
      await task();
    } catch (caught) {
      setError(caught);
    } finally {
      setBusy(false);
    }
  }

  const start = () =>
    run(async () => {
      const { data } = await api<LoginChallenge>("auth/login/", {
        auth: false,
        body: { identifier: normaliseIdentifier(identifier), password },
      });
      setPassword("");
      setChallenge(data);
      setCode("");
      startCountdown(data.resend_available_in);
    });

  const resend = () =>
    run(async () => {
      if (!challenge) return;
      const { data } = await api<LoginChallenge>("auth/login/resend/", { auth: false, body: { challenge: challenge.challenge } });
      setChallenge(data);
      startCountdown(data.resend_available_in);
    });

  const verify = () =>
    run(async () => {
      if (!challenge) return;
      const { data } = await api<{ tokens?: IssuedTokens; challenge?: string }>("auth/login/verify/", {
        auth: false,
        body: { challenge: challenge.challenge, code, ...deviceInfo },
      });
      // Administrators must also use an authenticator: they sign in on the admin dashboard only.
      if (!data.tokens) throw new ApiError(403, "use_admin_dashboard", t("errors.use_admin_dashboard"));
      await signIn(data.tokens);
    });

  return (
    <Screen>
      <Title>{t("auth.signInTitle")}</Title>
      {notice ? <Notice>{t(notice)}</Notice> : null}
      {challenge ? (
        <CodeStep
          phone={challenge.phone_hint}
          code={code}
          onChangeCode={setCode}
          onSubmit={verify}
          onResend={resend}
          onBack={() => setChallenge(null)}
          backLabel={t("auth.startOver")}
          resendIn={resendIn}
          busy={busy}
          devCode={challenge.dev_code}
          error={error ? errorMessage(error, t) : undefined}
        />
      ) : (
        <>
          <Body muted>{t("auth.signInSubtitle")}</Body>
          {error && !fieldError(error, "identifier") && !fieldError(error, "password") ? (
            <Notice kind="error">{errorMessage(error, t)}</Notice>
          ) : null}
          <Field
            testID="login-identifier"
            label={t("auth.identifierLabel")}
            hint={t("auth.identifierHint")}
            value={identifier}
            onChangeText={setIdentifier}
            autoCapitalize="none"
            autoComplete="username"
            textContentType="username"
            keyboardType="email-address"
            error={fieldError(error, "identifier")}
          />
          <Field
            testID="login-password"
            label={t("auth.passwordLabel")}
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            autoComplete="current-password"
            textContentType="password"
            error={fieldError(error, "password")}
            onSubmitEditing={start}
          />
          <Button
            testID="login-submit"
            label={t("auth.continue")}
            onPress={start}
            busy={busy}
            disabled={!identifier.trim() || !password}
          />
          <Button variant="link" label={t("auth.forgotPassword")} onPress={() => router.push("/reset-password")} />
          <Button variant="link" label={`${t("auth.noAccount")} ${t("common.register")}`} onPress={() => router.replace("/register")} />
        </>
      )}
    </Screen>
  );
}
