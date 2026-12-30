-- =============================================================================
-- A-20 Migration 049: incharge_remarks on production_job_cards
--
-- Production in-charge remarks/notes shown to operator, stores and chemist.
-- Without this column, submitting a job card fails with:
--   Could not find the 'incharge_remarks' column of 'production_job_cards'
-- =============================================================================
ALTER TABLE public.production_job_cards
  ADD COLUMN IF NOT EXISTS incharge_remarks TEXT;

COMMENT ON COLUMN public.production_job_cards.incharge_remarks IS
  'Optional remarks/notes added by production in-charge. Visible to all roles.';

-- Only if the pulveriser table exists in this project
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'pulveriser_job_cards'
  ) THEN
    ALTER TABLE public.pulveriser_job_cards
      ADD COLUMN IF NOT EXISTS incharge_remarks TEXT;
  END IF;
END $$;

-- Refresh the PostgREST schema cache
NOTIFY pgrst, 'reload schema';
