-- =============================================================================
-- Migration 094: Add incharge_remarks to job card tables
--
-- Add a text field for production in-charge to add remarks/notes when creating
-- a job card. This remark will be visible to operator, stores, and chemist.
--
-- Applied to both production_job_cards (A-20/1) and pulveriser_job_cards (A-20/1).
-- =============================================================================

DO $$
BEGIN
  -- Add to production_job_cards (A-20/1 product job cards)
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

  -- Add to pulveriser_job_cards (A-20/1 pulveriser job cards)
  IF EXISTS (
    SELECT FROM information_schema.tables 
    WHERE table_schema = 'public' 
    AND table_name = 'pulveriser_job_cards'
  ) THEN
    ALTER TABLE pulveriser_job_cards
    ADD COLUMN IF NOT EXISTS incharge_remarks TEXT;

    COMMENT ON COLUMN pulveriser_job_cards.incharge_remarks IS
      'Optional remarks/notes added by production in-charge when creating the job card. Visible to all roles.';
  END IF;
END $$;
