-- =============================================================================
-- Migration 128 - BT-CS01 (Birla Tyre) COA: "%" before the percentage parameters.
-- (Appearance and Bulk density are not percentages and stay as they are.)
-- Idempotent.
-- =============================================================================

UPDATE public.coa_customer_specs SET parameter_label = '% Toluene insolubility *'
 WHERE party_code = 'BT-CS01' AND parameter = 'insolubility_toluene';
UPDATE public.coa_customer_specs SET parameter_label = '% Ash (@600' || chr(176) || 'C, 20 min) *'
 WHERE party_code = 'BT-CS01' AND parameter = 'ash_percent';
UPDATE public.coa_customer_specs SET parameter_label = '% Heat loss(@70' || chr(176) || 'C, 2 hr) *'
 WHERE party_code = 'BT-CS01' AND parameter = 'heat_loss_percent';
UPDATE public.coa_customer_specs SET parameter_label = '% Mineral acidity (as H2SO4)'
 WHERE party_code = 'BT-CS01' AND parameter = 'acidity_percent';
UPDATE public.coa_customer_specs SET parameter_label = '% Sieve residue (88 µm), 170 mesh *'
 WHERE party_code = 'BT-CS01' AND parameter = 'mesh170_pct';
UPDATE public.coa_customer_specs SET parameter_label = '% Oil content (Nominal value 1%)'
 WHERE party_code = 'BT-CS01' AND parameter = 'oil_percent';
