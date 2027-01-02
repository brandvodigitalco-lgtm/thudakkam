"use client";

/* Partner preferences as a list of rows: what it is, what you chose, and Edit. Each editor holds
 * one question with "Any" on top, and saves on its own. Whether a choice is a must, and whether
 * people who left it blank still show, sit next to the choice they belong to. */

import { Button, Card, Checkbox, FormField, Icon, Input, Modal, Select, Textarea, useApiQuery, useI18n } from "@thudakkam/shared/components";
import { type ReactNode, useState } from "react";

import { useHeight } from "./common";
import { DIETS, DOSHAM_CHOICES, EDUCATION_LEVELS, EMPLOYER_TYPES, HABITS, INCOME_BANDS, MARITAL_STATUSES, PHYSICAL_STATUSES } from "./fields";
import { HeightSelect } from "./profile-forms";
import type { Preferences, Ref } from "./types";

type Row = { key: string } & (
  | { kind: "age" }
  | { kind: "height"; filter: string }
  /** `filter` is missing where a choice always counts (looking for, marital status, country). */
  | { kind: "choices"; options: string[]; filter?: string }
  | { kind: "refs"; list: string; filter?: string }
  | { kind: "text" }
);

const choices = (key: string, options: string[]): Row => ({ key, kind: "choices", options, filter: key });
const refs = (key: string, list: string): Row => ({ key, kind: "refs", list, filter: key });

const GROUP_ICONS: Record<string, string> = { basic: "user", religion: "flower", work: "cap", location: "pin", about: "notes" };

const GROUPS: { key: string; rows: Row[] }[] = [
  {
    key: "basic",
    rows: [
      { key: "seeking_genders", kind: "choices", options: ["woman", "man"] },
      { key: "age", kind: "age" },
      { key: "height", kind: "height", filter: "height" },
      { key: "marital_statuses", kind: "choices", options: MARITAL_STATUSES },
      refs("mother_tongues", "languages"),
      choices("physical_statuses", PHYSICAL_STATUSES),
      choices("diets", DIETS),
      choices("drinking", HABITS),
      choices("smoking", HABITS),
    ],
  },
  {
    key: "religion",
    rows: [refs("religions", "religions"), refs("communities", "communities"), refs("sub_communities", "sub-communities"), refs("nakshatras", "nakshatras"), refs("rashis", "rashis"), choices("doshams", DOSHAM_CHOICES)],
  },
  { key: "work", rows: [choices("education_levels", EDUCATION_LEVELS), choices("employer_types", EMPLOYER_TYPES), choices("annual_incomes", INCOME_BANDS)] },
  { key: "location", rows: [{ key: "countries", kind: "refs", list: "countries" }, refs("states", "locations?country=IN&type=state")] },
  { key: "about", rows: [{ key: "about_partner", kind: "text" }] },
];

/** The API's defaults for people who left something blank (matchmaking/eligibility.ts). */
const showsBlanks = (prefs: Preferences, filter: string) => prefs.include_unspecified[filter] ?? !["height", "mother_tongues"].includes(filter);

/** Details most members keep private, so "blank" is common. */
const OFTEN_PRIVATE = new Set(["annual_incomes", "physical_statuses"]);

/** Below this a list is short enough to read without a search box. */
const SEARCH_FROM = 12;

const valueOf = (prefs: Preferences, key: string) => prefs[key as keyof Preferences];

function useSummary(prefs: Preferences) {
  const { t } = useI18n();
  const height = useHeight();
  const range = (from: string | null, to: string | null) =>
    from && to ? t("prefs.fromTo", { from, to }) : from ? t("prefs.from", { from }) : to ? t("prefs.upTo", { to }) : "";
  return (row: Row): string => {
    if (row.kind === "age") {
      const { age_min: a, age_max: b } = prefs;
      return a || b ? t("prefs.years", { range: range(a ? String(a) : null, b ? String(b) : null) }) : "";
    }
    if (row.kind === "height") {
      const { height_min_cm: a, height_max_cm: b } = prefs;
      return range(a ? height(a, false) : null, b ? height(b, false) : null);
    }
    if (row.kind === "text") return prefs.about_partner;
    if (row.kind === "refs") return (valueOf(prefs, row.key) as Ref[]).map((r) => r.name).join(", ");
    const chosen = valueOf(prefs, row.key) as string[];
    return row.options.filter((o) => chosen.includes(o)).map((o) => t(`profile.opt.${o}`)).join(", ");
  };
}

function OptionList({ options, selected, onChange, allowAny }: { options: { id: string; name: string }[]; selected: string[]; onChange: (ids: string[]) => void; allowAny: boolean }) {
  const { t } = useI18n();
  const [q, setQ] = useState("");
  const query = q.trim().toLowerCase();
  const shown = query ? options.filter((o) => o.name.toLowerCase().includes(query)) : options;
  return (
    <div className="space-y-3">
      {options.length >= SEARCH_FROM && <Input type="search" aria-label={t("prefs.findInList")} placeholder={t("prefs.findInList")} value={q} onChange={(e) => setQ(e.target.value)} />}
      <div className="max-h-[45vh] space-y-3 overflow-y-auto rounded-2xl border border-line p-4">
        {allowAny && !query && <Checkbox label={<strong>{t("prefs.any")}</strong>} checked={selected.length === 0} onChange={() => onChange([])} />}
        {shown.map((o) => (
          <Checkbox
            key={o.id}
            label={o.name}
            checked={selected.includes(o.id)}
            onChange={(e) => onChange(e.target.checked ? [...selected, o.id] : selected.filter((x) => x !== o.id))}
          />
        ))}
        {shown.length === 0 && <p className="text-sm text-muted">{t("prefs.noneFound")}</p>}
      </div>
    </div>
  );
}

function RefOptionList({ list, ...rest }: { list: string; selected: string[]; onChange: (ids: string[]) => void }) {
  const options = useApiQuery<Ref[]>(`/api/backend/reference/${list}`);
  return <OptionList options={options.data ?? []} allowAny {...rest} />;
}

const toNumber = (v: string) => (v === "" ? null : Number(v));
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function AgeRange({ from, to, onChange }: { from: string; to: string; onChange: (from: string, to: string) => void }) {
  const { t } = useI18n();
  const ages = Array.from({ length: 63 }, (_, i) => String(18 + i));
  const select = (label: string, value: string, set: (v: string) => void) => (
    <FormField label={label}>
      <Select value={value} onChange={(e) => set(e.target.value)}>
        <option value="">{t("prefs.any")}</option>
        {(value && !ages.includes(value) ? [...ages, value] : ages).map((a) => (
          <option key={a} value={a}>
            {a}
          </option>
        ))}
      </Select>
    </FormField>
  );
  return (
    <div className="grid grid-cols-2 gap-4">
      {select(t("prefs.ageMin"), from, (v) => onChange(v, to))}
      {select(t("prefs.ageMax"), to, (v) => onChange(from, v))}
    </div>
  );
}

function Editor({ row, prefs, busy, onSave, onClose }: { row: Row; prefs: Preferences; busy: boolean; onSave: (changes: Record<string, unknown>) => void; onClose: () => void }) {
  const { t } = useI18n();
  const filter = "filter" in row ? row.filter : undefined;
  const [list, setList] = useState<string[]>(() => {
    if (row.kind === "refs") return (valueOf(prefs, row.key) as Ref[]).map((r) => r.id);
    return row.kind === "choices" ? [...(valueOf(prefs, row.key) as string[])] : [];
  });
  const isAge = row.kind === "age";
  const [from, setFrom] = useState(String((isAge ? prefs.age_min : prefs.height_min_cm) ?? ""));
  const [to, setTo] = useState(String((isAge ? prefs.age_max : prefs.height_max_cm) ?? ""));
  const [text, setText] = useState(prefs.about_partner);
  const [must, setMust] = useState(filter ? prefs.must_have.includes(filter) : false);
  const [blanks, setBlanks] = useState(filter ? showsBlanks(prefs, filter) : false);

  const isRange = row.kind === "age" || row.kind === "height";
  const wrongOrder = isRange && from !== "" && to !== "" && Number(from) > Number(to);
  const nothingChosen = isRange ? !from && !to : row.kind !== "text" && list.length === 0;
  const needsOne = row.key === "seeking_genders" && nothingChosen;

  function save() {
    const changes: Record<string, unknown> = {};
    if (isRange) {
      const [lo, hi] = isAge ? (["age_min", "age_max"] as const) : (["height_min_cm", "height_max_cm"] as const);
      if (toNumber(from) !== prefs[lo]) changes[lo] = toNumber(from);
      if (toNumber(to) !== prefs[hi]) changes[hi] = toNumber(to);
    } else if (row.kind === "text") {
      if (text !== prefs.about_partner) changes.about_partner = text;
    } else {
      const before = row.kind === "refs" ? (valueOf(prefs, row.key) as Ref[]).map((r) => r.id) : (valueOf(prefs, row.key) as string[]);
      if (!same([...before].sort(), [...list].sort())) changes[row.key] = list;
    }
    if (filter) {
      // "Any" can't be a must.
      const nowMust = must && !nothingChosen;
      if (nowMust !== prefs.must_have.includes(filter)) changes.must_have = nowMust ? [...prefs.must_have, filter] : prefs.must_have.filter((k) => k !== filter);
      if (nowMust && blanks !== showsBlanks(prefs, filter)) changes.include_unspecified = { ...prefs.include_unspecified, [filter]: blanks };
    }
    if (Object.keys(changes).length === 0) onClose();
    else onSave(changes);
  }

  let body: ReactNode;
  if (row.kind === "age") body = <AgeRange from={from} to={to} onChange={(a, b) => { setFrom(a); setTo(b); }} />;
  else if (row.kind === "height")
    body = (
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField label={t("prefs.heightMin")}>
          <HeightSelect value={from} onChange={setFrom} emptyLabel={t("prefs.any")} />
        </FormField>
        <FormField label={t("prefs.heightMax")}>
          <HeightSelect value={to} onChange={setTo} emptyLabel={t("prefs.any")} />
        </FormField>
      </div>
    );
  else if (row.kind === "text")
    body = (
      <FormField label={t("prefs.aboutPartner")} hint={t("prefs.aboutHint")}>
        <Textarea value={text} maxLength={1000} onChange={(e) => setText(e.target.value)} />
      </FormField>
    );
  else if (row.kind === "refs") body = <RefOptionList list={row.list} selected={list} onChange={setList} />;
  else body = <OptionList options={row.options.map((o) => ({ id: o, name: t(`profile.opt.${o}`) }))} selected={list} onChange={setList} allowAny={row.key !== "seeking_genders"} />;

  return (
    <Modal
      open
      title={t(`prefs.row.${row.key}`)}
      onClose={onClose}
      footer={
        <Button loading={busy} disabled={wrongOrder || needsOne} onClick={save}>
          {t("common.save")}
        </Button>
      }
    >
      {body}
      {wrongOrder && (
        <p role="alert" className="text-sm font-medium text-danger">
          {t("prefs.wrongOrder")}
        </p>
      )}
      {filter && !nothingChosen && (
        <div className="space-y-3 rounded-2xl bg-bg p-4">
          <Checkbox label={t("prefs.must")} hint={t("prefs.mustHint")} checked={must} onChange={(e) => setMust(e.target.checked)} />
          {must && <Checkbox label={t("prefs.blanks")} hint={OFTEN_PRIVATE.has(row.key) ? t("prefs.oftenPrivate") : undefined} checked={blanks} onChange={(e) => setBlanks(e.target.checked)} />}
        </div>
      )}
    </Modal>
  );
}

/** Partner preferences. `onSubmit` receives only what changed in the row that was saved; when it
 * reports success the parent passes the new `prefs`, which closes the editor. */
export function PreferencesList({ prefs, busy, onSubmit }: { prefs: Preferences; busy: boolean; onSubmit: (changes: Record<string, unknown>) => void }) {
  const { t } = useI18n();
  const summary = useSummary(prefs);
  // Remember the version an editor was opened on: a newer one means the save went through.
  const [editing, setEditing] = useState<{ row: Row; version: number } | null>(null);
  const open = editing && editing.version === prefs.version ? editing.row : null;
  return (
    <div className="space-y-6">
      {GROUPS.map((group) => (
        <Card key={group.key} icon={GROUP_ICONS[group.key]} title={t(`prefs.group.${group.key}`)}>
          <ul className="-my-2 divide-y divide-line">
            {group.rows.map((row) => {
              const value = summary(row);
              const must = "filter" in row && row.filter ? prefs.must_have.includes(row.filter) && Boolean(value) : false;
              return (
                <li key={row.key} className="flex items-center gap-4 py-3">
                  <div className="min-w-0 flex-1 sm:flex sm:items-baseline sm:gap-4">
                    <p className="text-sm text-muted sm:w-48 sm:shrink-0 sm:text-base">{t(`prefs.row.${row.key}`)}</p>
                    <p className="whitespace-pre-line break-words font-medium">
                      {value || <span className="font-normal text-muted">{t(row.kind === "text" || row.key === "seeking_genders" ? "prefs.notAdded" : "prefs.any")}</span>}
                      {must && <span className="ml-2 inline-block rounded-full bg-gold-50 px-2.5 py-0.5 text-xs font-semibold text-maroon-900 ring-1 ring-gold-200">{t("prefs.mustBadge")}</span>}
                    </p>
                  </div>
                  <button
                    type="button"
                    aria-label={`${t("common.edit")} ${t(`prefs.row.${row.key}`)}`}
                    onClick={() => setEditing({ row, version: prefs.version })}
                    className="inline-flex min-h-touch shrink-0 items-center gap-1.5 rounded-full px-3 font-semibold text-link hover:bg-rose-50 dark:hover:bg-accent-soft"
                  >
                    <Icon name="edit" className="h-4 w-4" />
                    {t("common.edit")}
                  </button>
                </li>
              );
            })}
          </ul>
        </Card>
      ))}
      {open && <Editor key={`${open.key}-${prefs.version}`} row={open} prefs={prefs} busy={busy} onSave={onSubmit} onClose={() => setEditing(null)} />}
    </div>
  );
}

/** The few questions guided setup asks; everything else waits on the preferences page. */
export function QuickPreferencesForm({
  prefs,
  busy,
  onSubmit,
  submitLabel,
  extraActions,
}: {
  prefs: Preferences;
  busy: boolean;
  /** Called with {} when nothing changed, so the step can just move on. */
  onSubmit: (changes: Record<string, unknown>) => void;
  submitLabel: string;
  extraActions?: ReactNode;
}) {
  const { t } = useI18n();
  const [seeking, setSeeking] = useState(prefs.seeking_genders);
  const [from, setFrom] = useState(String(prefs.age_min ?? ""));
  const [to, setTo] = useState(String(prefs.age_max ?? ""));
  const [marital, setMarital] = useState(prefs.marital_statuses);
  const [error, setError] = useState<string | null>(null);
  const toggle = (items: string[], item: string, on: boolean) => (on ? [...items, item] : items.filter((x) => x !== item));
  return (
    <form
      className="space-y-6"
      onChange={() => setError(null)}
      onSubmit={(e) => {
        e.preventDefault();
        if (seeking.length === 0) return setError(t("prefs.chooseSeeking"));
        if (from && to && Number(from) > Number(to)) return setError(t("prefs.wrongOrder"));
        setError(null);
        const changes: Record<string, unknown> = {};
        if (!same([...prefs.seeking_genders].sort(), [...seeking].sort())) changes.seeking_genders = seeking;
        if (!same([...prefs.marital_statuses].sort(), [...marital].sort())) changes.marital_statuses = marital;
        if (toNumber(from) !== prefs.age_min) changes.age_min = toNumber(from);
        if (toNumber(to) !== prefs.age_max) changes.age_max = toNumber(to);
        onSubmit(changes);
      }}
    >
      <fieldset>
        <legend className="mb-2 font-medium">{t("prefs.seeking")}</legend>
        <div className="flex flex-wrap gap-6">
          {["woman", "man"].map((g) => (
            <Checkbox key={g} label={t(`profile.opt.${g}`)} checked={seeking.includes(g)} onChange={(e) => setSeeking(toggle(seeking, g, e.target.checked))} />
          ))}
        </div>
      </fieldset>
      <AgeRange from={from} to={to} onChange={(a, b) => { setFrom(a); setTo(b); }} />
      <fieldset>
        <legend className="mb-2 font-medium">{t("prefs.maritalStatuses")}</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          <Checkbox label={t("prefs.any")} checked={marital.length === 0} onChange={() => setMarital([])} />
          {MARITAL_STATUSES.map((m) => (
            <Checkbox key={m} label={t(`profile.opt.${m}`)} checked={marital.includes(m)} onChange={(e) => setMarital(toggle(marital, m, e.target.checked))} />
          ))}
        </div>
      </fieldset>
      {error && (
        <p role="alert" className="text-sm font-medium text-danger">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2 border-t border-line pt-4">
        <Button type="submit" loading={busy}>
          {submitLabel}
        </Button>
        {extraActions}
      </div>
    </form>
  );
}
