-- =============================================================================
-- Migration 110 - add 325 mesh (passing) to Avik and Export-Rubber (A-20/1)
--
-- Migration 100 rebuilt both specs with 100 and 200 mesh only, so the 325 mesh
-- row was missing from their COAs. The row goes right after 200 mesh, on the
-- same passing basis, with no limit (as for MRF 325 mesh). Rows after it
-- (Melting Point, Heat of loss) move down one place.
-- Safe to run more than once.
-- =============================================================================

-- Keep Melting Point / Heat of loss after the new row (only if not yet shifted).
UPDATE public.coa_customer_specs
   SET sort_order = CASE parameter WHEN 'melting_point' THEN 7 WHEN 'heat_loss_percent' THEN 8 END
 WHERE party_code IN ('Avik', 'Export-Rubber')
   AND parameter IN ('melting_point', 'heat_loss_percent');

DELETE FROM public.coa_customer_specs
 WHERE party_code IN ('Avik', 'Export-Rubber') AND parameter = 'mesh325_pct';

INSERT INTO public.coa_customer_specs
  (party_code, customer_name, parameter, parameter_label, unit,
   min_value, max_value, target_value, test_method, remarks,
   sort_order, needs_verification, display_as_passing, is_active,
   mesh_basis, container_type)
VALUES
  ('Avik', 'Avik Polychem Pvt Ltd', 'mesh325_pct',
   '% passing on wet sieve (45µ) 325 mesh', '%',
   NULL, NULL, NULL, 'IS - 7086', NULL, 6, FALSE, TRUE, TRUE, 'passing', NULL),
  ('Export-Rubber', 'Export – Rubber Ind', 'mesh325_pct',
   '% passing on wet sieve (45µ) 325 mesh', '%',
   NULL, NULL, NULL, 'IS - 7086', NULL, 6, FALSE, TRUE, TRUE, 'passing', NULL);
