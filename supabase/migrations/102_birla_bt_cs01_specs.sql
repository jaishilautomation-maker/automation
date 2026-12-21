-- =============================================================================
-- Migration 102 — Birla Tyre (BT-CS01) spec rebuild (A-20/1)
--
-- Source: Birla Tyre RAW MATERIAL SPECIFICATION, BT Code CS 01,
-- "SPECIFICATION PARAMETERS" table (exact order):
--
--  FNO  Material characteristic              Unit  Target       Limits    Test method
--  R,N  Appearance*                                As approved
--  R,N  Toluene insolubility *               %                  0.20 max  ASTM D 4578
--  N,O  Ash (@600°C, 20 min) *               %                  0.10 max  ASTM D 4574
--  N,O  Heat loss(@70°C, 2 hr) *             %                  0.30 max  ASTM D 4571
--  N,O  Mineral acidity (as H2SO4)           %                  0.10 max  ASTM D 4569
--  R,N  Sieve residue (88 µm), 170 mesh *    %                  0.20 max  ASTM D 4572
--  N,O  Bulk density *                       g/l                750 min   MP/009/P
--  N,O  Oil content (Nominal value 1%)       %     1            ±0.20     ASTM D 4573
--
-- Fixes:
--   * Toluene row used parameter 'insoluble_toluene_percent', which no
--     Batch Analysis field writes (the field is 'insolubility_toluene'), so a
--     Birla COA was blocked as a missing-parameter gap. Now 'insolubility_toluene'.
--   * Heat loss row had container_type 'Crucible', which rewrote the printed
--     label. Cleared so the label prints exactly as on the sheet.
--   * Oil ±0.20 around nominal 1 → min 0.80 / max 1.20 (target 1).
--   * Bulk density: the form calculated bd_mass / bd_volume in g/mL (~0.75),
--     but every party that specs it (BT-CS01, WE-15) uses g/l (750 min), so
--     every batch failed. The result is now calculated in g/l (× 1000).
-- =============================================================================

-- ── 1. Birla spec rows ─────────────────────────────────────────────────────
DELETE FROM public.coa_customer_specs WHERE party_code = 'BT-CS01';

INSERT INTO public.coa_customer_specs
  (party_code, customer_name, parameter, parameter_label, unit,
   min_value, max_value, target_value, test_method, remarks,
   sort_order, needs_verification, display_as_passing, is_active,
   fixed_pass_text, container_type, heat_loss_temp, editable_at_coa)
VALUES
  ('BT-CS01', 'Birla Tyre Ltd (BT-CS01)', 'colour_appearance',
   'Appearance*', NULL,
   NULL, NULL, NULL, NULL, 'As approved', 1, FALSE, FALSE, TRUE,
   'As approved', NULL, NULL, FALSE),

  ('BT-CS01', 'Birla Tyre Ltd (BT-CS01)', 'insolubility_toluene',
   'Toluene insolubility *', '%',
   NULL, 0.20, NULL, 'ASTM D 4578', NULL, 2, FALSE, FALSE, TRUE,
   NULL, NULL, NULL, FALSE),

  ('BT-CS01', 'Birla Tyre Ltd (BT-CS01)', 'ash_percent',
   'Ash (@600°C, 20 min) *', '%',
   NULL, 0.10, NULL, 'ASTM D 4574', NULL, 3, FALSE, FALSE, TRUE,
   NULL, NULL, NULL, FALSE),

  ('BT-CS01', 'Birla Tyre Ltd (BT-CS01)', 'heat_loss_percent',
   'Heat loss(@70°C, 2 hr) *', '%',
   NULL, 0.30, NULL, 'ASTM D 4571', NULL, 4, FALSE, FALSE, TRUE,
   NULL, NULL, 70, FALSE),

  ('BT-CS01', 'Birla Tyre Ltd (BT-CS01)', 'acidity_percent',
   'Mineral acidity (as H2SO4)', '%',
   NULL, 0.10, NULL, 'ASTM D 4569', NULL, 5, FALSE, FALSE, TRUE,
   NULL, NULL, NULL, FALSE),

  ('BT-CS01', 'Birla Tyre Ltd (BT-CS01)', 'mesh170_pct',
   'Sieve residue (88 µm), 170 mesh *', '%',
   NULL, 0.20, NULL, 'ASTM D 4572', NULL, 6, FALSE, FALSE, TRUE,
   NULL, NULL, NULL, FALSE),

  ('BT-CS01', 'Birla Tyre Ltd (BT-CS01)', 'bd_value',
   'Bulk density *', 'g/l',
   750, NULL, NULL, 'MP/009/P', NULL, 7, FALSE, FALSE, TRUE,
   NULL, NULL, NULL, FALSE),

  ('BT-CS01', 'Birla Tyre Ltd (BT-CS01)', 'oil_percent',
   'Oil content (Nominal value 1%)', '%',
   0.80, 1.20, 1, 'ASTM D 4573', '±0.20', 8, FALSE, FALSE, TRUE,
   NULL, NULL, NULL, FALSE);

-- ── 2. Bulk density result in g/l ──────────────────────────────────────────
UPDATE public.qc_test_definitions
   SET formula = '(bd_mass / bd_volume) * 1000',
       unit    = 'g/l',
       label   = 'Bulk Density (g/l)'
 WHERE test_key    = 'bd_value'
   AND phase       = 'B'
   AND material_id = (SELECT id FROM public.materials WHERE code = 'SULPHUR_POWDER' LIMIT 1);

-- =============================================================================
-- END MIGRATION 102
-- =============================================================================
