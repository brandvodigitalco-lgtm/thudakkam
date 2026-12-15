"use client";

import {
  Badge,
  DataTable,
  ErrorState,
  FormField,
  Input,
  LoadingBlock,
  Pagination,
  Select,
  useApiQuery,
  useI18n,
} from "@thudakkam/shared/components";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";

import { PageTitle, RequireArea } from "@/components/admin-shell";
import { type AdminUser, statusTone } from "@/components/users";
import { localePath } from "@thudakkam/shared/i18n";

const ROLES = ["candidate", "guardian", "broker_owner", "broker_staff", "moderator", "verification_officer", "finance_admin", "support_admin", "super_admin"];
const STATUSES = ["active", "suspended", "deactivated", "deleted"];

export default function UsersPage() {
  const { t, locale, formatDate } = useI18n();
  const [search, setSearch] = useState("");
  const [debounced, setDebounced] = useState("");
  const [status, setStatus] = useState("");
  const [role, setRole] = useState("");
  const [page, setPage] = useState(1);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(search.trim()), 300);
    return () => clearTimeout(timer);
  }, [search]);
  useEffect(() => setPage(1), [debounced, status, role]);
  const path = useMemo(() => {
    const q = new URLSearchParams({ page: String(page) });
    if (debounced) q.set("search", debounced);
    if (status) q.set("status", status);
    if (role) q.set("role", role);
    return `/api/backend/admin/users?${q}`;
  }, [page, debounced, status, role]);
  const users = useApiQuery<AdminUser[]>(path);

  return (
    <RequireArea area="users">
      <PageTitle intro={t("admin.contactMasked")}>{t("admin.usersTitle")}</PageTitle>
      <div className="mb-4 grid gap-4 md:grid-cols-[2fr_1fr_1fr]">
        <FormField label={t("common.search")}>
          <Input type="search" placeholder={t("admin.searchUsers")} value={search} onChange={(e) => setSearch(e.target.value)} />
        </FormField>
        <FormField label={t("admin.filterStatus")}>
          <Select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">{t("common.all")}</option>
            {STATUSES.map((s) => <option key={s} value={s}>{t(`status.${s}`)}</option>)}
          </Select>
        </FormField>
        <FormField label={t("admin.filterRole")}>
          <Select value={role} onChange={(e) => setRole(e.target.value)}>
            <option value="">{t("common.all")}</option>
            {ROLES.map((r) => <option key={r} value={r}>{t(`roles.${r}`)}</option>)}
          </Select>
        </FormField>
      </div>
      {users.loading && !users.data && <LoadingBlock />}
      {users.error && <ErrorState onRetry={users.reload} />}
      {users.data && (
        <div className="space-y-4">
          <DataTable
            caption={t("admin.usersTitle")}
            rows={users.data}
            rowKey={(u) => u.id}
            columns={[
              { key: "name", header: t("auth.fullName"), cell: (u) => <Link href={localePath(locale, `/users/${u.id}`)} className="font-medium">{u.full_name}</Link> },
              { key: "contact", header: t("account.phone"), cell: (u) => <span className="tabular-nums text-muted">{u.phone}<br />{u.email}</span> },
              { key: "roles", header: t("admin.rolesTitle"), cell: (u) => <span className="flex flex-wrap gap-1">{u.roles.map((r) => <Badge key={r}>{t(`roles.${r}`)}</Badge>)}</span> },
              { key: "status", header: t("common.status"), cell: (u) => <Badge tone={statusTone(u.status)}>{t(`status.${u.status}`)}</Badge> },
              { key: "created", header: t("common.created"), cell: (u) => formatDate(u.created_at) },
            ]}
          />
          {users.meta && <Pagination page={users.meta.page} totalPages={users.meta.total_pages} onChange={setPage} />}
        </div>
      )}
    </RequireArea>
  );
}
