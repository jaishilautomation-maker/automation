-- =============================================================================
-- Migration 111 (A-20/1): add the Sri Lanka ship-to address for Ceat 108
--
-- Shown in the "Ship to" dropdown on the Generate COA tab for party Ceat 108.
-- Idempotent (updates the address if the label already exists).
-- =============================================================================
INSERT INTO public.party_ship_to_addresses (party_code, label, address, sort_order)
VALUES (
  'Ceat 108',
  'Associated Ceat (Pvt) Ltd, Sri Lanka',
  E'ASSOCIATED CEAT (PVT) LTD.\nP.O BOX 52,NUNGAMUGODA ,KELANIYA,\nSRI LANKA.',
  (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM public.party_ship_to_addresses WHERE party_code = 'Ceat 108')
)
ON CONFLICT (party_code, label) DO UPDATE
  SET address = EXCLUDED.address, is_active = TRUE;
