"use client";

/* Notification centre and notification settings (Phase 7), shared by the portal (candidates and
   guardians) and the broker dashboard. Texts come from the backend already rendered in the
   member's language; every list shows only the signed-in member's own notifications. */

import { Badge, Button, Card, Checkbox, Select, api, useApiQuery, useI18n } from "@thudakkam/shared/components";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { QueryView, useMutation, usePaged } from "./common";
import type { NotificationItem } from "./types";
import { localePath } from "../../i18n";

export const NOTIFICATION_CATEGORIES = [
  "security",
  "account",
  "moderation",
  "billing",
  "support",
  "profile",
  "interests",
  "messages",
  "family",
  "brokers",
  "announcements",
] as const;

const CHANNELS = ["in_app", "email", "sms", "push"] as const;
type Channel = (typeof CHANNELS)[number];

export function Notifications({
  endpoint,
  title,
  settingsHref,
  categories,
}: {
  endpoint: string;
  title: string;
  /** Link to the notification settings page, if this app has one. */
  settingsHref?: string;
  /** Categories offered in the filter (defaults to all). */
  categories?: readonly string[];
}) {
  const { t, locale, formatDate } = useI18n();
  const router = useRouter();
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [category, setCategory] = useState("");
  const params = new URLSearchParams();
  if (unreadOnly) params.set("unread", "1");
  if (category) params.set("category", category);
  const qs = params.toString();
  const { query, pager } = usePaged<NotificationItem>(qs ? `${endpoint}?${qs}` : endpoint);
  const { run, busy } = useMutation();
  const unread = query.meta?.unread ?? 0;

  async function open(n: NotificationItem) {
    if (!n.read_at) await api(`/api/backend/notifications/${n.id}/read`, { method: "POST", locale }).catch(() => undefined);
    // Deep links are relative app paths only (the backend drops anything else).
    if (n.data?.path && n.data.path.startsWith("/") && !n.data.path.startsWith("//")) router.push(localePath(locale, `${n.data.path}`));
    else query.reload();
  }

  return (
    <Card
      title={
        <span className="flex items-center gap-2">
          {title}
          {unread > 0 && <Badge tone="gold">{t("notify.unreadCount", { count: unread })}</Badge>}
        </span>
      }
      actions={
        <div className="flex flex-wrap gap-2">
          {settingsHref && (
            <Link href={settingsHref} className="inline-flex min-h-touch items-center rounded-md px-3 text-link">
              {t("notify.settings.link")}
            </Link>
          )}
          <Button
            variant="secondary"
            disabled={unread === 0}
            loading={busy === "all"}
            onClick={async () => (await run("all", "/api/backend/notifications/read-all", "POST", {}, t("family.notifications.allRead"))) && query.reload()}
          >
            {t("family.notifications.markAll")}
          </Button>
        </div>
      }
    >
      <div className="mb-4 flex flex-wrap items-end gap-4">
        <Checkbox label={t("notify.unreadOnly")} checked={unreadOnly} onChange={(e) => setUnreadOnly(e.target.checked)} />
        <label className="flex items-center gap-2 text-sm">
          <span className="text-muted">{t("notify.category")}</span>
          <Select className="w-auto" value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="">{t("notify.allCategories")}</option>
            {(categories ?? NOTIFICATION_CATEGORIES).map((c) => (
              <option key={c} value={c}>
                {t(`notify.cat.${c}`)}
              </option>
            ))}
          </Select>
        </label>
      </div>
      <QueryView query={query} empty={(d) => d.length === 0}>
        {(items) => (
          <ul className="divide-y divide-line">
            {items.map((n) => (
              <li key={n.id}>
                <button type="button" onClick={() => open(n)} className="flex w-full min-h-touch flex-col items-start gap-1 py-3 text-left hover:bg-blue-50/40">
                  <span className="flex flex-wrap items-center gap-2 font-medium">
                    {!n.read_at && <span className="h-2 w-2 rounded-full bg-gold-500" aria-hidden="true" />}
                    {!n.read_at && <span className="sr-only">{t("family.notifications.unread")}</span>}
                    {n.title}
                    {n.category && <Badge>{t(`notify.cat.${n.category}`)}</Badge>}
                  </span>
                  <span className="text-sm text-muted">{n.body}</span>
                  <span className="text-xs text-muted">{formatDate(n.created_at)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </QueryView>
      <div className="mt-4">{pager}</div>
    </Card>
  );
}

interface ChannelState {
  enabled: boolean;
  locked: boolean;
  available: boolean;
}

interface PreferenceRow {
  category: string;
  label: string;
  essential: boolean;
  channels: Record<Channel, ChannelState>;
}

/** Per-category channel choices. Locked channels (essential categories) and channels the platform
    cannot use right now are shown but cannot be changed. */
export function NotificationSettings({ categories }: { categories?: readonly string[] }) {
  const { t } = useI18n();
  const query = useApiQuery<PreferenceRow[]>("/api/backend/notifications/preferences");
  const [draft, setDraft] = useState<Record<string, Record<string, boolean>>>({});
  const { run, busy } = useMutation();
  useEffect(() => setDraft({}), [query.data]);

  function value(row: PreferenceRow, ch: Channel) {
    return draft[row.category]?.[ch] ?? row.channels[ch].enabled;
  }
  function toggle(row: PreferenceRow, ch: Channel, on: boolean) {
    setDraft((d) => ({ ...d, [row.category]: { ...d[row.category], [ch]: on } }));
  }
  const changed = Object.keys(draft).length > 0;

  return (
    <Card title={t("notify.settings.title")}>
      <p className="mb-4 text-sm text-muted">{t("notify.settings.intro")}</p>
      <QueryView query={query}>
        {(rows) => {
          const shown = categories ? rows.filter((r) => categories.includes(r.category)) : rows;
          return (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const res = await run("save", "/api/backend/notifications/preferences", "PUT", { preferences: draft });
                if (res) query.setData(res.data as PreferenceRow[]);
              }}
              className="space-y-4"
            >
              <ul className="divide-y divide-line">
                {shown.map((row) => (
                  <li key={row.category} className="py-4">
                    <fieldset>
                      <legend className="font-medium">
                        {t(`notify.cat.${row.category}`)}{" "}
                        {row.essential && <Badge tone="info">{t("notify.settings.essential")}</Badge>}
                      </legend>
                      <div className="mt-2 grid gap-2 sm:grid-cols-4">
                        {CHANNELS.map((ch) => {
                          const state = row.channels[ch];
                          const hint = state.locked ? t("notify.settings.locked") : !state.available ? t("notify.settings.unavailable") : undefined;
                          return (
                            <Checkbox
                              key={ch}
                              label={t(`notify.channel.${ch}`)}
                              hint={hint}
                              checked={value(row, ch)}
                              disabled={state.locked || !state.available}
                              onChange={(e) => toggle(row, ch, e.target.checked)}
                            />
                          );
                        })}
                      </div>
                    </fieldset>
                  </li>
                ))}
              </ul>
              <p className="text-sm text-muted">{t("notify.settings.honest")}</p>
              <Button type="submit" disabled={!changed} loading={busy === "save"}>
                {t("notify.settings.save")}
              </Button>
            </form>
          );
        }}
      </QueryView>
    </Card>
  );
}
