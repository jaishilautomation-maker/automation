-- =============================================================================
-- A-20 Migration 056: formula quantities at full precision, exact Excel values
--
-- product_formula_items.instructed_qty_kg was numeric(12,3), so every template
-- value was cut to 3 decimals when seeded. The small additives lost most of
-- their value, and the forms (which show 6-8 decimals) displayed the cut value:
--
--   InstaCal 600  JSC70 0.0051   -> 0.005     JSC63 0.00144  -> 0.001  (-31 %)
--   InstaCal 573/450/335  JSC64 0.00138 / 0.00085 / 0.00081 -> 0.001 / 0.001 / 0.001
--   InstaBor      JSC67 0.00147408 -> 0.001  (-32 %)
--
-- Other template values were rounded to 2 dp by the seeds:
--   Sulphur SC Phase B  Proxel GXL 1.8425 -> 1.84, SAG 1572 0.18425 -> 0.18
--     (these drive the chemist's Phase B calculation: SAG was 2.3 % low)
--   Nutrizin 843 Phase A  JSC52 36.506 -> 36.51, JSC53 0.816 -> 0.82,
--     JSC18 0.486 -> 0.49, ZNO 417.793 -> 417.79, Water 120.152 -> 120.15
--   InstaCal 573 / 450 Water had mistyped digits in the seed.
--
-- This widens both quantity columns to numeric(16,8) and stores the values
-- exactly as in A20 JOB CARDS FOR AUTOMATION.xlsx. Job cards already saved
-- keep the quantities they were saved with. Idempotent.
-- =============================================================================
BEGIN;

ALTER TABLE public.product_formula_items
    ALTER COLUMN instructed_qty_kg TYPE numeric(16,8);
ALTER TABLE public.production_job_card_items
    ALTER COLUMN instructed_qty_kg TYPE numeric(16,8);

UPDATE public.product_formula_items f
   SET instructed_qty_kg = v.qty
  FROM public.products p,
       (VALUES
        -- Sulphur SC, Phase B (630 kg)
        ('SULPHUR_SC', 'B',      9, 1.8424962852897473::numeric),
        ('SULPHUR_SC', 'B',     12, 0.18424962852897475),
        -- Nutrizin, 843 kg Phase A
        ('NUTRIZIN',  'A_843',   1, 120.152),
        ('NUTRIZIN',  'A_843',   2, 36.506),
        ('NUTRIZIN',  'A_843',   3, 32.45),
        ('NUTRIZIN',  'A_843',   4, 0.27),
        ('NUTRIZIN',  'A_843',   5, 0.816),
        ('NUTRIZIN',  'A_843',   6, 0.486),
        ('NUTRIZIN',  'A_843',   7, 417.793),
        -- InstaCal 600
        ('INSTACAL',  'A_600',   1, 323),
        ('INSTACAL',  'A_600',   2, 0.45),
        ('INSTACAL',  'A_600',   3, 260),
        ('INSTACAL',  'A_600',   4, 0.0051),
        ('INSTACAL',  'A_600',   5, 0.00144),
        ('INSTACAL',  'A_600',   6, 0.5),
        ('INSTACAL',  'B_600',   7, 12),
        -- InstaCal 573
        ('INSTACAL',  'A_573',   1, 310.5352348993288),
        ('INSTACAL',  'A_573',   2, 0.43263422818791947),
        ('INSTACAL',  'A_573',   3, 249.96644295302013),
        ('INSTACAL',  'A_573',   4, 0.004903187919463088),
        ('INSTACAL',  'A_573',   5, 0.0013844295302013424),
        ('INSTACAL',  'A_573',   6, 0.48070469798657717),
        ('INSTACAL',  'B_573',   7, 11.536912751677852),
        ('INSTACAL',  'B_573',   8, 11.54),
        -- InstaCal 450
        ('INSTACAL',  'A_450',   1, 189.68120805369125),
        ('INSTACAL',  'A_450',   2, 0.26426174496644295),
        ('INSTACAL',  'A_450',   3, 152.68456375838926),
        ('INSTACAL',  'A_450',   4, 0.0029949664429530206),
        ('INSTACAL',  'A_450',   5, 0.0008456375838926175),
        ('INSTACAL',  'A_450',   6, 0.2936241610738255),
        ('INSTACAL',  'B_450',   7, 9.060402684563758),
        -- InstaCal 335
        ('INSTACAL',  'A_335',   1, 181.5520134228188),
        ('INSTACAL',  'A_335',   2, 0.25293624161073824),
        ('INSTACAL',  'A_335',   3, 146.14093959731542),
        ('INSTACAL',  'A_335',   4, 0.002866610738255034),
        ('INSTACAL',  'A_335',   5, 0.0008093959731543625),
        ('INSTACAL',  'A_335',   6, 0.2810402684563758),
        ('INSTACAL',  'B_335',   7, 6.74496644295302),
        -- InstaBor (555 kg)
        ('INSTABORE', 'A',       1, 65.8366666666667),
        ('INSTABORE', 'A',       2, 0.5833333333333334),
        ('INSTABORE', 'A',       3, 128.996666666667),
        ('INSTABORE', 'A',       4, 4.666666666666667),
        ('INSTABORE', 'A',       5, 349.91666666666663),
        ('INSTABORE', 'B',       1, 0.00147408),
        ('INSTABORE', 'B',       2, 5.583333333333333)
       ) AS v(code, phase, order_no, qty)
 WHERE f.product_id = p.id
   AND p.code = v.code
   AND f.phase = v.phase
   AND f.order_no = v.order_no;

COMMIT;

NOTIFY pgrst, 'reload schema';

-- Verify (small additives should now show their full value):
-- SELECT p.code, f.phase, f.order_no, f.component_name, f.instructed_qty_kg
--   FROM product_formula_items f JOIN products p ON p.id = f.product_id
--  WHERE p.code IN ('SULPHUR_SC','NUTRIZIN','INSTACAL','INSTABORE')
--  ORDER BY 1, 2, 3;
