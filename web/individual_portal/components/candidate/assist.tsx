"use client";

/* Assisted matchmaking (help requests and callbacks, answered by the support team through the
 * existing support cases) and success stories (both partners consent, an admin reviews every
 * story, the member can take it down at any time). The backend enforces every rule. */

import { localePath } from "@thudakkam/shared/i18n";

import { PageHeader } from "@/components/page-header";
import {
  Alert,
  Badge,
  Button,
  Card,
  Checkbox,
  EmptyState,
  FormField,
  Input,
  Textarea,
  api,
  upload,
  useApiQuery,
  useErrorMessage,
  useI18n,
  useToast,
} from "@thudakkam/shared/components";
import { ASSIST_CATEGORIES, QueryView, SupportCases } from "@thudakkam/shared/profile";
import { type FormEvent, useRef, useState } from "react";

/* ------------------------------------------------------------------ assisted matchmaking */

export function AssistPage() {
  const { t, locale } = useI18n();
  const faq = [1, 2, 3, 4];
  return (
    <div className="space-y-6">
      <PageHeader art="help" title={t("match.assist.title")} />
      <p className="max-w-prose text-muted">{t("match.assist.intro")}</p>
      <Alert tone="info">{t("match.assist.online")}</Alert>
      <SupportCases base={localePath(locale, `/support`)} categories={ASSIST_CATEGORIES} intro={t("match.assist.formIntro")} />
      <Card title={t("match.assist.faqTitle")}>
        <dl className="space-y-4">
          {faq.map((n) => (
            <div key={n}>
              <dt className="font-semibold">{t(`match.assist.q${n}`)}</dt>
              <dd className="text-muted">{t(`match.assist.a${n}`)}</dd>
            </div>
          ))}
        </dl>
      </Card>
    </div>
  );
}

/* ------------------------------------------------------------------ success stories */

interface Story {
  id: string;
  couple_names: string;
  story: string;
  how_met: string;
  location: string;
  show_location: boolean;
  married_on: string | null;
  has_photo: boolean;
  consent_photo: boolean;
  status: "pending" | "approved" | "rejected" | "withdrawn";
  decision_reason: string;
  created_at: string;
}

const STORY_TONE: Record<Story["status"], "warning" | "success" | "neutral"> = { pending: "warning", approved: "success", rejected: "neutral", withdrawn: "neutral" };

const EMPTY = {
  couple_names: "",
  partner_profile_code: "",
  story: "",
  how_met: "",
  location: "",
  show_location: false,
  married_on: "",
  consent_publish: false,
  partner_consent: false,
  consent_photo: false,
};

function StoryForm({ onCreated }: { onCreated: () => void }) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const errorMessage = useErrorMessage();
  const [form, setForm] = useState(EMPTY);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const set = <K extends keyof typeof EMPTY>(key: K, value: (typeof EMPTY)[K]) => setForm((f) => ({ ...f, [key]: value }));
  const today = new Date().toISOString().slice(0, 10);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      await api("/api/backend/success-stories", { method: "POST", body: { ...form, married_on: form.married_on || null }, locale });
      toast(t("match.story.sent"));
      setForm(EMPTY);
      onCreated();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField label={t("match.story.couple")} hint={t("match.story.coupleHint")}>
          <Input value={form.couple_names} maxLength={120} required onChange={(e) => set("couple_names", e.target.value)} />
        </FormField>
        <FormField label={t("match.story.partnerCode")} optionalLabel={t("common.optional")} hint={t("match.story.partnerCodeHint")}>
          <Input value={form.partner_profile_code} maxLength={16} onChange={(e) => set("partner_profile_code", e.target.value)} />
        </FormField>
      </div>
      <FormField label={t("match.story.story")} hint={t("match.story.storyHint")}>
        <Textarea value={form.story} minLength={40} maxLength={3000} required onChange={(e) => set("story", e.target.value)} />
      </FormField>
      <FormField label={t("match.story.howMet")} optionalLabel={t("common.optional")}>
        <Input value={form.how_met} maxLength={500} onChange={(e) => set("how_met", e.target.value)} />
      </FormField>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <FormField label={t("match.story.location")} optionalLabel={t("common.optional")}>
            <Input value={form.location} maxLength={100} onChange={(e) => set("location", e.target.value)} />
          </FormField>
          <Checkbox label={t("match.story.showLocation")} checked={form.show_location} onChange={(e) => set("show_location", e.target.checked)} />
        </div>
        <FormField label={t("match.story.marriedOn")} optionalLabel={t("common.optional")} hint={t("match.story.marriedOnHint")}>
          <Input type="date" max={today} value={form.married_on} onChange={(e) => set("married_on", e.target.value)} />
        </FormField>
      </div>
      <fieldset className="space-y-3 rounded-lg border border-line p-4">
        <Checkbox label={t("match.story.consentPublish")} checked={form.consent_publish} required onChange={(e) => set("consent_publish", e.target.checked)} />
        <Checkbox label={t("match.story.partnerConsent")} checked={form.partner_consent} required onChange={(e) => set("partner_consent", e.target.checked)} />
        <Checkbox label={t("match.story.consentPhoto")} hint={t("match.story.photoLater")} checked={form.consent_photo} onChange={(e) => set("consent_photo", e.target.checked)} />
      </fieldset>
      {error && <Alert tone="danger">{error}</Alert>}
      <Button type="submit" loading={busy} disabled={!form.consent_publish || !form.partner_consent}>
        {t("match.story.submit")}
      </Button>
    </form>
  );
}

function StoryItem({ story, onChanged }: { story: Story; onChanged: () => void }) {
  const { t, locale, formatDate } = useI18n();
  const toast = useToast();
  const errorMessage = useErrorMessage();
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [photoVersion, setPhotoVersion] = useState(0);

  async function onFile(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    try {
      await upload(`/api/backend/success-stories/${story.id}/photo`, "image", file, locale);
      toast(t("match.story.photoAdded"));
      setPhotoVersion((v) => v + 1);
      onChanged();
    } catch (err) {
      toast(errorMessage(err), "danger");
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function withdraw() {
    setBusy(true);
    try {
      await api(`/api/backend/success-stories/${story.id}/withdraw`, { method: "POST", body: {}, locale });
      toast(t("match.story.withdrawn"));
      onChanged();
    } catch (err) {
      toast(errorMessage(err), "danger");
    } finally {
      setBusy(false);
    }
  }

  const live = story.status === "pending" || story.status === "approved";
  return (
    <li className="space-y-3 py-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-semibold">{story.couple_names}</span>
        <Badge tone={STORY_TONE[story.status]}>{t(`match.story.status.${story.status}`)}</Badge>
      </div>
      <p className="whitespace-pre-line text-muted">{story.story}</p>
      <p className="text-sm text-muted">{formatDate(story.created_at)}</p>
      {story.decision_reason && story.status === "rejected" && <Alert tone="info">{t("match.story.reason", { reason: story.decision_reason })}</Alert>}
      {story.has_photo && (
        // Streamed by the API to its owner only; never a public storage URL.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={`/api/backend/success-stories/${story.id}/photo?v=${photoVersion}`} alt={t("match.story.photo")} className="h-40 w-auto rounded-lg object-cover" />
      )}
      <div className="flex flex-wrap gap-2">
        {story.status === "pending" && (
          <>
            <input
              ref={fileRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="sr-only"
              aria-label={story.has_photo ? t("match.story.changePhoto") : t("match.story.addPhoto")}
              onChange={(e) => onFile(e.target.files?.[0])}
            />
            <Button variant="secondary" loading={busy} onClick={() => fileRef.current?.click()}>
              {story.has_photo ? t("match.story.changePhoto") : t("match.story.addPhoto")}
            </Button>
          </>
        )}
        {live && (
          <Button variant="ghost" loading={busy} onClick={withdraw}>
            {t("match.story.withdraw")}
          </Button>
        )}
      </div>
      {story.status === "pending" && <p className="text-sm text-muted">{story.consent_photo ? t("match.story.photoHint") : t("match.story.photoLater")}</p>}
    </li>
  );
}

export function SuccessStoryPage() {
  const { t } = useI18n();
  const query = useApiQuery<Story[]>("/api/backend/success-stories/mine");
  const [writing, setWriting] = useState(false);
  return (
    <div className="space-y-6">
      <PageHeader art="story" title={t("match.story.title")} />
      <p className="max-w-prose text-muted">{t("match.story.intro")}</p>
      <Card title={t("match.story.new")} actions={!writing ? <Button onClick={() => setWriting(true)}>{t("match.story.new")}</Button> : undefined}>
        {writing ? (
          <StoryForm
            onCreated={() => {
              setWriting(false);
              query.reload();
            }}
          />
        ) : (
          <p className="text-muted">{t("match.story.storyHint")}</p>
        )}
      </Card>
      <Card title={t("match.story.mine")}>
        <QueryView query={query}>
          {(rows) =>
            rows.length === 0 ? (
              <EmptyState title={t("match.story.none")} />
            ) : (
            <ul className="divide-y divide-line">
              {rows.map((s) => (
                <StoryItem key={s.id} story={s} onChanged={query.reload} />
              ))}
            </ul>
            )
          }
        </QueryView>
      </Card>
    </div>
  );
}
