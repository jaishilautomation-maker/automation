-- =============================================================================
-- Migration 134 - Operator job card: feeder VFD reading + loose material
--
-- A-20/1 operator step screen (shift flow):
--   feeder_vfd : feeder VFD set by the operator for this product (the standard
--                is vfd_parameters.feeder_vfd; reference only).
--   loose_kg   : finished material not packed in full bags (kg). Finished goods
--                = bags x packing size + loose_kg (stored in actual_production_mt).
-- Idempotent. No policy change: the operator update policy already covers the row.
-- =============================================================================
ALTER TABLE public.pulveriser_job_cards
  ADD COLUMN IF NOT EXISTS feeder_vfd text,
  ADD COLUMN IF NOT EXISTS loose_kg   numeric(12,3);
COMMENT ON COLUMN public.pulveriser_job_cards.feeder_vfd IS 'Feeder VFD set by the operator (standard: vfd_parameters.feeder_vfd).';
COMMENT ON COLUMN public.pulveriser_job_cards.loose_kg   IS 'Finished material not in full bags (kg); included in actual_production_mt.';
