-- =============================================================================
-- A-20 Migration 051: rm_qc.receipt_id
--
-- The RM QC form (app/(app)/lab-qc/rm-qc/page.tsx) always includes receipt_id
-- in its insert payload (null when there is no linked receipt). PostgREST
-- rejects the whole insert if the column does not exist:
--   Could not find the 'receipt_id' column of 'rm_qc'
-- Main migration 060 added it; it was never added to the A-20 project.
-- =============================================================================
ALTER TABLE public.rm_qc
  ADD COLUMN IF NOT EXISTS receipt_id uuid REFERENCES public.rm_receipts(id);

CREATE INDEX IF NOT EXISTS idx_rm_qc_receipt ON public.rm_qc (receipt_id);

NOTIFY pgrst, 'reload schema';
