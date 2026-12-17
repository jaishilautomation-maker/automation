-- =============================================================================
-- Migration 098 — Spec corrections from audit (2025)
--
-- Fixes:
--   1. Punjab Chemicals — corrected against handwritten note (page 11 of party
--      spec PDF). Removes invented parameters (modulus, hardness,
--      gravity_dispersing) that have no QC source key and block COA generation.
--      Fixes purity min 99.0 → 99.5. Adds moisture (max 0.20) and mesh325
--      (min 90%, passing basis). Acidity corrected to 0.0157 max.
--
--   2. BT-CS01 (Birla Tyre) — bulk density min corrected 850 → 750 g/l per
--      the Birla spec sheet (page 7, "750 min").
--
--   3. Rubber Industries — mesh100 and mesh200 rows get mesh_basis = 'selectable'
--      so the chemist can choose passing or retained at COA generation.
-- =============================================================================

-- ── 1. Punjab Chemicals ──────────────────────────────────────────────────────
-- Full rebuild: drop all current Punjab rows and re-seed from handwritten note.
-- Handwritten note values:
--   Purity (Solubility in CS2): min 99.5
--   Melting point: 117–118 °C
--   Moisture: max 0.20 %
--   Ash: max 0.15 %
--   Acidity (as H2SO4): max 0.0157 %
--   Mesh (350 mesh / ~45µ / 325 mesh): 90% passing
DELETE FROM public.coa_customer_specs WHERE party_code = 'Punjab';

INSERT INTO public.coa_customer_specs
  (party_code, customer_name, parameter, parameter_label, unit,
   min_value, max_value, target_value, test_method, remarks,
   sort_order, needs_verification, display_as_passing, is_active,
   mesh_basis)
VALUES
  ('Punjab', 'Punjab Chemicals Pvt Ltd', 'purity_percent',
   '% Purity solubility in CS2', '%',
   99.5, NULL, NULL, 'IS – 6655', NULL, 1, FALSE, FALSE, TRUE,
   NULL),

  ('Punjab', 'Punjab Chemicals Pvt Ltd', 'melting_point',
   'Melting point', '°C',
   117, 118, NULL, NULL, NULL, 2, FALSE, FALSE, TRUE,
   NULL),

  ('Punjab', 'Punjab Chemicals Pvt Ltd', 'moisture_percent',
   '% Moisture content', '%',
   NULL, 0.20, NULL, 'IS – 6655', NULL, 3, FALSE, FALSE, TRUE,
   NULL),

  ('Punjab', 'Punjab Chemicals Pvt Ltd', 'ash_percent',
   '% Ash content', '%',
   NULL, 0.15, NULL, 'IS – 6655', NULL, 4, FALSE, FALSE, TRUE,
   NULL),

  ('Punjab', 'Punjab Chemicals Pvt Ltd', 'acidity_percent',
   '% Acidity as H2SO4', '%',
   NULL, 0.0157, NULL, 'IS – 6655', NULL, 5, FALSE, FALSE, TRUE,
   NULL),

  ('Punjab', 'Punjab Chemicals Pvt Ltd', 'mesh325_pct',
   '% passing on wet sieve (45µ) 325 mesh / 350 mesh', '%',
   90.0, NULL, NULL, 'IS – 7086', NULL, 6, FALSE, FALSE, TRUE,
   'passing');

-- ── 2. BT-CS01 — bulk density min 850 → 750 g/l ─────────────────────────────
UPDATE public.coa_customer_specs
SET min_value = 750
WHERE party_code = 'BT-CS01'
  AND parameter  = 'bd_value';

-- ── 3. Rubber Industries — set mesh_basis = 'selectable' on mesh rows ────────
UPDATE public.coa_customer_specs
SET mesh_basis = 'selectable'
WHERE party_code = 'Rubber'
  AND parameter IN ('mesh100_pct', 'mesh200_pct');

-- =============================================================================
-- END MIGRATION 098
-- =============================================================================
