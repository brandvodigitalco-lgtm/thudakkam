"use client";

import { AuthLayout, SignInFlow, useI18n } from "@thudakkam/shared/components";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense } from "react";

function safeNext(next: string | null, locale: string): string {
  return next && next.startsWith(`/${locale}/`) && !next.startsWith("//") ? next : `/${locale}/dashboard`;
}

function Inner() {
  const { locale } = useI18n();
  const router = useRouter();
  const next = useSearchParams().get("next");
  return (
    <AuthLayout homeHref={`/${locale}`} highlights={[]}>
      <SignInFlow
        forgotPasswordHref={`/${locale}/forgot-password`}
        onSignedIn={() => {
          router.replace(safeNext(next, locale));
          router.refresh();
        }}
      />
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
