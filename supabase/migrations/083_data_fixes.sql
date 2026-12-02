-- =============================================================================
-- Migration 083 — data fixes
--
-- 1. MRF M2615: seed the missing 325-mesh minimum (90% passing) and clear
--    needs_verification on both mesh100 and mesh325 rows.
-- 2. Punjab Chem: remove the duplicate purity_percent row that was inserted
--    with the wrong label ('Solubility in CS2' instead of 'Purity').
-- 3. BKT: set needs_verification = false on melting_point and sg_value rows
--    that are confirmed from the reference spec sheet.
--
-- Safe to run on both projects (uses WHERE conditions; no-ops when target
-- rows are already in the desired state).
-- =============================================================================

-- ── 1. MRF M2615 mesh fixes ─────────────────────────────────────────────────

-- 325-mesh: the reference spec doc confirms min 90% passing.
UPDATE public.coa_customer_specs
   SET min_value          = 90.0,
       needs_verification = false
 WHERE party_code = 'M2615'
   AND parameter  = 'mesh325_pct';

-- 100-mesh: min 99% passing is confirmed from the spec doc.
UPDATE public.coa_customer_specs
   SET needs_verification = false
 WHERE party_code = 'M2615'
   AND parameter  = 'mesh100_pct';

-- ── 2. Punjab Chemicals duplicate purity row ─────────────────────────────────

-- Migration 047 accidentally inserted purity_percent twice. The second row
-- used 'Solubility in CS2' as parameter_label. Keep the first ('Purity').
DELETE FROM public.coa_customer_specs
 WHERE party_code        = 'Punjab Chem'
   AND parameter         = 'purity_percent'
   AND parameter_label   = 'Solubility in CS2';

-- ── 3. BKT — clear needs_verification on confirmed rows ──────────────────────

-- BKT spec sheet (Spec.No. VPP/01/S031/2) confirms melting point 113–123 and
-- oil content 1.00 ± 0.20. Clear the flag so they produce pass/fail on COAs.
UPDATE public.coa_customer_specs
   SET needs_verification = false
 WHERE party_code = 'BKT'
   AND parameter IN ('melting_point', 'oil_percent');
