-- =============================================================================
-- Migration 106 — Batch Analysis (Sulphur Powder, phase B), all parties
--
--   1. Specific Gravity stays AUTO-calculated from the pycnometer inputs
--      (undoes the manual-entry change if an earlier copy of 105 was run):
--        SG = (W2 - W1) / ((W2 - W1) - (W3 - W4)) * SL
--      Pass/fail is checked against each party's sg_value spec, as before.
--   2. Heat loss W2 label: "Crucible + residue after heating (W2)"
--                       →  "Petri Dish + residue after heating (W2)"
-- Safe to run more than once.
-- =============================================================================

UPDATE public.qc_test_definitions
   SET is_calculated = true,
       formula       = '((sg_w2 - sg_w1) / ((sg_w2 - sg_w1) - (sg_w3 - sg_w4))) * sg_sl'
 WHERE test_key = 'sg_value' AND phase = 'B'
   AND material_id = (SELECT id FROM public.materials WHERE code = 'SULPHUR_POWDER' LIMIT 1);

UPDATE public.qc_test_definitions
   SET label = 'Petri Dish + residue after heating (W2)'
 WHERE test_key = 'heat_loss_w2' AND phase = 'B'
   AND material_id = (SELECT id FROM public.materials WHERE code = 'SULPHUR_POWDER' LIMIT 1);
