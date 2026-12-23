-- =============================================================================
-- Migration 117: Pulveriser change-over register (digitised paper register
--                "Change Over for Sulphur Powder (M1 and M2)")
--
-- Before each party runs on a machine, test bags are run and removed to check
-- machine cleanliness. The Operator records it; Stores physically counts the
-- bags and approves / rejects.
--
-- Does NOT touch pulveriser_job_cards or its status machine.
--
-- Access:
--   operator  INSERT / UPDATE while status is pending_verification or rejected
--             (never the verification columns, never to approved/rejected)
--   stores    UPDATE only the verification columns, only on a
--             pending_verification, not-not_required row
--   all other roles (production, lab, admin, viewer): read-only
--   approved rows: immutable for everybody (except service_role)
--
-- Depends on: 015 (pulveriser_job_cards, fn_user_factory_ids, fn_has_role),
--             016b ('stores' role).
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.pulveriser_change_overs (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  factory_id       uuid NOT NULL REFERENCES public.factories(id) ON DELETE RESTRICT,
  job_card_id      uuid NOT NULL REFERENCES public.pulveriser_job_cards(id) ON DELETE CASCADE,
  -- Replaces the paper Sr. No. Unique per factory + date + shift.
  seq_no           integer NOT NULL,
  change_date      date NOT NULL,
  shift            text,
  machine_number   text NOT NULL CHECK (machine_number IN ('M1', 'M2')),
  previous_code    text,                      -- 'STOP' or a party code
  next_code        text,
  changeover_time  time WITHOUT TIME ZONE,
  bags_count       integer NOT NULL DEFAULT 4 CHECK (bags_count >= 0),
  bag_weight_kg    numeric(8,2) NOT NULL DEFAULT 25 CHECK (bag_weight_kg >= 0),
  total_kg         numeric(10,2) GENERATED ALWAYS AS (bags_count * bag_weight_kg) STORED,
  bag_numbers      text,
  operator_by      uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  operator_at      timestamptz NOT NULL DEFAULT now(),
  status           text NOT NULL DEFAULT 'pending_verification'
                     CHECK (status IN ('pending_verification', 'approved', 'rejected')),
  verified_by      uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  verified_at      timestamptz,
  stores_counted   integer CHECK (stores_counted IS NULL OR stores_counted >= 0),
  stores_remark    text,
  not_required     boolean NOT NULL DEFAULT false,
  not_required_reason text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pco_not_required_reason CHECK (
    NOT not_required OR btrim(coalesce(not_required_reason, '')) <> ''
  ),
  CONSTRAINT pco_required_fields CHECK (
    not_required OR (changeover_time IS NOT NULL AND previous_code IS NOT NULL AND bags_count > 0)
  ),
  CONSTRAINT pco_seq_unique UNIQUE (factory_id, change_date, shift, seq_no)
);

CREATE INDEX IF NOT EXISTS idx_pco_job_card   ON public.pulveriser_change_overs (job_card_id);
CREATE INDEX IF NOT EXISTS idx_pco_status     ON public.pulveriser_change_overs (factory_id, status);
CREATE INDEX IF NOT EXISTS idx_pco_machine    ON public.pulveriser_change_overs (factory_id, machine_number, change_date, shift);

-- ---------------------------------------------------------------------------
-- seq_no: next number per factory + date + shift (serialised per bucket)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_pco_assign_seq()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(
    hashtextextended(NEW.factory_id::text || '|' || NEW.change_date::text || '|' || coalesce(NEW.shift, ''), 117)
  );
  SELECT coalesce(max(seq_no), 0) + 1 INTO NEW.seq_no
    FROM public.pulveriser_change_overs
   WHERE factory_id = NEW.factory_id
     AND change_date = NEW.change_date
     AND shift IS NOT DISTINCT FROM NEW.shift;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_pco_assign_seq ON public.pulveriser_change_overs;
CREATE TRIGGER trg_pco_assign_seq
  BEFORE INSERT ON public.pulveriser_change_overs
  FOR EACH ROW EXECUTE FUNCTION public.fn_pco_assign_seq();

-- ---------------------------------------------------------------------------
-- Column / state guard (RLS cannot restrict columns).
-- auth.uid() IS NULL = service role / SQL editor: not restricted.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_pco_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  is_stores boolean;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF auth.uid() IS NOT NULL THEN
      NEW.status         := 'pending_verification';
      NEW.operator_by    := auth.uid();
      NEW.operator_at    := now();
      NEW.verified_by    := NULL;
      NEW.verified_at    := NULL;
      NEW.stores_counted := NULL;
      NEW.stores_remark  := NULL;
    END IF;
    RETURN NEW;
  END IF;

  -- UPDATE
  NEW.updated_at := now();
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;

  IF OLD.status = 'approved' THEN
    RAISE EXCEPTION 'Approved change-over rows cannot be modified';
  END IF;

  -- Identity / ownership columns are never client-editable.
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.factory_id IS DISTINCT FROM OLD.factory_id
     OR NEW.job_card_id IS DISTINCT FROM OLD.job_card_id
     OR NEW.seq_no IS DISTINCT FROM OLD.seq_no THEN
    RAISE EXCEPTION 'Identity columns of a change-over cannot be modified';
  END IF;

  is_stores := fn_has_role(ARRAY['stores']::app_role[])
               AND NOT fn_has_role(ARRAY['operator']::app_role[]);

  IF is_stores THEN
    -- Stores may change ONLY the verification columns.
    IF OLD.status <> 'pending_verification' OR OLD.not_required THEN
      RAISE EXCEPTION 'Only a submitted change-over awaiting verification can be verified';
    END IF;
    IF NEW.change_date IS DISTINCT FROM OLD.change_date
       OR NEW.shift IS DISTINCT FROM OLD.shift
       OR NEW.machine_number IS DISTINCT FROM OLD.machine_number
       OR NEW.previous_code IS DISTINCT FROM OLD.previous_code
       OR NEW.next_code IS DISTINCT FROM OLD.next_code
       OR NEW.changeover_time IS DISTINCT FROM OLD.changeover_time
       OR NEW.bags_count IS DISTINCT FROM OLD.bags_count
       OR NEW.bag_weight_kg IS DISTINCT FROM OLD.bag_weight_kg
       OR NEW.bag_numbers IS DISTINCT FROM OLD.bag_numbers
       OR NEW.operator_by IS DISTINCT FROM OLD.operator_by
       OR NEW.operator_at IS DISTINCT FROM OLD.operator_at
       OR NEW.not_required IS DISTINCT FROM OLD.not_required
       OR NEW.not_required_reason IS DISTINCT FROM OLD.not_required_reason THEN
      RAISE EXCEPTION 'Stores may change only the verification columns';
    END IF;
    IF NEW.status NOT IN ('approved', 'rejected') THEN
      RAISE EXCEPTION 'Stores must approve or reject';
    END IF;
    IF NEW.stores_counted IS NULL THEN
      RAISE EXCEPTION 'Counted bags is required';
    END IF;
    IF NEW.status = 'rejected' AND btrim(coalesce(NEW.stores_remark, '')) = '' THEN
      RAISE EXCEPTION 'A remark is required when rejecting';
    END IF;
    IF NEW.status = 'approved'
       AND NEW.stores_counted <> OLD.bags_count
       AND btrim(coalesce(NEW.stores_remark, '')) = '' THEN
      RAISE EXCEPTION 'A remark is required when the counted bags differ from the operator count';
    END IF;
    NEW.verified_by := auth.uid();
    NEW.verified_at := now();
    RETURN NEW;
  END IF;

  -- Operator path: verification columns are server-controlled.
  IF NEW.verified_by IS DISTINCT FROM OLD.verified_by
     OR NEW.verified_at IS DISTINCT FROM OLD.verified_at
     OR NEW.stores_counted IS DISTINCT FROM OLD.stores_counted
     OR NEW.stores_remark IS DISTINCT FROM OLD.stores_remark THEN
    RAISE EXCEPTION 'Verification columns can only be set by Stores';
  END IF;
  IF NEW.status <> 'pending_verification' THEN
    RAISE EXCEPTION 'Operator can only (re)submit a change-over for verification';
  END IF;
  NEW.operator_by := auth.uid();
  NEW.operator_at := now();
  -- Resubmission after a rejection starts a fresh verification.
  IF OLD.status = 'rejected' THEN
    NEW.verified_by    := NULL;
    NEW.verified_at    := NULL;
    NEW.stores_counted := NULL;
    NEW.stores_remark  := NULL;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_pco_guard ON public.pulveriser_change_overs;
CREATE TRIGGER trg_pco_guard
  BEFORE INSERT OR UPDATE ON public.pulveriser_change_overs
  FOR EACH ROW EXECUTE FUNCTION public.fn_pco_guard();

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
ALTER TABLE public.pulveriser_change_overs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "pco_select" ON public.pulveriser_change_overs;
CREATE POLICY "pco_select" ON public.pulveriser_change_overs
  FOR SELECT TO authenticated
  USING (factory_id IN (SELECT fn_user_factory_ids()));

DROP POLICY IF EXISTS "pco_insert_operator" ON public.pulveriser_change_overs;
CREATE POLICY "pco_insert_operator" ON public.pulveriser_change_overs
  FOR INSERT TO authenticated
  WITH CHECK (
    factory_id IN (SELECT fn_user_factory_ids())
    AND fn_has_role(ARRAY['operator']::app_role[])
    AND status = 'pending_verification'
  );

DROP POLICY IF EXISTS "pco_update_operator" ON public.pulveriser_change_overs;
CREATE POLICY "pco_update_operator" ON public.pulveriser_change_overs
  FOR UPDATE TO authenticated
  USING (
    factory_id IN (SELECT fn_user_factory_ids())
    AND fn_has_role(ARRAY['operator']::app_role[])
    AND status IN ('pending_verification', 'rejected')
  )
  WITH CHECK (
    factory_id IN (SELECT fn_user_factory_ids())
    AND status = 'pending_verification'
  );

DROP POLICY IF EXISTS "pco_update_stores" ON public.pulveriser_change_overs;
CREATE POLICY "pco_update_stores" ON public.pulveriser_change_overs
  FOR UPDATE TO authenticated
  USING (
    factory_id IN (SELECT fn_user_factory_ids())
    AND fn_has_role(ARRAY['stores']::app_role[])
    AND status = 'pending_verification'
    AND NOT not_required
  )
  WITH CHECK (
    factory_id IN (SELECT fn_user_factory_ids())
    AND status IN ('approved', 'rejected')
  );

-- ---------------------------------------------------------------------------
-- Grants (no DELETE for anyone)
-- ---------------------------------------------------------------------------
GRANT SELECT, INSERT, UPDATE ON public.pulveriser_change_overs TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.pulveriser_change_overs TO service_role;

-- =============================================================================
-- END OF MIGRATION 117
-- =============================================================================
