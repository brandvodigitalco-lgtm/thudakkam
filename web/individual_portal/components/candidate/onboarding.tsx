"use client";

/* Guided profile setup: the same profile, preferences and photo endpoints as the editor pages,
 * one step at a time. Nothing new is stored in the browser; each step is saved to the backend
 * before moving on, so a member can stop and continue later from where the data stands.
 *
 *   GET/PATCH candidate/profile/ (version checked) · GET/PATCH candidate/preferences/
 *   GET/POST  candidate/photos/                    · POST candidate/profile/submit/ */

import { Alert, Button, Card, StepIndicator, upload, useApiQuery, useErrorMessage, useI18n, useToast } from "@thudakkam/shared/components";
import { type Photo, PhotoThumb, type Preferences, PreferencesForm, type ProfileData, QueryView, SECTIONS, WizardSectionsForm, useMutation } from "@thudakkam/shared/profile";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type ReactNode, useRef, useState } from "react";
import { localePath } from "@thudakkam/shared/i18n";

const STEPS: { key: string; sections?: string[] }[] = [
  { key: "basics", sections: ["identity", "personal"] },
  { key: "faith", sections: ["religion", "horoscope"] },
  { key: "work", sections: ["education_career"] },
  { key: "home", sections: ["location", "family", "about"] },
  { key: "preferences" },
  { key: "photos" },
  { key: "review" },
];

export function OnboardingPage() {
  const { t, locale } = useI18n();
  const profile = useApiQuery<ProfileData>("/api/backend/candidate/profile");
  const [step, setStep] = useState(0);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const current = STEPS[step]!;

  function go(to: number) {
    setStep(Math.max(0, Math.min(STEPS.length - 1, to)));
    window.scrollTo({ top: 0 });
    // Move focus to the new step's heading so keyboard and screen-reader users land on it.
    requestAnimationFrame(() => headingRef.current?.focus());
  }

  const back = step > 0 ? (
    <Button type="button" variant="ghost" onClick={() => go(step - 1)}>
      {t("common.back")}
    </Button>
  ) : null;

  return (
    <div className="space-y-6">
      <header>
        <p className="th-eyebrow text-gold-600">{t("onboarding.eyebrow")}</p>
        <h1 className="mt-1 text-2xl font-semibold">{t("onboarding.title")}</h1>
        <p className="mt-1 text-muted">{t("onboarding.intro")}</p>
      </header>
      <StepIndicator steps={STEPS.map((s) => t(`onboarding.step.${s.key}`))} current={step} />
      <QueryView query={profile}>
        {(p) =>
          ["submitted", "approved", "paused"].includes(String(p.status)) && current.key !== "review" ? (
            <Alert tone="info" title={t(`caseStatus.${p.status}`)}>
              {t("onboarding.alreadySubmitted")}{" "}
              <Link className="text-link" href={localePath(locale, `/candidate/profile`)}>
                {t("me.nav.profile")}
              </Link>
            </Alert>
          ) : (
            <Card>
              <h2 ref={headingRef} tabIndex={-1} className="text-xl font-semibold text-navy-900 outline-none dark:text-gold-200">
                {t(`onboarding.step.${current.key}`)}
              </h2>
              <p className="mb-6 mt-1 text-muted">{t(`onboarding.hint.${current.key}`)}</p>
              {current.sections ? (
                <SectionsStep key={`${current.key}-${p.version}`} sections={current.sections} profile={p} onSaved={profile.setData} onNext={() => go(step + 1)} back={back} />
              ) : current.key === "preferences" ? (
                <PreferencesStep onNext={() => go(step + 1)} back={back} />
              ) : current.key === "photos" ? (
                <PhotosStep onNext={() => go(step + 1)} back={back} />
              ) : (
                <ReviewStep profile={p} onSaved={profile.setData} back={back} onEdit={(i) => go(i)} />
              )}
            </Card>
          )
        }
      </QueryView>
    </div>
  );
}

function SectionsStep({ sections, profile, onSaved, onNext, back }: { sections: string[]; profile: ProfileData; onSaved: (p: ProfileData) => void; onNext: () => void; back: ReactNode }) {
  const { t } = useI18n();
  const { run, busy } = useMutation();
  return (
    <WizardSectionsForm
      sections={sections}
      profile={profile}
      busy={busy === "save"}
      submitLabel={t("onboarding.saveContinue")}
      extraActions={back}
      onSubmit={async (changes) => {
        if (Object.keys(changes).length === 0) return onNext();
        const r = await run("save", "/api/backend/candidate/profile", "PATCH", { ...changes, version: profile.version }, t("me.profile.saved"));
        if (r) {
          onSaved(r.data as ProfileData);
          onNext();
        }
      }}
    />
  );
}

function PreferencesStep({ onNext, back }: { onNext: () => void; back: ReactNode }) {
  const { t } = useI18n();
  const query = useApiQuery<Preferences>("/api/backend/candidate/preferences");
  const { run, busy } = useMutation();
  return (
    <QueryView query={query}>
      {(prefs) => (
        <PreferencesForm
          key={prefs.version}
          prefs={prefs}
          busy={busy === "prefs"}
          allowUnchanged
          submitLabel={t("onboarding.saveContinue")}
          extraActions={back}
          onSubmit={async (changes) => {
            if (Object.keys(changes).length === 0) return onNext();
            const r = await run("prefs", "/api/backend/candidate/preferences", "PATCH", { ...changes, version: prefs.version }, t("me.preferences.saved"));
            if (r) {
              query.setData(r.data as Preferences);
              onNext();
            } else query.reload();
          }}
        />
      )}
    </QueryView>
  );
}

function PhotosStep({ onNext, back }: { onNext: () => void; back: ReactNode }) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const errorMessage = useErrorMessage();
  const query = useApiQuery<Photo[]>("/api/backend/candidate/photos");
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);

  async function onFile(file: File | undefined) {
    if (!file) return;
    setUploading(true);
    try {
      await upload("/api/backend/candidate/photos", "image", file, locale);
      toast(t("me.photos.uploaded"));
      query.reload();
    } catch (error) {
      toast(errorMessage(error), "danger");
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  return (
    <div className="space-y-5">
      <Alert tone="info">{t("me.photos.explain")}</Alert>
      <QueryView query={query}>
        {(photos) =>
          photos.length === 0 ? (
            <p className="text-muted">{t("onboarding.noPhotos")}</p>
          ) : (
            <ul className="flex flex-wrap gap-3">
              {photos.map((ph) => (
                <li key={ph.id}>
                  <PhotoThumb photoId={ph.id} name="" size="lg" />
                </li>
              ))}
            </ul>
          )
        }
      </QueryView>
      <input ref={fileRef} id="th-onboarding-photo" type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" aria-label={t("me.photos.upload")} onChange={(e) => onFile(e.target.files?.[0])} />
      <div className="flex flex-wrap gap-2 border-t border-line pt-4">
        <Button variant="secondary" loading={uploading} onClick={() => fileRef.current?.click()}>
          {t("me.photos.upload")}
        </Button>
        <Button onClick={onNext}>{t("onboarding.continue")}</Button>
        {back}
      </div>
    </div>
  );
}

function ReviewStep({ profile, onSaved, back, onEdit }: { profile: ProfileData; onSaved: (p: ProfileData) => void; back: ReactNode; onEdit: (step: number) => void }) {
  const { t, locale } = useI18n();
  const router = useRouter();
  const { run, busy } = useMutation();
  const status = String(profile.status);
  const missing = profile.missing_for_submission ?? [];
  const canSubmit = status === "draft" || status === "changes_required";
  const stepFor = (field: string) => Math.max(0, STEPS.findIndex((s) => s.sections?.some((sec) => sectionHas(sec, field))));
  return (
    <div className="space-y-5">
      <div>
        <p className="font-medium">{t("safety.profile.completeness", { pct: profile.completeness_pct })}</p>
        <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-line" role="progressbar" aria-valuenow={profile.completeness_pct} aria-valuemin={0} aria-valuemax={100} aria-label={t("safety.profile.completeness", { pct: profile.completeness_pct })}>
          <div className="h-full bg-gold-400" style={{ width: `${profile.completeness_pct}%` }} />
        </div>
      </div>
      {!canSubmit ? (
        <Alert tone="success" title={t(`caseStatus.${status}`)}>{t(`safety.profile.explain.${status}`)}</Alert>
      ) : missing.length > 0 ? (
        <Alert tone="warning" title={t("onboarding.missingTitle")}>
          <ul className="mt-1 list-disc pl-5">
            {missing.map((f) => (
              <li key={f}>
                <button type="button" className="text-link underline" onClick={() => onEdit(stepFor(f))}>
                  {t(`profile.field.${f}`)}
                </button>
              </li>
            ))}
          </ul>
        </Alert>
      ) : (
        <Alert tone="info" title={t("onboarding.readyTitle")}>{t("onboarding.readyBody")}</Alert>
      )}
      {!profile.looking_for_set && <Alert tone="warning" title={t("me.profile.lookingForTitle")}>{t("me.profile.lookingForBody")}</Alert>}
      <div className="flex flex-wrap gap-2 border-t border-line pt-4">
        {canSubmit && (
          <Button
            disabled={missing.length > 0}
            loading={busy === "submit"}
            onClick={async () => {
              const r = await run("submit", "/api/backend/candidate/profile/submit", "POST", {}, t("safety.profile.submitted"));
              if (r) {
                onSaved(r.data as ProfileData);
                router.push(localePath(locale, `/candidate/profile`));
              }
            }}
          >
            {t("safety.profile.submit")}
          </Button>
        )}
        <Link href={localePath(locale, `/candidate/profile`)} className="inline-flex min-h-touch items-center rounded-md px-4 font-medium text-link">
          {t("onboarding.finishLater")}
        </Link>
        {back}
      </div>
    </div>
  );
}


function sectionHas(section: string, field: string): boolean {
  return (SECTIONS[section] ?? []).some((d) => d.name === field);
}
