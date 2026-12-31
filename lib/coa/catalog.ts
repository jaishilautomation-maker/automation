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
  /** Sub-letter for the mesh group (a/b/c/d), else undefined. */
  sub?: "a" | "b" | "c" | "d";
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
// Source: issued JSCI/QC/17 certificates (COA OF MRF-CEAT-ETC-WITH-DIFF-ADDRESS.docx).
// The certificates use IS methods, NOT ASTM — even though CEAT's spec sheet quotes ASTM.
// JSCI's issued paper COAs consistently print IS – 6655 / IS – 7086 for CEAT.
// R5299 mesh is RESIDUE basis; oil 2dp; melting 1dp; sp.gravity 3dp.
const CEAT_FORMAT: Record<string, PartyFieldFormat> = {
  purity_percent:    { decimals: 2 },
  acidity_percent:   { decimals: 4 },
  ash_percent:       { decimals: 3 },
  mesh100_pct:       { decimals: 2 },
  mesh200_pct:       { decimals: 3 },
  mesh325_pct:       { decimals: 3 },
  oil_percent:       { decimals: 2 },
  melting_point:     { decimals: 1 },
  sg_value:          { decimals: 3 },
  heat_loss_percent: { decimals: 3 },
};

// MRF M2615 — issued JSCI/QC/17 COAs print IS methods, GTICF 2405 (no space) for oil.
// All 7 required rows must be reported (Sl 1-7 from the spec sheet).
// Mesh on PASSING basis; oil 2–3dp (use 3 to match issued #467 Kottayam 1.064).
const MRF_FORMAT: Record<string, PartyFieldFormat> = {
  purity_percent:    { decimals: 2 },
  acidity_percent:   { decimals: 4 },
  ash_percent:       { decimals: 3 },
  mesh100_pct:       { decimals: 2 },
  mesh200_pct:       { decimals: 2 },
  mesh325_pct:       { decimals: 2 },
  oil_percent:       { decimals: 3, method: "GTICF 2405" },
  melting_point:     { decimals: 2 },
  sg_value:          { decimals: 3 },
  heat_loss_percent: { decimals: 3 },
};

// Apollo Tyres 160108 — no issued JSCI COA in reference file; use IS methods
// (JSCI standard) since Apollo has not provided a preferred COA format.
const APOLLO_FORMAT: Record<string, PartyFieldFormat> = {
  total_sulphur_percent:  { decimals: 2, method: "ASTM D 4239" },
  heat_loss_percent:      { decimals: 3, method: "ASTM D 4571" },
  ash_percent:            { decimals: 3, method: "ASTM D 4574" },
  mesh100_pct:            { decimals: 3, method: "ASTM D 4572" },
  mesh200_pct:            { decimals: 3, method: "ASTM D 4572" },
  acidity_percent:        { decimals: 4, method: "ASTM D 4569" },
  oil_percent:            { decimals: 2, method: "ASTM D 4573" },
  insolubility_toluene:   { decimals: 3, method: "ASTM D 1766" },
  sg_value:               { decimals: 3 },
};

// JK Tyre JKI-108 — no issued JSCI COA in reference file; IS methods (JSCI standard).
const JK_FORMAT: Record<string, PartyFieldFormat> = {
  mesh100_pct:       { decimals: 3 },
  mesh200_pct:       { decimals: 3 },
  purity_percent:    { decimals: 2 },
  sg_value:          { decimals: 3 },
  oil_percent:       { decimals: 2 },
  acidity_percent:   { decimals: 4 },
  ash_percent:       { decimals: 3 },
  heat_loss_percent: { decimals: 3 },
};

// Birla Tyre BT-CS01 — issued JSCI COA (Dalmia Bharat, BT CODE: CS01) uses IS methods.
// 170-mesh (88µm) now has its own key mesh170_pct (migration 084).
// Test methods: exactly as on the Birla spec sheet (TEST METHODS column).
const BIRLA_FORMAT: Record<string, PartyFieldFormat> = {
  insolubility_toluene: { decimals: 3, method: "ASTM D 4578" },
  ash_percent:          { decimals: 3, method: "ASTM D 4574" },
  heat_loss_percent:    { decimals: 3, method: "ASTM D 4571" },
  acidity_percent:      { decimals: 4, method: "ASTM D 4569" },
  mesh170_pct:          { decimals: 2, method: "ASTM D 4572" },
  bd_value:             { decimals: 0, method: "MP/009/P" },
  oil_percent:          { decimals: 2, method: "ASTM D 4573" },
};

// BKT (Balkrishna Industries) — no issued JSCI COA in reference file.
// No test methods on spec sheet — all blank.
const BKT_FORMAT: Record<string, PartyFieldFormat> = {
  heat_loss_percent: { decimals: 3 },
  ash_percent:       { decimals: 3 },
  melting_point:     { decimals: 1 },
  purity_percent:    { decimals: 2 },
  oil_percent:       { decimals: 2 },
  sg_value:          { decimals: 3 },
};

// LANXESS — in-house methods on spec sheet; no issued JSCI COA in reference file.
const LANXESS_FORMAT: Record<string, PartyFieldFormat> = {
  purity_percent:    { decimals: 2 },
  ash_percent:       { decimals: 3 },
  melting_point:     { decimals: 1 },
  mesh200_pct:       { decimals: 3 },
  oil_percent:       { decimals: 2 },
};

// UPL — methods (MOA) as on UPL's specification sheet.
const UPL_FORMAT: Record<string, PartyFieldFormat> = {
  colour_appearance: { method: "Visual" },
  purity_percent:    { decimals: 2, method: "UPL Internal" },
  heat_loss_percent: { decimals: 2, method: "CIPAC MT 30.1" },
  ph_10pct:          { decimals: 1, method: "CIPAC MT 75.3" },
  bd_gcm3:           { decimals: 2, method: "UPL Internal" },
  bss25_pct:         { decimals: 2, method: "CIPAC MT 59.1" },
  bss30_pct:         { decimals: 2, method: "CIPAC MT 59.1" },
  lead_ppm:          { method: "UPL Internal" },
  arsenic_ppm:       { method: "UPL Internal" },
  cadmium_ppm:       { method: "UPL Internal" },
  mercury_ppm:       { method: "UPL Internal" },
};

// Bridgestone — ZEN-Z-ZAI methods as printed on the TWO issued JSCI COAs in
// the reference file (Test Report No. 1001 and 809, Grade WE-10).
// BLOCKED from automated generation until a custom renderer is built.
const BRIDGESTONE_FORMAT: Record<string, PartyFieldFormat> = {
  total_sulphur_percent:  { decimals: 2, method: "ZEN-Z-ZAI-551-112.1" },
  oil_percent:            { decimals: 2, method: "ZEN-Z-ZAI-551-110.1 GTIC F-2450" },
  ash_percent:            { decimals: 3, method: "ZEN-Z-ZAI-551-106" },
  heat_loss_percent:      { decimals: 3, method: "ZEN-Z-ZAI-551-105.2 ,IS-6655" },
  free_acid_percent:      { decimals: 5, method: "ZEN-Z-ZAI-551-111.1,IS-6655" },
  purity_percent:         { decimals: 3, method: "ZEN-Z-ZAI-551-109.1,IS-6655" },
  mesh100_pct:            { decimals: 3, method: "ZEN-Z-ZAI-551-107.2, IS-7086" },
  melting_point:          { decimals: 1 },
  acetone_solubility:     { decimals: 2 },
};

// Ceyenar Chemical — issued COA #202 (14-06-2022). Soluble in CS2 and melting
// point print no method; decimals as printed (99.93, 0.0083, 0.071, 100 / 98.20,
// 0.075, 117.8).
const CEYENAR_FORMAT: Record<string, PartyFieldFormat> = {
  purity_percent:            { method: "" },
  active_ingredient_percent: { decimals: 2, method: METHOD_IS_6655 },
  acidity_percent:           { decimals: 4, method: METHOD_IS_6655 },
  ash_percent:               { decimals: 3, method: METHOD_IS_6655 },
  mesh100_pct:               { decimals: 2, method: METHOD_IS_7086 },
  mesh200_pct:               { decimals: 2, method: METHOD_IS_7086 },
  heat_loss_percent:         { decimals: 3, method: METHOD_IS_6655 },
  melting_point:             { decimals: 1, method: "" },
};

// Garware Bestretch — issued JSCI/QC/17 COA #875 (14-12-2022): IS methods on the
// wet chemistry rows, blank method on oil / melting / SG / sulphur / acetone / softening.
const GARWARE_FORMAT: Record<string, PartyFieldFormat> = {
  purity_percent:        { decimals: 2, method: METHOD_IS_6655 },
  acidity_percent:       { decimals: 4, method: METHOD_IS_6655 },
  ash_percent:           { decimals: 3, method: METHOD_IS_6655 },
  mesh100_pct:           { decimals: 2, method: METHOD_IS_7086 },
  mesh200_pct:           { decimals: 2, method: METHOD_IS_7086 },
  mesh325_pct:           { decimals: 2, method: METHOD_IS_7086_325 },
  oil_percent:           { decimals: 2, method: "" },
  melting_point:         { decimals: 1, method: "" },
  sg_value:              { decimals: 3, method: "" },
  heat_loss_percent:     { decimals: 3, method: METHOD_IS_6655 },
  alkalinity_naoh:       { method: METHOD_IS_6655 },
  total_sulphur_percent: { method: "" },
  acetone_solubility:    { method: "" },
  softening_point:       { method: "" },
};

export const PARTY_COA_FORMAT: Readonly<Record<string, Record<string, PartyFieldFormat>>> = {
  Ceyenar:          CEYENAR_FORMAT,
  Garware:          GARWARE_FORMAT,
  // CEAT R5299 uses "GTIC F 2405" (no hyphen); R108 uses "GTIC F - 2405".
  // Exactly as printed on the issued certificates.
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
  UPL:              UPL_FORMAT,
  // Kremoint, Punjab Chem: no issued JSCI COA; catalog defaults apply.
};

/**
 * Purity label as measured. The reference COAs print
 * "% Purity solubility in CS2, insoluble in CS2, Insoluble in Toluene." with
 * the last two struck through; only CS2 solubility is measured, so only
 * "% Purity solubility in CS2" is printed.
 */
export function cleanPurityLabel(label: string): string {
  return label.replace(/,\s*insolub\w*\s+in\s+CS2\s*,\s*insolub\w*\s+in\s+toluene\.?/i, "").trim();
}

/**
 * Heat-loss label with only the temperature(s) actually used. The reference
 * prints "% Heat of loss at 65°C/70°C/105°C 2 hrs." with the unused ones struck
 * through; we print e.g. "% Heat of loss at 70°C 2 hrs.". `temps` are the
 * heat_loss_temp values of the batches on the COA (default 70 when none).
 */
export function heatLossLabelFor(label: string, temps: string[]): string {
  const used = Array.from(new Set(temps.map((t) => t.trim()).filter((t) => /^\d+$/.test(t))));
  const shown = (used.length ? used : ["70"]).map((t) => `${t}°C`).join("/");
  return label.replace(/\d+\s*°?\s*C(\s*\/\s*\d+\s*°?\s*C)+/i, shown);
}

/** Catalog default decimals/method for a batch_analysis field (slot or alternate). */
function catalogFormatFor(field: string): PartyFieldFormat {
  for (const slot of COA_CATALOG) {
    if (slot.qcSourceField === field) return { decimals: slot.decimals, method: slot.method };
    const alt = slot.altSourceFields?.find((a) => a.field === field);
    if (alt) return { decimals: alt.decimals, method: alt.method };
  }
  return {};
}

/**
 * Decimals used to PRINT the spec limits (Min / Max columns), taken from each
 * customer's own issued COA / specification sheet (e.g. Garware "99.50",
 * "0.020", "0.17"; Ceyenar "99.00", "0.1", "0.30"). A limit with no entry
 * prints as stored (99.5, 0.02 ...). Keys are the QC source field.
 */
type LimitDp = { min?: number; max?: number };
export const PARTY_LIMIT_DP: Readonly<Record<string, Record<string, LimitDp>>> = {
  Garware: {
    purity_percent: { min: 2 }, acidity_percent: { max: 3 }, ash_percent: { max: 2 }, melting_point: { min: 0 },
  },
  Ceyenar: {
    active_ingredient_percent: { min: 2 }, acidity_percent: { max: 1 }, ash_percent: { max: 1 },
    mesh200_pct: { min: 2 }, heat_loss_percent: { max: 2 }, melting_point: { min: 0, max: 0 },
  },
  "Apollo 160108": {
    total_sulphur_percent: { min: 2 }, heat_loss_percent: { max: 3 }, ash_percent: { max: 3 },
    mesh100_pct: { max: 3 }, mesh200_pct: { max: 3 }, acidity_percent: { max: 3 },
    oil_percent: { min: 3, max: 3 }, insolubility_toluene: { max: 3 },
  },
  "JKI-108": {
    mesh100_pct: { max: 2 }, mesh200_pct: { min: 1, max: 1 }, purity_percent: { min: 1 },
    oil_percent: { min: 2, max: 2 }, acidity_percent: { max: 2 }, ash_percent: { max: 2 }, heat_loss_percent: { max: 2 },
  },
  "Ceat R5299": {
    purity_percent: { min: 1 }, acidity_percent: { max: 2 }, heat_loss_percent: { max: 2 }, ash_percent: { max: 2 },
    melting_point: { min: 0, max: 0 }, oil_percent: { min: 1, max: 1 },
    mesh100_pct: { max: 2 }, mesh200_pct: { max: 2 }, mesh325_pct: { max: 1 },
  },
  "Ceat 108": {
    purity_percent: { min: 1 }, acidity_percent: { max: 2 }, heat_loss_percent: { max: 2 }, ash_percent: { max: 2 },
    mesh100_pct: { max: 2 }, mesh200_pct: { max: 2 },
  },
  M2615: {
    heat_loss_percent: { max: 2 }, ash_percent: { max: 2 }, acidity_percent: { max: 2 }, purity_percent: { min: 0 },
    mesh100_pct: { min: 0 }, mesh200_pct: { min: 0 }, mesh325_pct: { min: 0 },
    melting_point: { min: 0, max: 0 }, sg_value: { min: 2, max: 2 },
  },
  BKT: {
    heat_loss_percent: { max: 2 }, ash_percent: { max: 2 }, melting_point: { min: 0, max: 0 },
    mesh100_pct: { min: 2 }, mesh200_pct: { min: 0, max: 0 }, purity_percent: { min: 2 },
    oil_percent: { min: 1, max: 2 }, sg_value: { min: 2, max: 2 },
  },
  LANXESS: {
    melting_point: { min: 0 }, purity_percent: { min: 1 }, ash_percent: { max: 1 },
    mesh200_pct: { max: 1 }, oil_percent: { min: 1, max: 1 },
  },
  "BT-CS01": {
    insolubility_toluene: { max: 2 }, ash_percent: { max: 2 }, heat_loss_percent: { max: 2 },
    acidity_percent: { max: 2 }, mesh170_pct: { max: 2 }, bd_value: { min: 0 }, oil_percent: { min: 1, max: 1 },
  },
  Kremoint: {
    heat_loss_percent: { max: 1 }, ash_percent: { max: 1 }, purity_percent: { min: 2, max: 2 },
  },
  Punjab: {
    purity_percent: { min: 1 }, melting_point: { min: 0, max: 0 }, heat_loss_percent: { max: 2 },
    ash_percent: { max: 2 }, acidity_percent: { max: 3 }, mesh325_pct: { min: 0 }, total_sulphur_percent: { min: 2 },
  },
  UPL: {
    purity_percent: { min: 1 }, heat_loss_percent: { max: 1 }, ph_10pct: { min: 1, max: 1 },
    bd_gcm3: { min: 2, max: 2 }, bss25_pct: { min: 1 }, bss30_pct: { min: 1 },
    lead_ppm: { max: 0 }, arsenic_ppm: { max: 0 }, cadmium_ppm: { max: 0 }, mercury_ppm: { max: 0 },
  },
};

/** Print decimals for the Min / Max spec limits of `field` on `party`'s COA (undefined = as stored). */
export function limitDpFor(party: string | null | undefined, field: string | null | undefined): LimitDp {
  return (party && field ? PARTY_LIMIT_DP[party]?.[field] : undefined) ?? {};
}

/** Decimals for `field` as printed on `party`'s COA (party override, else catalog default). */
export function coaDecimalsFor(party: string | null | undefined, field: string): number | undefined {
  const p = party ? PARTY_COA_FORMAT[party]?.[field] : undefined;
  return p?.decimals ?? catalogFormatFor(field).decimals;
}

/** Fixes known misspellings in typed text results so every document prints them correctly. */
export function cleanTextResult(field: string | null | undefined, v: string): string {
  return field === "oil_type" ? v.replace(/napthenic/gi, "Naphthenic") : v;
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
    // Bridgestone uses a different 2-input formula for insoluble content (direct measurement).
    method: METHOD_IS_6655,
    altSourceFields: [
      { field: "insolubility_toluene", decimals: 3, method: METHOD_IS_6655 },
      { field: "insoluble_pct_bridgestone", decimals: 3, method: "ZEN-Z-ZAI-551-109.1,IS-6655" }
    ] },
  // Ceyenar prints "Active Ingredient (Sulphur content)" right after Soluble in CS2.
  { sr: 1,  defaultLabel: "Active Ingredient (Sulphur content)", qcSourceField: "active_ingredient_percent", decimals: 2, method: METHOD_IS_6655 },
  { sr: 2,  defaultLabel: "% Acidity as H2SO4",                qcSourceField: "acidity_percent", decimals: 4, method: METHOD_IS_6655,
    // Bridgestone (WE-10 / WE-15) specs "Free acid (as H2SO4)" measured by its
    // own method (mL x F x 0.00049 / W x 100); printed at stored precision.
    altSourceFields: [{ field: "free_acid_percent", method: "ZEN-Z-ZAI-551-111.1, IS-6655" }] },
  { sr: 3,  defaultLabel: "% Ash content",                     qcSourceField: "ash_percent", decimals: 3, method: METHOD_IS_6655 },
  // Sr 4 — Mesh size (three sub-rows). Defaults = MRF variant.
  { sr: 4, sub: "a", defaultLabel: "% passing on wet sieve (150µ) 100 mesh", qcSourceField: "mesh100_pct", method: METHOD_IS_7086 },
  { sr: 4, sub: "d", defaultLabel: "% residue on wet sieve (88µ) 170 mesh", qcSourceField: "mesh170_pct", method: METHOD_IS_7086 },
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
  { sr: 13, defaultLabel: "Oil type (Oil used in Product)",    qcSourceField: "oil_type" },
  // Appearance: only printed for parties that use it in the standard layout
  // (currently Jayam; resolveCoa drops this slot for every other party).
  { sr: 14, defaultLabel: "Appearance",                        qcSourceField: "colour_appearance" },
  // UPL-only rows (migration 124). A slot prints only for a party that specs it.
  { sr: 15, defaultLabel: "pH (10% dispersion)",               qcSourceField: "ph_10pct" },
  { sr: 16, defaultLabel: "Bulk Density (g/cm3)",              qcSourceField: "bd_gcm3" },
  { sr: 17, defaultLabel: "Dry sieve test - 25 BSS Test sieve-Passing", qcSourceField: "bss25_pct" },
  { sr: 18, defaultLabel: "Dry sieve test - 30 BSS Test sieve-Passing", qcSourceField: "bss30_pct" },
  { sr: 19, defaultLabel: "Lead (Pb) (ppm)",                   qcSourceField: "lead_ppm" },
  { sr: 20, defaultLabel: "Arsenic (As) (ppm)",                qcSourceField: "arsenic_ppm" },
  { sr: 21, defaultLabel: "Cadmium (Cd) (ppm)",                qcSourceField: "cadmium_ppm" },
  { sr: 22, defaultLabel: "Mercury (Hg) (ppm)",                qcSourceField: "mercury_ppm" },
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
  "active_ingredient_percent",
  "acidity_percent",
  "free_acid_percent",
  "ash_percent",
  "moisture_percent",
  "mesh100_pct",
  "mesh170_pct",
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
  "insoluble_pct_bridgestone",   // Bridgestone 2-input direct insoluble measurement
  "colour_appearance",            // Appearance (Bridgestone: "Bright yellow powder")
  "oil_type",                      // Oil type (Bridgestone Sr 13 - text field)
  "ph_10pct", "bd_gcm3", "bss25_pct", "bss30_pct",   // UPL (migration 124)
  "lead_ppm", "arsenic_ppm", "cadmium_ppm", "mercury_ppm",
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
