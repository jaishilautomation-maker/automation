-- =============================================================================
-- Migration 081 — Custom product support columns
--
-- Adds the three columns that /api/custom-product and the "+ Add new product"
-- modal depend on:
--
--   materials.is_custom    — true for items added via the UI (not seeded)
--   materials.is_a20_rm    — true for A-20 raw materials (all custom materials)
--   materials.created_by   — user who added the item
--   materials.spec_no      — specification number field (custom = "Custom")
--
--   products.is_custom     — true for items added via the UI
--   products.created_by    — user who added the item
--
-- All columns use ADD COLUMN IF NOT EXISTS so the migration is safe to run on
-- an instance where the columns were already added manually (A-20), and also
-- on a fresh A-20/1 instance where they do not yet exist.
-- =============================================================================

-- ── materials ──────────────────────────────────────────────────────────────
ALTER TABLE public.materials
  ADD COLUMN IF NOT EXISTS is_custom  boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS is_a20_rm  boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS created_by uuid    REFERENCES auth.users(id),
  ADD COLUMN IF NOT EXISTS spec_no    text;

COMMENT ON COLUMN public.materials.is_custom IS
  'true = added via "+ Add new product" (not a seeded/built-in material)';
COMMENT ON COLUMN public.materials.is_a20_rm IS
  'true = this material belongs to the A-20 raw-material list (all custom materials are A-20 RM)';
COMMENT ON COLUMN public.materials.created_by IS
  'auth.users.id of the user who created this custom material';
COMMENT ON COLUMN public.materials.spec_no IS
  'Specification document number; "Custom" for user-added materials';

-- ── products ───────────────────────────────────────────────────────────────
ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS is_custom  boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS created_by uuid    REFERENCES auth.users(id);

COMMENT ON COLUMN public.products.is_custom IS
  'true = added via "+ Add new product" (not a seeded/built-in product)';
COMMENT ON COLUMN public.products.created_by IS
  'auth.users.id of the user who created this custom product';
