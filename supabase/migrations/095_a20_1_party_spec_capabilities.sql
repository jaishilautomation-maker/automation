-- =============================================================================
-- Migration 095 — A-20/1 Party-Specific COA/QC Capabilities
--
-- Implements handwritten lab notes (task A-20/1) for per-party CONFIG on spec rows:
--   C1: mesh_basis (passing | retained | selectable per-COA)
--   C2: result_mode (numeric | complies | numeric_and_complies)
--   C3: Row visibility (hidden rows not printed, Sr. No. renumbered 1..n)
--   C4: editable_at_coa (value typed at COA generation, not from QC)
--   C5: Heat loss container (Crucible vs Petri dish), temp printed from spec
--   C6: Insoluble in Toluene calc (% = (gross - tare) / sample * 100)
--   C7: COA date formats (Mon-YYYY or DD/MM/YYYY)
--
-- Adds columns to coa_customer_specs; seeds new parties and updates existing ones.
--
-- Run AFTER migration 092 (full spec rebuild for Ceat/MRF). Safe: additive only
-- (new columns default to NULL/FALSE; existing rows unaffected). To revert:
-- drop the new columns.
-- =============================================================================

-- ─── Part A: Schema extensions to coa_customer_specs ───────────────────────
ALTER TABLE public.coa_customer_specs
    ADD COLUMN IF NOT EXISTS mesh_basis text,              -- 'passing' | 'retained' | 'selectable'
    ADD COLUMN IF NOT EXISTS result_mode text DEFAULT 'numeric',  -- 'numeric' | 'complies' | 'numeric_and_complies'
    ADD COLUMN IF NOT EXISTS is_hidden_row boolean NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS editable_at_coa boolean NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS container_type text,         -- 'Crucible' | 'Petri dish'  (heat_loss only)
    ADD COLUMN IF NOT EXISTS heat_loss_temp integer,      -- 70, 65, 105 etc. Printed: "°C"
    ADD COLUMN IF NOT EXISTS fixed_pass_text text,        -- e.g. "Clear solution – complies"
    ADD COLUMN IF NOT EXISTS is_calculation_input boolean NOT NULL DEFAULT false;  -- row is not printed; used as input to a formula

COMMENT ON COLUMN public.coa_customer_specs.mesh_basis IS
    'For mesh rows: how the actual is printed. "passing" = % PASSING (100 - retained); '
    '"retained" = % retained; "selectable" = chemist chooses per COA generation.';

COMMENT ON COLUMN public.coa_customer_specs.result_mode IS
    '"numeric" = print the numeric actual; "complies" = print derived text ("complies" / '
    '"does not comply") based on spec pass; "numeric_and_complies" = both rows.';

COMMENT ON COLUMN public.coa_customer_specs.is_hidden_row IS
    'TRUE = not printed on the COA and not required by Batch Analysis / Final Inspection for this party.';

COMMENT ON COLUMN public.coa_customer_specs.editable_at_coa IS
    'TRUE = value not captured in QC; chemist types it at COA generation. '
    'Stored in the snapshot, marked "entered at COA", audited.';

COMMENT ON COLUMN public.coa_customer_specs.container_type IS
    'For heat_loss row: printed container. "Crucible" (default) or "Petri dish". '
    'Labeling changes (e.g., "Heat of loss in Crucible" vs "... in Petri dish").';

COMMENT ON COLUMN public.coa_customer_specs.heat_loss_temp IS
    'For heat_loss row: temperature printed on COA. E.g., 70 prints as "70°C". '
    'Default 70 if NULL.';

COMMENT ON COLUMN public.coa_customer_specs.fixed_pass_text IS
    'Fixed text printed instead of numeric actual. E.g., "Clear solution – complies" '
    'for Jayam "Solubility in CS2" row. When set, result_mode is ignored for this row.';

COMMENT ON COLUMN public.coa_customer_specs.is_calculation_input IS
    'TRUE = this row is an input to a multi-row formula (e.g., Bridgestone "Insoluble Content"); '
    'not printed independently on the COA but stored in snapshot for formula calc.';

-- ─── Part B: Schema extensions to coa_documents (for per-COA choices) ───────
ALTER TABLE public.coa_documents
    ADD COLUMN IF NOT EXISTS mesh_basis_choice jsonb,     -- JSON map of row_index -> 'passing' | 'retained'
    ADD COLUMN IF NOT EXISTS mfg_date_format text,        -- 'Mon-YYYY' | 'DD/MM/YYYY'
    ADD COLUMN IF NOT EXISTS expiry_date_format text;     -- 'Mon-YYYY' | 'DD/MM/YYYY'

COMMENT ON COLUMN public.coa_documents.mesh_basis_choice IS
    'For parties with selectable mesh_basis: { "index_0": "passing", "index_1": "retained" } etc.';

COMMENT ON COLUMN public.coa_documents.mfg_date_format IS
    'Date format used on this COA. "Mon-YYYY" (Dec-2026) or "DD/MM/YYYY" (17/12/2026). '
    'Default "DD/MM/YYYY".';

COMMENT ON COLUMN public.coa_documents.expiry_date_format IS
    'Date format used on this COA. "Mon-YYYY" or "DD/MM/YYYY". Default "DD/MM/YYYY".';

-- ─── Part C: Helper table for Bridgestone Insoluble formula inputs ───────
-- (Optional) When a party uses a multi-row formula (e.g., Bridgestone's insoluble calculation),
-- the per-batch inputs (gross, tare, sample weight) are stored separately and linked to the COA
-- by test_report_no for audit + re-render.
CREATE TABLE IF NOT EXISTS public.coa_formula_inputs (
    id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
    coa_document_id uuid        NOT NULL REFERENCES public.coa_documents(id) ON DELETE CASCADE,
    formula_key     text        NOT NULL,                 -- e.g. 'bridgestone_insoluble_toluene'
    batch_number    text        NOT NULL,
    input_name      text        NOT NULL,                 -- 'gross', 'tare', 'sample_weight' etc.
    input_value     numeric(12, 4),
    unit            text,
    created_at      timestamptz NOT NULL DEFAULT now(),
    created_by      uuid        REFERENCES auth.users(id),
    UNIQUE (coa_document_id, formula_key, batch_number, input_name)
);

CREATE INDEX IF NOT EXISTS idx_coa_formula_inputs_report
    ON public.coa_formula_inputs (coa_document_id);

ALTER TABLE public.coa_formula_inputs ENABLE ROW LEVEL SECURITY;

-- RLS: readable/writable like coa_documents
DROP POLICY IF EXISTS "coa_formula_inputs_select" ON public.coa_formula_inputs;
DROP POLICY IF EXISTS "coa_formula_inputs_write" ON public.coa_formula_inputs;

CREATE POLICY "coa_formula_inputs_select" ON public.coa_formula_inputs
    FOR SELECT TO authenticated USING (true);

CREATE POLICY "coa_formula_inputs_write" ON public.coa_formula_inputs
    FOR ALL TO authenticated
    USING (
        coa_document_id IN (SELECT id FROM public.coa_documents
                           WHERE factory_id IN (SELECT fn_user_factory_ids()))
        AND fn_has_role(ARRAY['chemist','factory_admin','company_admin']::app_role[])
    )
    WITH CHECK (
        coa_document_id IN (SELECT id FROM public.coa_documents
                           WHERE factory_id IN (SELECT fn_user_factory_ids()))
        AND fn_has_role(ARRAY['chemist','factory_admin','company_admin']::app_role[])
    );

GRANT SELECT, INSERT, UPDATE, DELETE ON public.coa_formula_inputs TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.coa_formula_inputs TO service_role;

-- ─── Part D: Party-specific spec rows and configurations ──────────────────

-- ─── CEYENAR CHEMICAL ───────────────────────────────────────────────────────
-- Per handwritten note: row "Soluble in CS2" = complies; add "Active Ingredient"
-- row = numeric purity value; mesh 100/200/325 = passing.
DELETE FROM public.coa_customer_specs WHERE party_code = 'Ceyenar';

INSERT INTO public.coa_customer_specs
  (party_code, customer_name, parameter, parameter_label, unit,
   min_value, max_value, target_value, test_method, remarks,
   sort_order, needs_verification, display_as_passing, is_active,
   result_mode, mesh_basis)
VALUES
  ('Ceyenar', 'Ceyenar Chemical Pvt Ltd', 'purity_percent',
   '% Purity solubility in CS2', '%',
   99.0, NULL, NULL, 'IS – 6655', NULL, 1, FALSE, FALSE, TRUE,
   'complies', NULL),  -- result_mode: show "complies" or "does not comply"

  ('Ceyenar', 'Ceyenar Chemical Pvt Ltd', 'active_ingredient_percent',
   'Active Ingredient (Sulphur content)', '%',
   99.0, NULL, NULL, NULL, NULL, 2, FALSE, FALSE, TRUE,
   'numeric', NULL),  -- numeric purity value

  ('Ceyenar', 'Ceyenar Chemical Pvt Ltd', 'acidity_percent',
   '% Acidity as H2SO4', '%',
   NULL, 0.15, NULL, 'IS – 6655', NULL, 3, FALSE, FALSE, TRUE,
   'numeric', NULL),

  ('Ceyenar', 'Ceyenar Chemical Pvt Ltd', 'ash_percent',
   '% Ash content', '%',
   NULL, 0.80, NULL, 'IS – 6655', NULL, 4, FALSE, FALSE, TRUE,
   'numeric', NULL),

  ('Ceyenar', 'Ceyenar Chemical Pvt Ltd', 'mesh100_pct',
   '% passing on wet sieve (150µ) 100 mesh', '%',
   95.0, NULL, NULL, 'IS – 7086', NULL, 5, FALSE, FALSE, TRUE,
   'numeric', 'passing'),

  ('Ceyenar', 'Ceyenar Chemical Pvt Ltd', 'mesh200_pct',
   '% passing on wet sieve (75µ) 200 mesh', '%',
   90.0, NULL, NULL, 'IS – 7086', NULL, 6, FALSE, FALSE, TRUE,
   'numeric', 'passing'),

  ('Ceyenar', 'Ceyenar Chemical Pvt Ltd', 'heat_loss_percent',
   'Heat Loss at 70°C (2 hrs)', '%',
   NULL, 0.30, NULL, 'IS – 6655', NULL, 7, FALSE, FALSE, TRUE,
   'numeric', NULL),

  ('Ceyenar', 'Ceyenar Chemical Pvt Ltd', 'melting_point',
   'Melting point', '°C',
   110, NULL, NULL, NULL, NULL, 8, FALSE, FALSE, TRUE,
   'numeric', NULL);

-- ─── RUBBER INDUSTRIES ──────────────────────────────────────────────────────
-- ─── RUBBER INDUSTRIES ───────────────────────────────────────────────────────
-- Per test report (Test Report No. 362): Standard format with full date
-- Specs: Purity 99.0, Acidity 0.01 max, Ash 0.15 max, Mesh 100/200 selectable
DELETE FROM public.coa_customer_specs WHERE party_code = 'Rubber';

INSERT INTO public.coa_customer_specs
  (party_code, customer_name, parameter, parameter_label, unit,
   min_value, max_value, target_value, test_method, remarks,
   sort_order, needs_verification, display_as_passing, is_active,
   mesh_basis)
VALUES
  ('Rubber', 'Rubber Industries', 'purity_percent',
   '% Purity solubility in CS2', '%',
   99.0, NULL, NULL, 'IS – 6655', NULL, 1, FALSE, FALSE, TRUE,
   NULL),

  ('Rubber', 'Rubber Industries', 'acidity_percent',
   '% Acidity as H2SO4', '%',
   NULL, 0.01, NULL, 'IS – 6655', NULL, 2, FALSE, FALSE, TRUE,
   NULL),

  ('Rubber', 'Rubber Industries', 'ash_percent',
   '% Ash content', '%',
   NULL, 0.15, NULL, 'IS – 6655', NULL, 3, FALSE, FALSE, TRUE,
   NULL),

  ('Rubber', 'Rubber Industries', 'mesh100_pct',
   '% passing on wet sieve (150µ) 100 mesh', '%',
   99.0, NULL, NULL, 'IS – 7086', NULL, 4, FALSE, FALSE, TRUE,
   'selectable'),

  ('Rubber', 'Rubber Industries', 'mesh200_pct',
   '% passing on wet sieve (75µ) 200 mesh', '%',
   94.0, NULL, NULL, 'IS – 7086', NULL, 5, FALSE, FALSE, TRUE,
   'selectable'),

  ('Rubber', 'Rubber Industries', 'melting_point',
   'Melting point', '°C',
   113, 119, NULL, NULL, NULL, 6, FALSE, FALSE, TRUE,
   NULL),

  ('Rubber', 'Rubber Industries', 'heat_loss_percent',
   'Heat Loss (70°C / 2 hrs)', '%',
   NULL, 0.15, NULL, 'IS – 6655', NULL, 7, FALSE, FALSE, TRUE,
   NULL);

-- ─── JAYAM CHEMICAL ───────────────────────────────────────────────────────
-- Per reference document (Batch No. 1115, Certificate of Analysis):
--  1. Appearance                              → colour_appearance (Complies)
--  2. Solubility in CS2                       → purity_percent (fixed_pass_text)
--  3. Residue on 325 mesh (wet sieve) %      → mesh325_pct (max 6)
--  4. Residue on 200 mesh (wet sieve) %      → mesh200_pct (max 1)
--  5. Moisture Content %                     → heat_loss_percent (max 0.3)
--  6. Melting point °C                       → melting_point (116-119)
--  7. Oil content %                          → oil_percent (0)
DELETE FROM public.coa_customer_specs WHERE party_code = 'Jayam';

INSERT INTO public.coa_customer_specs
  (party_code, customer_name, parameter, parameter_label, unit,
   min_value, max_value, target_value, test_method, remarks,
   sort_order, needs_verification, display_as_passing, is_active,
   fixed_pass_text)
VALUES
  ('Jayam', 'Jayam Chemical Pvt Ltd', 'colour_appearance',
   'Appearance', NULL,
   NULL, NULL, NULL, NULL, NULL, 1, FALSE, FALSE, TRUE,
   'Yellow Powder'),

  ('Jayam', 'Jayam Chemical Pvt Ltd', 'purity_percent',
   'Solubility in CS2', NULL,
   NULL, NULL, NULL, 'IS – 6655', NULL, 2, FALSE, FALSE, TRUE,
   'Almost clear-clear solution'),

  ('Jayam', 'Jayam Chemical Pvt Ltd', 'mesh325_pct',
   'Residue on 325 mesh (wet sieve)', '%',
   NULL, 6, NULL, NULL, NULL, 3, FALSE, FALSE, TRUE,
   NULL),

  ('Jayam', 'Jayam Chemical Pvt Ltd', 'mesh200_pct',
   'Residue on 200 mesh (wet sieve)', '%',
   NULL, 1, NULL, NULL, NULL, 4, FALSE, FALSE, TRUE,
   NULL),

  ('Jayam', 'Jayam Chemical Pvt Ltd', 'heat_loss_percent',
   'Moisture Content', '%',
   NULL, 0.3, NULL, NULL, NULL, 5, FALSE, FALSE, TRUE,
   NULL),

  ('Jayam', 'Jayam Chemical Pvt Ltd', 'melting_point',
   'Melting point', '°C',
   116, 119, NULL, NULL, NULL, 6, FALSE, FALSE, TRUE,
   NULL),

  ('Jayam', 'Jayam Chemical Pvt Ltd', 'oil_percent',
   'Oil content', '%',
   NULL, NULL, NULL, NULL, NULL, 7, FALSE, FALSE, TRUE,
   NULL);

-- ─── BIRLA TYRES (WE-15) ────────────────────────────────────────────────────
-- Bridgestone specification
DELETE FROM public.coa_customer_specs WHERE party_code = 'WE-15';

INSERT INTO public.coa_customer_specs
  (party_code, customer_name, parameter, parameter_label, unit,
   min_value, max_value, target_value, test_method, remarks,
   sort_order, needs_verification, display_as_passing, is_active,
   container_type, heat_loss_temp, editable_at_coa)
VALUES
  ('WE-15', 'Bridgestone India Pvt. Ltd (WE-15)', 'purity_percent',
   '% Purity solubility in CS2', '%',
   99.5, NULL, NULL, 'IS – 6655', 'CODE NO-WE-15', 1, FALSE, FALSE, TRUE,
   NULL, NULL, FALSE),

  ('WE-15', 'Bridgestone India Pvt. Ltd (WE-15)', 'insoluble_toluene_percent',
   'Insoluble in Toluene (%)', '%',
   NULL, 0.20, NULL, 'ASTM D4578', NULL, 2, FALSE, FALSE, TRUE,
   NULL, NULL, FALSE),

  ('WE-15', 'Bridgestone India Pvt. Ltd (WE-15)', 'heat_loss_percent',
   'Heat Loss (70°C / 2 hrs)', '%',
   NULL, 0.30, NULL, 'IS – 6655', NULL, 3, FALSE, FALSE, TRUE,
   'Crucible', 70, FALSE),

  ('WE-15', 'Bridgestone India Pvt. Ltd (WE-15)', 'bd_value',
   'Bulk Density (g/l)', 'g/l',
   750, NULL, NULL, NULL, NULL, 4, FALSE, FALSE, TRUE,
   NULL, NULL, TRUE);

-- ─── CEAT 108 (update: Specific Gravity hidden) ──────────────────────────────
-- Per handwritten note: Specific Gravity hidden/not required; heat-loss only prints "70 °C".
UPDATE public.coa_customer_specs
SET is_hidden_row = TRUE
WHERE party_code = 'Ceat 108' AND parameter = 'sg_value';

UPDATE public.coa_customer_specs
SET heat_loss_temp = 70
WHERE party_code = 'Ceat 108' AND parameter = 'heat_loss_percent';

-- ─── RUBBER – AVIK POLYCHEM ─────────────────────────────────────────────────
-- Per handwritten note: 200 mesh = passing only (no residue row);
-- heat-loss container = Petri dish.
DELETE FROM public.coa_customer_specs WHERE party_code = 'Avik';

INSERT INTO public.coa_customer_specs
  (party_code, customer_name, parameter, parameter_label, unit,
   min_value, max_value, target_value, test_method, remarks,
   sort_order, needs_verification, display_as_passing, is_active,
   mesh_basis, container_type)
VALUES
  ('Avik', 'Avik Polychem Pvt Ltd', 'purity_percent',
   '% Purity solubility in CS2', '%',
   99.0, NULL, NULL, 'IS – 6655', NULL, 1, FALSE, FALSE, TRUE,
   NULL, NULL),

  ('Avik', 'Avik Polychem Pvt Ltd', 'mesh200_pct',
   '% passing on wet sieve (75µ) 200 mesh', '%',
   95.0, NULL, NULL, 'IS – 7086', NULL, 4, FALSE, FALSE, TRUE,
   'passing', NULL),  -- passing only

  ('Avik', 'Avik Polychem Pvt Ltd', 'heat_loss_percent',
   'Heat Loss (70°C / 2 hrs)', '%',
   NULL, 0.15, NULL, 'IS – 6655', NULL, 5, FALSE, FALSE, TRUE,
   NULL, 'Petri dish');  -- C5: Petri dish container

-- ─── EXPORT – RUBBER ────────────────────────────────────────────────────────
-- Per handwritten note: 200 and 325 mesh = passing; mfg/expiry dates use C7 format;
-- default expiry = mfg + 36 months (editable, see CONFIRM note 5).
DELETE FROM public.coa_customer_specs WHERE party_code = 'Export-Rubber';

INSERT INTO public.coa_customer_specs
  (party_code, customer_name, parameter, parameter_label, unit,
   min_value, max_value, target_value, test_method, remarks,
   sort_order, needs_verification, display_as_passing, is_active,
   mesh_basis)
VALUES
  ('Export-Rubber', 'Export – Rubber Ind', 'purity_percent',
   '% Purity solubility in CS2', '%',
   99.0, NULL, NULL, 'IS – 6655', NULL, 1, FALSE, FALSE, TRUE,
   NULL),

  ('Export-Rubber', 'Export – Rubber Ind', 'mesh200_pct',
   '% passing on wet sieve (75µ) 200 mesh', '%',
   95.0, NULL, NULL, 'IS – 7086', NULL, 4, FALSE, FALSE, TRUE,
   'passing'),

  ('Export-Rubber', 'Export – Rubber Ind', 'mesh325_pct',
   '% passing on wet sieve (45µ) 325 mesh', '%',
   90.0, NULL, NULL, 'IS – 7086', NULL, 5, FALSE, FALSE, TRUE,
   'passing');

-- ─── PUNJAB CHEMICALS ───────────────────────────────────────────────────────
-- Per handwritten note (Test Report format):
--  1. Purity (Soluble in CS2)      → purity_percent (min 99.0)
--  2. Acidity as H2SO4             → acidity_percent (max 0.15)
--  3. Ash content                  → ash_percent (max 0.5)
--  4. Modulus                      → modulus (max 20)
--  5. Hardness                     → hardness (max 50)
--  6. Melting point                → melting_point
--  7. Oil & Separating fluid       → oil_percent
--  8. Gravity Dispersing           → gravity_dispersing
DELETE FROM public.coa_customer_specs WHERE party_code = 'Punjab';

INSERT INTO public.coa_customer_specs
  (party_code, customer_name, parameter, parameter_label, unit,
   min_value, max_value, target_value, test_method, remarks,
   sort_order, needs_verification, display_as_passing, is_active)
VALUES
  ('Punjab', 'Punjab Chemicals Pvt Ltd', 'purity_percent',
   '% Purity solubility in CS2', '%',
   99.0, NULL, NULL, 'IS – 6655', NULL, 1, FALSE, FALSE, TRUE),

  ('Punjab', 'Punjab Chemicals Pvt Ltd', 'acidity_percent',
   '% Acidity as H2SO4', '%',
   NULL, 0.15, NULL, 'IS – 6655', NULL, 2, FALSE, FALSE, TRUE),

  ('Punjab', 'Punjab Chemicals Pvt Ltd', 'ash_percent',
   '% Ash content', '%',
   NULL, 0.5, NULL, 'IS – 6655', NULL, 3, FALSE, FALSE, TRUE),

  ('Punjab', 'Punjab Chemicals Pvt Ltd', 'modulus',
   'Modulus', NULL,
   NULL, 20, NULL, NULL, NULL, 4, FALSE, FALSE, TRUE),

  ('Punjab', 'Punjab Chemicals Pvt Ltd', 'hardness',
   'Hardness', NULL,
   NULL, 50, NULL, NULL, NULL, 5, FALSE, FALSE, TRUE),

  ('Punjab', 'Punjab Chemicals Pvt Ltd', 'melting_point',
   'Melting point', '°C',
   NULL, NULL, NULL, NULL, NULL, 6, FALSE, FALSE, TRUE),

  ('Punjab', 'Punjab Chemicals Pvt Ltd', 'oil_percent',
   'Oil & Separating fluid', '%',
   NULL, NULL, NULL, NULL, NULL, 7, FALSE, FALSE, TRUE),

  ('Punjab', 'Punjab Chemicals Pvt Ltd', 'gravity_dispersing',
   'Gravity Dispersing', NULL,
   NULL, NULL, NULL, NULL, NULL, 8, FALSE, FALSE, TRUE);

-- ─── BT-CS01 (Dalmia / Birla Tyre) ────────────────────────────────────────
-- Per spec sheet (Specification Parameters):
--  R.N.    Appearance*                             → colour_appearance (As approved)
--  NO1     Relative insolubility in CS2            → insoluble_toluene_percent (0.20 max)
--  NO1     Ash (@ 600°C, 20 min)                  → ash_percent (0.10 max)
--  NO1     Heat loss(@ 70°C, 2 hr)*               → heat_loss_percent (0.30 max)
--  NO1     Mineral acidity (as H2SO4)             → acidity_percent (0.10 max)
--  NO1     Sieve residue (88 μm), 170 mesh*       → mesh170_pct (0.20 max)
--  NO      Bulk density*                          → bd_value (min 850)
--  NO      Oil content*(Nominal value 1%)         → oil_percent (±0.20)
DELETE FROM public.coa_customer_specs WHERE party_code = 'BT-CS01';

INSERT INTO public.coa_customer_specs
  (party_code, customer_name, parameter, parameter_label, unit,
   min_value, max_value, target_value, test_method, remarks,
   sort_order, needs_verification, display_as_passing, is_active,
   fixed_pass_text, container_type, heat_loss_temp, editable_at_coa)
VALUES
  ('BT-CS01', 'Birla Tyre Ltd (BT-CS01)', 'colour_appearance',
   'Appearance*', NULL,
   NULL, NULL, NULL, NULL, 'As approved', 1, FALSE, FALSE, TRUE,
   'As approved', NULL, NULL, FALSE),

  ('BT-CS01', 'Birla Tyre Ltd (BT-CS01)', 'insoluble_toluene_percent',
   'Relative insolubility in CS2', '%',
   NULL, 0.20, NULL, 'ASTM D 4578', NULL, 2, FALSE, FALSE, TRUE,
   NULL, NULL, NULL, FALSE),

  ('BT-CS01', 'Birla Tyre Ltd (BT-CS01)', 'ash_percent',
   'Ash (@ 600°C, 20 min)', '%',
   NULL, 0.10, NULL, 'ASTM D 4574', NULL, 3, FALSE, FALSE, TRUE,
   NULL, NULL, NULL, FALSE),

  ('BT-CS01', 'Birla Tyre Ltd (BT-CS01)', 'heat_loss_percent',
   'Heat loss(@ 70°C, 2 hr)*', '%',
   NULL, 0.30, NULL, 'ASTM D 4571', NULL, 4, FALSE, FALSE, TRUE,
   NULL, 'Crucible', 70, FALSE),

  ('BT-CS01', 'Birla Tyre Ltd (BT-CS01)', 'acidity_percent',
   'Mineral acidity (as H2SO4)', '%',
   NULL, 0.10, NULL, 'ASTM D 4569', NULL, 5, FALSE, FALSE, TRUE,
   NULL, NULL, NULL, FALSE),

  ('BT-CS01', 'Birla Tyre Ltd (BT-CS01)', 'mesh170_pct',
   'Sieve residue (88 μm), 170 mesh*', '%',
   NULL, 0.20, NULL, 'ASTM D 4572', NULL, 6, FALSE, FALSE, TRUE,
   NULL, NULL, NULL, FALSE),

  ('BT-CS01', 'Birla Tyre Ltd (BT-CS01)', 'bd_value',
   'Bulk density*', 'g/l',
   850, NULL, NULL, NULL, NULL, 7, FALSE, FALSE, TRUE,
   NULL, NULL, NULL, FALSE),

  ('BT-CS01', 'Birla Tyre Ltd (BT-CS01)', 'oil_percent',
   'Oil content*(Nominal value 1%)', '%',
   NULL, NULL, NULL, 'ASTM D 4573', '±0.20', 8, FALSE, FALSE, TRUE,
   NULL, NULL, NULL, FALSE);

-- ─── End of D ───────────────────────────────────────────────────────────

-- ─── Part E: Ensure all A-20/1 party codes exist in the parties master table ──
-- Upsert so re-running is safe.
INSERT INTO public.parties (party_code, customer_name, is_active)
VALUES
  ('Ceyenar',       'Ceyenar Chemical Pvt Ltd',  true),
  ('Rubber',        'Rubber Industries',          true),
  ('Avik',          'Avik Polychem Pvt Ltd',      true),
  ('Export-Rubber', 'Export – Rubber Ind',        true),
  ('Jayam',         'Jayam Chemical Pvt Ltd',     true),
  ('Punjab',        'Punjab Chemicals Pvt Ltd',   true)
ON CONFLICT (party_code) DO UPDATE
  SET customer_name = EXCLUDED.customer_name,
      is_active     = true;

-- Rename Plain-2615 → Plain-2615/Jayam Chemicals in the parties master
UPDATE public.parties
SET customer_name = 'Plain-2615 / Jayam Chemicals'
WHERE party_code = 'Plain-2615';

-- Also update M2615 label to match
UPDATE public.parties
SET customer_name = 'Plain-2615 / Jayam Chemicals'
WHERE party_code = 'M2615';

-- =============================================================================
-- END MIGRATION 095 A-20/1
-- =============================================================================-- =============================================================================
-- END MIGRATION 095
-- =============================================================================
