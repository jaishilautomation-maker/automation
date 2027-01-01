-- =============================================================================
-- A-20 Migration 057: Sulphur SC Phase B = "NEW (A) GUM CALCATION" Excel
--
-- Source: sheet "SULPHUR GUM 55.7 BASIS (2)" (rows 6-797, current formulas):
--   SLURY CONTAINT  F = 5570 / CONTAINT            (% of final lot that is slurry)
--   K GUM           G = SLURY WEIGHT x 8.57 / F
--   SAG             H = SLURY WEIGHT x 0.1  / F
--   WATER %         I = 99.5 - F - 8.67
--   WATER           J = SLURY WEIGHT x I / F
-- Check (row 794, lot 297): content 64.89, slurry 545 kg
--   -> K gum 54.4126, SAG 0.6349, water 31.6979.
--
-- In the app's terms (final weight W = slurry x content / 55.70):
--   K gum  = 8.57 % of W
--   SAG    = 0.10 % of W
--   Water  = 99.5 % of W - slurry - K gum - SAG
-- So:
--   * default target = 55.70 %                     (the Excel basis)
--   * Kelzan (JSC06)  phase_b_pct = 8.57
--   * SAG 1572 (JSC45) phase_b_pct = 0.10
--   * water_basis_pct = 99.5
--   * Proxel GXL (JSC53) is not in the Excel sheet: removed from the
--     calculation (phase_b_pct = 0, so its Phase B instruction is 0 kg).
--     To add it back later: set phase_b_pct = NULL (job-card %, 1.8425/630).
-- Cards already calculated keep their saved quantities (snapshot).
-- Idempotent.
-- =============================================================================
BEGIN;

ALTER TABLE public.job_card_phase_config
    ADD COLUMN IF NOT EXISTS water_basis_pct numeric(8,4);

ALTER TABLE public.product_formula_items
    ADD COLUMN IF NOT EXISTS phase_b_pct      numeric(12,6),
    ADD COLUMN IF NOT EXISTS in_water_balance boolean NOT NULL DEFAULT true;

COMMENT ON COLUMN public.job_card_phase_config.water_basis_pct IS
  'Phase B water tops the lot up to this % of the target weight. NULL = 100.';
COMMENT ON COLUMN public.product_formula_items.phase_b_pct IS
  'Phase B % of final lot weight used by the chemist calculation. NULL = instructed_qty / reference_batch_size.';
COMMENT ON COLUMN public.product_formula_items.in_water_balance IS
  'false = ingredient is added at its % but not deducted when the water is balanced.';

UPDATE public.job_card_phase_config
   SET default_target_pct = 55.70,
       water_basis_pct    = 99.5,
       notes = 'Sulphur SC. Phase B per NEW (A) GUM CALCATION Excel, 55.7 basis.'
 WHERE job_card_product_code = 'SULPHUR_SC';

UPDATE public.product_formula_items f
   SET phase_b_pct = v.pct, in_water_balance = v.bal
  FROM public.products p,
       (VALUES ('JSC06', 8.57::numeric, true),
               ('JSC45', 0.10::numeric, true),
               ('JSC53', 0::numeric, false)) AS v(jsc, pct, bal)
 WHERE f.product_id = p.id
   AND p.code = 'SULPHUR_SC'
   AND f.phase = 'B'
   AND f.jsc_code = v.jsc;

COMMIT;

NOTIFY pgrst, 'reload schema';

-- Verify:
-- SELECT f.component_name, f.jsc_code, f.phase_b_pct, f.in_water_balance
--   FROM product_formula_items f JOIN products p ON p.id = f.product_id
--  WHERE p.code = 'SULPHUR_SC' AND f.phase = 'B' ORDER BY f.order_no;
-- SELECT default_target_pct, water_basis_pct FROM job_card_phase_config
--  WHERE job_card_product_code = 'SULPHUR_SC';
