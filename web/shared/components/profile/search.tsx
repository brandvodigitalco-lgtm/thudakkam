"use client";

import { Button, Card, FormField, Input, Select, useI18n } from "@thudakkam/shared/components";
import { type FormEvent, useState } from "react";

import { useRefList } from "./common";

/** Discovery filters (Phase 2 SearchSerializer). Filters only narrow the eligible results. */
export interface SearchForm {
  age_min: string;
  age_max: string;
  religion: string;
  community: string;
  sub_community: string;
  nakshatra: string;
  rashi: string;
  mother_tongue: string;
  country: string;
  marital_status: string;
  education_level: string;
  city: string;
}

export const EMPTY_SEARCH: SearchForm = { age_min: "", age_max: "", religion: "", community: "", sub_community: "", nakshatra: "", rashi: "", mother_tongue: "", country: "", marital_status: "", education_level: "", city: "" };

/** Query string for the applied filters ("" when none). */
export function searchQuery(form: SearchForm): string {
  return new URLSearchParams(Object.entries(form).filter(([, v]) => v !== "")).toString();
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

export function SearchFilters({ onApply, initial = EMPTY_SEARCH }: { onApply: (form: SearchForm) => void; initial?: SearchForm }) {
  const { t } = useI18n();
  const [form, setForm] = useState<SearchForm>(initial);
  const religions = useRefList("religions");
  // Community lists depend on the choice above them; nothing is fetched until a parent is chosen.
  const communities = useRefList(form.religion ? `communities?religion=${form.religion}` : undefined);
  const subCommunities = useRefList(form.community ? `sub-communities?community=${form.community}` : undefined);
  const nakshatras = useRefList("nakshatras");
  const rashis = useRefList("rashis");
  const languages = useRefList("languages");
  const countries = useRefList("countries");
  const set = (k: keyof SearchForm) => (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value });

  function submit(e: FormEvent) {
    e.preventDefault();
    onApply(form);
  }

  return (
    <Card title={t("guardian.discovery.filters")}>
      <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <FormField label={t("prefs.ageMin")}>
          <Input type="number" min={18} max={99} value={form.age_min} onChange={set("age_min")} />
        </FormField>
        <FormField label={t("prefs.ageMax")}>
          <Input type="number" min={18} max={99} value={form.age_max} onChange={set("age_max")} />
        </FormField>
        <FormField label={t("profile.field.religion")}>
          <Select value={form.religion} onChange={(e) => setForm({ ...form, religion: e.target.value, community: "", sub_community: "" })}>
            <option value="">{t("guardian.discovery.any")}</option>
            {religions.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField label={t("profile.field.community")}>
          <Select value={form.community} disabled={!form.religion} onChange={(e) => setForm({ ...form, community: e.target.value, sub_community: "" })}>
            <option value="">{t("guardian.discovery.any")}</option>
            {communities.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField label={t("profile.field.sub_community")}>
          <Select value={form.sub_community} disabled={!form.community} onChange={set("sub_community")}>
            <option value="">{t("guardian.discovery.any")}</option>
            {subCommunities.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField label={t("profile.field.nakshatra")}>
          <Select value={form.nakshatra} onChange={set("nakshatra")}>
            <option value="">{t("guardian.discovery.any")}</option>
            {nakshatras.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField label={t("profile.field.rashi")}>
          <Select value={form.rashi} onChange={set("rashi")}>
            <option value="">{t("guardian.discovery.any")}</option>
            {rashis.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField label={t("profile.field.mother_tongue")}>
          <Select value={form.mother_tongue} onChange={set("mother_tongue")}>
            <option value="">{t("guardian.discovery.any")}</option>
            {languages.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField label={t("profile.field.current_country")}>
          <Select value={form.country} onChange={set("country")}>
            <option value="">{t("guardian.discovery.any")}</option>
            {countries.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField label={t("profile.field.marital_status")}>
          <Select value={form.marital_status} onChange={set("marital_status")}>
            <option value="">{t("guardian.discovery.any")}</option>
            {["never_married", "divorced", "widowed", "awaiting_divorce", "annulled"].map((m) => (
              <option key={m} value={m}>
                {t(`profile.opt.${m}`)}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField label={t("profile.field.education_level")}>
          <Select value={form.education_level} onChange={set("education_level")}>
            <option value="">{t("guardian.discovery.any")}</option>
            {["high_school", "diploma", "bachelors", "masters", "doctorate", "other"].map((m) => (
              <option key={m} value={m}>
                {t(`profile.opt.${m}`)}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField label={t("profile.field.city")}>
          <Input value={form.city} maxLength={100} onChange={set("city")} />
        </FormField>
        <div className="flex flex-wrap gap-2 sm:col-span-2 lg:col-span-4">
          <Button type="submit">{t("guardian.discovery.search")}</Button>
          <Button
            type="button"
            variant="ghost"
            onClick={() => {
              setForm(EMPTY_SEARCH);
              onApply(EMPTY_SEARCH);
            }}
          >
            {t("guardian.discovery.clear")}
          </Button>
        </div>
      </form>
    </Card>
  );
}
