-- =============================================================================
-- Migration 115 (A-20/1): Shakti Synergetics - parameters, order and address
--
-- Source: "SPEC. OF RUBBER AND SHAKTI. NASHIK (1).docx", Test Report No. 422
-- (25-09-2026). Printed rows in order:
--   1. % Purity solubility in CS2            min 99.00        IS - 6655
--   2. % Acidity as H2SO4                    (no limit)       IS - 6655
--   3. % Ash content                         (no limit)       IS - 6655
--   4. Mesh size: % passing 200 mesh (75u)   min 70.00        IS - 7086
-- Acidity and ash are tested and printed (0.042, 0.27) but the party sets no
-- limit. Oil, melting point, SG, 100 / 325 mesh etc. are "-" (not tested) and
-- are not seeded.
-- Ship-to as printed on the report. Idempotent.
-- =============================================================================
DELETE FROM public.coa_customer_specs WHERE party_code = 'Shakti';
INSERT INTO public.coa_customer_specs
  (party_code, customer_name, parameter, parameter_label, unit,
   min_value, max_value, target_value, test_method, remarks,
   sort_order, needs_verification, display_as_passing, is_active,
   mesh_basis, container_type)
VALUES
  ('Shakti', 'Shakti Synergetics Pvt. Ltd', 'purity_percent',
   '% Purity solubility in CS2, Insoluble in CS2, Insoluble in Toluene.', '%',
   99.00, NULL, NULL, 'IS - 6655', NULL, 1, FALSE, FALSE, TRUE, NULL, NULL),
  ('Shakti', 'Shakti Synergetics Pvt. Ltd', 'acidity_percent',
   '% Acidity as H2SO4', '%',
   NULL, NULL, NULL, 'IS - 6655', NULL, 2, FALSE, FALSE, TRUE, NULL, NULL),
  ('Shakti', 'Shakti Synergetics Pvt. Ltd', 'ash_percent',
   '% Ash content', '%',
   NULL, NULL, NULL, 'IS - 6655', NULL, 3, FALSE, FALSE, TRUE, NULL, NULL),
  ('Shakti', 'Shakti Synergetics Pvt. Ltd', 'mesh200_pct',
   '% passing on wet sieve (75µ) 200 mesh', '%',
   70.00, NULL, NULL, 'IS - 7086', NULL, 4, FALSE, TRUE, TRUE, 'passing', NULL);

INSERT INTO public.party_ship_to_addresses (party_code, label, address, sort_order)
VALUES (
  'Shakti',
  'Nashik (Ambad)',
  E'SHAKTI SYNERGETIES PVT.LTD\nPLOT NO.D-73 M.I.D.C AMBAD\nNASHIK - 422010',
  (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM public.party_ship_to_addresses WHERE party_code = 'Shakti')
)
ON CONFLICT (party_code, label) DO UPDATE
  SET address = EXCLUDED.address, is_active = TRUE;
