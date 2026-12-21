-- =============================================================================
-- Migration 100 — Full spec rebuild for Avik Polychem and Export-Rubber
--
-- Source: JSCI/QC/17 Test Report No. 362 (Rubber Industries, 01-09-2026).
-- Both Avik and Export-Rubber supply the same grade with the same specification.
-- The only difference between them is the COA date format (C7):
--   Avik         → DD/MM/YYYY  (e.g. 21/12/2026)
--   Export-Rubber → Mon-YYYY   (e.g. Dec-2026)
--
-- Full parameter set from report 362:
--  1. % Purity solubility in CS2         min 99.0
--  2. % Acidity as H2SO4                 max 0.01
--  3. % Ash content                      max 0.15
--  4a. % passing 100 mesh (150µ)         min 99.0   (passing basis)
--  4b. % passing 200 mesh (75µ)          min 94.0   (passing basis)
--  5. % Oil content                      no spec (blank)
--  6. Melting Point °C                   113 – 119
--  7. Sp. Gravity @25°C                  no spec (blank)
--  8. % Heat of loss at 70°C 2 hrs       max 0.15
-- =============================================================================

-- ── Avik Polychem ─────────────────────────────────────────────────────────────
DELETE FROM public.coa_customer_specs WHERE party_code = 'Avik';

INSERT INTO public.coa_customer_specs
  (party_code, customer_name, parameter, parameter_label, unit,
   min_value, max_value, target_value, test_method, remarks,
   sort_order, needs_verification, display_as_passing, is_active,
   mesh_basis, container_type)
VALUES
  ('Avik', 'Avik Polychem Pvt Ltd', 'purity_percent',
   '% Purity solubility in CS2, Insoluble in CS2, Insoluble in Toluene.', '%',
   99.0, NULL, NULL, 'IS – 6655', NULL, 1, FALSE, FALSE, TRUE, NULL, NULL),

  ('Avik', 'Avik Polychem Pvt Ltd', 'acidity_percent',
   '% Acidity as H2SO4', '%',
   NULL, 0.01, NULL, 'IS – 6655', NULL, 2, FALSE, FALSE, TRUE, NULL, NULL),

  ('Avik', 'Avik Polychem Pvt Ltd', 'ash_percent',
   '% Ash content', '%',
   NULL, 0.15, NULL, 'IS – 6655', NULL, 3, FALSE, FALSE, TRUE, NULL, NULL),

  ('Avik', 'Avik Polychem Pvt Ltd', 'mesh100_pct',
   '% passing on wet sieve (150µ) 100 mesh', '%',
   99.0, NULL, NULL, 'IS – 7086', NULL, 4, FALSE, TRUE, TRUE, 'passing', NULL),

  ('Avik', 'Avik Polychem Pvt Ltd', 'mesh200_pct',
   '% passing on wet sieve (75µ) 200 mesh', '%',
   94.0, NULL, NULL, 'IS – 7086', NULL, 5, FALSE, TRUE, TRUE, 'passing', NULL),

  ('Avik', 'Avik Polychem Pvt Ltd', 'melting_point',
   'Melting Point °C', '°C',
   113, 119, NULL, NULL, NULL, 6, FALSE, FALSE, TRUE, NULL, NULL),

  ('Avik', 'Avik Polychem Pvt Ltd', 'heat_loss_percent',
   '% Heat of loss at 70°C 2 hrs.', '%',
   NULL, 0.15, NULL, 'IS – 6655', NULL, 7, FALSE, FALSE, TRUE, NULL, 'Petri dish');

-- ── Export-Rubber ─────────────────────────────────────────────────────────────
DELETE FROM public.coa_customer_specs WHERE party_code = 'Export-Rubber';

INSERT INTO public.coa_customer_specs
  (party_code, customer_name, parameter, parameter_label, unit,
   min_value, max_value, target_value, test_method, remarks,
   sort_order, needs_verification, display_as_passing, is_active,
   mesh_basis, container_type)
VALUES
  ('Export-Rubber', 'Export – Rubber Ind', 'purity_percent',
   '% Purity solubility in CS2, Insoluble in CS2, Insoluble in Toluene.', '%',
   99.0, NULL, NULL, 'IS – 6655', NULL, 1, FALSE, FALSE, TRUE, NULL, NULL),

  ('Export-Rubber', 'Export – Rubber Ind', 'acidity_percent',
   '% Acidity as H2SO4', '%',
   NULL, 0.01, NULL, 'IS – 6655', NULL, 2, FALSE, FALSE, TRUE, NULL, NULL),

  ('Export-Rubber', 'Export – Rubber Ind', 'ash_percent',
   '% Ash content', '%',
   NULL, 0.15, NULL, 'IS – 6655', NULL, 3, FALSE, FALSE, TRUE, NULL, NULL),

  ('Export-Rubber', 'Export – Rubber Ind', 'mesh100_pct',
   '% passing on wet sieve (150µ) 100 mesh', '%',
   99.0, NULL, NULL, 'IS – 7086', NULL, 4, FALSE, TRUE, TRUE, 'passing', NULL),

  ('Export-Rubber', 'Export – Rubber Ind', 'mesh200_pct',
   '% passing on wet sieve (75µ) 200 mesh', '%',
   94.0, NULL, NULL, 'IS – 7086', NULL, 5, FALSE, TRUE, TRUE, 'passing', NULL),

  ('Export-Rubber', 'Export – Rubber Ind', 'melting_point',
   'Melting Point °C', '°C',
   113, 119, NULL, NULL, NULL, 6, FALSE, FALSE, TRUE, NULL, NULL),

  ('Export-Rubber', 'Export – Rubber Ind', 'heat_loss_percent',
   '% Heat of loss at 70°C 2 hrs.', '%',
   NULL, 0.15, NULL, 'IS – 6655', NULL, 7, FALSE, FALSE, TRUE, NULL, NULL);

-- =============================================================================
-- END MIGRATION 100
-- =============================================================================
