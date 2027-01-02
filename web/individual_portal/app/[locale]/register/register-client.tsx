"use client";

import { AuthLayout, RegisterFlow, useI18n } from "@thudakkam/shared/components";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { localePath } from "@thudakkam/shared/i18n";

import { CouplePhoto } from "@/components/couple-photo";

export function RegisterClient({ family = false, termsHref, privacyHref }: { family?: boolean; termsHref: string; privacyHref: string }) {
  const { locale, t } = useI18n();
  const router = useRouter();
  return (
    <AuthLayout homeHref={localePath(locale)} photo={<CouplePhoto name="proposal" sizes="(min-width: 1024px) 44vw, 90vw" />}>
      <RegisterFlow
        accountTypes={family ? ["guardian", "candidate"] : ["candidate", "guardian"]}
        termsHref={termsHref}
        privacyHref={privacyHref}
        onRegistered={(me) => {
          // New candidates go straight to the guided profile setup; guardians to their account.
          router.replace(localePath(me.preferred_language, me.workspaces.includes("candidate") ? `/candidate/onboarding` : `/account`));
          router.refresh();
        }}
      />
      <p className="mt-6 text-center text-muted">
        {t("auth.haveAccount")} <Link href={localePath(locale, `/login`)}>{t("common.signIn")}</Link>
      </p>
    </AuthLayout>
  );
}
