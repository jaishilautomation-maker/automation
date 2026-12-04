-- =============================================================================
-- A-20 Migration 044: Empty Bag Weight field
--
-- Adds a single nullable numeric column to production_job_cards for recording
-- the weight of an empty bag used during production.
--
-- The field is entered manually by the Operator in the job card form,
-- immediately after the 20 Bags section. It applies to all A-20 job card
-- types that include the 20-bag grid:
--   SULPHUR_SC  — Sulphur Bag Details
--   NUTRIZIN    — ZNO (Zinc Oxide) Bag Details
--   INSTACAL    — JSC45 Bag Details
--   INSTABORE   — Boric Acid Bag Details
--
-- Precision: numeric(10,4) supports values like 0.52, 1.0, 1.26, 0.75
-- (two decimal places minimum; four stored to avoid rounding on input).
--
-- NULL means the operator has not entered a value (acceptable — field is
-- optional and not used in any existing bag-weight calculation).
--
-- New column:
--   empty_bag_weight_kg  numeric(10,4)  — weight of one empty bag in kg
-- =============================================================================

ALTER TABLE public.production_job_cards
    ADD COLUMN IF NOT EXISTS empty_bag_weight_kg numeric(10,4);

COMMENT ON COLUMN public.production_job_cards.empty_bag_weight_kg IS
    'Weight of one empty bag in kg, entered manually by the Operator in the '
    '20 Bags section of the job card form (SulphurSC, Nutrizin, InstaCal, '
    'InstaBore). NULL = not entered. Does not affect existing bag-weight '
    'calculations.';
