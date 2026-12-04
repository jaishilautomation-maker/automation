-- =============================================================================
-- A-20 Migration 046: Packing Records — extend placeholder table
--
-- Migration 001 created packing_records as a 4-column placeholder:
--   id, factory_id, created_by, created_at, updated_at
--
-- This migration adds all columns needed for the full Job Card for
-- Gain, Instabore, Instacal, Nutrizin & Ziddi DF Packing form,
-- fixes the RLS policies (operator role was missing from INSERT),
-- and grants UPDATE to authenticated.
--
-- Uses ADD COLUMN IF NOT EXISTS throughout — safe to re-run.
--
-- RLS: uses factory_id IN (SELECT fn_user_factory_ids()) — the IN (SELECT …)
-- form is allowed in policy expressions; = ANY(fn_user_factory_ids()) is not.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Add missing columns
-- ---------------------------------------------------------------------------
ALTER TABLE public.packing_records
    ADD COLUMN IF NOT EXISTS mfg_date            date,
    ADD COLUMN IF NOT EXISTS batch_no            text,
    ADD COLUMN IF NOT EXISTS lot_no_used         text,
    ADD COLUMN IF NOT EXISTS product_name        text,
    ADD COLUMN IF NOT EXISTS expiry_date         date,
    ADD COLUMN IF NOT EXISTS density             text,
    ADD COLUMN IF NOT EXISTS net_weight          text,
    ADD COLUMN IF NOT EXISTS mrp                 text,
    ADD COLUMN IF NOT EXISTS gross_weight        text,
    ADD COLUMN IF NOT EXISTS bottle_tare_weight  text,
    ADD COLUMN IF NOT EXISTS licence_no          text,
    ADD COLUMN IF NOT EXISTS package             text,
    ADD COLUMN IF NOT EXISTS operator_name       text,
    ADD COLUMN IF NOT EXISTS product_manager     text,
    ADD COLUMN IF NOT EXISTS form_data           jsonb NOT NULL DEFAULT '{}',
    ADD COLUMN IF NOT EXISTS remarks             text,
    ADD COLUMN IF NOT EXISTS prepared_by         text,
    ADD COLUMN IF NOT EXISTS verified_by         text,
    ADD COLUMN IF NOT EXISTS confirmed_by        text,
    ADD COLUMN IF NOT EXISTS sign_operator       text,
    ADD COLUMN IF NOT EXISTS sign_supervisor     text,
    ADD COLUMN IF NOT EXISTS sign_manager        text;

-- Make created_by nullable (001 set it NOT NULL; operator inserts may not
-- always have a value via RLS — the app always sends user.id but be safe).
ALTER TABLE public.packing_records
    ALTER COLUMN created_by DROP NOT NULL;

-- ---------------------------------------------------------------------------
-- 2. Indexes
-- ---------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_packing_records_factory_date
    ON public.packing_records (factory_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_packing_records_batch
    ON public.packing_records (batch_no);

-- ---------------------------------------------------------------------------
-- 3. Fix RLS policies
--    001 only allowed production_incharge on INSERT, not operator.
--    Drop the old policies and replace with correct ones.
-- ---------------------------------------------------------------------------

-- SELECT: any authenticated user in the same factory
DROP POLICY IF EXISTS "pack_select"           ON public.packing_records;
DROP POLICY IF EXISTS "packing_records_select" ON public.packing_records;

CREATE POLICY "pack_select" ON public.packing_records
    FOR SELECT TO authenticated
    USING (
        factory_id IN (SELECT fn_user_factory_ids())
    );

-- INSERT: operator, production_incharge, factory_admin, company_admin
DROP POLICY IF EXISTS "pack_insert"           ON public.packing_records;
DROP POLICY IF EXISTS "packing_records_insert" ON public.packing_records;

CREATE POLICY "pack_insert" ON public.packing_records
    FOR INSERT TO authenticated
    WITH CHECK (
        factory_id IN (SELECT fn_user_factory_ids())
        AND fn_has_role(ARRAY[
            'operator',
            'production_incharge',
            'factory_admin',
            'company_admin'
        ]::app_role[])
    );

-- UPDATE: same roles, same factory
DROP POLICY IF EXISTS "pack_update"           ON public.packing_records;
DROP POLICY IF EXISTS "packing_records_update" ON public.packing_records;

CREATE POLICY "pack_update" ON public.packing_records
    FOR UPDATE TO authenticated
    USING (
        factory_id IN (SELECT fn_user_factory_ids())
        AND fn_has_role(ARRAY[
            'operator',
            'production_incharge',
            'factory_admin',
            'company_admin'
        ]::app_role[])
    )
    WITH CHECK (
        factory_id IN (SELECT fn_user_factory_ids())
    );

-- ---------------------------------------------------------------------------
-- 4. Grants — ensure authenticated can UPDATE (001 already granted SELECT,
--    INSERT, UPDATE but re-stating is harmless and makes intent explicit).
-- ---------------------------------------------------------------------------
GRANT SELECT, INSERT, UPDATE ON public.packing_records TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.packing_records TO service_role;

COMMENT ON TABLE public.packing_records IS
    'Job Card for Gain/Instabore/Instacal/Nutrizin/Ziddi DF Packing — A-20.';
COMMENT ON COLUMN public.packing_records.form_data IS
    'JSONB storing all section fields: bottling, capping, labelling, '
    'leaflet/shrink, boxFilling, boxFinishing, packingMaterial table.';
