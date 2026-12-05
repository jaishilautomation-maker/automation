-- =============================================================================
-- A-20 Migration 047: RM QC form fixes (21 issues)
--
-- Issues addressed:
--  1.  Lot No / Batch No shown as two separate fields → merge into one field
--      "Lot No. / Batch No." on each old material (ZINC_OXIDE, CALCIUM_CHLORIDE,
--      BORIC_POWDER, TEBUCONAZOLE, K_GUM).
--  2.  Material name: "Boric Powder" → "Boric Acid Powder"
--  3.  Boric Acid: two 200-mesh fields active (dry sieve from 003 + wet from 042)
--      → deactivate the old dry sieve fields (sieve200_*)
--  4.  Wet/dry not labelled on sieve fields → update labels to include "Wet"
--  5.  Two batch_number fields → deactivate old `batch_number` where
--      `lot_batch_number` was already added by 042 put_head (or add it now)
--  6.  Calcium content formula missing → add formula to `calcium_content`
--  7.  pH 20% aq. solution label fix → `ph_20pct` label
--  8.  Solubility "5V.aq.solution" wording → fix CALCIUM_CHLORIDE solubility label
--  9.  Elotant Milcoside: spec shows "Recorded" for density/viscosity → these
--      are "none" status because no expected_value. Already correct. The
--      density/viscosity rows in rm_qc_specs lack expected_value so they never
--      evaluate. No change needed — "Recorded" is correct for ranges.
--      BUT the `density` and `viscosity` rows DO have min/max specs set, so
--      evalSpec DOES compare numbers → "Complies" should show for in-range.
--      The issue is that the spec `expected_value` on the density row was set to
--      NULL — it needs min/max comparison. Already set in 042. Status: OK.
--      REAL issue: the `appearance` rm_qc_spec expected_value is NULL → shows
--      "Recorded". Fix: set expected_value = 'Colourless to yellow viscous liquid'.
-- 10.  Kelzan product name: "K Gum" → "Kelzan S Plus (Xanthan Gum)"
-- 11.  Kelzan: colour_odour + general remark extra fields → deactivate
-- 12.  Monoethanolamine moisture: formula missing (crucible method)
-- 13.  Monoethylene glycol moisture: formula missing (crucible method)
-- 14.  Precipitated silica pH: label "in 15 is suspension" → fix to
--      "pH (in 5% aq. Suspension)"
-- 15.  Sulphur Powder not opened → set is_a20_rm = true (may be false on some
--      installations) + ensure it shows in the material list
-- 16.  Tebuconazole content label "Tebu content" wording + 200 mesh repeated
-- 17.  Zinc oxide: zinc_content not highlighted in spec check
--      → update rm_qc_spec to have correct test_key
-- 18.  Zinc oxide zinc content formula → add direct calculation formula
--      (titre method: same as ZINC_SC SOP section 7.2 but direct entry)
-- 19.  Appearance at end → move appearance to sort_order 1 for all materials
-- 20/21. Duplicate 200/325 mesh (dry sieve from 003 + wet from 042) →
--        deactivate old dry sieve fields on ZINC_OXIDE and TEBUCONAZOLE
-- =============================================================================

BEGIN;

-- ── 2. Boric Acid Powder name ────────────────────────────────────────────────
UPDATE public.materials SET name = 'Boric Acid Powder' WHERE code = 'BORIC_POWDER';

-- ── 10. Kelzan S Plus name ───────────────────────────────────────────────────
UPDATE public.materials SET name = 'Kelzan S Plus (Xanthan Gum)' WHERE code = 'K_GUM';

-- ── 15. Sulphur Powder: ensure is_a20_rm = true ──────────────────────────────
UPDATE public.materials SET is_a20_rm = true WHERE code = 'SULPHUR_POWDER';

-- ── 1 & 5. Merge lot_number + batch_number into one field on old materials ───
-- Deactivate the old separate lot_number and batch_number fields; the form
-- already shows "Batch Number *" as a separate top-level input above the form
-- (not from qc_test_definitions). The in-form `lot_number` / `batch_number`
-- fields are therefore redundant. Deactivate them. The 042 put_head() already
-- added a `lot_number` field — deactivate that too so only the top-level
-- batch input is shown.
UPDATE public.qc_test_definitions d
   SET is_active = false
  FROM public.materials m
 WHERE d.material_id = m.id
   AND m.code IN ('ZINC_OXIDE','CALCIUM_CHLORIDE','BORIC_POWDER','TEBUCONAZOLE','K_GUM')
   AND d.test_key IN ('lot_number','batch_number');

-- ── 3 & 20/21. Deactivate old DRY sieve fields on ZINC_OXIDE ─────────────────
-- 003 seeded sieve200_*, sieve325_* (dry). 042 added wet_sieve325_* and
-- wet_sieve200_* (wet). 043 reactivated the old dry fields. Now deactivate
-- the dry fields permanently so only the wet sieve fields remain.
UPDATE public.qc_test_definitions d
   SET is_active = false
  FROM public.materials m
 WHERE d.material_id = m.id
   AND m.code = 'ZINC_OXIDE'
   AND d.test_key IN ('sieve200_sample','sieve200_retained','sieve200_result',
                      'sieve325_sample','sieve325_retained','sieve325_result');

-- ── 3 & 20/21. Deactivate old DRY sieve on BORIC_POWDER ─────────────────────
UPDATE public.qc_test_definitions d
   SET is_active = false
  FROM public.materials m
 WHERE d.material_id = m.id
   AND m.code = 'BORIC_POWDER'
   AND d.test_key IN ('sieve200_sample','sieve200_retained','sieve200_result');

-- ── 3 & 20/21. Deactivate old DRY sieve on TEBUCONAZOLE ─────────────────────
UPDATE public.qc_test_definitions d
   SET is_active = false
  FROM public.materials m
 WHERE d.material_id = m.id
   AND m.code = 'TEBUCONAZOLE'
   AND d.test_key IN ('sieve200_sample','sieve200_retained','sieve200_result',
                      'sieve325_sample','sieve325_retained','sieve325_result');

-- ── 4. Label wet sieve fields to say "Wet Sieve" ────────────────────────────
-- wet_sieve200_* and wet_sieve325_* labels already say "Wet Sieve #N" from
-- put_ws helper. Confirm and fix any that say just "Sieve".
UPDATE public.qc_test_definitions d
   SET label = REPLACE(label, 'Wet Sieve # ', 'Wet Sieve #')
  FROM public.materials m
 WHERE d.material_id = m.id AND d.is_active = true
   AND d.test_key LIKE 'wet_sieve%'
   AND d.label NOT LIKE '%Wet%';

-- ── 6. Calcium content formula ───────────────────────────────────────────────
-- Spec: Calcium % = normality × burette_reading × 40 / (10 × weight)
-- Uses same keys as LIQUID_CALCIUM product QC (formula_registry.ts):
--   calcium_normality, calcium_br, calcium_w
-- The form already has these input fields from migration 003.
-- The result field `calcium_content` currently has formula = NULL → direct entry.
-- Add the formula so it auto-calculates.
UPDATE public.qc_test_definitions d
   SET formula       = 'calcium_normality * calcium_br * 40 / (10 * calcium_w)',
       is_calculated = true
  FROM public.materials m
 WHERE d.material_id = m.id AND m.code = 'CALCIUM_CHLORIDE'
   AND d.test_key = 'calcium_content';

-- ── 7. pH 20% aq. solution label ─────────────────────────────────────────────
UPDATE public.qc_test_definitions d
   SET label = 'pH (in 20% aq. Solution)'
  FROM public.materials m
 WHERE d.material_id = m.id AND m.code = 'CALCIUM_CHLORIDE'
   AND d.test_key = 'ph_20pct';

-- Also fix the rm_qc_specs label
UPDATE public.rm_qc_specs s
   SET parameter_label = 'pH (in 20% aq. Solution)'
  FROM public.materials m
 WHERE s.material_id = m.id AND m.code = 'CALCIUM_CHLORIDE'
   AND s.test_key = 'ph_20pct';

-- ── 8. Calcium Chloride solubility label ─────────────────────────────────────
UPDATE public.qc_test_definitions d
   SET label = 'Solubility (5% aq. Solution – Clear)'
  FROM public.materials m
 WHERE d.material_id = m.id AND m.code = 'CALCIUM_CHLORIDE'
   AND d.test_key = 'solubility';

UPDATE public.rm_qc_specs s
   SET parameter_label = 'Solubility (5% aq. Solution)'
  FROM public.materials m
 WHERE s.material_id = m.id AND m.code = 'CALCIUM_CHLORIDE'
   AND s.test_key = 'solubility';

-- ── 9. Elotant Milcoside: set expected_value for appearance ──────────────────
UPDATE public.rm_qc_specs s
   SET expected_value = 'Colourless to yellow viscous liquid'
  FROM public.materials m
 WHERE s.material_id = m.id AND m.code = 'ELOTANT_MILCOSIDE_110'
   AND s.test_key = 'appearance';

-- ── 11. Kelzan: deactivate colour_odour + general_remark extra fields ─────────
UPDATE public.qc_test_definitions d
   SET is_active = false
  FROM public.materials m
 WHERE d.material_id = m.id AND m.code = 'K_GUM'
   AND d.test_key IN ('colour_odour','general_remark','color','odour','colour','remark');

-- ── 12. Monoethanolamine: add moisture heat-loss formula ─────────────────────
-- Crucible method: heat_loss_percent = ((W - (W2 - E)) / W) × 100
-- Input keys: heat_loss_m_before (W), heat_loss_w2 (W2), heat_loss_crucible (E)
-- Migration 042 put_hl() was NOT called for MONOETHANOLAMINE (it only got
-- moisture_percent as a direct-entry field). Add heat loss inputs + calculated
-- result, then deactivate the old direct-entry moisture_percent field.
DO $$
DECLARE
  mid uuid;
  s   int;
BEGIN
  SELECT id INTO mid FROM public.materials WHERE code = 'MONOETHANOLAMINE';
  IF mid IS NULL THEN RETURN; END IF;

  -- Insert heat loss inputs if not already present
  FOR s IN SELECT coalesce(max(sort_order), 0) + 1 FROM public.qc_test_definitions
            WHERE material_id = mid AND phase::text = 'none' LOOP END LOOP;

  SELECT coalesce(max(sort_order), 0) + 10 INTO s FROM public.qc_test_definitions
   WHERE material_id = mid AND phase::text = 'none';

  INSERT INTO public.qc_test_definitions
      (material_id, phase, test_key, label, unit, input_type, sort_order, section_label, is_active)
  VALUES
    (mid, 'none', 'heat_loss_temp',     'LOD — Temperature used',                   '°C', 'select',  s+1,  'Moisture (Heat Loss)', true),
    (mid, 'none', 'heat_loss_crucible', 'Empty crucible weight (E)',                 'g',  'number',  s+2,  'Moisture (Heat Loss)', true),
    (mid, 'none', 'heat_loss_m_before', 'Weight of sample taken (W)',               'g',  'number',  s+3,  'Moisture (Heat Loss)', true),
    (mid, 'none', 'heat_loss_w2',       'Crucible + residue after heating (W2)',     'g',  'number',  s+4,  'Moisture (Heat Loss)', true),
    (mid, 'none', 'heat_loss_percent',  'Moisture (Heat Loss) @105°C 2HRS',          '%',  'number',  s+5,  'Moisture (Heat Loss)', true)
  ON CONFLICT (material_id, product_id, phase, test_key) DO UPDATE
    SET is_active = true,
        label     = EXCLUDED.label,
        section_label = EXCLUDED.section_label;

  -- Set formula on heat_loss_percent
  UPDATE public.qc_test_definitions
     SET formula = '((heat_loss_m_before - (heat_loss_w2 - heat_loss_crucible)) / heat_loss_m_before) * 100',
         is_calculated = true
   WHERE material_id = mid AND phase::text = 'none' AND test_key = 'heat_loss_percent';

  -- Set options on heat_loss_temp
  UPDATE public.qc_test_definitions
     SET options = '["105"]'::jsonb
   WHERE material_id = mid AND phase::text = 'none' AND test_key = 'heat_loss_temp';

  -- Deactivate the old direct-entry moisture_percent (now replaced by heat_loss_percent)
  UPDATE public.qc_test_definitions
     SET is_active = false
   WHERE material_id = mid AND phase::text = 'none' AND test_key = 'moisture_percent';
END $$;

-- ── 13. Monoethylene Glycol: add moisture heat-loss formula ──────────────────
DO $$
DECLARE
  mid uuid;
  s   int;
BEGIN
  SELECT id INTO mid FROM public.materials WHERE code = 'MONOETHYLENE_GLYCOL';
  IF mid IS NULL THEN RETURN; END IF;

  SELECT coalesce(max(sort_order), 0) + 10 INTO s FROM public.qc_test_definitions
   WHERE material_id = mid AND phase::text = 'none';

  INSERT INTO public.qc_test_definitions
      (material_id, phase, test_key, label, unit, input_type, sort_order, section_label, is_active)
  VALUES
    (mid, 'none', 'heat_loss_temp',     'LOD — Temperature used',                   '°C', 'select',  s+1,  'Moisture (Heat Loss)', true),
    (mid, 'none', 'heat_loss_crucible', 'Empty crucible weight (E)',                 'g',  'number',  s+2,  'Moisture (Heat Loss)', true),
    (mid, 'none', 'heat_loss_m_before', 'Weight of sample taken (W)',               'g',  'number',  s+3,  'Moisture (Heat Loss)', true),
    (mid, 'none', 'heat_loss_w2',       'Crucible + residue after heating (W2)',     'g',  'number',  s+4,  'Moisture (Heat Loss)', true),
    (mid, 'none', 'heat_loss_percent',  'Moisture (Heat Loss) @105°C 2HRS',          '%',  'number',  s+5,  'Moisture (Heat Loss)', true)
  ON CONFLICT (material_id, product_id, phase, test_key) DO UPDATE
    SET is_active = true,
        label     = EXCLUDED.label,
        section_label = EXCLUDED.section_label;

  UPDATE public.qc_test_definitions
     SET formula = '((heat_loss_m_before - (heat_loss_w2 - heat_loss_crucible)) / heat_loss_m_before) * 100',
         is_calculated = true
   WHERE material_id = mid AND phase::text = 'none' AND test_key = 'heat_loss_percent';

  UPDATE public.qc_test_definitions
     SET options = '["105"]'::jsonb
   WHERE material_id = mid AND phase::text = 'none' AND test_key = 'heat_loss_temp';

  -- Deactivate old direct-entry moisture_percent
  UPDATE public.qc_test_definitions
     SET is_active = false
   WHERE material_id = mid AND phase::text = 'none' AND test_key = 'moisture_percent';
END $$;

-- ── 14. Precipitated Silica pH label fix ─────────────────────────────────────
UPDATE public.qc_test_definitions d
   SET label = 'pH (in 5% aq. Suspension)'
  FROM public.materials m
 WHERE d.material_id = m.id AND m.code = 'PRECIPITATED_SILICA'
   AND d.test_key = 'ph_value';

UPDATE public.rm_qc_specs s
   SET parameter_label = 'pH (in 5% aq. Suspension)'
  FROM public.materials m
 WHERE s.material_id = m.id AND m.code = 'PRECIPITATED_SILICA'
   AND s.test_key = 'ph_value';

-- ── 16. Tebuconazole: fix content label + deactivate duplicate 200 mesh ──────
-- The old test_key `content` should say "Tebuconazole content (% by mass)"
UPDATE public.qc_test_definitions d
   SET label = 'Tebuconazole content (% by mass)'
  FROM public.materials m
 WHERE d.material_id = m.id AND m.code = 'TEBUCONAZOLE'
   AND d.test_key = 'content';

UPDATE public.rm_qc_specs s
   SET parameter_label = 'Tebuconazole content (% by mass)'
  FROM public.materials m
 WHERE s.material_id = m.id AND m.code = 'TEBUCONAZOLE'
   AND s.test_key = 'content';

-- ── 17 & 18. Zinc Oxide: zinc content formula + spec key ─────────────────────
-- The zinc_content field currently has no formula (direct entry). Add the
-- titre-based formula from SOP Section 7.2:
--   Zinc % = (V2 - V1) × 0.0098012 × 65.38
-- Input keys: titre_without_cyanide (V2), titre_with_cyanide (V1).
-- Check whether these keys exist first; if not, they are direct-entry.
-- Only set formula if the input keys exist for ZINC_OXIDE.
DO $$
DECLARE mid uuid;
BEGIN
  SELECT id INTO mid FROM public.materials WHERE code = 'ZINC_OXIDE';
  IF mid IS NULL THEN RETURN; END IF;
  IF EXISTS (SELECT 1 FROM public.qc_test_definitions
              WHERE material_id = mid AND test_key = 'titre_without_cyanide') AND
     EXISTS (SELECT 1 FROM public.qc_test_definitions
              WHERE material_id = mid AND test_key = 'titre_with_cyanide') THEN
    UPDATE public.qc_test_definitions
       SET formula = '(titre_without_cyanide - titre_with_cyanide) * 0.0098012 * 65.38',
           is_calculated = true
     WHERE material_id = mid AND test_key = 'zinc_content';
  END IF;
END $$;

-- Ensure the rm_qc_spec for zinc_content has the correct test_key
UPDATE public.rm_qc_specs s
   SET test_key = 'zinc_content'
  FROM public.materials m
 WHERE s.material_id = m.id AND m.code = 'ZINC_OXIDE'
   AND s.parameter_label = 'Zinc Content'
   AND s.test_key != 'zinc_content';

-- ── 19. Appearance at sort_order 1 for all A-20 RM materials ─────────────────
-- Move the `appearance` field to sort_order = 1 (before everything else).
-- First shift all current sort_order >= 1 up by 1 for each material, then
-- set appearance to 1.
DO $$
DECLARE mid uuid;
BEGIN
  FOR mid IN SELECT id FROM public.materials WHERE is_a20_rm = true LOOP
    IF EXISTS (SELECT 1 FROM public.qc_test_definitions
                WHERE material_id = mid AND phase::text = 'none'
                  AND test_key = 'appearance' AND is_active = true) THEN
      -- Shift all other active fields up
      UPDATE public.qc_test_definitions
         SET sort_order = sort_order + 1
       WHERE material_id = mid AND phase::text = 'none'
         AND is_active = true AND test_key != 'appearance';
      -- Place appearance at top
      UPDATE public.qc_test_definitions
         SET sort_order = 1
       WHERE material_id = mid AND phase::text = 'none'
         AND test_key = 'appearance';
    END IF;
  END LOOP;
END $$;

COMMIT;
