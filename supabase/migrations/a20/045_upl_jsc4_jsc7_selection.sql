-- =============================================================================
-- A-20 Migration 045: UPL Job Card — JSC30/JSC81 and JSC18/JSC17 dropdowns
--
-- Adds two nullable text columns to production_job_cards to store the
-- operator-selected material code for:
--
--   jsc4_code_selection — Phase A row 4 (Morwet D425)
--     Options: JSC30 | JSC81 | <custom>
--
--   jsc7_code_selection — Phase A row 7 (JSC18)
--     Options: JSC18 | JSC17 | <custom>
--
-- Pattern mirrors jsc3_code_selection (migration 012), which stores the
-- operator's choice for Phase A row 3 (Unitop FL / SOPROPHORFLR).
-- =============================================================================

ALTER TABLE public.production_job_cards
    ADD COLUMN IF NOT EXISTS jsc4_code_selection text,
    ADD COLUMN IF NOT EXISTS jsc7_code_selection text;

COMMENT ON COLUMN public.production_job_cards.jsc4_code_selection IS
    'Operator-selected code for Phase A row 4 (Morwet D425): JSC30 | JSC81 | custom. UPL job card only.';

COMMENT ON COLUMN public.production_job_cards.jsc7_code_selection IS
    'Operator-selected code for Phase A row 7 (JSC18): JSC18 | JSC17 | custom. UPL job card only.';
