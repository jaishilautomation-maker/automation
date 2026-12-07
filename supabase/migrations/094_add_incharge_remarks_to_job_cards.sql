-- =============================================================================
-- Migration 094: Add incharge_remarks to production_job_cards
--
-- Add a text field for production in-charge to add remarks/notes when creating
-- a job card. This remark will be visible to operator, stores, and chemist.
--
-- This table only exists in A-20/1, so we use DO block to check first.
-- =============================================================================

DO $$
BEGIN
  IF EXISTS (
    SELECT FROM information_schema.tables 
    WHERE table_schema = 'public' 
    AND table_name = 'production_job_cards'
  ) THEN
    ALTER TABLE production_job_cards
    ADD COLUMN IF NOT EXISTS incharge_remarks TEXT;

    COMMENT ON COLUMN production_job_cards.incharge_remarks IS
      'Optional remarks/notes added by production in-charge when creating the job card. Visible to all roles.';
  END IF;
END $$;
