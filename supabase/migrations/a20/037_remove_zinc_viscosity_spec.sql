-- =============================================================================
-- A-20 Migration 037: Remove the Viscosity spec from Zinc SC Phase B
--
-- Run on the Factory A-20 Supabase project, AFTER 036.
--
-- Migration 025 seeded the COA's "Persistent foam (after 1 min), max 60 ml" limit
-- under test_key 'viscosity' for ZINC_SC phase B. The Viscosity field is measured
-- in SECONDS, so the form showed a wrong "Spec: <= 60 ml" and a pass/fail check
-- against it. Switch that spec row off:
--   * the Viscosity input stays on the form (no spec, so no pass/fail badge)
--   * nothing else changes: the A-20 COA's "Persistent foam" row is a typed-in
--     row with its own 60 ml limit and does not read this spec row.
--
-- Switched off (is_active = false), not deleted. Idempotent.
-- =============================================================================

BEGIN;

UPDATE public.product_qc_specs
   SET is_active = false
 WHERE product_code = 'ZINC_SC'
   AND phase        = 'B'
   AND test_key     = 'viscosity';

COMMIT;

-- Verify (expect is_active = false):
-- SELECT product_code, phase, test_key, parameter_label, max_value, is_active
--   FROM product_qc_specs WHERE product_code = 'ZINC_SC' AND test_key = 'viscosity';
