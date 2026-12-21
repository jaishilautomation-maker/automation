-- =============================================================================
-- Migration 099 — M2615 mesh field labels: % retained → % passing
--
-- qc_test_definitions for mesh100_pct / mesh200_pct / mesh325_pct currently
-- read "100 Mesh: % retained" etc. MRF (M2615) prints these on a PASSING basis
-- (display_as_passing = TRUE in coa_customer_specs). The form label and the
-- COA output field label should both say "% passing" for M2615.
--
-- The qc_test_definitions label is global (not per-party), so we update it to
-- a neutral description that is accurate for both retained and passing parties.
-- The COA parameter_label for each party comes from coa_customer_specs and is
-- already correct per migration 092 (M2615 says "% passing on wet sieve ...").
-- =============================================================================

UPDATE public.qc_test_definitions
SET label = '100 Mesh: % passing (100 - retained)'
WHERE test_key    = 'mesh100_pct'
  AND material_id = (SELECT id FROM public.materials WHERE code = 'SULPHUR_POWDER' LIMIT 1)
  AND phase       = 'B';

UPDATE public.qc_test_definitions
SET label = '200 Mesh: % passing (100 - retained)'
WHERE test_key    = 'mesh200_pct'
  AND material_id = (SELECT id FROM public.materials WHERE code = 'SULPHUR_POWDER' LIMIT 1)
  AND phase       = 'B';

UPDATE public.qc_test_definitions
SET label = '325 Mesh: % passing (100 - retained)'
WHERE test_key    = 'mesh325_pct'
  AND material_id = (SELECT id FROM public.materials WHERE code = 'SULPHUR_POWDER' LIMIT 1)
  AND phase       = 'B';

-- =============================================================================
-- END MIGRATION 099
-- =============================================================================
