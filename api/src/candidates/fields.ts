/**
 * Field groups of a candidate profile (same as backend/candidates/fields.py). Delegated editing is
 * authorised per section; identity fields can only be changed by the candidate.
 */
export const SECTIONS = {
  identity: ["display_name", "gender", "date_of_birth", "marital_status"],
  personal: ["height_cm", "diet", "mother_tongue", "smoking", "drinking"],
  religion: ["religion", "community", "sub_community"],
  location: ["current_country", "current_state", "current_district", "city", "native_place", "willing_to_relocate"],
  education_career: ["education_level", "field_of_study", "occupation", "employer_type", "work_country", "work_city"],
  about: ["about"],
  family: ["family_type", "father_occupation", "mother_occupation", "siblings", "about_family"],
  horoscope: ["nakshatra", "rashi"],
} as const;

export type Section = keyof typeof SECTIONS;
export type ProfileField = (typeof SECTIONS)[Section][number];

export const SECTION_NAMES = Object.keys(SECTIONS) as Section[];
export const DELEGATE_EDITABLE_SECTIONS = SECTION_NAMES.filter((s) => s !== "identity");

export const FIELD_TO_SECTION = Object.fromEntries(
  Object.entries(SECTIONS).flatMap(([section, fields]) => fields.map((f) => [f, section])),
) as Record<ProfileField, Section>;

export const PROFILE_FIELDS = Object.keys(FIELD_TO_SECTION) as ProfileField[];

/** Foreign-key fields: field → reference table (column is `<field>_id`). */
export const FK_FIELDS = {
  mother_tongue: "languages",
  religion: "religions",
  community: "communities",
  sub_community: "sub_communities",
  current_country: "countries",
  current_state: "locations",
  current_district: "locations",
  native_place: "locations",
  work_country: "countries",
  nakshatra: "nakshatras",
  rashi: "rashis",
} as const;

export type FkField = keyof typeof FK_FIELDS;
export const isFk = (field: string): field is FkField => field in FK_FIELDS;
export const column = (field: ProfileField): string => (isFk(field) ? `${field}_id` : field);

/** Fields counted for completeness (optional cultural fields never count, D-3). A photo adds one. */
export const COMPLETENESS_FIELDS: ProfileField[] = [
  "display_name",
  "gender",
  "date_of_birth",
  "marital_status",
  "height_cm",
  "mother_tongue",
  "current_country",
  "city",
  "education_level",
  "occupation",
  "about",
  "family_type",
];

export const REQUIRED_FOR_SUBMISSION: ProfileField[] = ["display_name", "gender", "date_of_birth", "marital_status", "current_country", "city"];

export const MARITAL_STATUSES = ["never_married", "divorced", "widowed", "awaiting_divorce", "annulled"] as const;
export const EDUCATION_LEVELS = ["high_school", "diploma", "bachelors", "masters", "doctorate", "other"] as const;
export const DIETS = ["veg", "non_veg", "eggetarian", "vegan"] as const;
export const EMPLOYER_TYPES = ["private", "government", "business", "self_employed", "not_working"] as const;
export const HABITS = ["no", "occasionally", "yes"] as const;
export const RELOCATE_CHOICES = ["yes", "no", "maybe"] as const;
export const FAMILY_TYPES = ["nuclear", "joint", "other"] as const;

/** Preference many-to-many fields: field → [link table, column, reference table]. */
export const PREFERENCE_M2M = {
  countries: ["partner_preferences_countries", "country_id", "countries"],
  religions: ["partner_preferences_religions", "religion_id", "religions"],
  communities: ["partner_preferences_communities", "community_id", "communities"],
  sub_communities: ["partner_preferences_sub_communities", "subcommunity_id", "sub_communities"],
  mother_tongues: ["partner_preferences_mother_tongues", "language_id", "languages"],
  nakshatras: ["partner_preferences_nakshatras", "nakshatra_id", "nakshatras"],
  rashis: ["partner_preferences_rashis", "rashi_id", "rashis"],
} as const;

export type PreferenceM2M = keyof typeof PREFERENCE_M2M;

export const PREFERENCE_SCALARS = [
  "seeking_genders",
  "age_min",
  "age_max",
  "height_min_cm",
  "height_max_cm",
  "marital_statuses",
  "must_have",
  "include_unspecified",
  "about_partner",
] as const;

/** Keys allowed in must_have / include_unspecified. */
export const OPTIONAL_FILTER_KEYS = ["height", "religions", "communities", "sub_communities", "mother_tongues", "nakshatras", "rashis"] as const;

export const VISIBILITY_LEVELS = { members: 0, after_interest: 1, after_mutual: 2, only_me: 99 } as const;
export type VisibilityLevel = keyof typeof VISIBILITY_LEVELS;
