-- =============================================================================
-- Migration 080 (A-20/1 project): JK Tyre (JKI-108) 200 mesh spec -> min 1 / max 7
--
-- Run on the Factory A-20/1 Supabase project (dezwaxrtxpszxsmrxpkm), AFTER 079.
--
-- Migration 047 seeded JKI-108's 200 mesh sieve spec as min 4.0 / max 7.0, with
-- a note that the scan was unclear. The JK Tyre sheet (K541.01-FR.01, "Wet
-- sieve, retained on 75 micrometer (200 mesh screen)") reads:
--     target 4.0   min 1.0   max 7.0      (a RETAINED figure)
-- so the 4.0 was the TARGET, not the minimum. Correct the limits:
--     min 4.0 -> 1.0,   max stays 7.0
--
-- The basis (retained, display_as_passing = false) is unchanged, and the
-- "needs verification" flag is cleared now that the sheet confirms both the
-- limits and that the figure is retained. The target (4.0) is left unset.
-- Idempotent.
-- =============================================================================

UPDATE public.coa_customer_specs
   SET min_value          = 1.0,
       max_value          = 7.0,
       needs_verification = false,
       is_active          = true
 WHERE party_code = 'JKI-108'
   AND parameter  = 'mesh200_pct';

-- Verify:
-- SELECT party_code, parameter, parameter_label, min_value, max_value, target_value,
--        needs_verification, display_as_passing
--   FROM coa_customer_specs WHERE party_code = 'JKI-108' AND parameter = 'mesh200_pct';
