// =============================================================================
// Sulphur Powder — Batch Analysis parameter catalog (shared source of truth).
//
// Used by BOTH:
//   • the text email (buildBatchAnalysisEmail) — shows the party's raw inputs
//     + calculated result for each party parameter,
//   • the Excel report generator — shows only the party's calculated results.
//
// `resultKey`  = the calculated test_results key that a customer spec references
//                (coa_customer_specs.parameter matches this).
// `rawInputs`  = the raw measurement keys the chemist enters that feed the
//                calculation (shown in the text email, hidden in the report).
//
// Keys mirror the live qc_test_definitions for material SULPHUR_POWDER phase B.
// =============================================================================

export interface BatchAnalysisParam {
  resultKey: string;
  label: string;
  unit: string | null;
  rawInputs: string[];
}

/**
 * Full/default parameter set, in report order. When NO party is selected the
 * form + reports fall back to this complete list.
 */
export const BATCH_ANALYSIS_PARAMS: BatchAnalysisParam[] = [
  { resultKey: "purity_percent",        label: "Purity / Solubility in CS2", unit: "%",  rawInputs: ["purity_e", "purity_w1", "purity_w2"] },
  { resultKey: "active_ingredient_percent", label: "Active Ingredient (Sulphur content)", unit: "%", rawInputs: ["active_ingredient_e", "active_ingredient_w1", "active_ingredient_w2"] },
  { resultKey: "insolubility_toluene",  label: "Insolubility in Toluene",    unit: "%",  rawInputs: [] },
  { resultKey: "acidity_percent",       label: "Acidity (as H2SO4)",         unit: "%",  rawInputs: ["acidity_v1", "acidity_v2", "acidity_n", "acidity_m"] },
  // Bridgestone only: replaces Acidity (own method - mL x F x 0.00049 / W x 100)
  { resultKey: "free_acid_percent",     label: "Free Acid (as H2SO4)",       unit: "%",  rawInputs: ["free_acid_ml", "free_acid_f", "free_acid_m"] },
  { resultKey: "ash_percent",           label: "Ash Content",                unit: "%",  rawInputs: ["ash_m1", "ash_m"] },
  { resultKey: "insoluble_pct_bridgestone", label: "Insoluble Content in Carbon Disulphide", unit: "%", rawInputs: ["insoluble_residual_mass", "insoluble_original_mass"] },
  { resultKey: "mesh100_pct",           label: "Mesh 150µ / 100 Mesh",       unit: "%",  rawInputs: ["mesh100_m", "mesh100_m_ret"] },
  { resultKey: "mesh170_pct",           label: "Mesh 88µ / 170 Mesh",        unit: "%",  rawInputs: ["mesh170_m", "mesh170_m_ret"] },
  { resultKey: "mesh200_pct",           label: "Mesh 75µ / 200 Mesh",        unit: "%",  rawInputs: ["mesh200_m", "mesh200_m_ret"] },
  { resultKey: "mesh325_pct",           label: "Mesh 45µ / 325 Mesh",        unit: "%",  rawInputs: ["mesh325_m", "mesh325_m_ret"] },
  { resultKey: "oil_percent",           label: "Oil Content",                unit: "%",  rawInputs: ["oil_mass_loss", "oil_original_mass"] },
  // Same order as the COA (Sr 6 melting, 7 sp. gravity, 8 heat loss).
  { resultKey: "melting_point",         label: "Melting Point",              unit: "°C", rawInputs: [] },
  { resultKey: "sg_value",              label: "Specific Gravity @ 25°C",    unit: null, rawInputs: ["sg_w1", "sg_w2", "sg_w3", "sg_w4", "sg_sl"] },
  { resultKey: "bd_value",              label: "Bulk Density",               unit: null, rawInputs: ["bd_mass", "bd_volume"] },
  // Heat loss / moisture: crucible method  (W - (W2 - E)) / W x 100.
  { resultKey: "heat_loss_percent",     label: "Heat Loss",                  unit: "%",  rawInputs: ["heat_loss_temp", "heat_loss_crucible", "heat_loss_m_before", "heat_loss_w2"] },
  { resultKey: "alkalinity_naoh",       label: "Alkalinity (as NaOH)",       unit: "%",  rawInputs: [] },
  { resultKey: "total_sulphur_percent", label: "Total Sulphur Content",      unit: "%",  rawInputs: [] },
  { resultKey: "softening_point",       label: "Softening Point",            unit: "°C", rawInputs: [] },
  { resultKey: "acetone_solubility",    label: "Acetone Solubility",         unit: "%",  rawInputs: [] },
  { resultKey: "colour_appearance",     label: "Colour & Appearance",        unit: null, rawInputs: [] },
  { resultKey: "oil_type",              label: "Oil type (Oil used in Product)", unit: null, rawInputs: [] },
  { resultKey: "modulus",               label: "Modulus",                    unit: null, rawInputs: [] },
  { resultKey: "hardness",              label: "Hardness",                   unit: null, rawInputs: [] },
  { resultKey: "gravity_dispersing",    label: "Gravity Dispersing",         unit: null, rawInputs: [] },
  // UPL only (migration 124)
  { resultKey: "ph_10pct",              label: "pH (10% dispersion)",        unit: null,  rawInputs: [] },
  { resultKey: "bd_gcm3",               label: "Bulk Density (g/cm3)",       unit: null,  rawInputs: ["bd_mass", "bd_volume"] },
  { resultKey: "bss25_pct",             label: "Dry sieve 25 BSS - Passing", unit: "%",   rawInputs: [] },
  { resultKey: "bss30_pct",             label: "Dry sieve 30 BSS - Passing", unit: "%",   rawInputs: [] },
  { resultKey: "lead_ppm",              label: "Lead (Pb)",                  unit: "ppm", rawInputs: [] },
  { resultKey: "arsenic_ppm",           label: "Arsenic (As)",               unit: "ppm", rawInputs: [] },
  { resultKey: "cadmium_ppm",           label: "Cadmium (Cd)",               unit: "ppm", rawInputs: [] },
  { resultKey: "mercury_ppm",           label: "Mercury (Hg)",               unit: "ppm", rawInputs: [] },
];

const BY_RESULT_KEY = new Map(BATCH_ANALYSIS_PARAMS.map((p) => [p.resultKey, p]));

/** Human label for a raw-input key (falls back to a de-underscored key). */
export function rawInputLabel(key: string): string {
  return RAW_INPUT_LABELS[key] ?? key.replace(/_/g, " ");
}

const RAW_INPUT_LABELS: Record<string, string> = {
  purity_e: "Empty Gooch Crucible with Sintered Disc Weight (G4), E (g)",
  purity_w1: "Sample taken W1 (g)",
  purity_w2: "Empty + residue W2 (g)",
  active_ingredient_e: "Empty Gooch Crucible with Sintered Disc Weight (G4), E (g)",
  active_ingredient_w1: "Sample taken W1 (g)",
  active_ingredient_w2: "Empty + residue W2 (g)",
  ash_m1: "Residue M1 (g)",
  ash_m: "Sample M (g)",
  acidity_v1: "Titre material V1 (mL)",
  acidity_v2: "Titre blank V2 (mL)",
  acidity_n: "Normality N",
  acidity_m: "Sample M (g)",
  mesh100_m: "100 Mesh sample M (g)",
  mesh100_m_ret: "100 Mesh retained m (g)",
  mesh170_m: "170 Mesh sample M (g)",
  mesh170_m_ret: "170 Mesh retained m (g)",
  mesh200_m: "200 Mesh sample M (g)",
  mesh200_m_ret: "200 Mesh retained m (g)",
  mesh325_m: "325 Mesh sample M (g)",
  mesh325_m_ret: "325 Mesh retained m (g)",
  oil_mass_loss: "Oil mass loss (g)",
  oil_original_mass: "Oil original mass (g)",
  free_acid_ml: "0.01 mol/L NaOH consumed (mL)",
  free_acid_f: "Factor F of 0.01 mol/L NaOH",
  free_acid_m: "Original sample mass (g)",
  heat_loss_temp: "Heat loss temp (°C)",
  heat_loss_crucible: "Empty Petri Dish Weight (E) (g)",
  heat_loss_m_before: "Sample taken W (g)",
  heat_loss_w2: "Petri Dish + residue W2 (g)",
  heat_loss_m_after: "Heat loss mass after (g) [old method]",
  sg_w1: "SG W1", sg_w2: "SG W2", sg_w3: "SG W3", sg_w4: "SG W4", sg_sl: "SG of liquid",
  bd_mass: "Bulk density mass (g)",
  bd_volume: "Bulk density volume (mL)",
};

// =============================================================================
// Per-party parameter ORDER, matching each COA format in document order.
//
// Source: "COA OF MRF-CEAT-ETC-WITH DIFF ADDRESS.docx"
//   Pages 1–2   : WE-10 / WE-15  (Bridgestone)
//   Pages 3–13  : Ceat R5299
//   Pages 14–19 : M2615  (MRF)
//   Page  20    : BT-CS01 (Dalmia / Birla)
//   Pages 22–27 : Ceat 108 (A/C CEAT)
//
// Only the keys that actually appear in the COA table rows are listed here.
// Any key the party specs that is NOT in its ordered list falls to the end.
// Keys not listed for a party at all are excluded from that party's view.
// =============================================================================

/**
 * Canonical COA row order per party code (coa_customer_specs.party_code).
 * Listed exactly as printed on the issued certificates, top to bottom.
 *
 * Exported for use by the batch-analysis form to sort input fields in COA order.
 */
export const PARTY_PARAM_ORDER: Readonly<Record<string, string[]>> = {
  // ── Bridgestone WE-10 / WE-15 ──────────────────────────────────────────
  // Bridgestone's table has 13 rows; the ones mapped to batch_analysis keys:
  //   1. Sieve Residue Jaishil 200m (%)     → mesh200_pct
  //   2. Bridgestone (150m) (%)             → mesh100_pct
  //   3. Insoluble Content in CS2           → insoluble_pct_bridgestone (2-input Bridgestone method)
  //   4. Ash Content                        → ash_percent
  //   5. Moisture Content (Heat Loss)       → heat_loss_percent
  //   6. Free Acid (as H2SO4)              → free_acid_percent
  //   7. Appearance                         → colour_appearance
  //   8. Oil Content                        → oil_percent
  //   9. Aniline point (manual entry)       → (no auto-calc field yet)
  //  10. Softening Point                    → softening_point
  //  11. Acetone Solubility                 → acetone_solubility
  //  12. Melting Point                      → melting_point
  //  13. Total Sulphur Content              → total_sulphur_percent
  //  14. Oil type (manual entry)            → (no auto-calc field yet)
  "WE-10": [
    "mesh200_pct",
    "mesh100_pct",
    "insoluble_pct_bridgestone",
    "ash_percent",
    "heat_loss_percent",
    "free_acid_percent",
    "colour_appearance",
    "oil_percent",
    "softening_point",
    "acetone_solubility",
    "melting_point",
    "total_sulphur_percent",
    "oil_type",
  ],
  // WE-15 spec sheet = same inspection items as WE-10 (Bridgestone material code 115).
  "WE-15": [
    "mesh200_pct",
    "mesh100_pct",
    "insoluble_pct_bridgestone",
    "ash_percent",
    "heat_loss_percent",
    "free_acid_percent",
    "colour_appearance",
    "oil_percent",
    "softening_point",
    "acetone_solubility",
    "melting_point",
    "total_sulphur_percent",
    "oil_type",
  ],

  // ── CEAT R5299 ─────────────────────────────────────────────────────────
  // Document rows (Sr 1–10, as printed on the issued CEAT COAs):
  //  1. Purity / CS2       → purity_percent
  //  2. Acidity as H2SO4   → acidity_percent
  //  3. Ash content        → ash_percent
  //  4a. Mesh 150µ 100     → mesh100_pct
  //  4b. Mesh 75µ 200      → mesh200_pct
  //  4c. Mesh 45µ 325      → mesh325_pct
  //  5. Oil content        → oil_percent
  //  6. Melting point      → melting_point
  //  7. Sp. Gravity        → sg_value
  //  8. Heat loss          → heat_loss_percent
  "Ceat R5299": [
    "purity_percent",
    "acidity_percent",
    "ash_percent",
    "mesh100_pct",
    "mesh200_pct",
    "mesh325_pct",
    "oil_percent",
    "melting_point",
    "sg_value",
    "heat_loss_percent",
  ],

  // ── MRF M2615 ──────────────────────────────────────────────────────────
  // Document rows (Sr 1–8, all required):
  //  1. Purity              → purity_percent
  //  2. Acidity             → acidity_percent
  //  3. Ash content         → ash_percent
  //  4a. Mesh 150µ 100      → mesh100_pct
  //  4b. Mesh 75µ 200       → mesh200_pct
  //  4c. Mesh 45µ 325       → mesh325_pct
  //  5. Oil content         → oil_percent
  //  6. Melting point       → melting_point
  //  7. Sp. Gravity         → sg_value
  //  8. Heat loss           → heat_loss_percent
  "M2615": [
    "purity_percent",
    "acidity_percent",
    "ash_percent",
    "mesh100_pct",
    "mesh200_pct",
    "mesh325_pct",
    "oil_percent",
    "melting_point",
    "sg_value",
    "heat_loss_percent",
  ],

  // ── Dalmia / Birla BT-CS01 ─────────────────────────────────────────────
  // Document rows (page 20, BT CODE: CS01):
  //  1. Heat loss (at 65°C, purity row on this COA) → heat_loss_percent
  //  2. Mineral Acidity as H2SO4                    → acidity_percent
  //  3. Ash content @ 600°C                         → ash_percent
  //  4a. Mesh 88µ 170                               → mesh170_pct
  //  5. Oil content                                 → oil_percent
  //  9. Bulk Density g/l                            → bd_value
  // 10. Appearance                                  → colour_appearance
  // Exact order of the Birla spec sheet (BT Code CS 01, SPECIFICATION PARAMETERS).
  "BT-CS01": [
    "colour_appearance",
    "insolubility_toluene",
    "ash_percent",
    "heat_loss_percent",
    "acidity_percent",
    "mesh170_pct",
    "bd_value",
    "oil_percent",
  ],

  // ── CEAT 108 (A/C CEAT resellers) ──────────────────────────────────────
  // Document rows (pages 22–27, CODE NO.108):
  //  1. Purity / CS2       → purity_percent
  //  2. Acidity as H2SO4   → acidity_percent
  //  3. Ash content        → ash_percent
  //  4a. Mesh 150µ 100     → mesh100_pct
  //  4b. Mesh 75µ 200      → mesh200_pct
  //  7. Sp. Gravity        → sg_value
  //  8. Heat loss          → heat_loss_percent
  "Ceat 108": [
    "purity_percent",
    "acidity_percent",
    "ash_percent",
    "mesh100_pct",
    "mesh200_pct",
    "sg_value",
    "heat_loss_percent",
  ],

  // ── Ceyenar Chemical ───────────────────────────────────────────────────
  // Document rows (Test Report No. 202, dated 14-06-2022):
  //  1. Soluble in CS2                     → purity_percent (result_mode: complies, dropdown)
  //  2. Active Ingredient (Sulphur content) → active_ingredient_percent (numeric)
  //  3. % Acidity as H2SO4                 → acidity_percent
  //  4. % Ash content                      → ash_percent
  //  5a) % passing in Wet sieve (150µ) 100 → mesh100_pct
  //  5b) % passing in Wet sieve (75µ) 200  → mesh200_pct
  //  5c) % passing in Wet sieve (45µ) 325  → mesh325_pct
  //  6. % Heat of loss at 70 °C 2 hrs      → heat_loss_percent
  //  7. Melting point                      → melting_point
  "Ceyenar": [
    "purity_percent",
    "active_ingredient_percent",
    "acidity_percent",
    "ash_percent",
    "mesh100_pct",
    "mesh200_pct",
    "mesh325_pct",
    "heat_loss_percent",
    "melting_point",
  ],

  // ── Punjab Chemicals ───────────────────────────────────────────────────────
  // Document rows (Handwritten spec note — migration 098):
  //  1. Purity (Soluble in CS2)      → purity_percent (min 99.5)
  //  2. Melting point                → melting_point (117–118)
  //  3. Moisture content             → moisture_percent (max 0.20, via heat_loss alias)
  //  4. Ash content                  → ash_percent (max 0.15)
  //  5. Acidity as H2SO4             → acidity_percent (max 0.0157)
  //  6. 325 mesh passing             → mesh325_pct (min 90%)
  "Punjab": [
    "purity_percent",
    "melting_point",
    "heat_loss_percent",      // moisture is certified from Heat Loss
    "ash_percent",
    "acidity_percent",
    "mesh325_pct",
    "total_sulphur_percent",   // 7. % Element Sulphur (min 99.50)
  ],

  // ── UPL (specification sheet order, migration 124) ─────────────────────────
  "UPL": [
    "colour_appearance",
    "purity_percent",
    "heat_loss_percent",      // Moisture content (%w/w), certified from Heat Loss
    "ph_10pct",
    "bd_gcm3",
    "bss25_pct",
    "bss30_pct",
    "lead_ppm",
    "arsenic_ppm",
    "cadmium_ppm",
    "mercury_ppm",
  ],

  // ── Jayam Chemical (FF Grade) ──────────────────────────────────────────────
  // Document rows (Certificate of Analysis, Batch No. 1115):
  //  1. Appearance                              → colour_appearance
  //  2. Solubility in CS2                       → purity_percent (fixed_pass_text)
  //  3. Residue on 325 mesh (wet sieve) %      → mesh325_pct (max 6)
  //  4. Residue on 200 mesh (wet sieve) %      → mesh200_pct (max 1)
  //  5. Moisture Content %                     → heat_loss_percent (max 0.3)
  //  6. Melting point °C                       → melting_point (116-119)
  //  7. Oil content %                          → oil_percent
  "Jayam": [
    "colour_appearance",
    "purity_percent",
    "mesh325_pct",
    "mesh200_pct",
    "heat_loss_percent",
    "melting_point",
    "oil_percent",
  ],

  // ── Apollo Tyres 160108 (document order) ──
  "Apollo 160108": [
    "total_sulphur_percent",
    "heat_loss_percent",
    "ash_percent",
    "mesh100_pct",
    "mesh200_pct",
    "acidity_percent",
    "oil_percent",
    "insolubility_toluene",
    "sg_value",
  ],

  // ── BKT (document order) ──
  "BKT": [
    "purity_percent",
    "heat_loss_percent",
    "ash_percent",
    "melting_point",
    "mesh100_pct",
    "mesh200_pct",
    "oil_percent",
    "sg_value",
  ],

  // ── JK Tyre JKI-108 (document order) ──
  "JKI-108": [
    "mesh100_pct",
    "mesh200_pct",
    "purity_percent",
    "sg_value",
    "oil_percent",
    "acidity_percent",
    "ash_percent",
    "heat_loss_percent",
  ],

  // ── LANXESS (document order) ──
  "LANXESS": [
    "colour_appearance",
    "melting_point",
    "purity_percent",
    "ash_percent",
    "mesh200_pct",
    "oil_percent",
  ],

  // ── Shakti Synergetics ──
  "Shakti": [
    "purity_percent",
    "acidity_percent",
    "ash_percent",
    "mesh200_pct",
  ],

  // ── Kremoint Pharma (Water = heat loss, Residue on ignition = ash, Assay = purity) ──
  "Kremoint": [
    "heat_loss_percent",     // 1 % Water
    "ash_percent",           // 2 % Residue on ignition
    "purity_percent",        // 3 % Assay (on anhydrous basis)
    "acidity_percent",       // 4 % Acidity as H2SO4
    "mesh100_pct",           // 5a
    "mesh200_pct",           // 5b
    "mesh325_pct",           // 5c
    "melting_point",         // 6 Melting Point (°C)
  ],

  // ── Garware Bestretch (COA #875: the standard 12-row layout, in order) ──
  "Garware": [
    "purity_percent",
    "acidity_percent",
    "ash_percent",
    "mesh100_pct",
    "mesh200_pct",
    "mesh325_pct",
    "oil_percent",
    "melting_point",
    "sg_value",
    "heat_loss_percent",
    "alkalinity_naoh",
    "total_sulphur_percent",
    "acetone_solubility",
    "softening_point",
  ],

  // ── Avik Polychem ──────────────────────────────────────────────────────────
  // Source: JSCI/QC/17 Report 362 (Rubber Industries). DD/MM/YYYY date format.
  //  1. Purity / CS2       → purity_percent
  //  2. Acidity as H2SO4   → acidity_percent
  //  3. Ash content        → ash_percent
  //  4a. 100 mesh passing  → mesh100_pct
  //  4b. 200 mesh passing  → mesh200_pct
  //  6. Melting point      → melting_point
  //  8. Heat loss 70°C     → heat_loss_percent
  "Avik": [
    "purity_percent",
    "acidity_percent",
    "ash_percent",
    "mesh100_pct",
    "mesh200_pct",
    "mesh325_pct",
    "melting_point",
    "heat_loss_percent",
  ],

  // ── Export-Rubber (Export variant with Mon-YYYY date format) ────────────────
  // Same spec as Avik. Only difference: mfg_date_format = Mon-YYYY (e.g. Dec-2026).
  "Export-Rubber": [
    "purity_percent",
    "acidity_percent",
    "ash_percent",
    "mesh100_pct",
    "mesh200_pct",
    "mesh325_pct",
    "melting_point",
    "heat_loss_percent",
  ],
};

/**
 * Given the party's result-parameter keys (from coa_customer_specs.parameter)
 * and the party code, return the ordered subset of the catalog to show.
 *
 * Order follows the actual COA document layout for the party (defined in
 * PARTY_PARAM_ORDER above). Parameters the party specs but that are not in its
 * ordered list are appended at the end so nothing is silently dropped.
 *
 * If `partyResultKeys` is null/empty (no party selected), returns the full
 * default set in catalog order.
 */
export function paramsForParty(
  partyResultKeys: string[] | null | undefined,
  partyCode?: string | null,
): BatchAnalysisParam[] {
  if (!partyResultKeys || partyResultKeys.length === 0) {
    return BATCH_ANALYSIS_PARAMS;
  }
  // A party that specs "moisture" is shown / reported under Heat Loss (073).
  const wanted = new Set(partyResultKeys.map((k) => (k === "moisture_percent" ? "heat_loss_percent" : k)));

  // Build a lookup from resultKey → catalog entry.
  const byKey = new Map(BATCH_ANALYSIS_PARAMS.map((p) => [p.resultKey, p]));

  // Check if we have a defined document order for this party.
  const docOrder = partyCode ? PARTY_PARAM_ORDER[partyCode] : undefined;

  let ordered: BatchAnalysisParam[];
  if (docOrder) {
    // 1. Params that appear in the doc-order list AND are wanted by the party's specs.
    const inOrder = docOrder
      .filter((k) => wanted.has(k))
      .map((k) => byKey.get(k))
      .filter((p): p is BatchAnalysisParam => p !== undefined);

    // 2. Any remaining wanted params not in the doc-order list (append at end).
    const inOrderKeys = new Set(docOrder);
    const extras = BATCH_ANALYSIS_PARAMS.filter(
      (p) => wanted.has(p.resultKey) && !inOrderKeys.has(p.resultKey),
    );

    ordered = [...inOrder, ...extras];
  } else {
    // No doc-order defined: preserve catalog order, include only party's params.
    ordered = BATCH_ANALYSIS_PARAMS.filter((p) => wanted.has(p.resultKey));
  }

  // Fallback: if none matched (unexpected), show the full set.
  return ordered.length > 0 ? ordered : BATCH_ANALYSIS_PARAMS;
}

/** Lookup a single catalog entry by result key. */
export function paramByResultKey(key: string): BatchAnalysisParam | undefined {
  return BY_RESULT_KEY.get(key);
}

/**
 * Parameter wording that must match the party's COA exactly (full label, the
 * unit / "%" is part of it, so no unit is appended in the report).
 */
const PARTY_REPORT_LABELS: Record<string, Record<string, string>> = {
  LANXESS: {
    colour_appearance: "Appearance",
    melting_point:     "Melting point \u00B0C",
    purity_percent:    "% Assay (Solubility in CS2)",
    ash_percent:       "% Ash Content",
    mesh200_pct:       "% Sieve residue 200 mesh",
    oil_percent:       "% Oil Content",
  },
  "BT-CS01": {
    colour_appearance:    "Appearance*",
    insolubility_toluene: "% Toluene insolubility *",
    ash_percent:          "% Ash (@600\u00B0C, 20 min) *",
    heat_loss_percent:    "% Heat loss(@70\u00B0C, 2 hr) *",
    acidity_percent:      "% Mineral acidity (as H2SO4)",
    mesh170_pct:          "% Sieve residue (88 \u00B5m), 170 mesh *",
    bd_value:             "Bulk density *",
    oil_percent:          "% Oil content (Nominal value 1%)",
  },
  Kremoint: {
    heat_loss_percent: "% Water",
    ash_percent:       "% Residue on ignition",
    purity_percent:    "% Assay (on anhydrous basis)",
    acidity_percent:   "% Acidity as H2SO4",
    mesh100_pct:       "% passing on wet sieve (150\u00B5) 100 mesh",
    mesh200_pct:       "% passing on wet sieve (75\u00B5) 200 mesh",
    mesh325_pct:       "% passing on wet sieve (45\u00B5) 325 mesh",
    melting_point:     "Melting Point (\u00B0C)",
  },
  UPL: {
    colour_appearance: "Description",
    purity_percent:    "Sulphur content (%w/w)",
    heat_loss_percent: "Moisture content (%w/w)",
    ph_10pct:          "pH (10% dispersion)",
    bd_gcm3:           "Bulk Density (g/cm3)",
    bss25_pct:         "Dry sieve test (%w/w) - % 25 BSS Test sieve-Passing",
    bss30_pct:         "Dry sieve test (%w/w) - % 30 BSS Test sieve-Passing",
    lead_ppm:          "Impurities content (ppm) - Lead (Pb)",
    arsenic_ppm:       "Impurities content (ppm) - Arsenic (As)",
    cadmium_ppm:       "Impurities content (ppm) - Cadmium (Cd)",
    mercury_ppm:       "Impurities content (ppm) - Mercury (Hg)",
  },
};

/** Apply the party's COA wording to a report parameter list (no-op for other parties). */
export function applyPartyReportLabels(
  partyCode: string | null | undefined,
  params: BatchAnalysisParam[],
): BatchAnalysisParam[] {
  const map = partyCode ? PARTY_REPORT_LABELS[partyCode] : undefined;
  if (!map) return params;
  return params.map((p) => (map[p.resultKey] ? { ...p, label: map[p.resultKey], unit: null } : p));
}

/** One customer spec row (coa_customer_specs) as the reports need it. */
export interface PartySpecLimits {
  parameter: string;
  min_value: number | string | null;
  max_value: number | string | null;
  target_value: number | string | null;
  display_as_passing?: boolean | null;
  /** Text-only specification (e.g. Jayam "Yellow Powder"); used when there are no numeric limits. */
  fixed_pass_text?: string | null;
}

/**
 * Human-readable specification for a report row, e.g. "Min 98", "Max 0.10",
 * "113 – 121 (target 117)". Passing-basis rows (the observation is printed as
 * % passing) are tagged so the spec is read on the same basis as the value.
 * No spec row, or a row with no limits, prints "—".
 */
export function formatSpecLimits(s: PartySpecLimits | undefined): string {
  if (!s) return "—";
  const num = (v: unknown): number | null => {
    if (v === null || v === undefined || v === "") return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  };
  const min = num(s.min_value);
  const max = num(s.max_value);
  const target = num(s.target_value);

  // Text-only spec (no numeric limits): print the text itself.
  const fixed = (s.fixed_pass_text ?? "").trim();
  if (fixed && min === null && max === null && target === null) return fixed;

  let text: string;
  if (min !== null && max !== null) text = `${min} – ${max}`;
  else if (min !== null) text = `Min ${min}`;
  else if (max !== null) text = `Max ${max}`;
  else if (target !== null) return `Target ${target}`;
  else return "—";

  if (target !== null) text += ` (target ${target})`;
  if (s.display_as_passing) text += " (% passing)";
  return text;
}
