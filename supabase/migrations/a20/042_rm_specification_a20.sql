-- =============================================================================
-- A-20 Migration 042: Raw Material Specification (RM-SPEC-01, effective 01-10-2026)
--
-- Run on the Factory A-20 Supabase project, AFTER 041.
--
-- Source: "Raw material specification A20 DT 1-10-2026" (20 materials).
--
--   1. materials          + spec header columns (spec no, storage, shelf life,
--                           formula, molecular weight, CAS, effective date,
--                           revision) and is_a20_rm (shows in RM Receipt / RM QC).
--   2. rm_qc_specs        NEW. One row per material parameter with its limit
--                           (min / max / text / expected value). The RM QC page
--                           shows the limit and a pass/fail badge from it.
--   3. materials          5 existing RM materials keep their code and are renamed
--                           to the document name; 15 new materials are added.
--   4. qc_test_definitions
--        new materials : COA, lot, appearance, then the parameters of the
--                        document (heat loss / LOD @105 C, wet sieve, pH,
--                        density, viscosity, solubility ...), photo.
--        existing ones : keep every field they have. Only the parameters the
--                        document asks for and that were missing are added
--                        (Zinc content, Calcium content, wet sieve, pH ...).
--                        The old DRY sieve fields (Zinc Oxide, Tebuconazole,
--                        Boric Acid) are switched off (is_active = false, saved
--                        values stay) because the document specifies WET sieve.
--
-- Assay results with no confirmed SOP formula (Zinc content, Calcium content)
-- are direct-entry fields. Nothing is invented.
-- Idempotent. Rows are never deleted.
-- =============================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. materials: spec header + A-20 RM flag
-- ---------------------------------------------------------------------------
ALTER TABLE public.materials
    ADD COLUMN IF NOT EXISTS is_a20_rm           boolean NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS spec_no             text,
    ADD COLUMN IF NOT EXISTS storage_condition   text,
    ADD COLUMN IF NOT EXISTS shelf_life_months   smallint,
    ADD COLUMN IF NOT EXISTS molecular_formula   text,
    ADD COLUMN IF NOT EXISTS molecular_weight    text,
    ADD COLUMN IF NOT EXISTS cas_no              text,
    ADD COLUMN IF NOT EXISTS spec_effective_date date,
    ADD COLUMN IF NOT EXISTS spec_revision       text;

-- ---------------------------------------------------------------------------
-- 2. rm_qc_specs
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.rm_qc_specs (
    id                 uuid     PRIMARY KEY DEFAULT gen_random_uuid(),
    material_id        uuid     NOT NULL REFERENCES public.materials(id) ON DELETE CASCADE,
    test_key           text     NOT NULL,          -- qc_test_definitions.test_key
    parameter_label    text     NOT NULL,          -- as written in the specification
    unit               text,
    min_value          numeric,
    max_value          numeric,
    spec_text          text     NOT NULL,          -- the limit as printed, e.g. "Min: 80"
    expected_value     text,                       -- for select fields: the passing option
    sort_order         smallint NOT NULL DEFAULT 0,
    needs_verification boolean  NOT NULL DEFAULT false,
    is_active          boolean  NOT NULL DEFAULT true,
    UNIQUE (material_id, test_key)
);

ALTER TABLE public.rm_qc_specs ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "rm_qc_specs_select" ON public.rm_qc_specs;
CREATE POLICY "rm_qc_specs_select" ON public.rm_qc_specs FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS "rm_qc_specs_write" ON public.rm_qc_specs;
CREATE POLICY "rm_qc_specs_write" ON public.rm_qc_specs FOR ALL TO authenticated
    USING     (fn_has_role(ARRAY['company_admin','factory_admin']::app_role[]))
    WITH CHECK(fn_has_role(ARRAY['company_admin','factory_admin']::app_role[]));
GRANT SELECT, INSERT, UPDATE ON public.rm_qc_specs TO authenticated;
GRANT SELECT ON public.rm_qc_specs TO service_role;

-- ---------------------------------------------------------------------------
-- 3. Helpers (session-local)
-- ---------------------------------------------------------------------------

-- Add or refresh one QC field on a material.
--   p_after NULL  -> appended at the end
--   p_after <key> -> inserted directly after that field (later fields shift down)
CREATE OR REPLACE FUNCTION pg_temp.put(
    p_code text, p_key text, p_label text, p_unit text, p_type text,
    p_options jsonb DEFAULT NULL, p_formula text DEFAULT NULL,
    p_after text DEFAULT NULL, p_section text DEFAULT NULL
) RETURNS text LANGUAGE plpgsql AS $f$
DECLARE
    mid uuid;
    s   int;
BEGIN
    SELECT id INTO mid FROM public.materials WHERE code = p_code;
    IF mid IS NULL THEN RAISE EXCEPTION '042: material % not found', p_code; END IF;

    IF EXISTS (SELECT 1 FROM public.qc_test_definitions
                WHERE material_id = mid AND phase::text = 'none' AND test_key = p_key) THEN
        UPDATE public.qc_test_definitions
           SET label = p_label, unit = p_unit, input_type = p_type, options = p_options,
               formula = p_formula, is_calculated = (p_formula IS NOT NULL),
               section_label = coalesce(p_section, section_label), is_active = true
         WHERE material_id = mid AND phase::text = 'none' AND test_key = p_key;
        RETURN p_key;
    END IF;

    IF p_after IS NOT NULL THEN
        SELECT sort_order + 1 INTO s FROM public.qc_test_definitions
         WHERE material_id = mid AND phase::text = 'none' AND test_key = p_after;
    END IF;
    IF s IS NULL THEN
        SELECT coalesce(max(sort_order), 0) + 10 INTO s FROM public.qc_test_definitions
         WHERE material_id = mid AND phase::text = 'none';
    ELSE
        UPDATE public.qc_test_definitions SET sort_order = sort_order + 1
         WHERE material_id = mid AND phase::text = 'none' AND sort_order >= s;
    END IF;

    INSERT INTO public.qc_test_definitions
        (material_id, phase, test_key, label, unit, input_type, options, formula,
         is_calculated, sort_order, section_label, is_active)
    VALUES
        (mid, 'none', p_key, p_label, p_unit, p_type, p_options, p_formula,
         (p_formula IS NOT NULL), s, p_section, true);
    RETURN p_key;
END $f$;

-- Heat loss / LOD @ 105 C 2 HRS (crucible method, same keys as migration 028).
CREATE OR REPLACE FUNCTION pg_temp.put_hl(p_code text) RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
    PERFORM pg_temp.put(p_code, 'heat_loss_temp',     'LOD — Temperature used', '°C', 'select', '["105"]'::jsonb, NULL, NULL, 'Heat Loss');
    PERFORM pg_temp.put(p_code, 'heat_loss_crucible', 'Empty crucible weight (E)', 'g', 'number', NULL, NULL, NULL, 'Heat Loss');
    PERFORM pg_temp.put(p_code, 'heat_loss_m_before', 'Weight of sample taken (W)', 'g', 'number', NULL, NULL, NULL, 'Heat Loss');
    PERFORM pg_temp.put(p_code, 'heat_loss_w2',       'Crucible + residue after heating (W2)', 'g', 'number', NULL, NULL, NULL, 'Heat Loss');
    PERFORM pg_temp.put(p_code, 'heat_loss_percent',  'LOD @105°C 2HRS (Heat Loss)', '%', 'number', NULL,
        '((heat_loss_m_before - (heat_loss_w2 - heat_loss_crucible)) / heat_loss_m_before) * 100', NULL, 'Heat Loss');
END $f$;

-- Wet sieve block. mode 'retention' = residue / sample x 100 (spec "Retention ... Max");
--                  mode 'passing'   = 100 - retention        (spec "% Passing ... Min").
-- Returns the key of the last field so the next block can follow it.
CREATE OR REPLACE FUNCTION pg_temp.put_ws(p_code text, p_mesh int, p_mode text, p_after text DEFAULT NULL)
RETURNS text LANGUAGE plpgsql AS $f$
DECLARE
    k  text := 'wet_sieve' || p_mesh;
    sec text := 'Wet Sieve #' || p_mesh;
    a  text;
BEGIN
    a := pg_temp.put(p_code, k || '_sample',  'Wet Sieve #' || p_mesh || ' — Sample weight',  'g', 'number', NULL, NULL, p_after, sec);
    a := pg_temp.put(p_code, k || '_residue', 'Wet Sieve #' || p_mesh || ' — Residue weight', 'g', 'number', NULL, NULL, a, sec);
    IF p_mode = 'retention' THEN
        a := pg_temp.put(p_code, k || '_result', 'Retention on wet sieve #' || p_mesh || ' mesh', '%', 'number', NULL,
                         '100 * ' || k || '_residue / ' || k || '_sample', a, sec);
    ELSE
        a := pg_temp.put(p_code, k || '_result', '% Passing in wet sieve #' || p_mesh || ' mesh', '%', 'number', NULL,
                         '100 * (1 - ' || k || '_residue / ' || k || '_sample)', a, sec);
    END IF;
    RETURN a;
END $f$;

-- One specification row.
CREATE OR REPLACE FUNCTION pg_temp.spec(
    p_code text, p_key text, p_label text, p_unit text,
    p_min numeric, p_max numeric, p_text text, p_expected text, p_sort int
) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE mid uuid;
BEGIN
    SELECT id INTO mid FROM public.materials WHERE code = p_code;
    IF mid IS NULL THEN RAISE EXCEPTION '042: material % not found', p_code; END IF;
    INSERT INTO public.rm_qc_specs
        (material_id, test_key, parameter_label, unit, min_value, max_value, spec_text, expected_value, sort_order, is_active)
    VALUES (mid, p_key, p_label, p_unit, p_min, p_max, p_text, p_expected, p_sort, true)
    ON CONFLICT (material_id, test_key) DO UPDATE
       SET parameter_label = EXCLUDED.parameter_label, unit = EXCLUDED.unit,
           min_value = EXCLUDED.min_value, max_value = EXCLUDED.max_value,
           spec_text = EXCLUDED.spec_text, expected_value = EXCLUDED.expected_value,
           sort_order = EXCLUDED.sort_order, is_active = true;
END $f$;

-- Common start (COA, lot, appearance) and end (photo) of a new material's form.
CREATE OR REPLACE FUNCTION pg_temp.put_head(p_code text) RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
    PERFORM pg_temp.put(p_code, 'coa_received', 'Is COA Received?', NULL, 'select', '["Yes","No","Other"]'::jsonb, NULL, NULL, 'General');
    PERFORM pg_temp.put(p_code, 'lot_number',   'Lot Number',       NULL, 'text',   NULL, NULL, NULL, 'General');
    PERFORM pg_temp.put(p_code, 'appearance',   'Appearance',       NULL, 'text',   NULL, NULL, NULL, 'Appearance');
END $f$;

CREATE OR REPLACE FUNCTION pg_temp.put_photo(p_code text) RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
    PERFORM pg_temp.put(p_code, 'rm_photo', 'Sample Photo', NULL, 'photo', NULL, NULL, NULL, 'Photo');
END $f$;

-- ---------------------------------------------------------------------------
-- 4. Materials (20) with the specification header
-- ---------------------------------------------------------------------------
INSERT INTO public.materials
    (code, name, is_active, is_a20_rm, spec_no, storage_condition, shelf_life_months,
     molecular_formula, molecular_weight, cas_no, spec_effective_date, spec_revision)
VALUES
 ('ZINC_OXIDE',            'Zinc Oxide',                              true, true, 'RM-SPEC-01', '25-40°C (Room temp.)', 60, 'ZnO',       '81.38',  '1314-13-2',   DATE '2026-10-01', 'NA'),
 ('PRECIPITATED_SILICA',   'Precipitated Silica MFIL-100 Hydrated',   true, true, 'RM-SPEC-01', '25-40°C (Room temp.)', 60, 'SiO2',      '60.08',  '112926-00-8', DATE '2026-10-01', 'NA'),
 ('BORIC_POWDER',          'Boric Acid',                              true, true, 'RM-SPEC-01', '25-40°C (Room temp.)', 60, 'H3BO3',     '61.83',  '10043-35-3',  DATE '2026-10-01', 'NA'),
 ('CALCIUM_CHLORIDE',      'Calcium Chloride Dihydrate',              true, true, 'RM-SPEC-01', '25-40°C (Room temp.)', 60, 'CaCl2.2H2O','147.01', '10035-04-8',  DATE '2026-10-01', 'NA'),
 ('K_GUM',                 'Kelzan S Plus (Xanthan Gum)',             true, true, 'RM-SPEC-01', '25-40°C (Room temp.)', 60, NULL,        '-',      '11138-66-2',  DATE '2026-10-01', 'NA'),
 ('TEBUCONAZOLE',          'Tebuconazole Technical',                  true, true, 'RM-SPEC-01', '25-40°C (Room temp.)', 60, 'C16H22ClN3O','307.82','107534-96-3', DATE '2026-10-01', 'NA'),
 ('MONOETHYLENE_GLYCOL',   'Monoethylene Glycol',                     true, true, 'RM-SPEC-01', '25-40°C (Room temp.)', 60, 'C2H6O2',    '62.07',  '107-21-1',    DATE '2026-10-01', 'NA'),
 ('MORWET_D425',           'Morwet D425 1000 LBSS',                   true, true, 'RM-SPEC-01', '25-40°C (Room temp.)', 60, '-',         '-',      NULL,          DATE '2026-10-01', 'NA'),
 ('PROXEL_GXL',            'Proxel GXL',                              true, true, 'RM-SPEC-01', '25-40°C (Room temp.)', 60, NULL,        NULL,     NULL,          DATE '2026-10-01', 'NA'),
 ('UNITOP_D425',           'Unitop D425',                             true, true, 'RM-SPEC-01', '25-40°C (Room temp.)', 60, '-',         '-',      NULL,          DATE '2026-10-01', 'NA'),
 ('TERSPERSE_2105',        'Tersperse 2105',                          true, true, 'RM-SPEC-01', '25-40°C (Room temp.)', 60, '-',         '-',      NULL,          DATE '2026-10-01', 'NA'),
 ('SAG_1572',              'Sag 1572',                                true, true, 'RM-SPEC-01', '25-40°C (Room temp.)', 60, '-',         '-',      NULL,          DATE '2026-10-01', 'NA'),
 ('ATLOX_4894_LQ_SG',      'Atlox 4894 LQ SG',                        true, true, 'RM-SPEC-01', '25-40°C (Room temp.)', 60, '-',         '-',      NULL,          DATE '2026-10-01', 'NA'),
 ('UNITOP_FL',             'Unitop FL',                               true, true, 'RM-SPEC-01', '25-40°C (Room temp.)', 60, '-',         '-',      NULL,          DATE '2026-10-01', 'NA'),
 ('ELOTANT_MILCOSIDE_110', 'Elotant Milcoside 110',                   true, true, 'RM-SPEC-01', '25-40°C (Room temp.)', 60, '-',         '-',      NULL,          DATE '2026-10-01', 'NA'),
 ('ATLOX_PN100_LQTH',      'Atlox PN100 LQTH',                        true, true, 'RM-SPEC-01', '25-40°C (Room temp.)', 60, NULL,        NULL,     NULL,          DATE '2026-10-01', 'NA'),
 ('AMMONIUM_BICARBONATE',  'Ammonium Bicarbonate',                    true, true, 'RM-SPEC-01', '25-40°C (Room temp.)', 60, 'NH5CO3',    '79.06',  '1066-33-7',   DATE '2026-10-01', 'NA'),
 ('AMAZ_D2',               'Amaz D2',                                 true, true, 'RM-SPEC-01', '25-40°C (Room temp.)', 60, '-',         '-',      NULL,          DATE '2026-10-01', 'NA'),
 ('UNITOP_SC_4894',        'Unitop SC 4894',                          true, true, 'RM-SPEC-01', '25-40°C (Room temp.)', 60, '-',         '-',      NULL,          DATE '2026-10-01', 'NA'),
 ('MONOETHANOLAMINE',      'Monoethanolamine',                        true, true, 'RM-SPEC-01', '25-40°C (Room temp.)', 60, 'C2H7NO',    '61.08',  '141-43-5',    DATE '2026-10-01', 'NA')
ON CONFLICT (code) DO UPDATE SET
    name = EXCLUDED.name, is_active = true, is_a20_rm = true,
    spec_no = EXCLUDED.spec_no, storage_condition = EXCLUDED.storage_condition,
    shelf_life_months = EXCLUDED.shelf_life_months, molecular_formula = EXCLUDED.molecular_formula,
    molecular_weight = EXCLUDED.molecular_weight, cas_no = EXCLUDED.cas_no,
    spec_effective_date = EXCLUDED.spec_effective_date, spec_revision = EXCLUDED.spec_revision;

-- Sulphur Powder is not in the document; it stays in RM QC (batch comes from A-20/1).
UPDATE public.materials SET is_a20_rm = true WHERE code = 'SULPHUR_POWDER';

-- ---------------------------------------------------------------------------
-- 5. Existing materials: add only what the document needs
-- ---------------------------------------------------------------------------
DO $$
DECLARE a text;
BEGIN
    -- ZINC OXIDE: Zinc content, wet sieve #325 and #200 (retention)
    PERFORM pg_temp.put('ZINC_OXIDE', 'zinc_content', 'Zinc Content', '%', 'number', NULL, NULL, 'titre_without_cyanide', 'Zinc Content');
    UPDATE public.qc_test_definitions SET is_active = false
     WHERE material_id = (SELECT id FROM public.materials WHERE code = 'ZINC_OXIDE')
       AND test_key IN ('sieve200_sample','sieve200_retained','sieve200_result','sieve325_sample','sieve325_retained','sieve325_result');
    a := pg_temp.put_ws('ZINC_OXIDE', 325, 'retention', 'sieve325_result');
    a := pg_temp.put_ws('ZINC_OXIDE', 200, 'retention', a);

    -- CALCIUM CHLORIDE: Calcium content
    PERFORM pg_temp.put('CALCIUM_CHLORIDE', 'calcium_content', 'Calcium Content', '%', 'number', NULL, NULL, 'calcium_br', 'Calcium Content');

    -- BORIC ACID: wet sieve #200 (retention)
    UPDATE public.qc_test_definitions SET is_active = false
     WHERE material_id = (SELECT id FROM public.materials WHERE code = 'BORIC_POWDER')
       AND test_key IN ('sieve200_sample','sieve200_retained','sieve200_result');
    a := pg_temp.put_ws('BORIC_POWDER', 200, 'retention', 'sieve200_result');

    -- TEBUCONAZOLE TECHNICAL: appearance, wet sieve #100 and #200 (% passing)
    PERFORM pg_temp.put('TEBUCONAZOLE', 'appearance', 'Appearance', NULL, 'text', NULL, NULL, 'batch_number', 'Appearance');
    UPDATE public.qc_test_definitions SET is_active = false
     WHERE material_id = (SELECT id FROM public.materials WHERE code = 'TEBUCONAZOLE')
       AND test_key IN ('sieve200_sample','sieve200_retained','sieve200_result','sieve325_sample','sieve325_retained','sieve325_result');
    a := pg_temp.put_ws('TEBUCONAZOLE', 100, 'passing', 'sieve325_result');
    a := pg_temp.put_ws('TEBUCONAZOLE', 200, 'passing', a);

    -- KELZAN S PLUS: pH (1% aq. solution)
    PERFORM pg_temp.put('K_GUM', 'ph_value', 'pH (in 1% aq. Solution)', NULL, 'number', NULL, NULL, 'appearance', 'pH');
END $$;

-- ---------------------------------------------------------------------------
-- 6. New materials: the form follows the specification
-- ---------------------------------------------------------------------------
DO $$
DECLARE
    c text;
BEGIN
    -- Precipitated Silica MFIL-100 hydrated
    c := 'PRECIPITATED_SILICA';
    PERFORM pg_temp.put_head(c); PERFORM pg_temp.put_hl(c);
    PERFORM pg_temp.put_ws(c, 325, 'retention');
    PERFORM pg_temp.put(c, 'ph_value', 'pH (in 5% aq. Suspn.)', NULL, 'number', NULL, NULL, NULL, 'pH');
    PERFORM pg_temp.put_photo(c);

    -- Monoethylene Glycol
    c := 'MONOETHYLENE_GLYCOL';
    PERFORM pg_temp.put_head(c);
    PERFORM pg_temp.put(c, 'water_solubility', 'Water Solubility 10% (miscible with water in all proportion at 20°C)', NULL, 'select', '["Complies","Does not comply"]'::jsonb, NULL, NULL, 'Solubility');
    PERFORM pg_temp.put(c, 'moisture_percent', 'Moisture', '%', 'number', NULL, NULL, NULL, 'Moisture');
    PERFORM pg_temp.put(c, 'density', 'Density @20°C', 'g/ml', 'number', NULL, NULL, NULL, 'Density');
    PERFORM pg_temp.put(c, 'ph_value', 'pH (in 5% aq. Solution)', NULL, 'number', NULL, NULL, NULL, 'pH');
    PERFORM pg_temp.put_photo(c);

    -- Proxel GXL
    c := 'PROXEL_GXL';
    PERFORM pg_temp.put_head(c);
    PERFORM pg_temp.put(c, 'water_solubility', 'Water Solubility 10% (miscible with water in all proportion at 20°C)', NULL, 'select', '["Complies","Does not comply"]'::jsonb, NULL, NULL, 'Solubility');
    PERFORM pg_temp.put(c, 'viscosity', 'Viscosity @25°C', 'sec', 'number', NULL, NULL, NULL, 'Viscosity');
    PERFORM pg_temp.put(c, 'density', 'Density @20°C', 'g/ml', 'number', NULL, NULL, NULL, 'Density');
    PERFORM pg_temp.put(c, 'ph_value', 'pH (in 10% aq. Solution)', NULL, 'number', NULL, NULL, NULL, 'pH');
    PERFORM pg_temp.put_photo(c);

    -- Morwet D425 1000 LBSS
    c := 'MORWET_D425';
    PERFORM pg_temp.put_head(c); PERFORM pg_temp.put_hl(c);
    PERFORM pg_temp.put(c, 'ph_value', 'pH (in 5% aq. Solution)', NULL, 'number', NULL, NULL, NULL, 'pH');
    PERFORM pg_temp.put_photo(c);

    -- Unitop D425
    c := 'UNITOP_D425';
    PERFORM pg_temp.put_head(c); PERFORM pg_temp.put_hl(c);
    PERFORM pg_temp.put(c, 'ph_value', 'pH (in 5% aq. Solution)', NULL, 'number', NULL, NULL, NULL, 'pH');
    PERFORM pg_temp.put(c, 'solubility', 'Solubility 5% aq. Solution (soluble in water)', NULL, 'select', '["Complies","Does not comply"]'::jsonb, NULL, NULL, 'Solubility');
    PERFORM pg_temp.put_photo(c);

    -- Tersperse 2105
    c := 'TERSPERSE_2105';
    PERFORM pg_temp.put_head(c); PERFORM pg_temp.put_hl(c);
    PERFORM pg_temp.put(c, 'ph_value', 'pH (in 1% aq. Solution)', NULL, 'number', NULL, NULL, NULL, 'pH');
    PERFORM pg_temp.put_photo(c);

    -- Sag 1572
    c := 'SAG_1572';
    PERFORM pg_temp.put_head(c);
    PERFORM pg_temp.put(c, 'ph_value', 'pH (Neat)', NULL, 'number', NULL, NULL, NULL, 'pH');
    PERFORM pg_temp.put_photo(c);

    -- Atlox 4894 LQ SG
    c := 'ATLOX_4894_LQ_SG';
    PERFORM pg_temp.put_head(c); PERFORM pg_temp.put_hl(c);
    PERFORM pg_temp.put_photo(c);

    -- Unitop FL
    c := 'UNITOP_FL';
    PERFORM pg_temp.put_head(c); PERFORM pg_temp.put_hl(c);
    PERFORM pg_temp.put(c, 'ph_value', 'pH (in 1% aq. Solution)', NULL, 'number', NULL, NULL, NULL, 'pH');
    PERFORM pg_temp.put(c, 'solubility', 'Solubility 5% in aq. Solution (soluble in water)', NULL, 'select', '["Complies","Does not comply"]'::jsonb, NULL, NULL, 'Solubility');
    PERFORM pg_temp.put(c, 'solid_content', 'Solid Content', '%', 'number', NULL, NULL, NULL, 'Solid Content');
    PERFORM pg_temp.put_photo(c);

    -- Elotant Milcoside 110
    c := 'ELOTANT_MILCOSIDE_110';
    PERFORM pg_temp.put_head(c); PERFORM pg_temp.put_hl(c);
    PERFORM pg_temp.put(c, 'ph_value', 'pH (in 5% aq. Solution)', NULL, 'number', NULL, NULL, NULL, 'pH');
    PERFORM pg_temp.put(c, 'viscosity', 'Viscosity', 'sec', 'number', NULL, NULL, NULL, 'Viscosity');
    PERFORM pg_temp.put(c, 'density', 'Density', 'g/ml', 'number', NULL, NULL, NULL, 'Density');
    PERFORM pg_temp.put_photo(c);

    -- Atlox PN100 LQTH
    c := 'ATLOX_PN100_LQTH';
    PERFORM pg_temp.put_head(c);
    PERFORM pg_temp.put(c, 'ph_value', 'pH (Neat)', NULL, 'number', NULL, NULL, NULL, 'pH');
    PERFORM pg_temp.put_photo(c);

    -- Ammonium Bicarbonate
    c := 'AMMONIUM_BICARBONATE';
    PERFORM pg_temp.put_head(c); PERFORM pg_temp.put_hl(c);
    PERFORM pg_temp.put_photo(c);

    -- Amaz D2
    c := 'AMAZ_D2';
    PERFORM pg_temp.put_head(c); PERFORM pg_temp.put_hl(c);
    PERFORM pg_temp.put(c, 'ph_value', 'pH (in 10% aq. Solution)', NULL, 'number', NULL, NULL, NULL, 'pH');
    PERFORM pg_temp.put(c, 'solubility', 'Solubility 5% in water (clear solution)', NULL, 'select', '["Complies","Does not comply"]'::jsonb, NULL, NULL, 'Solubility');
    PERFORM pg_temp.put_photo(c);

    -- Unitop SC 4894
    c := 'UNITOP_SC_4894';
    PERFORM pg_temp.put_head(c); PERFORM pg_temp.put_hl(c);
    PERFORM pg_temp.put(c, 'ph_value', 'pH (in 5% aq. Solution)', NULL, 'number', NULL, NULL, NULL, 'pH');
    PERFORM pg_temp.put(c, 'solubility', 'Solubility 5% in water (soluble)', NULL, 'select', '["Complies","Does not comply"]'::jsonb, NULL, NULL, 'Solubility');
    PERFORM pg_temp.put_photo(c);
    PERFORM pg_temp.put(c, 'appearance', 'Appearance @30°C', NULL, 'text', NULL, NULL, NULL, 'Appearance');

    -- Monoethanolamine
    c := 'MONOETHANOLAMINE';
    PERFORM pg_temp.put_head(c);
    PERFORM pg_temp.put(c, 'moisture_percent', 'Moisture', '%', 'number', NULL, NULL, NULL, 'Moisture');
    PERFORM pg_temp.put(c, 'density', 'Density @20°C', 'g/ml', 'number', NULL, NULL, NULL, 'Density');
    PERFORM pg_temp.put_photo(c);
END $$;

-- ---------------------------------------------------------------------------
-- 7. Specification limits (as printed in the document)
--    spec(code, test_key, parameter, unit, min, max, text, expected_value, order)
-- ---------------------------------------------------------------------------
-- Zinc Oxide
SELECT pg_temp.spec('ZINC_OXIDE','appearance',        'Appearance',                       NULL, NULL, NULL, 'White to Off-white Powder', NULL, 1);
SELECT pg_temp.spec('ZINC_OXIDE','zinc_content',      'Zinc Content',                     '%',  80,   NULL, 'Min: 80',  NULL, 2);
SELECT pg_temp.spec('ZINC_OXIDE','heat_loss_percent', 'LOD@105°C 2HRS',                   '%',  NULL, 0.5,  'Max: 0.5', NULL, 3);
SELECT pg_temp.spec('ZINC_OXIDE','wet_sieve325_result','Retention on wet sieve # 325 mesh','%', NULL, 5,    'Max: 5',   NULL, 4);
SELECT pg_temp.spec('ZINC_OXIDE','wet_sieve200_result','Retention on wet sieve # 200 mesh','%', NULL, 2,    'Max: 2',   NULL, 5);
-- Precipitated Silica
SELECT pg_temp.spec('PRECIPITATED_SILICA','appearance',        'Appearance',                       NULL, NULL, NULL, 'Fine white odourless Powder free from signs', NULL, 1);
SELECT pg_temp.spec('PRECIPITATED_SILICA','heat_loss_percent', 'LOD@105°C 2HRS',                   '%',  NULL, 6.0,  'Max: 6.0', NULL, 2);
SELECT pg_temp.spec('PRECIPITATED_SILICA','wet_sieve325_result','Retention on wet sieve # 325 mesh','%', NULL, 1.0,  'Max: 1.0', NULL, 3);
SELECT pg_temp.spec('PRECIPITATED_SILICA','ph_value',          'pH (in 5% aq. Suspn.)',            NULL, 6.0,  7.0,  '6.0 to 7.0', NULL, 4);
-- Boric Acid
SELECT pg_temp.spec('BORIC_POWDER','appearance',        'Appearance',                       NULL, NULL, NULL, 'White Crystalline Powder free from dirt foreign matters', NULL, 1);
SELECT pg_temp.spec('BORIC_POWDER','boron_content',     'Boron Content',                    '%',  17.4, NULL, 'Min: 17.4', NULL, 2);
SELECT pg_temp.spec('BORIC_POWDER','heat_loss_percent', 'Moisture Content',                 '%',  NULL, 0.2,  'Max: 0.2',  NULL, 3);
SELECT pg_temp.spec('BORIC_POWDER','wet_sieve200_result','Retention on wet sieve # 200 mesh','%', NULL, 10,   'Max: 10',   NULL, 4);
-- Calcium Chloride Dihydrate
SELECT pg_temp.spec('CALCIUM_CHLORIDE','color_physical_state','Appearance', NULL, NULL, NULL, 'White Crystalline, hard fragments Powder or granules, deliquescent', NULL, 1);
SELECT pg_temp.spec('CALCIUM_CHLORIDE','calcium_content',     'Calcium Content', '%', 33, NULL, 'Min: 33', NULL, 2);
SELECT pg_temp.spec('CALCIUM_CHLORIDE','solubility',          'Solubility (5% aq. Solution)', NULL, NULL, NULL, 'Soluble', 'Clear', 3);
SELECT pg_temp.spec('CALCIUM_CHLORIDE','ph_20pct',            'pH (in 20% aq. Solution)',     NULL, 6.0, 11.0, '6.0 to 11.0', NULL, 4);
-- Kelzan S Plus
SELECT pg_temp.spec('K_GUM','appearance',        'Appearance',                 NULL, NULL, NULL, 'White to Yellowish white free flowing powder', NULL, 1);
SELECT pg_temp.spec('K_GUM','heat_loss_percent', 'LOD @105°C 2HRS',            '%',  6.0,  16.0, '6.0 to 16.0', NULL, 2);
SELECT pg_temp.spec('K_GUM','ph_value',          'pH (in 1% aq. Solution)',    NULL, 5.0,  8.0,  '5.0 to 8.0',  NULL, 3);
-- Tebuconazole Technical
SELECT pg_temp.spec('TEBUCONAZOLE','appearance',        'Appearance',                       NULL, NULL, NULL, 'White to off-white powder free from extraneous impurities', NULL, 1);
SELECT pg_temp.spec('TEBUCONAZOLE','content',           'Tebuconazole content (% by mass)', '%',  97.0, NULL, 'Min: 97.0', NULL, 2);
SELECT pg_temp.spec('TEBUCONAZOLE','heat_loss_percent', 'LOD @105°C 2HRS',                  '%',  NULL, 0.5,  'Max: 0.5',  NULL, 3);
SELECT pg_temp.spec('TEBUCONAZOLE','wet_sieve100_result','% Passing in wet sieve # 100 mesh','%', 85.0, NULL, 'Min: 85.0', NULL, 4);
SELECT pg_temp.spec('TEBUCONAZOLE','wet_sieve200_result','% Passing in wet sieve # 200 mesh','%', 60.0, NULL, 'Min: 60.0', NULL, 5);
-- Monoethylene Glycol
SELECT pg_temp.spec('MONOETHYLENE_GLYCOL','appearance',       'Appearance',          NULL, NULL, NULL, 'Clear Colourless Liquid', NULL, 1);
SELECT pg_temp.spec('MONOETHYLENE_GLYCOL','water_solubility', 'Water Solubility 10%', NULL, NULL, NULL, 'Miscible with water in all proportion at 20°C', 'Complies', 2);
SELECT pg_temp.spec('MONOETHYLENE_GLYCOL','moisture_percent', 'Moisture',             '%',  NULL, 0.05, 'Max: 0.05', NULL, 3);
SELECT pg_temp.spec('MONOETHYLENE_GLYCOL','density',          'Density @20°C',        'g/ml', 1.1151, 1.1156, '1.1151-1.1156', NULL, 4);
SELECT pg_temp.spec('MONOETHYLENE_GLYCOL','ph_value',         'pH (in 5% aq. Solution)', NULL, 6.0, 8.0, '6.0 to 8.0', NULL, 5);
-- Morwet D425 1000 LBSS
SELECT pg_temp.spec('MORWET_D425','appearance',        'Appearance',             NULL, NULL, NULL, 'Light Brown to brown Free flowing powder', NULL, 1);
SELECT pg_temp.spec('MORWET_D425','heat_loss_percent', 'LOD @105°C 2HRS',        '%',  NULL, 4.0,  'Max: 4.0', NULL, 2);
SELECT pg_temp.spec('MORWET_D425','ph_value',          'pH (in 5% aq. Solution)', NULL, 7.50, 10.0, '7.50 to 10.0', NULL, 3);
-- Proxel GXL
SELECT pg_temp.spec('PROXEL_GXL','appearance',       'Appearance',          NULL, NULL, NULL, 'Yellow Light brown Solution', NULL, 1);
SELECT pg_temp.spec('PROXEL_GXL','water_solubility', 'Water Solubility 10%', NULL, NULL, NULL, 'Miscible with water in all proportion at 20°C', 'Complies', 2);
SELECT pg_temp.spec('PROXEL_GXL','viscosity',        'Viscosity @25°C',      'sec', 30, 60, '30 - 60', NULL, 3);
SELECT pg_temp.spec('PROXEL_GXL','density',          'Density @20°C',        'g/ml', 1.100, 1.200, '1.100-1.200', NULL, 4);
SELECT pg_temp.spec('PROXEL_GXL','ph_value',         'pH (in 10% aq. Solution)', NULL, 12.0, 13.2, '12.0 to 13.2', NULL, 5);
-- Unitop D425
SELECT pg_temp.spec('UNITOP_D425','appearance',        'Appearance',              NULL, NULL, NULL, 'Light Brown to brown Free flowing powder', NULL, 1);
SELECT pg_temp.spec('UNITOP_D425','heat_loss_percent', 'LOD @105°C 2HRS',         '%',  NULL, 10.0, 'Max: 10.0', NULL, 2);
SELECT pg_temp.spec('UNITOP_D425','ph_value',          'pH (in 5% aq. Solution)', NULL, 6.0, 10.0, '6.0 to 10.0', NULL, 3);
SELECT pg_temp.spec('UNITOP_D425','solubility',        'Solubility 5% aq. Solution', NULL, NULL, NULL, 'Soluble in Water', 'Complies', 4);
-- Tersperse 2105
SELECT pg_temp.spec('TERSPERSE_2105','appearance',        'Appearance',              NULL, NULL, NULL, 'Amber to brown Coloured Powder', NULL, 1);
SELECT pg_temp.spec('TERSPERSE_2105','heat_loss_percent', 'LOD @105°C 2HRS',         '%',  NULL, 9.0, 'Max: 9.0', NULL, 2);
SELECT pg_temp.spec('TERSPERSE_2105','ph_value',          'pH (in 1% aq. Solution)', NULL, 7.0, 9.0, '7.0 to 9.0', NULL, 3);
-- Sag 1572
SELECT pg_temp.spec('SAG_1572','appearance', 'Appearance', NULL, NULL, NULL, 'White Thick Liquid', NULL, 1);
SELECT pg_temp.spec('SAG_1572','ph_value',   'pH (Neat)',  NULL, 6.50, 9.50, '6.50 to 9.50', NULL, 2);
-- Atlox 4894 LQ SG
SELECT pg_temp.spec('ATLOX_4894_LQ_SG','appearance',        'Appearance',      NULL, NULL, NULL, 'Pale yellow Viscous Liquid', NULL, 1);
SELECT pg_temp.spec('ATLOX_4894_LQ_SG','heat_loss_percent', 'LOD @105°C 2HRS', '%',  10, 15, '10-15', NULL, 2);
-- Unitop FL
SELECT pg_temp.spec('UNITOP_FL','appearance',        'Appearance',              NULL, NULL, NULL, 'Dark yellow to Amber Colour Viscous Liquid', NULL, 1);
SELECT pg_temp.spec('UNITOP_FL','heat_loss_percent', 'LOD @105°C 2HRS',         '%',  NULL, 2.0, 'Max: 2.0', NULL, 2);
SELECT pg_temp.spec('UNITOP_FL','ph_value',          'pH (in 1% aq. Solution)', NULL, 7.0, 9.0, '7.0 to 9.0', NULL, 3);
SELECT pg_temp.spec('UNITOP_FL','solubility',        'Solubility 5% in aq. Solution', NULL, NULL, NULL, 'Soluble in Water', 'Complies', 4);
SELECT pg_temp.spec('UNITOP_FL','solid_content',     'Solid Content',           '%',  98, 100, '98-100', NULL, 5);
-- Elotant Milcoside 110
SELECT pg_temp.spec('ELOTANT_MILCOSIDE_110','appearance',        'Appearance',              NULL, NULL, NULL, 'Colourless to yellow viscous liquid', NULL, 1);
SELECT pg_temp.spec('ELOTANT_MILCOSIDE_110','heat_loss_percent', 'LOD @105°C 2HRS',         '%',  NULL, 2.0, 'Max: 2.0', NULL, 2);
SELECT pg_temp.spec('ELOTANT_MILCOSIDE_110','ph_value',          'pH (in 5% aq. Solution)', NULL, 11.50, 12.50, '11.50-12.50', NULL, 3);
SELECT pg_temp.spec('ELOTANT_MILCOSIDE_110','viscosity',         'Viscosity',               'sec', 30, 180, '30-180', NULL, 4);
SELECT pg_temp.spec('ELOTANT_MILCOSIDE_110','density',           'Density',                 'g/ml', 1.120, 1.140, '1.120-1.140', NULL, 5);
-- Atlox PN100 LQTH
SELECT pg_temp.spec('ATLOX_PN100_LQTH','appearance', 'Appearance', NULL, NULL, NULL, 'Clear to Hazy Liquid', NULL, 1);
SELECT pg_temp.spec('ATLOX_PN100_LQTH','ph_value',   'pH (Neat)',  NULL, 5.5, 8.5, '5.5-8.5', NULL, 2);
-- Ammonium Bicarbonate
SELECT pg_temp.spec('AMMONIUM_BICARBONATE','appearance',        'Appearance',      NULL, NULL, NULL, 'White Crystalline Powder or granules', NULL, 1);
SELECT pg_temp.spec('AMMONIUM_BICARBONATE','heat_loss_percent', 'LOD @105°C 2HRS', '%',  NULL, 0.1, 'Max: 0.1', NULL, 2);
-- Amaz D2
SELECT pg_temp.spec('AMAZ_D2','appearance',        'Appearance',               NULL, NULL, NULL, 'Brownish Powder', NULL, 1);
SELECT pg_temp.spec('AMAZ_D2','heat_loss_percent', 'LOD @105°C 2HRS',          '%',  NULL, 10.0, 'Max: 10.0', NULL, 2);
SELECT pg_temp.spec('AMAZ_D2','ph_value',          'pH (in 10% aq. Solution)', NULL, 7.0, 8.0, '7.0-8.0', NULL, 3);
SELECT pg_temp.spec('AMAZ_D2','solubility',        'Solubility 5% in water',   NULL, NULL, NULL, 'Clear Solution', 'Complies', 4);
-- Unitop SC 4894
SELECT pg_temp.spec('UNITOP_SC_4894','appearance',        'Appearance @30°C',        NULL, NULL, NULL, 'Clear Turbid colourless Liquid', NULL, 1);
SELECT pg_temp.spec('UNITOP_SC_4894','heat_loss_percent', 'LOD @105°C 2HRS',         '%',  NULL, 15.0, 'Max: 15.0', NULL, 2);
SELECT pg_temp.spec('UNITOP_SC_4894','ph_value',          'pH (in 5% aq. Solution)', NULL, 5.0, 8.0, '5.0-8.0', NULL, 3);
SELECT pg_temp.spec('UNITOP_SC_4894','solubility',        'Solubility 5% in water',  NULL, NULL, NULL, 'Soluble', 'Complies', 4);
-- Monoethanolamine
SELECT pg_temp.spec('MONOETHANOLAMINE','appearance',       'Appearance',    NULL, NULL, NULL, 'Clear Colourless Liquid', NULL, 1);
SELECT pg_temp.spec('MONOETHANOLAMINE','moisture_percent', 'Moisture',      '%',  NULL, 0.3, 'Max: 0.3', NULL, 2);
SELECT pg_temp.spec('MONOETHANOLAMINE','density',          'Density @20°C', 'g/ml', 1.014, 1.019, '1.014-1.019', NULL, 3);

COMMIT;

-- Verify:
-- SELECT code, name, is_a20_rm FROM materials WHERE is_a20_rm ORDER BY name;          -- expect 21 (20 + Sulphur Powder)
-- SELECT m.code, count(*) FROM rm_qc_specs s JOIN materials m ON m.id = s.material_id GROUP BY 1 ORDER BY 1;
-- SELECT m.code, d.sort_order, d.test_key, d.is_active FROM qc_test_definitions d
--   JOIN materials m ON m.id = d.material_id WHERE m.code = 'ZINC_OXIDE' ORDER BY d.sort_order;
