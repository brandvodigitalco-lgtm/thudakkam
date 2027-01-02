-- More optional profile details asked at sign-up: family status and values, gothram, suddha
-- jadhagam and a second degree. Additive and safe on live data (constant defaults, no rewrite of
-- existing rows). "defence" is a new employer_type value, which has no constraint to change.
ALTER TABLE public.candidate_profiles
    ADD COLUMN IF NOT EXISTS family_status character varying(20) NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS family_values character varying(20) NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS gothram character varying(80) NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS suddha_jadhagam character varying(12) NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS additional_degree character varying(120) NOT NULL DEFAULT '';
