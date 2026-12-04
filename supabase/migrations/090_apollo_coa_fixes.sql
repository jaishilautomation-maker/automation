-- =============================================================================
-- Migration 090: Apollo 160108 COA fixes
--
-- 1. Fix spec labels: add degree sign to heat loss, match Apollo spec sheet wording.
-- 2. Add sg_value spec row (Sp. Gravity 2.05 Typical — reference info, no hard limit).
-- 3. Add total_sulphur_percent spec row (min 99.00, ASTM D 4239).
-- 4. Add Apollo 160108 ship-to addresses (from Apollo spec sheet / COA reference).
--
-- Idempotent: ON CONFLICT DO UPDATE / DO NOTHING.
-- =============================================================================

-- ── 1. Fix Apollo spec labels ─────────────────────────────────────────────────
UPDATE public.coa_customer_specs
   SET parameter_label = 'Loss on heating (70°C / 2 hrs)'
 WHERE party_code = 'Apollo 160108'
   AND parameter = 'heat_loss_percent';

UPDATE public.coa_customer_specs
   SET parameter_label = 'Total Sulphur Content'
 WHERE party_code = 'Apollo 160108'
   AND parameter = 'total_sulphur_percent';

UPDATE public.coa_customer_specs
   SET parameter_label = 'Ash content (750°C / 2 hr)'
 WHERE party_code = 'Apollo 160108'
   AND parameter = 'ash_percent';

UPDATE public.coa_customer_specs
   SET parameter_label = 'Acidity (as H2SO4)'
 WHERE party_code = 'Apollo 160108'
   AND parameter = 'acidity_percent';

UPDATE public.coa_customer_specs
   SET parameter_label = 'Oil content (Sulphur)'
 WHERE party_code = 'Apollo 160108'
   AND parameter = 'oil_percent';

UPDATE public.coa_customer_specs
   SET parameter_label = 'Insoluble in toluene'
 WHERE party_code = 'Apollo 160108'
   AND parameter = 'insolubility_toluene';

UPDATE public.coa_customer_specs
   SET parameter_label = 'Sieve residue 150 µm (100 mesh)'
 WHERE party_code = 'Apollo 160108'
   AND parameter = 'mesh100_pct';

UPDATE public.coa_customer_specs
   SET parameter_label = 'Sieve residue 75 µm (200 mesh)'
 WHERE party_code = 'Apollo 160108'
   AND parameter = 'mesh200_pct';

-- ── 2. Add sg_value spec row (reference only — Typical 2.05) ─────────────────
INSERT INTO public.coa_customer_specs
  (party_code, customer_name, parameter, parameter_label, unit,
   min_value, max_value, target_value, test_method, remarks, sort_order,
   needs_verification, is_active)
VALUES
  ('Apollo 160108', 'Apollo Tyres', 'sg_value',
   'Sp. Gravity @ 25°C', 'g/cm3',
   2.05, NULL, 2.05, NULL, 'Typical', 9, FALSE, TRUE)
ON CONFLICT (party_code, parameter) DO UPDATE
  SET parameter_label = EXCLUDED.parameter_label,
      min_value       = EXCLUDED.min_value,
      target_value    = EXCLUDED.target_value,
      remarks         = EXCLUDED.remarks,
      is_active       = TRUE;

-- ── 3. Ensure total_sulphur_percent is active with correct values ─────────────
INSERT INTO public.coa_customer_specs
  (party_code, customer_name, parameter, parameter_label, unit,
   min_value, max_value, target_value, test_method, remarks, sort_order,
   needs_verification, is_active)
VALUES
  ('Apollo 160108', 'Apollo Tyres', 'total_sulphur_percent',
   'Total Sulphur Content', '%',
   99.00, NULL, NULL, 'ASTM D 4239', NULL, 1, FALSE, TRUE)
ON CONFLICT (party_code, parameter) DO UPDATE
  SET parameter_label = EXCLUDED.parameter_label,
      min_value       = EXCLUDED.min_value,
      test_method     = EXCLUDED.test_method,
      is_active       = TRUE;

-- ── 4. Ship-to addresses for Apollo 160108 ───────────────────────────────────
-- Source: Apollo Tyres raw material specification sheet (page 4 of party spec doc).
-- Apollo has multiple plants; seed the main ones known from the spec.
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
