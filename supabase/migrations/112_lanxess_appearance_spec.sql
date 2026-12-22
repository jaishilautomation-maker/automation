-- =============================================================================
-- Migration 112 (A-20/1): LANXESS Appearance row
--
-- Source: LANXESS RCH-QA-SP-113 Sulphur, Sr 1: Appearance, standard value
-- "Yellow powder" (visual inspection). Batch Analysis shows it as a dropdown
-- (Complies / Does not comply / Other), like Jayam and Birla.
-- Idempotent.
-- =============================================================================
DELETE FROM public.coa_customer_specs
 WHERE party_code = 'LANXESS' AND parameter = 'colour_appearance';

INSERT INTO public.coa_customer_specs
  (party_code, customer_name, parameter, parameter_label, unit,
   min_value, max_value, target_value, test_method, remarks,
   sort_order, needs_verification, display_as_passing, is_active,
   fixed_pass_text, result_mode)
SELECT 'LANXESS', COALESCE(MAX(customer_name), 'LANXESS'), 'colour_appearance',
       'Appearance', NULL,
       NULL, NULL, NULL, NULL, NULL,
       0, FALSE, FALSE, TRUE,
       'Yellow powder', 'complies'
  FROM public.coa_customer_specs
 WHERE party_code = 'LANXESS';
