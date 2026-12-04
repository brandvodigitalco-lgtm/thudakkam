"use client";

import {
  Alert,
  Badge,
  Button,
  Card,
  DataTable,
  ErrorState,
  FormField,
  Input,
  LoadingBlock,
  Pagination,
  Select,
  Textarea,
  api,
  useApiQuery,
  useErrorMessage,
  useI18n,
  useToast,
} from "@thudakkam/shared/components";
import { type FormEvent, useState } from "react";

import { PageTitle, RequireArea } from "@/components/admin-shell";

interface CMSPage {
  id: string;
  slug: string;
  locale: string;
  title: string;
  body: string;
  status: "draft" | "published";
  version: number;
  published_at: string | null;
  updated_at: string;
}

export default function CMSPageAdmin() {
  const { t, locale, formatDate } = useI18n();
  const toast = useToast();
  const errorMessage = useErrorMessage();
  const [page, setPage] = useState(1);
  const pages = useApiQuery<CMSPage[]>(`/api/backend/admin/cms/pages?page=${page}`);
  const [form, setForm] = useState({ slug: "terms", locale: "en", title: "", body: "" });
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      const result = await api("/api/backend/admin/cms/pages", { method: "POST", body: form, locale });
      toast(result.message || t("common.save"));
      pages.reload();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function publish(item: CMSPage) {
    try {
      const result = await api(`/api/backend/admin/cms/pages/${item.id}/publish`, { method: "POST", body: { reason_code: "publish" }, locale });
      toast(result.message);
      pages.reload();
    } catch (err) {
      toast(errorMessage(err), "danger");
    }
  }

  return (
    <RequireArea area="cms">
      <PageTitle intro={t("admin.cmsIntro")}>{t("admin.cmsTitle")}</PageTitle>
      {pages.loading && !pages.data && <LoadingBlock />}
      {pages.error && <ErrorState onRetry={pages.reload} />}
      {pages.data && (
        <div className="space-y-4">
          <DataTable
            caption={t("admin.cmsTitle")}
            rows={pages.data}
            rowKey={(p) => p.id}
            columns={[
              { key: "slug", header: t("admin.slug"), cell: (p) => <code>{p.slug}</code> },
              { key: "locale", header: t("admin.locale"), cell: (p) => p.locale.toUpperCase() },
              { key: "title", header: t("admin.pageTitle"), cell: (p) => <button type="button" className="text-left text-link underline-offset-2 hover:underline" onClick={() => setForm({ slug: p.slug, locale: p.locale, title: p.title, body: p.body })}>{p.title}</button> },
              { key: "version", header: t("admin.version"), cell: (p) => `v${p.version}` },
              { key: "status", header: t("common.status"), cell: (p) => <Badge tone={p.status === "published" ? "success" : "neutral"}>{p.status === "published" ? t("admin.published") : t("admin.draft")}</Badge> },
              { key: "updated", header: t("common.created"), cell: (p) => formatDate(p.updated_at) },
              { key: "actions", header: t("common.actions"), cell: (p) => p.status === "draft" ? <Button variant="secondary" onClick={() => publish(p)}>{t("admin.publish")}</Button> : null },
            ]}
          />
          {pages.meta && <Pagination page={pages.meta.page} totalPages={pages.meta.total_pages} onChange={setPage} />}
        </div>
      )}
      <Card title={t("admin.newDraft")} className="mt-6">
        <form onSubmit={save} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label={t("admin.slug")}>
              <Input value={form.slug} onChange={(e) => setForm({ ...form, slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "-") })} required />
            </FormField>
            <FormField label={t("admin.locale")}>
              <Select value={form.locale} onChange={(e) => setForm({ ...form, locale: e.target.value })}>
                <option value="en">English</option>
                <option value="ml">മലയാളം</option>
              </Select>
            </FormField>
          </div>
          <FormField label={t("admin.pageTitle")}>
            <Input lang={form.locale} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} required />
          </FormField>
          <FormField label={t("admin.body")}>
            <Textarea lang={form.locale} className="min-h-64" value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} required />
          </FormField>
          {error && <Alert tone="danger">{error}</Alert>}
          <Button type="submit" loading={busy} disabled={!form.slug || !form.title || !form.body}>{t("common.save")}</Button>
        </form>
      </Card>
    </RequireArea>
  );
}
