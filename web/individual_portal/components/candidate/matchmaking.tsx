"use client";

/* Matchmaking pages for the candidate: discovery sections, search (quick, advanced, by profile ID,
 * saved searches), the member profile page, "who viewed my profile" and photo requests.
 *
 * Every rule is enforced by the backend: mutual eligibility, privacy levels, photo permissions,
 * blocks and moderation. These pages show only what the API returned for this viewer. */

import { localePath } from "@thudakkam/shared/i18n";
import { EmptyPhoto } from "@/components/couple-photo";
import { PageHeader } from "@/components/page-header";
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
  AppliedFilters,
  EMPTY_SEARCH,
  FactLines,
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
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from "react";

/* ------------------------------------------------------------------ shared pieces */

const OPEN_INTEREST = (status?: string | null) => Boolean(status) && status !== "withdrawn" && status !== "expired";

function useShortlist(card: MemberCard, onDone: () => void) {
  const { t } = useI18n();
  const { run, busy } = useMutation();
  const toggle = async () => {
    const done = card.shortlisted
      ? await run("sl", `/api/backend/candidate/shortlist/by-profile/${card.id}`, "DELETE", undefined, t("me.shortlist.removed"))
      : await run("sl", "/api/backend/candidate/shortlist", "POST", { profile_id: card.id }, t("me.shortlist.added"));
    if (done) onDone();
  };
  return { toggle, busy: busy === "sl", label: card.shortlisted ? t("match.card.removeShortlist") : t("guardian.shortlist.add") };
}

/** The star on a photo: tap to shortlist, tap again to remove. */
function ShortlistStar({ card, onDone }: { card: MemberCard; onDone: () => void }) {
  const { toggle, busy, label } = useShortlist(card, onDone);
  return (
    <button
      type="button"
      aria-label={`${label}: ${card.display_name}`}
      title={label}
      disabled={busy}
      onClick={toggle}
      className={`inline-flex h-11 w-11 items-center justify-center rounded-full shadow-md ring-1 ring-black/5 transition-colors disabled:opacity-60 ${card.shortlisted ? "bg-gold-200 text-maroon-900 [&_path]:fill-current" : "bg-white/95 text-maroon-900 hover:bg-gold-50"}`}
    >
      <Icon name="star" className="h-5 w-5" />
    </button>
  );
}

/** The one main thing to do next with this person. */
function InterestAction({ card, onDone, className = "" }: { card: MemberCard; onDone: () => void; className?: string }) {
  const { t, locale } = useI18n();
  const { run, busy } = useMutation();
  const link = `inline-flex min-h-touch items-center justify-center gap-2 rounded-full px-4 text-center font-semibold leading-tight no-underline hover:no-underline ${className}`;
  if (card.latest_interest_status === "accepted")
    return (
      <Link className={`${link} bg-primary text-primary-fg`} href={localePath(locale, `/candidate/messages`)}>
        <Icon name="chat" className="h-4 w-4" />
        {t("chat.open")}
      </Link>
    );
  if (OPEN_INTEREST(card.latest_interest_status))
    return (
      <Link className={`${link} border border-line bg-rose-50 text-fg dark:bg-accent-soft`} href={localePath(locale, `/candidate/interests`)}>
        {t("match.card.interestStatus", { status: t(`family.status.${card.latest_interest_status}`) })}
      </Link>
    );
  return (
    <Button className={className} loading={busy === "int"} onClick={async () => (await run("int", "/api/backend/candidate/interests", "POST", { profile_id: card.id }, t("me.discover.interestSent"))) && onDone()}>
      <Icon name="heart" className="h-4 w-4" />
      {t("me.discover.sendInterest")}
    </Button>
  );
}

/** Shortlist and interest side by side, for lists and the profile page. */
export function MemberActions({ card, onDone }: { card: MemberCard; onDone: () => void }) {
  const { t } = useI18n();
  const { toggle, busy, label } = useShortlist(card, onDone);
  return (
    <>
      <InterestAction card={card} onDone={onDone} className="flex-[1.3]" />
      <Button variant="secondary" className="flex-1 !px-4" loading={busy} aria-label={label} onClick={toggle}>
        <Icon name="star" className={`h-4 w-4 ${card.shortlisted ? "[&_path]:fill-current" : ""}`} />
        {card.shortlisted ? t("family.card.shortlisted") : t("match.card.shortlist")}
      </Button>
    </>
  );
}

function CardSkeletons() {
  return (
    <div aria-hidden>
      <PhotoCardGrid>
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="aspect-[3/4] rounded-3xl" />
        ))}
      </PhotoCardGrid>
    </div>
  );
}

type Layout = "grid" | "list";

/** Two cards across where there is room for both, one where there isn't. */
export const LIST_GRID = "grid gap-4 [grid-template-columns:repeat(auto-fill,minmax(min(100%,24rem),1fr))]";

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
                corner={<ShortlistStar card={card} onDone={query.reload} />}
                note={note?.(card)}
                actions={<InterestAction card={card} onDone={query.reload} className="w-full" />}
              />
            ))}
          </PhotoCardGrid>
        ) : (
          <div className={LIST_GRID}>
            {cards.map((card) => (
              <MemberCardView
                key={card.id}
                card={card}
                href={localePath(locale, `/candidate/profiles/${card.id}`)}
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
    <div role="group" aria-label={t("match.search.view.label")} className="inline-flex rounded-full border border-line bg-surface p-0.5">
      {(["grid", "list"] as Layout[]).map((v) => (
        <button
          key={v}
          type="button"
          aria-pressed={value === v}
          onClick={() => onChange(v)}
          aria-label={t(`match.search.view.${v}`)}
          title={t(`match.search.view.${v}`)}
          className={`inline-flex h-10 w-11 items-center justify-center rounded-full transition-colors ${value === v ? "bg-primary text-primary-fg" : "text-muted hover:bg-line/40"}`}
        >
          <Icon name={v} className="h-5 w-5" />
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

/** Match lists. "recommended" and "recent" have their own endpoints; the rest are
 * candidate/discover/<list>/. The first few are always in view; the others sit behind "More". */
const MAIN_LISTS = ["recommended", "new", "mutual", "looking_for_me", "with_photo", "nearby", "recent"] as const;
const MORE_LISTS = ["recently_joined", "recently_updated", "abroad", "location", "education", "work", "star"] as const;
type DiscoverTab = (typeof MAIN_LISTS)[number] | (typeof MORE_LISTS)[number];
const LIST_ICONS: Record<DiscoverTab, string> = {
  recommended: "sparkle",
  new: "bell",
  mutual: "heart",
  looking_for_me: "user",
  with_photo: "image",
  nearby: "pin",
  recent: "eye",
  recently_joined: "clock",
  recently_updated: "edit",
  abroad: "discover",
  location: "pin",
  education: "cap",
  work: "briefcase",
  star: "moon",
};
/** Lists that stay empty until the member picks something in partner preferences. */
const NEEDS_PREFERENCE = new Set<DiscoverTab>(["mutual", "location", "education", "work", "star"]);

/** One swipeable row on phones; on wider screens a wrapped row with the rest behind "More". */
function ListPicker({ value, onChange }: { value: DiscoverTab; onChange: (v: DiscoverTab) => void }) {
  const { t } = useI18n();
  const [more, setMore] = useState(false);
  const extra = more || (MORE_LISTS as readonly string[]).includes(value);
  const chip = (key: DiscoverTab, hidden: boolean) => (
    <button
      key={key}
      type="button"
      aria-pressed={value === key}
      onClick={(e) => {
        onChange(key);
        e.currentTarget.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "center" });
      }}
      className={`${hidden ? "inline-flex sm:hidden" : "inline-flex"} min-h-touch shrink-0 items-center gap-2 rounded-full border px-4 text-sm font-semibold transition-colors ${value === key ? "border-rose-700 bg-rose-700 text-white dark:border-gold-200 dark:bg-gold-200 dark:text-maroon-900" : "border-line bg-surface text-fg hover:border-rose-500"}`}
    >
      <Icon name={LIST_ICONS[key]} className="h-4 w-4" />
      {t(`match.discover.tab.${key}`)}
    </button>
  );
  return (
    <div role="group" aria-label={t("match.discover.show")} className="-mx-4 flex gap-2 overflow-x-auto px-4 py-1 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:px-0">
      {MAIN_LISTS.map((key) => chip(key, false))}
      {MORE_LISTS.map((key) => chip(key, !extra))}
      {!extra && (
        <button type="button" aria-expanded={false} onClick={() => setMore(true)} className="hidden min-h-touch items-center rounded-full px-4 text-sm font-semibold text-link sm:inline-flex">
          {t("match.discover.more")}
        </button>
      )}
    </div>
  );
}

/** How many there are, and how to look at them. */
function ResultBar({ total, layout, onLayout, children }: { total?: number; layout: Layout; onLayout: (v: Layout) => void; children?: ReactNode }) {
  const { t } = useI18n();
  return (
    <div className="flex flex-wrap items-center justify-between gap-3" aria-live="polite">
      <p className="font-semibold">{total === undefined ? "\u00a0" : total === 1 ? t("match.search.resultsOne") : t("match.search.results", { count: total })}</p>
      <div className={`flex items-center justify-between gap-2 ${children ? "w-full sm:w-auto" : ""}`}>
        {children}
        <LayoutToggle value={layout} onChange={onLayout} />
      </div>
    </div>
  );
}

interface PanelProps {
  layout: Layout;
  onLayout: (v: Layout) => void;
}

function SectionPanel({ tab, layout, onLayout }: PanelProps & { tab: Exclude<DiscoverTab, "recommended"> }) {
  const { t, locale } = useI18n();
  const path = tab === "recent" ? "/api/backend/candidate/recently-viewed" : `/api/backend/candidate/discover/${tab}`;
  const { query, pager } = usePaged<MemberCard>(path);
  return (
    <>
      <p className="text-muted">{tab === "recent" ? t("me.discover.recentIntro") : t(`match.discover.intro.${tab}`)}</p>
      {(query.data?.length ?? 0) > 0 && <ResultBar total={query.meta?.total} layout={layout} onLayout={onLayout} />}
      <ResultCards query={query} layout={layout} empty={
          <EmptyState media={<EmptyPhoto name="riverside" />} title={tab === "recent" ? t("me.discover.noRecent") : t(`match.discover.empty.${tab}`)}>
            {NEEDS_PREFERENCE.has(tab) && (
              <Link className="mt-3 inline-flex min-h-touch items-center rounded-xl border border-line px-4 font-semibold no-underline" href={localePath(locale, `/candidate/preferences`)}>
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
function EveryoneWhoFits({ layout, onLayout }: PanelProps) {
  const { t, locale } = useI18n();
  const { query, pager } = usePaged<MemberCard>("/api/backend/candidate/search");
  return (
    <div className="space-y-6">
      {(query.data?.length ?? 0) > 0 && (
        <>
          <p className="text-muted">{t("match.discover.everyoneInstead")}</p>
          <ResultBar total={query.meta?.total} layout={layout} onLayout={onLayout} />
        </>
      )}
      <ResultCards
        query={query}
        layout={layout}
        empty={
          <EmptyState media={<EmptyPhoto name="houseboat" />} title={t("me.discover.noRecommendations")}>
            <Link className="mt-1 inline-flex min-h-touch items-center rounded-xl border border-line px-4 font-semibold no-underline" href={localePath(locale, `/candidate/preferences`)}>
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
function RecommendedPanel({ layout, onLayout }: PanelProps) {
  const { t } = useI18n();
  const query = useApiQuery<MemberCard[]>("/api/backend/candidate/recommendations");
  return (
    <>
      {(query.data?.length ?? 0) > 0 && (
        <>
          <p className="text-muted">{t("me.discover.recommendedIntro")}</p>
          <ResultBar total={query.data?.length} layout={layout} onLayout={onLayout} />
        </>
      )}
      <ResultCards query={query} layout={layout} empty={<EveryoneWhoFits layout={layout} onLayout={onLayout} />} />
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
      <PageHeader
        art="matches"
        title={t("me.nav.discover")}
        intro={
          <Link className="mt-1 inline-flex min-h-touch items-center gap-2 rounded-xl bg-primary px-5 font-semibold text-primary-fg no-underline hover:no-underline" href={localePath(locale, `/candidate/search`)}>
            <Icon name="search" className="h-4 w-4" />
            {t("match.discover.searchCta")}
          </Link>
        }
      />
      <DiscoveryGate>
        <ListPicker value={tab} onChange={setTab} />
        <section aria-label={t(`match.discover.tab.${tab}`)} className="space-y-4">
          {tab === "recommended" ? <RecommendedPanel layout={layout} onLayout={setLayout} /> : <SectionPanel key={tab} tab={tab} layout={layout} onLayout={setLayout} />}
        </section>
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
      <form onSubmit={find} className="max-w-md space-y-4">
        <div>
          <FormField label={t("match.search.byIdLabel")} hint={t("match.search.byIdHint")} error={error}>
            <Input value={code} maxLength={16} autoCapitalize="characters" spellCheck={false} onChange={(e) => setCode(e.target.value)} />
          </FormField>
        </div>
        <Button type="submit" className="w-full sm:w-auto" loading={busy}>
          <Icon name="search" className="h-4 w-4" />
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
                    className={`min-h-touch rounded-full px-3 text-sm font-medium ${s.notify ? "bg-gold-200 text-maroon-900" : "border border-line text-muted"}`}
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
  // The form folds away once a search has run, so the people are the first thing on the page.
  const [open, setOpen] = useState(true);
  const [way, setWay] = useState<"details" | "id" | "saved">("details");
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
    setOpen(false);
  }

  // The long form has just gone, so bring the reader (and the keyboard) back to the top of the answer.
  const answer = useRef<HTMLDivElement>(null);
  const searched = useRef(false);
  useEffect(() => {
    if (!searched.current) return;
    searched.current = false;
    answer.current?.focus({ preventScroll: true });
    answer.current?.scrollIntoView({ block: "start" });
  }, [formKey]);
  function search(form: SearchForm) {
    searched.current = true;
    load({ ...form, sort: applied.sort });
  }

  const qs = searchQuery(applied);
  const { query, pager } = usePaged<MemberCard>(ready ? `/api/backend/candidate/search${qs ? `?${qs}` : ""}` : null);
  const total = query.meta?.total;

  return (
    <div className="space-y-6">
      <PageHeader art="search" title={t("match.search.title")} intro={t("match.search.intro")} />
      <DiscoveryGate>
        {editing && (
          <Alert tone="info">
            {t("match.search.editing", { name: editing.name })}{" "}
            <button type="button" className="text-link underline" onClick={() => setEditing(null)}>
              {t("match.search.cancelEdit")}
            </button>
          </Alert>
        )}
        <SegmentedTabs
          idPrefix="th-search"
          label={t("match.search.title")}
          value={way}
          onChange={setWay}
          tabs={[
            { key: "details", label: t("match.search.way.details") },
            { key: "id", label: t("match.search.way.id") },
            { key: "saved", label: saved.data?.length ? t("match.search.way.savedCount", { count: saved.data.length }) : t("match.search.way.saved") },
          ]}
        />
        <div ref={answer} tabIndex={-1} className="scroll-mt-24 focus:outline-none" id={`th-search-panel-${way}`} role="tabpanel" aria-labelledby={`th-search-tab-${way}`}>
          {way === "id" && <ProfileIdLookup />}
          {way === "saved" && (
            <SavedSearches
              query={saved}
              onRun={(s) => {
                setEditing(null);
                load(formFromParams(s.params));
                setWay("details");
              }}
              onEdit={(s) => {
                setEditing(s);
                load(formFromParams(s.params));
                setOpen(true);
                setWay("details");
              }}
            />
          )}
          {way === "details" && !open && (
            <section aria-label={t("guardian.discovery.filters")} className="space-y-3 rounded-3xl border border-line/70 bg-surface p-4 shadow-sm sm:p-5">
              {activeFilterCount(applied) > 0 ? <AppliedFilters form={applied} onChange={load} /> : <p className="text-muted">{t("match.search.noFilters")}</p>}
              <div className="flex flex-wrap gap-2">
                <Button variant="secondary" onClick={() => setOpen(true)}>
                  <Icon name="sliders" className="h-4 w-4" />
                  {t("match.search.change")}
                </Button>
                {activeFilterCount(applied) > 0 && (
                  <Button variant="ghost" onClick={() => setSaving(true)}>
                    {t("match.search.save")}
                  </Button>
                )}
              </div>
            </section>
          )}
          {way === "details" && open && (
            <SearchFilters
              key={formKey}
              initial={current}
              onApply={search}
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
          )}
        </div>

        {way === "details" && (
          <>
            <ResultBar total={total} layout={layout} onLayout={setLayout}>
              <Select
                aria-label={t("match.search.sort")}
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
            </ResultBar>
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
          </>
        )}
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

/** What they filled in, then one quiet line for what they haven't. */
function Facts({ rows }: { rows: [string, ReactNode][] }) {
  const { t } = useI18n();
  const shown = rows.filter(([label]) => label);
  const given = shown.filter(([, value]) => value);
  const missing = shown.filter(([, value]) => !value).map(([label]) => label);
  return (
    <>
      {given.length > 0 && (
        <dl className="grid grid-cols-2 gap-x-6 gap-y-4">
          {given.map(([label, value]) => (
            <div key={label} className={typeof value === "string" && value.length > 40 ? "col-span-2" : ""}>
              <dt className="text-sm text-muted">{label}</dt>
              <dd className="whitespace-pre-line font-medium [overflow-wrap:anywhere]">{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {missing.length > 0 && <p className={`text-sm text-muted ${given.length > 0 ? "mt-4 border-t border-line/70 pt-3" : ""}`}>{t("match.profile.notAdded", { list: missing.join(", ") })}</p>}
    </>
  );
}

function Gallery({ card }: { card: MemberCard }) {
  const { t } = useI18n();
  const photos = card.photo_ids?.length ? card.photo_ids : card.primary_photo_id ? [card.primary_photo_id] : [];
  const [index, setIndex] = useState(0);
  const current = photos[Math.min(index, photos.length - 1)];
  return (
    <div className="space-y-3">
      <div className="relative aspect-square overflow-hidden rounded-[1.75rem] sm:aspect-[4/5] bg-maroon-900">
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

/** Their details next to what this member asked for: a tick, a dash or a cross for each. */
function FitCard({ criteria }: { criteria: Criterion[] }) {
  const { t } = useI18n();
  const matched = criteria.filter((c) => c.status === "match").length;
  const considered = criteria.filter((c) => c.status === "match" || c.status === "no_match").length;
  return (
    <Card title={t("match.profile.fit")} icon="heart" actions={considered > 0 && <Badge tone="gold">{t("match.profile.fitCount", { matched, considered })}</Badge>}>
      <ul className="grid gap-x-8 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
        {criteria.map((c) => (
          <li key={c.key} className="flex items-center gap-3">
            <span
              className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${c.status === "match" ? "bg-success-bg text-success" : c.status === "no_match" ? "bg-gold-50 text-gold-600" : "bg-line/50 text-muted"}`}
            >
              {c.status === "match" || c.status === "no_match" ? <Icon name={c.status === "match" ? "check" : "close"} className="h-4 w-4" /> : <span aria-hidden>–</span>}
            </span>
            <span>
              <span className="block font-medium leading-tight">{t(`match.profile.fitKey.${c.key}`)}</span>
              <span className="text-sm text-muted">{t(`match.profile.fitStatus.${c.status}`)}</span>
            </span>
          </li>
        ))}
      </ul>
      <p className="mt-4 text-sm text-muted">{t("match.profile.fitIntro")}</p>
    </Card>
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
                <div className="space-y-5">
                  <div>
                    <h1 className="text-3xl font-bold tracking-tight">
                      {card.display_name}
                      {card.age ? <span className="font-normal text-muted">, {card.age}</span> : null}
                    </h1>
                    <p className="mt-1 text-sm text-muted">{t("match.card.id", { code: card.profile_code })}</p>
                  </div>
                  <div className="[&_li]:text-base">
                    <FactLines card={card} full />
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {card.verified?.identity && <Badge tone="success">{t("me.card.verified")}</Badge>}
                    {card.verified?.mobile && <Badge tone="info">{t("match.card.mobileVerified")}</Badge>}
                    {card.latest_interest_status && <StatusBadge status={card.latest_interest_status} />}
                  </div>
                  <div className="hidden max-w-lg flex-wrap gap-2 lg:flex">
                    <MemberActions card={card} onDone={query.reload} />
                  </div>
                  <PhotoRequestButton card={card} onDone={query.reload} />
                  {card.about && (
                    <Card title={t("match.profile.about")} icon="notes">
                      <p className="whitespace-pre-line">{card.about}</p>
                    </Card>
                  )}
                </div>
              </div>

              {criteria.length > 0 && <FitCard criteria={criteria} />}

              <div className="grid gap-6 lg:grid-cols-2">
                <Card title={t("match.profile.basic")} icon="user">
                  <Facts
                    rows={[
                      [t("profile.field.marital_status"), card.marital_status ? show("marital_status", card.marital_status) : ""],
                      [t("profile.field.height_cm"), card.height_cm ? show("height_cm", card.height_cm) : ""],
                      [t("profile.field.mother_tongue"), card.mother_tongue?.name ?? ""],
                    ]}
                  />
                </Card>
                <Card title={t("match.profile.career")} icon="briefcase">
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
                <Card title={t("match.profile.location")} icon="pin">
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
                <Card title={t("match.profile.lifestyle")} icon="sparkle">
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
                <Card title={t("match.profile.culture")} icon="flower">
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
                <Card title={t("match.profile.family")} icon="family">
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
                <Card title={t("match.profile.verification")} icon="shield">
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
              {/* Phones: the two things to do stay within reach of the thumb, above the tabs. */}
              <div className="sticky bottom-24 z-20 flex gap-2 rounded-full border border-line/70 bg-surface/95 p-2 shadow-xl backdrop-blur lg:hidden">
                <MemberActions card={card} onDone={query.reload} />
              </div>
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
      <PageHeader art="views" title={t("match.views.title")} intro={t("match.views.intro")} />
      <DiscoveryGate>
        {hidden ? (
          <Alert tone="info" title={t("match.views.hiddenTitle")}>
            {t("match.views.hiddenBody")}{" "}
            <Link className="text-link" href={localePath(locale, `/candidate/privacy`)}>
              {t("me.nav.privacy")}
            </Link>
          </Alert>
        ) : (
          <>
            {(query.data?.length ?? 0) > 0 && <ResultBar total={query.meta?.total} layout={layout} onLayout={setLayout} />}
            <ResultCards
              query={query}
              layout={layout}
              empty={<EmptyState media={<EmptyPhoto name="veranda" />} title={t("match.views.empty")} />}
              note={(c) => c.viewed_at && <span className="block text-sm text-muted">{t("match.views.viewedAt", { date: fmtDate(c.viewed_at, locale) })}</span>}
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
