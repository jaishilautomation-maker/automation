-- =============================================================================
-- Migration 109 — Ceyenar "Active Ingradient (Sulphur content)" uses the
-- purity (Gooch crucible) method, like Purity for other parties:
--   E  = Empty Gooch Crucible with Sintered Disc Weight (G4)
--   W1 = Mass of sample taken
--   W2 = Mass of Empty wt + Residue
--   %  = ((W1 - (W2 - E)) / W1) * 100        (same formula as purity_percent)
-- Shown for Ceyenar only. Label spelled as on COA #202. Run after 108.
-- Safe to run more than once.
-- =============================================================================

INSERT INTO public.qc_test_definitions
  (material_id, phase, test_key, label, unit, input_type, is_calculated, sort_order, section_label, only_parties)
SELECT m.id, 'B', v.test_key, v.label, 'g', 'number', false, v.sort_order, 'Active Ingredient', ARRAY['Ceyenar']
  FROM public.materials m
 CROSS JOIN (VALUES
   ('active_ingredient_e',  'Active Ingredient: Empty Gooch Crucible with Sintered Disc Weight(G4), E', 1),
   ('active_ingredient_w1', 'Active Ingredient: Mass of sample taken, W1',                             2),
   ('active_ingredient_w2', 'Active Ingredient: Mass of Empty wt + Residue, W2',                       3)
 ) AS v(test_key, label, sort_order)
 WHERE m.code = 'SULPHUR_POWDER'
   AND NOT EXISTS (
     SELECT 1 FROM public.qc_test_definitions d
      WHERE d.material_id = m.id AND d.phase = 'B' AND d.test_key = v.test_key);

UPDATE public.qc_test_definitions
   SET is_calculated = true,
       formula       = '((active_ingredient_w1 - (active_ingredient_w2 - active_ingredient_e)) / active_ingredient_w1) * 100',
       label         = 'Active Ingradient (Sulphur content)',
       unit          = '%'
 WHERE test_key = 'active_ingredient_percent' AND phase = 'B'
   AND material_id = (SELECT id FROM public.materials WHERE code = 'SULPHUR_POWDER' LIMIT 1);

UPDATE public.coa_customer_specs
   SET parameter_label = 'Active Ingradient (Sulphur content)'
 WHERE party_code = 'Ceyenar' AND parameter = 'active_ingredient_percent';
