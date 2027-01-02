"use client";

/* The rest of sign-up, one page per topic, straight after the account is made. Members see the
 * site only once these are done (see CandidateShell). Nothing is stored in the browser: each page
 * is saved to the backend before moving on, so people can stop and continue where they left off.
 *
 *   GET/PATCH candidate/profile/ (version checked) · GET/PATCH candidate/preferences/
 *   GET/POST  candidate/photos/                    · POST candidate/profile/submit/ */

import { Alert, Button, Card, IconChip, SIGNUP_STEPS, StepIndicator, upload, useApiQuery, useErrorMessage, useI18n, useToast } from "@thudakkam/shared/components";
import { type Photo, PhotoThumb, type Preferences, PreferencesList, type ProfileData, type Ref, QueryView, QuickPreferencesForm, WizardFieldsForm, useMutation } from "@thudakkam/shared/profile";
import Link from "next/link";
import { type ReactNode, useRef, useState } from "react";
import { localePath } from "@thudakkam/shared/i18n";

import { type CoupleName, CouplePhoto } from "@/components/couple-photo";

interface Step {
  key: (typeof SIGNUP_STEPS)[number];
  fields?: string[];
  /** Must be filled in to go on. Star, rashi, dosham and sub-caste stay optional (D-3), as do
   * income and physical status, which are private. */
  required?: string[];
}

const STEPS: Step[] = [
  {
    key: "basics",
    fields: ["display_name", "date_of_birth", "gender", "religion", "mother_tongue"],
    required: ["display_name", "date_of_birth", "gender", "religion", "mother_tongue"],
  },
  { key: "religion", fields: ["community", "sub_community", "gothram", "suddha_jadhagam", "dosham", "nakshatra", "rashi"], required: ["community"] },
  {
    key: "personal",
    fields: ["marital_status", "height_cm", "physical_status", "diet", "smoking", "drinking"],
    required: ["marital_status", "height_cm", "diet", "smoking", "drinking"],
  },
  {
    key: "work",
    fields: ["education_level", "field_of_study", "additional_degree", "employer_type", "occupation", "annual_income", "current_country", "current_state", "current_district", "city", "willing_to_relocate"],
    required: ["education_level", "employer_type", "occupation", "current_country", "current_state", "city", "willing_to_relocate"],
  },
  { key: "family", fields: ["family_type", "family_status", "family_values", "father_occupation", "mother_occupation", "siblings", "native_place", "about_family"], required: ["family_type"] },
  { key: "about", fields: ["about", "hobbies"], required: ["about"] },
  { key: "preferences" },
  { key: "finish" },
];

/** The couple beside each page. Never tied to what someone answered. */
const PHOTOS: Record<Step["key"], CoupleName> = {
  account: "veranda",
  basics: "houseboat",
  religion: "houseboat",
  personal: "riverside",
  work: "riverside",
  family: "veranda",
  about: "veranda",
  preferences: "chapel",
  finish: "mandapam",
};

const ICONS: Record<Step["key"], string> = {
  account: "user",
  basics: "user",
  religion: "flower",
  personal: "heart",
  work: "cap",
  family: "family",
  about: "notes",
  preferences: "sliders",
  finish: "image",
};

/** Asked only where they are part of the custom. */
const HOROSCOPE = ["gothram", "suddha_jadhagam", "dosham", "nakshatra", "rashi"];
const NO_HOROSCOPE = ["christian", "muslim"];

/** Where to continue: the first page that still has something needed. */
function firstOpenStep(p: ProfileData): number {
  const blank = (f: string) => p[f] === null || p[f] === undefined || p[f] === "";
  // Lists that can be empty (caste, state) and the job of someone not working don't hold anyone back.
  const canBeBlank = (f: string) => f === "community" || f === "current_state" || (f === "occupation" && p.employer_type === "not_working");
  const open = STEPS.findIndex((s) => s.required?.some((f) => blank(f) && !canBeBlank(f)));
  if (open >= 0) return open;
  return STEPS.findIndex((s) => s.key === (p.looking_for_set ? "finish" : "preferences"));
}

/** A few sentences made from what they have already told us, so nobody starts from a blank box.
 * Only facts every member can see anyway: no income, physical status or family details. */
function useAboutDraft(p: ProfileData): string {
  const { t, locale } = useI18n();
  const text = (f: string) => String(p[f] ?? "").trim();
  const job = text("occupation");
  // "a teacher", "an engineer"; Malayalam has no article.
  const jobWords = locale === "en" ? `${/^[aeiou]/i.test(job) ? "an" : "a"} ${job}` : job;
  const language = (p.mother_tongue as Ref | null)?.name;
  const works = text("employer_type") && text("employer_type") !== "not_working";
  return [
    p.age && text("city") ? t("onboarding.draft.home", { age: p.age, city: text("city") }) : null,
    text("education_level") && text("education_level") !== "other" ? t(`onboarding.draft.education.${text("education_level")}`) : null,
    works && job ? t("onboarding.draft.job", { job: jobWords }) : null,
    language ? t("onboarding.draft.language", { language }) : null,
  ]
    .filter(Boolean)
    .join(" ");
}

export function OnboardingPage() {
  const { t } = useI18n();
  const profile = useApiQuery<ProfileData>("/api/backend/candidate/profile");
  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-semibold">{t("onboarding.title")}</h1>
        <p className="mt-1 text-muted">{t("onboarding.intro")}</p>
      </header>
      <QueryView query={profile}>{(p) => <SignUpPages profile={p} onSaved={profile.setData} />}</QueryView>
    </div>
  );
}

function SignUpPages({ profile, onSaved }: { profile: ProfileData; onSaved: (p: ProfileData) => void }) {
  const { t, locale } = useI18n();
  const [step, setStep] = useState(() => firstOpenStep(profile));
  const headingRef = useRef<HTMLHeadingElement>(null);
  const current = STEPS[step]!;
  const religions = useApiQuery<(Ref & { code: string })[]>("/api/backend/reference/religions");
  const religion = religions.data?.find((r) => r.id === (profile.religion as Ref | null)?.id)?.code ?? "";
  const plain = current.key === "religion" && NO_HOROSCOPE.includes(religion);
  const fields = plain ? current.fields?.filter((f) => !HOROSCOPE.includes(f)) : current.fields;
  const name = (key: string) => t(plain && key === "religion" ? "onboarding.step.community" : `onboarding.step.${key}`);

  function go(to: number) {
    setStep(Math.max(0, Math.min(STEPS.length - 1, to)));
    window.scrollTo({ top: 0 });
    // Move focus to the new page's heading so keyboard and screen-reader users land on it.
    requestAnimationFrame(() => headingRef.current?.focus());
  }

  const back = step > 0 ? (
    <Button type="button" variant="ghost" onClick={() => go(step - 1)}>
      {t("common.back")}
    </Button>
  ) : null;

  if (["submitted", "approved", "paused"].includes(String(profile.status)))
    return (
      <Alert tone="info" title={t(`caseStatus.${profile.status}`)}>
        {t("onboarding.alreadySubmitted")}{" "}
        <Link className="text-link" href={localePath(locale, `/candidate/profile`)}>
          {t("me.nav.profile")}
        </Link>
      </Alert>
    );
  return (
    <>
      <StepIndicator compact steps={SIGNUP_STEPS.map(name)} current={SIGNUP_STEPS.indexOf(current.key)} />
      <div className="xl:grid xl:grid-cols-[minmax(0,1fr)_20rem] xl:items-start xl:gap-6">
        <CouplePhoto
          name={PHOTOS[current.key]}
          sizes="(min-width: 1280px) 320px, 90vw"
          className="mb-4 h-32 w-full rounded-3xl sm:h-44 xl:sticky xl:top-24 xl:order-last xl:mb-0 xl:aspect-square xl:h-auto"
        />
        <Card>
          <h2 ref={headingRef} tabIndex={-1} className="flex items-center gap-3 text-xl font-semibold text-maroon-900 outline-none dark:text-gold-200">
            <IconChip name={ICONS[current.key]} />
            {name(current.key)}
          </h2>
          <p className="mb-6 mt-1 text-muted">{t(plain ? "onboarding.hint.community" : `onboarding.hint.${current.key}`)}</p>
          {fields ? (
            <FieldsStep key={`${current.key}-${profile.version}`} fields={fields} required={current.required} profile={profile} onSaved={onSaved} onNext={() => go(step + 1)} back={back} />
          ) : current.key === "preferences" ? (
            <PreferencesStep onSaved={() => onSaved({ ...profile, looking_for_set: true })} onNext={() => go(step + 1)} back={back} />
          ) : (
            <FinishStep profile={profile} back={back} onEdit={go} />
          )}
        </Card>
      </div>
    </>
  );
}

function FieldsStep({ fields, required, profile, onSaved, onNext, back }: { fields: string[]; required?: string[]; profile: ProfileData; onSaved: (p: ProfileData) => void; onNext: () => void; back: ReactNode }) {
  const { t } = useI18n();
  const { run, busy } = useMutation();
  const about = useAboutDraft(profile);
  return (
    <WizardFieldsForm
      fields={fields}
      required={required}
      suggested={fields.includes("about") ? { about } : undefined}
      profile={profile}
      busy={busy === "save"}
      submitLabel={t("onboarding.saveContinue")}
      extraActions={back}
      onSubmit={async (changes) => {
        if (Object.keys(changes).length === 0) return onNext();
        const r = await run("save", "/api/backend/candidate/profile", "PATCH", { ...changes, version: profile.version }, null);
        if (r) {
          onSaved(r.data as ProfileData);
          onNext();
        }
      }}
    />
  );
}

/** First who and what age, then every other choice as rows people can open or leave on "Any". */
function PreferencesStep({ onSaved, onNext, back }: { onSaved: () => void; onNext: () => void; back: ReactNode }) {
  const { t } = useI18n();
  const query = useApiQuery<Preferences>("/api/backend/candidate/preferences");
  const { run, busy } = useMutation();
  const [part, setPart] = useState<"basics" | "more">("basics");
  const save = async (changes: Record<string, unknown>, version: number) => {
    const r = await run("prefs", "/api/backend/candidate/preferences", "PATCH", { ...changes, version }, null);
    if (r) query.setData(r.data as Preferences);
    else query.reload();
    return Boolean(r);
  };
  const showMore = () => {
    setPart("more");
    window.scrollTo({ top: 0 });
  };
  return (
    <QueryView query={query}>
      {(prefs) =>
        part === "basics" ? (
          <QuickPreferencesForm
            key={prefs.version}
            prefs={prefs}
            busy={busy === "prefs"}
            submitLabel={t("onboarding.saveContinue")}
            extraActions={back}
            onSubmit={async (changes) => {
              if (Object.keys(changes).length > 0 && !(await save(changes, prefs.version))) return;
              onSaved(); // This form can't be sent without saying who you're looking for.
              showMore();
            }}
          />
        ) : (
          <div className="space-y-6">
            <Alert tone="info">{t("onboarding.morePreferences")}</Alert>
            <PreferencesList prefs={prefs} busy={busy === "prefs"} onSubmit={(changes) => save(changes, prefs.version)} />
            <div className="flex flex-wrap gap-2 border-t border-line pt-4">
              <Button onClick={onNext}>{t("common.continue")}</Button>
              <Button variant="ghost" onClick={() => setPart("basics")}>
                {t("common.back")}
              </Button>
            </div>
          </div>
        )
      }
    </QueryView>
  );
}

function PhotoPicker() {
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
    <div className="space-y-4 rounded-2xl border border-line p-4">
      <div>
        <p className="font-semibold">{t("onboarding.photoTitle")}</p>
        <p className="mt-1 text-sm text-muted">{t("onboarding.photoHint")}</p>
      </div>
      <QueryView query={query}>
        {(photos) =>
          photos.length === 0 ? (
            null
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
      <Button variant="secondary" loading={uploading} onClick={() => fileRef.current?.click()}>
        {t("me.photos.upload")}
      </Button>
    </div>
  );
}

function FinishStep({ profile, back, onEdit }: { profile: ProfileData; back: ReactNode; onEdit: (step: number) => void }) {
  const { t, locale } = useI18n();
  const { run, busy } = useMutation();
  const [sent, setSent] = useState(false);
  const status = String(profile.status);
  const missing = profile.missing_for_submission ?? [];
  const canSubmit = status === "draft" || status === "changes_required";
  const stepFor = (field: string) => Math.max(0, STEPS.findIndex((s) => s.fields?.includes(field)));
  return (
    <div className="space-y-5">
      <PhotoPicker />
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
            loading={busy === "submit" || sent}
            onClick={async () => {
              const r = await run("submit", "/api/backend/candidate/profile/submit", "POST", {}, t("safety.profile.submitted"));
              if (r) {
                // A full load, so the site opens up now that sign-up is finished.
                setSent(true);
                window.location.assign(localePath(locale, `/candidate/profile`));
              }
            }}
          >
            {t("safety.profile.submit")}
          </Button>
        )}
        {back}
      </div>
    </div>
  );
}

