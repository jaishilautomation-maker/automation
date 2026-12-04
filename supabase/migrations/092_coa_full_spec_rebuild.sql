-- =============================================================================
-- Migration 092 — Full rebuild of coa_customer_specs for all standard parties
--
-- Source: "COA OF MRF-CEAT-ETC-WITH-DIFF-ADDRESS.docx" (27 issued certificates,
-- verbatim). Every party's parameter set, labels, specs, sort_order, and
-- display_as_passing are taken from the actual printed COAs — not from the
-- spec sheets, which often list more parameters than are actually reported.
--
-- Rules applied:
--   1. Only parameters that have an ACTUAL value printed on at least one issued
--      COA for that party are included. Rows that always show "-" are excluded.
--   2. Labels match the printed COA exactly (degree signs, µ characters, case).
--   3. sort_order follows the Sr. number on the printed COA (1-12 as per
--      JSCI/QC/17 layout: purity/insolubility, acidity, ash, mesh-a/b/c,
--      oil, melting, sg, heat_loss, alkalinity, total_sulphur, acetone,
--      softening).
--   4. display_as_passing = TRUE only for MRF mesh rows (MRF prints % passing;
--      all other parties print % residue/retained).
--   5. Strategy: DELETE all rows for each party then INSERT fresh — avoids the
--      (customer_name, parameter, product_code) nullable-unique-key ON CONFLICT
--      issue. Safe because the resolver reads specs at COA-generation time; no
--      historical snapshot is affected.
--
-- Parties covered: Ceat R5299, Ceat 108, M2615 (MRF)
-- Parties NOT touched here (already correct or no issued COA reference):
--   Apollo 160108  — fixed in migration 090
--   WE-10 / WE-15  — fixed in migrations 085/087
--   BT-CS01        — only label fix needed (done in 091)
--   JKI-108        — no issued COA; keep as-is
--   BKT / LANXESS / Kremoint / Punjab Chem / UPL — no issued COA reference
-- =============================================================================

-- ── Ensure display_as_passing column exists (migration 073 adds it; guard here) ─
ALTER TABLE public.coa_customer_specs
    ADD COLUMN IF NOT EXISTS display_as_passing boolean NOT NULL DEFAULT false;

-- =============================================================================
-- CEAT R5299
-- Reference: issued COAs for Bhandup, Nashik, Halol, Radial, Ambernath,
--            Associated CEAT Sri Lanka, CEAT Kelani Sri Lanka.
-- Rows reported: 1 (purity), 2 (acidity), 3 (ash), 4a/4b/4c (mesh residue),
--                5 (oil), 6 (melting), 7 (sg), 8 (heat_loss).
-- Rows always "-": 9 (alkalinity), 10 (total_sulphur), 11 (acetone), 12 (softening).
-- Decimals from reference:
--   purity 2dp (99.91), acidity 4dp (0.0057), ash 3dp (0.047),
--   mesh100 2dp (0.00), mesh200 3dp (0.077), mesh325 3dp (8.590),
--   oil 2dp (1.07), melting 1dp (117.8), sg 3dp (2.070), heat_loss 3dp (0.084).
-- Spec: oil 0.9–1.1; sg "2.070 Typical" (printed as min=2.070 remarks='Typical');
--       melting 113–121; mesh100 max 0.00; mesh200 max 0.50; mesh325 max 10.00.
-- =============================================================================
DELETE FROM public.coa_customer_specs WHERE party_code = 'Ceat R5299';

INSERT INTO public.coa_customer_specs
  (party_code, customer_name, parameter, parameter_label, unit,
   min_value, max_value, target_value, test_method, remarks,
   sort_order, needs_verification, display_as_passing, is_active)
VALUES
  ('Ceat R5299','CEAT Ltd (R5299)','purity_percent',
   '% Purity solubility in CS2, Insoluble in CS2, Insoluble in Toluene.',
   '%', 99.5, NULL, NULL, 'IS \u2013 6655', 'CODE NO-R5299', 1, FALSE, FALSE, TRUE),

  ('Ceat R5299','CEAT Ltd (R5299)','acidity_percent',
   '% Acidity as H2SO4',
   '%', NULL, 0.050, NULL, 'IS \u2013 6655', NULL, 2, FALSE, FALSE, TRUE),

  ('Ceat R5299','CEAT Ltd (R5299)','ash_percent',
   '% Ash content',
   '%', NULL, 0.15, NULL, 'IS \u2013 6655', NULL, 3, FALSE, FALSE, TRUE),

  ('Ceat R5299','CEAT Ltd (R5299)','mesh100_pct',
   '% residue on wet sieve (150µ) 100 mesh',
   '%', NULL, 0.00, NULL, 'IS \u2013 7086', NULL, 4, FALSE, FALSE, TRUE),

  ('Ceat R5299','CEAT Ltd (R5299)','mesh200_pct',
   '% residue on wet sieve (75µ) 200 mesh',
   '%', NULL, 0.50, NULL, 'IS \u2013 7086', NULL, 5, FALSE, FALSE, TRUE),

  ('Ceat R5299','CEAT Ltd (R5299)','mesh325_pct',
   '% residue on wet sieve (45µ) 325 mesh',
   '%', NULL, 10.00, NULL, 'IS - 7086', NULL, 6, FALSE, FALSE, TRUE),

  ('Ceat R5299','CEAT Ltd (R5299)','oil_percent',
   '% Oil content',
   '%', 0.9, 1.1, 1.0, 'GTIC F 2405', NULL, 7, FALSE, FALSE, TRUE),

  ('Ceat R5299','CEAT Ltd (R5299)','melting_point',
   'Melting Point °C',
   '°C', 113, 121, 117, NULL, NULL, 8, FALSE, FALSE, TRUE),

  ('Ceat R5299','CEAT Ltd (R5299)','sg_value',
   'Sp. Gravity @25°C',
   'g/cm³', 2.070, NULL, 2.070, NULL, 'Typical', 9, FALSE, FALSE, TRUE),

  ('Ceat R5299','CEAT Ltd (R5299)','heat_loss_percent',
   '% Heat of loss at 65°C/70°C/105°C 2 hrs.',
   '%', NULL, 0.20, NULL, 'IS \u2013 6655', NULL, 10, FALSE, FALSE, TRUE);

-- =============================================================================
-- CEAT 108 (A/C CEAT resellers: Vilas Polymer, Mysore Polymers, Rubber King,
--           Vibrant Products, Innovative Tyres, Associated CEAT Sri Lanka)
-- Rows reported: 1 (purity), 2 (acidity), 3 (ash), 4a/4b (mesh residue),
--                7 (sg reference), 8 (heat_loss).
-- Rows NOT reported (always "-" on issued COAs): 5 (oil), 6 (melting),
--   9 (alkalinity), 10 (total_sulphur), 11 (acetone), 12 (softening).
-- Decimals: purity 2dp, acidity 4dp, ash 3dp, mesh100 2dp (0.00),
--           mesh200 3dp (0.020–0.049), sg 3dp (2.020), heat_loss 3dp.
-- Spec: mesh100 max 0.50; mesh200 max 1.00; sg "2.020 Typical".
-- Note: 325-mesh row NOT on issued 108 COAs — excluded.
-- =============================================================================
DELETE FROM public.coa_customer_specs WHERE party_code = 'Ceat 108';

INSERT INTO public.coa_customer_specs
  (party_code, customer_name, parameter, parameter_label, unit,
   min_value, max_value, target_value, test_method, remarks,
   sort_order, needs_verification, display_as_passing, is_active)
VALUES
  ('Ceat 108','CEAT Ltd (R108)','purity_percent',
   '% Purity solubility in CS2, Insoluble in CS2, Insoluble in Toluene.',
   '%', 98.0, NULL, NULL, 'IS \u2013 6655', 'CODE NO-108', 1, FALSE, FALSE, TRUE),

  ('Ceat 108','CEAT Ltd (R108)','acidity_percent',
   '% Acidity as H2SO4',
   '%', NULL, 0.020, NULL, 'IS \u2013 6655', NULL, 2, FALSE, FALSE, TRUE),

  ('Ceat 108','CEAT Ltd (R108)','ash_percent',
   '% Ash content',
   '%', NULL, 0.10, NULL, 'IS \u2013 6655', NULL, 3, FALSE, FALSE, TRUE),

  ('Ceat 108','CEAT Ltd (R108)','mesh100_pct',
   '% residue on wet sieve (150µ) 100 mesh',
   '%', NULL, 0.50, NULL, 'IS \u2013 7086', NULL, 4, FALSE, FALSE, TRUE),

  ('Ceat 108','CEAT Ltd (R108)','mesh200_pct',
   '% residue on wet sieve (75µ) 200 mesh',
   '%', NULL, 1.00, NULL, 'IS \u2013 7086', NULL, 5, FALSE, FALSE, TRUE),

  ('Ceat 108','CEAT Ltd (R108)','sg_value',
   'Sp. Gravity @25°C',
   'g/cm³', 2.020, NULL, 2.020, NULL, 'Typical', 7, FALSE, FALSE, TRUE),

  ('Ceat 108','CEAT Ltd (R108)','heat_loss_percent',
   '% Heat of loss at 65°C/70°C/105°C 2 hrs.',
   '%', NULL, 0.30, NULL, 'IS \u2013 6655', NULL, 8, FALSE, FALSE, TRUE);

-- =============================================================================
-- MRF M2615
-- Reference: issued COAs for Medak, Kottayam, Ponda, Dahej, HMSU Rollers,
--            BK Rubber Industries.
-- Rows reported: 1 (purity), 2 (acidity), 3 (ash), 4a/4b/4c (mesh PASSING),
--                5 (oil), 6 (melting), 7 (sg), 8 (heat_loss).
-- Rows NOT reported: 9–12 all "-".
-- Decimals: purity 2dp, acidity 4dp, ash 3dp,
--           mesh100 2dp (100 → prints "100"), mesh200 2dp (99.95),
--           mesh325 2dp (95.47), oil 3dp (1.064 on #467),
--           melting 2dp (117.84 on #467), sg 3dp (2.078–2.083),
--           heat_loss 3dp.
-- display_as_passing TRUE for all three mesh rows.
-- Spec from reference: mesh100 min 99.00; mesh200 min 94.00 (#346/#467);
--   mesh325 min 90.00; oil min 1.00; melting 113–119; sg 2.05–2.15;
--   heat_loss max 0.15; acidity max 0.010; purity min 99.00.
-- =============================================================================
DELETE FROM public.coa_customer_specs WHERE party_code = 'M2615';

INSERT INTO public.coa_customer_specs
  (party_code, customer_name, parameter, parameter_label, unit,
   min_value, max_value, target_value, test_method, remarks,
   sort_order, needs_verification, display_as_passing, is_active)
VALUES
  ('M2615','MRF Ltd','purity_percent',
   '% Purity solubility in CS2, insolublal in CS2, Insoluble in Toluene.',
   '%', 99.0, NULL, NULL, 'IS \u2013 6655', 'CODE NO-M2615', 1, FALSE, FALSE, TRUE),

  ('M2615','MRF Ltd','acidity_percent',
   '% Acidity as H2SO4',
   '%', NULL, 0.010, NULL, 'IS \u2013 6655', NULL, 2, FALSE, FALSE, TRUE),

  ('M2615','MRF Ltd','ash_percent',
   '% Ash content',
   '%', NULL, 0.15, NULL, 'IS \u2013 6655', NULL, 3, FALSE, FALSE, TRUE),

  ('M2615','MRF Ltd','mesh100_pct',
   '% passing on wet sieve (150µ) 100 mesh',
   '%', 99.0, NULL, NULL, 'IS \u2013 7086', NULL, 4, FALSE, TRUE, TRUE),

  ('M2615','MRF Ltd','mesh200_pct',
   '% passing on wet sieve (75µ) 200 mesh',
   '%', 94.0, NULL, NULL, 'IS \u2013 7086', NULL, 5, FALSE, TRUE, TRUE),

  ('M2615','MRF Ltd','mesh325_pct',
   '% passing on wet sieve (45µ) 325 mesh',
   '%', 90.0, NULL, NULL, 'IS - 7086', NULL, 6, FALSE, TRUE, TRUE),

  ('M2615','MRF Ltd','oil_percent',
   '% Oil content',
   '%', 1.00, NULL, NULL, 'GTICF 2405', NULL, 7, FALSE, FALSE, TRUE),

  ('M2615','MRF Ltd','melting_point',
   'Melting Point °C',
   '°C', 113, 119, NULL, NULL, NULL, 8, FALSE, FALSE, TRUE),

  ('M2615','MRF Ltd','sg_value',
   'Sp. Gravity @25°C',
   'g/cm³', 2.05, 2.15, NULL, NULL, NULL, 9, FALSE, FALSE, TRUE),

  ('M2615','MRF Ltd','heat_loss_percent',
   '% Heat of loss at 65°C/70°C/105°C 2 hrs.',
   '%', NULL, 0.15, NULL, 'IS \u2013 6655', NULL, 10, FALSE, FALSE, TRUE);

-- =============================================================================
-- END 092
-- =============================================================================
