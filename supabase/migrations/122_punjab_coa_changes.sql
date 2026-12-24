-- =============================================================================
-- Migration 122 - Punjab Chemicals COA changes
--   1. Code No. 2615
--   2. Melting point label: "Melting Point (°C)"
--   3. "% Moisture content" -> "% Heat loss 70°C in 2 Hrs"
--   4. New Sr 7: "% Element Sulphur", min 99.50, no max
-- (° written as chr(176) so the file is encoding-safe). Idempotent.
-- =============================================================================

UPDATE public.parties SET code_number = '2615' WHERE party_code = 'Punjab';

UPDATE public.coa_customer_specs
   SET parameter_label = 'Melting Point (' || chr(176) || 'C)'
 WHERE party_code = 'Punjab' AND parameter = 'melting_point';

UPDATE public.coa_customer_specs
   SET parameter_label = '% Heat loss 70' || chr(176) || 'C in 2 Hrs'
 WHERE party_code = 'Punjab' AND parameter = 'moisture_percent';

DELETE FROM public.coa_customer_specs
 WHERE party_code = 'Punjab' AND parameter = 'total_sulphur_percent';

INSERT INTO public.coa_customer_specs
  (party_code, customer_name, parameter, parameter_label, unit,
   min_value, max_value, target_value, test_method, remarks,
   sort_order, needs_verification, display_as_passing, is_active,
   fixed_pass_text, result_mode)
VALUES
  ('Punjab', 'Punjab Chemicals Pvt Ltd', 'total_sulphur_percent',
   '% Element Sulphur', '%',
   99.50, NULL, NULL, NULL, NULL,
   7, FALSE, FALSE, TRUE,
   NULL, 'numeric');
