"use client";

/* Matchmaking pages for the candidate: discovery sections, search (quick, advanced, by profile ID,
 * saved searches), the member profile page, "who viewed my profile" and photo requests.
 *
 * Every rule is enforced by the backend: mutual eligibility, privacy levels, photo permissions,
 * blocks and moderation. These pages show only what the API returned for this viewer. */

import { localePath } from "@thudakkam/shared/i18n";
import { EmptyPhoto } from "@/components/couple-photo";
import {
  Alert,
  Badge,
  Button,
  Card,
  Checkbox,
  EmptyState,
  FormField,
  Icon,
  Input,
  Modal,
  SegmentedTabs,
  Select,
  Skeleton,
  api,
  useApiQuery,
  useErrorMessage,
  useI18n,
  useToast,
} from "@thudakkam/shared/components";
import {
  EMPTY_SEARCH,
  type MemberCard,
  MemberCardView,
  PhotoCardGrid,
  ProfilePhotoCard,
  type ProfileData,
  QueryView,
  ReportButton,
  SORT_OPTIONS,
  SearchFilters,
  type SearchForm,
  StatusBadge,
  activeFilterCount,
  fmtDate,
  formFromParams,
  searchFromParams,
  searchParamsOf,
  searchQuery,
  useDisplayValue,
  useMutation,
  usePaged,
} from "@thudakkam/shared/profile";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, type ReactNode, useEffect, useState } from "react";

/* ------------------------------------------------------------------ shared pieces */

/** Shortlist, interest and view actions for one card. Buttons call the real endpoints. */
export function MemberActions({ card, onDone, showView = true }: { card: MemberCard; onDone: () => void; showView?: boolean }) {
  const { t, locale } = useI18n();
  const { run, busy } = useMutation();
  return (
    <>
      {showView && (
        <Link className="inline-flex min-h-touch items-center rounded-md px-3 text-link" href={localePath(locale, `/candidate/profiles/${card.id}`)}>
          {t("me.discover.view")}
        </Link>
      )}
      {card.shortlisted ? (
        <Button
          variant="ghost"
          loading={busy === "unsl"}
          onClick={async () => (await run("unsl", `/api/backend/candidate/shortlist/by-profile/${card.id}`, "DELETE", undefined, t("me.shortlist.removed"))) && onDone()}
        >
          {t("match.card.removeShortlist")}
        </Button>
      ) : (
        <Button variant="secondary" loading={busy === "sl"} onClick={async () => (await run("sl", "/api/backend/candidate/shortlist", "POST", { profile_id: card.id }, t("me.shortlist.added"))) && onDone()}>
          {t("guardian.shortlist.add")}
        </Button>
      )}
      {card.latest_interest_status && card.latest_interest_status !== "withdrawn" && card.latest_interest_status !== "expired" ? (
        <Link className="inline-flex min-h-touch items-center rounded-md px-3 text-link" href={localePath(locale, `/candidate/interests`)}>
          {t("match.card.interestStatus", { status: t(`family.status.${card.latest_interest_status}`) })}
        </Link>
      ) : (
        <Button loading={busy === "int"} onClick={async () => (await run("int", "/api/backend/candidate/interests", "POST", { profile_id: card.id }, t("me.discover.interestSent"))) && onDone()}>
          {t("me.discover.sendInterest")}
        </Button>
      )}
    </>
  );
}

function CardSkeletons() {
  return (
    <div className="grid gap-6 sm:grid-cols-2 xl:grid-cols-3" aria-hidden>
      {[0, 1, 2].map((i) => (
        <Skeleton key={i} className="aspect-[4/5] rounded-[1.75rem]" />
      ))}
    </div>
  );
}

type Layout = "grid" | "list";

/** Cards as photo grid or compact list, with loading skeletons and a helpful empty state. */
function ResultCards({
  query,
  layout,
  empty,
  note,
}: {
  query: { data?: MemberCard[]; error?: unknown; loading: boolean; reload: () => void };
  layout: Layout;
  empty: ReactNode;
  note?: (card: MemberCard) => ReactNode;
}) {
  const { locale } = useI18n();
  if (query.loading && query.data === undefined) return <CardSkeletons />;
  return (
    <QueryView query={query}>
      {(cards) =>
        cards.length === 0 ? (
          <>{empty}</>
        ) : layout === "grid" ? (
          <PhotoCardGrid>
            {cards.map((card) => (
              <ProfilePhotoCard
                key={card.id}
                card={card}
                href={localePath(locale, `/candidate/profiles/${card.id}`)}
                actions={
                  <>
                    {note?.(card)}
                    <MemberActions card={card} onDone={query.reload} showView={false} />
                  </>
                }
              />
            ))}
          </PhotoCardGrid>
        ) : (
          <div className="grid gap-4 lg:grid-cols-2">
            {cards.map((card) => (
              <MemberCardView
                key={card.id}
                card={card}
                actions={
                  <>
                    {note?.(card)}
                    <MemberActions card={card} onDone={query.reload} />
                  </>
                }
              />
            ))}
          </div>
        )
      }
    </QueryView>
  );
}

function LayoutToggle({ value, onChange }: { value: Layout; onChange: (v: Layout) => void }) {
  const { t } = useI18n();
  return (
    <div role="group" aria-label={t("match.search.view.label")} className="inline-flex rounded-full border border-line p-1">
      {(["grid", "list"] as Layout[]).map((v) => (
        <button
          key={v}
          type="button"
          aria-pressed={value === v}
          onClick={() => onChange(v)}
          className={`min-h-touch rounded-full px-4 text-sm font-medium transition-colors ${value === v ? "bg-primary text-primary-fg" : "text-fg hover:bg-line/40"}`}
        >
          {t(`match.search.view.${v}`)}
        </button>
      ))}
    </div>
  );
}

function useLayout(): [Layout, (v: Layout) => void] {
  const [layout, setLayout] = useState<Layout>("grid");
  useEffect(() => {
    const saved = window.localStorage.getItem("th-results-layout");
    if (saved === "grid" || saved === "list") setLayout(saved);
  }, []);
  return [
    layout,
    (v) => {
      setLayout(v);
      window.localStorage.setItem("th-results-layout", v);
    },
  ];
}

/** Gate shared by discovery pages: approved, not paused, "looking for" set. */
function DiscoveryGate({ children }: { children: ReactNode }) {
  const { t, locale } = useI18n();
  const me = useApiQuery<ProfileData>("/api/backend/candidate/profile");
  return (
    <QueryView query={me}>
      {(p) =>
        p.status === "paused" ? (
          <Alert tone="info" title={t("me.discover.pausedTitle")}>
            {t("me.discover.pausedBody")}{" "}
            <Link className="text-link" href={localePath(locale, `/candidate/profile`)}>
              {t("me.nav.profile")}
            </Link>
          </Alert>
        ) : p.status !== "approved" ? (
          <Alert tone="info" title={t("me.discover.notApprovedTitle")}>
            {t("me.discover.notApprovedBody")}{" "}
            <Link className="text-link" href={localePath(locale, `/candidate/profile`)}>
              {t("me.nav.profile")}
            </Link>
          </Alert>
        ) : !p.looking_for_set ? (
          <Alert tone="warning" title={t("me.profile.lookingForTitle")}>
            {t("me.profile.lookingForBody")}{" "}
            <Link className="text-link" href={localePath(locale, `/candidate/preferences`)}>
              {t("me.nav.preferences")}
            </Link>
          </Alert>
        ) : (
          <>{children}</>
        )
      }
    </QueryView>
  );
}

/* ------------------------------------------------------------------ discover */

/** Match lists, grouped. "recommended" and "recent" have their own endpoints; the rest are
 * candidate/discover/<list>/. */
const DISCOVER_LISTS = [
  { group: "forYou", lists: ["recommended", "mutual", "looking_for_me", "new", "recently_joined", "recently_updated", "recent"] },
  { group: "browse", lists: ["with_photo", "nearby", "abroad"] },
  { group: "byPreference", lists: ["location", "education", "work", "star"] },
] as const;
type DiscoverTab = (typeof DISCOVER_LISTS)[number]["lists"][number];
/** Lists that stay empty until the member picks something in partner preferences. */
const NEEDS_PREFERENCE = new Set<DiscoverTab>(["mutual", "location", "education", "work", "star"]);

function SectionPanel({ tab, layout }: { tab: Exclude<DiscoverTab, "recommended">; layout: Layout }) {
  const { t, locale } = useI18n();
  const path = tab === "recent" ? "/api/backend/candidate/recently-viewed" : `/api/backend/candidate/discover/${tab}`;
  const { query, pager } = usePaged<MemberCard>(path);
  return (
    <>
      <p className="text-muted">{tab === "recent" ? t("me.discover.recentIntro") : t(`match.discover.intro.${tab}`)}</p>
      <ResultCards query={query} layout={layout} empty={
          <EmptyState media={<EmptyPhoto name="riverside" />} title={tab === "recent" ? t("me.discover.noRecent") : t(`match.discover.empty.${tab}`)}>
            {NEEDS_PREFERENCE.has(tab) && (
              <Link className="mt-3 inline-flex min-h-touch items-center rounded-full border border-line px-4 font-semibold no-underline" href={localePath(locale, `/candidate/preferences`)}>
                {t("match.discover.setPreferences")}
              </Link>
            )}
          </EmptyState>
        }
      />
      {pager}
    </>
  );
}

/** Everyone who fits, shown when there are no picks today, so the page is never a dead end. */
function EveryoneWhoFits({ layout }: { layout: Layout }) {
  const { t, locale } = useI18n();
  const { query, pager } = usePaged<MemberCard>("/api/backend/candidate/search");
  return (
    <div className="space-y-6">
      {(query.data?.length ?? 0) > 0 && <Alert tone="info">{t("match.discover.everyoneInstead")}</Alert>}
      <ResultCards
        query={query}
        layout={layout}
        empty={
          <EmptyState media={<EmptyPhoto name="houseboat" />} title={t("me.discover.noRecommendations")}>
            <Link className="mt-1 inline-flex min-h-touch items-center rounded-full border border-line px-4 font-semibold no-underline" href={localePath(locale, `/candidate/preferences`)}>
              {t("match.discover.setPreferences")}
            </Link>
          </EmptyState>
        }
      />
      {pager}
    </div>
  );
}

/** Ranked suggestions with the backend's reasons; no score is returned or shown (D-10). */
function RecommendedPanel({ layout }: { layout: Layout }) {
  const { t } = useI18n();
  const query = useApiQuery<MemberCard[]>("/api/backend/candidate/recommendations");
  return (
    <>
      {(query.data?.length ?? 0) > 0 && <p className="text-muted">{t("me.discover.recommendedIntro")}</p>}
      <ResultCards query={query} layout={layout} empty={<EveryoneWhoFits layout={layout} />} />
    </>
  );
}

export function DiscoverPage() {
  const { t, locale } = useI18n();
  const router = useRouter();
  const [tab, setTab] = useState<DiscoverTab>("recommended");
  const [layout, setLayout] = useLayout();
  // Filters from a link (the homepage quick search) belong to the search page now.
  useEffect(() => {
    const qs = window.location.search;
    if (qs && searchFromParams(new URLSearchParams(qs))) router.replace(localePath(locale, `/candidate/search${qs}`));
  }, [locale, router]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">{t("me.nav.discover")}</h1>
        <div className="flex flex-wrap items-center gap-2">
          <LayoutToggle value={layout} onChange={setLayout} />
          <Link className="inline-flex min-h-touch items-center gap-2 rounded-full bg-primary px-4 font-semibold text-primary-fg no-underline hover:no-underline" href={localePath(locale, `/candidate/search`)}>
            <Icon name="search" className="h-4 w-4" />
            {t("match.discover.searchCta")}
          </Link>
        </div>
      </div>
      <DiscoveryGate>
        {/* Phones get one menu; wider screens the same lists down the side. */}
        <label className="block md:hidden">
          <span className="mb-1.5 block font-medium">{t("match.discover.show")}</span>
          <Select value={tab} onChange={(e) => setTab(e.target.value as DiscoverTab)}>
            {DISCOVER_LISTS.map(({ group, lists }) => (
              <optgroup key={group} label={t(`match.discover.group.${group}`)}>
                {lists.map((key) => (
                  <option key={key} value={key}>
                    {t(`match.discover.tab.${key}`)}
                  </option>
                ))}
              </optgroup>
            ))}
          </Select>
        </label>
        <div className="grid gap-6 md:grid-cols-[12rem_minmax(0,1fr)]">
          <div className="hidden space-y-5 md:block">
            {DISCOVER_LISTS.map(({ group, lists }) => (
              <div key={group}>
                <p className="mb-1 px-3 text-sm font-semibold text-muted">{t(`match.discover.group.${group}`)}</p>
                <ul>
                  {lists.map((key) => (
                    <li key={key}>
                      <button
                        type="button"
                        aria-pressed={tab === key}
                        onClick={() => setTab(key)}
                        className={`flex min-h-touch w-full items-center rounded-xl px-3 text-left font-medium ${tab === key ? "bg-gold-50 text-navy-900 ring-1 ring-gold-200" : "text-fg hover:bg-blue-50 dark:hover:bg-accent-soft"}`}
                      >
                        {t(`match.discover.tab.${key}`)}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
          <section aria-label={t(`match.discover.tab.${tab}`)} className="min-w-0 space-y-6">
            <h2 className="hidden text-lg font-bold md:block">{t(`match.discover.tab.${tab}`)}</h2>
            {tab === "recommended" ? <RecommendedPanel layout={layout} /> : <SectionPanel key={tab} tab={tab} layout={layout} />}
          </section>
        </div>
      </DiscoveryGate>
    </div>
  );
}

/* ------------------------------------------------------------------ search */

interface SavedSearch {
  id: string;
  name: string;
  params: Record<string, string>;
  notify: boolean;
  created_at: string;
}

function ProfileIdLookup() {
  const { t, locale } = useI18n();
  const router = useRouter();
  const errorMessage = useErrorMessage();
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  async function find(e: FormEvent) {
    e.preventDefault();
    if (!code.trim()) return;
    setBusy(true);
    setError(undefined);
    try {
      const res = await api<MemberCard>(`/api/backend/candidate/profiles/by-code?code=${encodeURIComponent(code.trim())}`, { locale });
      router.push(localePath(locale, `/candidate/profiles/${res.data.id}`));
    } catch (err) {
      setError((err as { status?: number }).status === 404 ? t("match.search.byIdNotFound") : errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card title={t("match.search.byId")}>
      <form onSubmit={find} className="flex flex-wrap items-end gap-3">
        <div className="min-w-[12rem] flex-1">
          <FormField label={t("match.search.byIdLabel")} hint={t("match.search.byIdHint")} error={error}>
            <Input value={code} maxLength={16} autoCapitalize="characters" spellCheck={false} onChange={(e) => setCode(e.target.value)} />
          </FormField>
        </div>
        <Button type="submit" variant="secondary" loading={busy}>
          {t("match.search.byIdButton")}
        </Button>
      </form>
    </Card>
  );
}

function SaveSearchDialog({
  open,
  onClose,
  form,
  editing,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  form: SearchForm;
  editing: SavedSearch | null;
  onSaved: (s: SavedSearch) => void;
}) {
  const { t } = useI18n();
  const { run, busy } = useMutation();
  const [name, setName] = useState("");
  const [notify, setNotify] = useState(false);
  useEffect(() => {
    if (!open) return;
    setName(editing?.name ?? "");
    setNotify(editing?.notify ?? false);
  }, [open, editing]);
  async function save(e?: FormEvent) {
    e?.preventDefault();
    if (!name.trim()) return;
    const body = { name: name.trim(), notify, params: searchParamsOf(form) };
    const res = editing
      ? await run("save", `/api/backend/candidate/saved-searches/${editing.id}`, "PATCH", body, t("match.search.updated"))
      : await run("save", "/api/backend/candidate/saved-searches", "POST", body, t("match.search.saved"));
    if (res) {
      onSaved(res.data as SavedSearch);
      onClose();
    }
  }
  return (
    <Modal
      open={open}
      title={t("match.search.saveTitle")}
      onClose={onClose}
      footer={
        <Button loading={busy === "save"} disabled={!name.trim()} onClick={() => save()}>
          {editing ? t("match.search.saveChanges") : t("common.save")}
        </Button>
      }
    >
      <form onSubmit={save} className="space-y-4">
        <FormField label={t("match.search.saveName")}>
          <Input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} autoFocus />
        </FormField>
        <Checkbox checked={notify} onChange={(e) => setNotify(e.target.checked)} label={t("match.search.saveNotify")} />
      </form>
    </Modal>
  );
}

function SavedSearches({
  query,
  onRun,
  onEdit,
}: {
  query: { data?: SavedSearch[]; error?: unknown; loading: boolean; reload: () => void; setData: (d: SavedSearch[]) => void };
  onRun: (s: SavedSearch) => void;
  onEdit: (s: SavedSearch) => void;
}) {
  const { t } = useI18n();
  const { run, busy } = useMutation();
  return (
    <Card title={t("match.search.savedTitle")}>
      <QueryView query={query}>
        {(rows) =>
          rows.length === 0 ? (
            <p className="text-sm text-muted">{t("match.search.savedEmpty")}</p>
          ) : (
            <ul className="divide-y divide-line">
              {rows.map((s) => (
                <li key={s.id} className="flex flex-wrap items-center gap-2 py-3">
                  <span className="mr-auto min-w-0 truncate font-medium">{s.name}</span>
                  <button
                    type="button"
                    aria-pressed={s.notify}
                    disabled={busy === `n${s.id}`}
                    onClick={async () => {
                      const r = await run(`n${s.id}`, `/api/backend/candidate/saved-searches/${s.id}`, "PATCH", { notify: !s.notify }, t("match.search.updated"));
                      if (r) query.setData(rows.map((x) => (x.id === s.id ? (r.data as SavedSearch) : x)));
                    }}
                    className={`min-h-touch rounded-full px-3 text-sm font-medium ${s.notify ? "bg-gold-200 text-navy-900" : "border border-line text-muted"}`}
                  >
                    <Icon name="bell" className="mr-1 inline h-4 w-4" />
                    {s.notify ? t("match.search.alertsOn") : t("match.search.alertsOff")}
                  </button>
                  <Button variant="secondary" onClick={() => onRun(s)}>
                    {t("match.search.run")}
                  </Button>
                  <Button variant="ghost" onClick={() => onEdit(s)}>
                    {t("match.search.edit")}
                  </Button>
                  <Button
                    variant="ghost"
                    loading={busy === `d${s.id}`}
                    onClick={async () => (await run(`d${s.id}`, `/api/backend/candidate/saved-searches/${s.id}`, "DELETE", undefined, t("match.search.deleted"))) && query.setData(rows.filter((x) => x.id !== s.id))}
                  >
                    {t("match.search.delete")}
                  </Button>
                </li>
              ))}
            </ul>
          )
        }
      </QueryView>
    </Card>
  );
}

export function SearchPage() {
  const { t } = useI18n();
  const [applied, setApplied] = useState<SearchForm>(EMPTY_SEARCH);
  const [formKey, setFormKey] = useState(0);
  const [layout, setLayout] = useLayout();
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState<SavedSearch | null>(null);
  const [current, setCurrent] = useState<SearchForm>(EMPTY_SEARCH);
  const saved = useApiQuery<SavedSearch[]>("/api/backend/candidate/saved-searches");

  // Filters from a link (homepage quick search, a saved-search alert) are applied once, then
  // removed from the address bar so they are not kept in history or shared by accident.
  // A saved-search alert links here with ?saved=<id>; it runs once the list has loaded.
  const [savedFromLink, setSavedFromLink] = useState<string | null>(null);
  // No search runs until any filters from the link are in place (no unfiltered first request).
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const fromLink = searchFromParams(params);
    if (fromLink) load(fromLink);
    setSavedFromLink(params.get("saved"));
    if (params.toString()) window.history.replaceState(null, "", window.location.pathname);
    setReady(true);
  }, []);
  useEffect(() => {
    if (!savedFromLink || !saved.data) return;
    const s = saved.data.find((x) => x.id === savedFromLink);
    if (s) load(formFromParams(s.params));
    setSavedFromLink(null);
  }, [savedFromLink, saved.data]);

  function load(form: SearchForm) {
    setApplied(form);
    setCurrent(form);
    setFormKey((k) => k + 1);
  }

  const qs = searchQuery(applied);
  const { query, pager } = usePaged<MemberCard>(ready ? `/api/backend/candidate/search${qs ? `?${qs}` : ""}` : null);
  const total = query.meta?.total;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">{t("match.search.title")}</h1>
        <p className="mt-1 text-muted">{t("match.search.intro")}</p>
      </div>
      <DiscoveryGate>
        {editing && (
          <Alert tone="info">
            {t("match.search.editing", { name: editing.name })}{" "}
            <button type="button" className="text-link underline" onClick={() => setEditing(null)}>
              {t("match.search.cancelEdit")}
            </button>
          </Alert>
        )}
        <SearchFilters
          key={formKey}
          initial={current}
          onApply={(form) => {
            setApplied(form);
            setCurrent(form);
          }}
          extraActions={(form) => (
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setCurrent(form);
                setSaving(true);
              }}
            >
              {editing ? t("match.search.saveChanges") : t("match.search.save")}
            </Button>
          )}
        />
        <div className="grid gap-6 lg:grid-cols-2">
          <ProfileIdLookup />
          <SavedSearches
            query={saved}
            onRun={(s) => {
              setEditing(null);
              load(formFromParams(s.params));
            }}
            onEdit={(s) => {
              setEditing(s);
              load(formFromParams(s.params));
            }}
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3" aria-live="polite">
          <p className="font-semibold">{total === undefined ? " " : total === 1 ? t("match.search.resultsOne") : t("match.search.results", { count: total })}</p>
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-2 text-sm">
              <span className="whitespace-nowrap text-muted">{t("match.search.sort")}</span>
              <Select
                value={applied.sort || "newest"}
                onChange={(e) => {
                  const next = { ...applied, sort: e.target.value === "newest" ? "" : e.target.value };
                  setApplied(next);
                  setCurrent(next);
                }}
              >
                {SORT_OPTIONS.map((s) => (
                  <option key={s} value={s}>
                    {t(`match.search.sortOpt.${s}`)}
                  </option>
                ))}
              </Select>
            </label>
            <LayoutToggle value={layout} onChange={setLayout} />
          </div>
        </div>
        <ResultCards
          query={query}
          layout={layout}
          empty={
            <EmptyState media={<EmptyPhoto name="houseboat" />} title={t("match.search.empty")}>
              <p>{t("match.search.emptyHint")}</p>
              {activeFilterCount(applied) > 0 && (
                <Button className="mt-3" variant="secondary" onClick={() => load({ ...EMPTY_SEARCH, sort: applied.sort })}>
                  {t("guardian.discovery.clear")}
                </Button>
              )}
            </EmptyState>
          }
        />
        {pager}
        <SaveSearchDialog
          open={saving}
          onClose={() => setSaving(false)}
          form={current}
          editing={editing}
          onSaved={(s) => {
            const rows = saved.data ?? [];
            saved.setData(editing ? rows.map((x) => (x.id === s.id ? s : x)) : [s, ...rows]);
            setEditing(null);
          }}
        />
      </DiscoveryGate>
    </div>
  );
}

/* ------------------------------------------------------------------ member profile */

interface Criterion {
  key: string;
  status: "match" | "no_match" | "not_specified" | "not_shared";
  hard: boolean;
}

function Facts({ rows }: { rows: [string, ReactNode][] }) {
  const { t } = useI18n();
  return (
    <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
      {rows.filter(([label]) => label).map(([label, value]) => (
        <div key={label}>
          <dt className="text-sm text-muted">{label}</dt>
          <dd className="whitespace-pre-line font-medium">{value || <span className="font-normal text-muted">{t("match.profile.notGiven")}</span>}</dd>
        </div>
      ))}
    </dl>
  );
}

function Gallery({ card }: { card: MemberCard }) {
  const { t } = useI18n();
  const photos = card.photo_ids?.length ? card.photo_ids : card.primary_photo_id ? [card.primary_photo_id] : [];
  const [index, setIndex] = useState(0);
  const current = photos[Math.min(index, photos.length - 1)];
  return (
    <div className="space-y-3">
      <div className="relative aspect-[4/5] overflow-hidden rounded-[1.75rem] bg-navy-900">
        {current ? (
          // Streamed through the BFF after a per-request authorisation check on the backend.
          // eslint-disable-next-line @next/next/no-img-element
          <img src={`/api/backend/photos/${current}`} alt="" className="absolute inset-0 h-full w-full object-cover" />
        ) : (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-gold-200">
            <span aria-hidden className="font-display text-8xl">
              {card.display_name.slice(0, 1).toUpperCase() || "?"}
            </span>
            <span className="text-sm text-white/75">{card.photos_hidden ? t("match.card.photoOnRequest") : t("me.card.noPhoto")}</span>
          </div>
        )}
        {photos.length > 1 && <span className="absolute bottom-3 right-3 rounded-full bg-black/50 px-3 py-1 text-xs text-white">{t("match.profile.photoCount", { n: index + 1, total: photos.length })}</span>}
      </div>
      {photos.length > 1 && (
        <div className="flex gap-2 overflow-x-auto" role="group" aria-label={t("match.profile.photos")}>
          {photos.map((id, i) => (
            <button
              key={id}
              type="button"
              aria-label={t("match.profile.photoCount", { n: i + 1, total: photos.length })}
              aria-current={i === index}
              onClick={() => setIndex(i)}
              className={`h-16 w-14 shrink-0 overflow-hidden rounded-xl ring-2 ${i === index ? "ring-gold-600" : "ring-transparent"}`}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`/api/backend/photos/${id}`} alt="" loading="lazy" className="h-full w-full object-cover" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function PhotoRequestButton({ card, onDone }: { card: MemberCard; onDone: () => void }) {
  const { t } = useI18n();
  const { run, busy } = useMutation();
  if (!card.photos_hidden) return null;
  if (card.photo_request_status === "pending") return <Badge tone="info">{t("match.profile.requestPending")}</Badge>;
  if (card.photo_request_status === "declined" || card.photo_request_status === "revoked") return <Badge>{t("match.profile.requestDeclined")}</Badge>;
  return (
    <Button variant="secondary" loading={busy === "photo"} onClick={async () => (await run("photo", "/api/backend/candidate/photo-requests", "POST", { profile_id: card.id }, t("match.profile.requestSent"))) && onDone()}>
      {t("match.profile.requestPhotos")}
    </Button>
  );
}

export function MemberProfilePage({ profileId }: { profileId: string }) {
  const { t, locale } = useI18n();
  const router = useRouter();
  const show = useDisplayValue();
  const query = useApiQuery<MemberCard & { compatibility?: { criteria: Criterion[] } }>(`/api/backend/candidate/profiles/${profileId}`);
  const { run, busy } = useMutation();
  const [blocking, setBlocking] = useState(false);

  return (
    <div className="space-y-6">
      <Link className="text-link" href={localePath(locale, `/candidate/discover`)}>
        ← {t("me.nav.discover")}
      </Link>
      <QueryView query={query}>
        {(card) => {
          const hiddenNote = <p className="text-sm text-muted">{t("match.profile.hiddenSection", { name: card.display_name })}</p>;
          const culturalShared = "religion" in card;
          const familyShared = "family_type" in card;
          const criteria = card.compatibility?.criteria ?? [];
          return (
            <>
              <div className="grid gap-6 lg:grid-cols-[minmax(0,22rem)_1fr]">
                <div className="space-y-3">
                  <Gallery card={card} />
                  {card.photos_hidden && <p className="text-sm text-muted">{t("match.profile.photosHiddenNote", { name: card.display_name })}</p>}
                </div>
                <div className="space-y-4">
                  <div>
                    <h1 className="text-3xl font-bold tracking-tight">
                      {card.display_name}
                      {card.age ? <span className="font-normal text-muted">, {card.age}</span> : null}
                    </h1>
                    <p className="mt-1 text-sm text-muted">{t("match.card.id", { code: card.profile_code })}</p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {card.verified?.identity && <Badge tone="success">{t("me.card.verified")}</Badge>}
                    {card.verified?.mobile && <Badge tone="info">{t("match.card.mobileVerified")}</Badge>}
                    {card.shortlisted && <Badge tone="gold">{t("family.card.shortlisted")}</Badge>}
                    {card.latest_interest_status && <StatusBadge status={card.latest_interest_status} />}
                    {typeof card.completeness_pct === "number" && <Badge>{t("match.card.complete", { pct: card.completeness_pct })}</Badge>}
                  </div>
                  {typeof card.completeness_pct === "number" && (
                    <div className="h-2 w-full max-w-sm overflow-hidden rounded-full bg-line/60" role="presentation">
                      <div className="h-full rounded-full bg-gold-600" style={{ width: `${Math.min(100, card.completeness_pct)}%` }} />
                    </div>
                  )}
                  <div className="flex flex-wrap gap-2">
                    <MemberActions card={card} onDone={query.reload} showView={false} />
                    <PhotoRequestButton card={card} onDone={query.reload} />
                  </div>
                  {card.about && (
                    <Card title={t("match.profile.about")}>
                      <p className="whitespace-pre-line">{card.about}</p>
                    </Card>
                  )}
                </div>
              </div>

              <div className="grid gap-6 lg:grid-cols-2">
                <Card title={t("match.profile.basic")}>
                  <Facts
                    rows={[
                      [t("profile.field.marital_status"), card.marital_status ? show("marital_status", card.marital_status) : ""],
                      [t("profile.field.height_cm"), card.height_cm ? show("height_cm", card.height_cm) : ""],
                      [t("profile.field.mother_tongue"), card.mother_tongue?.name ?? ""],
                    ]}
                  />
                </Card>
                <Card title={t("match.profile.career")}>
                  <Facts
                    rows={[
                      [t("profile.field.education_level"), card.education_level ? show("education_level", card.education_level) : ""],
                      [t("profile.field.field_of_study"), card.field_of_study ?? ""],
                      [t("profile.field.additional_degree"), card.additional_degree ?? ""],
                      [t("profile.field.occupation"), card.occupation],
                      [t("profile.field.employer_type"), card.employer_type ? t(`profile.opt.${card.employer_type}`) : ""],
                      ["annual_income" in card ? t("profile.field.annual_income") : "", "annual_income" in card && card.annual_income ? t(`profile.opt.${card.annual_income}`) : ""],
                      [t("profile.field.work_country"), card.work_country?.name ?? ""],
                      [t("profile.field.work_city"), card.work_city ?? ""],
                    ]}
                  />
                </Card>
                <Card title={t("match.profile.location")}>
                  <Facts
                    rows={[
                      [t("profile.field.city"), card.city],
                      [t("profile.field.current_district"), card.current_district?.name ?? ""],
                      [t("profile.field.current_state"), card.current_state?.name ?? ""],
                      [t("profile.field.current_country"), card.current_country?.name ?? ""],
                      [t("profile.field.willing_to_relocate"), card.willing_to_relocate ? t(`profile.opt.${card.willing_to_relocate}`) : ""],
                    ]}
                  />
                </Card>
                <Card title={t("match.profile.lifestyle")}>
                  <Facts
                    rows={[
                      [t("profile.field.diet"), card.diet ? t(`profile.opt.${card.diet}`) : ""],
                      [t("profile.field.smoking"), card.smoking ? t(`profile.opt.${card.smoking}`) : ""],
                      [t("profile.field.drinking"), card.drinking ? t(`profile.opt.${card.drinking}`) : ""],
                      [t("profile.field.hobbies"), card.hobbies ?? ""],
                      ["physical_status" in card ? t("profile.field.physical_status") : "", card.physical_status ? t(`profile.opt.${card.physical_status}`) : ""],
                    ]}
                  />
                </Card>
                <Card title={t("match.profile.culture")}>
                  {culturalShared ? (
                    <Facts
                      rows={[
                        [t("profile.field.religion"), card.religion?.name ?? ""],
                        [t("profile.field.community"), card.community?.name ?? ""],
                        [t("profile.field.sub_community"), card.sub_community?.name ?? ""],
                        [t("profile.field.nakshatra"), card.nakshatra?.name ?? ""],
                        [t("profile.field.rashi"), card.rashi?.name ?? ""],
                        [t("profile.field.dosham"), card.dosham ? t(`profile.opt.${card.dosham}`) : ""],
                        [t("profile.field.suddha_jadhagam"), card.suddha_jadhagam ? t(`profile.opt.${card.suddha_jadhagam}`) : ""],
                        [t("profile.field.gothram"), card.gothram ?? ""],
                      ]}
                    />
                  ) : (
                    hiddenNote
                  )}
                </Card>
                <Card title={t("match.profile.family")}>
                  {familyShared ? (
                    <Facts
                      rows={[
                        [t("profile.field.family_type"), card.family_type ? t(`profile.opt.${card.family_type}`) : ""],
                        [t("profile.field.family_status"), card.family_status ? t(`profile.opt.${card.family_status}`) : ""],
                        [t("profile.field.family_values"), card.family_values ? t(`profile.opt.${card.family_values}`) : ""],
                        [t("profile.field.father_occupation"), card.father_occupation ?? ""],
                        [t("profile.field.mother_occupation"), card.mother_occupation ?? ""],
                        [t("profile.field.siblings"), card.siblings ?? ""],
                        [t("profile.field.native_place"), card.native_place?.name ?? ""],
                        [t("profile.field.about_family"), card.about_family ?? ""],
                      ]}
                    />
                  ) : (
                    hiddenNote
                  )}
                </Card>
                {criteria.length > 0 && (
                  <Card title={t("match.profile.fit")}>
                    <p className="mb-3 text-sm text-muted">{t("match.profile.fitIntro")}</p>
                    <ul className="space-y-2">
                      {criteria.map((c) => (
                        <li key={c.key} className="flex items-center justify-between gap-3">
                          <span>{t(`match.profile.fitKey.${c.key}`)}</span>
                          <Badge tone={c.status === "match" ? "success" : c.status === "no_match" ? "warning" : "neutral"}>{t(`match.profile.fitStatus.${c.status}`)}</Badge>
                        </li>
                      ))}
                    </ul>
                  </Card>
                )}
                <Card title={t("match.profile.verification")}>
                  <ul className="space-y-2">
                    <li className="flex items-center gap-2">
                      <Icon name={card.verified?.mobile ? "check" : "clock"} className={`h-4 w-4 ${card.verified?.mobile ? "text-success" : "text-muted"}`} />
                      {card.verified?.mobile ? t("match.profile.verifiedMobile") : t("match.profile.notVerifiedMobile")}
                    </li>
                    <li className="flex items-center gap-2">
                      <Icon name={card.verified?.identity ? "shield" : "clock"} className={`h-4 w-4 ${card.verified?.identity ? "text-success" : "text-muted"}`} />
                      {card.verified?.identity ? t("match.profile.verifiedIdentity") : t("match.profile.notVerifiedIdentity")}
                    </li>
                  </ul>
                  <p className="mt-3 text-sm text-muted">{t("match.profile.verificationNote")}</p>
                </Card>
              </div>

              <div className="flex flex-wrap items-center gap-2 border-t border-line pt-4">
                <ReportButton profileId={card.id} name={card.display_name} />
                <Button variant="ghost" onClick={() => setBlocking(true)}>
                  {t("me.block.button")}
                </Button>
              </div>
              <p className="text-sm text-muted">{t("me.member.privacyNote")}</p>
              <Modal
                open={blocking}
                title={t("me.block.title")}
                onClose={() => setBlocking(false)}
                footer={
                  <Button
                    loading={busy === "block"}
                    onClick={async () => {
                      if (await run("block", "/api/backend/candidate/blocks", "POST", { profile_id: card.id }, t("me.block.done"))) router.push(localePath(locale, `/candidate/discover`));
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

/* ------------------------------------------------------------------ profile views */

export function ProfileViewsPage() {
  const { t, locale } = useI18n();
  const [layout, setLayout] = useLayout();
  const { query, pager } = usePaged<MemberCard>("/api/backend/candidate/profile-views");
  const hidden = (query.error as { code?: string } | undefined)?.code === "profile_visits_hidden";
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">{t("match.views.title")}</h1>
        <LayoutToggle value={layout} onChange={setLayout} />
      </div>
      <DiscoveryGate>
        <p className="text-muted">{t("match.views.intro")}</p>
        {hidden ? (
          <Alert tone="info" title={t("match.views.hiddenTitle")}>
            {t("match.views.hiddenBody")}{" "}
            <Link className="text-link" href={localePath(locale, `/candidate/privacy`)}>
              {t("me.nav.privacy")}
            </Link>
          </Alert>
        ) : (
          <>
            <ResultCards
              query={query}
              layout={layout}
              empty={<EmptyState media={<EmptyPhoto name="veranda" />} title={t("match.views.empty")} />}
              note={(c) => c.viewed_at && <span className="w-full text-sm text-muted">{t("match.views.viewedAt", { date: fmtDate(c.viewed_at, locale) })}</span>}
            />
            {pager}
          </>
        )}
      </DiscoveryGate>
    </div>
  );
}

/* ------------------------------------------------------------------ privacy additions */

interface PhotoRequest {
  id: string;
  status: "pending" | "approved" | "declined";
  created_at: string;
  profile: MemberCard;
}

/** "Show my visits" switch; saves immediately. */
export function VisitsSetting({ value, onSaved }: { value: boolean; onSaved: (v: boolean) => void }) {
  const { t } = useI18n();
  const { run, busy } = useMutation();
  return (
    <Card title={t("match.privacy.visits")}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-prose text-sm text-muted">{t("match.privacy.visitsHint")}</p>
        <button
          type="button"
          role="switch"
          aria-checked={value}
          aria-label={t("match.privacy.visits")}
          disabled={busy === "visits"}
          onClick={async () => {
            const r = await run("visits", "/api/backend/candidate/privacy", "PATCH", { show_profile_visits: !value }, t("me.privacy.saved"));
            if (r) onSaved(!value);
          }}
          className={`relative inline-flex h-8 w-14 shrink-0 items-center rounded-full transition-colors ${value ? "bg-primary" : "bg-line"}`}
        >
          <span className={`inline-block h-6 w-6 rounded-full bg-white shadow transition-transform ${value ? "translate-x-7" : "translate-x-1"}`} />
        </button>
      </div>
    </Card>
  );
}

function RequestList({ box }: { box: "received" | "sent" }) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const errorMessage = useErrorMessage();
  const query = useApiQuery<PhotoRequest[]>(`/api/backend/candidate/photo-requests?box=${box}`);
  const [busy, setBusy] = useState<string | null>(null);
  async function act(r: PhotoRequest, action: string, message: string) {
    setBusy(`${r.id}${action}`);
    try {
      await api(`/api/backend/candidate/photo-requests/${r.id}/${action}`, { method: "POST", locale });
      toast(message);
      query.reload();
    } catch (error) {
      toast(errorMessage(error), "danger");
    } finally {
      setBusy(null);
    }
  }
  return (
    <QueryView query={query}>
      {(rows) =>
        rows.length === 0 ? (
          <p className="text-sm text-muted">{t("match.privacy.none")}</p>
        ) : (
          <ul className="divide-y divide-line">
            {rows.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-2 py-3">
                <Link href={localePath(locale, `/candidate/profiles/${r.profile.id}`)} className="mr-auto font-medium">
                  {r.profile.display_name}
                  <span className="ml-2 text-sm font-normal text-muted">{r.profile.profile_code}</span>
                </Link>
                <Badge tone={r.status === "approved" ? "success" : r.status === "pending" ? "info" : "neutral"}>{t(`match.privacy.status.${r.status}`)}</Badge>
                {box === "received" && r.status !== "approved" && (
                  <Button variant="secondary" loading={busy === `${r.id}approve`} onClick={() => act(r, "approve", t("match.privacy.shared", { name: r.profile.display_name }))}>
                    {t("match.privacy.share")}
                  </Button>
                )}
                {box === "received" && r.status === "pending" && (
                  <Button variant="ghost" loading={busy === `${r.id}decline`} onClick={() => act(r, "decline", t("match.privacy.declined"))}>
                    {t("match.privacy.decline")}
                  </Button>
                )}
                {box === "received" && r.status === "approved" && (
                  <Button variant="ghost" loading={busy === `${r.id}revoke`} onClick={() => act(r, "revoke", t("match.privacy.stopped", { name: r.profile.display_name }))}>
                    {t("match.privacy.stop")}
                  </Button>
                )}
                {box === "sent" && r.status === "pending" && (
                  <Button variant="ghost" loading={busy === `${r.id}cancel`} onClick={() => act(r, "cancel", t("match.privacy.cancelled"))}>
                    {t("match.privacy.cancel")}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )
      }
    </QueryView>
  );
}

export function PhotoRequestsPanel() {
  const { t } = useI18n();
  const [box, setBox] = useState<"received" | "sent">("received");
  return (
    <section id="photo-requests" className="scroll-mt-24">
      <Card title={t("match.privacy.requestsTitle")}>
        <p className="mb-4 text-sm text-muted">{t("match.privacy.requestsIntro")}</p>
        <SegmentedTabs
          idPrefix="th-photo-req"
          label={t("match.privacy.requestsTitle")}
          value={box}
          onChange={setBox}
          tabs={[
            { key: "received", label: t("match.privacy.received") },
            { key: "sent", label: t("match.privacy.sent") },
          ]}
        />
        <div id={`th-photo-req-panel-${box}`} role="tabpanel" aria-labelledby={`th-photo-req-tab-${box}`} className="mt-4">
          <RequestList key={box} box={box} />
        </div>
      </Card>
    </section>
  );
}
