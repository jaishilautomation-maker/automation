-- =============================================================================
-- Migration 107 — mesh rows follow each party's document (A-20/1)
--
-- Mesh results are STORED as % retained. display_as_passing = TRUE makes the
-- Batch Analysis form, email, Excel report and COA show % passing
-- (100 - retained) and compare it with passing limits (e.g. min 94).
-- FALSE shows % residue and compares with residue limits (e.g. max 0.50).
--
-- Basis per party, from the party spec sheets / issued COAs:
--   RESIDUE  Ceat R5299, Ceat 108, Apollo 160108, JKI-108, LANXESS, BT-CS01,
--            WE-10, WE-15, Jayam                           (already correct)
--   PASSING  M2615, Avik, Export-Rubber                     (already correct)
--   PASSING  fixed here:
--     Ceyenar  COA #202: 100 mesh passing (no limit), 200 mesh passing min 95.00
--              (flag was FALSE, so 0.05 retained was checked against "min 90")
--     Punjab   350 mesh 90 % passing (mapped to 325 mesh); flag was FALSE
--     BKT      "Thru' ASTM 100 Mesh 99.50 min", "200 Mesh 93 - 97"; rows missing
--     Shakti   200 mesh % passing min 70.00 (was converted to retained max 30)
--     Rubber   Report 362: 200 mesh passing min 94 (100 mesh already passing)
--   RESIDUE  fixed here:
--     JKI-108  200 mesh "retained on 75 micrometer": target 4.0, min 1.0, max 7.0
--     WE-15    "Sieve residue 150 micron 0.10 maximum"; row missing since 095
--
-- Also restores the neutral form label "<n> Mesh: % retained" (099 had made it
-- "% passing" for every party); with a party selected the form now labels each
-- row "% passing" or "% residue" from this flag.
-- Safe to run more than once.
-- =============================================================================

-- ── Ceyenar ─────────────────────────────────────────────────────────────────
UPDATE public.coa_customer_specs
   SET min_value = NULL, max_value = NULL, display_as_passing = TRUE, mesh_basis = 'passing',
       parameter_label = '% passing in Wet sieve(150µ)100 mesh', needs_verification = FALSE
 WHERE party_code = 'Ceyenar' AND parameter = 'mesh100_pct';

UPDATE public.coa_customer_specs
   SET min_value = 95.0, max_value = NULL, display_as_passing = TRUE, mesh_basis = 'passing',
       parameter_label = '% passing in Wet sieve(75µ)200 mesh', needs_verification = FALSE
 WHERE party_code = 'Ceyenar' AND parameter = 'mesh200_pct';

-- ── Punjab ──────────────────────────────────────────────────────────────────
UPDATE public.coa_customer_specs
   SET display_as_passing = TRUE, mesh_basis = 'passing'
 WHERE party_code = 'Punjab' AND parameter = 'mesh325_pct';

-- ── Shakti ──────────────────────────────────────────────────────────────────
UPDATE public.coa_customer_specs
   SET min_value = 70.0, max_value = NULL, display_as_passing = TRUE,
       parameter_label = '% passing on wet sieve (75µ) 200 mesh', needs_verification = FALSE
 WHERE party_code = 'Shakti' AND parameter = 'mesh200_pct';

-- ── Rubber Industries ───────────────────────────────────────────────────────
UPDATE public.coa_customer_specs
   SET min_value = 94.0, max_value = NULL, display_as_passing = TRUE, mesh_basis = 'passing',
       parameter_label = '% passing on wet sieve (75µ) 200 mesh', needs_verification = FALSE
 WHERE party_code = 'Rubber' AND parameter = 'mesh200_pct';

UPDATE public.coa_customer_specs
   SET mesh_basis = 'passing'
 WHERE party_code = 'Rubber' AND parameter = 'mesh100_pct';

-- ── BKT (rows were never seeded) ────────────────────────────────────────────
DELETE FROM public.coa_customer_specs
 WHERE party_code = 'BKT' AND parameter IN ('mesh100_pct', 'mesh200_pct');

INSERT INTO public.coa_customer_specs
  (party_code, customer_name, parameter, parameter_label, unit,
   min_value, max_value, target_value, needs_verification, display_as_passing, is_active, mesh_basis)
VALUES
  ('BKT', 'Balkrishna (BKT)', 'mesh100_pct', 'Thru'' ASTM 100 Mesh (%)', '%',
   99.50, NULL, NULL, FALSE, TRUE, TRUE, 'passing'),
  ('BKT', 'Balkrishna (BKT)', 'mesh200_pct', 'Thru'' ASTM 200 Mesh (%)', '%',
   93.0, 97.0, NULL, FALSE, TRUE, TRUE, 'passing');

-- ── JK Tyre (residue) ───────────────────────────────────────────────────────
UPDATE public.coa_customer_specs
   SET min_value = 1.0, max_value = 7.0, target_value = 4.0, display_as_passing = FALSE,
       parameter_label = 'Wet sieve retained on 75 micrometer (200 mesh)', needs_verification = FALSE
 WHERE party_code = 'JKI-108' AND parameter = 'mesh200_pct';

UPDATE public.coa_customer_specs
   SET display_as_passing = FALSE,
       parameter_label = 'Wet sieve retained on 150 micrometer (100 mesh)'
 WHERE party_code = 'JKI-108' AND parameter = 'mesh100_pct';

-- ── WE-15 (residue, row restored) ───────────────────────────────────────────
DELETE FROM public.coa_customer_specs WHERE party_code = 'WE-15' AND parameter = 'mesh100_pct';
INSERT INTO public.coa_customer_specs
  (party_code, customer_name, parameter, parameter_label, unit,
   min_value, max_value, target_value, needs_verification, display_as_passing, is_active)
VALUES
  ('WE-15', 'Bridgestone India Pvt. Ltd (WE-15)', 'mesh100_pct', 'Sieve residue (150 micron)', '%',
   NULL, 0.10, NULL, FALSE, FALSE, TRUE);

-- ── Residue parties: make the flag explicit ─────────────────────────────────
UPDATE public.coa_customer_specs
   SET display_as_passing = FALSE
 WHERE party_code IN ('Ceat R5299', 'Ceat 108', 'Apollo 160108', 'LANXESS', 'BT-CS01', 'WE-10', 'Jayam')
   AND parameter LIKE 'mesh%\_pct' ESCAPE '\';

-- ── Neutral form labels (form relabels per party) ───────────────────────────
UPDATE public.qc_test_definitions
   SET label = regexp_replace(test_key, '^mesh(\d+)_pct$', '\1 Mesh: % retained')
 WHERE test_key IN ('mesh100_pct', 'mesh200_pct', 'mesh325_pct')
   AND phase = 'B'
   AND material_id = (SELECT id FROM public.materials WHERE code = 'SULPHUR_POWDER' LIMIT 1);
