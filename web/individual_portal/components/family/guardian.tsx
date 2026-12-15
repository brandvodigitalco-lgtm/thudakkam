"use client";

import {
  Alert,
  AppShell,
  Badge,
  Button,
  Card,
  DetailsCard,
  EmailCard,
  FormField,
  Input,
  Modal,
  PasswordCard,
  Select,
  SessionsCard,
  DataExportCard,
  SignOutButton,
  StatCard,
  Textarea,
  useApiQuery,
  useI18n,
} from "@thudakkam/shared/components";
import type { Me } from "@thudakkam/shared/lib/types";
import Link from "next/link";
import { type FormEvent, type ReactNode, useState } from "react";

import { NotificationSettings, Notifications, QueryView, StatusBadge, fmtDate, useMutation, usePaged, MaintenanceBanner } from "./common";
import type { GuardianInvitation, GuardianLink } from "./types";
import { localePath } from "@thudakkam/shared/i18n";

export function GuardianShell({ me, children }: { me: Me; children: ReactNode }) {
  const { t, locale } = useI18n();
  const base = localePath(locale, `/guardian`);
  const nav = [
    { href: base, label: t("guardian.nav.overview") },
    { href: `${base}/candidates`, label: t("guardian.nav.candidates") },
    { href: `${base}/invitations`, label: t("guardian.nav.invitations") },
    { href: `${base}/notifications`, label: t("guardian.nav.notifications") },
    { href: `${base}/settings`, label: t("guardian.nav.settings") },
    { href: localePath(locale, `/support`), label: t("safety.nav.support") },
  ];
  return (
    <AppShell logoHref={base} logoSubtitle={t("guardian.workspace")} nav={nav} userName={me.full_name} topActions={<SignOutButton variant="inverse" />}>
      <MaintenanceBanner />
      {children}
    </AppShell>
  );
}

interface Overview {
  linked_candidates: GuardianLink[];
  pending_invitations: number;
  pending_match_suggestions: number;
  unread_notifications: number;
}

export function GuardianOverview({ me }: { me: Me }) {
  const { t, locale } = useI18n();
  const query = useApiQuery<Overview>("/api/backend/guardians/overview");
  return (
    <div className="space-y-6">
      <header className="space-y-2">
        <h1 className="text-2xl font-semibold">{t("guardian.overview.title", { name: me.full_name })}</h1>
        <p className="text-muted">{t("guardian.overview.intro")}</p>
      </header>
      <Alert tone="info">{t("guardian.overview.ownership")}</Alert>
      <QueryView query={query}>
        {(data) => (
          <>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <StatCard label={t("guardian.overview.linked")} value={data.linked_candidates.length} />
              <StatCard label={t("guardian.overview.pendingInvitations")} value={data.pending_invitations} />
              <StatCard label={t("guardian.overview.pendingSuggestions")} value={data.pending_match_suggestions} />
              <StatCard label={t("guardian.overview.unread")} value={data.unread_notifications} />
            </div>
            {data.linked_candidates.length === 0 ? (
              <Card title={t("guardian.overview.getStarted")}>
                <p className="mb-4 text-muted">{t("guardian.overview.getStartedBody")}</p>
                <Link href={localePath(locale, `/guardian/invitations`)} className="inline-flex min-h-touch items-center rounded-md bg-primary px-5 font-semibold text-primary-fg no-underline hover:no-underline">
                  {t("guardian.invitations.send")}
                </Link>
              </Card>
            ) : (
              <LinkCards links={data.linked_candidates} />
            )}
          </>
        )}
      </QueryView>
    </div>
  );
}

function LinkCards({ links }: { links: GuardianLink[] }) {
  const { t, locale } = useI18n();
  return (
    <div className="grid gap-4 md:grid-cols-2">
      {links.map((link) => (
        <Card key={link.id} title={link.candidate.display_name || link.candidate.profile_code}>
          <p className="text-sm text-muted">
            {t(`family.relationship.${link.relationship_type}`)} · {t("guardian.candidates.linkedOn", { date: fmtDate(link.linked_at, locale) })}
          </p>
          <p className="mt-3 text-sm font-medium">{t("guardian.candidates.allowed")}</p>
          {link.scopes.length === 0 ? (
            <p className="text-sm text-muted">{t("guardian.candidates.noScopes")}</p>
          ) : (
            <ul className="mt-1 flex flex-wrap gap-2">
              {link.scopes.map((s) => (
                <li key={s.scope}>
                  <Badge tone="gold">{t(`scopes.${s.scope}.title`)}</Badge>
                </li>
              ))}
            </ul>
          )}
          <Link href={localePath(locale, `/guardian/candidates/${link.id}`)} className="mt-4 inline-flex min-h-touch items-center font-semibold text-link">
            {t("guardian.candidates.open")} →
          </Link>
        </Card>
      ))}
    </div>
  );
}

export function LinkedCandidates() {
  const { t } = useI18n();
  const [includeEnded, setIncludeEnded] = useState(false);
  const { query, pager } = usePaged<GuardianLink>(`/api/backend/guardians/candidates${includeEnded ? "?include_ended=1" : ""}`);
  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">{t("guardian.nav.candidates")}</h1>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={includeEnded} onChange={(e) => setIncludeEnded(e.target.checked)} className="h-5 w-5" />
          {t("guardian.candidates.showEnded")}
        </label>
      </header>
      <QueryView query={query} empty={(d) => d.length === 0}>
        {(links) => (
          <div className="space-y-4">
            <LinkCards links={links.filter((l) => l.status === "active")} />
            {links.filter((l) => l.status !== "active").map((l) => (
              <Card key={l.id}>
                <p>
                  {l.candidate.display_name || l.candidate.profile_code} · <StatusBadge status={l.status} />
                </p>
              </Card>
            ))}
          </div>
        )}
      </QueryView>
      {pager}
    </div>
  );
}

export function Invitations() {
  const { t, locale } = useI18n();
  const { query, pager } = usePaged<GuardianInvitation>("/api/backend/guardians/invitations");
  const { run, busy } = useMutation();
  const [channel, setChannel] = useState<"phone" | "email">("phone");
  const [contact, setContact] = useState("");
  const [relationship, setRelationship] = useState("father");
  const [message, setMessage] = useState("");
  const [resendFor, setResendFor] = useState<GuardianInvitation | null>(null);
  const [resendContact, setResendContact] = useState("");

  async function send(e: FormEvent) {
    e.preventDefault();
    const value = channel === "phone" && /^\d{10}$/.test(contact.trim()) ? `+91${contact.trim()}` : contact.trim();
    const ok = await run("send", "/api/backend/guardians/invitations", "POST", { channel, contact: value, relationship_type: relationship, message }, t("guardian.invitations.sent"));
    if (ok) {
      setContact("");
      setMessage("");
      query.reload();
    }
  }

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">{t("guardian.nav.invitations")}</h1>
      <Card title={t("guardian.invitations.send")}>
        <form onSubmit={send} className="space-y-4">
          <Alert tone="info">{t("guardian.invitations.explain")}</Alert>
          <fieldset className="flex flex-wrap gap-4">
            <legend className="mb-2 font-medium">{t("guardian.invitations.channel")}</legend>
            {(["phone", "email"] as const).map((c) => (
              <label key={c} className="flex min-h-touch items-center gap-2">
                <input type="radio" name="channel" value={c} checked={channel === c} onChange={() => setChannel(c)} className="h-5 w-5" />
                {t(`guardian.invitations.channel_${c}`)}
              </label>
            ))}
          </fieldset>
          <FormField label={channel === "phone" ? t("auth.phoneLabel") : t("auth.email")} hint={channel === "phone" ? t("guardian.invitations.phoneHint") : undefined}>
            <Input
              value={contact}
              onChange={(e) => setContact(e.target.value)}
              type={channel === "email" ? "email" : "tel"}
              inputMode={channel === "phone" ? "tel" : "email"}
              autoComplete="off"
              required
            />
          </FormField>
          <FormField label={t("guardian.invitations.relationship")}>
            <Select value={relationship} onChange={(e) => setRelationship(e.target.value)}>
              {["father", "mother", "legal_guardian", "other"].map((r) => (
                <option key={r} value={r}>
                  {t(`family.relationship.${r}`)}
                </option>
              ))}
            </Select>
          </FormField>
          <FormField label={t("guardian.invitations.message")} optionalLabel={t("common.optional")}>
            <Textarea value={message} maxLength={300} onChange={(e) => setMessage(e.target.value)} className="min-h-20" />
          </FormField>
          <Button type="submit" loading={busy === "send"}>
            {t("guardian.invitations.sendButton")}
          </Button>
        </form>
      </Card>
      <Card title={t("guardian.invitations.list")}>
        <QueryView query={query} empty={(d) => d.length === 0}>
          {(rows) => (
            <ul className="divide-y divide-line">
              {rows.map((inv) => (
                <li key={inv.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div>
                    <p className="font-medium">
                      {inv.contact_masked} · {t(`family.relationship.${inv.relationship_type}`)}
                    </p>
                    <p className="text-sm text-muted">
                      {t("guardian.invitations.sentOn", { date: fmtDate(inv.last_sent_at, locale) })}
                      {inv.status === "pending" && ` · ${t("guardian.invitations.expires", { date: fmtDate(inv.expires_at, locale) })}`}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge status={inv.status} />
                    {inv.status === "pending" && (
                      <>
                        <Button variant="secondary" onClick={() => { setResendFor(inv); setResendContact(""); }}>
                          {t("guardian.invitations.resend")}
                        </Button>
                        <Button variant="ghost" loading={busy === `cancel-${inv.id}`} onClick={async () => (await run(`cancel-${inv.id}`, `/api/backend/guardians/invitations/${inv.id}/cancel`, "POST", {})) && query.reload()}>
                          {t("guardian.invitations.cancel")}
                        </Button>
                      </>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </QueryView>
        <div className="mt-4">{pager}</div>
      </Card>
      <Modal
        open={resendFor !== null}
        title={t("guardian.invitations.resend")}
        onClose={() => setResendFor(null)}
        footer={
          <Button
            loading={busy === "resend"}
            onClick={async () => {
              if (!resendFor) return;
              const value = resendFor.channel === "phone" && /^\d{10}$/.test(resendContact.trim()) ? `+91${resendContact.trim()}` : resendContact.trim();
              const ok = await run("resend", `/api/backend/guardians/invitations/${resendFor.id}/resend`, "POST", { contact: value });
              if (ok) {
                setResendFor(null);
                query.reload();
              }
            }}
          >
            {t("guardian.invitations.resend")}
          </Button>
        }
      >
        <p className="text-muted">{t("guardian.invitations.resendIntro")}</p>
        <FormField label={resendFor?.channel === "email" ? t("auth.email") : t("auth.phoneLabel")}>
          <Input value={resendContact} onChange={(e) => setResendContact(e.target.value)} autoComplete="off" />
        </FormField>
      </Modal>
    </div>
  );
}

interface GuardianProfile {
  full_name: string;
  city: string;
  about: string;
}

export function GuardianSettings({ me: initialMe }: { me: Me }) {
  const { t } = useI18n();
  const [me, setMe] = useState(initialMe);
  const query = useApiQuery<GuardianProfile>("/api/backend/guardians/me");
  const { run, busy } = useMutation();
  const [form, setForm] = useState<{ city: string; about: string } | null>(null);
  const values = form ?? { city: query.data?.city ?? "", about: query.data?.about ?? "" };
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <h1 className="text-2xl font-semibold">{t("guardian.nav.settings")}</h1>
      <Card title={t("guardian.settings.profile")}>
        <QueryView query={query}>
          {() => (
            <form
              className="space-y-4"
              onSubmit={async (e) => {
                e.preventDefault();
                if (await run("save", "/api/backend/guardians/me", "PATCH", values, t("account.detailsSaved"))) query.reload();
              }}
            >
              <FormField label={t("guardian.settings.city")} optionalLabel={t("common.optional")}>
                <Input value={values.city} maxLength={100} onChange={(e) => setForm({ ...values, city: e.target.value })} />
              </FormField>
              <FormField label={t("guardian.settings.about")} optionalLabel={t("common.optional")}>
                <Textarea value={values.about} maxLength={500} onChange={(e) => setForm({ ...values, about: e.target.value })} className="min-h-20" />
              </FormField>
              <Button type="submit" loading={busy === "save"}>
                {t("common.save")}
              </Button>
            </form>
          )}
        </QueryView>
      </Card>
      <DetailsCard me={me} onSaved={setMe} />
      <EmailCard me={me} onSaved={setMe} />
      <PasswordCard onChanged={() => undefined} />
      <SessionsCard />
      <DataExportCard />
    </div>
  );
}

// What a guardian account receives: its own account notices and family-link updates. Candidate
// categories (interests, messages) never reach a guardian.
const GUARDIAN_CATEGORIES = ["security", "account", "moderation", "support", "family", "announcements"] as const;

export function GuardianNotifications() {
  const { t } = useI18n();
  return (
    <div className="space-y-6">
      <Notifications
        endpoint="/api/backend/guardians/notifications"
        title={t("guardian.nav.notifications")}
        settingsHref="#notification-settings"
        categories={GUARDIAN_CATEGORIES}
      />
      <div id="notification-settings">
        <NotificationSettings categories={GUARDIAN_CATEGORIES} />
      </div>
    </div>
  );
}
