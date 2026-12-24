-- =============================================================================
-- Migration 118 - Jayam COA wording
--   1. Solubility in CS2 specification: "Almost clear solution"
--      (was "Almost clear-clear solution").
--   2. Jayam default Code No.: "Rubber Grade".
-- Idempotent.
-- =============================================================================

UPDATE public.coa_customer_specs
   SET fixed_pass_text = 'Almost clear solution'
 WHERE party_code = 'Jayam'
   AND fixed_pass_text = 'Almost clear-clear solution';

UPDATE public.parties
   SET code_number = 'Rubber Grade'
 WHERE party_code = 'Jayam'
   AND (code_number IS NULL OR btrim(code_number) = '');
