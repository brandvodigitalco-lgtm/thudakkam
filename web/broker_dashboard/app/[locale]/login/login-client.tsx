"use client";

import { AuthLayout, SignInFlow, useI18n } from "@thudakkam/shared/components";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense } from "react";

function safeNext(next: string | null, locale: string): string {
  return next && next.startsWith(`/${locale}/`) && !next.startsWith("//") ? next : `/${locale}/dashboard`;
}

function Inner() {
  const { locale, t } = useI18n();
  const router = useRouter();
  const next = useSearchParams().get("next");
  return (
    <AuthLayout homeHref={`/${locale}`}>
      <SignInFlow
        forgotPasswordHref={`/${locale}/forgot-password`}
        onSignedIn={() => {
          router.replace(safeNext(next, locale));
          router.refresh();
        }}
      />
      <p className="mt-6 text-center text-muted">
        {t("auth.noAccount")} <Link href={`/${locale}/register`}>{t("common.register")}</Link>
      </p>
    </AuthLayout>
  );
}

export function LoginClient() {
  return (
    <Suspense>
      <Inner />
    </Suspense>
  );
}
