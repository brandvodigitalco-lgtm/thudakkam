/** Candidate profile fields grouped by section (mirrors backend candidates/fields.py). */

export type FieldType = "text" | "textarea" | "number" | "date" | "choice" | "ref";

export interface FieldDef {
  name: string;
  type: FieldType;
  options?: string[];
  /** Reference list kind for /api/backend/reference/<kind>/. */
  ref?: string;
  /** Dependent list: filter by the value of another field (e.g. sub-community by community). */
  parent?: { field: string; param: string; useIso2?: boolean; extra?: string; countryField?: string };
}

export const SECTIONS: Record<string, FieldDef[]> = {
  identity: [
    { name: "display_name", type: "text" },
    { name: "gender", type: "choice", options: ["woman", "man"] },
    { name: "date_of_birth", type: "date" },
    { name: "marital_status", type: "choice", options: ["never_married", "divorced", "widowed", "awaiting_divorce", "annulled"] },
  ],
  personal: [
    { name: "height_cm", type: "number" },
    { name: "diet", type: "choice", options: ["veg", "non_veg", "eggetarian", "vegan"] },
    { name: "mother_tongue", type: "ref", ref: "languages" },
    { name: "smoking", type: "choice", options: ["no", "occasionally", "yes"] },
    { name: "drinking", type: "choice", options: ["no", "occasionally", "yes"] },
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
    { name: "education_level", type: "choice", options: ["high_school", "diploma", "bachelors", "masters", "doctorate", "other"] },
    { name: "field_of_study", type: "text" },
    { name: "occupation", type: "text" },
    { name: "employer_type", type: "choice", options: ["private", "government", "business", "self_employed", "not_working"] },
    { name: "work_country", type: "ref", ref: "countries" },
    { name: "work_city", type: "text" },
  ],
  about: [{ name: "about", type: "textarea" }],
  family: [
    { name: "family_type", type: "choice", options: ["nuclear", "joint", "other"] },
    { name: "father_occupation", type: "text" },
    { name: "mother_occupation", type: "text" },
    { name: "siblings", type: "text" },
    { name: "about_family", type: "textarea" },
  ],
  horoscope: [
    { name: "nakshatra", type: "ref", ref: "nakshatras" },
    { name: "rashi", type: "ref", ref: "rashis" },
  ],
};

/** Mirrors candidates.fields.REQUIRED_FOR_SUBMISSION: needed before a profile can be submitted
 * for review. Every other profile field is optional (D-3). */
export const REQUIRED_FOR_SUBMISSION: string[] = ["display_name", "gender", "date_of_birth", "marital_status", "current_country", "city"];
