-- =============================================================================
-- Migration 116 (A-20/1): add party Garware Bestretch
--
-- Source: issued JSCI/QC/17 COA, Test Report No. 875 (14-12-2022), Batch 766.
-- Rows in order (standard 12-row layout):
--   1 Purity min 99.50 | 2 Acidity max 0.020 (remark CODE NO.2615) | 3 Ash max 0.17
--   4 Mesh a) 100 b) 200 c) 325 (passing, no limit) | 5 Oil | 6 Melting min 110
--   7 SG | 8 Heat loss | 9 Alkalinity | 10 Total sulphur | 11 Acetone | 12 Softening
-- Rows with "-" limits have no limit. Test methods per party format in
-- lib/coa/catalog.ts. Adds the party (Batch Analysis + Generate COA dropdowns)
-- and its ship-to address. Idempotent.
-- =============================================================================
INSERT INTO public.parties (party_code, customer_name, is_active)
VALUES ('Garware', 'Garware Bestretch Limited', true)
ON CONFLICT (party_code) DO UPDATE
  SET customer_name = EXCLUDED.customer_name, is_active = true;

UPDATE public.parties SET code_number = '2615' WHERE party_code = 'Garware';

DELETE FROM public.coa_customer_specs WHERE party_code = 'Garware';
INSERT INTO public.coa_customer_specs
  (party_code, customer_name, parameter, parameter_label, unit,
   min_value, max_value, target_value, test_method, remarks,
   sort_order, needs_verification, display_as_passing, is_active,
   mesh_basis, container_type)
VALUES
  ('Garware', 'Garware Bestretch Limited', 'purity_percent',
   '% Purity solubility in CS2, Insoluble in CS2, Insoluble in Toluene.', '%',
   99.50, NULL, NULL, 'IS - 6655', NULL, 1, FALSE, FALSE, TRUE, NULL, NULL),
  ('Garware', 'Garware Bestretch Limited', 'acidity_percent',
   '% Acidity as H2SO4', '%',
   NULL, 0.020, NULL, 'IS - 6655', 'CODE NO.2615', 2, FALSE, FALSE, TRUE, NULL, NULL),
  ('Garware', 'Garware Bestretch Limited', 'ash_percent',
   '% Ash content', '%',
   NULL, 0.17, NULL, 'IS - 6655', NULL, 3, FALSE, FALSE, TRUE, NULL, NULL),
  ('Garware', 'Garware Bestretch Limited', 'mesh100_pct',
   '% passing on wet sieve (150µ) 100 mesh', '%',
   NULL, NULL, NULL, 'IS - 7086', NULL, 4, FALSE, TRUE, TRUE, 'passing', NULL),
  ('Garware', 'Garware Bestretch Limited', 'mesh200_pct',
   '% passing on wet sieve (75µ) 200 mesh', '%',
   NULL, NULL, NULL, 'IS - 7086', NULL, 5, FALSE, TRUE, TRUE, 'passing', NULL),
  ('Garware', 'Garware Bestretch Limited', 'mesh325_pct',
   '% passing on wet sieve (45µ) 325 mesh', '%',
   NULL, NULL, NULL, 'IS - 7086', NULL, 6, FALSE, TRUE, TRUE, 'passing', NULL),
  ('Garware', 'Garware Bestretch Limited', 'oil_percent',
   '% Oil content', '%',
   NULL, NULL, NULL, NULL, NULL, 7, FALSE, FALSE, TRUE, NULL, NULL),
  ('Garware', 'Garware Bestretch Limited', 'melting_point',
   'Melting Point °C', '°C',
   110, NULL, NULL, NULL, NULL, 8, FALSE, FALSE, TRUE, NULL, NULL),
  ('Garware', 'Garware Bestretch Limited', 'sg_value',
   'Sp. Gravity @25°C', NULL,
   NULL, NULL, NULL, NULL, NULL, 9, FALSE, FALSE, TRUE, NULL, NULL),
  ('Garware', 'Garware Bestretch Limited', 'heat_loss_percent',
   '% Heat of loss at 65°C/70°C/105°C 2 hrs.', '%',
   NULL, NULL, NULL, 'IS - 6655', NULL, 10, FALSE, FALSE, TRUE, NULL, NULL),
  ('Garware', 'Garware Bestretch Limited', 'alkalinity_naoh',
   '% Alkalinity (As NaOH)', '%',
   NULL, NULL, NULL, 'IS - 6655', NULL, 11, FALSE, FALSE, TRUE, NULL, NULL),
  ('Garware', 'Garware Bestretch Limited', 'total_sulphur_percent',
   '% Total Sulphur Content', '%',
   NULL, NULL, NULL, NULL, NULL, 12, FALSE, FALSE, TRUE, NULL, NULL),
  ('Garware', 'Garware Bestretch Limited', 'acetone_solubility',
   '% Acetone Solubility', '%',
   NULL, NULL, NULL, NULL, NULL, 13, FALSE, FALSE, TRUE, NULL, NULL),
  ('Garware', 'Garware Bestretch Limited', 'softening_point',
   'Softening Point °C', '°C',
   NULL, NULL, NULL, NULL, NULL, 14, FALSE, FALSE, TRUE, NULL, NULL);

INSERT INTO public.party_ship_to_addresses (party_code, label, address, sort_order)
VALUES (
  'Garware',
  'Wai (Satara)',
  E'GARWARE BESTRETCH LIMITED\nPLOT NO.C-2 ,MIDC AREA WAI,\nDIST.SATARA\nPINCODE 412803',
  1
)
ON CONFLICT (party_code, label) DO UPDATE
  SET address = EXCLUDED.address, is_active = TRUE;
