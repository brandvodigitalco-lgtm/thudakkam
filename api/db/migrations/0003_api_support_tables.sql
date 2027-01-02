-- Tables the Node.js API needs because Hostinger web hosting has no Redis.

-- Fixed-window counters for rate limits (OTP sends, sign-in attempts, actions per minute).
CREATE TABLE public.api_rate_limits (
    key character varying(200) PRIMARY KEY,
    count integer NOT NULL,
    window_ends_at timestamp with time zone NOT NULL
);
CREATE INDEX api_rate_limits_window_ends_at_idx ON public.api_rate_limits (window_ends_at);

-- Scheduled jobs run by Hostinger cron: one row per job, so two overlapping runs never do the
-- same work twice.
CREATE TABLE public.api_job_runs (
    job character varying(100) PRIMARY KEY,
    started_at timestamp with time zone,
    finished_at timestamp with time zone,
    last_error text NOT NULL DEFAULT ''
);

-- Only the API's database role may use these tables (see 0001: public schema is backend-only).
REVOKE ALL ON public.api_rate_limits, public.api_job_runs FROM PUBLIC;
