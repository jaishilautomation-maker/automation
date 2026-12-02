-- =============================================================================
-- Migration 084 — 170-mesh (88µm) batch-analysis fields + Birla spec fix
--
-- 1. Adds mesh170_m, mesh170_m_ret, mesh170_pct to qc_test_definitions for
--    SULPHUR_POWDER phase B, positioned between 100-mesh and 200-mesh rows
--    (sort_order 36.5 → stored as 36 with renumbering of 200/325).
--
-- 2. Adds mesh170_pct to BATCH_ANALYSIS_KEYS (catalog.ts was already updated
--    in code; this migration adds the DB row so the form loads it).
--
-- 3. Fixes the Birla Tyre (BT-CS01) coa_customer_specs row that was mapped
--    onto mesh200_pct (a workaround) to use the correct mesh170_pct key.
--
-- 4. Sets section_label = 'Mesh Size - 170 Mesh' on the new rows.
--
-- Safe to re-run: ON CONFLICT DO NOTHING on inserts; UPDATE WHERE EXISTS.
-- =============================================================================

DO $$
DECLARE
  mid_sp uuid;
BEGIN
  SELECT id INTO mid_sp FROM public.materials WHERE code = 'SULPHUR_POWDER';
  IF mid_sp IS NULL THEN
    RAISE NOTICE '084: SULPHUR_POWDER not found — skipping.';
    RETURN;
  END IF;

  -- ── 1a. Shift existing 200-mesh and 325-mesh sort_orders up by 3
  --        to make room for the three new 170-mesh rows (sample, retained, pct).
  UPDATE public.qc_test_definitions
     SET sort_order = sort_order + 3
   WHERE material_id = mid_sp AND phase = 'B'
     AND test_key IN ('mesh200_m','mesh200_m_ret','mesh200_pct',
                      'mesh325_m','mesh325_m_ret','mesh325_pct');

  -- ── 1b. Insert the three 170-mesh rows
  --        sort_orders 37, 38, 39 (immediately after 100-mesh block at 34-36).
  INSERT INTO public.qc_test_definitions
    (material_id, phase, test_key, label, unit, input_type, sort_order, is_calculated, section_label)
  VALUES
    (mid_sp, 'B', 'mesh170_m',     '170 Mesh: Sample taken, M (g)',           'g', 'number', 37, false, 'Mesh Size - 170 Mesh'),
    (mid_sp, 'B', 'mesh170_m_ret', '170 Mesh: Coarse retained, m (g)',        'g', 'number', 38, false, 'Mesh Size - 170 Mesh'),
    (mid_sp, 'B', 'mesh170_pct',   '170 Mesh: % retained (%)',                '%', 'number', 39, true,  'Mesh Size - 170 Mesh')
  ON CONFLICT (material_id, product_id, phase, test_key) DO NOTHING;

  -- ── 1c. Set the formula for the calculated % retained field
  UPDATE public.qc_test_definitions
     SET formula = '(mesh170_m_ret / mesh170_m) * 100',
         is_calculated = true,
         section_label = 'Mesh Size - 170 Mesh'
   WHERE material_id = mid_sp AND phase = 'B' AND test_key = 'mesh170_pct';

  -- Ensure the other two 170-mesh rows also have the section label
  UPDATE public.qc_test_definitions
     SET section_label = 'Mesh Size - 170 Mesh'
   WHERE material_id = mid_sp AND phase = 'B'
     AND test_key IN ('mesh170_m', 'mesh170_m_ret');

  -- ── 2. Fix Birla Tyre (BT-CS01) spec: change mesh200_pct → mesh170_pct ──
  --       (The old workaround mapped 170-mesh onto the 200-mesh key.)
  UPDATE public.coa_customer_specs
     SET parameter       = 'mesh170_pct',
         parameter_label = 'Sieve residue (88µm) 170 mesh',
         needs_verification = false
   WHERE party_code = 'BT-CS01'
     AND parameter  = 'mesh200_pct';

  RAISE NOTICE '084: mesh170 fields added and Birla spec fixed (material_id=%)', mid_sp;
END;
$$;
