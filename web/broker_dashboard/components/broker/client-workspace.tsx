"use client";

import { Alert, Badge, Button, Card, FormField, Modal, Textarea, useApiQuery, useI18n } from "@thudakkam/shared/components";
import {
  BackLink,
  EMPTY_SEARCH,
  MemberCardView,
  ProfileSections,
  QueryView,
  ReportButton,
  SearchFilters,
  type SearchForm,
  SectionForm,
  StatusBadge,
  fmtDate,
  searchQuery,
  useMutation,
  usePaged,
} from "@thudakkam/shared/profile";
import type { MemberCard, ProfileData } from "@thudakkam/shared/profile";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { PageTitle } from "./shell";
import type { BrokerClient, BrokerScope, InterestStatus, Suggestion } from "./types";
import { localePath } from "@thudakkam/shared/i18n";

/** Each tab needs one candidate-granted permission. The backend re-checks it on every request. */
const TABS: { key: string; scope?: BrokerScope }[] = [
  { key: "overview" },
  { key: "profile", scope: "view_profile" },
  { key: "discovery", scope: "suggest_matches" },
  { key: "suggestions", scope: "suggest_matches" },
  { key: "interests", scope: "view_interest_status" },
];

const PROFILE_SECTIONS = ["identity", "personal", "religion", "location", "education_career", "about", "family", "horoscope"];

export function ClientWorkspace({ clientId, initialTab }: { clientId: string; initialTab: string }) {
  const { t, locale } = useI18n();
  const query = useApiQuery<BrokerClient>(`/api/backend/brokers/clients/${clientId}`);
  const [tab, setTab] = useState(TABS.some((x) => x.key === initialTab) ? initialTab : "overview");
  const base = `/api/backend/brokers/clients/${clientId}`;

  function select(key: string) {
    setTab(key);
    window.history.replaceState(null, "", `?tab=${key}`);
  }

  return (
    <div className="space-y-6">
      <BackLink href={localePath(locale, `/dashboard/clients`)}>{t("broker.nav.clients")}</BackLink>
      <QueryView query={query}>
        {(client) => {
          const granted = new Set(client.scopes.map((s) => s.scope));
          const current = TABS.find((x) => x.key === tab)!;
          const allowed = !current.scope || granted.has(current.scope);
          return (
            <>
              <PageTitle intro={`${client.candidate.display_name} · ${client.candidate.profile_code}`}>{client.client_label}</PageTitle>
              <div role="tablist" aria-label={t("broker.client.workspace")} className="relative -mx-1 flex gap-1 overflow-x-auto border-b border-line pb-px">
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
                      {t(`broker.tab.${x.key}`)}
                      {locked && <span className="sr-only"> ({t("guardian.locked")})</span>}
                      {locked && <span aria-hidden> 🔒</span>}
                    </button>
                  );
                })}
              </div>
              <div role="tabpanel">
                {!allowed ? (
                  <Alert tone="warning" title={t("guardian.lockedTitle")}>
                    {t("broker.client.lockedBody", { scope: t(`brokerScopes.${current.scope}.title`) })}
                  </Alert>
                ) : tab === "overview" ? (
                  <OverviewTab client={client} base={base} />
                ) : tab === "profile" ? (
                  <ProfileTab base={base} />
                ) : tab === "discovery" ? (
                  <DiscoveryTab base={base} canSubmit={granted.has("send_interest")} />
                ) : tab === "suggestions" ? (
                  <SuggestionsTab base={base} />
                ) : (
                  <InterestsTab base={base} canSubmit={granted.has("send_interest")} />
                )}
              </div>
            </>
          );
        }}
      </QueryView>
    </div>
  );
}

function OverviewTab({ client, base }: { client: BrokerClient; base: string }) {
  const { t, locale } = useI18n();
  const router = useRouter();
  const { run, busy } = useMutation();
  const [ending, setEnding] = useState(false);
  return (
    <div className="space-y-4">
      <Alert tone="info">{t("broker.client.ownership")}</Alert>
      <Card title={t("broker.client.summary")}>
        <dl className="grid gap-3 sm:grid-cols-3">
          <div>
            <dt className="text-sm text-muted">{t("broker.clients.linked")}</dt>
            <dd>{fmtDate(client.linked_at, locale)}</dd>
          </div>
          <div>
            <dt className="text-sm text-muted">{t("broker.client.profileStatus")}</dt>
            <dd>
              <StatusBadge status={client.candidate.profile_status} />
            </dd>
          </div>
          <div>
            <dt className="text-sm text-muted">{t("broker.client.completeness")}</dt>
            <dd>{client.candidate.completeness}%</dd>
          </div>
        </dl>
      </Card>
      <Card title={t("broker.client.permissions")}>
        {client.scopes.length === 0 ? (
          <p className="text-muted">{t("broker.client.noScopes")}</p>
        ) : (
          <ul className="space-y-2">
            {client.scopes.map((s) => (
              <li key={s.scope}>
                <p className="font-medium">{t(`brokerScopes.${s.scope}.title`)}</p>
                <p className="text-sm text-muted">
                  {t("broker.client.grantedOn", { date: fmtDate(s.granted_at, locale) })}
                  {s.scope === "edit_profile" && s.fields.length > 0 && ` · ${s.fields.map((f) => t(`profile.section.${f}`)).join(", ")}`}
                </p>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-3 text-sm text-muted">{t("broker.client.permissionsNote")}</p>
      </Card>
      {client.contact && (
        <Card title={t("broker.client.contact")}>
          <dl className="grid gap-3 sm:grid-cols-2">
            <div>
              <dt className="text-sm text-muted">{t("account.phone")}</dt>
              <dd className="tabular-nums">{client.contact.phone || "—"}</dd>
            </div>
            <div>
              <dt className="text-sm text-muted">{t("auth.email")}</dt>
              <dd>{client.contact.email || "—"}</dd>
            </div>
          </dl>
        </Card>
      )}
      {client.activity && client.activity.length > 0 && (
        <Card title={t("broker.client.recentActivity")}>
          <ul className="divide-y divide-line">
            {client.activity.map((a, i) => (
              <li key={`${a.action}-${i}`} className="flex flex-wrap justify-between gap-2 py-2 text-sm">
                <span>{t(`brokerActivity.${a.action}`)}</span>
                <span className="text-muted">{fmtDate(a.created_at, locale)}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <div>
        <Button variant="ghost" onClick={() => setEnding(true)}>
          {t("broker.client.end")}
        </Button>
      </div>
      <Modal
        open={ending}
        title={t("broker.client.endTitle")}
        onClose={() => setEnding(false)}
        footer={
          <Button
            variant="danger"
            loading={busy === "end"}
            onClick={async () => {
              if (await run("end", `${base}/end`, "POST")) router.push(localePath(locale, `/dashboard/clients`));
            }}
          >
            {t("broker.client.end")}
          </Button>
        }
      >
        <p>{t("broker.client.endBody", { label: client.client_label })}</p>
      </Modal>
    </div>
  );
}

function ProfileTab({ base }: { base: string }) {
  const { t } = useI18n();
  const query = useApiQuery<ProfileData>(`${base}/profile`);
  const { run, busy } = useMutation();
  const [editing, setEditing] = useState<string | null>(null);
  return (
    <QueryView query={query}>
      {(profile) => {
        const editable = new Set(profile.editable_sections ?? []);
        return (
          <div className="space-y-4">
            <Alert tone="info">{editable.size > 0 ? t("broker.profile.editExplain") : t("broker.profile.viewOnly")}</Alert>
            <ProfileSections
              profile={profile}
              sections={PROFILE_SECTIONS}
              editing={editing}
              actions={(section) =>
                editable.has(section) ? (
                  <Button variant="secondary" onClick={() => setEditing(section)}>
                    {t("common.edit")}
                  </Button>
                ) : null
              }
              renderForm={(section) => (
                <SectionForm
                  key={`${section}-${profile.version}`}
                  section={section}
                  profile={profile}
                  mode="edit"
                  busy={busy === "save"}
                  onCancel={() => setEditing(null)}
                  onSubmit={async (changes) => {
                    const ok = await run("save", `${base}/profile`, "PATCH", { ...changes, version: profile.version }, t("broker.profile.saved"));
                    if (ok) setEditing(null);
                    query.reload();
                  }}
                />
              )}
            />
          </div>
        );
      }}
    </QueryView>
  );
}

function SaveSuggestion({ base, card, onDone }: { base: string; card: MemberCard; onDone: () => void }) {
  const { t } = useI18n();
  const { run, busy } = useMutation();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  return (
    <>
      <Button variant="secondary" onClick={() => setOpen(true)}>
        {t("broker.suggestions.save")}
      </Button>
      <Modal
        open={open}
        title={t("broker.suggestions.save")}
        onClose={() => setOpen(false)}
        footer={
          <Button
            loading={busy === "save"}
            onClick={async () => {
              if (await run("save", `${base}/suggestions`, "POST", { profile_id: card.id, note })) {
                setOpen(false);
                setNote("");
                onDone();
              }
            }}
          >
            {t("broker.suggestions.save")}
          </Button>
        }
      >
        <p className="text-muted">{t("broker.suggestions.saveExplain", { name: card.display_name })}</p>
        <FormField label={t("broker.suggestions.note")} optionalLabel={t("common.optional")}>
          <Textarea value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} className="min-h-20" />
        </FormField>
      </Modal>
    </>
  );
}

function SubmitInterest({ base, card, onDone }: { base: string; card: MemberCard; onDone: () => void }) {
  const { t } = useI18n();
  const { run, busy } = useMutation();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>{t("broker.interests.submit")}</Button>
      <Modal
        open={open}
        title={t("broker.interests.submitTitle")}
        onClose={() => setOpen(false)}
        footer={
          <Button
            loading={busy === "int"}
            onClick={async () => {
              if (await run("int", `${base}/interests`, "POST", { profile_id: card.id })) {
                setOpen(false);
                onDone();
              }
            }}
          >
            {t("broker.interests.submit")}
          </Button>
        }
      >
        <p>{t("broker.interests.submitBody", { name: card.display_name })}</p>
      </Modal>
    </>
  );
}

function DiscoveryTab({ base, canSubmit }: { base: string; canSubmit: boolean }) {
  const { t } = useI18n();
  const [applied, setApplied] = useState<SearchForm>(EMPTY_SEARCH);
  const qs = searchQuery(applied);
  const { query, pager } = usePaged<MemberCard>(`${base}/search${qs ? `?${qs}` : ""}`);
  return (
    <div className="space-y-4">
      <Alert tone="info">{t("broker.discovery.explain")}</Alert>
      <SearchFilters onApply={setApplied} />
      <QueryView query={query} empty={(d) => d.length === 0}>
        {(cards) => (
          <div className="grid gap-4 lg:grid-cols-2">
            {cards.map((card) => (
              <MemberCardView
                key={card.id}
                card={card}
                actions={
                  <>
                    <SaveSuggestion base={base} card={card} onDone={query.reload} />
                    {canSubmit && !card.latest_interest_status && <SubmitInterest base={base} card={card} onDone={query.reload} />}
                    <ReportButton profileId={card.id} name={card.display_name} />
                  </>
                }
              />
            ))}
          </div>
        )}
      </QueryView>
      {pager}
    </div>
  );
}

function SuggestionsTab({ base }: { base: string }) {
  const { t, locale } = useI18n();
  const [status, setStatus] = useState("");
  const { query, pager } = usePaged<Suggestion>(`${base}/suggestions${status ? `?status=${status}` : ""}`);
  const { run, busy } = useMutation();
  return (
    <div className="space-y-4">
      <Alert tone="info">{t("broker.suggestions.explain")}</Alert>
      <div className="flex flex-wrap gap-2" role="group" aria-label={t("broker.filterStatus")}>
        {["", "saved", "shared", "approved", "dismissed", "removed", "unavailable"].map((s) => (
          <Button key={s || "all"} variant={status === s ? "primary" : "secondary"} aria-pressed={status === s} onClick={() => setStatus(s)}>
            {s ? t(`family.status.${s}`) : t("common.all")}
          </Button>
        ))}
      </div>
      <QueryView query={query} empty={(d) => d.length === 0}>
        {(rows) => (
          <ul className="space-y-3">
            {rows.map((s) => (
              <li key={s.id}>
                <MemberCardView
                  card={s.profile}
                  actions={
                    <span className="flex flex-wrap items-center gap-2">
                      <StatusBadge status={s.status} />
                      {s.status === "saved" && (
                        <Button
                          loading={busy === `share-${s.id}`}
                          onClick={async () => (await run(`share-${s.id}`, `${base}/suggestions/${s.id}/share`, "POST")) && query.reload()}
                        >
                          {t("broker.suggestions.share")}
                        </Button>
                      )}
                      {(s.status === "saved" || s.status === "shared") && (
                        <Button
                          variant="ghost"
                          loading={busy === `rm-${s.id}`}
                          onClick={async () => (await run(`rm-${s.id}`, `${base}/suggestions/${s.id}/remove`, "POST")) && query.reload()}
                        >
                          {t("broker.suggestions.remove")}
                        </Button>
                      )}
                    </span>
                  }
                  footer={
                    <p className="text-sm text-muted">
                      {s.note && <span className="block">“{s.note}”</span>}
                      {s.shared_at ? t("broker.suggestions.sharedOn", { date: fmtDate(s.shared_at, locale) }) : t("broker.suggestions.savedOn", { date: fmtDate(s.created_at, locale) })}
                    </p>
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

function InterestsTab({ base, canSubmit }: { base: string; canSubmit: boolean }) {
  const { t, locale } = useI18n();
  const { query, pager } = usePaged<InterestStatus>(`${base}/interests`);
  return (
    <div className="space-y-4">
      <Alert tone="info">{canSubmit ? t("broker.interests.explainSubmit") : t("broker.interests.explain")}</Alert>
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
                      {i.submitted_by_broker && <Badge tone="gold">{t("broker.interests.byYou")}</Badge>}
                      {fmtDate(i.sent_at, locale)}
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
