-- =============================================================================
-- Update Bridgestone (WE-10 / WE-15) COA Customer Specs
-- Based on the official Bridgestone COA document (Test Report No. 1001)
-- 
-- Specifications sourced from actual issued COA with ZEN-Z-ZAI test methods.
-- =============================================================================

-- Delete existing Bridgestone specs (clean slate)
DELETE FROM coa_customer_specs WHERE party_code IN ('WE-10', 'WE-15');

-- Insert WE-10 specifications
INSERT INTO coa_customer_specs (
  party_code,
  customer_name,
  parameter,
  parameter_label,
  unit,
  min_value,
  max_value,
  target_value,
  test_method,
  remarks,
  sort_order,
  needs_verification,
  is_active
) VALUES
  -- 1. Sieve Residue Jaishil 200m (%)
  ('WE-10', 'Bridgestone India Pvt. Ltd.', 'mesh200_pct', 'Sieve Residue Jaishil 200 m (%)', '%', NULL, 0.10, NULL, 'ISI METHOD', NULL, 1, FALSE, TRUE),
  
  -- 2. Bridgestone (150m) (%) - catalog maps to mesh100_pct
  ('WE-10', 'Bridgestone India Pvt. Ltd.', 'mesh100_pct', 'Bridgestone (150m) (%)', '%', NULL, 0.10, NULL, 'ZEN-Z-ZAI-551-107.2, IS-7303', NULL, 2, FALSE, TRUE),
  
  -- 3. Insoluble Content in Carbon Disulphide (%) - Bridgestone-specific 2-input formula field
  ('WE-10', 'Bridgestone India Pvt. Ltd.', 'insoluble_pct_bridgestone', 'Insoluble Content in Carbon Disulphide (%)', '%', NULL, 0.50, NULL, 'ZEN-Z-ZAI-551-109.1,IS-6655', NULL, 3, FALSE, TRUE),
  
  -- 4. Ash Content (%)
  ('WE-10', 'Bridgestone India Pvt. Ltd.', 'ash_percent', 'Ash Content (%)', '%', NULL, 0.15, NULL, 'ZEN-Z-ZAI-551-106', NULL, 4, FALSE, TRUE),
  
  -- 5. Moisture Content (Heat Loss %)
  ('WE-10', 'Bridgestone India Pvt. Ltd.', 'heat_loss_percent', 'Moisture Content (Heat Loss %)', '%', NULL, 0.20, NULL, 'ZEN-Z-ZAI-551-105.2, IS-6655', NULL, 5, FALSE, TRUE),
  
  -- 6. Free Acid Content (as H2 SO4) (%)
  ('WE-10', 'Bridgestone India Pvt. Ltd.', 'free_acid_percent', 'Free Acid Content (as H2 SO4)  (%)', '%', NULL, 0.03, NULL, 'ZEN-Z-ZAI-551-111.1,IS-6655', NULL, 6, FALSE, TRUE),
  
  -- 7. Appearance
  ('WE-10', 'Bridgestone India Pvt. Ltd.', 'colour_appearance', 'Appearance', NULL, NULL, NULL, NULL, NULL, 'Yellow Powder', 7, FALSE, TRUE),
  
  -- 8. Oil Content (%) - has spec center + range
  ('WE-10', 'Bridgestone India Pvt. Ltd.', 'oil_percent', 'Oil Content (%)', '%', 4.50, 5.50, 5.0, 'ZEN-Z-ZAI-551-110.1 GTIC F-2450', NULL, 8, FALSE, TRUE),
  
  -- 9. Analine point (Oil used in product) °C - no QC source field yet, placeholder
  -- ('WE-10', 'Bridgestone India Pvt. Ltd.', 'analine_point', 'Analine point (Oil used in product) °C', '°C', NULL, 105, NULL, NULL, NULL, 9, FALSE, TRUE),
  
  -- 10. Softening point °C (no spec in document, but parameter exists)
  ('WE-10', 'Bridgestone India Pvt. Ltd.', 'softening_point', 'Softening point °C', '°C', NULL, NULL, NULL, NULL, NULL, 10, FALSE, TRUE),
  
  -- 11. Acetone solubility (%) (no spec in document, but parameter exists)
  ('WE-10', 'Bridgestone India Pvt. Ltd.', 'acetone_solubility', 'Acetone solubility (%)', '%', NULL, NULL, NULL, NULL, NULL, 11, FALSE, TRUE),
  
  -- 12. Melting point °C (no spec in document, but parameter exists)
  ('WE-10', 'Bridgestone India Pvt. Ltd.', 'melting_point', 'Melting point °C', '°C', NULL, NULL, NULL, NULL, NULL, 12, FALSE, TRUE),
  
  -- 13. Total Sulphur Content %
  ('WE-10', 'Bridgestone India Pvt. Ltd.', 'total_sulphur_percent', 'Total Sulphur Content %', '%', 94.50, 95.50, 95.0, 'ZEN-Z-ZAI-551-112.1', NULL, 13, FALSE, TRUE);

-- Copy all WE-10 specs to WE-15 (same specifications)
INSERT INTO coa_customer_specs (
  party_code,
  customer_name,
  parameter,
  parameter_label,
  unit,
  min_value,
  max_value,
  target_value,
  test_method,
  remarks,
  sort_order,
  needs_verification,
  is_active
)
SELECT
  'WE-15' AS party_code,
  customer_name,
  parameter,
  parameter_label,
  unit,
  min_value,
  max_value,
  target_value,
  test_method,
  remarks,
  sort_order,
  needs_verification,
  is_active
FROM coa_customer_specs
WHERE party_code = 'WE-10';

-- Verify the update
-- Should show 13 rows × 2 parties = 26 total (analine_point commented out until QC field exists)
SELECT 
  party_code,
  parameter,
  parameter_label,
  min_value,
  max_value,
  target_value,
  sort_order
FROM coa_customer_specs
WHERE party_code IN ('WE-10', 'WE-15')
ORDER BY party_code, sort_order;
