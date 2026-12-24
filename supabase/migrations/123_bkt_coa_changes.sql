-- =============================================================================
-- Migration 123 - B.K.T COA changes
--   1. Code No. M2615
--   2. "%" first in the parameter labels
--   3. Melting Point (°C)
--   4. Specific Gravity @ 25°C
-- (° written as chr(176) so the file is encoding-safe). Idempotent.
-- =============================================================================

UPDATE public.parties SET code_number = 'M2615' WHERE party_code = 'BKT';

UPDATE public.coa_customer_specs SET parameter_label = '% Solubility in CS2'
 WHERE party_code = 'BKT' AND parameter = 'purity_percent';
UPDATE public.coa_customer_specs SET parameter_label = '% Heat of loss at 70' || chr(176) || 'C 2 hrs.'
 WHERE party_code = 'BKT' AND parameter = 'heat_loss_percent';
UPDATE public.coa_customer_specs SET parameter_label = '% Ash content (600' || chr(176) || 'C/2hr)'
 WHERE party_code = 'BKT' AND parameter = 'ash_percent';
UPDATE public.coa_customer_specs SET parameter_label = 'Melting Point (' || chr(176) || 'C)'
 WHERE party_code = 'BKT' AND parameter = 'melting_point';
UPDATE public.coa_customer_specs SET parameter_label = '% Thru'' ASTM 100 Mesh'
 WHERE party_code = 'BKT' AND parameter = 'mesh100_pct';
UPDATE public.coa_customer_specs SET parameter_label = '% Thru'' ASTM 200 Mesh'
 WHERE party_code = 'BKT' AND parameter = 'mesh200_pct';
UPDATE public.coa_customer_specs SET parameter_label = '% Oil content'
 WHERE party_code = 'BKT' AND parameter = 'oil_percent';
UPDATE public.coa_customer_specs SET parameter_label = 'Specific Gravity @ 25' || chr(176) || 'C'
 WHERE party_code = 'BKT' AND parameter = 'sg_value';
