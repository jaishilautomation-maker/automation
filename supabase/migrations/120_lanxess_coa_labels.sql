-- =============================================================================
-- Migration 120 - LANXESS COA parameter labels as on spec sheet RCH-QA-SP-113
--   Ash Content %, Sieve residue % 200 mesh, Oil Content %, Melting point °C
-- (° written as chr(176) so the file is encoding-safe). Idempotent.
-- =============================================================================

UPDATE public.coa_customer_specs SET parameter_label = 'Ash Content %'
 WHERE party_code = 'LANXESS' AND parameter = 'ash_percent';

UPDATE public.coa_customer_specs SET parameter_label = 'Sieve residue % 200 mesh'
 WHERE party_code = 'LANXESS' AND parameter = 'mesh200_pct';

UPDATE public.coa_customer_specs SET parameter_label = 'Oil Content %'
 WHERE party_code = 'LANXESS' AND parameter = 'oil_percent';

UPDATE public.coa_customer_specs SET parameter_label = 'Melting point ' || chr(176) || 'C'
 WHERE party_code = 'LANXESS' AND parameter = 'melting_point';
