-- =============================================================================
-- Migration 119 - LANXESS COA fixes
--   1. Ship-to: "LNXESS INDIA PVT LTD." -> "LANXESS INDIA PVT LTD."
--   2. Assay row label: "Assay (solubility in CS2) %"
-- Idempotent.
-- =============================================================================

UPDATE public.party_ship_to_addresses
   SET label   = replace(label,   'LNXESS', 'LANXESS'),
       address = replace(address, 'LNXESS', 'LANXESS')
 WHERE party_code = 'LANXESS'
   AND (label LIKE '%LNXESS%' OR address LIKE '%LNXESS%');

UPDATE public.coa_customer_specs
   SET parameter_label = 'Assay (solubility in CS2) %'
 WHERE party_code = 'LANXESS'
   AND parameter = 'purity_percent';
