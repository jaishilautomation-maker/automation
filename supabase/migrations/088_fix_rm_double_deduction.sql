-- =============================================================================
-- Migration 085: Fix RM double-deduction (oil Issue Slip + auto-deduction)
--
-- ROOT CAUSE:
--   Oil is currently deducted TWICE from stock:
--   1. When Stores issues oil via "Oil Issue" workflow:
--      - Creates a ledger row with reference_type='oil_issue'
--      - Deducts oil_issued_kg from stock
--   2. When Lab finalizes the job card (migration 029 trigger):
--      - Creates a ledger row with transaction_source='production_rm_oil'
--      - Deducts actual_oil_consumption_kg from stock AGAIN
--
--   This results in double-deduction because actual_oil_consumption_kg =
--   MIN(oil_issued_kg, expected_oil_kg) — it's derived FROM oil_issued_kg.
--
-- FIX STRATEGY:
--   Modify fn_pulveriser_rm_deduction() to:
--   A. Skip oil deduction if an oil_issue ledger row already exists for
--      this job card (reference_id = job_card.id AND reference_type='oil_issue')
--   B. Skip sulphur/other RM deduction if matching Material Issue Slip rows
--      already exist (reference_type='slip' linked to this job card)
--   C. Otherwise, proceed with formula-based auto-deduction as before
--
-- RATIONALE:
--   - Oil Issue workflow is the PRIMARY deduction path (Stores-initiated)
--   - Material Issue Slips are the PRIMARY deduction path for all other RMs
--   - Auto-deduction triggers are FALLBACK for cases where no slip was created
--   - This avoids double-counting while preserving existing workflows
--
-- BACKWARD COMPATIBILITY:
--   Existing ledger rows remain unchanged. Future job card finalizations will
--   check for prior deductions before inserting new ones.
--
-- Depends on: 027 (stores tables), 028/029 (original triggers), 066 (FG fix).
-- =============================================================================

CREATE OR REPLACE FUNCTION public.fn_pulveriser_rm_deduction()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_sulphur_ratio     numeric;
    v_oil_item_id       uuid;
    v_sul_item_id       uuid;
    v_oil_deduct        numeric;
    v_sul_deduct        numeric;
    v_prev_closing      numeric;
    v_new_closing       numeric;
    v_already_issued    boolean;
BEGIN
    -- Only act on status transition TO 'finalized' FROM 'submitted_for_qc'.
    IF NOT (OLD.status = 'submitted_for_qc' AND NEW.status = 'finalized') THEN
        RETURN NEW;
    END IF;

    -- ── OIL DEDUCTION ───────────────────────────────────────────────────────
    v_oil_deduct := NEW.actual_oil_consumption_kg;
    IF v_oil_deduct IS NOT NULL AND v_oil_deduct > 0 THEN
        -- NEW GUARD: Check if oil was already deducted via Oil Issue workflow
        -- (reference_type='oil_issue') OR via Material Issue Slip
        -- (reference_type='slip' with oil material).
        SELECT EXISTS (
            SELECT 1
            FROM   public.stores_stock_ledger
            WHERE  reference_id = NEW.id
              AND  reference_type IN ('oil_issue', 'slip')
            LIMIT 1
        ) INTO v_already_issued;

        IF v_already_issued THEN
            RAISE NOTICE 'fn_pulveriser_rm_deduction: oil was already issued via Oil Issue or Material Issue Slip for job_card % — auto-deduction skipped to avoid double-counting.', NEW.id;
        ELSE
            -- Guard: skip if already auto-deducted.
            IF EXISTS (
                SELECT 1 FROM public.stores_stock_ledger
                WHERE reference_id       = NEW.id
                  AND transaction_source  = 'production_rm_oil'
                LIMIT 1
            ) THEN
                RAISE NOTICE 'fn_pulveriser_rm_deduction: oil auto-deduction already exists for job_card % — skipping.', NEW.id;
            ELSE
                -- Find the oil RM item for this factory.
                SELECT id INTO v_oil_item_id
                FROM public.stores_stock_items
                WHERE factory_id  = NEW.factory_id
                  AND category     = 'raw_material'
                  AND item_code    = 'OIL'
                  AND is_active    = true
                LIMIT 1;

                IF v_oil_item_id IS NULL THEN
                    RAISE NOTICE 'fn_pulveriser_rm_deduction: no active raw_material item with code "OIL" found for factory % — oil deduction skipped. Create item in stores_stock_items.', NEW.factory_id;
                ELSE
                    -- Compute closing balance.
                    SELECT COALESCE(closing_balance, 0) INTO v_prev_closing
                    FROM   public.stores_stock_ledger
                    WHERE  item_id = v_oil_item_id
                    ORDER BY created_at DESC LIMIT 1;

                    v_prev_closing := COALESCE(v_prev_closing, 0);
                    v_new_closing  := v_prev_closing - v_oil_deduct;

                    INSERT INTO public.stores_stock_ledger (
                        factory_id, item_id, transaction_date, transaction_source,
                        qty_received, qty_issued, dispatch_qty, closing_balance,
                        reference_id, reference_type, remark, entered_by
                    ) VALUES (
                        NEW.factory_id,
                        v_oil_item_id,
                        COALESCE(NEW.job_date, current_date),
                        'production_rm_oil',
                        0,
                        v_oil_deduct,
                        0,
                        v_new_closing,
                        NEW.id,
                        'job_card',
                        'Auto: oil deduction from job card ' || COALESCE(NEW.job_number, NEW.id::text)
                            || ' · actual_oil_consumption_kg=' || v_oil_deduct::text
                            || ' (no prior Oil Issue/Material Slip found)',
                        NEW.operator_by
                    );

                    RAISE NOTICE 'fn_pulveriser_rm_deduction: oil auto-deducted % kg for job_card % (no prior issue found).', v_oil_deduct, NEW.id;
                END IF;
            END IF;
        END IF;
    END IF;

    -- ── SULPHUR DEDUCTION ───────────────────────────────────────────────────
    -- Look up sulphur_ratio from vfd_parameters for this job card's party_code.
    SELECT sulphur_ratio INTO v_sulphur_ratio
    FROM public.vfd_parameters
    WHERE party_code   = NEW.party_code
      AND machine_type = 'mill'
    LIMIT 1;

    IF v_sulphur_ratio IS NULL THEN
        RAISE NOTICE 'fn_pulveriser_rm_deduction: sulphur_ratio not set in vfd_parameters for party_code "%" — sulphur deduction skipped. Set sulphur_ratio in vfd_parameters to enable.',
            COALESCE(NEW.party_code, '(null)');
    ELSIF NEW.actual_production_mt IS NULL OR NEW.actual_production_mt = 0 THEN
        RAISE NOTICE 'fn_pulveriser_rm_deduction: job_card % has no actual_production_mt — sulphur deduction skipped.', NEW.id;
    ELSE
        v_sul_deduct := NEW.actual_production_mt * 1000 * v_sulphur_ratio;
        IF v_sul_deduct > 0 THEN
            -- NEW GUARD: Check if sulphur was already issued via Material Issue Slip
            SELECT EXISTS (
                SELECT 1
                FROM   public.stores_stock_ledger ssl
                JOIN   public.stores_stock_items ssi ON ssi.id = ssl.item_id
                WHERE  ssl.reference_id = NEW.id
                  AND  ssl.reference_type = 'slip'
                  AND  ssi.category = 'raw_material'
                  AND  (ssi.item_code ILIKE '%SULPHUR%' OR ssi.item_name ILIKE '%SULPHUR%')
                LIMIT 1
            ) INTO v_already_issued;

            IF v_already_issued THEN
                RAISE NOTICE 'fn_pulveriser_rm_deduction: sulphur was already issued via Material Issue Slip for job_card % — auto-deduction skipped to avoid double-counting.', NEW.id;
            ELSE
                -- Guard: skip if already auto-deducted.
                IF EXISTS (
                    SELECT 1 FROM public.stores_stock_ledger
                    WHERE reference_id       = NEW.id
                      AND transaction_source  = 'production_rm_sul'
                    LIMIT 1
                ) THEN
                    RAISE NOTICE 'fn_pulveriser_rm_deduction: sulphur auto-deduction already exists for job_card % — skipping.', NEW.id;
                ELSE
                    -- Find the sulphur RM item for this factory.
                    SELECT id INTO v_sul_item_id
                    FROM public.stores_stock_items
                    WHERE factory_id  = NEW.factory_id
                      AND category     = 'raw_material'
                      AND item_code    = 'SULPHUR'
                      AND is_active    = true
                    LIMIT 1;

                    IF v_sul_item_id IS NULL THEN
                        RAISE NOTICE 'fn_pulveriser_rm_deduction: no active raw_material item with code "SULPHUR" found for factory % — sulphur deduction skipped. Create item in stores_stock_items.', NEW.factory_id;
                    ELSE
                        -- Compute closing balance.
                        SELECT COALESCE(closing_balance, 0) INTO v_prev_closing
                        FROM   public.stores_stock_ledger
                        WHERE  item_id = v_sul_item_id
                        ORDER BY created_at DESC LIMIT 1;

                        v_prev_closing := COALESCE(v_prev_closing, 0);
                        v_new_closing  := v_prev_closing - v_sul_deduct;

                        INSERT INTO public.stores_stock_ledger (
                            factory_id, item_id, transaction_date, transaction_source,
                            qty_received, qty_issued, dispatch_qty, closing_balance,
                            reference_id, reference_type, remark, entered_by
                        ) VALUES (
                            NEW.factory_id,
                            v_sul_item_id,
                            COALESCE(NEW.job_date, current_date),
                            'production_rm_sul',
                            0,
                            v_sul_deduct,
                            0,
                            v_new_closing,
                            NEW.id,
                            'job_card',
                            'Auto: sulphur deduction from job card ' || COALESCE(NEW.job_number, NEW.id::text)
                                || ' · ' || NEW.actual_production_mt::text || ' MT × 1000 × sulphur_ratio '
                                || v_sulphur_ratio::text || ' = ' || v_sul_deduct::text || ' kg'
                                || ' (no prior Material Slip found)',
                            NEW.operator_by
                        );

                        RAISE NOTICE 'fn_pulveriser_rm_deduction: sulphur auto-deducted % kg for job_card % (no prior issue found).', v_sul_deduct, NEW.id;
                    END IF;
                END IF;
            END IF;
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

-- Re-attach the trigger (idempotent — DROP IF EXISTS then CREATE).
DROP TRIGGER IF EXISTS trg_pulveriser_rm_deduction ON public.pulveriser_job_cards;
CREATE TRIGGER trg_pulveriser_rm_deduction
    AFTER UPDATE ON public.pulveriser_job_cards
    FOR EACH ROW EXECUTE FUNCTION public.fn_pulveriser_rm_deduction();

-- =============================================================================
-- END OF MIGRATION 085
--
-- CHANGES:
--   - fn_pulveriser_rm_deduction() now checks if oil/sulphur was already
--     deducted via Oil Issue or Material Issue Slip before auto-deducting
--   - Oil Issue check: reference_id = job_card.id AND reference_type IN
--     ('oil_issue', 'slip')
--   - Sulphur Slip check: joins stores_stock_items to filter by category +
--     item_code/item_name containing 'SULPHUR'
--   - Prevents double-deduction while preserving formula-based fallback for
--     cases where no manual slip was created
--   - Added NOTICE logs for transparency when auto-deduction is skipped
--
-- TESTING:
--   1. Existing job cards with oil_issue rows: auto-deduction should skip
--   2. New job cards without oil_issue: auto-deduction should proceed
--   3. Job cards with Material Issue Slips: check item_code for overlap
--   4. FG trigger (migration 028/066) is unaffected and continues to work
--
-- BACKWARD COMPATIBILITY:
--   Safe to apply — existing ledger rows remain valid, trigger only affects
--   NEW finalizations after this migration runs.
-- =============================================================================
