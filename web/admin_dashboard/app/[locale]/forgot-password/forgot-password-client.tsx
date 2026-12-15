"use client";

import { AuthLayout, ResetPasswordFlow, useI18n } from "@thudakkam/shared/components";
import { localePath } from "@thudakkam/shared/i18n";

export function ForgotPasswordClient() {
  const { locale } = useI18n();
  return (
    <AuthLayout homeHref={localePath(locale)} highlights={[]}>
      <ResetPasswordFlow signInHref={localePath(locale, `/login`)} />
    </AuthLayout>
  );
}
