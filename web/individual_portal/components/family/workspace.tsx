"use client";

import {
  Alert,
  Badge,
  Button,
  Card,
  FormField,
  Input,
  Modal,
  Select,
  StatCard,
  Textarea,
  upload,
  useApiQuery,
  useErrorMessage,
  useI18n,
  useToast,
} from "@thudakkam/shared/components";
import type { Query } from "@thudakkam/shared/components";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, useRef, useState } from "react";

import { BackLink, MemberCardView, PhotoThumb, QueryView, StatusBadge, fmtDate, useMutation, usePaged, useRefList } from "./common";
import { PreferencesForm, ProfileSections, SectionForm } from "./profile-forms";
import type { ChangeSuggestion, FamilyNote, GuardianLink, Interest, MatchSuggestion, MemberCard, Photo, Preferences, ProfileData, Scope, ShortlistEntry } from "./types";
import { SCOPES } from "./types";

const TABS: { key: string; scope?: Scope }[] = [
  { key: "overview" },
  { key: "profile", scope: "view_profile" },
  { key: "photos", scope: "manage_photos" },
  { key: "preferences", scope: "manage_preferences" },
  { key: "discovery", scope: "search_matches" },
  { key: "suggestions", scope: "suggest_matches" },
  { key: "shortlist", scope: "manage_shortlist" },
  { key: "interests", scope: "view_interest_status" },
  { key: "family", scope: "coordinate_family" },
  { key: "permissions" },
];

export function CandidateWorkspace({ relId, initialTab }: { relId: string; initialTab: string }) {
  const { t, locale } = useI18n();
  const query = useApiQuery<GuardianLink>(`/api/backend/guardians/candidates/${relId}`);
  const [tab, setTab] = useState(TABS.some((x) => x.key === initialTab) ? initialTab : "overview");
  const base = `/api/backend/guardians/candidates/${relId}`;

  function select(key: string) {
    setTab(key);
    window.history.replaceState(null, "", `?tab=${key}`);
  }

  return (
    <div className="space-y-6">
      <BackLink href={`/${locale}/guardian/candidates`}>{t("guardian.nav.candidates")}</BackLink>
      <QueryView query={query}>
        {(link) => {
          const granted = new Set(link.scopes.map((s) => s.scope));
          const current = TABS.find((x) => x.key === tab)!;
          const allowed = !current.scope || granted.has(current.scope);
          return (
            <>
              <header className="space-y-1">
                <h1 className="text-2xl font-semibold">{link.candidate.display_name || link.candidate.profile_code}</h1>
                <p className="text-muted">
                  {link.candidate.profile_code} · {t(`family.relationship.${link.relationship_type}`)}
                </p>
              </header>
              <div role="tablist" aria-label={t("guardian.workspace")} className="-mx-1 flex gap-1 overflow-x-auto border-b border-line pb-px">
                {TABS.map((x) => {
                  const locked = x.scope && !granted.has(x.scope);
                  return (
                    <button
                      key={x.key}
                      role="tab"
                      type="button"
                      aria-selected={tab === x.key}
                      onClick={() => select(x.key)}
                      className={`min-h-touch shrink-0 rounded-t-md px-3 text-sm font-medium ${
                        tab === x.key ? "border-b-2 border-primary text-primary" : "text-muted hover:text-fg"
                      }`}
                    >
                      {t(`guardian.tab.${x.key}`)}
                      {locked && <span className="sr-only"> ({t("guardian.locked")})</span>}
                      {locked && <span aria-hidden> 🔒</span>}
                    </button>
                  );
                })}
              </div>
              <div role="tabpanel">
                {!allowed ? (
                  <Alert tone="warning" title={t("guardian.lockedTitle")}>
                    {t("guardian.lockedBody", { scope: t(`scopes.${current.scope}.title`) })}
                  </Alert>
                ) : tab === "overview" ? (
                  <OverviewTab link={link} onOpen={select} />
                ) : tab === "profile" ? (
                  <ProfileTab base={base} canEdit={granted.has("edit_profile")} />
                ) : tab === "photos" ? (
                  <PhotosTab base={base} />
                ) : tab === "preferences" ? (
                  <PreferencesTab base={base} />
                ) : tab === "discovery" ? (
                  <DiscoveryTab base={base} granted={granted} />
                ) : tab === "suggestions" ? (
                  <MatchSuggestionsTab base={base} />
                ) : tab === "shortlist" ? (
                  <ShortlistTab base={base} granted={granted} />
                ) : tab === "interests" ? (
                  <InterestsTab base={base} />
                ) : tab === "family" ? (
                  <FamilyNotesTab base={base} />
                ) : (
                  <PermissionsTab link={link} />
                )}
              </div>
            </>
          );
        }}
      </QueryView>
    </div>
  );
}

function OverviewTab({ link, onOpen }: { link: GuardianLink; onOpen: (tab: string) => void }) {
  const { t } = useI18n();
  return (
    <div className="space-y-4">
      <Alert tone="info">{t("guardian.overview.ownership")}</Alert>
      {link.profile_summary && (
        <Card title={t("guardian.workspaceOverview.profile")} actions={<Button variant="secondary" onClick={() => onOpen("profile")}>{t("guardian.tab.profile")}</Button>}>
          <div className="flex flex-wrap items-center gap-3">
            <StatusBadge status={link.profile_summary.status} />
            <span>{t("guardian.workspaceOverview.completeness", { pct: link.profile_summary.completeness_pct })}</span>
          </div>
          <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-line" aria-hidden>
            <div className="h-full bg-gold-500" style={{ width: `${link.profile_summary.completeness_pct}%` }} />
          </div>
          {link.profile_summary.missing_for_submission.length > 0 && (
            <p className="mt-3 text-sm text-muted">
              {t("guardian.workspaceOverview.missing")}: {link.profile_summary.missing_for_submission.map((f) => t(`profile.field.${f}`)).join(", ")}
            </p>
          )}
        </Card>
      )}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {link.interest_summary && (
          <>
            <StatCard label={t("guardian.workspaceOverview.awaiting")} value={link.interest_summary.awaiting_candidate ?? 0} />
            <StatCard label={t("guardian.workspaceOverview.sent")} value={link.interest_summary.sent ?? 0} />
            <StatCard label={t("guardian.workspaceOverview.received")} value={link.interest_summary.received_open ?? 0} />
            <StatCard label={t("guardian.workspaceOverview.connections")} value={link.interest_summary.connections ?? 0} />
          </>
        )}
        {link.suggestion_summary && <StatCard label={t("guardian.workspaceOverview.pendingSuggestions")} value={link.suggestion_summary.pending ?? 0} />}
        {link.shortlist_count !== undefined && <StatCard label={t("guardian.tab.shortlist")} value={link.shortlist_count} />}
      </div>
      {link.scopes.length === 0 && <Alert tone="warning">{t("guardian.candidates.noScopesLong")}</Alert>}
    </div>
  );
}

function ProfileTab({ base, canEdit }: { base: string; canEdit: boolean }) {
  const { t, locale } = useI18n();
  const query = useApiQuery<ProfileData>(`${base}/profile`);
  const suggestions = usePaged<ChangeSuggestion>(`${base}/suggestions`);
  const { run, busy } = useMutation();
  const [editing, setEditing] = useState<{ section: string; mode: "edit" | "suggest" } | null>(null);

  return (
    <div className="space-y-6">
      <QueryView query={query}>
        {(profile) => {
          const editable = new Set(profile.editable_sections ?? []);
          return (
            <>
              <Alert tone="info">{canEdit ? t("guardian.profile.editExplain") : t("guardian.profile.viewOnlyExplain")}</Alert>
              <ProfileSections
                profile={profile}
                sections={["identity", "personal", "religion", "location", "education_career", "about", "family", "horoscope"]}
                editing={editing?.section ?? null}
                actions={(section) => (
                  <div className="flex flex-wrap gap-2">
                    {editable.has(section) && (
                      <Button variant="secondary" onClick={() => setEditing({ section, mode: "edit" })}>
                        {t("common.edit")}
                      </Button>
                    )}
                    <Button variant="ghost" onClick={() => setEditing({ section, mode: "suggest" })}>
                      {t("guardian.profile.suggest")}
                    </Button>
                  </div>
                )}
                renderForm={(section) => (
                  <SectionForm
                    key={`${section}-${profile.version}`}
                    section={section}
                    profile={profile}
                    mode={editing?.mode ?? "suggest"}
                    busy={busy === "save"}
                    onCancel={() => setEditing(null)}
                    onSubmit={async (changes, note) => {
                      const ok =
                        editing?.mode === "edit"
                          ? await run("save", `${base}/profile`, "PATCH", { ...changes, version: profile.version }, t("guardian.profile.saved"))
                          : await run("save", `${base}/suggestions`, "POST", { area: "profile", changes, note }, t("guardian.profile.suggestionSent"));
                      if (ok) {
                        setEditing(null);
                        query.reload();
                        suggestions.query.reload();
                      } else query.reload();
                    }}
                  />
                )}
              />
            </>
          );
        }}
      </QueryView>
      <Card title={t("guardian.profile.mySuggestions")}>
        <QueryView query={suggestions.query} empty={(d) => d.length === 0}>
          {(rows) => (
            <ul className="divide-y divide-line">
              {rows.map((s) => (
                <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div>
                    <p className="font-medium">{Object.keys(s.changes).map((f) => t(`profile.field.${f}`)).join(", ")}</p>
                    <p className="text-sm text-muted">
                      {s.suggested_by} · {fmtDate(s.created_at, locale)}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <StatusBadge status={s.status} />
                    {s.status === "pending" && (
                      <Button variant="ghost" loading={busy === s.id} onClick={async () => (await run(s.id, `${base}/suggestions/${s.id}/withdraw`, "POST", {})) && suggestions.query.reload()}>
                        {t("guardian.withdraw")}
                      </Button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </QueryView>
        <div className="mt-3">{suggestions.pager}</div>
      </Card>
    </div>
  );
}

function PhotosTab({ base }: { base: string }) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const errorMessage = useErrorMessage();
  const query = useApiQuery<Photo[]>(`${base}/photos`);
  const { run, busy } = useMutation();
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);

  async function onFile(file: File | undefined) {
    if (!file) return;
    setUploading(true);
    try {
      await upload(`${base}/photos`, "image", file, locale);
      toast(t("guardian.photos.uploaded"));
      query.reload();
    } catch (error) {
      toast(errorMessage(error), "danger");
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  return (
    <div className="space-y-4">
      <Alert tone="info">{t("guardian.photos.explain")}</Alert>
      <Card
        title={t("guardian.tab.photos")}
        actions={
          <>
            <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" id="th-photo-upload" onChange={(e) => onFile(e.target.files?.[0])} />
            <Button loading={uploading} onClick={() => fileRef.current?.click()}>
              {t("guardian.photos.upload")}
            </Button>
          </>
        }
      >
        <QueryView query={query} empty={(d) => d.length === 0}>
          {(photos) => (
            <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3">
              {photos.map((p) => (
                <li key={p.id} className="space-y-2">
                  <PhotoThumb photoId={p.id} name="" size="lg" />
                  <div className="flex flex-wrap gap-1">
                    <StatusBadge status={p.moderation_status} />
                    {p.is_primary && <Badge tone="gold">{t("guardian.photos.primary")}</Badge>}
                  </div>
                  <p className="text-xs text-muted">{p.uploaded_by_self ? t("guardian.photos.byCandidate") : p.uploaded_by_me ? t("guardian.photos.byYou") : t("guardian.photos.byFamily")}</p>
                  {p.uploaded_by_me && (
                    <Button variant="ghost" loading={busy === p.id} onClick={async () => (await run(p.id, `${base}/photos/${p.id}`, "DELETE")) && query.reload()}>
                      {t("common.delete")}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </QueryView>
      </Card>
    </div>
  );
}

function PreferencesTab({ base }: { base: string }) {
  const { t } = useI18n();
  const query = useApiQuery<Preferences>(`${base}/preferences`);
  const { run, busy } = useMutation();
  return (
    <Card title={t("guardian.tab.preferences")}>
      <QueryView query={query}>
        {(prefs) => (
          <>
            <p className="mb-4 text-sm text-muted">{t("guardian.preferences.explain")}</p>
            <PreferencesForm
              key={prefs.version}
              prefs={prefs}
              busy={busy === "prefs"}
              onSubmit={async (changes) => {
                const ok = await run("prefs", `${base}/preferences`, "PATCH", { ...changes, version: prefs.version }, t("guardian.preferences.saved"));
                if (ok) query.setData(ok.data as Preferences);
                else query.reload();
              }}
            />
          </>
        )}
      </QueryView>
    </Card>
  );
}

interface SearchForm {
  age_min: string;
  age_max: string;
  religion: string;
  mother_tongue: string;
  country: string;
  marital_status: string;
  education_level: string;
  city: string;
}
const EMPTY_SEARCH: SearchForm = { age_min: "", age_max: "", religion: "", mother_tongue: "", country: "", marital_status: "", education_level: "", city: "" };

function CardActions({ base, card, granted, onDone }: { base: string; card: MemberCard; granted: Set<Scope>; onDone: () => void }) {
  const { t } = useI18n();
  const { run, busy } = useMutation();
  const [suggesting, setSuggesting] = useState(false);
  const [note, setNote] = useState("");
  return (
    <>
      {granted.has("manage_shortlist") && !card.shortlisted && (
        <Button variant="secondary" loading={busy === "sl"} onClick={async () => (await run("sl", `${base}/shortlist`, "POST", { profile_id: card.id }, t("guardian.shortlist.added"))) && onDone()}>
          {t("guardian.shortlist.add")}
        </Button>
      )}
      {granted.has("suggest_matches") && (
        <Button variant="secondary" onClick={() => setSuggesting(true)}>
          {t("guardian.suggestions.suggest")}
        </Button>
      )}
      {granted.has("send_interest") && !card.latest_interest_status && (
        <Button loading={busy === "int"} onClick={async () => (await run("int", `${base}/interests`, "POST", { profile_id: card.id })) && onDone()}>
          {t("guardian.interests.prepare")}
        </Button>
      )}
      <Modal
        open={suggesting}
        title={t("guardian.suggestions.suggest")}
        onClose={() => setSuggesting(false)}
        footer={
          <Button
            loading={busy === "sg"}
            onClick={async () => {
              if (await run("sg", `${base}/match-suggestions`, "POST", { profile_id: card.id, note }, t("guardian.suggestions.sent"))) {
                setSuggesting(false);
                setNote("");
                onDone();
              }
            }}
          >
            {t("guardian.suggestions.send")}
          </Button>
        }
      >
        <p className="text-muted">{t("guardian.suggestions.explain", { name: card.display_name })}</p>
        <FormField label={t("guardian.profile.noteForCandidate")} optionalLabel={t("common.optional")}>
          <Textarea value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} className="min-h-20" />
        </FormField>
      </Modal>
    </>
  );
}

function DiscoveryTab({ base, granted }: { base: string; granted: Set<Scope> }) {
  const { t } = useI18n();
  const [form, setForm] = useState<SearchForm>(EMPTY_SEARCH);
  const [applied, setApplied] = useState<SearchForm>(EMPTY_SEARCH);
  const religions = useRefList("religions");
  const languages = useRefList("languages");
  const countries = useRefList("countries");
  const qs = new URLSearchParams(Object.entries(applied).filter(([, v]) => v !== "")).toString();
  const { query, pager } = usePaged<MemberCard>(`${base}/search${qs ? `?${qs}` : ""}`);

  function submit(e: FormEvent) {
    e.preventDefault();
    setApplied(form);
  }
  const set = (k: keyof SearchForm) => (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value });

  return (
    <div className="space-y-4">
      <Alert tone="info">{t("guardian.discovery.explain")}</Alert>
      <Card title={t("guardian.discovery.filters")}>
        <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <FormField label={t("prefs.ageMin")}>
            <Input type="number" min={18} max={99} value={form.age_min} onChange={set("age_min")} />
          </FormField>
          <FormField label={t("prefs.ageMax")}>
            <Input type="number" min={18} max={99} value={form.age_max} onChange={set("age_max")} />
          </FormField>
          <FormField label={t("profile.field.religion")}>
            <Select value={form.religion} onChange={set("religion")}>
              <option value="">{t("guardian.discovery.any")}</option>
              {religions.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </Select>
          </FormField>
          <FormField label={t("profile.field.mother_tongue")}>
            <Select value={form.mother_tongue} onChange={set("mother_tongue")}>
              <option value="">{t("guardian.discovery.any")}</option>
              {languages.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </Select>
          </FormField>
          <FormField label={t("profile.field.current_country")}>
            <Select value={form.country} onChange={set("country")}>
              <option value="">{t("guardian.discovery.any")}</option>
              {countries.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </Select>
          </FormField>
          <FormField label={t("profile.field.marital_status")}>
            <Select value={form.marital_status} onChange={set("marital_status")}>
              <option value="">{t("guardian.discovery.any")}</option>
              {["never_married", "divorced", "widowed", "awaiting_divorce", "annulled"].map((m) => (
                <option key={m} value={m}>
                  {t(`profile.opt.${m}`)}
                </option>
              ))}
            </Select>
          </FormField>
          <FormField label={t("profile.field.education_level")}>
            <Select value={form.education_level} onChange={set("education_level")}>
              <option value="">{t("guardian.discovery.any")}</option>
              {["high_school", "diploma", "bachelors", "masters", "doctorate", "other"].map((m) => (
                <option key={m} value={m}>
                  {t(`profile.opt.${m}`)}
                </option>
              ))}
            </Select>
          </FormField>
          <FormField label={t("profile.field.city")}>
            <Input value={form.city} maxLength={100} onChange={set("city")} />
          </FormField>
          <div className="flex flex-wrap gap-2 sm:col-span-2 lg:col-span-4">
            <Button type="submit">{t("guardian.discovery.search")}</Button>
            <Button type="button" variant="ghost" onClick={() => { setForm(EMPTY_SEARCH); setApplied(EMPTY_SEARCH); }}>
              {t("guardian.discovery.clear")}
            </Button>
          </div>
        </form>
      </Card>
      <QueryView query={query} empty={(d) => d.length === 0}>
        {(cards) => (
          <div className="grid gap-4 lg:grid-cols-2">
            {cards.map((card) => (
              <MemberCardView key={card.id} card={card} actions={<CardActions base={base} card={card} granted={granted} onDone={query.reload} />} />
            ))}
          </div>
        )}
      </QueryView>
      {pager}
    </div>
  );
}

function MatchSuggestionsTab({ base }: { base: string }) {
  const { t, locale } = useI18n();
  const { query, pager } = usePaged<MatchSuggestion>(`${base}/match-suggestions`);
  const { run, busy } = useMutation();
  return (
    <div className="space-y-4">
      <Alert tone="info">{t("guardian.suggestions.listExplain")}</Alert>
      <QueryView query={query} empty={(d) => d.length === 0}>
        {(rows) => (
          <div className="grid gap-4 lg:grid-cols-2">
            {rows.map((s) => (
              <MemberCardView
                key={s.id}
                card={s.profile}
                actions={
                  <div className="flex w-full flex-wrap items-center justify-between gap-2">
                    <span className="flex flex-wrap items-center gap-2 text-sm text-muted">
                      <StatusBadge status={s.status} /> {s.suggested_by} · {fmtDate(s.created_at, locale)}
                      {s.interest_status && <StatusBadge status={s.interest_status} />}
                    </span>
                    {s.status === "pending" && (
                      <Button variant="ghost" loading={busy === s.id} onClick={async () => (await run(s.id, `${base}/match-suggestions/${s.id}/withdraw`, "POST", {})) && query.reload()}>
                        {t("guardian.withdraw")}
                      </Button>
                    )}
                  </div>
                }
                footer={s.note ? <p className="mt-2 text-sm italic text-muted">“{s.note}”</p> : undefined}
              />
            ))}
          </div>
        )}
      </QueryView>
      {pager}
    </div>
  );
}

function ShortlistTab({ base, granted }: { base: string; granted: Set<Scope> }) {
  const { t, locale } = useI18n();
  const { query, pager } = usePaged<ShortlistEntry>(`${base}/shortlist`);
  const { run, busy } = useMutation();
  return (
    <div className="space-y-4">
      <QueryView query={query} empty={(d) => d.length === 0}>
        {(rows) => (
          <div className="grid gap-4 lg:grid-cols-2">
            {rows.map((e) => (
              <MemberCardView
                key={e.id}
                card={{ ...e.profile, shortlisted: false }}
                actions={
                  <>
                    <span className="mr-auto self-center text-sm text-muted">
                      {t("guardian.shortlist.addedBy", { name: e.added_by === "candidate" ? t("roles.candidate") : e.added_by })} · {fmtDate(e.created_at, locale)}
                    </span>
                    <CardActions base={base} card={{ ...e.profile, shortlisted: true }} granted={granted} onDone={query.reload} />
                    <Button variant="ghost" loading={busy === e.id} onClick={async () => (await run(e.id, `${base}/shortlist/${e.id}`, "DELETE")) && query.reload()}>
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

function InterestsTab({ base }: { base: string }) {
  const { t, locale } = useI18n();
  const { query, pager } = usePaged<Interest>(`${base}/interests`);
  return (
    <div className="space-y-4">
      <Alert tone="info">{t("guardian.interests.explain")}</Alert>
      <QueryView query={query} empty={(d) => d.length === 0}>
        {(rows) => (
          <ul className="space-y-3">
            {rows.map((i) => (
              <li key={i.id}>
                <MemberCardView
                  card={i.profile}
                  actions={
                    <span className="flex flex-wrap items-center gap-2 text-sm text-muted">
                      <Badge tone="info">{t(`guardian.interests.direction_${i.direction}`)}</Badge>
                      <StatusBadge status={i.status} />
                      {i.prepared_by_family && <Badge tone="gold">{t("guardian.interests.preparedByFamily")}</Badge>}
                      {fmtDate(i.sent_at ?? i.created_at, locale)}
                    </span>
                  }
                />
              </li>
            ))}
          </ul>
        )}
      </QueryView>
      {pager}
    </div>
  );
}

function FamilyNotesTab({ base }: { base: string }) {
  const { t, locale } = useI18n();
  const { query, pager } = usePaged<FamilyNote>(`${base}/family-notes`);
  const { run, busy } = useMutation();
  const [body, setBody] = useState("");
  return (
    <div className="space-y-4">
      <Card title={t("guardian.family.add")}>
        <form
          className="space-y-3"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await run("note", `${base}/family-notes`, "POST", { body })) {
              setBody("");
              query.reload();
            }
          }}
        >
          <p className="text-sm text-muted">{t("guardian.family.explain")}</p>
          <FormField label={t("guardian.family.note")}>
            <Textarea value={body} maxLength={1000} required onChange={(e) => setBody(e.target.value)} className="min-h-20" />
          </FormField>
          <Button type="submit" loading={busy === "note"}>
            {t("guardian.family.post")}
          </Button>
        </form>
      </Card>
      <NotesList query={query} locale={locale} />
      {pager}
    </div>
  );
}

export function NotesList({ query, locale }: { query: Query<FamilyNote[]>; locale: string }) {
  return (
    <QueryView query={query} empty={(d) => d.length === 0}>
      {(notes) => (
        <ul className="space-y-3">
          {notes.map((n) => (
            <li key={n.id} className="rounded-md border border-line bg-surface p-3">
              <p className="text-sm text-muted">
                {n.author} · {fmtDate(n.created_at, locale)}
                {n.about_profile && ` · ${n.about_profile.display_name} (${n.about_profile.profile_code})`}
              </p>
              <p className="whitespace-pre-line">{n.body}</p>
            </li>
          ))}
        </ul>
      )}
    </QueryView>
  );
}

function PermissionsTab({ link }: { link: GuardianLink }) {
  const { t, locale } = useI18n();
  const router = useRouter();
  const { run, busy } = useMutation();
  const [confirm, setConfirm] = useState(false);
  const granted = new Map(link.scopes.map((s) => [s.scope, s]));
  return (
    <div className="space-y-4">
      <Alert tone="info">{t("guardian.permissions.explain")}</Alert>
      <Card title={t("guardian.permissions.title")}>
        <ul className="divide-y divide-line">
          {SCOPES.map((scope) => {
            const row = granted.get(scope);
            return (
              <li key={scope} className="flex flex-wrap items-start justify-between gap-3 py-3">
                <div>
                  <p className="font-medium">{t(`scopes.${scope}.title`)}</p>
                  <p className="text-sm text-muted">{t(`scopes.${scope}.description`)}</p>
                  {row && row.fields.length > 0 && (
                    <p className="text-sm text-muted">
                      {t("guardian.permissions.sections")}: {row.fields.map((f) => t(`profile.section.${f}`)).join(", ")}
                    </p>
                  )}
                </div>
                {row ? <Badge tone="success">{t("guardian.permissions.granted", { date: fmtDate(row.granted_at, locale) })}</Badge> : <Badge>{t("guardian.permissions.notGranted")}</Badge>}
              </li>
            );
          })}
        </ul>
      </Card>
      <Card title={t("guardian.permissions.neverTitle")}>
        <ul className="list-disc space-y-1 pl-5 text-sm text-muted">
          {["interests", "conversations", "contact", "account", "privacy", "deletion"].map((k) => (
            <li key={k}>{t(`guardian.permissions.never.${k}`)}</li>
          ))}
        </ul>
      </Card>
      <Card title={t("guardian.leave.title")}>
        <p className="mb-3 text-muted">{t("guardian.leave.body")}</p>
        <Button variant="secondary" onClick={() => setConfirm(true)}>
          {t("guardian.leave.button")}
        </Button>
      </Card>
      <Modal
        open={confirm}
        title={t("guardian.leave.title")}
        onClose={() => setConfirm(false)}
        footer={
          <Button
            loading={busy === "leave"}
            onClick={async () => {
              if (await run("leave", `/api/backend/guardians/candidates/${link.id}/leave`, "POST", {}, t("guardian.leave.done"))) router.push(`/${locale}/guardian/candidates`);
            }}
          >
            {t("guardian.leave.confirm")}
          </Button>
        }
      >
        <p>{t("guardian.leave.confirmBody", { name: link.candidate.display_name || link.candidate.profile_code })}</p>
      </Modal>
      <p className="text-sm">
        <Link href={`/${locale}/guardian/notifications`} className="text-link">
          {t("guardian.nav.notifications")}
        </Link>
      </p>
    </div>
  );
}

