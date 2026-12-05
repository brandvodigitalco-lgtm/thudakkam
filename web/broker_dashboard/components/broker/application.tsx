"use client";

import { Alert, Badge, Button, Card, Checkbox, FormField, Input, Textarea, useI18n } from "@thudakkam/shared/components";
import { fmtDate, useMutation, useRefList } from "@thudakkam/shared/profile";
import { type FormEvent, useState } from "react";

import { PageTitle, useBroker } from "./shell";
import type { BrokerProfile } from "./types";

const STATUS_TONE: Record<BrokerProfile["status"], "warning" | "success" | "danger" | "neutral"> = {
  pending: "warning",
  approved: "success",
  rejected: "danger",
  suspended: "danger",
  deactivated: "neutral",
};

export function BrokerStatusBadge({ status }: { status: BrokerProfile["status"] }) {
  const { t } = useI18n();
  return <Badge tone={STATUS_TONE[status]}>{t(`broker.status.${status}`)}</Badge>;
}

/** Business details form, shared by the application page and the account page. */
export function BusinessDetailsForm({ broker, onSaved }: { broker: BrokerProfile; onSaved: () => void }) {
  const { t } = useI18n();
  const languages = useRefList("languages");
  const { run, busy } = useMutation();
  const [business, setBusiness] = useState(broker.business_name);
  const [areas, setAreas] = useState(broker.service_areas.join(", "));
  const [langs, setLangs] = useState<string[]>(broker.languages.map((l) => l.id));
  const [address, setAddress] = useState(broker.office_address);
  const [about, setAbout] = useState(broker.about);
  const locked = broker.status === "suspended" || broker.status === "deactivated";

  async function save(event: FormEvent) {
    event.preventDefault();
    const serviceAreas = areas.split(/[,\n]/).map((a) => a.trim()).filter(Boolean);
    const ok = await run("save", "/api/backend/brokers/me", "PATCH", {
      business_name: business,
      service_areas: serviceAreas,
      languages: langs,
      office_address: address,
      about,
    }, t("broker.application.saved"));
    if (ok) onSaved();
  }

  return (
    <form onSubmit={save} className="space-y-4" noValidate>
      <FormField label={`${t("broker.field.businessName")} (${t("common.optional")})`}>
        <Input value={business} maxLength={120} onChange={(e) => setBusiness(e.target.value)} disabled={locked} />
      </FormField>
      <FormField label={t("broker.field.serviceAreas")} hint={t("broker.field.serviceAreasHint")}>
        <Input value={areas} onChange={(e) => setAreas(e.target.value)} disabled={locked} required />
      </FormField>
      <fieldset>
        <legend className="mb-2 text-sm font-medium">{t("broker.field.languages")}</legend>
        <div className="flex flex-wrap gap-4">
          {languages.map((lang) => (
            <Checkbox
              key={lang.id}
              label={lang.name}
              checked={langs.includes(lang.id)}
              disabled={locked}
              onChange={(e) => {
                const checked = e.target.checked;
                setLangs((cur) => (checked ? [...cur, lang.id] : cur.filter((id) => id !== lang.id)));
              }}
            />
          ))}
        </div>
      </fieldset>
      <FormField label={`${t("broker.field.officeAddress")} (${t("common.optional")})`}>
        <Textarea value={address} maxLength={300} rows={2} onChange={(e) => setAddress(e.target.value)} disabled={locked} />
      </FormField>
      <FormField label={`${t("broker.field.about")} (${t("common.optional")})`}>
        <Textarea value={about} maxLength={1000} rows={4} onChange={(e) => setAbout(e.target.value)} disabled={locked} />
      </FormField>
      <div>
        <Button type="submit" loading={busy === "save"} disabled={locked}>{t("common.save")}</Button>
      </div>
    </form>
  );
}

export function ContactSummary({ broker }: { broker: BrokerProfile }) {
  const { t } = useI18n();
  return (
    <dl className="grid gap-3 sm:grid-cols-2">
      <div>
        <dt className="text-sm text-muted">{t("auth.fullName")}</dt>
        <dd>{broker.full_name}</dd>
      </div>
      <div>
        <dt className="text-sm text-muted">{t("account.phone")}</dt>
        <dd className="flex items-center gap-2 tabular-nums">
          {broker.phone}
          {broker.phone_verified && <Badge tone="success">{t("broker.verified")}</Badge>}
        </dd>
      </div>
      <div>
        <dt className="text-sm text-muted">{t("auth.email")}</dt>
        <dd>{broker.email}</dd>
      </div>
    </dl>
  );
}

/** Shown on every page until an admin approves the broker profile. */
export function ApplicationView() {
  const { t, locale } = useI18n();
  const { broker, reload } = useBroker();
  const { run, busy } = useMutation();
  const canSubmit = broker.status === "pending" || broker.status === "rejected";
  const submitted = broker.status === "pending" && !!broker.submitted_at;
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <PageTitle intro={t("broker.application.intro")} actions={<BrokerStatusBadge status={broker.status} />}>
        {t("broker.application.title")}
      </PageTitle>
      {submitted && (
        <Alert tone="info" title={t("broker.application.underReview")}>
          {t("broker.application.submittedOn", { date: fmtDate(broker.submitted_at, locale) })}
        </Alert>
      )}
      {broker.status === "rejected" && (
        <Alert tone="danger" title={t("broker.application.rejected")}>
          {broker.decision_reason}
          <span className="mt-1 block">{t("broker.application.resubmit")}</span>
        </Alert>
      )}
      {broker.status === "suspended" && (
        <Alert tone="danger" title={t("broker.application.suspended")}>{broker.decision_reason}</Alert>
      )}
      {broker.status === "deactivated" && (
        <Alert tone="warning" title={t("broker.application.deactivated")}>{broker.decision_reason}</Alert>
      )}
      <Card title={t("broker.application.contact")}>
        <ContactSummary broker={broker} />
      </Card>
      <Card title={t("broker.application.business")}>
        <BusinessDetailsForm broker={broker} onSaved={reload} />
      </Card>
      {canSubmit && (
        <Card title={t("broker.application.submitTitle")}>
          <p className="mb-4 text-muted">{t("broker.application.submitIntro")}</p>
          <Button
            loading={busy === "submit"}
            disabled={submitted}
            onClick={async () => {
              if (await run("submit", "/api/backend/brokers/me/submit", "POST")) reload();
            }}
          >
            {submitted ? t("broker.application.submitted") : t("broker.application.submit")}
          </Button>
        </Card>
      )}
      <Alert tone="info">{t("broker.consentNote")}</Alert>
    </div>
  );
}
