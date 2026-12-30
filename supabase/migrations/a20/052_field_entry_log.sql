-- =============================================================================
-- A-20 Migration 052: field_entry_log (field-level audit capture)
--
-- Same as main migration 061, which was never applied to the A-20 project.
-- Written by lib/use-field-audit.ts on form submit, read by the /activity page
-- and the daily /api/field-audit-digest cron.
-- Without this table the form saves still work (the flush error is only
-- logged), but the audit trail is lost and /activity shows an error.
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.field_entry_log (
    id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id     uuid        NOT NULL REFERENCES auth.users(id),
    module      text        NOT NULL,
    record_id   uuid        NOT NULL,
    field_name  text        NOT NULL,
    field_value text,
    entered_at  timestamptz NOT NULL,
    recorded_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_field_entry_module_record
    ON public.field_entry_log (module, record_id, entered_at);
CREATE INDEX IF NOT EXISTS idx_field_entry_user_recorded
    ON public.field_entry_log (user_id, recorded_at DESC);
CREATE INDEX IF NOT EXISTS idx_field_entry_recorded_at
    ON public.field_entry_log (recorded_at DESC);

ALTER TABLE public.field_entry_log ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "fel_insert" ON public.field_entry_log;
CREATE POLICY "fel_insert" ON public.field_entry_log
    FOR INSERT TO authenticated
    WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "fel_select" ON public.field_entry_log;
CREATE POLICY "fel_select" ON public.field_entry_log
    FOR SELECT TO authenticated
    USING (
        fn_has_role(ARRAY['company_admin', 'factory_admin', 'lab_manager']::app_role[])
        OR user_id = auth.uid()
    );

GRANT SELECT, INSERT ON public.field_entry_log TO authenticated;
GRANT SELECT ON public.field_entry_log TO service_role;

NOTIFY pgrst, 'reload schema';
