-- =============================================================================
-- Migration 079 (A-20/1 project): section headers for Crude Sulphur RM QC
--
-- Groups the Crude Sulphur incoming-inspection fields (seeded in 001) under a
-- bold header per parameter: Appearance, Purity, Acidity, Moisture, Ash Content.
-- Labels are not changed (reports/emails keep their wording); the form strips
-- the repeated "Purity:" / "Acidity:" ... prefix only when displaying under
-- the matching header.
--
-- Needs qc_test_definitions.section_label (added in 075). Idempotent.
-- =============================================================================

ALTER TABLE public.qc_test_definitions ADD COLUMN IF NOT EXISTS section_label text;

UPDATE public.qc_test_definitions d
   SET section_label = v.section
  FROM public.materials m,
       (VALUES
         ('appearance',        'Appearance'),
         ('appearance_photo',  'Appearance'),
         ('purity_m1',         'Purity'),
         ('purity_m',          'Purity'),
         ('purity_percent',    'Purity'),
         ('acidity_v1',        'Acidity'),
         ('acidity_v2',        'Acidity'),
         ('acidity_n',         'Acidity'),
         ('acidity_m',         'Acidity'),
         ('acidity_percent',   'Acidity'),
         ('moisture_m_before', 'Moisture'),
         ('moisture_m1_after', 'Moisture'),
         ('moisture_percent',  'Moisture'),
         ('ash_m',             'Ash Content'),
         ('ash_m1',            'Ash Content'),
         ('ash_percent',       'Ash Content')
       ) AS v(test_key, section)
 WHERE d.material_id = m.id
   AND m.code = 'SULPHUR_CRUDE'
   AND d.phase::text = 'none'
   AND d.test_key = v.test_key;
