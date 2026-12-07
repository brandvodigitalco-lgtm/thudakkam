"use client";

/* The candidate's own self-service pages (Phase 2): profile editor, photos, partner
 * preferences, privacy, discovery, member profiles, shortlist and connections.
 *
 * Every rule is enforced by the backend (ownership, approval, mutual eligibility, privacy
 * levels, duplicate interests). These pages only show what the API returned and never hold
 * contact details: there is no contact or chat before — or, until D-11/D-12 are decided,
 * after — mutual acceptance. */

import { Alert, Badge, Button, Card, FormField, Modal, Select, upload, useApiQuery, useErrorMessage, useI18n, useToast } from "@thudakkam/shared/components";
import {
  BackLink,
  EMPTY_SEARCH,
  type MemberCard,
  MemberCardView,
  type Photo,
  PhotoCardGrid,
  PhotoThumb,
  ProfilePhotoCard,
  type Preferences,
  PreferencesForm,
  ProfileRejectionAppeal,
  ProfileVisibilityCard,
  type ProfileData,
  ProfileSections,
  QueryView,
  ReportButton,
  SearchFilters,
  type SearchForm,
  SectionForm,
  type ShortlistEntry,
  StatusBadge,
  fmtDate,
  searchFromParams,
  searchQuery,
  useMutation,
  usePaged,
} from "@thudakkam/shared/profile";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, type KeyboardEvent, useEffect, useRef, useState } from "react";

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
              <Alert tone={STATUS_TONE[status] ?? "info"} title={t(`caseStatus.${status}`)}>
                {t(`safety.profile.explain.${status}`)}
                {p.status_reason_text && status !== "approved" && (
                  <span className="mt-2 block">
                    <strong>{t("safety.profile.reason")}:</strong> {p.status_reason_text}
                  </span>
                )}
              </Alert>
              {canSubmit && (
                <Card title={t("onboarding.cardTitle")}>
                  <p>{t("onboarding.cardBody")}</p>
                  <Link href={`/${locale}/candidate/onboarding`} className="mt-4 inline-flex min-h-touch items-center rounded-md bg-primary px-5 font-semibold text-primary-fg no-underline hover:bg-primary-hover hover:no-underline">
                    {t("onboarding.cardCta")}
                  </Link>
                </Card>
              )}
              {status === "rejected" && <ProfileRejectionAppeal />}
              <ProfileVisibilityCard profile={p} onChange={query.setData} />
              {!p.looking_for_set && (
                <Alert tone="warning" title={t("me.profile.lookingForTitle")}>
                  {t("me.profile.lookingForBody")}{" "}
                  <Link className="text-link" href={`/${locale}/candidate/preferences`}>
                    {t("me.nav.preferences")}
                  </Link>
                </Alert>
              )}
              <Card title={t("safety.profile.summary")}>
                <p>{t("safety.profile.completeness", { pct: p.completeness_pct })}</p>
                <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-line" role="progressbar" aria-valuenow={p.completeness_pct} aria-valuemin={0} aria-valuemax={100} aria-label={t("safety.profile.completeness", { pct: p.completeness_pct })}>
                  <div className="h-full bg-gold-500" style={{ width: `${p.completeness_pct}%` }} />
                </div>
                <p className="mt-3 text-sm text-muted">{t("me.profile.optionalNote")}</p>
                {canSubmit && missing.length > 0 && (
                  <p className="mt-3 text-sm">
                    <strong>{t("me.profile.missing")}:</strong> {missing.map((f) => t(`profile.field.${f}`)).join(", ")}
                  </p>
                )}
                <div className="mt-4 flex flex-wrap items-center gap-3">
                  {canSubmit && (
                    <Button
                      disabled={missing.length > 0}
                      loading={busy === "submit"}
                      onClick={async () => {
                        const r = await run("submit", "/api/backend/candidate/profile/submit", "POST", {}, t("safety.profile.submitted"));
                        if (r) query.setData(r.data as ProfileData);
                      }}
                    >
                      {t("safety.profile.submit")}
                    </Button>
                  )}
                  <Link className="inline-flex min-h-touch items-center text-link" href={`/${locale}/candidate/photos`}>
                    {t("me.nav.photos")}
                  </Link>
                  <Link className="inline-flex min-h-touch items-center text-link" href={`/${locale}/candidate/privacy`}>
                    {t("me.nav.privacy")}
                  </Link>
                  <Link className="inline-flex min-h-touch items-center text-link" href={`/${locale}/candidate/verification`}>
                    {t("safety.verification.title")}
                  </Link>
                </div>
              </Card>
              <p className="text-sm text-muted">{t("me.profile.saveExplain")}</p>
              <ProfileSections
                profile={p}
                sections={SECTIONS}
                editing={editing}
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
            </>
          );
        }}
      </QueryView>
    </div>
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
      <Card title={t("me.nav.preferences")}>
        <QueryView query={query}>
          {(prefs) => (
            <>
              {prefs.seeking_genders.length === 0 && (
                <Alert tone="warning" title={t("me.profile.lookingForTitle")}>
                  {t("me.preferences.lookingForRequired")}
                </Alert>
              )}
              <div className="mt-4">
                <PreferencesForm
                  key={prefs.version}
                  prefs={prefs}
                  busy={busy === "prefs"}
                  onSubmit={async (changes) => {
                    const r = await run("prefs", "/api/backend/candidate/preferences", "PATCH", { ...changes, version: prefs.version }, t("me.preferences.saved"));
                    if (r) query.setData(r.data as Preferences);
                    else query.reload();
                  }}
                />
              </div>
            </>
          )}
        </QueryView>
      </Card>
    </div>
  );
}

/* ------------------------------------------------------------------ privacy */

interface Privacy {
  profile_visibility: string;
  photo_visibility: string;
  cultural_visibility: string;
  family_visibility: string;
  contact_visibility: string;
  interest_permission: string;
}

const PRIVACY_OPTIONS: Record<keyof Privacy, string[]> = {
  profile_visibility: ["members", "hidden"],
  photo_visibility: ["members", "after_interest", "after_mutual"],
  cultural_visibility: ["members", "after_interest", "after_mutual", "only_me"],
  family_visibility: ["members", "after_interest", "after_mutual", "only_me"],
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
                {(Object.keys(PRIVACY_OPTIONS) as (keyof Privacy)[]).map((key) => (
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
    </div>
  );
}

/* ------------------------------------------------------------------ discovery */

function MemberActions({ card, onDone, showView = true }: { card: MemberCard; onDone: () => void; showView?: boolean }) {
  const { t, locale } = useI18n();
  const { run, busy } = useMutation();
  return (
    <>
      {showView && (
        <Link className="inline-flex min-h-touch items-center rounded-md px-3 text-link" href={`/${locale}/candidate/profiles/${card.id}`}>
          {t("me.discover.view")}
        </Link>
      )}
      {!card.shortlisted && (
        <Button variant="secondary" loading={busy === "sl"} onClick={async () => (await run("sl", "/api/backend/candidate/shortlist", "POST", { profile_id: card.id }, t("me.shortlist.added"))) && onDone()}>
          {t("guardian.shortlist.add")}
        </Button>
      )}
      {!card.latest_interest_status && (
        <Button loading={busy === "int"} onClick={async () => (await run("int", "/api/backend/candidate/interests", "POST", { profile_id: card.id }, t("me.discover.interestSent"))) && onDone()}>
          {t("me.discover.sendInterest")}
        </Button>
      )}
    </>
  );
}

type DiscoverTab = "recommended" | "search" | "recent";
const DISCOVER_TABS: DiscoverTab[] = ["recommended", "search", "recent"];

function DiscoverTabs({ tab, onChange }: { tab: DiscoverTab; onChange: (tab: DiscoverTab) => void }) {
  const { t } = useI18n();
  function onKey(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    const i = DISCOVER_TABS.indexOf(tab);
    const next = DISCOVER_TABS[(i + (e.key === "ArrowRight" ? 1 : DISCOVER_TABS.length - 1)) % DISCOVER_TABS.length]!;
    onChange(next);
    document.getElementById(`th-tab-${next}`)?.focus();
  }
  return (
    <div role="tablist" aria-label={t("me.nav.discover")} className="grid grid-cols-3 border-b border-line sm:flex sm:gap-1" onKeyDown={onKey}>
      {DISCOVER_TABS.map((key) => (
        <button
          key={key}
          id={`th-tab-${key}`}
          type="button"
          role="tab"
          aria-selected={tab === key}
          aria-controls={`th-discover-${key}`}
          tabIndex={tab === key ? 0 : -1}
          onClick={() => onChange(key)}
          className={`-mb-px min-h-touch border-b-2 px-2 py-2 text-sm font-medium sm:px-4 sm:text-base ${tab === key ? "border-gold-400 text-navy-900 dark:text-gold-200" : "border-transparent text-muted hover:text-fg"}`}
        >
          {t(`me.discover.tab.${key}`)}
        </button>
      ))}
    </div>
  );
}

/** Ranked suggestions with the backend's reasons; no score is returned or shown (D-10). */
function RecommendedPanel({ onSearch }: { onSearch: () => void }) {
  const { t, locale } = useI18n();
  const query = useApiQuery<MemberCard[]>("/api/backend/candidate/recommendations");
  return (
    <>
      <p className="text-muted">{t("me.discover.recommendedIntro")}</p>
      <QueryView query={query}>
        {(cards) =>
          cards.length === 0 ? (
            <Card>
              <p className="font-medium">{t("me.discover.noRecommendations")}</p>
              <Button className="mt-3" variant="secondary" onClick={onSearch}>
                {t("me.discover.tab.search")}
              </Button>
            </Card>
          ) : (
            <PhotoCardGrid>
              {cards.map((card) => (
                <ProfilePhotoCard key={card.id} card={card} href={`/${locale}/candidate/profiles/${card.id}`} actions={<MemberActions card={card} onDone={query.reload} showView={false} />} />
              ))}
            </PhotoCardGrid>
          )
        }
      </QueryView>
    </>
  );
}

/** The viewer's own recently viewed profiles; ones no longer visible drop out on the backend. */
function RecentPanel() {
  const { t, locale } = useI18n();
  const { query, pager } = usePaged<MemberCard>("/api/backend/candidate/recently-viewed");
  return (
    <>
      <p className="text-muted">{t("me.discover.recentIntro")}</p>
      <QueryView query={query}>
        {(cards) =>
          cards.length === 0 ? (
            <p className="text-muted">{t("me.discover.noRecent")}</p>
          ) : (
            <PhotoCardGrid>
              {cards.map((card) => (
                <ProfilePhotoCard key={card.id} card={card} href={`/${locale}/candidate/profiles/${card.id}`} actions={<MemberActions card={card} onDone={query.reload} showView={false} />} />
              ))}
            </PhotoCardGrid>
          )
        }
      </QueryView>
      {pager}
    </>
  );
}

export function DiscoverPage() {
  const { t, locale } = useI18n();
  const me = useApiQuery<ProfileData>("/api/backend/candidate/profile");
  const [applied, setApplied] = useState<SearchForm>(EMPTY_SEARCH);
  const [linked, setLinked] = useState<SearchForm | null>(null);
  // Filters from a link (the homepage quick search) are applied once, then removed from the
  // address bar so they are not kept in history or shared by accident.
  useEffect(() => {
    const fromLink = searchFromParams(new URLSearchParams(window.location.search));
    if (fromLink) {
      setLinked(fromLink);
      setApplied(fromLink);
      window.history.replaceState(null, "", window.location.pathname);
    }
  }, []);
  const [tab, setTab] = useState<DiscoverTab>("recommended");
  useEffect(() => {
    if (linked) setTab("search");
  }, [linked]);
  const qs = searchQuery(applied);
  const ready = me.data?.status === "approved" && me.data?.looking_for_set;
  const { query, pager } = usePaged<MemberCard>(ready && tab === "search" ? `/api/backend/candidate/search${qs ? `?${qs}` : ""}` : null);

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">{t("me.nav.discover")}</h1>
      <QueryView query={me}>
        {(p) =>
          p.status === "paused" ? (
            <Alert tone="info" title={t("me.discover.pausedTitle")}>
              {t("me.discover.pausedBody")}{" "}
              <Link className="text-link" href={`/${locale}/candidate/profile`}>
                {t("me.nav.profile")}
              </Link>
            </Alert>
          ) : p.status !== "approved" ? (
            <Alert tone="info" title={t("me.discover.notApprovedTitle")}>
              {t("me.discover.notApprovedBody")}{" "}
              <Link className="text-link" href={`/${locale}/candidate/profile`}>
                {t("me.nav.profile")}
              </Link>
            </Alert>
          ) : !p.looking_for_set ? (
            <Alert tone="warning" title={t("me.profile.lookingForTitle")}>
              {t("me.profile.lookingForBody")}{" "}
              <Link className="text-link" href={`/${locale}/candidate/preferences`}>
                {t("me.nav.preferences")}
              </Link>
            </Alert>
          ) : (
            <>
              <Alert tone="info">{t("me.discover.explain")}</Alert>
              <DiscoverTabs tab={tab} onChange={setTab} />
              <div id={`th-discover-${tab}`} role="tabpanel" aria-labelledby={`th-tab-${tab}`} className="space-y-6">
                {tab === "recommended" ? (
                  <RecommendedPanel onSearch={() => setTab("search")} />
                ) : tab === "recent" ? (
                  <RecentPanel />
                ) : (
                  <>
                    <SearchFilters key={linked ? "linked" : "blank"} initial={linked ?? EMPTY_SEARCH} onApply={setApplied} />
                    <QueryView query={query} empty={(d) => d.length === 0}>
                      {(cards) => (
                        <PhotoCardGrid>
                          {cards.map((card) => (
                            <ProfilePhotoCard key={card.id} card={card} href={`/${locale}/candidate/profiles/${card.id}`} actions={<MemberActions card={card} onDone={query.reload} showView={false} />} />
                          ))}
                        </PhotoCardGrid>
                      )}
                    </QueryView>
                    {pager}
                  </>
                )}
              </div>
            </>
          )
        }
      </QueryView>
    </div>
  );
}

/* ------------------------------------------------------------------ member profile */

export function MemberProfilePage({ profileId }: { profileId: string }) {
  const { t, locale } = useI18n();
  const router = useRouter();
  const query = useApiQuery<MemberCard & Record<string, unknown>>(`/api/backend/candidate/profiles/${profileId}`);
  const { run, busy } = useMutation();
  const [blocking, setBlocking] = useState(false);
  const FAMILY = ["family_type", "father_occupation", "mother_occupation", "siblings", "about_family"];

  return (
    <div className="space-y-6">
      <BackLink href={`/${locale}/candidate/discover`}>{t("me.nav.discover")}</BackLink>
      <QueryView query={query}>
        {(card) => {
          const family = FAMILY.filter((f) => card[f]);
          return (
            <>
              <MemberCardView
                card={card}
                actions={
                  <>
                    <MemberActions card={card} onDone={query.reload} showView={false} />
                    {card.latest_interest_status && (
                      <Link className="inline-flex min-h-touch items-center rounded-md px-3 text-link" href={`/${locale}/candidate/interests`}>
                        {t("candidate.nav.interests")}
                      </Link>
                    )}
                    <ReportButton profileId={card.id} name={card.display_name} />
                    <Button variant="ghost" onClick={() => setBlocking(true)}>
                      {t("me.block.button")}
                    </Button>
                  </>
                }
              />
              {family.length > 0 && (
                <Card title={t("profile.section.family")}>
                  <dl className="grid gap-3 sm:grid-cols-2">
                    {family.map((f) => (
                      <div key={f}>
                        <dt className="text-sm text-muted">{t(`profile.field.${f}`)}</dt>
                        <dd className="whitespace-pre-line">{f === "family_type" ? t(`profile.opt.${String(card[f])}`) : String(card[f])}</dd>
                      </div>
                    ))}
                  </dl>
                </Card>
              )}
              <p className="text-sm text-muted">{t("me.member.privacyNote")}</p>
              <Modal
                open={blocking}
                title={t("me.block.title")}
                onClose={() => setBlocking(false)}
                footer={
                  <Button
                    loading={busy === "block"}
                    onClick={async () => {
                      if (await run("block", "/api/backend/candidate/blocks", "POST", { profile_id: card.id }, t("me.block.done"))) router.push(`/${locale}/candidate/discover`);
                    }}
                  >
                    {t("me.block.confirm")}
                  </Button>
                }
              >
                <p>{t("me.block.body", { name: card.display_name })}</p>
              </Modal>
            </>
          );
        }}
      </QueryView>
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
      <QueryView query={query} empty={(d) => d.length === 0}>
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
      <QueryView query={query} empty={(d) => d.length === 0}>
        {(rows) => (
          <div className="grid gap-4 lg:grid-cols-2">
            {rows.map((c) => (
              <MemberCardView
                key={c.id}
                card={c.profile}
                actions={
                  <>
                    <span className="mr-auto self-center text-sm text-muted">{t("me.connections.since", { date: fmtDate(c.since, locale) })}</span>
                    <Link className="inline-flex min-h-touch items-center rounded-md px-3 text-link" href={`/${locale}/candidate/profiles/${c.profile.id}`}>
                      {t("me.discover.view")}
                    </Link>
                    {c.chat_available && (
                      <Link className="inline-flex min-h-touch items-center rounded-md bg-primary px-4 font-semibold text-primary-fg" href={`/${locale}/candidate/messages/${c.conversation_id}`}>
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
