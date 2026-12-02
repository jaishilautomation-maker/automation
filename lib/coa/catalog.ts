// =============================================================================
// COA parameter catalog — the fixed JSCI/QC/17 certificate layout.
//
// The paper "TEST REPORT OF SULPHUR POWDER" (doc JSCI/QC/17) always prints the
// SAME 12 Sr. No. rows in the SAME order, regardless of customer (see the two
// real samples: MRF #395 and Dalmia #400). What varies per customer is:
//   - the row LABEL (row 1 is "Solubility in CS2" for MRF but "Insolubility in
//     Toluene" for Dalmia; mesh sub-rows swap 150µ/100 for 88µ/170, etc.),
//   - which rows have a spec (min/max) and an actual value,
//   - the test method + remarks text.
//
// Those per-party variations come from coa_customer_specs (display_label,
// qc_source_field=parameter, min, max, test_method, remarks, sort_order). This
// catalog is only the SKELETON: the fixed Sr. No. slots and the default label +
// the batch_analysis test_key each slot reads when the party has no spec row
// pinning a different source.
//
// qcSourceField is the key read from batch_analysis.test_results. A party spec
// row's `parameter` OVERRIDES this (that is how row 1 becomes CS2-purity for one
// customer and toluene-insolubility for another). Slots whose default source is
// null (e.g. the 170-mesh sub-row) have NO batch_analysis key at all — if a
// party specs them, the resolver reports a GAP rather than printing a blank.
// =============================================================================

export type MeshVariant = "150/100" | "88/170" | "75/200" | "45/325";

export interface CoaCatalogRow {
  /** Sr. No. on the certificate (1-based). Mesh sub-rows share sr with a/b/c. */
  sr: number;
  /** Sub-letter for the mesh group (a/b/c), else undefined. */
  sub?: "a" | "b" | "c";
  /** Default printed label (overridden by the party spec's parameter_label). */
  defaultLabel: string;
  /**
   * batch_analysis.test_results key this slot reads by default. A matching party
   * spec row's `parameter` wins. NULL = the slot has no QC source field at all;
   * if a party specs it, that is a reportable gap (e.g. 88µ/170 mesh).
   */
  qcSourceField: string | null;
  /**
   * C11: decimals printed for the ACTUAL value on the certificate. undefined =
   * print the stored value as-is. Defaults below come from the two real
   * certificates (MRF #395, Dalmia #400); Ganesh's full COA set is pending, so
   * each is a one-number change here.
   */
  decimals?: number;
  /**
   * Other batch_analysis fields this slot may print INSTEAD of qcSourceField,
   * chosen by which one the party's spec rows cover. First match wins; the
   * default field wins if the party specs it.
   */
  altSourceFields?: Array<{ field: string; decimals?: number; method?: string }>;
  /**
   * Standard TEST METHOD printed for this parameter on every COA. Fixed per
   * parameter (taken from the issued JSCI/QC/17 certificates) - not entered by
   * hand and not taken from the party spec. Omitted = the certificates leave
   * the Method cell blank for this parameter.
   */
  method?: string;
}

// Standard methods exactly as printed on the certificates (en dash as in the doc).
export const METHOD_IS_6655  = "IS \u2013 6655";
export const METHOD_IS_7086  = "IS \u2013 7086";
// Every certificate prints the 325-mesh method with a plain hyphen.
export const METHOD_IS_7086_325 = "IS - 7086";
export const METHOD_OIL      = "GTIC F \u2013 2405";

// ─── Per-party decimals + test method (from the issued certificates) ───────
//
// Source: "COA OF MRF, CEAT, ETC. WITH DIFF ADDRESS" (27 issued COAs) +
// official raw material specification sheets from each customer.
// For each party the number of decimals printed for every parameter, and the
// test method that must appear on that party's COA, is taken from their spec
// sheet. Used by BOTH the Batch Analysis form (the calculated answer) and the
// COA (preview + PDF), so the chemist sees exactly what will be printed.
//
// A parameter not listed for a party falls back to the slot default in
// COA_CATALOG; a party not listed at all uses the catalog defaults.
export interface PartyFieldFormat {
  decimals?: number;
  method?: string;
}

// CEAT plants and the "A/C CEAT" resellers (R5299, R108).
// Spec sheet Ref: CL/RM/R5299/06 and CL/RM/R108/06 (31.08.2021).
// All parameters use ASTM methods as per spec sheet.
// Mesh is on RESIDUE basis (0.00 / 0.077 / 8.590) → 3 decimals for 200/325.
const CEAT_FORMAT: Record<string, PartyFieldFormat> = {
  purity_percent:    { decimals: 2, method: "ASTM D4578" },
  acidity_percent:   { decimals: 4, method: "ASTM D4569" },
  ash_percent:       { decimals: 3, method: "ASTM D4574" },
  mesh100_pct:       { decimals: 2, method: "ASTM D4572" },
  mesh200_pct:       { decimals: 3, method: "ASTM D4572" },
  mesh325_pct:       { decimals: 3, method: "ASTM D4572" },
  oil_percent:       { decimals: 2, method: "ASTM D4573" },
  melting_point:     { decimals: 1, method: "IS:1618-1972" },
  sg_value:          { decimals: 3 },
  heat_loss_percent: { decimals: 3, method: "ASTM D4571" },
};

// MRF M2615 — Spec sheet C-TC-RMSPEC-CHE-M2615 (19/10/2021).
// ASTM methods from spec; mesh printed as % PASSING.
const MRF_FORMAT: Record<string, PartyFieldFormat> = {
  purity_percent:    { decimals: 2, method: "ASTM D4578" },
  acidity_percent:   { decimals: 4, method: "ASTM D4569" },
  ash_percent:       { decimals: 3, method: "ASTM D4574" },
  mesh100_pct:       { decimals: 2, method: "ASTM D4572" },
  mesh200_pct:       { decimals: 2, method: "ASTM D4572" },
  mesh325_pct:       { decimals: 2, method: "ASTM D4572" },
  oil_percent:       { decimals: 2, method: "GTICF 2405" },
  melting_point:     { decimals: 1 },
  sg_value:          { decimals: 3 },
  heat_loss_percent: { decimals: 3, method: "ASTM D4571" },
};

// Apollo Tyres 160108 — Spec sheet code 160108 (01/07/2017).
// All supplementary parameters use ASTM methods from spec sheet.
const APOLLO_FORMAT: Record<string, PartyFieldFormat> = {
  total_sulphur_percent:  { decimals: 2, method: "ASTM D4239" },
  heat_loss_percent:      { decimals: 3, method: "ASTM D4571" },
  ash_percent:            { decimals: 3, method: "ASTM D4574" },
  mesh100_pct:            { decimals: 3, method: "ASTM D4572" },
  mesh200_pct:            { decimals: 3, method: "ASTM D4572" },
  acidity_percent:        { decimals: 4, method: "ASTM D4569" },
  oil_percent:            { decimals: 3, method: "ASTM D4573" },
  insolubility_toluene:   { decimals: 3, method: "ASTM D1766" },
};

// JK Tyre JKI-108 — Spec sheet KS41.01-FR.01 (01.08.2012).
// Mandatory test: Wet sieve 100 mesh (D-4572) and 200 mesh (D-4572).
// Other test: Sp.Gravity (D-1617), Oil content (D-4573), Acidity (D-4569),
// Ash (D-4574), Heat loss (D-4571). Solubility in CS2: no ASTM on spec.
const JK_FORMAT: Record<string, PartyFieldFormat> = {
  mesh100_pct:       { decimals: 3, method: "ASTM D-4572" },
  mesh200_pct:       { decimals: 3, method: "ASTM D-4572" },
  purity_percent:    { decimals: 2 },
  sg_value:          { decimals: 3, method: "ASTM D-1617" },
  oil_percent:       { decimals: 2, method: "ASTM D-4573" },
  acidity_percent:   { decimals: 4, method: "ASTM D-4569" },
  ash_percent:       { decimals: 3, method: "ASTM D-4574" },
  heat_loss_percent: { decimals: 3, method: "ASTM D-4571" },
};

// Birla Tyre BT-CS01 — Spec sheet DERL/Birla Tyre, Rev 01 (01.01.2016).
// ASTM methods as per spec. Bulk density: MP/009/P.
// 170-mesh stored on mesh200 key (structural limitation noted).
const BIRLA_FORMAT: Record<string, PartyFieldFormat> = {
  insolubility_toluene: { decimals: 3, method: "ASTM D 4578" },
  ash_percent:          { decimals: 3, method: "ASTM D 4574" },
  heat_loss_percent:    { decimals: 3, method: "ASTM D 4571" },
  acidity_percent:      { decimals: 4, method: "ASTM D 4569" },
  mesh200_pct:          { decimals: 2, method: "ASTM D 4572" },
  oil_percent:          { decimals: 2, method: "ASTM D 4573" },
  bd_value:             { decimals: 0, method: "MP/009/P" },
};

// BKT (Balkrishna Industries) — Spec sheet VPP/01/S031/2 (07.12.2021).
// No test methods listed on spec sheet — all blank (reference information only).
const BKT_FORMAT: Record<string, PartyFieldFormat> = {
  heat_loss_percent: { decimals: 3 },
  ash_percent:       { decimals: 3 },
  melting_point:     { decimals: 1 },
  purity_percent:    { decimals: 2 },
  oil_percent:       { decimals: 2 },
  sg_value:          { decimals: 3 },
};

// LANXESS — Spec sheet PROC-000057210 v3.0 (05/03/2025).
// In-house methods: RCH-QA-PR-003 (assay/purity), RCH-QA-PR-006 (ash).
// No standard method for melting point, sieve, or oil on spec.
const LANXESS_FORMAT: Record<string, PartyFieldFormat> = {
  purity_percent:    { decimals: 2, method: "RCH-QA-PR-003" },
  ash_percent:       { decimals: 3, method: "RCH-QA-PR-006" },
  melting_point:     { decimals: 1 },
  mesh200_pct:       { decimals: 3 },
  oil_percent:       { decimals: 2 },
};

// Bridgestone uses its own ZEN-Z-ZAI-551 standard; methods exactly as on
// their spec sheets (WE-10: 4410-2013S00272 Issue 2; WE-15: code 115 BX).
const BRIDGESTONE_FORMAT: Record<string, PartyFieldFormat> = {
  total_sulphur_percent:  { decimals: 2, method: "ZEN-Z-ZAI-551-112.1" },
  oil_percent:            { decimals: 2, method: "ZEN-Z-ZAI-551-110.1 GTIC F-2405" },
  ash_percent:            { decimals: 3, method: "ZEN-Z-ZAI-551-106 IS-6655" },
  heat_loss_percent:      { decimals: 3, method: "ZEN-Z-ZAI-551-105.2 IS-6655" },
  free_acid_percent:      { decimals: 5, method: "ZEN-Z-ZAI-551-111.1 IS-6655" },
  purity_percent:         { decimals: 3, method: "ZEN-Z-ZAI-551-109.1 IS-6655" },
  mesh100_pct:            { decimals: 3, method: "ZEN-Z-ZAI-551-107.2 IS-7086" },
  melting_point:          { decimals: 1 },
  acetone_solubility:     { decimals: 2 },
};

export const PARTY_COA_FORMAT: Readonly<Record<string, Record<string, PartyFieldFormat>>> = {
  // CEAT R5299 uses GTIC F 2405 for oil (without hyphen); R108 uses GTIC F - 2405.
  "Ceat R5299":     { ...CEAT_FORMAT, oil_percent: { decimals: 2, method: "GTIC F 2405" } },
  "Ceat 108":       { ...CEAT_FORMAT, oil_percent: { decimals: 2, method: "GTIC F - 2405" } },
  M2615:            MRF_FORMAT,
  "Apollo 160108":  APOLLO_FORMAT,
  "JKI-108":        JK_FORMAT,
  LANXESS:          LANXESS_FORMAT,
  BKT:              BKT_FORMAT,
  "BT-CS01":        BIRLA_FORMAT,
  "WE-10":          BRIDGESTONE_FORMAT,
  "WE-15":          BRIDGESTONE_FORMAT,
  // Kremoint, Punjab Chem, UPL: no test methods on their spec sheets.
  // Catalog defaults (IS – 6655 / IS – 7086) will apply.
};

/** Catalog default decimals/method for a batch_analysis field (slot or alternate). */
function catalogFormatFor(field: string): PartyFieldFormat {
  for (const slot of COA_CATALOG) {
    if (slot.qcSourceField === field) return { decimals: slot.decimals, method: slot.method };
    const alt = slot.altSourceFields?.find((a) => a.field === field);
    if (alt) return { decimals: alt.decimals, method: alt.method };
  }
  return {};
}

/** Decimals for `field` as printed on `party`'s COA (party override, else catalog default). */
export function coaDecimalsFor(party: string | null | undefined, field: string): number | undefined {
  const p = party ? PARTY_COA_FORMAT[party]?.[field] : undefined;
  return p?.decimals ?? catalogFormatFor(field).decimals;
}

/** Standard test method for `field` on `party`'s COA (party override, else catalog standard). */
export function coaMethodFor(party: string | null | undefined, field: string): string | undefined {
  const p = party ? PARTY_COA_FORMAT[party]?.[field] : undefined;
  return p?.method ?? catalogFormatFor(field).method;
}

/**
 * Format a COA actual. Passing-basis mesh rows that are exactly 100 print as
 * "100" (as on every MRF certificate), never "100.00".
 */
export function formatCoaValue(value: number, decimals: number | undefined, passing = false): string {
  const s = decimals != null ? value.toFixed(decimals) : String(value);
  return passing && Number(s) === 100 ? "100" : s;
}

/**
 * Spec parameters that are the SAME measurement under another name.
 * Migration 073 removed Moisture from Final Inspection ("use Heat Loss
 * instead"), so a party spec that says moisture_percent is certified from the
 * Heat Loss result (same crucible method: (W - (W2 - E)) / W x 100).
 */
export const SPEC_PARAMETER_ALIASES: Readonly<Record<string, string>> = {
  moisture_percent: "heat_loss_percent",
};

/** Return `specs` with aliased parameters renamed (never overriding a real row). */
export function applySpecAliases<T extends { parameter: string }>(specs: T[]): T[] {
  const have = new Set(specs.map((s) => s.parameter));
  return specs.map((s) => {
    const target = SPEC_PARAMETER_ALIASES[s.parameter];
    return target && !have.has(target) ? { ...s, parameter: target } : s;
  });
}

/**
 * The 12 fixed Sr. slots. Mesh (Sr 4) expands to three sub-rows. The default
 * mesh variants match the MRF layout (150/100, 75/200, 45/325); a party whose
 * spec pins a different mesh (e.g. Dalmia's 88/170) overrides via its spec row.
 */
export const COA_CATALOG: CoaCatalogRow[] = [
  { sr: 1,  defaultLabel: "% Purity solubility in CS2",        qcSourceField: "purity_percent", decimals: 2,
    // Sr 1 is "Insoluble in Toluene" for parties that spec that instead of CS2
    // purity (Apollo, Birla/Dalmia ...). The party's spec decides which field prints.
    method: METHOD_IS_6655,
    altSourceFields: [{ field: "insolubility_toluene", decimals: 3, method: METHOD_IS_6655 }] },
  { sr: 2,  defaultLabel: "% Acidity as H2SO4",                qcSourceField: "acidity_percent", decimals: 4, method: METHOD_IS_6655,
    // Bridgestone (WE-10 / WE-15) specs "Free acid (as H2SO4)" measured by its
    // own method (mL x F x 0.00049 / W x 100); printed at stored precision.
    altSourceFields: [{ field: "free_acid_percent", method: "ZEN-Z-ZAI-551-111.1, IS-6655" }] },
  { sr: 3,  defaultLabel: "% Ash content",                     qcSourceField: "ash_percent", decimals: 3, method: METHOD_IS_6655 },
  // Sr 4 — Mesh size (three sub-rows). Defaults = MRF variant.
  { sr: 4, sub: "a", defaultLabel: "% passing on wet sieve (150µ) 100 mesh", qcSourceField: "mesh100_pct", method: METHOD_IS_7086 },
  { sr: 4, sub: "b", defaultLabel: "% passing on wet sieve (75µ) 200 mesh",  qcSourceField: "mesh200_pct", decimals: 2, method: METHOD_IS_7086 },
  { sr: 4, sub: "c", defaultLabel: "% passing on wet sieve (45µ) 325 mesh",  qcSourceField: "mesh325_pct", decimals: 2, method: METHOD_IS_7086_325 },
  { sr: 5,  defaultLabel: "% Oil content",                     qcSourceField: "oil_percent", decimals: 2, method: METHOD_OIL },
  { sr: 6,  defaultLabel: "Melting Point °C",                  qcSourceField: "melting_point", decimals: 1 },
  { sr: 7,  defaultLabel: "Sp. Gravity @25°C",                 qcSourceField: "sg_value", decimals: 3 },
  { sr: 8,  defaultLabel: "% Heat of loss at 70°C 2 hrs.",     qcSourceField: "heat_loss_percent", decimals: 3, method: METHOD_IS_6655 },
  { sr: 9,  defaultLabel: "% Alkalinity (as NaOH)",            qcSourceField: "alkalinity_naoh", method: METHOD_IS_6655,
    // Dalmia prints Bulk Density (g/l) at Sr 9 instead of Alkalinity.
    altSourceFields: [{ field: "bd_value", decimals: 0, method: METHOD_IS_6655 }] },
  { sr: 10, defaultLabel: "% Total Sulphur Content",           qcSourceField: "total_sulphur_percent" },
  { sr: 11, defaultLabel: "% Acetone Solubility",              qcSourceField: "acetone_solubility" },
  { sr: 12, defaultLabel: "Softening Point °C",                qcSourceField: "softening_point" },
];

/**
 * Known batch_analysis (SULPHUR_POWDER phase 'B') test_result keys. A party spec
 * whose `parameter` is NOT in this set has NO QC source field, so the resolver
 * reports it as a gap (do NOT silently print "-" for a customer-required row).
 *
 * Confirmed from migrations 001 (phase B seed) + 040. Notably absent: any
 * 88µ/170-mesh key — Dalmia's 170-mesh row therefore has no QC source and is a
 * reportable gap until added to the Final Inspection form.
 */
export const BATCH_ANALYSIS_KEYS: ReadonlySet<string> = new Set([
  "purity_percent",
  "acidity_percent",
  "free_acid_percent",
  "ash_percent",
  "moisture_percent",
  "mesh100_pct",
  "mesh200_pct",
  "mesh325_pct",
  "oil_percent",
  "melting_point",
  "sg_value",
  "bd_value",
  "heat_loss_percent",
  "alkalinity_naoh",
  "total_sulphur_percent",
  "insolubility_toluene",
  "softening_point",
  "acetone_solubility",
]);

/** Header fields the Batch Analysis page stuffs into test_results JSONB. */
export const BATCH_HEADER_KEYS = {
  lotNo:   "lot_no",
  mfgDate: "mfg_date",
  jobNo:   "job_no",
  srNo:    "sr_no",
  shift:   "shift",
} as const;

/**
 * Max batches on one COA. Real MRF certificates (e.g. #467 Kottayam) carry 5
 * batches, so 5 is the hard cap. Beyond 3 the per-batch Actual columns get
 * narrow; the PDF shrinks the actual-column font for 4–5 batches.
 */
export const MAX_BATCHES_PER_COA = 5;
/** Soft warning threshold — most COAs are <= 3 batches. */
export const BATCH_WARN_THRESHOLD = 3;

// ─── Company letterhead (verbatim from the current JSCI/QC/17 form) ─────────
export const COA_LETTERHEAD = {
  companyName: "JAISHIL SULPHUR & CHEMICAL INDUSTRIES",
  tagline:     "MANUFACTURER'S OF SULPHUR POWDER:",
  // Text taken from the reference COAs ("COA OF MRF, CEAT, ETC. WITH DIFF ADDRESS").
  // The docx has "forties Hospital" (typo); the scanned certificates read "Fortis".
  office: [
    "Office: 202/203, Pratik Industrial Estate, 2nd fl.,",
    "Bhandup - Goregaon Link Rd., Near Fortis Hospital,",
    "Bhandup, Mumbai - 400078.",
    "Phone: 61407900  FAX: 61407979",
    "E-Mail: jaishil@vsnl.net/jaishila20@gmail.com.",
  ],
  factory: [
    "Factory: Plot NO. A/20/1, PHASE 1, M.I.D.C.,",
    "Dombivli (East) 421203, Dist. Thane.",
    "Phone: 2471391/6454979",
  ],
  title:  "TEST REPORT OF SULPHUR POWDER",
  footer: "DOC NO. JSCI/QC/17 · REV-00 · DATE 01/01/2024",
} as const;
