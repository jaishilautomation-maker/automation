-- =============================================================================
-- Migration 125 - UPL COA: keep the specification sheet's grouping.
-- "Dry sieve test (%w/w)" (a: 25 BSS, b: 30 BSS) and "Impurities content (ppm)"
-- (a: Lead, b: Arsenic, c: Cadmium, d: Mercury) print as a heading row with
-- sub-rows, so the sub-row labels carry only the item. Idempotent.
-- =============================================================================

UPDATE public.coa_customer_specs SET parameter_label = '25 BSS Test sieve-Passing'
 WHERE party_code = 'UPL' AND parameter = 'bss25_pct';
UPDATE public.coa_customer_specs SET parameter_label = '30 BSS Test sieve-Passing'
 WHERE party_code = 'UPL' AND parameter = 'bss30_pct';
UPDATE public.coa_customer_specs SET parameter_label = 'Lead (Pb)'
 WHERE party_code = 'UPL' AND parameter = 'lead_ppm';
UPDATE public.coa_customer_specs SET parameter_label = 'Arsenic (As)'
 WHERE party_code = 'UPL' AND parameter = 'arsenic_ppm';
UPDATE public.coa_customer_specs SET parameter_label = 'Cadmium (Cd)'
 WHERE party_code = 'UPL' AND parameter = 'cadmium_ppm';
UPDATE public.coa_customer_specs SET parameter_label = 'Mercury (Hg)'
 WHERE party_code = 'UPL' AND parameter = 'mercury_ppm';
