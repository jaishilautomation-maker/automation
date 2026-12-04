-- =============================================================================
-- Migration 089: Change softening_point input_type from 'number' to 'text'
--
-- Problem: softening_point was seeded in migration 040 with input_type='number'.
-- The batch-analysis save path calls parseFloat() on every 'number' field, so
-- entering a range like "121-122" was silently truncated to 121 (parseFloat
-- stops at the hyphen). The Bridgestone COA therefore printed "121" instead of
-- "121-122".
--
-- Fix: change input_type to 'text' so the value is stored verbatim as a string.
-- The resolver (resolve-coa.ts) already handles this correctly: num("121-122")
-- returns null, rawValue is set to "121-122", and the Bridgestone renderer reads
-- rawText("softening_point") which returns the full string.
--
-- Impact: affects ONLY the save path for softening_point. All other parties
-- (MRF, CEAT, etc.) do not spec softening_point in their COA, so they are
-- unaffected. The field is simply stored as a string now instead of a number.
-- =============================================================================

UPDATE public.qc_test_definitions
   SET input_type = 'text'
 WHERE test_key = 'softening_point'
   AND phase::text = 'B'
   AND material_id = (SELECT id FROM public.materials WHERE code = 'SULPHUR_POWDER');
