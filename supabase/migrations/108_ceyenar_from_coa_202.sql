-- =============================================================================
-- Migration 108 — Ceyenar Chemical specs from issued COA #202 (14-06-2022)
--
--  Sr  Parameter                              Spec           Method
--  1   Soluble in CS2                         Soluble        -       (Complies dropdown)
--  2   Active Ingredient (Sulphur content)    min 99.00      IS-6655
--  3   % Acidity as H2SO4                     max 0.1        IS-6655
--  4   % Ash content                          max 0.2        IS-6655
--  5a  % passing in Wet sieve(150µ)100 mesh   (no limit)     IS-7086
--  5b  % passing in Wet sieve(75µ)200 mesh    min 95.00      IS-7086
--  6   % Heat of loss at 70 C 2 hrs           max 0.30       IS-6655
--  7   Melting point                          113 - 119      -
--
-- Before: acidity max 0.15, ash max 0.80, melting min 110 (not from the COA),
-- Soluble printed "min 99.0", and Active Ingredient had no Batch Analysis field,
-- so the form skipped it and a Ceyenar COA was blocked as a missing parameter.
-- Safe to run more than once.
-- =============================================================================

-- ── 1. Batch Analysis field: Active Ingredient (Ceyenar only) ───────────────
INSERT INTO public.qc_test_definitions
  (material_id, phase, test_key, label, unit, input_type, is_calculated, sort_order, section_label, only_parties)
SELECT m.id, 'B', 'active_ingredient_percent', 'Active Ingredient (Sulphur content)', '%',
       'number', false, 4, 'Active Ingredient', ARRAY['Ceyenar']
  FROM public.materials m
 WHERE m.code = 'SULPHUR_POWDER'
   AND NOT EXISTS (
     SELECT 1 FROM public.qc_test_definitions d
      WHERE d.material_id = m.id AND d.phase = 'B' AND d.test_key = 'active_ingredient_percent');

-- ── 2. Ceyenar spec rows ────────────────────────────────────────────────────
DELETE FROM public.coa_customer_specs WHERE party_code = 'Ceyenar';

INSERT INTO public.coa_customer_specs
  (party_code, customer_name, parameter, parameter_label, unit,
   min_value, max_value, target_value, test_method, remarks,
   sort_order, needs_verification, display_as_passing, is_active,
   result_mode, mesh_basis, fixed_pass_text)
VALUES
  ('Ceyenar', 'Ceyenar Chemical Pvt Ltd', 'purity_percent',
   'Soluble in CS2', NULL,
   NULL, NULL, NULL, NULL, NULL, 1, FALSE, FALSE, TRUE,
   'complies', NULL, 'Soluble'),

  ('Ceyenar', 'Ceyenar Chemical Pvt Ltd', 'active_ingredient_percent',
   'Active Ingredient (Sulphur content)', '%',
   99.00, NULL, NULL, 'IS – 6655', NULL, 2, FALSE, FALSE, TRUE,
   'numeric', NULL, NULL),

  ('Ceyenar', 'Ceyenar Chemical Pvt Ltd', 'acidity_percent',
   '% Acidity as H2SO4', '%',
   NULL, 0.1, NULL, 'IS – 6655', NULL, 3, FALSE, FALSE, TRUE,
   'numeric', NULL, NULL),

  ('Ceyenar', 'Ceyenar Chemical Pvt Ltd', 'ash_percent',
   '% Ash content', '%',
   NULL, 0.2, NULL, 'IS – 6655', NULL, 4, FALSE, FALSE, TRUE,
   'numeric', NULL, NULL),

  ('Ceyenar', 'Ceyenar Chemical Pvt Ltd', 'mesh100_pct',
   '% passing in Wet sieve(150µ)100 mesh', '%',
   NULL, NULL, NULL, 'IS – 7086', NULL, 5, FALSE, TRUE, TRUE,
   'numeric', 'passing', NULL),

  ('Ceyenar', 'Ceyenar Chemical Pvt Ltd', 'mesh200_pct',
   '% passing in Wet sieve(75µ)200 mesh', '%',
   95.00, NULL, NULL, 'IS – 7086', NULL, 6, FALSE, TRUE, TRUE,
   'numeric', 'passing', NULL),

  ('Ceyenar', 'Ceyenar Chemical Pvt Ltd', 'heat_loss_percent',
   '% Heat of loss at 70 C 2 hrs', '%',
   NULL, 0.30, NULL, 'IS – 6655', NULL, 7, FALSE, FALSE, TRUE,
   'numeric', NULL, NULL),

  ('Ceyenar', 'Ceyenar Chemical Pvt Ltd', 'melting_point',
   'Melting point', '°C',
   113, 119, NULL, NULL, NULL, 8, FALSE, FALSE, TRUE,
   'numeric', NULL, NULL);
