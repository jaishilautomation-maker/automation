-- =============================================================================
-- Migration 090: Apollo 160108 COA fixes
--
-- 1. Fix spec labels: degree sign in heat loss, correct wording per spec sheet.
-- 2. Add sg_value spec row (Sp. Gravity 2.05 Typical — reference info).
-- 3. Ensure total_sulphur_percent is active with ASTM D 4239 method.
-- 4. Seed Apollo 160108 ship-to addresses.
--
-- Strategy for coa_customer_specs: DELETE existing Apollo rows then re-insert
-- (same approach as migration 047). The unique constraint is
-- (customer_name, parameter, product_code) which includes a nullable column,
-- making ON CONFLICT unreliable with NULLs in Postgres.
-- =============================================================================

-- ── 1–3. Replace all Apollo 160108 spec rows cleanly ─────────────────────────
DELETE FROM public.coa_customer_specs
 WHERE party_code = 'Apollo 160108';

INSERT INTO public.coa_customer_specs
  (party_code, customer_name, parameter, parameter_label, unit,
   min_value, max_value, target_value, test_method, remarks, sort_order,
   needs_verification, is_active)
VALUES
  -- Total Sulphur (spec min 99.00, ASTM D 4239)
  ('Apollo 160108', 'Apollo Tyres', 'total_sulphur_percent',
   'Total Sulphur Content', '%',
   99.00, NULL, NULL, 'ASTM D 4239', NULL, 1, FALSE, TRUE),

  -- Loss on heating (max 0.150, ASTM D 4571)
  ('Apollo 160108', 'Apollo Tyres', 'heat_loss_percent',
   'Loss on heating (70°C / 2 hrs)', '%',
   NULL, 0.150, NULL, 'ASTM D 4571', NULL, 2, FALSE, TRUE),

  -- Ash content (max 0.100, ASTM D 4574)
  ('Apollo 160108', 'Apollo Tyres', 'ash_percent',
   'Ash content (750°C / 2 hr)', '%',
   NULL, 0.100, NULL, 'ASTM D 4574', NULL, 3, FALSE, TRUE),

  -- Sieve residue 150 µm / 100 mesh (max 0.500, ASTM D 4572)
  ('Apollo 160108', 'Apollo Tyres', 'mesh100_pct',
   'Sieve residue 150 µm (100 mesh)', '%',
   NULL, 0.500, NULL, 'ASTM D 4572', NULL, 4, FALSE, TRUE),

  -- Sieve residue 75 µm / 200 mesh (max 9.000, ASTM D 4572)
  ('Apollo 160108', 'Apollo Tyres', 'mesh200_pct',
   'Sieve residue 75 µm (200 mesh)', '%',
   NULL, 9.000, NULL, 'ASTM D 4572', NULL, 5, FALSE, TRUE),

  -- Acidity as H2SO4 (max 0.010, ASTM D 4569)
  ('Apollo 160108', 'Apollo Tyres', 'acidity_percent',
   'Acidity (as H2SO4)', '%',
   NULL, 0.010, NULL, 'ASTM D 4569', NULL, 6, FALSE, TRUE),

  -- Oil content (min 0.250 max 0.750 target 0.500, ASTM D 4573)
  ('Apollo 160108', 'Apollo Tyres', 'oil_percent',
   'Oil content (Sulphur)', '%',
   0.250, 0.750, 0.500, 'ASTM D 4573', NULL, 7, FALSE, TRUE),

  -- Insoluble in toluene (max 0.500, ASTM D 1766)
  ('Apollo 160108', 'Apollo Tyres', 'insolubility_toluene',
   'Insoluble in toluene', '%',
   NULL, 0.500, NULL, 'ASTM D 1766', NULL, 8, FALSE, TRUE),

  -- Sp. Gravity @ 25°C (reference only — Typical 2.05)
  ('Apollo 160108', 'Apollo Tyres', 'sg_value',
   'Sp. Gravity @ 25°C', 'g/cm3',
   2.05, NULL, 2.05, NULL, 'Typical', 9, FALSE, TRUE);

-- ── 4. Ship-to addresses for Apollo 160108 ───────────────────────────────────
INSERT INTO public.party_ship_to_addresses (party_code, label, address, sort_order)
VALUES
  ('Apollo 160108', 'Taloja (Maharashtra)',
   E'APOLLO TYRES LTD.\nPLOT NO. D-1/1, MIDC INDUSTRIAL AREA,\nTALOJA, DIST. RAIGAD,\nMAHARASHTRA - 410208', 1),
  ('Apollo 160108', 'Chennai (Tamil Nadu)',
   E'APOLLO TYRES LTD.\nSINGAPERUMALKOVIL POST,\nCHENNAI - 601103,\nTAMIL NADU', 2),
  ('Apollo 160108', 'Limda (Gujarat)',
   E'APOLLO TYRES LTD.\nVILLAGE LIMDA, TALUKA WAGHODIA,\nDIST. VADODARA,\nGUJARAT - 391760', 3)
ON CONFLICT (party_code, label) DO UPDATE
  SET address    = EXCLUDED.address,
      sort_order = EXCLUDED.sort_order,
      is_active  = TRUE;
