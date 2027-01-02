-- Success stories that married members submit. Nothing is public until an admin approves it,
-- and both partners must have agreed to publication. Additive only.
CREATE TABLE IF NOT EXISTS public.success_stories (
    id uuid PRIMARY KEY,
    submitted_by_id uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
    couple_names character varying(120) NOT NULL,
    partner_profile_code character varying(16) NOT NULL DEFAULT '',
    story character varying(3000) NOT NULL,
    how_met character varying(500) NOT NULL DEFAULT '',
    location character varying(100) NOT NULL DEFAULT '',
    show_location boolean NOT NULL DEFAULT false,
    married_on date,
    photo_key character varying(255) NOT NULL DEFAULT '',
    photo_content_type character varying(50) NOT NULL DEFAULT '',
    consent_publish boolean NOT NULL,
    consent_photo boolean NOT NULL DEFAULT false,
    partner_consent boolean NOT NULL,
    status character varying(10) NOT NULL DEFAULT 'pending',
    decision_reason character varying(500) NOT NULL DEFAULT '',
    decided_by_id uuid REFERENCES public.users (id) ON DELETE SET NULL,
    decided_at timestamp with time zone,
    published_at timestamp with time zone,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    updated_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT success_story_status_valid CHECK (status IN ('pending', 'approved', 'rejected', 'withdrawn')),
    CONSTRAINT success_story_consent CHECK (consent_publish AND partner_consent)
);
CREATE INDEX IF NOT EXISTS success_stories_status_idx ON public.success_stories (status, published_at DESC);
CREATE INDEX IF NOT EXISTS success_stories_submitter_idx ON public.success_stories (submitted_by_id);
REVOKE ALL ON public.success_stories FROM PUBLIC;
