"use client";

import {
  Alert,
  AppShell,
  Badge,
  Button,
  Card,
  Checkbox,
  LoadingBlock,
  Modal,
  SignOutButton,
  api,
  useApiQuery,
  useErrorMessage,
  useI18n,
  FormField,
  Icon,
  SegmentedTabs,
  Textarea,
} from "@thudakkam/shared/components";
import type { Me } from "@thudakkam/shared/lib/types";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { type ReactNode, useEffect, useState } from "react";

import { ChangeHistory, MaintenanceBanner, MemberCardView, ReportButton, NotificationSettings, Notifications, QueryView, StatusBadge, fmtDate, useDisplayValue, useMutation, usePaged } from "./common";
import type { Activity, CandidateInvitation, CandidateLink, ChangeSuggestion, FamilyNote, Interest, MatchSuggestion, Scope } from "./types";
import { EDITABLE_SECTIONS, SCOPES, SCOPE_REQUIRES } from "./types";
import { LIST_GRID } from "../candidate/matchmaking";
import { NotesList } from "./workspace";
import { localePath } from "@thudakkam/shared/i18n";

import { EmptyPhoto } from "@/components/couple-photo";
import { PageHeader } from "@/components/page-header";

/** `signingUp`: the profile hasn't been sent yet, so the member finishes the sign-up pages before
 * seeing the rest of the site. Family invitations stay reachable, because their links come by email. */
export function CandidateShell({ me, signingUp = false, children }: { me: Me; signingUp?: boolean; children: ReactNode }) {
  const { t, locale } = useI18n();
  const base = localePath(locale, `/candidate`);
  const pathname = usePathname() ?? "";
  const router = useRouter();
  const onSignUpPages = pathname.startsWith(`${base}/onboarding`);
  const mustFinish = signingUp && !onSignUpPages && !pathname.startsWith(`${base}/family`);
  useEffect(() => {
    if (mustFinish) router.replace(`${base}/onboarding`);
  }, [mustFinish, router, base]);
  const family = t("nav.group.family");
  const account = t("nav.group.account");
  // The everyday pages, in the order people need them. Everything else is under "More".
  const nav = [
    { href: `${base}/home`, label: t("home.nav"), icon: "home" },
    { href: `${base}/discover`, label: t("me.nav.discover"), icon: "discover" },
    { href: `${base}/search`, label: t("match.nav.search"), icon: "search" },
    { href: `${base}/interests`, label: t("candidate.nav.interests"), icon: "heart" },
    { href: `${base}/messages`, label: t("chat.title"), icon: "chat" },
    { href: `${base}/shortlist`, label: t("me.nav.shortlist"), icon: "star" },
    { href: `${base}/profile`, label: t("me.nav.profile"), icon: "user" },
    { href: `${base}/preferences`, label: t("me.nav.preferences"), icon: "sliders" },
  ];
  const mine = t("nav.group.profile");
  const moreNav = [
    { href: `${base}/photos`, label: t("me.nav.photos"), icon: "image", group: mine },
    { href: `${base}/privacy`, label: t("me.nav.privacy"), icon: "lock", group: mine },
    { href: `${base}/verification`, label: t("safety.nav.verification"), icon: "shield", group: mine },
    { href: `${base}/connections`, label: t("me.nav.connections"), icon: "link", group: mine },
    { href: `${base}/profile-views`, label: t("match.nav.views"), icon: "user", group: mine },
    { href: `${base}/history`, label: t("candidate.nav.history"), icon: "clock", group: mine },
    { href: `${base}/family`, label: t("candidate.nav.family"), icon: "family", group: family },
    { href: `${base}/family/suggestions`, label: t("candidate.nav.suggestions"), icon: "sparkle", group: family },
    { href: `${base}/family/notes`, label: t("candidate.nav.notes"), icon: "notes", group: family },
    { href: `${base}/brokers`, label: t("candidate.nav.brokers"), icon: "briefcase", group: family },
    { href: localePath(locale, `/account`), label: t("candidate.nav.account"), icon: "settings", group: account },
    { href: `${base}/notifications`, label: t("candidate.nav.notifications"), icon: "bell", group: account },
    { href: `${base}/subscription`, label: t("billing.nav"), icon: "card", group: account },
    { href: localePath(locale, `/support`), label: t("safety.nav.support"), icon: "help", group: account },
    { href: `${base}/assist`, label: t("match.nav.assist"), icon: "sparkle", group: account },
    { href: `${base}/success-story`, label: t("match.nav.story"), icon: "heart", group: account },
  ];
  const tabs = [
    { href: `${base}/home`, label: t("nav.tab.home"), icon: "home" },
    { href: `${base}/discover`, label: t("nav.tab.discover"), icon: "discover" },
    { href: `${base}/interests`, label: t("nav.tab.interests"), icon: "heart" },
    { href: `${base}/messages`, label: t("nav.tab.messages"), icon: "chat" },
    { href: `${base}/profile`, label: t("nav.tab.profile"), icon: "user" },
  ];
  if (mustFinish || (signingUp && onSignUpPages)) {
    return (
      <AppShell logoHref={`${base}/onboarding`} userName={me.full_name} topActions={<SignOutButton variant="inverse" />}>
        <MaintenanceBanner />
        <div className="mx-auto max-w-3xl xl:max-w-5xl">{mustFinish ? <LoadingBlock /> : children}</div>
      </AppShell>
    );
  }
  return (
    <AppShell logoHref={`${base}/home`} logoSubtitle={t("candidate.workspace")} nav={nav} moreNav={moreNav} tabs={tabs} userName={me.full_name} topActions={<SignOutButton variant="inverse" />}>
      <MaintenanceBanner />
      {children}
    </AppShell>
  );
}

/* ------------------------------------------------------------------ invitations */

function InvitationRow({ inv, token, onDone }: { inv: CandidateInvitation; token?: string; onDone: (accepted: CandidateLink | null) => void }) {
  const { t, locale } = useI18n();
  const { run, busy } = useMutation();
  return (
    <li className="space-y-3 rounded-md border border-line bg-surface p-4">
      <p className="font-medium">{t("candidate.invitations.from", { name: inv.guardian_name, relationship: t(`family.relationship.${inv.relationship_type}`) })}</p>
      {inv.message && <p className="whitespace-pre-line text-sm italic text-muted">“{inv.message}”</p>}
      <p className="text-sm text-muted">{t("guardian.invitations.expires", { date: fmtDate(inv.expires_at, locale) })}</p>
      <Alert tone="info">{t("candidate.invitations.acceptExplain")}</Alert>
      <div className="flex flex-wrap gap-2">
        <Button
          loading={busy === "accept"}
          onClick={async () => {
            const r = await run("accept", `/api/backend/candidate/family/invitations/${inv.id}/accept`, "POST", { token: token ?? "" }, t("candidate.invitations.accepted"));
            if (r) onDone(r.data as CandidateLink);
          }}
        >
          {t("candidate.invitations.accept")}
        </Button>
        <Button
          variant="secondary"
          loading={busy === "reject"}
          onClick={async () => (await run("reject", `/api/backend/candidate/family/invitations/${inv.id}/reject`, "POST", { token: token ?? "" }, t("candidate.invitations.rejected"))) && onDone(null)}
        >
          {t("candidate.invitations.reject")}
        </Button>
      </div>
    </li>
  );
}

/* ------------------------------------------------------------------ permission editor */

type Grants = Record<string, string[]>; // scope -> sections (edit_profile only)

function grantsOf(link: CandidateLink): Grants {
  return Object.fromEntries(link.scopes.map((s) => [s.scope, s.fields ?? []]));
}

/** Toggling keeps dependencies consistent: granting a scope also grants what it needs;
 * removing a scope removes the scopes that depend on it. The backend enforces the same rule. */
function toggleScope(grants: Grants, scope: Scope, on: boolean): Grants {
  const next = { ...grants };
  if (on) {
    next[scope] = scope === "edit_profile" ? [...EDITABLE_SECTIONS] : [];
    const needs = SCOPE_REQUIRES[scope];
    if (needs && !(needs in next)) next[needs] = [];
  } else {
    delete next[scope];
    for (const [child, parent] of Object.entries(SCOPE_REQUIRES)) if (parent === scope) delete next[child];
  }
  return next;
}

function PermissionEditor({ link, onSaved }: { link: CandidateLink; onSaved: (link: CandidateLink) => void }) {
  const { t } = useI18n();
  const { run, busy } = useMutation();
  const [grants, setGrants] = useState<Grants>(() => grantsOf(link));
  useEffect(() => setGrants(grantsOf(link)), [link]);
  const dirty = JSON.stringify(grants) !== JSON.stringify(grantsOf(link));
  const noSections = grants.edit_profile !== undefined && grants.edit_profile.length === 0;

  async function save() {
    const body = { grants: Object.entries(grants).map(([scope, fields]) => ({ scope, fields: scope === "edit_profile" ? fields : [] })) };
    const r = await run("save", `/api/backend/candidate/family/guardians/${link.id}/permissions`, "PUT", body, t("candidate.permissions.saved"));
    if (r) onSaved(r.data as CandidateLink);
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted">{t("candidate.permissions.explain")}</p>
      <ul className="divide-y divide-line">
        {SCOPES.map((scope) => {
          const needs = SCOPE_REQUIRES[scope];
          return (
            <li key={scope} className="py-3">
              <Checkbox
                label={<span className="font-medium">{t(`scopes.${scope}.title`)}</span>}
                hint={
                  <>
                    {t(`scopes.${scope}.description`)}
                    {needs && <span className="block">{t("candidate.permissions.requires", { scope: t(`scopes.${needs}.title`) })}</span>}
                  </>
                }
                checked={scope in grants}
                onChange={(e) => setGrants(toggleScope(grants, scope, e.target.checked))}
              />
              {scope === "edit_profile" && scope in grants && (
                <fieldset className="ml-8 mt-2">
                  <legend className="mb-1 text-sm font-medium">{t("candidate.permissions.sections")}</legend>
                  <div className="grid gap-1 sm:grid-cols-2">
                    {EDITABLE_SECTIONS.map((section) => (
                      <Checkbox
                        key={section}
                        label={t(`profile.section.${section}`)}
                        checked={(grants.edit_profile ?? []).includes(section)}
                        onChange={(e) => {
                          const current = grants.edit_profile ?? [];
                          const fields = e.target.checked ? [...current, section] : current.filter((f) => f !== section);
                          setGrants({ ...grants, edit_profile: fields });
                        }}
                      />
                    ))}
                  </div>
                  <p className="mt-1 text-xs text-muted">{t("candidate.permissions.identityNote")}</p>
                </fieldset>
              )}
            </li>
          );
        })}
      </ul>
      <div className="flex flex-wrap gap-2">
        <Button onClick={save} disabled={!dirty || noSections} loading={busy === "save"}>
          {t("candidate.permissions.save")}
        </Button>
        {dirty && (
          <Button variant="ghost" onClick={() => setGrants(grantsOf(link))}>
            {t("common.cancel")}
          </Button>
        )}
      </div>
      {noSections && <p className="text-sm text-danger">{t("candidate.permissions.chooseSection")}</p>}
    </div>
  );
}

function GuardianCard({ link, onChanged }: { link: CandidateLink; onChanged: () => void }) {
  const { t, locale } = useI18n();
  const { run, busy } = useMutation();
  const [current, setCurrent] = useState(link);
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState(false);
  useEffect(() => setCurrent(link), [link]);
  return (
    <Card
      title={current.guardian.full_name}
      actions={
        current.status === "active" ? (
          <Button variant="secondary" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
            {open ? t("candidate.permissions.close") : t("candidate.permissions.manage")}
          </Button>
        ) : (
          <StatusBadge status={current.status} />
        )
      }
    >
      <p className="text-sm text-muted">
        {t(`family.relationship.${current.relationship_type}`)} · {t("guardian.candidates.linkedOn", { date: fmtDate(current.linked_at, locale) })}
      </p>
      {current.scopes.length === 0 ? (
        <Alert tone="warning">{t("candidate.permissions.noneYet")}</Alert>
      ) : (
        <ul className="mt-2 flex flex-wrap gap-2">
          {current.scopes.map((s) => (
            <li key={s.scope}>
              <Badge tone="gold">{t(`scopes.${s.scope}.title`)}</Badge>
            </li>
          ))}
        </ul>
      )}
      {open && current.status === "active" && (
        <div className="mt-4 space-y-6 border-t border-line pt-4">
          <PermissionEditor link={current} onSaved={(l) => { setCurrent(l); onChanged(); }} />
          <div className="rounded-md border border-danger/30 p-4">
            <p className="font-medium">{t("candidate.revoke.title")}</p>
            <p className="mb-3 text-sm text-muted">{t("candidate.revoke.body")}</p>
            <Button variant="secondary" onClick={() => setConfirm(true)}>
              {t("candidate.revoke.button")}
            </Button>
          </div>
        </div>
      )}
      <Modal
        open={confirm}
        title={t("candidate.revoke.title")}
        onClose={() => setConfirm(false)}
        footer={
          <Button
            loading={busy === "revoke"}
            onClick={async () => {
              if (await run("revoke", `/api/backend/candidate/family/guardians/${current.id}/revoke`, "POST", {}, t("candidate.revoke.done"))) {
                setConfirm(false);
                onChanged();
              }
            }}
          >
            {t("candidate.revoke.confirm")}
          </Button>
        }
      >
        <p>{t("candidate.revoke.confirmBody", { name: current.guardian.full_name })}</p>
      </Modal>
    </Card>
  );
}

function ActivityLog() {
  const { t, locale } = useI18n();
  const { query, pager } = usePaged<Activity>("/api/backend/candidate/family/activity");
  return (
    <Card title={t("candidate.activity.title")}>
      <p className="mb-3 text-sm text-muted">{t("candidate.activity.explain")}</p>
      <QueryView query={query} empty={(d) => d.length === 0}>
        {(rows) => (
          <ol className="space-y-2">
            {rows.map((a) => {
              const key = `candidate.activity.action.${a.action}`;
              const label = t(key);
              return (
                <li key={a.id} className="text-sm">
                  <span className="font-medium">{a.guardian}</span> — {label === key ? a.action : label}
                  {Array.isArray(a.details?.fields) && `: ${(a.details.fields as string[]).map((f) => t(`profile.field.${f}`)).join(", ")}`}
                  {typeof a.details?.profile_code === "string" && ` (${a.details.profile_code})`}
                  <span className="text-muted"> · {fmtDate(a.created_at, locale)}</span>
                </li>
              );
            })}
          </ol>
        )}
      </QueryView>
      <div className="mt-3">{pager}</div>
    </Card>
  );
}

export function FamilyPage() {
  const { t } = useI18n();
  const invitations = useApiQuery<CandidateInvitation[]>("/api/backend/candidate/family/invitations");
  const [includeEnded, setIncludeEnded] = useState(false);
  const guardians = useApiQuery<{ guardians: CandidateLink[] }>(`/api/backend/candidate/family/guardians${includeEnded ? "?include_ended=1" : ""}`);
  return (
    <div className="space-y-6">
      <PageHeader art="family" title={t("candidate.nav.family")} intro={t("candidate.family.intro")} />
      <Card title={t("candidate.invitations.title")}>
        <QueryView query={invitations} empty={(d) => d.length === 0}>
          {(rows) => (
            <ul className="space-y-3">
              {rows.map((inv) => (
                <InvitationRow key={inv.id} inv={inv} onDone={() => { invitations.reload(); guardians.reload(); }} />
              ))}
            </ul>
          )}
        </QueryView>
        <p className="mt-3 text-sm text-muted">{t("candidate.invitations.verifiedOnly")}</p>
      </Card>
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-xl font-semibold">{t("candidate.family.guardians")}</h2>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={includeEnded} onChange={(e) => setIncludeEnded(e.target.checked)} className="h-5 w-5" />
            {t("guardian.candidates.showEnded")}
          </label>
        </div>
        <QueryView query={guardians} empty={(d) => d.guardians.length === 0}>
          {(data) => (
            <div className="space-y-4">
              {data.guardians.map((g) => (
                <GuardianCard key={g.id} link={g} onChanged={guardians.reload} />
              ))}
            </div>
          )}
        </QueryView>
      </section>
      <ActivityLog />
    </div>
  );
}

/* ------------------------------------------------------------------ suggestions */

export function SuggestionsPage() {
  const { t, locale } = useI18n();
  const show = useDisplayValue();
  const changes = usePaged<ChangeSuggestion>("/api/backend/candidate/family/suggestions?status=pending");
  const matches = usePaged<MatchSuggestion>("/api/backend/candidate/family/match-suggestions");
  const { run, busy } = useMutation();
  return (
    <div className="space-y-6">
      <PageHeader art="family" title={t("candidate.nav.suggestions")} />
      <Card title={t("candidate.suggestions.profileTitle")}>
        <p className="mb-3 text-sm text-muted">{t("candidate.suggestions.profileExplain")}</p>
        <QueryView query={changes.query} empty={(d) => d.length === 0}>
          {(rows) => (
            <ul className="space-y-3">
              {rows.map((s) => (
                <li key={s.id} className="space-y-2 rounded-md border border-line bg-surface p-4">
                  <p className="text-sm text-muted">
                    {t("candidate.suggestions.from", { name: s.suggested_by })} · {fmtDate(s.created_at, locale)}
                  </p>
                  <dl className="space-y-1">
                    {Object.entries(s.changes).map(([field, value]) => (
                      <div key={field} className="flex flex-wrap gap-2">
                        <dt className="font-medium">{t(`profile.field.${field}`)}:</dt>
                        <dd>{show(field, value)}</dd>
                      </div>
                    ))}
                  </dl>
                  {s.note && <p className="text-sm italic text-muted">“{s.note}”</p>}
                  <div className="flex flex-wrap gap-2">
                    <Button loading={busy === `a-${s.id}`} onClick={async () => { await run(`a-${s.id}`, `/api/backend/candidate/family/suggestions/${s.id}/accept`, "POST", {}, t("candidate.suggestions.accepted")); changes.query.reload(); }}>
                      {t("candidate.suggestions.accept")}
                    </Button>
                    <Button variant="secondary" loading={busy === `r-${s.id}`} onClick={async () => (await run(`r-${s.id}`, `/api/backend/candidate/family/suggestions/${s.id}/reject`, "POST", {})) && changes.query.reload()}>
                      {t("candidate.suggestions.reject")}
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </QueryView>
        <div className="mt-3">{changes.pager}</div>
      </Card>
      <Card title={t("candidate.suggestions.matchTitle")}>
        <p className="mb-3 text-sm text-muted">{t("candidate.suggestions.matchExplain")}</p>
        <QueryView query={matches.query} empty={(d) => d.length === 0}>
          {(rows) => (
            <div className="grid gap-4 lg:grid-cols-2">
              {rows.map((s) => (
                <MemberCardView
                  key={s.id}
                  card={s.profile}
                  actions={
                    s.status === "pending" ? (
                      <>
                        <Button loading={busy === `ap-${s.id}`} onClick={async () => (await run(`ap-${s.id}`, `/api/backend/candidate/family/match-suggestions/${s.id}/approve`, "POST", {}, t("candidate.suggestions.approved"))) && matches.query.reload()}>
                          {t("candidate.suggestions.approve")}
                        </Button>
                        <Button variant="secondary" loading={busy === `d-${s.id}`} onClick={async () => (await run(`d-${s.id}`, `/api/backend/candidate/family/match-suggestions/${s.id}/dismiss`, "POST", {})) && matches.query.reload()}>
                          {t("candidate.suggestions.dismiss")}
                        </Button>
                      </>
                    ) : (
                      <span className="flex items-center gap-2 text-sm text-muted">
                        <StatusBadge status={s.status} /> {s.interest_status && <StatusBadge status={s.interest_status} />}
                      </span>
                    )
                  }
                  footer={
                    <p className="mt-2 text-sm text-muted">
                      {t("candidate.suggestions.from", { name: s.suggested_by })}
                      {s.note && <span className="block italic">“{s.note}”</span>}
                    </p>
                  }
                />
              ))}
            </div>
          )}
        </QueryView>
        <div className="mt-3">{matches.pager}</div>
      </Card>
    </div>
  );
}

/* ------------------------------------------------------------------ interests */

const BOXES = ["received", "sent", "awaiting"] as const;

export function InterestsPage() {
  const { t, locale } = useI18n();
  const [box, setBox] = useState<(typeof BOXES)[number]>("received");
  const { query, pager } = usePaged<Interest>(`/api/backend/candidate/interests?box=${box}`);
  const { run, busy } = useMutation();
  const act = (id: string, action: string, msg?: string) => async () => (await run(`${action}-${id}`, `/api/backend/candidate/interests/${id}/${action}`, "POST", {}, msg)) && query.reload();
  return (
    <div className="space-y-6">
      <PageHeader art="interests" title={t("candidate.nav.interests")} />
      <SegmentedTabs idPrefix="th-interests" label={t("candidate.nav.interests")} value={box} onChange={setBox} tabs={BOXES.map((b) => ({ key: b, label: t(`candidate.interests.box_${b}`) }))} />
      <div id={`th-interests-panel-${box}`} role="tabpanel" aria-labelledby={`th-interests-tab-${box}`} className="space-y-4">
        <p className="text-muted">{t(`candidate.interests.explain_${box}`)}</p>
        <QueryView query={query} empty={(d) => d.length === 0} emptyMedia={<EmptyPhoto name="mandapam" />}>
          {(rows) => (
            <div className={LIST_GRID}>
              {rows.map((i) => (
                <MemberCardView
                  key={i.id}
                  card={i.profile}
                  href={localePath(locale, `/candidate/profiles/${i.profile.id}`)}
                  status={
                    <>
                      <StatusBadge status={box === "received" && i.status === "sent" ? "received" : i.status} />
                      {i.prepared_by_family && <Badge tone="gold">{t("guardian.interests.preparedByFamily")}</Badge>}
                    </>
                  }
                  actions={
                    <>
                      {i.status === "awaiting_candidate" && (
                        <>
                          <Button className="flex-1" loading={busy === `approve-${i.id}`} onClick={act(i.id, "approve", t("candidate.interests.approved"))}>
                            <Icon name="check" className="h-4 w-4" />
                            {t("candidate.interests.approve")}
                          </Button>
                          <Button className="flex-1" variant="secondary" loading={busy === `discard-${i.id}`} onClick={act(i.id, "discard")}>
                            {t("candidate.interests.discard")}
                          </Button>
                        </>
                      )}
                      {i.direction === "received" && i.status === "sent" && (
                        <>
                          <Button className="flex-1" loading={busy === `accept-${i.id}`} onClick={act(i.id, "accept", t("candidate.interests.acceptedMsg"))}>
                            <Icon name="check" className="h-4 w-4" />
                            {t("candidate.interests.accept")}
                          </Button>
                          <Button className="flex-1" variant="secondary" loading={busy === `decline-${i.id}`} onClick={act(i.id, "decline")}>
                            {t("candidate.interests.decline")}
                          </Button>
                        </>
                      )}
                      {i.status === "accepted" && (
                        <Link className="inline-flex min-h-touch flex-1 items-center justify-center gap-2 rounded-full bg-primary px-5 font-semibold text-primary-fg no-underline hover:no-underline" href={localePath(locale, `/candidate/messages`)}>
                          <Icon name="chat" className="h-4 w-4" />
                          {t("chat.open")}
                        </Link>
                      )}
                      <span className="flex w-full flex-wrap items-center justify-between gap-2 text-sm text-muted">
                        {fmtDate(i.sent_at ?? i.created_at, locale)}
                        <span className="flex">
                          {i.direction === "sent" && i.status === "sent" && (
                            <Button variant="ghost" loading={busy === `withdraw-${i.id}`} onClick={act(i.id, "withdraw")}>
                              {t("guardian.withdraw")}
                            </Button>
                          )}
                          <ReportButton profileId={i.profile.id} name={i.profile.display_name} />
                        </span>
                      </span>
                    </>
                  }
                />
              ))}
            </div>
          )}
        </QueryView>
      </div>
      {pager}
      <p className="text-sm text-muted">{t("candidate.interests.chatNote")}</p>
    </div>
  );
}

/* ------------------------------------------------------------------ notes / history */

export function NotesPage() {
  const { t, locale } = useI18n();
  const { query, pager } = usePaged<FamilyNote>("/api/backend/candidate/family/notes");
  const { run, busy } = useMutation();
  const [body, setBody] = useState("");
  return (
    <div className="space-y-6">
      <PageHeader art="history" title={t("candidate.nav.notes")} />
      <Card title={t("guardian.family.add")}>
        <form
          className="space-y-3"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await run("note", "/api/backend/candidate/family/notes", "POST", { body })) {
              setBody("");
              query.reload();
            }
          }}
        >
          <p className="text-sm text-muted">{t("candidate.notes.explain")}</p>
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

export function HistoryPage() {
  const { t } = useI18n();
  return (
    <div className="space-y-6">
      <PageHeader art="history" title={t("candidate.nav.history")} intro={t("candidate.history.explain")} />
      <ChangeHistory endpoint="/api/backend/candidate/profile/history" />
    </div>
  );
}

/* ------------------------------------------------------------------ invitation link landing */

export function InvitationLanding({ token, me }: { token: string; me: Me }) {
  const { t, locale } = useI18n();
  const router = useRouter();
  const errorMessage = useErrorMessage();
  const [state, setState] = useState<{ inv?: CandidateInvitation; error?: string; loading: boolean }>({ loading: true });
  const isCandidate = me.roles.includes("candidate");

  useEffect(() => {
    if (!token || !isCandidate) {
      setState({ loading: false });
      return;
    }
    // Remove the secret token from the address bar and history once read.
    window.history.replaceState(null, "", window.location.pathname);
    api<CandidateInvitation>("/api/backend/candidate/family/invitations/resolve", { method: "POST", body: { token }, locale })
      .then((r) => setState({ inv: r.data, loading: false }))
      .catch((e: unknown) => setState({ error: errorMessage(e), loading: false }));
  }, [token, isCandidate, locale, errorMessage]);

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <h1 className="text-2xl font-semibold">{t("candidate.invitations.landingTitle")}</h1>
      {!isCandidate ? (
        <Alert tone="warning">{t("candidate.invitations.notCandidate")}</Alert>
      ) : state.loading ? (
        <p className="text-muted">{t("common.loading")}</p>
      ) : state.inv ? (
        <ul>
          <InvitationRow inv={state.inv} token={token} onDone={() => router.push(localePath(locale, `/candidate/family`))} />
        </ul>
      ) : (
        <Alert tone="danger">{state.error ?? t("errors.invitation_invalid")}</Alert>
      )}
      <Link href={localePath(locale, `/candidate/family`)} className="text-link">
        {t("candidate.nav.family")}
      </Link>
    </div>
  );
}

export function CandidateNotifications() {
  const { t } = useI18n();
  return (
    <div className="space-y-6">
      <PageHeader art="notifications" title={t("candidate.nav.notifications")} />
      <Notifications endpoint="/api/backend/notifications" title={t("candidate.nav.notifications")} settingsHref="#notification-settings" />
      <div id="notification-settings">
        <NotificationSettings />
      </div>
    </div>
  );
}
