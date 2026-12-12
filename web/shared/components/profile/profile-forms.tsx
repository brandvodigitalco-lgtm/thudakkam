"use client";

import { Button, Card, Checkbox, FormField, Input, Select, Textarea, useApiQuery, useI18n } from "@thudakkam/shared/components";
import { type FormEvent, type ReactNode, useMemo, useState } from "react";

import { useDisplayValue } from "./common";
import { type FieldDef, REQUIRED_FOR_SUBMISSION, SECTIONS } from "./fields";
import type { Preferences, ProfileData, Ref } from "./types";

type FormValues = Record<string, string>;

function toFormValue(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "object" && "id" in (value as Ref)) return (value as Ref).id;
  return String(value);
}

/** Changed fields only, converted to API values (refs → id or null, numbers → int or null). */
function diff(defs: FieldDef[], initial: FormValues, values: FormValues): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const def of defs) {
    const v = values[def.name] ?? "";
    if (v === (initial[def.name] ?? "")) continue;
    if (def.type === "ref" || def.type === "date") out[def.name] = v || null;
    else if (def.type === "number") out[def.name] = v === "" ? null : Number(v);
    else out[def.name] = v;
  }
  return out;
}

interface RefRow extends Ref {
  iso2?: string;
}

/** `rest` carries the id and aria attributes FormField adds, so the label stays linked. */
function RefSelect({ def, values, onChange, ...rest }: { def: FieldDef; values: FormValues; onChange: (v: string) => void; id?: string; "aria-describedby"?: string; "aria-invalid"?: boolean }) {
  const { t } = useI18n();
  const countries = useApiQuery<RefRow[]>(def.parent?.useIso2 || def.parent?.countryField ? "/api/backend/reference/countries" : null);
  let path: string | null = `/api/backend/reference/${def.ref}`;
  if (def.parent) {
    let parentValue = values[def.parent.field] ?? "";
    if (def.parent.useIso2) parentValue = countries.data?.find((c) => c.id === parentValue)?.iso2 ?? "";
    // Locations also need their country (as ISO code), e.g. districts of a state.
    const countryIso = def.parent.countryField ? (countries.data?.find((c) => c.id === values[def.parent!.countryField!])?.iso2 ?? "") : null;
    path =
      parentValue && countryIso !== ""
        ? `${path}?${def.parent.param}=${encodeURIComponent(parentValue)}${countryIso ? `&country=${countryIso}` : ""}${def.parent.extra ? `&${def.parent.extra}` : ""}`
        : null;
  }
  const options = useApiQuery<RefRow[]>(path);
  const value = values[def.name] ?? "";
  return (
    <Select {...rest} value={value} onChange={(e) => onChange(e.target.value)} disabled={path === null}>
      <option value="">{path === null ? t("profile.chooseParentFirst") : t("common.notSpecified")}</option>
      {(options.data ?? []).map((o) => (
        <option key={o.id} value={o.id}>
          {o.name}
        </option>
      ))}
    </Select>
  );
}

function FieldInput({ def, values, setValue }: { def: FieldDef; values: FormValues; setValue: (name: string, v: string) => void }) {
  const { t } = useI18n();
  const value = values[def.name] ?? "";
  const label = t(`profile.field.${def.name}`);
  let control;
  switch (def.type) {
    case "textarea":
      control = <Textarea value={value} maxLength={2000} onChange={(e) => setValue(def.name, e.target.value)} className="min-h-24" />;
      break;
    case "number":
      control = <Input type="number" inputMode="numeric" min={90} max={250} value={value} onChange={(e) => setValue(def.name, e.target.value)} />;
      break;
    case "date":
      control = <Input type="date" value={value} onChange={(e) => setValue(def.name, e.target.value)} />;
      break;
    case "choice":
      control = (
        <Select value={value} onChange={(e) => setValue(def.name, e.target.value)}>
          <option value="">{t("common.notSpecified")}</option>
          {def.options?.map((o) => (
            <option key={o} value={o}>
              {t(`profile.opt.${o}`)}
            </option>
          ))}
        </Select>
      );
      break;
    case "ref":
      control = (
        <RefSelect
          def={def}
          values={values}
          onChange={(v) => {
            setValue(def.name, v);
            // Changing a parent clears its dependants (e.g. religion → community → sub-community).
            const clear = (name: string) => {
              for (const child of Object.values(SECTIONS).flat().filter((d) => d.parent?.field === name || d.parent?.countryField === name)) {
                setValue(child.name, "");
                clear(child.name);
              }
            };
            clear(def.name);
          }}
        />
      );
      break;
    default:
      control = <Input value={value} maxLength={100} onChange={(e) => setValue(def.name, e.target.value)} />;
  }
  return (
    <FormField label={label} optionalLabel={REQUIRED_FOR_SUBMISSION.includes(def.name) ? undefined : t("common.optional")}>
      {control}
    </FormField>
  );
}

/** Edit one section. `onSubmit` receives only the changed fields. */
export function SectionForm({
  section,
  profile,
  mode,
  busy,
  onSubmit,
  onCancel,
}: {
  section: string;
  profile: ProfileData;
  mode: "edit" | "suggest";
  busy: boolean;
  onSubmit: (changes: Record<string, unknown>, note: string) => void;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  const defs = useMemo(() => SECTIONS[section] ?? [], [section]);
  const initial = useMemo(() => Object.fromEntries(defs.map((d) => [d.name, toFormValue(profile[d.name])])), [defs, profile]);
  const [values, setValues] = useState<FormValues>(initial);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const setValue = (name: string, v: string) => setValues((s) => ({ ...s, [name]: v }));

  function submit(e: FormEvent) {
    e.preventDefault();
    const changes = diff(defs, initial, values);
    if (Object.keys(changes).length === 0) {
      setError(t("profile.noChanges"));
      return;
    }
    setError(null);
    onSubmit(changes, note);
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      {mode === "suggest" && <p className="text-sm text-muted">{t("guardian.profile.suggestExplain")}</p>}
      <div className="grid gap-4 sm:grid-cols-2">
        {defs.map((def) => (
          <div key={def.name} className={def.type === "textarea" ? "sm:col-span-2" : undefined}>
            <FieldInput def={def} values={values} setValue={setValue} />
          </div>
        ))}
      </div>
      {mode === "suggest" && (
        <FormField label={t("guardian.profile.noteForCandidate")} optionalLabel={t("common.optional")}>
          <Textarea value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} className="min-h-20" />
        </FormField>
      )}
      {error && (
        <p role="alert" className="text-sm font-medium text-danger">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" loading={busy}>
          {mode === "edit" ? t("common.save") : t("guardian.profile.sendSuggestion")}
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          {t("common.cancel")}
        </Button>
      </div>
    </form>
  );
}

/** Read-only section listing with per-section actions. */
/** Several profile sections in one form, for the guided setup. Submitting with nothing changed
 * moves on (onSubmit receives {}); the backend still validates every value it is sent. */
export function WizardSectionsForm({
  sections,
  profile,
  busy,
  onSubmit,
  submitLabel,
  extraActions,
}: {
  sections: string[];
  profile: ProfileData;
  busy: boolean;
  onSubmit: (changes: Record<string, unknown>) => void;
  submitLabel: string;
  extraActions?: ReactNode;
}) {
  const { t } = useI18n();
  const defs = useMemo(() => sections.flatMap((s) => SECTIONS[s] ?? []), [sections]);
  const initial = useMemo(() => Object.fromEntries(defs.map((d) => [d.name, toFormValue(profile[d.name])])), [defs, profile]);
  const [values, setValues] = useState<FormValues>(initial);
  const setValue = (name: string, v: string) => setValues((s) => ({ ...s, [name]: v }));
  return (
    <form
      className="space-y-8"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit(diff(defs, initial, values));
      }}
    >
      {sections.map((section) => (
        <fieldset key={section} className="space-y-4">
          <legend className="text-lg font-semibold text-navy-900 dark:text-gold-200">{t(`profile.section.${section}`)}</legend>
          <div className="grid gap-4 sm:grid-cols-2">
            {(SECTIONS[section] ?? []).map((def) => (
              <div key={def.name} className={def.type === "textarea" ? "sm:col-span-2" : undefined}>
                <FieldInput def={def} values={values} setValue={setValue} />
              </div>
            ))}
          </div>
        </fieldset>
      ))}
      <div className="flex flex-wrap gap-2 border-t border-line pt-4">
        <Button type="submit" loading={busy}>
          {submitLabel}
        </Button>
        {extraActions}
      </div>
    </form>
  );
}

export function ProfileSections({
  profile,
  sections,
  actions,
  editing,
  renderForm,
}: {
  profile: ProfileData;
  sections: string[];
  actions: (section: string) => React.ReactNode;
  editing: string | null;
  renderForm: (section: string) => React.ReactNode;
}) {
  const { t } = useI18n();
  const show = useDisplayValue();
  return (
    <div className="space-y-4">
      {sections.map((section) => (
        <Card key={section} title={t(`profile.section.${section}`)} actions={editing === section ? null : actions(section)}>
          {editing === section ? (
            renderForm(section)
          ) : (
            <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
              {(SECTIONS[section] ?? []).map((def) => (
                <div key={def.name} className={def.type === "textarea" ? "sm:col-span-2" : undefined}>
                  <dt className="text-sm text-muted">{t(`profile.field.${def.name}`)}</dt>
                  <dd className="whitespace-pre-line">{show(def.name, profile[def.name])}</dd>
                </div>
              ))}
            </dl>
          )}
        </Card>
      ))}
    </div>
  );
}

const MULTI_REFS: { name: keyof Preferences; ref: string; filterKey?: string }[] = [
  { name: "countries", ref: "countries" },
  { name: "religions", ref: "religions", filterKey: "religions" },
  { name: "communities", ref: "communities", filterKey: "communities" },
  { name: "sub_communities", ref: "sub-communities", filterKey: "sub_communities" },
  { name: "mother_tongues", ref: "languages", filterKey: "mother_tongues" },
  { name: "nakshatras", ref: "nakshatras", filterKey: "nakshatras" },
  { name: "rashis", ref: "rashis", filterKey: "rashis" },
];
const MARITAL = ["never_married", "divorced", "widowed", "awaiting_divorce", "annulled"];
const FILTER_KEYS = ["height", "religions", "communities", "sub_communities", "mother_tongues", "nakshatras", "rashis"];

function MultiRef({ legend, kind, selected, onChange }: { legend: string; kind: string; selected: string[]; onChange: (ids: string[]) => void }) {
  const options = useApiQuery<Ref[]>(`/api/backend/reference/${kind}`);
  return (
    <fieldset>
      <legend className="mb-2 font-medium">{legend}</legend>
      <div className="max-h-48 space-y-1 overflow-y-auto rounded-md border border-line p-2">
        {(options.data ?? []).map((o) => (
          <Checkbox
            key={o.id}
            label={o.name}
            checked={selected.includes(o.id)}
            onChange={(e) => onChange(e.target.checked ? [...selected, o.id] : selected.filter((x) => x !== o.id))}
          />
        ))}
      </div>
    </fieldset>
  );
}

/** Partner preferences editor; submits only changed keys plus the version. */
export function PreferencesForm({
  prefs,
  busy,
  onSubmit,
  submitLabel,
  allowUnchanged = false,
  extraActions,
}: {
  prefs: Preferences;
  busy: boolean;
  onSubmit: (changes: Record<string, unknown>) => void;
  /** Guided setup: "Save and continue" instead of "Save". */
  submitLabel?: string;
  /** Guided setup: submitting with nothing changed just moves on (onSubmit receives {}). */
  allowUnchanged?: boolean;
  extraActions?: ReactNode;
}) {
  const { t } = useI18n();
  const initial = useMemo(
    () => ({
      seeking_genders: prefs.seeking_genders,
      age_min: prefs.age_min?.toString() ?? "",
      age_max: prefs.age_max?.toString() ?? "",
      height_min_cm: prefs.height_min_cm?.toString() ?? "",
      height_max_cm: prefs.height_max_cm?.toString() ?? "",
      marital_statuses: prefs.marital_statuses,
      countries: prefs.countries.map((r) => r.id),
      religions: prefs.religions.map((r) => r.id),
      communities: prefs.communities.map((r) => r.id),
      sub_communities: (prefs.sub_communities ?? []).map((r) => r.id),
      mother_tongues: prefs.mother_tongues.map((r) => r.id),
      nakshatras: prefs.nakshatras.map((r) => r.id),
      rashis: (prefs.rashis ?? []).map((r) => r.id),
      must_have: prefs.must_have,
      include_unspecified: prefs.include_unspecified,
      about_partner: prefs.about_partner,
    }),
    [prefs],
  );
  const [v, setV] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const toggle = (list: string[], item: string, on: boolean) => (on ? [...new Set([...list, item])] : list.filter((x) => x !== item));

  function submit(e: FormEvent) {
    e.preventDefault();
    const changes: Record<string, unknown> = {};
    for (const key of Object.keys(initial) as (keyof typeof initial)[]) {
      if (JSON.stringify(v[key]) === JSON.stringify(initial[key])) continue;
      const value = v[key];
      changes[key] = ["age_min", "age_max", "height_min_cm", "height_max_cm"].includes(key) ? (value === "" ? null : Number(value)) : value;
    }
    if (Object.keys(changes).length === 0 && !allowUnchanged) {
      setError(t("profile.noChanges"));
      return;
    }
    setError(null);
    onSubmit(changes);
  }

  return (
    <form onSubmit={submit} className="space-y-6">
      <fieldset>
        <legend className="mb-2 font-medium">{t("prefs.seeking")}</legend>
        <div className="flex flex-wrap gap-4">
          {["woman", "man"].map((g) => (
            <Checkbox key={g} label={t(`profile.opt.${g}`)} checked={v.seeking_genders.includes(g)} onChange={(e) => setV({ ...v, seeking_genders: toggle(v.seeking_genders, g, e.target.checked) })} />
          ))}
        </div>
      </fieldset>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField label={t("prefs.ageMin")} optionalLabel={t("common.optional")}>
          <Input type="number" min={18} max={99} value={v.age_min} onChange={(e) => setV({ ...v, age_min: e.target.value })} />
        </FormField>
        <FormField label={t("prefs.ageMax")} optionalLabel={t("common.optional")}>
          <Input type="number" min={18} max={99} value={v.age_max} onChange={(e) => setV({ ...v, age_max: e.target.value })} />
        </FormField>
        <FormField label={t("prefs.heightMin")} optionalLabel={t("common.optional")}>
          <Input type="number" min={90} max={250} value={v.height_min_cm} onChange={(e) => setV({ ...v, height_min_cm: e.target.value })} />
        </FormField>
        <FormField label={t("prefs.heightMax")} optionalLabel={t("common.optional")}>
          <Input type="number" min={90} max={250} value={v.height_max_cm} onChange={(e) => setV({ ...v, height_max_cm: e.target.value })} />
        </FormField>
      </div>
      <fieldset>
        <legend className="mb-2 font-medium">{t("prefs.maritalStatuses")}</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {MARITAL.map((m) => (
            <Checkbox key={m} label={t(`profile.opt.${m}`)} checked={v.marital_statuses.includes(m)} onChange={(e) => setV({ ...v, marital_statuses: toggle(v.marital_statuses, m, e.target.checked) })} />
          ))}
        </div>
      </fieldset>
      <div className="grid gap-4 md:grid-cols-2">
        {MULTI_REFS.map((m) => (
          <MultiRef
            key={m.name}
            legend={t(`prefs.${m.name}`)}
            kind={m.ref}
            selected={v[m.name as keyof typeof v] as string[]}
            onChange={(ids) => setV({ ...v, [m.name]: ids })}
          />
        ))}
      </div>
      <fieldset>
        <legend className="mb-1 font-medium">{t("prefs.mustHave")}</legend>
        <p className="mb-2 text-sm text-muted">{t("prefs.mustHaveHint")}</p>
        <div className="grid gap-2 sm:grid-cols-2">
          {FILTER_KEYS.map((k) => (
            <Checkbox key={k} label={t(`prefs.filter.${k}`)} checked={v.must_have.includes(k)} onChange={(e) => setV({ ...v, must_have: toggle(v.must_have, k, e.target.checked) })} />
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend className="mb-1 font-medium">{t("prefs.includeUnspecified")}</legend>
        <p className="mb-2 text-sm text-muted">{t("prefs.includeUnspecifiedHint")}</p>
        <div className="grid gap-2 sm:grid-cols-2">
          {FILTER_KEYS.map((k) => (
            <Checkbox
              key={k}
              label={t(`prefs.filter.${k}`)}
              checked={v.include_unspecified[k] ?? (k !== "height" && k !== "mother_tongues")}
              onChange={(e) => setV({ ...v, include_unspecified: { ...v.include_unspecified, [k]: e.target.checked } })}
            />
          ))}
        </div>
      </fieldset>
      <FormField label={t("prefs.aboutPartner")} optionalLabel={t("common.optional")}>
        <Textarea value={v.about_partner} maxLength={1000} onChange={(e) => setV({ ...v, about_partner: e.target.value })} className="min-h-24" />
      </FormField>
      {error && (
        <p role="alert" className="text-sm font-medium text-danger">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" loading={busy}>
          {submitLabel ?? t("common.save")}
        </Button>
        {extraActions}
      </div>
    </form>
  );
}
