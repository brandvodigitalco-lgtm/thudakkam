"use client";

/* The candidate's own self-service pages (Phase 2): profile editor, photos, partner
 * preferences, privacy, discovery, member profiles, shortlist and connections.
 *
 * Every rule is enforced by the backend (ownership, approval, mutual eligibility, privacy
 * levels, duplicate interests). These pages only show what the API returned and never hold
 * contact details: there is no contact or chat before — or, until D-11/D-12 are decided,
 * after — mutual acceptance. */

import { Alert, Badge, Button, Card, FormField, Icon, Select, upload, useApiQuery, useErrorMessage, useI18n, useToast } from "@thudakkam/shared/components";
import {
  type MemberCard,
  MemberCardView,
  type Photo,
  PhotoThumb,
  type Preferences,
  PreferencesList,
  ProfileRejectionAppeal,
  ProfileVisibilityCard,
  type ProfileData,
  ProfileSections,
  QueryView,
  ReportButton,
  SectionForm,
  type ShortlistEntry,
  StatusBadge,
  fmtDate,
  useMutation,
  usePaged,
} from "@thudakkam/shared/profile";
import Link from "next/link";

import { MemberActions, PhotoRequestsPanel, VisitsSetting } from "./matchmaking";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { localePath } from "@thudakkam/shared/i18n";

import { EmptyPhoto } from "@/components/couple-photo";

const SECTIONS = ["identity", "personal", "religion", "location", "education_career", "about", "family", "horoscope"];
const STATUS_TONE: Record<string, "info" | "success" | "warning" | "danger"> = {
  draft: "info",
  submitted: "info",
  approved: "success",
  changes_required: "warning",
  rejected: "danger",
  paused: "info",
};

/* ------------------------------------------------------------------ profile */

export function MyProfilePage() {
  const { t, locale } = useI18n();
  const query = useApiQuery<ProfileData>("/api/backend/candidate/profile");
  const { run, busy } = useMutation();
  const [editing, setEditing] = useState<string | null>(null);

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">{t("me.profile.title")}</h1>
      <QueryView query={query}>
        {(p) => {
          const status = String(p.status);
          const missing = p.missing_for_submission ?? [];
          const canSubmit = status === "draft" || status === "changes_required";
          return (
            <>
              <ProfileSummary profile={p} />
              {(status !== "approved" || p.status_reason_text) && (
                <Alert tone={STATUS_TONE[status] ?? "info"} title={t(`caseStatus.${status}`)}>
                  {t(`safety.profile.explain.${status}`)}
                  {p.status_reason_text && status !== "approved" && (
                    <span className="mt-2 block">
                      <strong>{t("safety.profile.reason")}:</strong> {p.status_reason_text}
                    </span>
                  )}
                </Alert>
              )}
              {canSubmit &&
                (missing.length > 0 || !p.looking_for_set ? (
                  <Link href={localePath(locale, `/candidate/onboarding`)} className="inline-flex min-h-touch items-center rounded-full bg-primary px-6 font-semibold text-primary-fg no-underline hover:bg-primary-hover hover:no-underline">
                    {t("onboarding.cardCta")}
                  </Link>
                ) : (
                  <Button
                    loading={busy === "submit"}
                    onClick={async () => {
                      const r = await run("submit", "/api/backend/candidate/profile/submit", "POST", {}, t("safety.profile.submitted"));
                      if (r) query.setData(r.data as ProfileData);
                    }}
                  >
                    {t("safety.profile.submit")}
                  </Button>
                ))}
              {status === "rejected" && <ProfileRejectionAppeal />}
              <p className="text-sm text-muted">{t("me.profile.saveExplain")}</p>
              <ProfileSections
                profile={p}
                sections={SECTIONS}
                editing={editing}
                onAdd={setEditing}
                actions={(section) =>
                  editing === section ? null : (
                    <Button variant="secondary" onClick={() => setEditing(section)}>
                      {t("common.edit")}
                    </Button>
                  )
                }
                renderForm={(section) => (
                  <SectionForm
                    key={`${section}-${p.version}`}
                    section={section}
                    profile={p}
                    mode="edit"
                    busy={busy === "save"}
                    onCancel={() => setEditing(null)}
                    onSubmit={async (changes) => {
                      const r = await run("save", "/api/backend/candidate/profile", "PATCH", { ...changes, version: p.version }, t("me.profile.saved"));
                      if (r) {
                        setEditing(null);
                        query.setData(r.data as ProfileData);
                      } else query.reload(); // e.g. a version conflict: show the latest copy
                    }}
                  />
                )}
              />
              <ProfileVisibilityCard profile={p} onChange={query.setData} />
            </>
          );
        }}
      </QueryView>
    </div>
  );
}

/** Photo, name and how complete the profile is, with the next useful things to do. */
function ProfileSummary({ profile }: { profile: ProfileData }) {
  const { t, locale } = useI18n();
  const photos = useApiQuery<Photo[]>("/api/backend/candidate/photos");
  const base = localePath(locale, `/candidate`);
  const main = photos.data?.find((ph) => ph.is_primary) ?? photos.data?.[0];
  const label = t("safety.profile.completeness", { pct: profile.completeness_pct });
  const next = [
    photos.data?.length === 0 && { href: `${base}/photos`, icon: "image", label: t("me.profile.next.photo") },
    !profile.looking_for_set && { href: `${base}/preferences`, icon: "sliders", label: t("me.profile.next.preferences") },
    { href: `${base}/verification`, icon: "shield", label: t("me.profile.next.verify") },
    { href: `${base}/privacy`, icon: "lock", label: t("me.profile.next.privacy") },
  ].filter((x) => x !== false);
  return (
    <Card>
      <div className="flex items-center gap-4">
        <PhotoThumb photoId={main?.id ?? null} name={String(profile.display_name || "")} size="lg" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-xl font-bold">{String(profile.display_name || "")}</p>
          <p className="text-sm text-muted">{t("match.card.id", { code: profile.profile_code })}</p>
          <p className="mt-3 text-sm font-medium">{label}</p>
          <div className="mt-1.5 h-2 w-full max-w-sm overflow-hidden rounded-full bg-line" role="progressbar" aria-valuenow={profile.completeness_pct} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
            <div className="h-full bg-gold-500" style={{ width: `${profile.completeness_pct}%` }} />
          </div>
        </div>
      </div>
      <div className="mt-5 flex flex-wrap gap-2">
        {next.map((x) => (
          <Link key={x.href} href={x.href} className="inline-flex min-h-touch items-center gap-2 rounded-full border border-line px-4 font-semibold text-fg no-underline hover:bg-blue-50 hover:no-underline dark:hover:bg-accent-soft">
            <Icon name={x.icon} className="h-5 w-5 text-gold-600" />
            {x.label}
          </Link>
        ))}
      </div>
    </Card>
  );
}

/* ------------------------------------------------------------------ photos */

export function MyPhotosPage() {
  const { t, locale } = useI18n();
  const toast = useToast();
  const errorMessage = useErrorMessage();
  const query = useApiQuery<Photo[]>("/api/backend/candidate/photos");
  const { run, busy } = useMutation();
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
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">{t("me.nav.photos")}</h1>
      <Alert tone="info">{t("me.photos.explain")}</Alert>
      <Card
        title={t("me.nav.photos")}
        actions={
          <>
            <input ref={fileRef} id="th-my-photo" type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" aria-label={t("me.photos.upload")} onChange={(e) => onFile(e.target.files?.[0])} />
            <Button loading={uploading} onClick={() => fileRef.current?.click()}>
              {t("me.photos.upload")}
            </Button>
          </>
        }
      >
        <QueryView query={query} empty={(d) => d.length === 0}>
          {(photos) => (
            <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3">
              {photos.map((ph) => (
                <li key={ph.id} className="space-y-2">
                  <PhotoThumb photoId={ph.id} name="" size="lg" />
                  <div className="flex flex-wrap gap-1">
                    <StatusBadge status={ph.moderation_status} />
                    {ph.is_primary && <Badge tone="gold">{t("guardian.photos.primary")}</Badge>}
                  </div>
                  {!ph.uploaded_by_self && <p className="text-xs text-muted">{t("guardian.photos.byFamily")}</p>}
                  <div className="flex flex-wrap gap-1">
                    {!ph.is_primary && ph.moderation_status !== "rejected" && (
                      <Button variant="secondary" loading={busy === `p-${ph.id}`} onClick={async () => (await run(`p-${ph.id}`, `/api/backend/candidate/photos/${ph.id}/primary`, "POST", {}, t("me.photos.primarySet"))) && query.reload()}>
                        {t("me.photos.makePrimary")}
                      </Button>
                    )}
                    <Button variant="ghost" loading={busy === `d-${ph.id}`} onClick={async () => (await run(`d-${ph.id}`, `/api/backend/candidate/photos/${ph.id}`, "DELETE", undefined, t("me.photos.deleted"))) && query.reload()}>
                      {t("common.delete")}
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </QueryView>
      </Card>
    </div>
  );
}

/* ------------------------------------------------------------------ preferences */

export function MyPreferencesPage() {
  const { t } = useI18n();
  const query = useApiQuery<Preferences>("/api/backend/candidate/preferences");
  const { run, busy } = useMutation();
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">{t("me.nav.preferences")}</h1>
      <Alert tone="info">{t("me.preferences.explain")}</Alert>
      <QueryView query={query}>
        {(prefs) => (
          <>
            {prefs.seeking_genders.length === 0 && (
              <Alert tone="warning" title={t("me.profile.lookingForTitle")}>
                {t("me.preferences.lookingForRequired")}
              </Alert>
            )}
            <PreferencesList
              prefs={prefs}
              busy={busy === "prefs"}
              onSubmit={async (changes) => {
                const r = await run("prefs", "/api/backend/candidate/preferences", "PATCH", { ...changes, version: prefs.version }, t("me.preferences.saved"));
                if (r) query.setData(r.data as Preferences);
                else query.reload();
              }}
            />
          </>
        )}
      </QueryView>
    </div>
  );
}

/* ------------------------------------------------------------------ privacy */

interface Privacy {
  profile_visibility: string;
  photo_visibility: string;
  cultural_visibility: string;
  family_visibility: string;
  sensitive_visibility: string;
  contact_visibility: string;
  interest_permission: string;
  show_profile_visits: boolean;
}

type PrivacyChoice = Exclude<keyof Privacy, "show_profile_visits">;

const PRIVACY_OPTIONS: Record<PrivacyChoice, string[]> = {
  profile_visibility: ["members", "hidden"],
  photo_visibility: ["members", "after_interest", "after_mutual"],
  cultural_visibility: ["members", "after_interest", "after_mutual", "only_me"],
  family_visibility: ["members", "after_interest", "after_mutual", "only_me"],
  sensitive_visibility: ["members", "after_interest", "after_mutual", "only_me"],
  contact_visibility: ["nobody", "mutual_connections"],
  interest_permission: ["all_eligible", "nobody"],
};

export function PrivacyPage() {
  const { t } = useI18n();
  const query = useApiQuery<Privacy>("/api/backend/candidate/privacy");
  const { run, busy } = useMutation();
  const [form, setForm] = useState<Privacy | null>(null);
  useEffect(() => setForm(query.data ?? null), [query.data]);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!form || !query.data) return;
    const changes = Object.fromEntries(Object.entries(form).filter(([k, v]) => query.data![k as keyof Privacy] !== v));
    if (Object.keys(changes).length === 0) return;
    const r = await run("privacy", "/api/backend/candidate/privacy", "PATCH", changes, t("me.privacy.saved"));
    if (r) query.setData(r.data as Privacy);
  }

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">{t("me.nav.privacy")}</h1>
      <Alert tone="info">{t("me.privacy.explain")}</Alert>
      <QueryView query={query}>
        {() =>
          form && (
            <Card title={t("me.privacy.title")}>
              <form className="space-y-5" onSubmit={save}>
                {(Object.keys(PRIVACY_OPTIONS) as PrivacyChoice[]).map((key) => (
                  <FormField key={key} label={t(`me.privacy.field.${key}`)} hint={t(`me.privacy.hint.${key}`)}>
                    <Select value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })}>
                      {PRIVACY_OPTIONS[key].map((o) => (
                        <option key={o} value={o}>
                          {t(`me.privacy.opt.${o}`)}
                        </option>
                      ))}
                    </Select>
                  </FormField>
                ))}
                {form.contact_visibility === "mutual_connections" && <Alert tone="info">{t("me.privacy.contactNotYet")}</Alert>}
                <Button type="submit" loading={busy === "privacy"}>
                  {t("common.save")}
                </Button>
              </form>
            </Card>
          )
        }
      </QueryView>
      {form && (
        <VisitsSetting
          value={form.show_profile_visits}
          onSaved={(v) => {
            setForm({ ...form, show_profile_visits: v });
            if (query.data) query.setData({ ...query.data, show_profile_visits: v });
          }}
        />
      )}
      <PhotoRequestsPanel />
    </div>
  );
}

/* ------------------------------------------------------------------ shortlist */

export function ShortlistPage() {
  const { t, locale } = useI18n();
  const { query, pager } = usePaged<ShortlistEntry>("/api/backend/candidate/shortlist");
  const { run, busy } = useMutation();
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">{t("me.nav.shortlist")}</h1>
      <Alert tone="info">{t("me.shortlist.explain")}</Alert>
      <QueryView query={query} empty={(d) => d.length === 0} emptyMedia={<EmptyPhoto name="veranda" />}>
        {(rows) => (
          <div className="grid gap-4 lg:grid-cols-2">
            {rows.map((e) => (
              <MemberCardView
                key={e.id}
                card={{ ...e.profile, shortlisted: true }}
                actions={
                  <>
                    <span className="mr-auto self-center text-sm text-muted">
                      {e.added_by === "self" ? fmtDate(e.created_at, locale) : `${t("guardian.shortlist.addedBy", { name: e.added_by })} · ${fmtDate(e.created_at, locale)}`}
                    </span>
                    <MemberActions card={{ ...e.profile, shortlisted: true }} onDone={query.reload} />
                    <Button variant="ghost" loading={busy === e.id} onClick={async () => (await run(e.id, `/api/backend/candidate/shortlist/${e.id}`, "DELETE", undefined, t("me.shortlist.removed"))) && query.reload()}>
                      {t("guardian.shortlist.remove")}
                    </Button>
                  </>
                }
                footer={e.note ? <p className="mt-2 text-sm italic text-muted">“{e.note}”</p> : undefined}
              />
            ))}
          </div>
        )}
      </QueryView>
      {pager}
    </div>
  );
}

/* ------------------------------------------------------------------ connections */

interface Connection {
  id: string;
  since: string;
  chat_available: boolean;
  conversation_id: string;
  profile: MemberCard;
}

export function ConnectionsPage() {
  const { t, locale } = useI18n();
  const { query, pager } = usePaged<Connection>("/api/backend/candidate/connections");
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">{t("me.nav.connections")}</h1>
      <Alert tone="info">{t("me.connections.explain")}</Alert>
      <QueryView query={query} empty={(d) => d.length === 0} emptyMedia={<EmptyPhoto name="chapel" />}>
        {(rows) => (
          <div className="grid gap-4 lg:grid-cols-2">
            {rows.map((c) => (
              <MemberCardView
                key={c.id}
                card={c.profile}
                actions={
                  <>
                    <span className="mr-auto self-center text-sm text-muted">{t("me.connections.since", { date: fmtDate(c.since, locale) })}</span>
                    <Link className="inline-flex min-h-touch items-center rounded-md px-3 text-link" href={localePath(locale, `/candidate/profiles/${c.profile.id}`)}>
                      {t("me.discover.view")}
                    </Link>
                    {c.chat_available && (
                      <Link className="inline-flex min-h-touch items-center rounded-md bg-primary px-4 font-semibold text-primary-fg" href={localePath(locale, `/candidate/messages/${c.conversation_id}`)}>
                        {t("chat.open")}
                      </Link>
                    )}
                    <ReportButton profileId={c.profile.id} name={c.profile.display_name} />
                  </>
                }
                footer={!c.chat_available ? <p className="mt-2 text-sm text-muted">{t("me.connections.noChat")}</p> : undefined}
              />
            ))}
          </div>
        )}
      </QueryView>
      {pager}
    </div>
  );
}
