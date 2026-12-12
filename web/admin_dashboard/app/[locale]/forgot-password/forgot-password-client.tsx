"use client";

import { AuthLayout, ResetPasswordFlow, useI18n } from "@thudakkam/shared/components";

export function ForgotPasswordClient() {
  const { locale } = useI18n();
  return (
    <AuthLayout homeHref={`/${locale}`} highlights={[]}>
      <ResetPasswordFlow signInHref={`/${locale}/login`} />
    </AuthLayout>
  );
}
