"use client";

import { AuthLayout, SignInFlow, useI18n } from "@thudakkam/shared/components";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { localePath } from "@thudakkam/shared/i18n";

import { CouplePhoto } from "@/components/couple-photo";

import type { Me } from "@thudakkam/shared/lib/types";

/** Where to go after sign-in: the page that asked for it, else a candidate's own profile, else the account page. */
function afterSignIn(next: string | null, locale: string, me: Me): string {
  if (next && next.startsWith(localePath(locale, `/`)) && !next.startsWith("//")) return next;
  return localePath(locale, me.workspaces.includes("candidate") ? `/candidate/profile` : `/account`);
}

function Inner() {
  const { locale, t } = useI18n();
  const router = useRouter();
  const next = useSearchParams().get("next");
  return (
    <AuthLayout homeHref={localePath(locale)} photo={<CouplePhoto name="houseboat" sizes="(min-width: 1024px) 44vw, 90vw" />}>
      <SignInFlow
        forgotPasswordHref={localePath(locale, `/forgot-password`)}
        onSignedIn={(me) => {
          router.replace(afterSignIn(next, locale, me));
          router.refresh();
        }}
      />
      <p className="mt-6 text-center text-muted">
        {t("auth.noAccount")} <Link href={localePath(locale, `/register`)}>{t("common.register")}</Link>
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
