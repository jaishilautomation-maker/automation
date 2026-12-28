-- =============================================================================
-- Migration 131 - Ship-to additions / typo fixes and wording corrections
--   1. WE-15 ship-to: Pithampur (Dhar, Madhya Pradesh) + Chakan (Pune).
--   2. Typos: "GUJRATH" -> "GUJARAT", "SYNERGETIES" -> "SYNERGETICS",
--      "17O4" -> "1704"; repeated spaces collapsed in every ship-to.
--   3. CEAT R5299 Halol address tidied (same words, consistent case).
--   4. Wording: "Active Ingradient" -> "Active Ingredient";
--      Bridgestone "H2 SO4  (%)" -> "H2SO4) (%)".
-- Idempotent.
-- =============================================================================

-- 1. WE-15 ship-to ----------------------------------------------------------
INSERT INTO public.party_ship_to_addresses (party_code, label, address, sort_order)
VALUES
  ('WE-15', 'Pithampur (Madhya Pradesh)',
   E'M/s. Bridgestone India Pvt. Ltd.\nPlot No. 12, Kheda Growth Centre, Pithampur,\nPost Sagore-454 774 Dist. Dhar, Madhya Pradesh', 1),
  ('WE-15', 'Chakan (Pune)',
   E'M/s. Bridgestone India Pvt. Ltd.\nPlot No. A/43 Chakan Industrial Area,\nPhase ' || chr(8211) || E'II, Post-Khalumbre, Dist- Pune -410 501', 2)
ON CONFLICT (party_code, label) DO UPDATE
SET address = EXCLUDED.address, is_active = TRUE;

-- 2. Typos --------------------------------------------------------------------
UPDATE public.party_ship_to_addresses
   SET address = replace(address, 'GUJRATH', 'GUJARAT')
 WHERE address LIKE '%GUJRATH%';
UPDATE public.party_ship_to_addresses
   SET address = replace(address, 'SYNERGETIES', 'SYNERGETICS')
 WHERE address LIKE '%SYNERGETIES%';
UPDATE public.party_ship_to_addresses
   SET address = replace(address, '17O4', '1704')
 WHERE address LIKE '%17O4%';

-- 3. CEAT R5299 Halol (same words, consistent capitals, correct state spelling)
UPDATE public.party_ship_to_addresses
   SET address = E'RADIAL PLANT\nCEAT LTD. HALOL\nAT GET MUWALA, PO CHANDRAPURA,\nTAL. HALOL, DIST. PANCHMAHAL,\nGUJARAT 389350'
 WHERE party_code = 'Ceat R5299' AND label = 'Halol (Gujarat)';

-- repeated spaces (CEAT R5299 Bhandup, Kremoint ...)
UPDATE public.party_ship_to_addresses
   SET address = regexp_replace(address, ' {2,}', ' ', 'g')
 WHERE address ~ ' {2,}';
UPDATE public.party_ship_to_addresses
   SET label = regexp_replace(label, ' {2,}', ' ', 'g')
 WHERE label ~ ' {2,}';

-- 4. Wording ------------------------------------------------------------------
UPDATE public.coa_customer_specs
   SET parameter_label = replace(parameter_label, 'Ingradient', 'Ingredient')
 WHERE parameter_label LIKE '%Ingradient%';
UPDATE public.qc_test_definitions
   SET label = replace(label, 'Ingradient', 'Ingredient')
 WHERE label LIKE '%Ingradient%';
UPDATE public.coa_customer_specs
   SET parameter_label = 'Free Acid Content (as H2SO4) (%)'
 WHERE party_code IN ('WE-10', 'WE-15') AND parameter = 'free_acid_percent';
