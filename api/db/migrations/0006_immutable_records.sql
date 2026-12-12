-- Records that must never change once written (the Django backend's ImmutableModel tables):
-- audit trail, setting history, consents, invoices, profile change/review history, support
-- messages and guardian/broker activity. Django enforced this in its ORM; the Node API enforces
-- it in the database, so no code path (or mistaken query) can rewrite them. Deletes stay
-- possible for retention purges and account deletion.
CREATE OR REPLACE FUNCTION public.api_refuse_update() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION '% records are immutable', TG_TABLE_NAME USING ERRCODE = 'raise_exception';
END;
$$;

DO $$
DECLARE
    t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['audit_logs', 'platform_setting_changes', 'consent_records', 'invoices', 'profile_changes',
                             'profile_reviews', 'support_messages', 'guardian_activity', 'broker_activity']
    LOOP
        EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I', t || '_immutable', t);
        EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.api_refuse_update()', t || '_immutable', t);
    END LOOP;
END;
$$;
