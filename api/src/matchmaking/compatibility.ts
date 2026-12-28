/**
 * Compatibility explanation (port of backend/matchmaking/compatibility.py). Explains a profile
 * against the viewer's own preferences only, from the card the viewer may already see: hidden
 * cultural details are `not_shared`, never a match or a mismatch.
 */
import { PREFERENCE_CHOICE_KEYS, PREFERENCE_CHOICES } from "../candidates/fields.js";
import { REF_FILTERS, type Preferences } from "./eligibility.js";

const REF_CARD_KEYS: Record<string, string> = {
  religions: "religion",
  communities: "community",
  sub_communities: "sub_community",
  mother_tongues: "mother_tongue",
  nakshatras: "nakshatra",
  rashis: "rashi",
  states: "current_state",
};

export interface Criterion {
  key: string;
  status: "match" | "no_match" | "not_specified" | "not_shared";
  hard: boolean;
}

export function explain(prefs: Preferences | null, card: Record<string, unknown>) {
  const criteria: Criterion[] = [];
  if (prefs) {
    const must = new Set(prefs.must_have ?? []);
    if (prefs.age_min || prefs.age_max) {
      const age = card.age as number | null;
      const ok = age !== null && (!prefs.age_min || age >= prefs.age_min) && (!prefs.age_max || age <= prefs.age_max);
      criteria.push({ key: "age", status: age === null ? "not_specified" : ok ? "match" : "no_match", hard: true });
    }
    if (prefs.marital_statuses?.length) {
      const value = card.marital_status as string;
      criteria.push({ key: "marital_status", status: !value ? "not_specified" : prefs.marital_statuses.includes(value) ? "match" : "no_match", hard: true });
    }
    if (prefs.countries.length) {
      const country = card.current_country as { id: string } | null;
      criteria.push({ key: "country", status: !country ? "not_specified" : prefs.countries.includes(country.id) ? "match" : "no_match", hard: true });
    }
    if (prefs.height_min_cm || prefs.height_max_cm) {
      const height = card.height_cm as number | null;
      const ok = height !== null && (!prefs.height_min_cm || height >= prefs.height_min_cm) && (!prefs.height_max_cm || height <= prefs.height_max_cm);
      criteria.push({ key: "height", status: height === null ? "not_specified" : ok ? "match" : "no_match", hard: must.has("height") });
    }
    for (const [key] of REF_FILTERS) {
      const wanted = prefs[key];
      if (!wanted.length) continue;
      const cardKey = REF_CARD_KEYS[key]!;
      let status: Criterion["status"];
      if (!(cardKey in card)) status = "not_shared";
      else if (card[cardKey] === null) status = "not_specified";
      else status = wanted.includes((card[cardKey] as { id: string }).id) ? "match" : "no_match";
      criteria.push({ key, status, hard: must.has(key) });
    }
    for (const key of PREFERENCE_CHOICE_KEYS) {
      if (!prefs[key]?.length) continue;
      const cardKey = PREFERENCE_CHOICES[key][0];
      const value = card[cardKey] as string | undefined;
      const status = !(cardKey in card) ? "not_shared" : !value ? "not_specified" : prefs[key].includes(value) ? "match" : "no_match";
      criteria.push({ key, status, hard: must.has(key) });
    }
  }
  const considered = criteria.filter((c) => c.status === "match" || c.status === "no_match");
  return { criteria, matched: considered.filter((c) => c.status === "match").length, considered: considered.length };
}
