-- =============================================================================
-- Migration 096 — A-20/1 Party Cleanup
-- 
-- Deactivate duplicate/legacy party codes that shouldn't appear in dropdowns:
--   - Plain-2615 (consolidated into Jayam)
--   - Rubber (removed; use Avik/Export-Rubber instead)
--   - Punjab Chem (duplicate of Punjab)
-- =============================================================================

-- Deactivate legacy parties so they don't appear in the batch-analysis dropdown
UPDATE public.parties SET is_active = false 
WHERE party_code IN ('Plain-2615', 'Rubber', 'Punjab Chem');

-- Ensure the active A-20/1 parties are set correctly
UPDATE public.parties SET is_active = true 
WHERE party_code IN ('Ceyenar', 'Avik', 'Export-Rubber', 'Jayam', 'Punjab');

-- =============================================================================
-- END MIGRATION 096
-- =============================================================================
