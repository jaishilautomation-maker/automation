-- =============================================================================
-- Add oil_type dropdown field for Bridgestone (WE-10 / WE-15)
-- Sr 13 on the Bridgestone COA: "Oil type (Oil used in Product)" = "Napthenic Oil"
-- This is a select (dropdown) field with options: Napthenic Oil.
-- =============================================================================
DO $$
DECLARE
  mid uuid;
BEGIN
  SELECT id INTO mid FROM public.materials WHERE code = 'SULPHUR_POWDER';

  IF mid IS NULL THEN
    RAISE EXCEPTION 'Material SULPHUR_POWDER not found';
  END IF;

  -- Remove if already exists (safe to re-run)
  DELETE FROM public.qc_test_definitions
  WHERE material_id = mid
    AND phase::text = 'B'
    AND test_key = 'oil_type';

  INSERT INTO public.qc_test_definitions
    (material_id, phase, test_key, label, unit, input_type, options, formula, is_calculated, sort_order, only_parties, section_label)
  VALUES
    (mid, 'B', 'oil_type', 'Oil type (Oil used in Product)', NULL, 'select', '["Napthenic Oil"]'::jsonb, NULL, false, 99, ARRAY['WE-10', 'WE-15'], 'Oil');

  RAISE NOTICE 'Inserted oil_type for material_id = %', mid;
END $$;

-- Add oil_type spec row for WE-10 and WE-15
DELETE FROM coa_customer_specs
WHERE party_code IN ('WE-10', 'WE-15') AND parameter = 'oil_type';

INSERT INTO coa_customer_specs
  (party_code, customer_name, parameter, parameter_label, unit, min_value, max_value, target_value, test_method, remarks, sort_order, needs_verification, is_active)
VALUES
  ('WE-10', 'Bridgestone India Pvt. Ltd.', 'oil_type', 'Oil type (Oil used in Product)', NULL, NULL, NULL, NULL, NULL, NULL, 14, FALSE, TRUE),
  ('WE-15', 'Bridgestone India Pvt. Ltd.', 'oil_type', 'Oil type (Oil used in Product)', NULL, NULL, NULL, NULL, NULL, NULL, 14, FALSE, TRUE);

-- Verify
SELECT test_key, label, only_parties FROM qc_test_definitions
WHERE test_key = 'oil_type';
