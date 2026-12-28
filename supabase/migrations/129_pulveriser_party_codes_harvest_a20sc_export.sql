-- =============================================================================
-- Migration 129 - Pulveriser job card "Party/CODE" dropdown: add
--   HARVEST, A20 SC, Export   (A-20/1)
--
-- The dropdown is sourced from vfd_parameters (machine_type = 'mill'). New
-- codes run with no oil dosing and no VFD standard yet (same as "Plain Lanxess"
-- / "Sulphur Powder"): oil_feed_std = 0. Set oil_feed_std / VFD values later
-- if any of them is dosed.
--
-- Also creates an exact-code Finished Goods stock item per code so that the FG
-- auto-posting on Lab OK finds it by exact code (otherwise "Export" would
-- name-match an unrelated "EXPORT Plain Bag ..." item).
-- Idempotent.
-- =============================================================================

INSERT INTO public.vfd_parameters
  (party_code, machine_type, classifier_vfd, feeder_vfd, oil_feed_std,
   oil_feed_min, oil_feed_max, pump_flow, mesh_size_200, mesh_size_300,
   rev_no, effective_date, sulphur_ratio)
SELECT v.code, 'mill', NULL, NULL, 0, NULL, NULL, NULL, NULL, '-', 0, CURRENT_DATE, NULL
  FROM (VALUES ('HARVEST'), ('A20 SC'), ('Export')) AS v(code)
 WHERE NOT EXISTS (
   SELECT 1 FROM public.vfd_parameters p
    WHERE p.party_code = v.code AND p.machine_type = 'mill'
 );

INSERT INTO public.stores_stock_items
  (factory_id, item_code, item_name, category, unit, is_active)
SELECT f.id, v.code, v.code || ' FG', 'finished_good', 'kg', TRUE
  FROM public.factories f
 CROSS JOIN (VALUES ('HARVEST'), ('A20 SC'), ('Export')) AS v(code)
 WHERE f.code = 'DBV_20_1'
   AND NOT EXISTS (
     SELECT 1 FROM public.stores_stock_items s
      WHERE s.factory_id = f.id AND s.category = 'finished_good' AND s.item_code = v.code
   );
