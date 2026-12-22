-- =============================================================================
-- Migration 103 — allow Oil QC records without a material (A-20/1)
--
-- Raw Material QC → Oil saves rm_qc with material_id = NULL (oil has no row in
-- the materials table; its batch is also created with material_id NULL). The
-- column was NOT NULL, so every Oil QC save failed with:
--   null value in column "material_id" of relation "rm_qc" violates not-null constraint
--
-- Crude sulphur and other raw materials still always send a material_id; only
-- the constraint is relaxed. The foreign key to materials stays in place.
--
-- Revert (only once no NULL rows exist):
--   ALTER TABLE public.rm_qc ALTER COLUMN material_id SET NOT NULL;
-- =============================================================================

ALTER TABLE public.rm_qc ALTER COLUMN material_id DROP NOT NULL;
