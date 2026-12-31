-- =============================================================================
-- Migration 133 - parties.is_custom
-- Marks parties added from the Batch Analysis "Add Party" form. Only those can
-- be edited or deleted from the form; the built-in customers cannot.
-- Idempotent.
-- =============================================================================
ALTER TABLE public.parties
  ADD COLUMN IF NOT EXISTS is_custom boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.parties.is_custom IS
  'true = created through the Add Party form (editable/deletable there); false = built-in customer.';
