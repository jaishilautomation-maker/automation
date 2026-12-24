-- =============================================================================
-- Migration 121 - LANXESS COA labels with the "%" first (supersedes 119/120 labels)
--   % Assay (Solubility in CS2), % Ash Content, % Sieve residue 200 mesh,
--   % Oil Content, Melting point °C (° written as chr(176)). Idempotent.
-- =============================================================================

UPDATE public.coa_customer_specs SET parameter_label = '% Assay (Solubility in CS2)'
 WHERE party_code = 'LANXESS' AND parameter = 'purity_percent';
UPDATE public.coa_customer_specs SET parameter_label = '% Ash Content'
 WHERE party_code = 'LANXESS' AND parameter = 'ash_percent';
UPDATE public.coa_customer_specs SET parameter_label = '% Sieve residue 200 mesh'
 WHERE party_code = 'LANXESS' AND parameter = 'mesh200_pct';
UPDATE public.coa_customer_specs SET parameter_label = '% Oil Content'
 WHERE party_code = 'LANXESS' AND parameter = 'oil_percent';
UPDATE public.coa_customer_specs SET parameter_label = 'Melting point ' || chr(176) || 'C'
 WHERE party_code = 'LANXESS' AND parameter = 'melting_point';
