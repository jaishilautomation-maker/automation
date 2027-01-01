-- =============================================================================
-- A-20 Migration 055: UPL joins the Sulphur SC calculation flow
--
-- 1. SULPHUR_SC_UPL used the approval flow: the chemist only approved Phase A
--    and the operator got the fixed 677 kg Phase B recipe scaled by batch
--    size. The chemist's Sulphur Content % never changed Phase B.
--    Now it works like Sulphur SC:
--      operator Phase A -> chemist enters Sulphur Content % (and target %)
--      -> Phase B calculated -> operator Phase B -> submitted.
--    Phase B formula (lib/job-card/phase-b-calc.ts):
--      sulphur_kg   = Phase A slurry x content% / 100
--      final_weight = sulphur_kg / (target% / 100)
--      Proxel, Kelzan, SAG = their % of the 677 kg template x final_weight
--      Water        = final_weight - Phase A - the other Phase B items
--    default_target_pct is NULL: the UPL target is not stated on the job card,
--    so the chemist types it (and the measured Sulphur Content %) manually.
--    Set it once known:
--      UPDATE job_card_phase_config SET default_target_pct = <x>
--       WHERE job_card_product_code = 'SULPHUR_SC_UPL';
--
-- 2. Existing UPL cards in approval statuses are moved onto the calculation
--    flow the same way migration 041 did for Sulphur SC:
--      phase_a_pending, phase_a_approved   -> phase_a_submitted (chemist calculates)
--      phase_a_rejected                    -> draft
--      phase_b_pending, phase_b_rejected,
--      completed                           -> submitted (closed, legacy edit)
--
-- (Exact Sulphur SC Phase B template values are set in migration 056.)
--
-- Idempotent.
-- =============================================================================
BEGIN;

INSERT INTO public.job_card_phase_config
    (job_card_product_code, qc_product_code, active_ingredient, qc_phase_a_test_key,
     default_target_pct, is_active, notes)
VALUES
    ('SULPHUR_SC_UPL', 'SULPHUR_SC_UPL', 'Sulphur', 'sulphur_content', NULL, true,
     'Sulphur SC UPL Grade job card. Target % entered by the chemist (not on the job card).')
ON CONFLICT (job_card_product_code) DO UPDATE
    SET is_active = true,
        qc_product_code = EXCLUDED.qc_product_code,
        active_ingredient = EXCLUDED.active_ingredient,
        qc_phase_a_test_key = EXCLUDED.qc_phase_a_test_key;

UPDATE public.production_job_cards c
   SET status = CASE c.status
                  WHEN 'phase_a_pending'  THEN 'phase_a_submitted'
                  WHEN 'phase_a_approved' THEN 'phase_a_submitted'
                  WHEN 'phase_a_rejected' THEN 'draft'
                  ELSE 'submitted'
                END
  FROM public.products p
 WHERE c.product_id = p.id
   AND p.code = 'SULPHUR_SC_UPL'
   AND c.status IN ('phase_a_pending', 'phase_a_approved', 'phase_a_rejected',
                    'phase_b_pending', 'phase_b_rejected', 'completed');

COMMIT;

NOTIFY pgrst, 'reload schema';

-- Verify:
-- SELECT * FROM job_card_phase_config ORDER BY 1;
-- SELECT p.code, c.status, count(*) FROM production_job_cards c
--   JOIN products p ON p.id = c.product_id WHERE p.code = 'SULPHUR_SC_UPL' GROUP BY 1, 2;
