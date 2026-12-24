-- =============================================================================
-- Migration 124 - UPL specification (Sulphur powder: Description, Sulphur,
-- Moisture, pH 10% dispersion, Bulk Density, Dry sieve 25/30 BSS, Impurities).
--
--   1. New Final Inspection test definitions, visible ONLY for party UPL.
--   2. Rebuild UPL coa_customer_specs from the customer's specification sheet.
-- Idempotent.
-- =============================================================================

DO $$
DECLARE
  mid_sp uuid;
BEGIN
  SELECT id INTO mid_sp FROM public.materials WHERE code = 'SULPHUR_POWDER';
  IF mid_sp IS NULL THEN
    RAISE EXCEPTION 'SULPHUR_POWDER material not found';
  END IF;

  -- (test_key, label, unit, formula, is_calculated, sort_order, section_label)
  INSERT INTO public.qc_test_definitions
    (material_id, phase, test_key, label, unit, input_type, formula, is_calculated,
     sort_order, section_label, only_parties, is_active)
  SELECT mid_sp, 'B', v.test_key, v.label, v.unit, 'number', v.formula, v.is_calc,
         v.sort_order, v.section_label, ARRAY['UPL']::text[], TRUE
    FROM (VALUES
      ('ph_10pct',     'pH (10% dispersion)',                         NULL::text, NULL::text,                 FALSE, 6010, 'pH (10% dispersion)'),
      ('bd_gcm3',      'Bulk Density (g/cm3)',                        'g/cm3',    'bd_mass / bd_volume',      TRUE,  6020, 'Bulk Density (g/cm3)'),
      ('bss25_pct',    'Dry sieve test: 25 BSS test sieve - Passing', '%',        NULL,                       FALSE, 6030, 'Dry sieve test'),
      ('bss30_pct',    'Dry sieve test: 30 BSS test sieve - Passing', '%',        NULL,                       FALSE, 6040, 'Dry sieve test'),
      ('lead_ppm',     'Lead (Pb)',                                   'ppm',      NULL,                       FALSE, 6050, 'Impurities content (ppm)'),
      ('arsenic_ppm',  'Arsenic (As)',                                'ppm',      NULL,                       FALSE, 6060, 'Impurities content (ppm)'),
      ('cadmium_ppm',  'Cadmium (Cd)',                                'ppm',      NULL,                       FALSE, 6070, 'Impurities content (ppm)'),
      ('mercury_ppm',  'Mercury (Hg)',                                'ppm',      NULL,                       FALSE, 6080, 'Impurities content (ppm)')
    ) AS v(test_key, label, unit, formula, is_calc, sort_order, section_label)
   WHERE NOT EXISTS (
     SELECT 1 FROM public.qc_test_definitions d
      WHERE d.material_id = mid_sp AND d.phase = 'B'
        AND d.product_id IS NULL AND d.test_key = v.test_key
   );
END $$;

-- ---------------------------------------------------------------------------
-- UPL customer specs (replaces the two earlier rows)
-- ---------------------------------------------------------------------------
DELETE FROM public.coa_customer_specs WHERE party_code = 'UPL';

INSERT INTO public.coa_customer_specs
  (party_code, customer_name, parameter, parameter_label, unit,
   min_value, max_value, target_value, test_method, remarks,
   sort_order, needs_verification, display_as_passing, is_active,
   fixed_pass_text, result_mode)
VALUES
  ('UPL', 'UPL Ltd', 'colour_appearance', 'Description', NULL,
   NULL, NULL, NULL, 'Visual', NULL, 1, FALSE, FALSE, TRUE,
   'Bright yellow colored free flowing powder, free from lumps and visible extraneous matter.', 'complies'),
  ('UPL', 'UPL Ltd', 'purity_percent', 'Sulphur content (%w/w)', '%',
   99.5, NULL, NULL, 'UPL Internal', NULL, 2, FALSE, FALSE, TRUE, NULL, 'numeric'),
  ('UPL', 'UPL Ltd', 'moisture_percent', 'Moisture content (%w/w)', '%',
   NULL, 0.5, NULL, 'CIPAC MT 30.1', NULL, 3, FALSE, FALSE, TRUE, NULL, 'numeric'),
  ('UPL', 'UPL Ltd', 'ph_10pct', 'pH (10% dispersion)', NULL,
   5.5, 8.0, NULL, 'CIPAC MT 75.3', NULL, 4, FALSE, FALSE, TRUE, NULL, 'numeric'),
  ('UPL', 'UPL Ltd', 'bd_gcm3', 'Bulk Density (g/cm3)', 'g/cm3',
   0.50, 0.70, NULL, 'UPL Internal', NULL, 5, FALSE, FALSE, TRUE, NULL, 'numeric'),
  ('UPL', 'UPL Ltd', 'bss25_pct', 'Dry sieve test (%w/w) - 25 BSS Test sieve-Passing', '%',
   98.0, NULL, NULL, 'CIPAC MT 59.1', NULL, 6, FALSE, FALSE, TRUE, NULL, 'numeric'),
  ('UPL', 'UPL Ltd', 'bss30_pct', 'Dry sieve test (%w/w) - 30 BSS Test sieve-Passing', '%',
   99.0, NULL, NULL, 'CIPAC MT 59.1', NULL, 7, FALSE, FALSE, TRUE, NULL, 'numeric'),
  ('UPL', 'UPL Ltd', 'lead_ppm', 'Impurities content (ppm) - Lead (Pb)', 'ppm',
   NULL, 10, NULL, 'UPL Internal', NULL, 8, FALSE, FALSE, TRUE, NULL, 'numeric'),
  ('UPL', 'UPL Ltd', 'arsenic_ppm', 'Impurities content (ppm) - Arsenic (As)', 'ppm',
   NULL, 5, NULL, 'UPL Internal', NULL, 9, FALSE, FALSE, TRUE, NULL, 'numeric'),
  ('UPL', 'UPL Ltd', 'cadmium_ppm', 'Impurities content (ppm) - Cadmium (Cd)', 'ppm',
   NULL, 2, NULL, 'UPL Internal', NULL, 10, FALSE, FALSE, TRUE, NULL, 'numeric'),
  ('UPL', 'UPL Ltd', 'mercury_ppm', 'Impurities content (ppm) - Mercury (Hg)', 'ppm',
   NULL, 1, NULL, 'UPL Internal', NULL, 11, FALSE, FALSE, TRUE, NULL, 'numeric');
