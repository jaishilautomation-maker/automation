-- =============================================================================
-- Migration 082 — lab_chemists table
--
-- Stores the user-added "Analysis By" chemist names so they are shared across
-- devices and both factory instances (A-20 and A-20/1) instead of being
-- per-browser localStorage.
--
-- Design:
--   • factory_id scopes entries to one factory (the factory the user is in
--     when they add the name).
--   • name is unique per factory, case-insensitively, enforced by a unique
--     index on (factory_id, lower(name)).  PostgreSQL does not allow expression
--     columns inside a CONSTRAINT … UNIQUE clause, so the index is the sole
--     uniqueness enforcer; there is no duplicate table-level constraint.
--   • The built-in chemist list stays in code (BUILT_IN_CHEMISTS); this table
--     holds only the extras added through the UI.
--   • RLS: any authenticated user can read their factory's list; chemist and
--     above can insert.
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.lab_chemists (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  factory_id  uuid        NOT NULL REFERENCES public.factories(id) ON DELETE CASCADE,
  name        text        NOT NULL,
  created_by  uuid        REFERENCES auth.users(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT lab_chemists_name_len CHECK (char_length(trim(name)) BETWEEN 2 AND 80)
);

-- Case-insensitive uniqueness: one name per factory regardless of case.
-- This is the sole unique constraint — expression columns cannot be used
-- inside a CONSTRAINT … UNIQUE declaration in PostgreSQL.
CREATE UNIQUE INDEX IF NOT EXISTS lab_chemists_factory_name_lower_uq
  ON public.lab_chemists (factory_id, lower(name));

COMMENT ON TABLE  public.lab_chemists IS
  'User-added chemist names for the "Analysis By" dropdown, scoped per factory.';
COMMENT ON COLUMN public.lab_chemists.name IS
  'Display name as entered by the user (trimmed). Unique per factory (case-insensitive via index).';

-- ── Row-Level Security ──────────────────────────────────────────────────────
ALTER TABLE public.lab_chemists ENABLE ROW LEVEL SECURITY;

-- Any authenticated user can read chemists in a factory they belong to.
DROP POLICY IF EXISTS "lab_chemists_select" ON public.lab_chemists;
CREATE POLICY "lab_chemists_select"
  ON public.lab_chemists FOR SELECT
  USING (
    factory_id IN (SELECT fn_user_factory_ids())
  );

-- Chemist, lab_manager, factory_admin, company_admin can add names.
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

-- Only the creator or an admin can delete (no UPDATE needed: names are immutable).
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
