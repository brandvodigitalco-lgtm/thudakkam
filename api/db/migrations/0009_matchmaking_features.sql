-- Matchmaking features: saved searches, photo access requests and profile-visit privacy.
-- Additive only: new tables and one new column with a default, safe on the live database.

-- A member chooses whether their visits are recorded for others to see. Hiding your own visits
-- also hides who visited you (the same rule both ways).
ALTER TABLE public.profile_privacy_settings ADD COLUMN IF NOT EXISTS show_profile_visits boolean NOT NULL DEFAULT true;

CREATE TABLE IF NOT EXISTS public.saved_searches (
    id uuid PRIMARY KEY,
    profile_id uuid NOT NULL REFERENCES public.candidate_profiles (id) ON DELETE CASCADE,
    name character varying(80) NOT NULL,
    params jsonb NOT NULL DEFAULT '{}'::jsonb,
    notify boolean NOT NULL DEFAULT false,
    last_checked_at timestamp with time zone NOT NULL DEFAULT now(),
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    updated_at timestamp with time zone NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS saved_searches_profile_idx ON public.saved_searches (profile_id, created_at DESC);
CREATE INDEX IF NOT EXISTS saved_searches_notify_idx ON public.saved_searches (last_checked_at) WHERE notify;
REVOKE ALL ON public.saved_searches FROM PUBLIC;

-- Asking to see someone's photos when their photo setting hides them at your stage.
CREATE TABLE IF NOT EXISTS public.photo_access_requests (
    id uuid PRIMARY KEY,
    owner_profile_id uuid NOT NULL REFERENCES public.candidate_profiles (id) ON DELETE CASCADE,
    requester_profile_id uuid NOT NULL REFERENCES public.candidate_profiles (id) ON DELETE CASCADE,
    status character varying(10) NOT NULL,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    updated_at timestamp with time zone NOT NULL DEFAULT now(),
    decided_at timestamp with time zone,
    CONSTRAINT photo_access_status_valid CHECK (status IN ('pending', 'approved', 'declined', 'revoked')),
    CONSTRAINT photo_access_not_self CHECK (owner_profile_id <> requester_profile_id),
    CONSTRAINT photo_access_unique UNIQUE (owner_profile_id, requester_profile_id)
);
CREATE INDEX IF NOT EXISTS photo_access_requester_idx ON public.photo_access_requests (requester_profile_id);
REVOKE ALL ON public.photo_access_requests FROM PUBLIC;

-- "Who viewed my profile" reads visits by the profile viewed.
CREATE INDEX IF NOT EXISTS recently_viewed_profile_idx ON public.recently_viewed_profiles (profile_id, last_viewed_at DESC);
