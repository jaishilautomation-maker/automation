-- =============================================================================
-- Migration 126 - UPL COA: "%" before the dry sieve sub-row labels
-- (6a "% 25 BSS Test sieve-Passing", 6b "% 30 BSS Test sieve-Passing"). Idempotent.
-- =============================================================================

UPDATE public.coa_customer_specs SET parameter_label = '% 25 BSS Test sieve-Passing'
 WHERE party_code = 'UPL' AND parameter = 'bss25_pct';
UPDATE public.coa_customer_specs SET parameter_label = '% 30 BSS Test sieve-Passing'
 WHERE party_code = 'UPL' AND parameter = 'bss30_pct';
