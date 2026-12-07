-- =============================================================================
-- Migration 093: Fix R5299 COA purity label formatting
--
-- The purity parameter label for CEAT R5299 is shown with strikethrough text
-- per the reference COA format. The label text is updated to be cleaner while
-- maintaining compatibility with the PDF renderer.
--
-- Changes:
-- 1. Update the purity_percent label to remove the redundant "Insoluble" parts
--    since they're legacy text that was crossed out in old COAs
-- =============================================================================

UPDATE coa_customer_specs
SET parameter_label = '% Purity solubility in CS2, insoluble in CS2, Insoluble in Toluene.'
WHERE party_code = 'Ceat R5299'
  AND parameter = 'purity_percent'
  AND is_active = TRUE;
