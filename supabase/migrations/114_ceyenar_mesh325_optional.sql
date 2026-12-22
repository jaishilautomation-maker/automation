-- =============================================================================
-- Migration 114 (A-20/1): Ceyenar optional 325 mesh row
--
-- When a 325 mesh result is entered in Batch Analysis, the Ceyenar COA prints
-- "% passing in Wet sieve (45u) 325 mesh" under Mesh size (no limit) and the
-- Code No. becomes 2615. With no 325 mesh entry the row is left off the COA
-- (resolve-coa.ts) and the Code No. is "Rubber Grade". Idempotent.
-- =============================================================================
DELETE FROM public.coa_customer_specs
 WHERE party_code = 'Ceyenar' AND parameter = 'mesh325_pct';

INSERT INTO public.coa_customer_specs
  (party_code, customer_name, parameter, parameter_label, unit,
   min_value, max_value, target_value, test_method, remarks,
   sort_order, needs_verification, display_as_passing, is_active,
   mesh_basis, container_type)
SELECT 'Ceyenar', COALESCE(MAX(customer_name), 'Ceyenar Chemical Pvt Ltd'), 'mesh325_pct',
       '% passing in Wet sieve(45µ)325 mesh', '%',
       NULL, NULL, NULL, 'IS - 7086', NULL,
       6, FALSE, TRUE, TRUE,
       'passing', NULL
  FROM public.coa_customer_specs
 WHERE party_code = 'Ceyenar';
