-- =============================================================================
-- A-20 Migration 048: RM QC field ordering, section labels, and appearance
--                     dropdown for all materials
--
-- Three changes:
--
--  A. Appearance field → input_type 'select' with the spec value as first
--     option + "Other" (which reveals a free-text box in QcFieldRenderer).
--     This replaces the free-text box so chemists don't retype long strings.
--
--  B. section_label on every active field so QcSectionHeader renders a bold
--     heading above each parameter group.  Pattern per reference COAs:
--       "Appearance" | "Zinc Content" | "Calcium Content" | "Boron Content" |
--       "Tebuconazole Content" | "Moisture (LOD)" | "Wet Sieve" |
--       "Specific Gravity" | "pH" | "Solubility" | "Density" | "Viscosity" |
--       "General"
--
--  C. sort_order re-stamped on EVERY field for EVERY RM material so the form
--     always reads: Appearance → content assay inputs → calculated result →
--     next parameter group → … → Photo.
--     Order matches the reference COAs (COA20-24-09-26 and Zinc Oxide COA).
--
-- Idempotent. Only UPDATEs — no rows deleted.
-- =============================================================================

BEGIN;

-- ── Helper: set section_label + sort_order in one statement ─────────────────
-- We set them directly with UPDATE … WHERE material_id = … AND test_key = …

-- ============================================================================
-- ZINC OXIDE (reference: Zinc Oxide SC COA 24-09-2026)
-- Order: Appearance(1) | Zinc Content inputs+result(2-5) | Moisture LOD(6-9) |
--        Wet Sieve #325(10-12) | Wet Sieve #200(13-15) | Photo(99)
-- ============================================================================
DO $$
DECLARE mid uuid;
BEGIN
  SELECT id INTO mid FROM public.materials WHERE code = 'ZINC_OXIDE';
  IF mid IS NULL THEN RETURN; END IF;

  -- Appearance → select with known value
  UPDATE public.qc_test_definitions
     SET input_type    = 'select',
         options       = '["White liquid","White powder","White to off-white powder","Other"]'::jsonb,
         section_label = 'Appearance',
         sort_order    = 10
   WHERE material_id = mid AND test_key = 'appearance';

  -- Zinc Content section (inputs → calculated result)
  UPDATE public.qc_test_definitions SET section_label='Zinc Content', sort_order=20 WHERE material_id=mid AND test_key='mass_taken';
  UPDATE public.qc_test_definitions SET section_label='Zinc Content', sort_order=21 WHERE material_id=mid AND test_key='normality_edta';
  UPDATE public.qc_test_definitions SET section_label='Zinc Content', sort_order=22 WHERE material_id=mid AND test_key='titre_with_cyanide';
  UPDATE public.qc_test_definitions SET section_label='Zinc Content', sort_order=23 WHERE material_id=mid AND test_key='titre_without_cyanide';
  UPDATE public.qc_test_definitions SET section_label='Zinc Content', sort_order=29 WHERE material_id=mid AND test_key='zinc_content';

  -- Moisture / LOD section
  UPDATE public.qc_test_definitions SET section_label='Moisture (LOD @105°C)', sort_order=30 WHERE material_id=mid AND test_key='heat_loss_temp';
  UPDATE public.qc_test_definitions SET section_label='Moisture (LOD @105°C)', sort_order=31 WHERE material_id=mid AND test_key='heat_loss_crucible';
  UPDATE public.qc_test_definitions SET section_label='Moisture (LOD @105°C)', sort_order=32 WHERE material_id=mid AND test_key='heat_loss_m_before';
  UPDATE public.qc_test_definitions SET section_label='Moisture (LOD @105°C)', sort_order=33 WHERE material_id=mid AND test_key='heat_loss_w2';
  UPDATE public.qc_test_definitions SET section_label='Moisture (LOD @105°C)', sort_order=39 WHERE material_id=mid AND test_key='heat_loss_percent';
  -- Old moisture keys (from 003, may still be active on some installs)
  UPDATE public.qc_test_definitions SET section_label='Moisture (LOD @105°C)', sort_order=30 WHERE material_id=mid AND test_key='moisture_m';
  UPDATE public.qc_test_definitions SET section_label='Moisture (LOD @105°C)', sort_order=31 WHERE material_id=mid AND test_key='moisture_m1';

  -- Wet Sieve #325 (retention)
  UPDATE public.qc_test_definitions SET section_label='Wet Sieve #325 Mesh (Retention)', sort_order=40 WHERE material_id=mid AND test_key='wet_sieve325_sample';
  UPDATE public.qc_test_definitions SET section_label='Wet Sieve #325 Mesh (Retention)', sort_order=41 WHERE material_id=mid AND test_key='wet_sieve325_residue';
  UPDATE public.qc_test_definitions SET section_label='Wet Sieve #325 Mesh (Retention)', sort_order=49 WHERE material_id=mid AND test_key='wet_sieve325_result';

  -- Wet Sieve #200 (retention)
  UPDATE public.qc_test_definitions SET section_label='Wet Sieve #200 Mesh (Retention)', sort_order=50 WHERE material_id=mid AND test_key='wet_sieve200_sample';
  UPDATE public.qc_test_definitions SET section_label='Wet Sieve #200 Mesh (Retention)', sort_order=51 WHERE material_id=mid AND test_key='wet_sieve200_residue';
  UPDATE public.qc_test_definitions SET section_label='Wet Sieve #200 Mesh (Retention)', sort_order=59 WHERE material_id=mid AND test_key='wet_sieve200_result';

  -- General / photo
  UPDATE public.qc_test_definitions SET section_label='General', sort_order=1 WHERE material_id=mid AND test_key='coa_received';
  UPDATE public.qc_test_definitions SET section_label='Photo', sort_order=99 WHERE material_id=mid AND test_key LIKE '%photo%';
END $$;

-- ============================================================================
-- CALCIUM CHLORIDE (reference: Concentrated liquid calcium 11% COA)
-- Order: Appearance(1) | Calcium Content inputs+result(2-5) | Solubility(6) |
--        pH 20%(7) | Photo(99)
-- ============================================================================
DO $$
DECLARE mid uuid;
BEGIN
  SELECT id INTO mid FROM public.materials WHERE code = 'CALCIUM_CHLORIDE';
  IF mid IS NULL THEN RETURN; END IF;

  UPDATE public.qc_test_definitions
     SET input_type    = 'select',
         options       = '["White Crystalline powder","White to off-white powder","Clear liquid","Other"]'::jsonb,
         section_label = 'Appearance',
         sort_order    = 10
   WHERE material_id = mid AND test_key IN ('appearance','color_physical_state');

  UPDATE public.qc_test_definitions SET section_label='Calcium Content', sort_order=20 WHERE material_id=mid AND test_key='calcium_w';
  UPDATE public.qc_test_definitions SET section_label='Calcium Content', sort_order=21 WHERE material_id=mid AND test_key='calcium_normality';
  UPDATE public.qc_test_definitions SET section_label='Calcium Content', sort_order=22 WHERE material_id=mid AND test_key='calcium_br';
  UPDATE public.qc_test_definitions SET section_label='Calcium Content', sort_order=29 WHERE material_id=mid AND test_key='calcium_content';

  UPDATE public.qc_test_definitions SET section_label='Solubility', sort_order=30 WHERE material_id=mid AND test_key='solubility';
  UPDATE public.qc_test_definitions SET section_label='pH', sort_order=40 WHERE material_id=mid AND test_key='ph_20pct';

  UPDATE public.qc_test_definitions SET section_label='General', sort_order=1 WHERE material_id=mid AND test_key='coa_received';
  UPDATE public.qc_test_definitions SET section_label='Photo', sort_order=99 WHERE material_id=mid AND test_key LIKE '%photo%';
END $$;

-- ============================================================================
-- BORIC ACID POWDER (reference: spec sheet — boron content, moisture, wet sieve)
-- Order: Appearance(1) | Boron Content inputs+result(2-4) |
--        Moisture LOD(5-9) | Wet Sieve #200(10-12) | Photo(99)
-- ============================================================================
DO $$
DECLARE mid uuid;
BEGIN
  SELECT id INTO mid FROM public.materials WHERE code = 'BORIC_POWDER';
  IF mid IS NULL THEN RETURN; END IF;

  UPDATE public.qc_test_definitions
     SET input_type    = 'select',
         options       = '["White Crystalline Powder","White powder","Other"]'::jsonb,
         section_label = 'Appearance',
         sort_order    = 10
   WHERE material_id = mid AND test_key = 'appearance';

  -- Boron Content (migration 007 added naoh_v1/v2/normality/mass_taken_w and boron_content formula)
  UPDATE public.qc_test_definitions SET section_label='Boron Content', sort_order=20 WHERE material_id=mid AND test_key='naoh_v1';
  UPDATE public.qc_test_definitions SET section_label='Boron Content', sort_order=21 WHERE material_id=mid AND test_key='naoh_v2';
  UPDATE public.qc_test_definitions SET section_label='Boron Content', sort_order=22 WHERE material_id=mid AND test_key='naoh_normality';
  UPDATE public.qc_test_definitions SET section_label='Boron Content', sort_order=23 WHERE material_id=mid AND test_key='mass_taken_w';
  UPDATE public.qc_test_definitions SET section_label='Boron Content', sort_order=29 WHERE material_id=mid AND test_key='boron_content';

  -- Moisture / LOD
  UPDATE public.qc_test_definitions SET section_label='Moisture (LOD @105°C)', sort_order=30 WHERE material_id=mid AND test_key='heat_loss_temp';
  UPDATE public.qc_test_definitions SET section_label='Moisture (LOD @105°C)', sort_order=31 WHERE material_id=mid AND test_key='heat_loss_crucible';
  UPDATE public.qc_test_definitions SET section_label='Moisture (LOD @105°C)', sort_order=32 WHERE material_id=mid AND test_key='heat_loss_m_before';
  UPDATE public.qc_test_definitions SET section_label='Moisture (LOD @105°C)', sort_order=33 WHERE material_id=mid AND test_key='heat_loss_w2';
  UPDATE public.qc_test_definitions SET section_label='Moisture (LOD @105°C)', sort_order=39 WHERE material_id=mid AND test_key='heat_loss_percent';
  -- Old keys
  UPDATE public.qc_test_definitions SET section_label='Moisture (LOD @105°C)', sort_order=30 WHERE material_id=mid AND test_key='moisture_m';
  UPDATE public.qc_test_definitions SET section_label='Moisture (LOD @105°C)', sort_order=31 WHERE material_id=mid AND test_key='moisture_m1';

  -- Wet Sieve #200 (retention)
  UPDATE public.qc_test_definitions SET section_label='Wet Sieve #200 Mesh (Retention)', sort_order=40 WHERE material_id=mid AND test_key='wet_sieve200_sample';
  UPDATE public.qc_test_definitions SET section_label='Wet Sieve #200 Mesh (Retention)', sort_order=41 WHERE material_id=mid AND test_key='wet_sieve200_residue';
  UPDATE public.qc_test_definitions SET section_label='Wet Sieve #200 Mesh (Retention)', sort_order=49 WHERE material_id=mid AND test_key='wet_sieve200_result';

  UPDATE public.qc_test_definitions SET section_label='General', sort_order=1 WHERE material_id=mid AND test_key='coa_received';
  UPDATE public.qc_test_definitions SET section_label='Photo', sort_order=99 WHERE material_id=mid AND test_key LIKE '%photo%';
END $$;

-- ============================================================================
-- TEBUCONAZOLE TECHNICAL (reference: ZIDDI COA + spec sheet)
-- Order: Appearance(1) | Tebuconazole Content inputs+result(2-4) |
--        Moisture LOD(5-9) | Wet Sieve #100(10-12) | Wet Sieve #200(13-15) | Photo(99)
-- ============================================================================
DO $$
DECLARE mid uuid;
BEGIN
  SELECT id INTO mid FROM public.materials WHERE code = 'TEBUCONAZOLE';
  IF mid IS NULL THEN RETURN; END IF;

  UPDATE public.qc_test_definitions
     SET input_type    = 'select',
         options       = '["White to off-white powder","White powder","Other"]'::jsonb,
         section_label = 'Appearance',
         sort_order    = 10
   WHERE material_id = mid AND test_key = 'appearance';

  -- Tebuconazole content (direct entry — GC method needs lab equipment)
  UPDATE public.qc_test_definitions SET section_label='Tebuconazole Content', sort_order=29 WHERE material_id=mid AND test_key='content';

  -- Moisture / LOD
  UPDATE public.qc_test_definitions SET section_label='Moisture (LOD @105°C)', sort_order=30 WHERE material_id=mid AND test_key='heat_loss_temp';
  UPDATE public.qc_test_definitions SET section_label='Moisture (LOD @105°C)', sort_order=31 WHERE material_id=mid AND test_key='heat_loss_crucible';
  UPDATE public.qc_test_definitions SET section_label='Moisture (LOD @105°C)', sort_order=32 WHERE material_id=mid AND test_key='heat_loss_m_before';
  UPDATE public.qc_test_definitions SET section_label='Moisture (LOD @105°C)', sort_order=33 WHERE material_id=mid AND test_key='heat_loss_w2';
  UPDATE public.qc_test_definitions SET section_label='Moisture (LOD @105°C)', sort_order=39 WHERE material_id=mid AND test_key='heat_loss_percent';
  UPDATE public.qc_test_definitions SET section_label='Moisture (LOD @105°C)', sort_order=30 WHERE material_id=mid AND test_key='moisture_m';
  UPDATE public.qc_test_definitions SET section_label='Moisture (LOD @105°C)', sort_order=31 WHERE material_id=mid AND test_key='moisture_m1';

  -- Wet Sieve #100 (% passing)
  UPDATE public.qc_test_definitions SET section_label='Wet Sieve #100 Mesh (% Passing)', sort_order=40 WHERE material_id=mid AND test_key='wet_sieve100_sample';
  UPDATE public.qc_test_definitions SET section_label='Wet Sieve #100 Mesh (% Passing)', sort_order=41 WHERE material_id=mid AND test_key='wet_sieve100_residue';
  UPDATE public.qc_test_definitions SET section_label='Wet Sieve #100 Mesh (% Passing)', sort_order=49 WHERE material_id=mid AND test_key='wet_sieve100_result';

  -- Wet Sieve #200 (% passing)
  UPDATE public.qc_test_definitions SET section_label='Wet Sieve #200 Mesh (% Passing)', sort_order=50 WHERE material_id=mid AND test_key='wet_sieve200_sample';
  UPDATE public.qc_test_definitions SET section_label='Wet Sieve #200 Mesh (% Passing)', sort_order=51 WHERE material_id=mid AND test_key='wet_sieve200_residue';
  UPDATE public.qc_test_definitions SET section_label='Wet Sieve #200 Mesh (% Passing)', sort_order=59 WHERE material_id=mid AND test_key='wet_sieve200_result';

  UPDATE public.qc_test_definitions SET section_label='General', sort_order=1 WHERE material_id=mid AND test_key='coa_received';
  UPDATE public.qc_test_definitions SET section_label='Photo', sort_order=99 WHERE material_id=mid AND test_key LIKE '%photo%';
END $$;

-- ============================================================================
-- KELZAN S PLUS / K_GUM (reference: spec sheet)
-- Order: Appearance(1) | Moisture LOD(2-6) | pH(7) | Photo(99)
-- ============================================================================
DO $$
DECLARE mid uuid;
BEGIN
  SELECT id INTO mid FROM public.materials WHERE code = 'K_GUM';
  IF mid IS NULL THEN RETURN; END IF;

  UPDATE public.qc_test_definitions
     SET input_type    = 'select',
         options       = '["White to Yellowish white free flowing powder","White powder","Yellowish white powder","Other"]'::jsonb,
         section_label = 'Appearance',
         sort_order    = 10
   WHERE material_id = mid AND test_key = 'appearance';

  UPDATE public.qc_test_definitions SET section_label='Moisture (LOD @105°C)', sort_order=20 WHERE material_id=mid AND test_key='heat_loss_temp';
  UPDATE public.qc_test_definitions SET section_label='Moisture (LOD @105°C)', sort_order=21 WHERE material_id=mid AND test_key='heat_loss_crucible';
  UPDATE public.qc_test_definitions SET section_label='Moisture (LOD @105°C)', sort_order=22 WHERE material_id=mid AND test_key='heat_loss_m_before';
  UPDATE public.qc_test_definitions SET section_label='Moisture (LOD @105°C)', sort_order=23 WHERE material_id=mid AND test_key='heat_loss_w2';
  UPDATE public.qc_test_definitions SET section_label='Moisture (LOD @105°C)', sort_order=29 WHERE material_id=mid AND test_key='heat_loss_percent';

  UPDATE public.qc_test_definitions SET section_label='pH', sort_order=30 WHERE material_id=mid AND test_key='ph_value';

  UPDATE public.qc_test_definitions SET section_label='General', sort_order=1 WHERE material_id=mid AND test_key='coa_received';
  UPDATE public.qc_test_definitions SET section_label='Photo', sort_order=99 WHERE material_id=mid AND test_key LIKE '%photo%';
END $$;

-- ============================================================================
-- PRECIPITATED SILICA
-- Order: Appearance(1) | Moisture LOD(2-6) | Wet Sieve #325(7-9) | pH(10) | Photo(99)
-- ============================================================================
DO $$
DECLARE mid uuid;
BEGIN
  SELECT id INTO mid FROM public.materials WHERE code = 'PRECIPITATED_SILICA';
  IF mid IS NULL THEN RETURN; END IF;

  UPDATE public.qc_test_definitions
     SET input_type    = 'select',
         options       = '["Fine white odourless powder","White powder","Other"]'::jsonb,
         section_label = 'Appearance',
         sort_order    = 10
   WHERE material_id = mid AND test_key = 'appearance';

  UPDATE public.qc_test_definitions SET section_label='Moisture (LOD @105°C)', sort_order=20 WHERE material_id=mid AND test_key='heat_loss_temp';
  UPDATE public.qc_test_definitions SET section_label='Moisture (LOD @105°C)', sort_order=21 WHERE material_id=mid AND test_key='heat_loss_crucible';
  UPDATE public.qc_test_definitions SET section_label='Moisture (LOD @105°C)', sort_order=22 WHERE material_id=mid AND test_key='heat_loss_m_before';
  UPDATE public.qc_test_definitions SET section_label='Moisture (LOD @105°C)', sort_order=23 WHERE material_id=mid AND test_key='heat_loss_w2';
  UPDATE public.qc_test_definitions SET section_label='Moisture (LOD @105°C)', sort_order=29 WHERE material_id=mid AND test_key='heat_loss_percent';

  UPDATE public.qc_test_definitions SET section_label='Wet Sieve #325 Mesh (Retention)', sort_order=30 WHERE material_id=mid AND test_key='wet_sieve325_sample';
  UPDATE public.qc_test_definitions SET section_label='Wet Sieve #325 Mesh (Retention)', sort_order=31 WHERE material_id=mid AND test_key='wet_sieve325_residue';
  UPDATE public.qc_test_definitions SET section_label='Wet Sieve #325 Mesh (Retention)', sort_order=39 WHERE material_id=mid AND test_key='wet_sieve325_result';

  UPDATE public.qc_test_definitions SET section_label='pH', sort_order=40 WHERE material_id=mid AND test_key='ph_value';

  UPDATE public.qc_test_definitions SET section_label='General', sort_order=1 WHERE material_id=mid AND test_key='coa_received';
  UPDATE public.qc_test_definitions SET section_label='Photo', sort_order=99 WHERE material_id=mid AND test_key LIKE '%photo%';
END $$;

-- ============================================================================
-- MONOETHYLENE GLYCOL
-- Order: Appearance(1) | Water Solubility(2) | Moisture LOD(3-7) |
--        Density(8) | pH(9) | Photo(99)
-- ============================================================================
DO $$
DECLARE mid uuid;
BEGIN
  SELECT id INTO mid FROM public.materials WHERE code = 'MONOETHYLENE_GLYCOL';
  IF mid IS NULL THEN RETURN; END IF;

  UPDATE public.qc_test_definitions
     SET input_type    = 'select',
         options       = '["Clear Colourless Liquid","Clear liquid","Other"]'::jsonb,
         section_label = 'Appearance',
         sort_order    = 10
   WHERE material_id = mid AND test_key = 'appearance';

  UPDATE public.qc_test_definitions SET section_label='Solubility', sort_order=20 WHERE material_id=mid AND test_key='water_solubility';

  UPDATE public.qc_test_definitions SET section_label='Moisture (LOD @105°C)', sort_order=30 WHERE material_id=mid AND test_key='heat_loss_temp';
  UPDATE public.qc_test_definitions SET section_label='Moisture (LOD @105°C)', sort_order=31 WHERE material_id=mid AND test_key='heat_loss_crucible';
  UPDATE public.qc_test_definitions SET section_label='Moisture (LOD @105°C)', sort_order=32 WHERE material_id=mid AND test_key='heat_loss_m_before';
  UPDATE public.qc_test_definitions SET section_label='Moisture (LOD @105°C)', sort_order=33 WHERE material_id=mid AND test_key='heat_loss_w2';
  UPDATE public.qc_test_definitions SET section_label='Moisture (LOD @105°C)', sort_order=39 WHERE material_id=mid AND test_key='heat_loss_percent';

  UPDATE public.qc_test_definitions SET section_label='Density', sort_order=40 WHERE material_id=mid AND test_key='density';
  UPDATE public.qc_test_definitions SET section_label='pH', sort_order=50 WHERE material_id=mid AND test_key='ph_value';

  UPDATE public.qc_test_definitions SET section_label='General', sort_order=1 WHERE material_id=mid AND test_key='coa_received';
  UPDATE public.qc_test_definitions SET section_label='Photo', sort_order=99 WHERE material_id=mid AND test_key LIKE '%photo%';
END $$;

-- ============================================================================
-- MONOETHANOLAMINE
-- Order: Appearance(1) | Moisture LOD(2-6) | Density(7) | Photo(99)
-- ============================================================================
DO $$
DECLARE mid uuid;
BEGIN
  SELECT id INTO mid FROM public.materials WHERE code = 'MONOETHANOLAMINE';
  IF mid IS NULL THEN RETURN; END IF;

  UPDATE public.qc_test_definitions
     SET input_type    = 'select',
         options       = '["Clear Colourless Liquid","Clear liquid","Other"]'::jsonb,
         section_label = 'Appearance',
         sort_order    = 10
   WHERE material_id = mid AND test_key = 'appearance';

  UPDATE public.qc_test_definitions SET section_label='Moisture (LOD @105°C)', sort_order=20 WHERE material_id=mid AND test_key='heat_loss_temp';
  UPDATE public.qc_test_definitions SET section_label='Moisture (LOD @105°C)', sort_order=21 WHERE material_id=mid AND test_key='heat_loss_crucible';
  UPDATE public.qc_test_definitions SET section_label='Moisture (LOD @105°C)', sort_order=22 WHERE material_id=mid AND test_key='heat_loss_m_before';
  UPDATE public.qc_test_definitions SET section_label='Moisture (LOD @105°C)', sort_order=23 WHERE material_id=mid AND test_key='heat_loss_w2';
  UPDATE public.qc_test_definitions SET section_label='Moisture (LOD @105°C)', sort_order=29 WHERE material_id=mid AND test_key='heat_loss_percent';

  UPDATE public.qc_test_definitions SET section_label='Density', sort_order=30 WHERE material_id=mid AND test_key='density';

  UPDATE public.qc_test_definitions SET section_label='General', sort_order=1 WHERE material_id=mid AND test_key='coa_received';
  UPDATE public.qc_test_definitions SET section_label='Photo', sort_order=99 WHERE material_id=mid AND test_key LIKE '%photo%';
END $$;

-- ============================================================================
-- Remaining 042 materials: set appearance to select + correct section_labels
-- ============================================================================
DO $$
DECLARE
  mid uuid;
  c   text;
BEGIN
  -- Materials with appearance as text: convert to select with spec value
  FOR c, mid IN
    SELECT m.code, m.id FROM public.materials m
     WHERE m.code IN (
       'MORWET_D425','PROXEL_GXL','UNITOP_D425','TERSPERSE_2105','SAG_1572',
       'ATLOX_4894_LQ_SG','UNITOP_FL','ELOTANT_MILCOSIDE_110','ATLOX_PN100_LQTH',
       'AMMONIUM_BICARBONATE','AMAZ_D2','UNITOP_SC_4894'
     )
  LOOP
    -- Convert appearance to select only if currently text
    UPDATE public.qc_test_definitions
       SET input_type = 'select',
           options    = CASE c
             WHEN 'MORWET_D425'          THEN '["Light Brown to brown Free flowing powder","Other"]'::jsonb
             WHEN 'PROXEL_GXL'           THEN '["Yellow Light brown Solution","Other"]'::jsonb
             WHEN 'UNITOP_D425'          THEN '["Light Brown to brown Free flowing powder","Other"]'::jsonb
             WHEN 'TERSPERSE_2105'       THEN '["Amber to brown Coloured Powder","Other"]'::jsonb
             WHEN 'SAG_1572'             THEN '["White Thick Liquid","Other"]'::jsonb
             WHEN 'ATLOX_4894_LQ_SG'     THEN '["Pale yellow Viscous Liquid","Other"]'::jsonb
             WHEN 'UNITOP_FL'            THEN '["Dark yellow to Amber Colour Viscous Liquid","Other"]'::jsonb
             WHEN 'ELOTANT_MILCOSIDE_110' THEN '["Colourless to yellow viscous liquid","Other"]'::jsonb
             WHEN 'ATLOX_PN100_LQTH'     THEN '["Clear to Hazy Liquid","Other"]'::jsonb
             WHEN 'AMMONIUM_BICARBONATE' THEN '["White Crystalline Powder","White Crystalline granules","Other"]'::jsonb
             WHEN 'AMAZ_D2'              THEN '["Brownish Powder","Other"]'::jsonb
             WHEN 'UNITOP_SC_4894'       THEN '["Clear Turbid colourless Liquid","Other"]'::jsonb
             ELSE '["Other"]'::jsonb
           END
     WHERE material_id = mid
       AND test_key = 'appearance'
       AND input_type = 'text';

    -- Ensure appearance is at sort_order 10, section = 'Appearance'
    UPDATE public.qc_test_definitions
       SET section_label = 'Appearance', sort_order = 10
     WHERE material_id = mid AND test_key = 'appearance';

    -- Move photo to 99
    UPDATE public.qc_test_definitions
       SET section_label = 'Photo', sort_order = 99
     WHERE material_id = mid AND test_key LIKE '%photo%';

    -- coa_received to 1
    UPDATE public.qc_test_definitions
       SET section_label = 'General', sort_order = 1
     WHERE material_id = mid AND test_key = 'coa_received';

    -- Assign section_labels to other common fields
    UPDATE public.qc_test_definitions SET section_label='Moisture (LOD @105°C)' WHERE material_id=mid AND test_key IN ('heat_loss_temp','heat_loss_crucible','heat_loss_m_before','heat_loss_w2','heat_loss_percent');
    UPDATE public.qc_test_definitions SET section_label='pH'         WHERE material_id=mid AND test_key='ph_value';
    UPDATE public.qc_test_definitions SET section_label='Solubility' WHERE material_id=mid AND test_key='solubility';
    UPDATE public.qc_test_definitions SET section_label='Density'    WHERE material_id=mid AND test_key='density';
    UPDATE public.qc_test_definitions SET section_label='Viscosity'  WHERE material_id=mid AND test_key='viscosity';
    UPDATE public.qc_test_definitions SET section_label='Solid Content' WHERE material_id=mid AND test_key='solid_content';
    UPDATE public.qc_test_definitions SET section_label='Solubility' WHERE material_id=mid AND test_key='water_solubility';
  END LOOP;
END $$;

COMMIT;
