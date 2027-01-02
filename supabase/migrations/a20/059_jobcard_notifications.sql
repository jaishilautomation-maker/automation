-- =============================================================================
-- A-20 Migration 059: job card email + WhatsApp notification support
--
-- Same objects as main migration 068, but pointing at production_job_cards
-- (the A-20 job card table) instead of pulveriser_job_cards.
--
--   1. whatsapp_notification_log  one row per (job card stage, recipient) send
--      attempt. UNIQUE (event_key, recipient_user_id) makes a repeat of the same
--      stage a no-op. Stores only the last 4 digits of a phone number.
--   2. fn_jobcard_notify_recipients(factory, role)  users holding that role at
--      the factory who have a phone number.
--
-- notification_log (email log) already exists in this project.
-- Idempotent.
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.whatsapp_notification_log (
    id                  bigserial   PRIMARY KEY,
    job_card_id         uuid        REFERENCES public.production_job_cards(id) ON DELETE SET NULL,
    event_key           text        NOT NULL,
    event_type          text        NOT NULL,
    recipient_user_id   uuid        REFERENCES auth.users(id) ON DELETE SET NULL,
    phone_last4         text,
    template            text        NOT NULL,
    status              text        NOT NULL CHECK (status IN ('sent', 'failed', 'skipped')),
    provider_message_id text,
    error               text,
    factory_id          uuid        REFERENCES public.factories(id),
    created_at          timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_whatsapp_notify_event_recipient
    ON public.whatsapp_notification_log (event_key, recipient_user_id);
CREATE INDEX IF NOT EXISTS idx_whatsapp_notify_job_card
    ON public.whatsapp_notification_log (job_card_id, created_at DESC);

-- Written only server-side with the service-role key. RLS on, no policies.
ALTER TABLE public.whatsapp_notification_log ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT ON public.whatsapp_notification_log TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.whatsapp_notification_log_id_seq TO service_role;

CREATE OR REPLACE FUNCTION public.fn_jobcard_notify_recipients(
    p_factory_id uuid,
    p_role       public.app_role
)
RETURNS TABLE (user_id uuid, full_name text, phone_number text)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
STABLE
AS $$
    SELECT DISTINCT p.id, p.full_name, p.phone_number
    FROM public.user_roles ur
    JOIN public.profiles p ON p.id = ur.user_id
    WHERE ur.role = p_role
      AND (ur.factory_id = p_factory_id OR ur.factory_id IS NULL)
      AND p.phone_number IS NOT NULL
      AND btrim(p.phone_number) <> '';
$$;

GRANT EXECUTE ON FUNCTION public.fn_jobcard_notify_recipients(uuid, public.app_role) TO service_role;
GRANT EXECUTE ON FUNCTION public.fn_jobcard_notify_recipients(uuid, public.app_role) TO authenticated;

NOTIFY pgrst, 'reload schema';
