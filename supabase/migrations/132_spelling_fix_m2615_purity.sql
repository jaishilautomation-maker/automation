-- =============================================================================
-- Migration 132 - Spelling: M2615 purity label "insolublal" -> "Insoluble"
-- (same wording as the other parties). Idempotent.
-- =============================================================================
UPDATE coa_customer_specs
   SET parameter_label = replace(parameter_label, 'insolublal in CS2', 'Insoluble in CS2')
 WHERE parameter_label ILIKE '%insolublal%';
