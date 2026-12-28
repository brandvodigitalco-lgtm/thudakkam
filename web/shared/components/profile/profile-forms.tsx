"use client";

import { Button, Card, ChoicePills, FormField, Input, Select, Textarea, useApiQuery, useI18n } from "@thudakkam/shared/components";
import { type FormEvent, type ReactNode, useCallback, useEffect, useMemo, useState } from "react";

import { useDisplayValue, useHeight } from "./common";
import { type FieldDef, FIELDS, HEIGHTS_CM, REQUIRED_FOR_SUBMISSION, SECTIONS } from "./fields";
import type { ProfileData, Ref } from "./types";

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
    else if (def.type === "height") out[def.name] = v === "" ? null : Number(v);
    else out[def.name] = v;
  }
  return out;
}

interface RefRow extends Ref {
  iso2?: string;
}

/** `rest` carries the id and aria attributes FormField adds, so the label stays linked. */
function RefSelect({ def, values, onChange, onEmpty, ...rest }: { def: FieldDef; values: FormValues; onChange: (v: string) => void; onEmpty?: (name: string, empty: boolean) => void; id?: string; "aria-describedby"?: string; "aria-invalid"?: boolean }) {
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
  // Some choices have nothing below them (a caste without sub-castes, a country without states).
  const empty = path !== null && options.data?.length === 0;
  useEffect(() => onEmpty?.(def.name, empty), [onEmpty, def.name, empty]);
  // Never leave someone in front of an empty list they can't get past.
  if (options.error || countries.error)
    return (
      <Button {...rest} type="button" variant="secondary" onClick={() => (countries.error ? countries.reload() : options.reload())}>
        {t("profile.listFailed")}
      </Button>
    );
  return (
    <Select {...rest} value={value} onChange={(e) => onChange(e.target.value)} disabled={path === null || empty}>
      <option value="">{path === null ? t("profile.chooseParentFirst") : empty ? t("profile.nothingToChoose") : t("common.choose")}</option>
      {(options.data ?? []).map((o) => (
        <option key={o.id} value={o.id}>
          {o.name}
        </option>
      ))}
    </Select>
  );
}

/** Fields whose audience is worth saying next to the box. */
const PRIVATE_HINT: Record<string, string> = {
  annual_income: "profile.hint.sensitive",
  physical_status: "profile.hint.sensitive",
  hobbies: "profile.hint.hobbies",
};

/** Lists short enough to show as buttons. Degrees read better as a list. */
const isTapList = (def: FieldDef) => def.type === "choice" && (def.options?.length ?? 0) <= 6 && def.name !== "education_level";

/** Height in feet and inches; the value stays in centimetres. */
export function HeightSelect({ value, onChange, emptyLabel, ...rest }: { value: string; onChange: (v: string) => void; emptyLabel: string; id?: string; "aria-describedby"?: string; "aria-invalid"?: boolean }) {
  const height = useHeight();
  // A height saved in another way (say 171 cm) stays on the list, so opening a form never changes it.
  const saved = Number(value);
  const options = saved && !HEIGHTS_CM.includes(saved) ? [...HEIGHTS_CM, saved].sort((a, b) => a - b) : HEIGHTS_CM;
  return (
    <Select {...rest} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{emptyLabel}</option>
      {options.map((cm) => (
        <option key={cm} value={cm}>
          {height(cm)}
        </option>
      ))}
    </Select>
  );
}

function FieldInput({
  def,
  values,
  setValue,
  required = REQUIRED_FOR_SUBMISSION.includes(def.name),
  error,
  onEmpty,
  tap = false,
}: {
  def: FieldDef;
  values: FormValues;
  setValue: (name: string, v: string) => void;
  required?: boolean;
  error?: string;
  onEmpty?: (name: string, empty: boolean) => void;
  /** Show short lists as buttons to tap. */
  tap?: boolean;
}) {
  const { t } = useI18n();
  const value = values[def.name] ?? "";
  const label = t(`profile.field.${def.name}`);
  const hint = def.name in PRIVATE_HINT ? t(PRIVATE_HINT[def.name]!) : undefined;
  const optionalLabel = required ? undefined : t("common.optional");
  if (tap && isTapList(def))
    return (
      <ChoicePills
        name={def.name}
        label={label}
        options={def.options!.map((o) => ({ value: o, label: t(`profile.opt.${o}`) }))}
        value={value}
        onChange={(v) => setValue(def.name, v)}
        hint={hint}
        error={error}
        optionalLabel={optionalLabel}
      />
    );
  let control;
  switch (def.type) {
    case "textarea":
      control = <Textarea value={value} maxLength={2000} onChange={(e) => setValue(def.name, e.target.value)} rows={def.name === "about" ? 6 : 3} />;
      break;
    case "height":
      control = <HeightSelect value={value} onChange={(v) => setValue(def.name, v)} emptyLabel={t("common.choose")} />;
      break;
    case "date":
      control = <Input type="date" value={value} onChange={(e) => setValue(def.name, e.target.value)} />;
      break;
    case "choice":
      control = (
        <Select value={value} onChange={(e) => setValue(def.name, e.target.value)}>
          <option value="">{t("common.choose")}</option>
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
          onEmpty={onEmpty}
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
      control = <Input value={value} maxLength={def.maxLength ?? 100} onChange={(e) => setValue(def.name, e.target.value)} />;
  }
  return (
    <FormField label={label} hint={hint} optionalLabel={optionalLabel} error={error}>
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

const ALL_FIELDS = Object.values(FIELDS);

/** Chosen profile fields in one form, for the guided setup. Submitting with nothing changed
 * moves on (onSubmit receives {}); the backend still validates every value it is sent. */
export function WizardFieldsForm({
  fields,
  profile,
  busy,
  onSubmit,
  submitLabel,
  extraActions,
  required = REQUIRED_FOR_SUBMISSION,
  suggested,
}: {
  fields: string[];
  /** Fields that must be filled in before moving on. Lists with nothing to choose are let through. */
  required?: string[];
  /** Starting text for blank fields, for the member to change. Saved only when they move on. */
  suggested?: Record<string, string>;
  profile: ProfileData;
  busy: boolean;
  onSubmit: (changes: Record<string, unknown>) => void;
  submitLabel: string;
  extraActions?: ReactNode;
}) {
  const { t } = useI18n();
  const defs = useMemo(() => fields.map((name) => FIELDS[name]!), [fields]);
  // Every field, not only this page's: a caste list needs the religion chosen on an earlier page,
  // and changing the religion later clears the caste.
  const initial = useMemo(() => Object.fromEntries(ALL_FIELDS.map((d) => [d.name, toFormValue(profile[d.name])])), [profile]);
  const [values, setValues] = useState<FormValues>(() => ({
    ...initial,
    ...Object.fromEntries(Object.entries(suggested ?? {}).filter(([name]) => !initial[name])),
  }));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [emptyLists, setEmptyLists] = useState<Record<string, boolean>>({});
  const onEmpty = useCallback((name: string, empty: boolean) => setEmptyLists((s) => (Boolean(s[name]) === empty ? s : { ...s, [name]: empty })), []);
  const setValue = (name: string, v: string) => {
    setValues((s) => ({ ...s, [name]: v }));
    setErrors((s) => (s[name] ? { ...s, [name]: "" } : s));
  };
  // Someone who isn't working has no job to name.
  const needed = (name: string) => required.includes(name) && !emptyLists[name] && !(name === "occupation" && values.employer_type === "not_working");
  return (
    <form
      noValidate
      className="space-y-6"
      onSubmit={(e) => {
        e.preventDefault();
        // Say what is missing here rather than on the last step.
        const missing = fields.filter((f) => needed(f) && !values[f]?.trim());
        setErrors(Object.fromEntries(missing.map((f) => [f, t(FIELDS[f]!.type === "text" || FIELDS[f]!.type === "textarea" ? "onboarding.needText" : "onboarding.needChoice")])));
        if (missing.length) {
          const formEl = e.currentTarget;
          requestAnimationFrame(() => formEl.querySelector<HTMLElement>("[aria-invalid=true]:not(fieldset), fieldset[aria-invalid=true] input")?.focus());
          return;
        }
        onSubmit(diff(ALL_FIELDS, initial, values));
      }}
    >
      <div className="grid gap-5 sm:grid-cols-2">
        {defs.map((def) => (
          <div key={def.name} className={def.type === "textarea" || (isTapList(def) && (def.options!.length > 3 || def.name === "family_type")) ? "sm:col-span-2" : undefined}>
            <FieldInput tap def={def} values={values} setValue={setValue} required={needed(def.name)} error={errors[def.name] || undefined} onEmpty={onEmpty} />
          </div>
        ))}
      </div>
      <div className="flex flex-wrap gap-2 border-t border-line pt-4">
        <Button type="submit" loading={busy}>
          {submitLabel}
        </Button>
        {extraActions}
      </div>
    </form>
  );
}

/** Read-only section listing with per-section actions. With `onAdd`, blanks become "Add" links. */
const SECTION_ICONS: Record<string, string> = {
  identity: "user",
  personal: "heart",
  religion: "flower",
  location: "pin",
  education_career: "cap",
  about: "notes",
  family: "family",
  horoscope: "moon",
};

export function ProfileSections({
  profile,
  sections,
  actions,
  editing,
  renderForm,
  onAdd,
}: {
  profile: ProfileData;
  onAdd?: (section: string) => void;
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
        <Card key={section} icon={SECTION_ICONS[section]} title={t(`profile.section.${section}`)} actions={editing === section ? null : actions(section)}>
          {editing === section ? (
            renderForm(section)
          ) : (
            <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
              {(SECTIONS[section] ?? []).map((def) => (
                <div key={def.name} className={def.type === "textarea" ? "sm:col-span-2" : undefined}>
                  <dt className="text-sm text-muted">{t(`profile.field.${def.name}`)}</dt>
                  <dd className="whitespace-pre-line">
                    {onAdd && (profile[def.name] === null || profile[def.name] === undefined || profile[def.name] === "") ? (
                      <button type="button" className="font-medium text-link" aria-label={`${t("profile.add")} ${t(`profile.field.${def.name}`)}`} onClick={() => onAdd(section)}>
                        + {t("profile.add")}
                      </button>
                    ) : (
                      show(def.name, profile[def.name])
                    )}
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </Card>
      ))}
    </div>
  );
}
