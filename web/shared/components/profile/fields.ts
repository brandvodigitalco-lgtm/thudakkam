/** Candidate profile fields grouped by section (mirrors backend candidates/fields.py). */

export type FieldType = "text" | "textarea" | "height" | "date" | "choice" | "ref";

export interface FieldDef {
  name: string;
  type: FieldType;
  options?: string[];
  maxLength?: number;
  /** Reference list kind for /api/backend/reference/<kind>/. */
  ref?: string;
  /** Dependent list: filter by the value of another field (e.g. sub-community by community). */
  parent?: { field: string; param: string; useIso2?: boolean; extra?: string; countryField?: string };
}

export const MARITAL_STATUSES = ["never_married", "divorced", "widowed", "awaiting_divorce", "annulled"];
export const DIETS = ["veg", "non_veg", "eggetarian", "vegan"];
export const HABITS = ["no", "occasionally", "yes"];
export const EDUCATION_LEVELS = ["high_school", "diploma", "bachelors", "masters", "doctorate", "other"];
export const EMPLOYER_TYPES = ["private", "government", "defence", "business", "self_employed", "not_working"];
/** Yearly income in rupees, lowest first (L = lakh, CR = crore). */
export const INCOME_BANDS = ["under_3l", "3l_5l", "5l_10l", "10l_15l", "15l_25l", "25l_50l", "50l_1cr", "above_1cr"];
export const PHYSICAL_STATUSES = ["no_disability", "has_disability"];
export const DOSHAM_CHOICES = ["no", "yes", "not_sure"];
export const FAMILY_STATUSES = ["middle_class", "upper_middle_class", "upper_class", "wealthy"];
export const FAMILY_VALUES = ["orthodox", "traditional", "moderate", "liberal"];

export const SECTIONS: Record<string, FieldDef[]> = {
  identity: [
    { name: "display_name", type: "text" },
    { name: "gender", type: "choice", options: ["woman", "man"] },
    { name: "date_of_birth", type: "date" },
    { name: "marital_status", type: "choice", options: MARITAL_STATUSES },
  ],
  personal: [
    { name: "height_cm", type: "height" },
    { name: "diet", type: "choice", options: DIETS },
    { name: "mother_tongue", type: "ref", ref: "languages" },
    { name: "smoking", type: "choice", options: HABITS },
    { name: "drinking", type: "choice", options: HABITS },
    { name: "physical_status", type: "choice", options: PHYSICAL_STATUSES },
    { name: "hobbies", type: "text", maxLength: 200 },
  ],
  religion: [
    { name: "religion", type: "ref", ref: "religions" },
    { name: "community", type: "ref", ref: "communities", parent: { field: "religion", param: "religion" } },
    { name: "sub_community", type: "ref", ref: "sub-communities", parent: { field: "community", param: "community" } },
  ],
  location: [
    { name: "current_country", type: "ref", ref: "countries" },
    { name: "current_state", type: "ref", ref: "locations", parent: { field: "current_country", param: "country", useIso2: true, extra: "type=state" } },
    { name: "current_district", type: "ref", ref: "locations", parent: { field: "current_state", param: "parent", countryField: "current_country", extra: "type=district" } },
    { name: "city", type: "text" },
    // The family's home district in Kerala (the reference list holds Kerala's districts).
    { name: "native_place", type: "ref", ref: "locations?country=IN&type=district" },
    { name: "willing_to_relocate", type: "choice", options: ["yes", "no", "maybe"] },
  ],
  education_career: [
    { name: "education_level", type: "choice", options: EDUCATION_LEVELS },
    { name: "field_of_study", type: "text" },
    { name: "additional_degree", type: "text", maxLength: 120 },
    { name: "occupation", type: "text" },
    { name: "employer_type", type: "choice", options: EMPLOYER_TYPES },
    { name: "annual_income", type: "choice", options: INCOME_BANDS },
    { name: "work_country", type: "ref", ref: "countries" },
    { name: "work_city", type: "text" },
  ],
  about: [{ name: "about", type: "textarea" }],
  family: [
    { name: "family_type", type: "choice", options: ["nuclear", "joint", "other"] },
    { name: "family_status", type: "choice", options: FAMILY_STATUSES },
    { name: "family_values", type: "choice", options: FAMILY_VALUES },
    { name: "father_occupation", type: "text" },
    { name: "mother_occupation", type: "text" },
    { name: "siblings", type: "text" },
    { name: "about_family", type: "textarea" },
  ],
  horoscope: [
    { name: "nakshatra", type: "ref", ref: "nakshatras" },
    { name: "rashi", type: "ref", ref: "rashis" },
    { name: "dosham", type: "choice", options: DOSHAM_CHOICES },
    { name: "suddha_jadhagam", type: "choice", options: ["yes", "no", "not_sure"] },
    { name: "gothram", type: "text", maxLength: 80 },
  ],
};

/** Mirrors candidates.fields.REQUIRED_FOR_SUBMISSION: needed before a profile can be submitted
 * for review. Every other profile field is optional (D-3). */
export const REQUIRED_FOR_SUBMISSION: string[] = ["display_name", "gender", "date_of_birth", "marital_status", "current_country", "city"];

/** Every field by name, for forms that mix sections. */
export const FIELDS: Record<string, FieldDef> = Object.fromEntries(Object.values(SECTIONS).flat().map((d) => [d.name, d]));

/** Heights offered, 4 ft to 7 ft, as centimetres (what is stored). */
export const HEIGHTS_CM: number[] = Array.from({ length: 37 }, (_, i) => Math.round((48 + i) * 2.54));

/** 170 → { ft: 5, in: 7 } */
export function feetInches(cm: number): { ft: number; in: number } {
  const total = Math.round(cm / 2.54);
  return { ft: Math.floor(total / 12), in: total % 12 };
}
