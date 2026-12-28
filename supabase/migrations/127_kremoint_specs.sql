-- =============================================================================
-- Migration 127 - Kremoint Pharma COA / Batch Analysis / Final inspection
--   Order: 1 % Water, 2 % Residue on ignition, 3 % Assay (on anhydrous basis),
--          4 % Acidity as H2SO4, 5 mesh (a 100, b 200, c 325), 6 Melting Point (°C)
--   Code No. 2615. "%" before every parameter except Melting Point.
-- (° written as chr(176)). Idempotent.
-- =============================================================================

UPDATE public.parties SET code_number = '2615' WHERE party_code = 'Kremoint';

UPDATE public.coa_customer_specs SET parameter_label = '% Water', sort_order = 1
 WHERE party_code = 'Kremoint' AND parameter = 'moisture_percent';
UPDATE public.coa_customer_specs SET parameter_label = '% Residue on ignition', sort_order = 2
 WHERE party_code = 'Kremoint' AND parameter = 'ash_percent';
UPDATE public.coa_customer_specs SET parameter_label = '% Assay (on anhydrous basis)', sort_order = 3
 WHERE party_code = 'Kremoint' AND parameter = 'purity_percent';

DELETE FROM public.coa_customer_specs
 WHERE party_code = 'Kremoint'
   AND parameter IN ('acidity_percent', 'mesh100_pct', 'mesh200_pct', 'mesh325_pct', 'melting_point');

INSERT INTO public.coa_customer_specs
  (party_code, customer_name, parameter, parameter_label, unit,
   min_value, max_value, target_value, test_method, remarks,
   sort_order, needs_verification, display_as_passing, is_active,
   mesh_basis, container_type)
VALUES
  ('Kremoint', 'Kremoint Pharma', 'acidity_percent', '% Acidity as H2SO4', '%',
   NULL, NULL, NULL, NULL, NULL, 4, FALSE, FALSE, TRUE, NULL, NULL),
  ('Kremoint', 'Kremoint Pharma', 'mesh100_pct', '% passing on wet sieve (150µ) 100 mesh', '%',
   NULL, NULL, NULL, NULL, NULL, 5, FALSE, TRUE, TRUE, 'passing', NULL),
  ('Kremoint', 'Kremoint Pharma', 'mesh200_pct', '% passing on wet sieve (75µ) 200 mesh', '%',
   NULL, NULL, NULL, NULL, NULL, 6, FALSE, TRUE, TRUE, 'passing', NULL),
  ('Kremoint', 'Kremoint Pharma', 'mesh325_pct', '% passing on wet sieve (45µ) 325 mesh', '%',
   NULL, NULL, NULL, NULL, NULL, 7, FALSE, TRUE, TRUE, 'passing', NULL),
  ('Kremoint', 'Kremoint Pharma', 'melting_point', 'Melting Point (' || chr(176) || 'C)', chr(176) || 'C',
   NULL, NULL, NULL, NULL, NULL, 8, FALSE, FALSE, TRUE, NULL, NULL);
