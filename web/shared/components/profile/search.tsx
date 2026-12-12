"use client";

import { Button, Card, FormField, Input, Select, useI18n } from "@thudakkam/shared/components";
import { type FormEvent, type ReactNode, useState } from "react";

import { useRefList } from "./common";

/** Discovery filters. Filters only narrow the mutually eligible results; every one is optional
 * and the backend validates each of them again. */
export interface SearchForm {
  q: string;
  age_min: string;
  age_max: string;
  height_min: string;
  height_max: string;
  religion: string;
  community: string;
  sub_community: string;
  nakshatra: string;
  rashi: string;
  mother_tongue: string;
  country: string;
  state: string;
  district: string;
  city: string;
  marital_status: string;
  education_level: string;
  employer_type: string;
  diet: string;
  smoking: string;
  drinking: string;
  willing_to_relocate: string;
  native: string;
  work_country: string;
  sort: string;
}

export const EMPTY_SEARCH: SearchForm = {
  q: "",
  age_min: "",
  age_max: "",
  height_min: "",
  height_max: "",
  religion: "",
  community: "",
  sub_community: "",
  nakshatra: "",
  rashi: "",
  mother_tongue: "",
  country: "",
  state: "",
  district: "",
  city: "",
  marital_status: "",
  education_level: "",
  employer_type: "",
  diet: "",
  smoking: "",
  drinking: "",
  willing_to_relocate: "",
  native: "",
  work_country: "",
  sort: "",
};

export const SORT_OPTIONS = ["newest", "recently_updated", "age_asc", "age_desc"] as const;

/** Query string for the applied filters ("" when none). */
export function searchQuery(form: SearchForm): string {
  return new URLSearchParams(Object.entries(form).filter(([, v]) => v !== "")).toString();
}

/** Applied filters without the sort order, as an object (for saving a search). */
export function searchParamsOf(form: SearchForm): Record<string, string> {
  return Object.fromEntries(Object.entries(form).filter(([, v]) => v !== ""));
}

/** A saved search's stored parameters back into a form. Unknown keys are dropped. */
export function formFromParams(params: Record<string, string>): SearchForm {
  const form = { ...EMPTY_SEARCH };
  for (const key of Object.keys(EMPTY_SEARCH) as (keyof SearchForm)[]) {
    const value = params[key];
    if (typeof value === "string" || typeof value === "number") form[key] = String(value).slice(0, 100);
  }
  return form;
}

/** Filters carried in a link (e.g. the public homepage's quick search). Unknown keys are dropped
 * and values are length-capped; the backend validates every filter again. */
export function searchFromParams(params: URLSearchParams): SearchForm | null {
  const form = { ...EMPTY_SEARCH };
  let any = false;
  for (const key of Object.keys(EMPTY_SEARCH) as (keyof SearchForm)[]) {
    const value = params.get(key)?.trim().slice(0, 100);
    if (value) {
      form[key] = value;
      any = true;
    }
  }
  return any ? form : null;
}

/** How many filters (not the sort order) are set. */
export function activeFilterCount(form: SearchForm): number {
  return Object.entries(form).filter(([k, v]) => k !== "sort" && v !== "").length;
}

const ADVANCED_KEYS: (keyof SearchForm)[] = [
  "height_min",
  "height_max",
  "community",
  "sub_community",
  "nakshatra",
  "rashi",
  "mother_tongue",
  "state",
  "district",
  "city",
  "marital_status",
  "education_level",
  "employer_type",
  "diet",
  "smoking",
  "drinking",
  "willing_to_relocate",
  "native",
  "work_country",
];

function Group({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <fieldset className="space-y-3 rounded-2xl border border-line/70 p-4">
      <legend className="px-1 text-sm font-semibold text-fg">{title}</legend>
      {note && <p className="text-sm text-muted">{note}</p>}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{children}</div>
    </fieldset>
  );
}

function RefOptions({ items }: { items: { id: string; name: string }[] }) {
  const { t } = useI18n();
  return (
    <>
      <option value="">{t("guardian.discovery.any")}</option>
      {items.map((r) => (
        <option key={r.id} value={r.id}>
          {r.name}
        </option>
      ))}
    </>
  );
}

function ChoiceOptions({ values }: { values: readonly string[] }) {
  const { t } = useI18n();
  return (
    <>
      <option value="">{t("guardian.discovery.any")}</option>
      {values.map((m) => (
        <option key={m} value={m}>
          {t(`profile.opt.${m}`)}
        </option>
      ))}
    </>
  );
}

/**
 * Quick filters (keyword, age, religion, country) with grouped advanced filters behind a toggle.
 * Location lists depend on the choice above them: country, then state, then district; nothing is
 * fetched until a parent is chosen.
 */
export function SearchFilters({
  onApply,
  initial = EMPTY_SEARCH,
  submitLabel,
  extraActions,
}: {
  onApply: (form: SearchForm) => void;
  initial?: SearchForm;
  submitLabel?: string;
  extraActions?: (form: SearchForm) => ReactNode;
}) {
  const { t } = useI18n();
  const [form, setForm] = useState<SearchForm>(initial);
  const [advanced, setAdvanced] = useState(() => ADVANCED_KEYS.some((k) => initial[k] !== ""));
  const religions = useRefList("religions");
  const communities = useRefList(advanced && form.religion ? `communities?religion=${form.religion}` : undefined);
  const subCommunities = useRefList(advanced && form.community ? `sub-communities?community=${form.community}` : undefined);
  const nakshatras = useRefList(advanced ? "nakshatras" : undefined);
  const rashis = useRefList(advanced ? "rashis" : undefined);
  const languages = useRefList(advanced ? "languages" : undefined);
  const countries = useRefList("countries") as { id: string; name: string; iso2?: string }[];
  const iso2 = countries.find((c) => c.id === form.country)?.iso2;
  const states = useRefList(advanced && iso2 ? `locations?country=${iso2}&parent=none` : undefined);
  const districts = useRefList(advanced && iso2 && form.state ? `locations?country=${iso2}&parent=${form.state}` : undefined);
  const homeDistricts = useRefList(advanced ? "locations?country=IN&type=district" : undefined);
  const set = (k: keyof SearchForm) => (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value });

  function submit(e: FormEvent) {
    e.preventDefault();
    onApply(form);
  }

  return (
    <Card title={t("match.search.quick")}>
      <form onSubmit={submit} className="space-y-5">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="sm:col-span-2 lg:col-span-4">
            <FormField label={t("match.search.keyword")} hint={t("match.search.keywordHint")}>
              <Input type="search" value={form.q} maxLength={60} onChange={set("q")} />
            </FormField>
          </div>
          <FormField label={t("prefs.ageMin")}>
            <Input type="number" inputMode="numeric" min={18} max={99} value={form.age_min} onChange={set("age_min")} />
          </FormField>
          <FormField label={t("prefs.ageMax")}>
            <Input type="number" inputMode="numeric" min={18} max={99} value={form.age_max} onChange={set("age_max")} />
          </FormField>
          <FormField label={t("profile.field.religion")}>
            <Select value={form.religion} onChange={(e) => setForm({ ...form, religion: e.target.value, community: "", sub_community: "" })}>
              <RefOptions items={religions} />
            </Select>
          </FormField>
          <FormField label={t("profile.field.current_country")}>
            <Select value={form.country} onChange={(e) => setForm({ ...form, country: e.target.value, state: "", district: "" })}>
              <RefOptions items={countries} />
            </Select>
          </FormField>
        </div>

        <div>
          <Button type="button" variant="ghost" aria-expanded={advanced} aria-controls="th-advanced-filters" onClick={() => setAdvanced(!advanced)}>
            {advanced ? t("match.search.hideAdvanced") : t("match.search.advanced")}
          </Button>
        </div>

        {advanced && (
          <div id="th-advanced-filters" className="space-y-4">
            <Group title={t("match.search.group.personal")}>
              <FormField label={t("match.search.heightMin")}>
                <Input type="number" inputMode="numeric" min={90} max={250} value={form.height_min} onChange={set("height_min")} />
              </FormField>
              <FormField label={t("match.search.heightMax")}>
                <Input type="number" inputMode="numeric" min={90} max={250} value={form.height_max} onChange={set("height_max")} />
              </FormField>
              <FormField label={t("profile.field.marital_status")}>
                <Select value={form.marital_status} onChange={set("marital_status")}>
                  <ChoiceOptions values={["never_married", "divorced", "widowed", "awaiting_divorce", "annulled"]} />
                </Select>
              </FormField>
              <FormField label={t("profile.field.mother_tongue")}>
                <Select value={form.mother_tongue} onChange={set("mother_tongue")}>
                  <RefOptions items={languages} />
                </Select>
              </FormField>
              <FormField label={t("profile.field.community")}>
                <Select value={form.community} disabled={!form.religion} onChange={(e) => setForm({ ...form, community: e.target.value, sub_community: "" })}>
                  <RefOptions items={communities} />
                </Select>
              </FormField>
              <FormField label={t("profile.field.sub_community")}>
                <Select value={form.sub_community} disabled={!form.community} onChange={set("sub_community")}>
                  <RefOptions items={subCommunities} />
                </Select>
              </FormField>
            </Group>
            <Group title={t("match.search.group.career")}>
              <FormField label={t("profile.field.education_level")}>
                <Select value={form.education_level} onChange={set("education_level")}>
                  <ChoiceOptions values={["high_school", "diploma", "bachelors", "masters", "doctorate", "other"]} />
                </Select>
              </FormField>
              <FormField label={t("profile.field.employer_type")}>
                <Select value={form.employer_type} onChange={set("employer_type")}>
                  <ChoiceOptions values={["private", "government", "business", "self_employed", "not_working"]} />
                </Select>
              </FormField>
              <FormField label={t("profile.field.work_country")}>
                <Select value={form.work_country} onChange={set("work_country")}>
                  <RefOptions items={countries} />
                </Select>
              </FormField>
            </Group>
            <Group title={t("match.search.group.location")}>
              <FormField label={t("match.search.state")} hint={!form.country ? t("match.search.chooseCountry") : undefined}>
                <Select value={form.state} disabled={!form.country} onChange={(e) => setForm({ ...form, state: e.target.value, district: "" })}>
                  <RefOptions items={states} />
                </Select>
              </FormField>
              <FormField label={t("match.search.district")} hint={!form.state ? t("match.search.chooseState") : undefined}>
                <Select value={form.district} disabled={!form.state} onChange={set("district")}>
                  <RefOptions items={districts} />
                </Select>
              </FormField>
              <FormField label={t("profile.field.city")}>
                <Input value={form.city} maxLength={100} onChange={set("city")} />
              </FormField>
              <FormField label={t("match.search.nativeFilter")} hint={t("match.search.nativeNote")}>
                <Select value={form.native} onChange={set("native")}>
                  <RefOptions items={homeDistricts} />
                </Select>
              </FormField>
              <FormField label={t("profile.field.willing_to_relocate")}>
                <Select value={form.willing_to_relocate} onChange={set("willing_to_relocate")}>
                  <ChoiceOptions values={["yes", "no", "maybe"]} />
                </Select>
              </FormField>
            </Group>
            <Group title={t("match.search.group.lifestyle")}>
              <FormField label={t("profile.field.diet")}>
                <Select value={form.diet} onChange={set("diet")}>
                  <ChoiceOptions values={["veg", "non_veg", "eggetarian", "vegan"]} />
                </Select>
              </FormField>
              <FormField label={t("profile.field.smoking")}>
                <Select value={form.smoking} onChange={set("smoking")}>
                  <ChoiceOptions values={["no", "occasionally", "yes"]} />
                </Select>
              </FormField>
              <FormField label={t("profile.field.drinking")}>
                <Select value={form.drinking} onChange={set("drinking")}>
                  <ChoiceOptions values={["no", "occasionally", "yes"]} />
                </Select>
              </FormField>
            </Group>
            <Group title={t("match.search.group.horoscope")} note={t("match.search.horoscopeNote")}>
              <FormField label={t("profile.field.nakshatra")}>
                <Select value={form.nakshatra} onChange={set("nakshatra")}>
                  <RefOptions items={nakshatras} />
                </Select>
              </FormField>
              <FormField label={t("profile.field.rashi")}>
                <Select value={form.rashi} onChange={set("rashi")}>
                  <RefOptions items={rashis} />
                </Select>
              </FormField>
            </Group>
          </div>
        )}

        <div className="flex flex-wrap gap-2">
          <Button type="submit">{submitLabel ?? t("guardian.discovery.search")}</Button>
          <Button
            type="button"
            variant="ghost"
            onClick={() => {
              const cleared = { ...EMPTY_SEARCH, sort: form.sort };
              setForm(cleared);
              onApply(cleared);
            }}
          >
            {t("guardian.discovery.clear")}
          </Button>
          {extraActions?.(form)}
        </div>
      </form>
    </Card>
  );
}
