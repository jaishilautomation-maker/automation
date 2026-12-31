-- =============================================================================
-- A-20 Migration 054: revert 053 (production_incharge access to packing forms)
--
-- The packing breakdown report, maintenance checklist and packing register are
-- filled by the operator, so the production in-charge no longer has them.
-- Restores the original policies from 002: operator, factory_admin and
-- company_admin only.
-- =============================================================================

-- Breakdown report
DROP POLICY IF EXISTS "pbr_insert" ON public.packing_breakdown_reports;
CREATE POLICY "pbr_insert" ON public.packing_breakdown_reports FOR INSERT TO authenticated
  WITH CHECK (factory_id IN (SELECT fn_user_factory_ids())
    AND fn_has_role(ARRAY['operator','factory_admin','company_admin']::app_role[]));

DROP POLICY IF EXISTS "pbr_update" ON public.packing_breakdown_reports;
CREATE POLICY "pbr_update" ON public.packing_breakdown_reports FOR UPDATE TO authenticated
  USING (factory_id IN (SELECT fn_user_factory_ids())
    AND fn_has_role(ARRAY['operator','factory_admin','company_admin']::app_role[]));

-- Maintenance checklist header
DROP POLICY IF EXISTS "pmc_insert" ON public.packing_maintenance_checklists;
CREATE POLICY "pmc_insert" ON public.packing_maintenance_checklists FOR INSERT TO authenticated
  WITH CHECK (factory_id IN (SELECT fn_user_factory_ids())
    AND fn_has_role(ARRAY['operator','factory_admin','company_admin']::app_role[]));

DROP POLICY IF EXISTS "pmc_update" ON public.packing_maintenance_checklists;
CREATE POLICY "pmc_update" ON public.packing_maintenance_checklists FOR UPDATE TO authenticated
  USING (factory_id IN (SELECT fn_user_factory_ids())
    AND fn_has_role(ARRAY['operator','factory_admin','company_admin']::app_role[]));

-- Maintenance checklist entries
DROP POLICY IF EXISTS "pmce_insert" ON public.packing_maintenance_checklist_entries;
CREATE POLICY "pmce_insert" ON public.packing_maintenance_checklist_entries FOR INSERT TO authenticated
  WITH CHECK (
    fn_has_role(ARRAY['operator','factory_admin','company_admin']::app_role[])
    AND checklist_id IN (SELECT id FROM public.packing_maintenance_checklists
                         WHERE factory_id IN (SELECT fn_user_factory_ids())));

DROP POLICY IF EXISTS "pmce_update" ON public.packing_maintenance_checklist_entries;
CREATE POLICY "pmce_update" ON public.packing_maintenance_checklist_entries FOR UPDATE TO authenticated
  USING (
    fn_has_role(ARRAY['operator','factory_admin','company_admin']::app_role[])
    AND checklist_id IN (SELECT id FROM public.packing_maintenance_checklists
                         WHERE factory_id IN (SELECT fn_user_factory_ids())));

NOTIFY pgrst, 'reload schema';
