-- =============================================================================
-- A-20 Migration 043: keep the existing RM setup as it was + custom products
--
-- Run on the Factory A-20 Supabase project, AFTER 042.
--
-- PART 1 - Undo what migration 042 changed on EXISTING materials
--   * The old DRY sieve fields (Zinc Oxide, Tebuconazole, Boric Powder) were
--     switched off by 042. They are switched back on. The wet-sieve fields that
--     042 ADDED stay, next to them.
--   * The 5 existing materials get their old names back
--     (Zinc Oxide, Calcium Chloride, Boric Powder, Tebuconazole, K Gum).
--   Nothing the lab already had is removed or renamed. Everything 042 ADDED
--   (15 new materials, new fields, specification limits) stays.
--
-- PART 2 - "Add new product" (any user can add a customised product or raw
--   material and give it their own specs from the dropdown):
--   * materials / products get is_custom, created_by, created_at.
--   * The product QC spec table can hold a short text for qualitative specs.
--   Rows are written by the server route /api/custom-product after it checks the
--   caller's login and role (the tables themselves stay admin-write).
--
-- Idempotent. No rows are deleted.
-- =============================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- PART 1: restore
-- ---------------------------------------------------------------------------
UPDATE public.qc_test_definitions d
   SET is_active = true
  FROM public.materials m
 WHERE d.material_id = m.id
   AND m.code IN ('ZINC_OXIDE', 'TEBUCONAZOLE', 'BORIC_POWDER')
   AND d.test_key IN ('sieve200_sample', 'sieve200_retained', 'sieve200_result',
                      'sieve325_sample', 'sieve325_retained', 'sieve325_result');

UPDATE public.materials SET name = 'Zinc Oxide'         WHERE code = 'ZINC_OXIDE';
UPDATE public.materials SET name = 'Calcium Chloride'   WHERE code = 'CALCIUM_CHLORIDE';
UPDATE public.materials SET name = 'Boric Powder'       WHERE code = 'BORIC_POWDER';
UPDATE public.materials SET name = 'Tebuconazole'       WHERE code = 'TEBUCONAZOLE';
UPDATE public.materials SET name = 'K Gum'              WHERE code = 'K_GUM';

-- ---------------------------------------------------------------------------
-- PART 2: custom products / raw materials
-- ---------------------------------------------------------------------------
ALTER TABLE public.materials
    ADD COLUMN IF NOT EXISTS is_custom  boolean     NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS created_by uuid        REFERENCES auth.users(id),
    ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();

ALTER TABLE public.products
    ADD COLUMN IF NOT EXISTS is_custom  boolean     NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS created_by uuid        REFERENCES auth.users(id),
    ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();

-- Qualitative requirement text for product specs (e.g. "White powder").
ALTER TABLE public.product_qc_specs
    ADD COLUMN IF NOT EXISTS spec_text text;

-- Names are looked up case-insensitively when a user adds a product.
CREATE INDEX IF NOT EXISTS idx_materials_lower_name ON public.materials (lower(name));
CREATE INDEX IF NOT EXISTS idx_products_lower_name  ON public.products  (lower(name));

COMMIT;

-- Verify:
-- SELECT code, name FROM materials WHERE code IN ('ZINC_OXIDE','CALCIUM_CHLORIDE','BORIC_POWDER','TEBUCONAZOLE','K_GUM');
-- SELECT m.code, d.test_key, d.is_active FROM qc_test_definitions d JOIN materials m ON m.id = d.material_id
--  WHERE m.code IN ('ZINC_OXIDE','TEBUCONAZOLE','BORIC_POWDER') AND d.test_key LIKE 'sieve%' ORDER BY 1, 2;
