-- =============================================================================
-- A-20 Migration 058: Zinc SC (Nutrizin) Phase B = "NEW (A) GUM CALCATION" Excel
--
-- Requires migration 057 (phase_b_pct / water_basis_pct columns).
--
-- Source: sheet "zinc k gum 1.4%" (rows 2-40, current formulas):
--   TOTAL WT       E = SLURRY WT x Zn% / 0.4 / 100   (target 40 % zinc)
--   PHASE B WT     F = E - SLURRY WT
--   K Gum (JSC06)  H = E x 14.48 / 100
--   SAG (JSC45)    J = E x 0.00014                    (= 0.014 %)
--   WATER          K = F - H - J
-- Check (row 40, lot 78): slurry 600 kg, Zn 54.1 %
--   -> total 811.5, K gum 117.5052, SAG 0.11361, water 93.88119.
--
-- In the app's terms:
--   * default target = 40 %         (was 39.50)
--   * Kelzan (JSC06)  phase_b_pct = 14.48
--   * SAG 1572 (JSC45) phase_b_pct = 0.014
--   * water = balance to 100 % (water_basis_pct NULL = 100)
-- Applied to both Phase B variants (B_843, B_808).
-- Cards already calculated keep their saved quantities (snapshot).
-- Idempotent.
-- =============================================================================
BEGIN;

UPDATE public.job_card_phase_config
   SET default_target_pct = 40.0,
       water_basis_pct    = NULL,
       notes = 'Zinc SC (Nutrizin). Phase B per NEW (A) GUM CALCATION Excel, zinc k gum 1.4%, 40 % basis.'
 WHERE job_card_product_code = 'NUTRIZIN';

UPDATE public.product_formula_items f
   SET phase_b_pct = v.pct, in_water_balance = true
  FROM public.products p,
       (VALUES ('JSC06', 14.48::numeric),
               ('JSC45', 0.014::numeric)) AS v(jsc, pct)
 WHERE f.product_id = p.id
   AND p.code = 'NUTRIZIN'
   AND f.phase LIKE 'B%'
   AND f.jsc_code = v.jsc;

COMMIT;

NOTIFY pgrst, 'reload schema';

-- Verify:
-- SELECT f.phase, f.component_name, f.jsc_code, f.phase_b_pct
--   FROM product_formula_items f JOIN products p ON p.id = f.product_id
--  WHERE p.code = 'NUTRIZIN' AND f.phase LIKE 'B%' ORDER BY f.phase, f.order_no;
-- SELECT default_target_pct FROM job_card_phase_config WHERE job_card_product_code = 'NUTRIZIN';
