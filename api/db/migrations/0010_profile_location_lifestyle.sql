-- More profile details for search: district, family's home place, work country and town,
-- willingness to relocate, smoking and drinking. All optional; additive and safe on live data
-- (nullable or constant defaults, no rewrite of existing rows).
ALTER TABLE public.candidate_profiles
    ADD COLUMN IF NOT EXISTS current_district_id uuid REFERENCES public.locations (id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS native_place_id uuid REFERENCES public.locations (id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS work_country_id uuid REFERENCES public.countries (id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS work_city character varying(100) NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS willing_to_relocate character varying(10) NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS smoking character varying(12) NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS drinking character varying(12) NOT NULL DEFAULT '';
CREATE INDEX IF NOT EXISTS candidate_profiles_current_district_idx ON public.candidate_profiles (current_district_id);
CREATE INDEX IF NOT EXISTS candidate_profiles_native_place_idx ON public.candidate_profiles (native_place_id);
CREATE INDEX IF NOT EXISTS candidate_profiles_work_country_idx ON public.candidate_profiles (work_country_id);
