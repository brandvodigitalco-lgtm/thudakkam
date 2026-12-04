"use client";

import {
  Alert,
  Button,
  Card,
  Checkbox,
  ErrorState,
  FormField,
  Input,
  LoadingBlock,
  Pagination,
  Textarea,
  api,
  useApiQuery,
  useErrorMessage,
  useI18n,
  useToast,
} from "@thudakkam/shared/components";
import { type FormEvent, useEffect, useMemo, useState } from "react";

import { PageTitle, RequireArea } from "@/components/admin-shell";

interface Translation {
  id: string;
  namespace: string;
  key: string;
  value_en: string;
  value_ml: string;
}

function Row({ item, onSaved }: { item: Translation; onSaved: () => void }) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const errorMessage = useErrorMessage();
  const [en, setEn] = useState(item.value_en);
  const [ml, setMl] = useState(item.value_ml);
  const [busy, setBusy] = useState(false);
  const dirty = en !== item.value_en || ml !== item.value_ml;
  return (
    <li className="space-y-3 py-4">
      <p className="font-mono text-sm text-muted">{item.namespace}.{item.key}</p>
      <div className="grid gap-3 md:grid-cols-2">
        <FormField label={t("admin.valueEn")}><Textarea className="min-h-20" value={en} onChange={(e) => setEn(e.target.value)} /></FormField>
        <FormField label={t("admin.valueMl")}><Textarea lang="ml" className="min-h-20" value={ml} onChange={(e) => setMl(e.target.value)} /></FormField>
      </div>
      <Button
        variant="secondary"
        disabled={!dirty || !en.trim()}
        loading={busy}
        onClick={async () => {
          setBusy(true);
          try {
            await api(`/api/backend/admin/translations/${item.id}`, { method: "PATCH", body: { value_en: en, value_ml: ml }, locale });
            toast(t("common.save"));
            onSaved();
          } catch (err) {
            toast(errorMessage(err), "danger");
          } finally {
            setBusy(false);
          }
        }}
      >
        {t("common.save")}
      </Button>
    </li>
  );
}

export default function TranslationsPage() {
  const { t, locale } = useI18n();
  const toast = useToast();
  const errorMessage = useErrorMessage();
  const [search, setSearch] = useState("");
  const [missing, setMissing] = useState(false);
  const [page, setPage] = useState(1);
  useEffect(() => setPage(1), [search, missing]);
  const path = useMemo(() => {
    const q = new URLSearchParams({ page: String(page) });
    if (search.trim()) q.set("search", search.trim());
    if (missing) q.set("missing_ml", "true");
    return `/api/backend/admin/translations?${q}`;
  }, [search, missing, page]);
  const items = useApiQuery<Translation[]>(path);
  const [form, setForm] = useState({ namespace: "", key: "", value_en: "", value_ml: "" });
  const [error, setError] = useState<string>();

  async function create(e: FormEvent) {
    e.preventDefault();
    setError(undefined);
    try {
      await api("/api/backend/admin/translations", { method: "POST", body: form, locale });
      toast(t("common.save"));
      setForm({ namespace: form.namespace, key: "", value_en: "", value_ml: "" });
      items.reload();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <RequireArea area="translations">
      <PageTitle>{t("admin.translationsTitle")}</PageTitle>
      <div className="mb-4 flex flex-wrap items-end gap-4">
        <div className="min-w-64 flex-1"><FormField label={t("common.search")}><Input type="search" value={search} onChange={(e) => setSearch(e.target.value)} /></FormField></div>
        <Checkbox label={t("admin.missingMl")} checked={missing} onChange={(e) => setMissing(e.target.checked)} className="pb-3" />
      </div>
      {items.loading && !items.data && <LoadingBlock />}
      {items.error && <ErrorState onRetry={items.reload} />}
      {items.data && (
        <Card>
          {items.data.length === 0 ? <p className="text-muted">{t("common.noResults")}</p> : (
            <ul className="divide-y divide-line">{items.data.map((i) => <Row key={`${i.id}-${i.value_en}-${i.value_ml}`} item={i} onSaved={items.reload} />)}</ul>
          )}
          {items.meta && <div className="mt-4"><Pagination page={items.meta.page} totalPages={items.meta.total_pages} onChange={setPage} /></div>}
        </Card>
      )}
      <Card title={t("common.add")} className="mt-6">
        <form onSubmit={create} className="grid gap-4 md:grid-cols-2">
          <FormField label={t("admin.namespace")}><Input value={form.namespace} onChange={(e) => setForm({ ...form, namespace: e.target.value })} required /></FormField>
          <FormField label={t("admin.key")}><Input value={form.key} onChange={(e) => setForm({ ...form, key: e.target.value })} required /></FormField>
          <FormField label={t("admin.valueEn")}><Textarea className="min-h-20" value={form.value_en} onChange={(e) => setForm({ ...form, value_en: e.target.value })} required /></FormField>
          <FormField label={t("admin.valueMl")}><Textarea lang="ml" className="min-h-20" value={form.value_ml} onChange={(e) => setForm({ ...form, value_ml: e.target.value })} /></FormField>
          {error && <div className="md:col-span-2"><Alert tone="danger">{error}</Alert></div>}
          <div className="md:col-span-2"><Button type="submit" disabled={!form.namespace || !form.key || !form.value_en}>{t("common.add")}</Button></div>
        </form>
      </Card>
    </RequireArea>
  );
}
