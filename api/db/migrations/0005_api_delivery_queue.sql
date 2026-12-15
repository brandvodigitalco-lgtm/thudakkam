-- Notifications waiting for email/SMS/push delivery. The Django backend queued these in Celery;
-- Hostinger web hosting has no worker, so the API process and a cron job drain this table.
-- A row is written in the same transaction as its notification, so nothing is lost on a crash.
CREATE TABLE public.api_delivery_queue (
    notification_id uuid PRIMARY KEY REFERENCES public.notifications (id) ON DELETE CASCADE,
    attempts integer NOT NULL DEFAULT 0,
    next_attempt_at timestamp with time zone NOT NULL DEFAULT now(),
    locked_until timestamp with time zone
);
CREATE INDEX api_delivery_queue_next_idx ON public.api_delivery_queue (next_attempt_at);
REVOKE ALL ON public.api_delivery_queue FROM PUBLIC;
