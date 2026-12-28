"use client";

import { AuthLayout, ResetPasswordFlow, useI18n } from "@thudakkam/shared/components";
import { localePath } from "@thudakkam/shared/i18n";

import { CouplePhoto } from "@/components/couple-photo";

export function ForgotPasswordClient() {
  const { locale } = useI18n();
  return (
    <AuthLayout homeHref={localePath(locale)} photo={<CouplePhoto name="riverside" sizes="(min-width: 1024px) 44vw, 90vw" />}>
      <ResetPasswordFlow signInHref={localePath(locale, `/login`)} />
    </AuthLayout>
  );
}
