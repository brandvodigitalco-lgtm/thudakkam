"use client";

import { AuthLayout, RegisterFlow, useI18n } from "@thudakkam/shared/components";
import Link from "next/link";
import { useRouter } from "next/navigation";

export function RegisterClient({ termsHref, privacyHref }: { termsHref: string; privacyHref: string }) {
  const { locale, t } = useI18n();
  const router = useRouter();
  return (
    <AuthLayout homeHref={`/${locale}`}>
      <RegisterFlow
        accountTypes={["broker_owner"]}
        termsHref={termsHref}
        privacyHref={privacyHref}
        onRegistered={(me) => {
          router.replace(`/${me.preferred_language}/dashboard`);
          router.refresh();
        }}
      />
      <p className="mt-6 text-center text-muted">
        {t("auth.haveAccount")} <Link href={`/${locale}/login`}>{t("common.signIn")}</Link>
      </p>
    </AuthLayout>
  );
}
