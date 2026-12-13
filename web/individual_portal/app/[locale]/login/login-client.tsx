"use client";

import { AuthLayout, SignInFlow, useI18n } from "@thudakkam/shared/components";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense } from "react";

import type { Me } from "@thudakkam/shared/lib/types";

/** Where to go after sign-in: the page that asked for it, else a candidate's own profile, else the account page. */
function afterSignIn(next: string | null, locale: string, me: Me): string {
  if (next && next.startsWith(`/${locale}/`) && !next.startsWith("//")) return next;
  return me.workspaces.includes("candidate") ? `/${locale}/candidate/profile` : `/${locale}/account`;
}

function Inner() {
  const { locale, t } = useI18n();
  const router = useRouter();
  const next = useSearchParams().get("next");
  return (
    <AuthLayout homeHref={`/${locale}`}>
      <SignInFlow
        forgotPasswordHref={`/${locale}/forgot-password`}
        onSignedIn={(me) => {
          router.replace(afterSignIn(next, locale, me));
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
