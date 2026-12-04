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
  api,
  useApiQuery,
  useErrorMessage,
  useI18n,
  useToast,
} from "@thudakkam/shared/components";
import { type FormEvent, useEffect, useMemo, useState } from "react";

import { PageTitle, RequireArea } from "@/components/admin-shell";

const KINDS = ["religions", "communities", "sub-communities", "languages", "nakshatras", "rashis", "locations", "countries"] as const;
const PARENT_FIELD: Partial<Record<(typeof KINDS)[number], { field: string; kind: string }>> = {
  communities: { field: "religion", kind: "religions" },
  "sub-communities": { field: "community", kind: "communities" },
};

interface RefItem {
  id: string;
  code?: string;
  name_en: string;
  name_ml: string;
  is_active: boolean;
  sort_order: number;
  [key: string]: unknown;
}

export default function ReferencePage() {
  const { t, locale } = useI18n();
  const toast = useToast();
  const errorMessage = useErrorMessage();
  const [kind, setKind] = useState<(typeof KINDS)[number]>("religions");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  useEffect(() => setPage(1), [kind, search]);
  const path = useMemo(() => {
    const q = new URLSearchParams({ page: String(page) });
    if (search.trim()) q.set("search", search.trim());
    return `/api/backend/admin/reference/${kind}?${q}`;
  }, [kind, search, page]);
  const items = useApiQuery<RefItem[]>(path);
  const parent = PARENT_FIELD[kind];
  const parents = useApiQuery<RefItem[]>(parent ? `/api/backend/admin/reference/${parent.kind}?page_size=100` : null);
  // Countries come from CLDR, locations from the seed, nakshatras/rashis are fixed lists.
  const canCreate = ["religions", "communities", "sub-communities", "languages"].includes(kind);

  const [form, setForm] = useState({ code: "", name_en: "", name_ml: "", parent: "" });
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function create(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      const body: Record<string, unknown> = { code: form.code, name_en: form.name_en, name_ml: form.name_ml, reason_code: "admin_edit" };
      if (parent) body[parent.field] = form.parent;
      const result = await api(`/api/backend/admin/reference/${kind}`, { method: "POST", body, locale });
      toast(result.message);
      setForm({ code: "", name_en: "", name_ml: "", parent: "" });
      items.reload();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function toggle(item: RefItem) {
    try {
      const result = await api(`/api/backend/admin/reference/${kind}/${item.id}`, {
        method: "PATCH",
        body: { is_active: !item.is_active, reason_code: "admin_edit" },
        locale,
      });
      toast(result.message);
      items.reload();
    } catch (err) {
      toast(errorMessage(err), "danger");
    }
  }

  return (
    <RequireArea area="reference">
      <PageTitle intro={t("admin.optionalNote")}>{t("admin.referenceTitle")}</PageTitle>
      <div className="mb-4 grid gap-4 sm:grid-cols-2">
        <FormField label={t("admin.referenceTitle")}>
          <Select value={kind} onChange={(e) => setKind(e.target.value as (typeof KINDS)[number])}>
            {KINDS.map((k) => <option key={k} value={k}>{t(`admin.kind_${k}`)}</option>)}
          </Select>
        </FormField>
        <FormField label={t("common.search")}>
          <Input type="search" value={search} onChange={(e) => setSearch(e.target.value)} />
        </FormField>
      </div>
      <div className="space-y-6">
        {items.loading && !items.data && <LoadingBlock />}
        {items.error && <ErrorState onRetry={items.reload} />}
        {items.data && (
          <>
            <DataTable
              caption={t(`admin.kind_${kind}`)}
              rows={items.data}
              rowKey={(i) => i.id}
              columns={[
                { key: "en", header: t("admin.nameEn"), cell: (i) => i.name_en },
                { key: "ml", header: t("admin.nameMl"), cell: (i) => <span lang="ml">{i.name_ml || "—"}</span> },
                { key: "code", header: t("admin.code"), cell: (i) => <code className="text-sm">{String(i.code ?? i.iso2 ?? "")}</code> },
                { key: "status", header: t("common.status"), cell: (i) => <Badge tone={i.is_active ? "success" : "neutral"}>{i.is_active ? t("admin.active") : t("admin.inactive")}</Badge> },
                { key: "actions", header: t("common.actions"), cell: (i) => <Button variant="ghost" onClick={() => toggle(i)}>{i.is_active ? t("admin.deactivate") : t("admin.activate")}</Button> },
              ]}
            />
            {items.meta && <Pagination page={items.meta.page} totalPages={items.meta.total_pages} onChange={setPage} />}
          </>
        )}
        {canCreate && (
          <Card title={`${t("common.add")}: ${t(`admin.kind_${kind}`)}`}>
            <form onSubmit={create} className="grid gap-4 sm:grid-cols-2">
              {parent && (
                <FormField label={t(`admin.kind_${parent.kind}`)}>
                  <Select value={form.parent} onChange={(e) => setForm({ ...form, parent: e.target.value })} required>
                    <option value="">—</option>
                    {parents.data?.map((p) => <option key={p.id} value={p.id}>{p.name_en}</option>)}
                  </Select>
                </FormField>
              )}
              <FormField label={t("admin.code")}>
                <Input value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, "_") })} required />
              </FormField>
              <FormField label={t("admin.nameEn")}>
                <Input value={form.name_en} onChange={(e) => setForm({ ...form, name_en: e.target.value })} required />
              </FormField>
              <FormField label={t("admin.nameMl")}>
                <Input lang="ml" value={form.name_ml} onChange={(e) => setForm({ ...form, name_ml: e.target.value })} />
              </FormField>
              {error && <div className="sm:col-span-2"><Alert tone="danger">{error}</Alert></div>}
              <div className="sm:col-span-2">
                <Button type="submit" loading={busy} disabled={!form.code || !form.name_en || (!!parent && !form.parent)}>{t("common.add")}</Button>
              </div>
            </form>
          </Card>
        )}
      </div>
    </RequireArea>
  );
}
