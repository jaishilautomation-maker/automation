-- =============================================================================
-- Migration 101 — Jayam Chemicals spec rows (A-20/1)
--
-- Source: Jayam "Certificate of Analysis of Sulphur Powder (FF grade)",
-- Batch No. 1115 (mail dt 28/9/2023, Code No. 2615).
--
--  Sr  Parameter                       Units  Specification                 Test result
--  1   Appearance                             Yellow Powder                 Complies
--  2   Solubility in CS2                      Almost clear-clear solution   Complies
--  3   Residue on 325 mesh (wet sieve) %      Max. 6                        4.9
--  4   Residue on 200 mesh (wet sieve) %      Max 1                         0.1
--  5   Moisture Content                %      Max 0.3                       0.091
--  6   Melting point                   C      116-119                       117
--  7   Oil content                     %      0                             0
--
-- Appearance and Solubility in CS2 are text specifications (fixed_pass_text);
-- the chemist picks "Complies" / "Does not comply" / Other in Batch Analysis.
-- Mesh rows are on the RESIDUE (retained) basis, as printed.
-- Oil content spec is 0: stored as min 0 / max 0 so it prints "0".
-- =============================================================================

DELETE FROM public.coa_customer_specs WHERE party_code = 'Jayam';

INSERT INTO public.coa_customer_specs
  (party_code, customer_name, parameter, parameter_label, unit,
   min_value, max_value, target_value, test_method, remarks,
   sort_order, needs_verification, display_as_passing, is_active,
   fixed_pass_text, result_mode)
VALUES
  ('Jayam', 'Jayam Chemical Pvt Ltd', 'colour_appearance',
   'Appearance', NULL,
   NULL, NULL, NULL, NULL, NULL, 1, FALSE, FALSE, TRUE,
   'Yellow Powder', 'complies'),

  ('Jayam', 'Jayam Chemical Pvt Ltd', 'purity_percent',
   'Solubility in CS2', NULL,
   NULL, NULL, NULL, NULL, NULL, 2, FALSE, FALSE, TRUE,
   'Almost clear-clear solution', 'complies'),

  ('Jayam', 'Jayam Chemical Pvt Ltd', 'mesh325_pct',
   'Residue on 325 mesh (wet sieve)', '%',
   NULL, 6, NULL, NULL, NULL, 3, FALSE, FALSE, TRUE,
   NULL, 'numeric'),

  ('Jayam', 'Jayam Chemical Pvt Ltd', 'mesh200_pct',
   'Residue on 200 mesh (wet sieve)', '%',
   NULL, 1, NULL, NULL, NULL, 4, FALSE, FALSE, TRUE,
   NULL, 'numeric'),

  ('Jayam', 'Jayam Chemical Pvt Ltd', 'heat_loss_percent',
   'Moisture Content', '%',
   NULL, 0.3, NULL, NULL, NULL, 5, FALSE, FALSE, TRUE,
   NULL, 'numeric'),

  ('Jayam', 'Jayam Chemical Pvt Ltd', 'melting_point',
   'Melting point', '°C',
   116, 119, NULL, NULL, NULL, 6, FALSE, FALSE, TRUE,
   NULL, 'numeric'),

  ('Jayam', 'Jayam Chemical Pvt Ltd', 'oil_percent',
   'Oil content', '%',
   0, 0, NULL, NULL, NULL, 7, FALSE, FALSE, TRUE,
   NULL, 'numeric');

-- =============================================================================
-- END MIGRATION 101
-- =============================================================================
