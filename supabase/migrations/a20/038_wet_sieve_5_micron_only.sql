-- =============================================================================
-- A-20 Migration 038: Wet Sieve test = single "5 Micron" test (Sulphur SC, Zinc SC)
--
-- Run on the Factory A-20 Supabase project, AFTER 037.
--
-- Wherever the Wet Sieve test appears (Sulphur SC Phase A + B, Zinc SC Phase A
-- + B):
--   * the 325 mesh block is removed: its two inputs (sample weight, residue
--     weight) and the auto-calculated fineness result are switched off, along
--     with the 325 mesh spec row;
--   * the 200 mesh block is renamed to "5 Micron" (inputs + result + section).
--
-- The field KEYS stay wet_sieve200_* (only labels change), so saved results,
-- the fineness formula (100 x (1 - residue / sample)), the >= 99 % spec and the
-- A-20 COA ("Wet sieve test" row reads wet_sieve200_result) keep working.
--
-- Rows are switched off (is_active = false), never deleted: saved wet_sieve325
-- values stay in old product_qc.test_results. Idempotent.
-- =============================================================================

BEGIN;

-- 325 mesh: 2 inputs + auto result off, on every Sulphur SC / Zinc SC phase.
UPDATE public.qc_test_definitions d
   SET is_active = false
  FROM public.products p
 WHERE d.product_id = p.id
   AND p.code IN ('SULPHUR_SC', 'ZINC_SC')
   AND d.test_key IN ('wet_sieve325_sample', 'wet_sieve325_residue', 'wet_sieve325_result');

-- ...and its pass/fail spec (Sulphur SC Phase A carried an interim one).
UPDATE public.product_qc_specs
   SET is_active = false
 WHERE product_code IN ('SULPHUR_SC', 'ZINC_SC')
   AND test_key = 'wet_sieve325_result';

-- 200 mesh -> 5 Micron (labels + one section name; keys unchanged).
UPDATE public.qc_test_definitions d
   SET label = 'Wet Sieve 5 Micron — Sample weight', section_label = 'Wet Sieve (5 Micron)'
  FROM public.products p
 WHERE d.product_id = p.id AND p.code IN ('SULPHUR_SC', 'ZINC_SC')
   AND d.test_key = 'wet_sieve200_sample';

UPDATE public.qc_test_definitions d
   SET label = 'Wet Sieve 5 Micron — Residue weight', section_label = 'Wet Sieve (5 Micron)'
  FROM public.products p
 WHERE d.product_id = p.id AND p.code IN ('SULPHUR_SC', 'ZINC_SC')
   AND d.test_key = 'wet_sieve200_residue';

UPDATE public.qc_test_definitions d
   SET label = 'Wet Sieve 5 Micron — Fineness', section_label = 'Wet Sieve (5 Micron)'
  FROM public.products p
 WHERE d.product_id = p.id AND p.code IN ('SULPHUR_SC', 'ZINC_SC')
   AND d.test_key = 'wet_sieve200_result';

COMMIT;

-- Verify (expect: 3 active 5-Micron rows per phase, 0 active 325 rows):
-- SELECT p.code, d.phase, d.test_key, d.label, d.is_active
--   FROM qc_test_definitions d JOIN products p ON p.id = d.product_id
--  WHERE p.code IN ('SULPHUR_SC','ZINC_SC') AND d.test_key LIKE 'wet_sieve%'
--  ORDER BY p.code, d.phase, d.test_key;
