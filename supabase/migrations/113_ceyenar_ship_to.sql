-- =============================================================================
-- Migration 113 (A-20/1): Ceyenar ship-to address for the Generate COA dropdown
-- (as on Test Report No. 202). Idempotent.
-- =============================================================================
INSERT INTO public.party_ship_to_addresses (party_code, label, address, sort_order)
VALUES (
  'Ceyenar',
  'Kottayam',
  E'CEYENAR CHEMICAL PVT LTD\nP.B.NO.233 ANNANKUNNU ROAD\nKOTTAYAM-686001',
  (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM public.party_ship_to_addresses WHERE party_code = 'Ceyenar')
)
ON CONFLICT (party_code, label) DO UPDATE
  SET address = EXCLUDED.address, is_active = TRUE;
