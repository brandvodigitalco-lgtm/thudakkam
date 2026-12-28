/** Response shapes of the Phase 3 APIs (backend guardians/serializers.py, candidates/serializers.py). */

export type Scope =
  | "view_profile"
  | "edit_profile"
  | "manage_photos"
  | "manage_preferences"
  | "search_matches"
  | "manage_shortlist"
  | "suggest_matches"
  | "send_interest"
  | "view_interest_status"
  | "coordinate_family";

export const SCOPES: Scope[] = [
  "view_profile",
  "edit_profile",
  "manage_photos",
  "manage_preferences",
  "search_matches",
  "manage_shortlist",
  "suggest_matches",
  "send_interest",
  "view_interest_status",
  "coordinate_family",
];

/** Mirrors guardians.models.SCOPE_REQUIRES. */
export const SCOPE_REQUIRES: Partial<Record<Scope, Scope>> = {
  edit_profile: "view_profile",
  manage_photos: "view_profile",
  manage_shortlist: "search_matches",
  suggest_matches: "search_matches",
  send_interest: "search_matches",
};

export const EDITABLE_SECTIONS = ["personal", "religion", "location", "education_career", "about", "family", "horoscope"] as const;

export interface Ref {
  id: string;
  name: string;
}

export interface PermissionRow {
  scope: Scope;
  fields: string[];
  granted_at: string;
  revoked_at: string | null;
}

export interface GuardianLink {
  id: string;
  relationship_type: string;
  status: "active" | "revoked" | "left";
  linked_at: string;
  ended_at: string | null;
  candidate: { display_name: string; profile_code: string };
  scopes: PermissionRow[];
  profile_summary?: { status: string; completeness_pct: number; missing_for_submission: string[] };
  interest_summary?: Record<string, number>;
  suggestion_summary?: Record<string, number>;
  shortlist_count?: number;
}

export interface CandidateLink {
  id: string;
  guardian: { full_name: string };
  relationship_type: string;
  status: "active" | "revoked" | "left";
  linked_at: string;
  ended_at: string | null;
  scopes: PermissionRow[];
  permission_history?: PermissionRow[];
}

export interface GuardianInvitation {
  id: string;
  channel: "phone" | "email";
  contact_masked: string;
  relationship_type: string;
  message: string;
  status: "pending" | "accepted" | "rejected" | "cancelled" | "expired";
  created_at: string;
  expires_at: string;
  last_sent_at: string;
  resend_count: number;
  responded_at: string | null;
}

export interface CandidateInvitation {
  id: string;
  guardian_name: string;
  relationship_type: string;
  message: string;
  channel: "phone" | "email";
  created_at: string;
  expires_at: string;
}

export interface MemberCard {
  id: string;
  profile_code: string;
  display_name: string;
  age: number | null;
  gender: string;
  height_cm: number | null;
  marital_status: string;
  city: string;
  current_country: Ref | null;
  education_level: string;
  occupation: string;
  mother_tongue: Ref | null;
  about: string;
  primary_photo_id: string | null;
  religion?: Ref | null;
  community?: Ref | null;
  sub_community?: Ref | null;
  nakshatra?: Ref | null;
  rashi?: Ref | null;
  family_type?: string;
  family_status?: string;
  family_values?: string;
  shortlisted?: boolean;
  latest_interest_status?: string | null;
  /** Recommendations only: why the profile was suggested (codes, no score). */
  reasons?: string[];
  /** Recommendations and compare: the card against the viewer's own preferences. */
  compatibility?: Compatibility;
  /** Recently viewed and profile views only. */
  viewed_at?: string;
  current_state?: Ref | null;
  current_district?: Ref | null;
  native_place?: Ref | null;
  work_country?: Ref | null;
  work_city?: string;
  willing_to_relocate?: string;
  smoking?: string;
  drinking?: string;
  hobbies?: string;
  annual_income?: string;
  physical_status?: string;
  dosham?: string;
  gothram?: string;
  suddha_jadhagam?: string;
  additional_degree?: string;
  field_of_study?: string;
  employer_type?: string;
  diet?: string;
  completeness_pct?: number;
  /** Exactly what was checked; never a whole-profile "verified". */
  verified?: { mobile: boolean; identity: boolean };
  /** Approved photos this viewer may see (primary first). */
  photo_ids?: string[];
  /** The member has photos this viewer can't see yet (they may ask). */
  photos_hidden?: boolean;
  photo_request_status?: "pending" | "approved" | "declined" | "revoked" | null;
  father_occupation?: string;
  mother_occupation?: string;
  siblings?: string;
  about_family?: string;
}

export interface Compatibility {
  criteria: { key: string; status: "match" | "no_match" | "not_specified" | "not_shared"; hard: boolean }[];
  matched: number;
  considered: number;
}

export type ProfileValue = string | number | null | Ref;
export interface ProfileData {
  id: string;
  profile_code: string;
  status: string;
  completeness_pct: number;
  version: number;
  age: number | null;
  editable_sections?: string[];
  missing_for_submission?: string[];
  looking_for_set?: boolean;
  status_reason_text?: string;
  [field: string]: ProfileValue | string[] | boolean | undefined;
}

export interface Preferences {
  seeking_genders: string[];
  age_min: number | null;
  age_max: number | null;
  height_min_cm: number | null;
  height_max_cm: number | null;
  marital_statuses: string[];
  religions: Ref[];
  mother_tongues: Ref[];
  communities: Ref[];
  sub_communities: Ref[];
  countries: Ref[];
  nakshatras: Ref[];
  rashis: Ref[];
  states: Ref[];
  diets: string[];
  smoking: string[];
  drinking: string[];
  education_levels: string[];
  employer_types: string[];
  annual_incomes: string[];
  physical_statuses: string[];
  doshams: string[];
  must_have: string[];
  include_unspecified: Record<string, boolean>;
  about_partner: string;
  version: number;
}

export interface Photo {
  id: string;
  is_primary: boolean;
  moderation_status: "pending" | "approved" | "rejected";
  uploaded_by_self: boolean;
  uploaded_by_me?: boolean;
  width: number;
  height: number;
  created_at: string;
}

export interface ChangeSuggestion {
  id: string;
  relationship_id: string;
  suggested_by: string;
  area: "profile" | "preferences";
  changes: Record<string, unknown>;
  note: string;
  status: "pending" | "accepted" | "rejected" | "withdrawn" | "conflict";
  created_at: string;
  decided_at: string | null;
}

export interface MatchSuggestion {
  id: string;
  relationship_id: string;
  suggested_by: string;
  note: string;
  status: "pending" | "approved" | "dismissed" | "withdrawn" | "unavailable";
  profile: MemberCard;
  interest_status: string | null;
  created_at: string;
  decided_at: string | null;
}

export interface Interest {
  id: string;
  direction: "sent" | "received";
  status: string;
  source: string;
  prepared_by_family: boolean;
  profile: MemberCard;
  sent_at: string | null;
  responded_at: string | null;
  expires_at: string | null;
  created_at: string;
}

export interface ShortlistEntry {
  id: string;
  note: string;
  added_by: string;
  added_by_me?: boolean;
  created_at: string;
  profile: MemberCard;
}

export interface FamilyNote {
  id: string;
  author: string;
  body: string;
  about_profile: { id: string; display_name: string; profile_code: string } | null;
  created_at: string;
}

export interface Activity {
  id: string;
  guardian: string;
  relationship_id: string;
  action: string;
  details: Record<string, unknown>;
  created_at: string;
}

export interface ProfileChange {
  id: string;
  area: string;
  section: string;
  field: string;
  old_value: unknown;
  new_value: unknown;
  actor_role: string;
  changed_by: string;
  via_suggestion: boolean;
  created_at: string;
}

export interface NotificationItem {
  id: string;
  type: string;
  category: string;
  title: string;
  body: string;
  data: { path?: string };
  read_at: string | null;
  created_at: string;
}
