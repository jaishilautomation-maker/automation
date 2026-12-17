-- =============================================================================
-- Migration 097 — Fix party customer_name and deactivate legacy entries
--
-- Problems observed in batch-analysis party dropdown:
--   1. M2615 showing "Plain-2615 / Jayam Chemicals" — wrong customer_name.
--   2. Plain-2615 showing "Plain-2615 / Jayam Chemicals" — wrong label and
--      should remain inactive (consolidated into Jayam).
--   3. Punjab Chem still appearing — must stay deactivated.
-- =============================================================================

-- 1. Fix M2615 customer_name (MRF Ltd, not "Plain-2615 / Jayam Chemicals")
UPDATE public.parties
SET customer_name = 'MRF Ltd'
WHERE party_code = 'M2615';

-- 2. Fix Plain-2615 customer_name and ensure it stays inactive
UPDATE public.parties
SET customer_name = 'Jayam Chemical Pvt Ltd',
    is_active     = false
WHERE party_code = 'Plain-2615';

-- 3. Ensure Punjab Chem stays deactivated
UPDATE public.parties
SET is_active = false
WHERE party_code = 'Punjab Chem';

-- =============================================================================
-- END MIGRATION 097
-- =============================================================================
