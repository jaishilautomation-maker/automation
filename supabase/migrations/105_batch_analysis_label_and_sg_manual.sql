-- =============================================================================
-- Migration 105 — Batch Analysis (Sulphur Powder, phase B) wording + manual SG
--
-- Applies to every party (the definitions are shared):
--   1. purity_e            "Purity: Empty Crucible Weight, E"
--                       →  "Purity: Empty Gooch Crucible with Sintered Disc Weight(G4), E"
--   2. (withdrawn) sg_value manual entry — SG stays auto-calculated (106).
--   3. heat_loss_crucible  "Empty crucible weight (E)" → "Empty Petri Dish Weight (E)"
-- Units stay as they are ("g"), so the form shows "... (g)".
--
-- Revert SG: SET is_calculated = true, formula = <previous formula from 001>.
-- =============================================================================

UPDATE public.qc_test_definitions
   SET label = 'Purity: Empty Gooch Crucible with Sintered Disc Weight(G4), E'
 WHERE test_key = 'purity_e' AND phase = 'B'
   AND material_id = (SELECT id FROM public.materials WHERE code = 'SULPHUR_POWDER' LIMIT 1);

-- (Manual SG entry was withdrawn: SG stays auto-calculated, see migration 106.)

UPDATE public.qc_test_definitions
   SET label = 'Empty Petri Dish Weight (E)'
 WHERE test_key = 'heat_loss_crucible' AND phase = 'B'
   AND material_id = (SELECT id FROM public.materials WHERE code = 'SULPHUR_POWDER' LIMIT 1);
