-- =============================================================================
-- Bridgestone Insoluble Content in Carbon Disulphide - Simplified 2-input formula
-- 
-- Current (all parties): 3-input crucible method
--   purity_e (empty crucible), purity_w1 (sample), purity_w2 (empty + residue)
--   Formula: ((w1 - (w2 - e)) / w1) * 100 = % solubility (complement of insoluble)
--
-- Bridgestone requirement: Direct insoluble measurement (2 inputs)
--   Input 1: Residual mass (g) - insoluble residue after CS2 extraction
--   Input 2: Original sample mass (g)
--   Formula: (residual_mass / original_mass) * 100 = % insoluble directly
--
-- Solution: Add Bridgestone-specific input fields with only_parties restriction,
-- and update purity_percent formula to use them when they exist.
-- =============================================================================

DO $$
DECLARE
  mid uuid;
BEGIN
  SELECT id INTO mid FROM public.materials WHERE code = 'SULPHUR_POWDER';
  
  -- Add Bridgestone-only insoluble content input fields (2-input method)
  INSERT INTO public.qc_test_definitions (
    material_id, phase, test_key, label, unit, input_type, 
    formula, is_calculated, sort_order, only_parties, section_label
  ) VALUES
    (mid, 'B', 'insoluble_residual_mass', 'Residual mass (g)', 'g', 'number', 
     NULL, false, 3, ARRAY['WE-10', 'WE-15'], 'Insoluble Content in Carbon Disulphide'),
    (mid, 'B', 'insoluble_original_mass', 'Original sample mass (g)', 'g', 'number', 
     NULL, false, 4, ARRAY['WE-10', 'WE-15'], 'Insoluble Content in Carbon Disulphide'),
    -- Result field - only for Bridgestone, calculated from 2 inputs
    (mid, 'B', 'insoluble_pct_bridgestone', 'Insoluble Content in Carbon Disulphide (%)', '%', 'number',
     '(insoluble_residual_mass / insoluble_original_mass) * 100', true, 5, ARRAY['WE-10', 'WE-15'], 'Insoluble Content in Carbon Disulphide')
  ON CONFLICT (material_id, phase, test_key) DO UPDATE SET
    label = EXCLUDED.label,
    formula = EXCLUDED.formula,
    is_calculated = EXCLUDED.is_calculated,
    sort_order = EXCLUDED.sort_order,
    only_parties = EXCLUDED.only_parties,
    section_label = EXCLUDED.section_label;
  
  -- Update purity_percent formula for Bridgestone to use the 2-input method
  -- For WE-10/WE-15: (residual_mass / original_mass) * 100
  -- The formula is simple division - the new input fields are only shown for Bridgestone
  -- NOTE: purity_percent formula is NOT changed here — other parties still use the
  -- 3-input crucible method. Bridgestone uses insoluble_pct_bridgestone (added above)
  -- which is what BRIDGESTONE_GROUPS renders and saves to test_results.
  -- No purity_percent update needed.

END $$;

-- Verify
SELECT test_key, label, formula, only_parties, is_calculated, sort_order
FROM public.qc_test_definitions
WHERE material_id = (SELECT id FROM materials WHERE code = 'SULPHUR_POWDER')
  AND phase::text = 'B'
  AND (test_key LIKE '%insoluble%' OR test_key LIKE 'purity%')
ORDER BY sort_order;
