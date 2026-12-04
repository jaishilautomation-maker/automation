-- =============================================================================
-- Migration 091 — COA label / spec corrections
--
-- Source: "COA OF MRF-CEAT-ETC-WITH-DIFF-ADDRESS.docx" (verbatim issued COAs)
-- and customer spec sheets cross-referenced against migration 047 / catalog.ts.
--
-- Changes:
--   1. CEAT R5299 — fix heat_loss label (degree signs), fix melting label
--      (add °C), add missing sg_value row (2.070 Typical, sort_order 7),
--      fix mesh100 and mesh200 labels to match reference COA.
--   2. CEAT 108  — fix heat_loss label, add missing sg_value row (2.020 Typical,
--      sort_order 7).
--   3. MRF M2615 — fix heat_loss label, fix sg_value label (27C → 25°C),
--      fix melting label, set display_as_passing = TRUE for all three mesh rows.
--   4. BT-CS01   — fix heat_loss label (degree sign).
--   5. JKI-108   — fix heat_loss label (JK spec is 70°C only, no /105°C).
--   6. BKT       — fix heat_loss label (70°C only).
--   7. WE-10/WE-15 — heat_loss label is 'Moisture Content (Heat Loss %)' per
--      migration 085; left unchanged (no UPDATE issued).
--
-- Strategy:
--   • All changes use UPDATE … WHERE party_code = X AND parameter = Y.
--   • For the two new sg_value rows (R5299 and R108): DELETE any existing row
--     first, then INSERT fresh — same approach as migrations 090 / 047 to avoid
--     the ON CONFLICT / nullable-unique-key issue.
--   • display_as_passing column: added with IF NOT EXISTS (migration 073 may
--     have already created it; this is a no-op in that case).
--   • Idempotent: running twice converges to the same state.
-- =============================================================================

-- ── Guard: ensure display_as_passing column exists ───────────────────────────
ALTER TABLE public.coa_customer_specs
    ADD COLUMN IF NOT EXISTS display_as_passing boolean NOT NULL DEFAULT false;

-- =============================================================================
-- 1. CEAT R5299
-- =============================================================================

-- 1a. Heat loss label — reference: "% Heat of loss at 65°C/70°C/105°C 2 hrs."
UPDATE public.coa_customer_specs
   SET parameter_label = '% Heat of loss at 65°C/70°C/105°C 2 hrs.'
 WHERE party_code = 'Ceat R5299'
   AND parameter  = 'heat_loss_percent';

-- 1b. Melting point label — reference prints "Melting Point°C"
UPDATE public.coa_customer_specs
   SET parameter_label = 'Melting Point °C'
 WHERE party_code = 'Ceat R5299'
   AND parameter  = 'melting_point';

-- 1c. mesh100 label — reference: "% passing/residue on wet sieve(150µ) 100 mesh"
UPDATE public.coa_customer_specs
   SET parameter_label = '% residue on wet sieve (150µ) 100 mesh'
 WHERE party_code = 'Ceat R5299'
   AND parameter  = 'mesh100_pct';

-- 1d. mesh200 label — reference: "% passing/residue on wet sieve(75µ) 200 mesh"
UPDATE public.coa_customer_specs
   SET parameter_label = '% residue on wet sieve (75µ) 200 mesh'
 WHERE party_code = 'Ceat R5299'
   AND parameter  = 'mesh200_pct';

-- 1e. mesh325 label — reference: "% passing/residue on wet sieve(45µ) 325 mesh"
UPDATE public.coa_customer_specs
   SET parameter_label = '% residue on wet sieve (45µ) 325 mesh'
 WHERE party_code = 'Ceat R5299'
   AND parameter  = 'mesh325_pct';

-- 1f. sg_value row — was missing; add it.
--     Reference prints min column = "2.070 (Typical)", so min_value = 2.070,
--     remarks = 'Typical'. sort_order 7 sits between melting (sort 5 in 047)
--     and heat_loss. We re-number relative to the original INSERT order:
--       purity=1, acidity=2, ash=3, mesh100=4, mesh200=5, mesh325=6,
--       oil=7 (original), melting=8 (original) — but reference COA prints
--       melting at Sr6 and sp.gravity at Sr7 and heat_loss at Sr8. We use
--       sort_order 7 to place sg_value after melting (6) and before heat_loss.
--     First, defensively remove any stale row, then insert clean.
DELETE FROM public.coa_customer_specs
 WHERE party_code = 'Ceat R5299'
   AND parameter  = 'sg_value';

INSERT INTO public.coa_customer_specs
  (party_code, customer_name, parameter, parameter_label, unit,
   min_value, max_value, target_value, test_method, remarks,
   sort_order, needs_verification, is_active)
VALUES
  ('Ceat R5299', 'CEAT Ltd (R5299)', 'sg_value',
   'Sp. Gravity @25°C', 'g/cm³',
   2.070, NULL, 2.070, NULL, 'Typical',
   7, FALSE, TRUE);

-- =============================================================================
-- 2. CEAT 108
-- =============================================================================

-- 2a. Heat loss label
UPDATE public.coa_customer_specs
   SET parameter_label = '% Heat of loss at 65°C/70°C/105°C 2 hrs.'
 WHERE party_code = 'Ceat 108'
   AND parameter  = 'heat_loss_percent';

-- 2b. sg_value row — was missing; add it.
--     Reference prints "2.020 (Typical)" in the min column.
DELETE FROM public.coa_customer_specs
 WHERE party_code = 'Ceat 108'
   AND parameter  = 'sg_value';

INSERT INTO public.coa_customer_specs
  (party_code, customer_name, parameter, parameter_label, unit,
   min_value, max_value, target_value, test_method, remarks,
   sort_order, needs_verification, is_active)
VALUES
  ('Ceat 108', 'CEAT Ltd (R108)', 'sg_value',
   'Sp. Gravity @25°C', 'g/cm³',
   2.020, NULL, 2.020, NULL, 'Typical',
   7, FALSE, TRUE);

-- =============================================================================
-- 3. MRF M2615
-- =============================================================================

-- 3a. Heat loss label
UPDATE public.coa_customer_specs
   SET parameter_label = '% Heat of loss at 65°C/70°C/105°C 2 hrs.'
 WHERE party_code = 'M2615'
   AND parameter  = 'heat_loss_percent';

-- 3b. sg_value label — was '27C', reference prints 'Sp. Gravity @25°C'
UPDATE public.coa_customer_specs
   SET parameter_label = 'Sp. Gravity @25°C'
 WHERE party_code = 'M2615'
   AND parameter  = 'sg_value';

-- 3c. Melting point label
UPDATE public.coa_customer_specs
   SET parameter_label = 'Melting Point °C'
 WHERE party_code = 'M2615'
   AND parameter  = 'melting_point';

-- 3d. MRF mesh rows must print as % PASSING (COA shows 100, 99.95, 95.47…).
--     Migration 073 already inserted fresh rows with display_as_passing = TRUE
--     and the correct labels. This UPDATE is a belt-and-braces guarantee in
--     case the original 047 rows survived (e.g. if 073 hit a conflict and the
--     DO UPDATE path didn't fire for all three).
UPDATE public.coa_customer_specs
   SET display_as_passing = TRUE
 WHERE party_code = 'M2615'
   AND parameter  IN ('mesh100_pct', 'mesh200_pct', 'mesh325_pct');

-- =============================================================================
-- 4. BT-CS01 (Birla Tyre / Dalmia)
-- =============================================================================

-- 4a. Heat loss label — add degree sign; Birla spec is 70°C/2hr
UPDATE public.coa_customer_specs
   SET parameter_label = '% Heat of loss at 70°C 2 hrs.'
 WHERE party_code = 'BT-CS01'
   AND parameter  = 'heat_loss_percent';

-- =============================================================================
-- 5. JKI-108 (JK Tyre)
-- =============================================================================

-- 5a. Heat loss label — JK spec sheet specifies 70°C only (not 65/105)
UPDATE public.coa_customer_specs
   SET parameter_label = '% Heat of loss at 70°C 2 hrs.'
 WHERE party_code = 'JKI-108'
   AND parameter  = 'heat_loss_percent';

-- =============================================================================
-- 6. BKT (Balkrishna)
-- =============================================================================

-- 6a. Heat loss label — BKT spec says 70°C
UPDATE public.coa_customer_specs
   SET parameter_label = '% Heat of loss at 70°C 2 hrs.'
 WHERE party_code = 'BKT'
   AND parameter  = 'heat_loss_percent';

-- =============================================================================
-- END 091
--
-- WE-10 / WE-15: heat_loss label is 'Moisture Content (Heat Loss %)' per
-- migration 085 — matches Bridgestone's own COA wording. No change needed.
-- =============================================================================
