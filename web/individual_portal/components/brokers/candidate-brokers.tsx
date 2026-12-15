"use client";

import { Alert, Badge, Button, Card, Checkbox, FormField, Modal, Select, Textarea, api, useApiQuery, useErrorMessage, useI18n } from "@thudakkam/shared/components";
import type { Me } from "@thudakkam/shared/lib/types";
import { EDITABLE_SECTIONS, MemberCardView, QueryView, StatusBadge, fmtDate, useMutation, usePaged } from "@thudakkam/shared/profile";
import type { MemberCard } from "@thudakkam/shared/profile";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { localePath } from "@thudakkam/shared/i18n";

/* Candidate side of the broker system. The candidate alone decides: accepting an invitation
 * grants nothing; each permission is a separate, revocable grant; a broker's suggestion only
 * becomes an interest when the candidate approves it. The backend enforces all of this. */

type BrokerScope = "view_profile" | "edit_profile" | "view_contact_details" | "suggest_matches" | "send_interest" | "view_interest_status";

const SCOPES: BrokerScope[] = ["view_profile", "edit_profile", "view_contact_details", "suggest_matches", "send_interest", "view_interest_status"];

/** Mirrors brokers.models.BROKER_SCOPE_REQUIRES. */
const REQUIRES: Partial<Record<BrokerScope, BrokerScope>> = {
  edit_profile: "view_profile",
  view_contact_details: "view_profile",
  send_interest: "suggest_matches",
};

const REPORT_REASONS = ["misrepresentation", "harassment", "privacy", "payment_demand", "unauthorised_action", "other"];

interface BrokerPublic {
  id: string;
  full_name: string;
  business_name: string;
  service_areas: string[];
  status: string;
}

interface BrokerInvite {
  id: string;
  broker: BrokerPublic;
  message: string;
  channel: string;
  created_at: string;
  expires_at: string;
}

interface BrokerLink {
  id: string;
  broker: BrokerPublic;
  status: "active" | "revoked" | "ended" | "closed";
  linked_at: string;
  ended_at: string | null;
  scopes: { scope: BrokerScope; fields: string[]; granted_at: string }[];
}

interface SharedSuggestion {
  id: string;
  status: string;
  note: string;
  broker: BrokerPublic;
  profile: MemberCard;
  shared_at: string | null;
  decided_at: string | null;
}

interface BrokerActivityRow {
  id: string;
  action: string;
  actor: string;
  details: Record<string, unknown>;
  created_at: string;
}

function brokerTitle(b: BrokerPublic): string {
  return b.business_name ? `${b.full_name} · ${b.business_name}` : b.full_name;
}

/* ------------------------------------------------------------------ invitations */

function InvitationItem({ inv, token, onDone }: { inv: BrokerInvite; token?: string; onDone: (accepted: boolean) => void }) {
  const { t, locale } = useI18n();
  const { run, busy } = useMutation();
  return (
    <li className="space-y-3 rounded-md border border-line bg-surface p-4">
      <p className="font-medium">{t("candidate.brokers.inviteFrom", { name: brokerTitle(inv.broker) })}</p>
      {inv.broker.service_areas.length > 0 && <p className="text-sm text-muted">{t("candidate.brokers.serviceAreas", { areas: inv.broker.service_areas.join(", ") })}</p>}
      {inv.message && <p className="whitespace-pre-line text-sm italic text-muted">“{inv.message}”</p>}
      <p className="text-sm text-muted">{t("guardian.invitations.expires", { date: fmtDate(inv.expires_at, locale) })}</p>
      <Alert tone="info">{t("candidate.brokers.acceptExplain")}</Alert>
      <div className="flex flex-wrap gap-2">
        <Button
          loading={busy === "accept"}
          onClick={async () => (await run("accept", `/api/backend/candidate/brokers/invitations/${inv.id}/accept`, "POST", { token: token ?? "" })) && onDone(true)}
        >
          {t("candidate.brokers.accept")}
        </Button>
        <Button
          variant="secondary"
          loading={busy === "decline"}
          onClick={async () => (await run("decline", `/api/backend/candidate/brokers/invitations/${inv.id}/decline`, "POST", { token: token ?? "" }, t("candidate.brokers.declined"))) && onDone(false)}
        >
          {t("candidate.brokers.decline")}
        </Button>
      </div>
    </li>
  );
}

/* ------------------------------------------------------------------ permissions */

type Grants = Record<string, string[]>;

function grantsOf(link: BrokerLink): Grants {
  return Object.fromEntries(link.scopes.map((s) => [s.scope, s.fields ?? []]));
}

/** Granting a scope also grants what it needs; removing one removes its dependants. */
function toggle(grants: Grants, scope: BrokerScope, on: boolean): Grants {
  const next = { ...grants };
  if (on) {
    next[scope] = scope === "edit_profile" ? [...EDITABLE_SECTIONS] : [];
    const needs = REQUIRES[scope];
    if (needs && !(needs in next)) next[needs] = [];
  } else {
    delete next[scope];
    for (const [child, parent] of Object.entries(REQUIRES)) if (parent === scope) delete next[child];
  }
  return next;
}

function PermissionEditor({ link, onSaved }: { link: BrokerLink; onSaved: (link: BrokerLink) => void }) {
  const { t } = useI18n();
  const { run, busy } = useMutation();
  const [grants, setGrants] = useState<Grants>(() => grantsOf(link));
  useEffect(() => setGrants(grantsOf(link)), [link]);
  const dirty = JSON.stringify(grants) !== JSON.stringify(grantsOf(link));
  const noSections = grants.edit_profile !== undefined && grants.edit_profile.length === 0;

  async function save() {
    const body = { grants: Object.entries(grants).map(([scope, fields]) => ({ scope, fields: scope === "edit_profile" ? fields : [] })) };
    const r = await run("save", `/api/backend/candidate/brokers/${link.id}/permissions`, "PUT", body, t("candidate.permissions.saved"));
    if (r) onSaved(r.data as BrokerLink);
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted">{t("candidate.brokers.permissionsExplain")}</p>
      <ul className="divide-y divide-line">
        {SCOPES.map((scope) => {
          const needs = REQUIRES[scope];
          return (
            <li key={scope} className="py-3">
              <Checkbox
                label={<span className="font-medium">{t(`brokerScopes.${scope}.title`)}</span>}
                hint={
                  <>
                    {t(`brokerScopes.${scope}.description`)}
                    {needs && <span className="block">{t("candidate.permissions.requires", { scope: t(`brokerScopes.${needs}.title`) })}</span>}
                  </>
                }
                checked={scope in grants}
                onChange={(e) => setGrants(toggle(grants, scope, e.target.checked))}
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
                          setGrants({ ...grants, edit_profile: e.target.checked ? [...current, section] : current.filter((f) => f !== section) });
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

/* ------------------------------------------------------------------ report */

function ReportBroker({ broker }: { broker: BrokerPublic }) {
  const { t } = useI18n();
  const { run, busy } = useMutation();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("misrepresentation");
  const [details, setDetails] = useState("");
  return (
    <>
      <Button variant="ghost" onClick={() => setOpen(true)}>
        {t("candidate.brokers.report")}
      </Button>
      <Modal
        open={open}
        title={t("candidate.brokers.reportTitle", { name: broker.full_name })}
        onClose={() => setOpen(false)}
        footer={
          <Button
            loading={busy === "report"}
            onClick={async () => {
              if (await run("report", `/api/backend/candidate/brokers/report/${broker.id}`, "POST", { reason, details })) {
                setOpen(false);
                setDetails("");
              }
            }}
          >
            {t("candidate.brokers.reportSend")}
          </Button>
        }
      >
        <p className="text-muted">{t("candidate.brokers.reportExplain")}</p>
        <FormField label={t("candidate.brokers.reportReason")}>
          <Select value={reason} onChange={(e) => setReason(e.target.value)}>
            {REPORT_REASONS.map((r) => (
              <option key={r} value={r}>
                {t(`brokerReport.${r}`)}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField label={t("candidate.brokers.reportDetails")} optionalLabel={t("common.optional")}>
          <Textarea value={details} maxLength={1000} onChange={(e) => setDetails(e.target.value)} className="min-h-24" />
        </FormField>
      </Modal>
    </>
  );
}

/* ------------------------------------------------------------------ linked broker */

function BrokerCard({ link, onChanged }: { link: BrokerLink; onChanged: () => void }) {
  const { t, locale } = useI18n();
  const { run, busy } = useMutation();
  const [current, setCurrent] = useState(link);
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState(false);
  useEffect(() => setCurrent(link), [link]);
  const active = current.status === "active";
  return (
    <Card
      title={brokerTitle(current.broker)}
      actions={
        active ? (
          <Button variant="secondary" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
            {open ? t("candidate.permissions.close") : t("candidate.permissions.manage")}
          </Button>
        ) : (
          <StatusBadge status={current.status} />
        )
      }
    >
      <p className="text-sm text-muted">
        {t("candidate.brokers.linkedOn", { date: fmtDate(current.linked_at, locale) })}
        {current.ended_at && ` · ${t("candidate.brokers.endedOn", { date: fmtDate(current.ended_at, locale) })}`}
      </p>
      {active &&
        (current.scopes.length === 0 ? (
          <Alert tone="warning">{t("candidate.brokers.noPermissions")}</Alert>
        ) : (
          <ul className="mt-2 flex flex-wrap gap-2">
            {current.scopes.map((s) => (
              <li key={s.scope}>
                <Badge tone="gold">{t(`brokerScopes.${s.scope}.title`)}</Badge>
              </li>
            ))}
          </ul>
        ))}
      {open && active && (
        <div className="mt-4 space-y-6 border-t border-line pt-4">
          <PermissionEditor
            link={current}
            onSaved={(l) => {
              setCurrent(l);
              onChanged();
            }}
          />
          <div className="rounded-md border border-danger/30 p-4">
            <p className="font-medium">{t("candidate.brokers.revokeTitle")}</p>
            <p className="mb-3 text-sm text-muted">{t("candidate.brokers.revokeBody")}</p>
            <Button variant="secondary" onClick={() => setConfirm(true)}>
              {t("candidate.brokers.revoke")}
            </Button>
          </div>
        </div>
      )}
      <div className="mt-3">
        <ReportBroker broker={current.broker} />
      </div>
      <Modal
        open={confirm}
        title={t("candidate.brokers.revokeTitle")}
        onClose={() => setConfirm(false)}
        footer={
          <Button
            variant="danger"
            loading={busy === "revoke"}
            onClick={async () => {
              if (await run("revoke", `/api/backend/candidate/brokers/${current.id}/revoke`, "POST", {})) {
                setConfirm(false);
                setOpen(false);
                onChanged();
              }
            }}
          >
            {t("candidate.brokers.revoke")}
          </Button>
        }
      >
        <p>{t("candidate.brokers.revokeConfirm", { name: current.broker.full_name })}</p>
      </Modal>
    </Card>
  );
}

/* ------------------------------------------------------------------ suggestions and activity */

function SharedSuggestions() {
  const { t, locale } = useI18n();
  const { query, pager } = usePaged<SharedSuggestion>("/api/backend/candidate/brokers/suggestions");
  const { run, busy } = useMutation();
  return (
    <Card title={t("candidate.brokers.suggestionsTitle")}>
      <p className="mb-3 text-sm text-muted">{t("candidate.brokers.suggestionsExplain")}</p>
      <QueryView query={query} empty={(d) => d.length === 0}>
        {(rows) => (
          <ul className="space-y-3">
            {rows.map((s) => (
              <li key={s.id}>
                <MemberCardView
                  card={s.profile}
                  actions={
                    s.status === "shared" ? (
                      <span className="flex flex-wrap gap-2">
                        <Button
                          loading={busy === `a-${s.id}`}
                          onClick={async () => (await run(`a-${s.id}`, `/api/backend/candidate/brokers/suggestions/${s.id}/approve`, "POST", {}, t("candidate.brokers.approved"))) && query.reload()}
                        >
                          {t("candidate.brokers.approve")}
                        </Button>
                        <Button
                          variant="secondary"
                          loading={busy === `d-${s.id}`}
                          onClick={async () => (await run(`d-${s.id}`, `/api/backend/candidate/brokers/suggestions/${s.id}/dismiss`, "POST", {})) && query.reload()}
                        >
                          {t("candidate.brokers.dismiss")}
                        </Button>
                      </span>
                    ) : (
                      <StatusBadge status={s.status} />
                    )
                  }
                  footer={
                    <p className="text-sm text-muted">
                      {t("candidate.brokers.suggestedBy", { name: s.broker.full_name, date: fmtDate(s.shared_at, locale) })}
                      {s.note && <span className="block italic">“{s.note}”</span>}
                    </p>
                  }
                />
              </li>
            ))}
          </ul>
        )}
      </QueryView>
      <div className="mt-3">{pager}</div>
    </Card>
  );
}

function BrokerActivity() {
  const { t, locale } = useI18n();
  const { query, pager } = usePaged<BrokerActivityRow>("/api/backend/candidate/brokers/activity");
  return (
    <Card title={t("candidate.brokers.activityTitle")}>
      <p className="mb-3 text-sm text-muted">{t("candidate.brokers.activityExplain")}</p>
      <QueryView query={query} empty={(d) => d.length === 0}>
        {(rows) => (
          <ol className="space-y-2">
            {rows.map((a) => {
              const key = `brokerActivity.${a.action}`;
              const label = t(key);
              return (
                <li key={a.id} className="text-sm">
                  <span className="font-medium">{a.actor}</span> — {label === key ? a.action : label}
                  {Array.isArray(a.details?.fields) && `: ${(a.details.fields as string[]).map((f) => t(`profile.field.${f}`)).join(", ")}`}
                  {Array.isArray(a.details?.scopes) && `: ${(a.details.scopes as string[]).map((s) => t(`brokerScopes.${s}.title`)).join(", ")}`}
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

/* ------------------------------------------------------------------ pages */

export function BrokersPage() {
  const { t } = useI18n();
  const invitations = useApiQuery<BrokerInvite[]>("/api/backend/candidate/brokers/invitations");
  const links = useApiQuery<BrokerLink[]>("/api/backend/candidate/brokers");
  const reload = () => {
    invitations.reload();
    links.reload();
  };
  return (
    <div className="space-y-6">
      <header className="space-y-2">
        <h1 className="text-2xl font-semibold">{t("candidate.nav.brokers")}</h1>
        <p className="max-w-3xl text-muted">{t("candidate.brokers.intro")}</p>
      </header>
      <QueryView query={invitations}>
        {(rows) =>
          rows.length > 0 ? (
            <Card title={t("candidate.brokers.invitationsTitle")}>
              <ul className="space-y-3">
                {rows.map((inv) => (
                  <InvitationItem key={inv.id} inv={inv} onDone={reload} />
                ))}
              </ul>
            </Card>
          ) : null
        }
      </QueryView>
      <section aria-labelledby="linked-brokers" className="space-y-4">
        <h2 id="linked-brokers" className="text-lg font-semibold">
          {t("candidate.brokers.linkedTitle")}
        </h2>
        <QueryView query={links}>
          {(rows) =>
            rows.length === 0 ? (
              <p className="text-muted">{t("candidate.brokers.none")}</p>
            ) : (
              <div className="space-y-4">
                {rows.map((link) => (
                  <BrokerCard key={link.id} link={link} onChanged={links.reload} />
                ))}
              </div>
            )
          }
        </QueryView>
      </section>
      <SharedSuggestions />
      <BrokerActivity />
    </div>
  );
}

/** Landing page for the invitation link. The token never leaves the browser except in a POST body. */
export function BrokerInvitationLanding({ token, me }: { token: string; me: Me }) {
  const { t, locale } = useI18n();
  const router = useRouter();
  const errorMessage = useErrorMessage();
  const [state, setState] = useState<{ inv?: BrokerInvite; error?: string; loading: boolean }>({ loading: true });
  const isCandidate = me.roles.includes("candidate");

  useEffect(() => {
    if (!token || !isCandidate) {
      setState({ loading: false });
      return;
    }
    // Remove the secret token from the address bar and history once read.
    window.history.replaceState(null, "", window.location.pathname);
    api<BrokerInvite>("/api/backend/candidate/brokers/invitations/resolve", { method: "POST", body: { token }, locale })
      .then((r) => setState({ inv: r.data, loading: false }))
      .catch((e: unknown) => setState({ error: errorMessage(e), loading: false }));
  }, [token, isCandidate, locale, errorMessage]);

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <h1 className="text-2xl font-semibold">{t("candidate.brokers.landingTitle")}</h1>
      {!isCandidate ? (
        <Alert tone="warning">{t("candidate.brokers.notCandidate")}</Alert>
      ) : state.loading ? (
        <p className="text-muted">{t("common.loading")}</p>
      ) : state.inv ? (
        <ul>
          <InvitationItem inv={state.inv} token={token} onDone={() => router.push(localePath(locale, `/candidate/brokers`))} />
        </ul>
      ) : (
        <Alert tone="danger">{state.error ?? t("errors.invitation_invalid")}</Alert>
      )}
      <Link href={localePath(locale, `/candidate/brokers`)} className="text-link">
        {t("candidate.nav.brokers")}
      </Link>
    </div>
  );
}
