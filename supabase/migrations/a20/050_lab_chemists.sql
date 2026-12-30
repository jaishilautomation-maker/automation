-- =============================================================================
-- A-20 Migration 050: lab_chemists table
--
-- User-added "Analysis By" chemist names, scoped per factory. Same as main
-- migration 082; it was never applied to the A-20 project.
-- Used by lab-qc pages and /api/lab-chemist.
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.lab_chemists (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  factory_id  uuid        NOT NULL REFERENCES public.factories(id) ON DELETE CASCADE,
  name        text        NOT NULL,
  created_by  uuid        REFERENCES auth.users(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT lab_chemists_name_len CHECK (char_length(trim(name)) BETWEEN 2 AND 80)
);

CREATE UNIQUE INDEX IF NOT EXISTS lab_chemists_factory_name_lower_uq
  ON public.lab_chemists (factory_id, lower(name));

ALTER TABLE public.lab_chemists ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "lab_chemists_select" ON public.lab_chemists;
CREATE POLICY "lab_chemists_select"
  ON public.lab_chemists FOR SELECT
  USING (factory_id IN (SELECT fn_user_factory_ids()));

DROP POLICY IF EXISTS "lab_chemists_insert" ON public.lab_chemists;
CREATE POLICY "lab_chemists_insert"
  ON public.lab_chemists FOR INSERT
  WITH CHECK (
    factory_id IN (SELECT fn_user_factory_ids()) AND
    EXISTS (
      SELECT 1 FROM public.user_roles ur
      WHERE ur.user_id = auth.uid()
        AND ur.role IN ('chemist','lab_manager','factory_admin','company_admin')
        AND (ur.factory_id = lab_chemists.factory_id OR ur.factory_id IS NULL)
    )
  );

DROP POLICY IF EXISTS "lab_chemists_delete" ON public.lab_chemists;
CREATE POLICY "lab_chemists_delete"
  ON public.lab_chemists FOR DELETE
  USING (
    created_by = auth.uid() OR
    EXISTS (
      SELECT 1 FROM public.user_roles ur
      WHERE ur.user_id = auth.uid()
        AND ur.role IN ('factory_admin','company_admin')
        AND (ur.factory_id = lab_chemists.factory_id OR ur.factory_id IS NULL)
    )
  );

GRANT SELECT, INSERT, DELETE ON public.lab_chemists TO authenticated;
GRANT ALL ON public.lab_chemists TO service_role;

NOTIFY pgrst, 'reload schema';
