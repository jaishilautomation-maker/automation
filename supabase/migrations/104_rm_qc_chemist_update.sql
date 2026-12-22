-- =============================================================================
-- Migration 104 — chemists may update RM QC records (A-20/1)
--
-- Re-entering a Crude Sulphur invoice loads its saved QC; saving now updates
-- that record instead of adding a duplicate. The update policy (migration 007)
-- allowed only lab_manager / factory_admin / company_admin, so add chemist.
-- Still limited to the user's own factories, same as insert.
--
-- Revert: re-run the 007 policy without 'chemist'.
-- =============================================================================

DROP POLICY IF EXISTS "rm_qc_update" ON public.rm_qc;
CREATE POLICY "rm_qc_update" ON public.rm_qc
    FOR UPDATE TO authenticated
    USING (
        factory_id IN (SELECT fn_user_factory_ids())
        AND fn_has_role(ARRAY['chemist','lab_manager','factory_admin','company_admin']::app_role[])
    )
    WITH CHECK (
        factory_id IN (SELECT fn_user_factory_ids())
        AND fn_has_role(ARRAY['chemist','lab_manager','factory_admin','company_admin']::app_role[])
    );
