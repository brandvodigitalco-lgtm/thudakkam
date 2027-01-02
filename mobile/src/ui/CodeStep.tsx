import { useI18n } from "../i18n";
import { Body, Button, Field, Notice } from ".";

/** The 6-digit SMS code step shared by sign-in and registration. */
export function CodeStep({
  phone,
  code,
  onChangeCode,
  onSubmit,
  onResend,
  onBack,
  resendIn,
  busy,
  error,
  devCode,
  backLabel,
}: {
  phone: string;
  code: string;
  onChangeCode: (value: string) => void;
  onSubmit: () => void;
  onResend: () => void;
  onBack: () => void;
  resendIn: number;
  busy: boolean;
  error?: string;
  devCode?: string;
  backLabel: string;
}) {
  const { t } = useI18n();
  return (
    <>
      <Body muted>{t("auth.codeHint", { phone })}</Body>
      {devCode ? <Notice>{t("mobile.devCode", { code: devCode })}</Notice> : null}
      <Field
        testID="otp-code"
        label={t("auth.codeLabel")}
        value={code}
        onChangeText={(value) => onChangeCode(value.replace(/\D/g, "").slice(0, 6))}
        keyboardType="number-pad"
        textContentType="oneTimeCode"
        autoComplete="sms-otp"
        maxLength={6}
        autoFocus
        error={error}
        onSubmitEditing={onSubmit}
      />
      <Button testID="otp-submit" label={t("auth.verify")} onPress={onSubmit} busy={busy} disabled={code.length !== 6} />
      <Button
        variant="link"
        label={resendIn > 0 ? t("auth.resendIn", { seconds: resendIn }) : t("auth.resendCode")}
        onPress={onResend}
        disabled={resendIn > 0 || busy}
      />
      <Button variant="link" label={backLabel} onPress={onBack} />
    </>
  );
}
