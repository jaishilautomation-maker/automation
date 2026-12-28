-- =============================================================================
-- Migration 130 - COA audit corrections (A-20/1)
--   1. WE-15 specs rebuilt from the Bridgestone WE-15 sheet (same inspection
--      items as WE-10); removes the Birla-style rows that blocked the COA.
--   2. JKI-108 oil content: min 0.50 (target 0.75, max 1.00).
--   3. M2615: drop the oil minimum (not one of MRF's 7 required tests);
--      Specific Gravity label "@27C" as on the MRF sheet.
--   4. "Typical" specific gravity is no longer a hard minimum
--      (Apollo 2.05, CEAT R5299 2.07, CEAT R108 2.02): the target stays,
--      the minimum is cleared.
--   5. Code No.: Apollo 160108, CEAT R108 R-108, CEAT R5299 R-5299, MRF M-2615.
--   7. Punjab acidity max 0.015 (handwritten note).
--   9. Orphan spec rows without a party are deactivated (not deleted).
-- (degree sign written as chr(176)). Idempotent.
-- =============================================================================

-- 1. WE-15 = WE-10 inspection items --------------------------------------
DELETE FROM public.coa_customer_specs WHERE party_code = 'WE-15';

INSERT INTO public.coa_customer_specs
  (party_code, customer_name, parameter, parameter_label, unit,
   min_value, max_value, target_value, test_method, remarks,
   sort_order, needs_verification, display_as_passing, is_active,
   fixed_pass_text, result_mode, mesh_basis, container_type, heat_loss_temp,
   is_hidden_row, editable_at_coa, is_calculation_input)
SELECT 'WE-15', 'Bridgestone India Pvt. Ltd (WE-15)', parameter, parameter_label, unit,
       min_value, max_value, target_value, test_method, remarks,
       sort_order, needs_verification, display_as_passing, is_active,
       fixed_pass_text, result_mode, mesh_basis, container_type, heat_loss_temp,
       is_hidden_row, editable_at_coa, is_calculation_input
  FROM public.coa_customer_specs
 WHERE party_code = 'WE-10';

-- 2. JKI-108 oil minimum ---------------------------------------------------
UPDATE public.coa_customer_specs SET min_value = 0.50
 WHERE party_code = 'JKI-108' AND parameter = 'oil_percent';

-- 3. M2615 -----------------------------------------------------------------
UPDATE public.coa_customer_specs SET min_value = NULL
 WHERE party_code = 'M2615' AND parameter = 'oil_percent';
UPDATE public.coa_customer_specs SET parameter_label = 'Sp. Gravity @27' || chr(176) || 'C'
 WHERE party_code = 'M2615' AND parameter = 'sg_value';

-- 4. Typical SG is not a minimum -------------------------------------------
UPDATE public.coa_customer_specs SET min_value = NULL
 WHERE parameter = 'sg_value'
   AND party_code IN ('Apollo 160108', 'Ceat R5299', 'Ceat 108');

-- 5. Code No. ---------------------------------------------------------------
UPDATE public.parties SET code_number = '160108' WHERE party_code = 'Apollo 160108';
UPDATE public.parties SET code_number = 'R-108'  WHERE party_code = 'Ceat 108';
UPDATE public.parties SET code_number = 'R-5299' WHERE party_code = 'Ceat R5299';
UPDATE public.parties SET code_number = 'M-2615' WHERE party_code = 'M2615';

-- 7. Punjab acidity ---------------------------------------------------------
UPDATE public.coa_customer_specs SET max_value = 0.015
 WHERE party_code = 'Punjab' AND parameter = 'acidity_percent';

-- 9. Orphan spec rows -------------------------------------------------------
UPDATE public.coa_customer_specs SET is_active = FALSE
 WHERE party_code IS NULL OR btrim(party_code) = '';
