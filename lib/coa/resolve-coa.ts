// =============================================================================
// COA resolver — turn (batch numbers + party) into fully-resolved rows.
//
// Shared by BOTH the live preview (client) and the submit path (server), so the
// previewed table and the saved snapshot are guaranteed identical. Pure
// functions: callers supply the already-fetched data (batches, specs); this
// does the mapping, per-batch pass/fail, averaging/precision, and gap/guard
// detection. No DB or network here.
//
// Pass/fail logic mirrors the Batch Analysis page exactly:
//   fail  if (min != null && v < min) OR (max != null && v > max)
//   pass  otherwise (when a spec + numeric value exist)
//   none  no spec, or no/NaN value
// =============================================================================

import {
  COA_CATALOG,
  BATCH_ANALYSIS_KEYS,
  BATCH_HEADER_KEYS,
  PARTY_COA_FORMAT,
  limitDpFor,
  applySpecAliases,
  cleanPurityLabel,
  cleanTextResult,
  heatLossLabelFor,
  type CoaCatalogRow,
} from "./catalog";
import { PARTY_PARAM_ORDER as REPORT_PARTY_ORDER } from "../reports/batch-analysis-params";

/** A party spec row as stored in coa_customer_specs (095 adds per-party capabilities). */
export interface CoaSpec {
  parameter:        string;        // == qc_source_field (batch_analysis test_key)
  parameter_label:  string;        // display label on the certificate
  unit:             string | null;
  min_value:        number | null;
  max_value:        number | null;
  target_value:     number | null;
  test_method:      string | null;
  remarks:          string | null;
  sort_order:       number | null;
  needs_verification: boolean;
  /**
   * When true, the ACTUAL for this (mesh) row is printed as % PASSING
   * (= 100 - retained) instead of the % retained stored in batch_analysis, and
   * the spec min/max are compared on that passing basis. Used by MRF. Optional
   * so callers that don't select the column still type-check.
   */
  display_as_passing?: boolean;
  // ─ C1–C7 Capabilities (095) ──────────────────────────────────────────
  mesh_basis?:        "passing" | "retained" | "selectable";
  result_mode?:       "numeric" | "complies" | "numeric_and_complies";
  is_hidden_row?:     boolean;
  editable_at_coa?:   boolean;
  container_type?:    "Crucible" | "Petri dish";
  heat_loss_temp?:    number;         // 70, 65, 105 etc.
  fixed_pass_text?:   string;         // e.g. "Clear solution – complies"
  is_calculation_input?: boolean;
}

/** A resolved batch: its number + the batch_analysis.test_results JSONB. */
export interface ResolvedBatch {
  batchNumber: string;
  /** null when no batch_analysis row was found for this batch number. */
  testResults: Record<string, unknown> | null;
  lotNo:   string | null;
  mfgDate: string | null;        // ISO date or null
  partyCode: string | null;      // batch_analysis.party_code (the batch's own party)
}

export type RowStatus = "pass" | "fail" | "none";

export interface ResolvedActual {
  batchNumber: string;
  /** Raw numeric value, or null if the batch has no value for this field. */
  value:  number | null;
  /** Original string from test_results — preserves ranges like "121-122" and text like "Naphthenic Oil". */
  rawValue?: string;
  status: RowStatus;
}

export interface ResolvedRow {
  sr:        number;
  sub?:      "a" | "b" | "c" | "d";
  /** Heading printed above a sub-row group (e.g. "Mesh size"). */
  groupLabel?: string;
  /** Print decimals for the Min / Max limits (as on the customer's COA); undefined = as stored. */
  minDp?:    number;
  maxDp?:    number;
  label:     string;
  qcSourceField: string | null;
  min:       number | null;
  max:       number | null;
  method:    string | null;
  remarks:   string | null;
  /** One entry per batch (per-batch columns — the confirmed layout). */
  actuals:   ResolvedActual[];
  /** Unit from the party spec row (e.g. "%", "°C"), null if none. */
  unit?:     string | null;
  /** Average across batches that have a value, at source precision. "-" if none. */
  average:   string;
  /** Does this row carry a party spec at all? */
  hasSpec:   boolean;
  needsVerification: boolean;
  /** C11: decimals for the printed actual (undefined = as stored). */
  decimals?: number;
  /** True when the actual is printed as % PASSING (100 - retained). */
  passing?: boolean;
  /** Overall row status (fail if ANY batch fails). */
  rowStatus: RowStatus;
  // ─ C1–C7 Capabilities (095) ──────────────────────────────────────────
  /** C1: mesh basis (passing | retained | selectable). */
  meshBasis?: "passing" | "retained" | "selectable";
  /** C2: how the result is printed (numeric | complies | numeric_and_complies). */
  resultMode?: "numeric" | "complies" | "numeric_and_complies";
  /** C3: not printed; not required in Batch Analysis / Final Inspection. */
  isHidden?: boolean;
  /** C4: value typed at COA generation, not from QC. */
  editableAtCoa?: boolean;
  /** C5: heat-loss container type. */
  containerType?: "Crucible" | "Petri dish";
  /** C5: heat-loss temperature (70, 65, 105 etc.). */
  heatLossTemp?: number;
  /** Fixed text printed instead of numeric actual (e.g., "Clear solution – complies"). */
  fixedPassText?: string;
  /** C4–C6: this row is an input to a multi-row formula, not printed independently. */
  isCalculationInput?: boolean;
}

export interface ResolveResult {
  rows: ResolvedRow[];
  /** Batch numbers with no finalized batch_analysis record. */
  missingBatches: string[];
  /** Party spec rows whose qc_source_field has no batch_analysis key (gaps). */
  gaps: Array<{ label: string; field: string }>;
  /** Rows where at least one batch is out of spec. */
  outOfSpec: Array<{ label: string; batchNumber: string; value: number | string }>;
  /** Convenience flags for the UI/API guards. */
  anyMissing:   boolean;
  anyGap:       boolean;
  anyOutOfSpec: boolean;
  noSpecRows:   boolean;
  /** Lot no(s) and mfg date(s) collected from the batches. */
  lotNos:   string[];
  mfgDates: string[];
  /**
   * Expiry = EARLIEST mfg date + 2 years (ISO yyyy-mm-dd), or null if no mfg
   * date resolved. Earliest (not latest) so the certificate never claims a
   * longer shelf life than the oldest batch in the lot actually has.
   */
  expiryDate: string | null;
}

// ─── helpers ────────────────────────────────────────────────────────────────

function num(v: unknown): number | null {
  if (v == null || v === "") return null;
  const n = typeof v === "number" ? v : parseFloat(String(v));
  return Number.isFinite(n) ? n : null;
}

function statusFor(v: number | null, min: number | null, max: number | null): RowStatus {
  if (v == null) return "none";
  if (min == null && max == null) return "none";
  if (min != null && v < min) return "fail";
  if (max != null && v > max) return "fail";
  return "pass";
}

/** Count decimal places in a raw source value's string form. */
function decimals(v: unknown): number {
  if (v == null) return 0;
  const s = String(v);
  const dot = s.indexOf(".");
  return dot < 0 ? 0 : s.length - dot - 1;
}

/** Average of present values, printed at the HIGHEST source precision. */
function averageAtSourcePrecision(raws: unknown[]): string {
  const present = raws.filter((r) => num(r) != null);
  if (present.length === 0) return "-";
  const sum = present.reduce<number>((a, r) => a + (num(r) as number), 0);
  const maxDp = Math.max(...present.map(decimals));
  return (sum / present.length).toFixed(maxDp);
}

// ─── main resolver ────────────────────────────────────────────────────────────

/**
 * @param batches  resolved batches, in the order the user added them
 * @param specs    the selected party's coa_customer_specs rows
 */
export function resolveCoa(
  batches: ResolvedBatch[],
  rawSpecs: CoaSpec[],
  /** The party being certified; selects its decimals + test methods (PARTY_COA_FORMAT). */
  partyCode?: string | null,
): ResolveResult {
  // A party spec for "moisture" is certified from Heat Loss (migration 073).
  const specs = applySpecAliases(rawSpecs);
  const missingBatches = batches.filter((b) => b.testResults == null).map((b) => b.batchNumber);

  // Index specs by their qc_source_field (parameter) for override lookup.
  const specByField = new Map<string, CoaSpec>();
  for (const s of specs) specByField.set(s.parameter, s);

  // A party may spec a field that is NOT in the fixed catalog slots at all; we
  // still want to surface its gap if it has no batch_analysis key. Collect every
  // spec field, mark those with no QC source as gaps.
  const gaps: ResolveResult["gaps"] = [];
  for (const s of specs) {
    if (!BATCH_ANALYSIS_KEYS.has(s.parameter)) {
      gaps.push({ label: s.parameter_label, field: s.parameter });
    }
  }

  const outOfSpec: ResolveResult["outOfSpec"] = [];
  
  // Resolve all catalog slots first
  const allRows: ResolvedRow[] = [];
  for (const slot of COA_CATALOG) {
    const row = resolveSlot(slot, batches, specByField, partyCode ?? null);
    for (const a of row.actuals) {
      if (a.status === "fail" && (a.value != null || a.rawValue)) {
        outOfSpec.push({ label: row.label, batchNumber: a.batchNumber, value: a.value ?? a.rawValue ?? "" });
      }
    }
    allRows.push(row);
  }

  // Filter to only rows the party actually specs (hasSpec = true) and NOT hidden
  // This removes unnecessary parameters not in the party's document
  // The Appearance slot prints only for Jayam and Birla (BT-CS01); every other
  // party keeps its existing layout.
  const specedRows = allRows.filter(
    r => r.hasSpec && !r.isHidden &&
      // Parties added through "Add Party" have no fixed layout: they print Appearance when they spec it.
      (r.qcSourceField !== "colour_appearance" || partyCode === "Jayam" || partyCode === "BT-CS01" || partyCode === "LANXESS" || partyCode === "UPL" ||
        (!!partyCode && !(partyCode in REPORT_PARTY_ORDER))) &&
      // Ceyenar: the 325 mesh row prints only when a 325 mesh result was entered.
      !(partyCode === "Ceyenar" && r.qcSourceField === "mesh325_pct" &&
        r.actuals.every((a) => a.value == null && !a.rawValue)),
  );

  // Sort rows according to party's document order (from batch-analysis-params.ts)
  // This ensures the COA PDF matches the batch analysis form order exactly.
  const rows = sortRowsByPartyOrder(specedRows, partyCode ?? null);
  
  // C3: Renumber Sr. No. sequentially (1..n) over the printed rows only.
  // Hidden rows are excluded so there are no gaps. Mesh sub-rows (a/b/c/d)
  // share the Sr. number of their group and must NOT increment the counter.
  // Two or more consecutive mesh rows form one "Mesh size" group printed as
  // a) / b) / c) under a single Sr. No., as on the issued COAs (MRF, CEAT,
  // Ceyenar, Rubber). A lone mesh row, and the Bridgestone / Jayam layouts
  // (separate numbered rows), stay as normal rows.
  const groupMesh = partyCode !== "WE-10" && partyCode !== "WE-15" && partyCode !== "Jayam";
  // Grouped rows share one Sr. No. and a heading row. Mesh rows -> "Mesh size";
  // UPL's specification sheet also groups "Dry sieve test (%w/w)" and
  // "Impurities content (ppm)" (a / b / c / d under a single Sr. No.).
  const UPL_ROW_GROUPS: Record<string, string> = {
    bss25_pct: "Dry sieve test (%w/w)", bss30_pct: "Dry sieve test (%w/w)",
    lead_ppm: "Impurities content (ppm)", arsenic_ppm: "Impurities content (ppm)",
    cadmium_ppm: "Impurities content (ppm)", mercury_ppm: "Impurities content (ppm)",
  };
  const groupOf = (r: ResolvedRow): string | null => {
    if (groupMesh && /^mesh\d+_pct$/.test(r.qcSourceField ?? "")) return "Mesh size";
    if (partyCode === "UPL" && r.qcSourceField && UPL_ROW_GROUPS[r.qcSourceField]) {
      return UPL_ROW_GROUPS[r.qcSourceField];
    }
    return null;
  };
  const flat = rows.map((r) => ({ ...r, sub: undefined as ResolvedRow["sub"] }));
  const renumberedRows: ResolvedRow[] = [];
  let srCounter = 0;
  for (let i = 0; i < flat.length; i++) {
    srCounter += 1;
    const g = groupOf(flat[i]);
    if (g) {
      let j = i;
      while (j < flat.length && groupOf(flat[j]) === g) j++;
      const run = flat.slice(i, j);
      const subs = ["a", "b", "c", "d"] as const;
      run.forEach((m, k) => renumberedRows.push({
        ...m, sr: srCounter,
        sub: run.length > 1 ? subs[k] : undefined,
        groupLabel: run.length > 1 ? g : undefined,
      }));
      i = j - 1;
      continue;
    }
    renumberedRows.push({ ...flat[i], sr: srCounter });
  }

  const lotNos = Array.from(
    new Set(batches.map((b) => b.lotNo).filter((x): x is string => !!x && x.trim() !== "")),
  );
  const mfgDates = batches
    .map((b) => b.mfgDate)
    .filter((x): x is string => !!x && x.trim() !== "");

  return {
    rows: renumberedRows,
    missingBatches,
    gaps,
    outOfSpec,
    anyMissing:   missingBatches.length > 0,
    anyGap:       gaps.length > 0,
    anyOutOfSpec: outOfSpec.length > 0,
    noSpecRows:   specs.length === 0,
    lotNos,
    mfgDates,
    expiryDate:   expiryFromMfgDates(mfgDates),
  };
}

/**
 * Sort resolved rows to match the party's document order.
 * Uses PARTY_PARAM_ORDER from batch-analysis-params.ts (same order as batch form).
 */
function sortRowsByPartyOrder(rows: ResolvedRow[], partyCode: string | null): ResolvedRow[] {
  if (!partyCode) return rows;

  // Import the order mapping (same as batch analysis form uses)
  // Party order maps qcSourceField → position in document
  const PARTY_PARAM_ORDER: Record<string, string[]> = {
    "WE-10": [
      "mesh200_pct", "mesh100_pct", "insoluble_pct_bridgestone", "ash_percent",
      "heat_loss_percent", "free_acid_percent", "colour_appearance", "oil_percent",
      "softening_point", "acetone_solubility", "melting_point", "total_sulphur_percent", "oil_type",
    ],
    "WE-15": [
      "mesh200_pct", "mesh100_pct", "insoluble_pct_bridgestone", "ash_percent",
      "heat_loss_percent", "free_acid_percent", "colour_appearance", "oil_percent",
      "softening_point", "acetone_solubility", "melting_point", "total_sulphur_percent", "oil_type",
    ],
    "Ceat R5299": [
      "purity_percent", "acidity_percent", "ash_percent",
      "mesh100_pct", "mesh200_pct", "mesh325_pct",
      "oil_percent", "melting_point", "sg_value", "heat_loss_percent",
    ],
    "M2615": [
      "purity_percent", "acidity_percent", "ash_percent",
      "mesh100_pct", "mesh200_pct", "mesh325_pct",
      "oil_percent", "melting_point", "sg_value", "heat_loss_percent",
    ],
    // Exact order of the Birla spec sheet (BT Code CS 01).
    "BT-CS01": [
      "colour_appearance", "insolubility_toluene", "ash_percent", "heat_loss_percent",
      "acidity_percent", "mesh170_pct", "bd_value", "oil_percent",
    ],
    "Ceat 108": [
      "purity_percent", "acidity_percent", "ash_percent",
      "mesh100_pct", "mesh200_pct", "sg_value", "heat_loss_percent",
    ],
    // Ceyenar issued COA #202 order.
    "Ceyenar": [
      "purity_percent", "active_ingredient_percent", "acidity_percent", "ash_percent",
      "mesh100_pct", "mesh200_pct", "heat_loss_percent", "melting_point",
    ],
    // Punjab Chemicals order (moisture is certified from heat_loss_percent).
    "Punjab": [
      "purity_percent", "melting_point", "heat_loss_percent", "ash_percent",
      "acidity_percent", "mesh325_pct", "total_sulphur_percent",
    ],
    // Customer spec-sheet order (same as the Batch Analysis form / inspection report).
    "Apollo 160108": [
      "total_sulphur_percent", "heat_loss_percent", "ash_percent", "mesh100_pct", "mesh200_pct",
      "acidity_percent", "oil_percent", "insolubility_toluene", "sg_value",
    ],
    "BKT": [
      "purity_percent", "heat_loss_percent", "ash_percent", "melting_point",
      "mesh100_pct", "mesh200_pct", "oil_percent", "sg_value",
    ],
    "JKI-108": [
      "mesh100_pct", "mesh200_pct", "purity_percent", "sg_value",
      "oil_percent", "acidity_percent", "ash_percent", "heat_loss_percent",
    ],
    // Kremoint Pharma: Water, Residue on ignition, Assay, Acidity, mesh, melting (migration 127).
    "Kremoint": [
      "heat_loss_percent", "ash_percent", "purity_percent", "acidity_percent",
      "mesh100_pct", "mesh200_pct", "mesh325_pct", "melting_point",
    ],
    // UPL specification sheet order (migration 124).
    "UPL": [
      "colour_appearance", "purity_percent", "heat_loss_percent", "ph_10pct", "bd_gcm3",
      "bss25_pct", "bss30_pct", "lead_ppm", "arsenic_ppm", "cadmium_ppm", "mercury_ppm",
    ],
    // LANXESS RCH-QA-SP-113 specification order.
    "LANXESS": [
      "colour_appearance", "melting_point", "purity_percent", "ash_percent",
      "mesh200_pct", "oil_percent",
    ],
    // Jayam Certificate of Analysis order (Batch 1115 reference COA).
    "Jayam": [
      "colour_appearance", "purity_percent", "mesh325_pct", "mesh200_pct",
      "heat_loss_percent", "melting_point", "oil_percent",
    ],
  };

  const docOrder = PARTY_PARAM_ORDER[partyCode];
  if (!docOrder) return rows;

  // Build rank map: qcSourceField → position
  const rank = new Map<string, number>();
  docOrder.forEach((key, i) => rank.set(key, i));

  // Sort rows by rank (fields in doc order first, then others in original order)
  const sorted = [...rows].sort((a, b) => {
    const aRank = a.qcSourceField ? (rank.get(a.qcSourceField) ?? 9999) : 9999;
    const bRank = b.qcSourceField ? (rank.get(b.qcSourceField) ?? 9999) : 9999;
    return aRank - bRank;
  });

  // Re-number Sr sequentially (1, 2, 3…) to match the party's document
  // The catalog Sr numbers are for the generic COA; party docs have their own numbering.
  return sorted.map((r, i) => ({ ...r, sr: i + 1, sub: undefined }));
}

function resolveSlot(
  slot: CoaCatalogRow,
  batches: ResolvedBatch[],
  specByField: Map<string, CoaSpec>,
  partyCode: string | null,
): ResolvedRow {
  // Which spec applies to this slot? The spec whose parameter equals the slot's
  // qcSourceField wins; otherwise the first alternate the party specs (that is
  // how row 1 switches between CS2-purity and toluene-insolubility).
  let field: string | null = slot.qcSourceField;
  let slotDecimals = slot.decimals;
  let slotMethod = slot.method;
  let spec = field ? specByField.get(field) : undefined;
  if (!spec) {
    for (const alt of slot.altSourceFields ?? []) {
      const altSpec = specByField.get(alt.field);
      if (altSpec) { spec = altSpec; field = alt.field; slotDecimals = alt.decimals; slotMethod = alt.method; break; }
    }
  }

  let label = cleanPurityLabel(spec?.parameter_label ?? slot.defaultLabel);
  if (field === "heat_loss_percent") {
    const temps = batches.map((b) => b.testResults?.["heat_loss_temp"]).filter((t) => t != null).map(String);
    label = heatLossLabelFor(label, temps);
  }
  const min    = spec?.min_value ?? null;
  const max    = spec?.max_value ?? null;
  // Decimals + test method: the party's own format from its issued COAs
  // (PARTY_COA_FORMAT, e.g. Bridgestone's ZEN-Z-ZAI methods), else the slot
  // standard. Never the free-text method stored on the party spec row. A
  // parameter with no method prints blank, as on the certificates.
  const partyFmt = partyCode && field ? PARTY_COA_FORMAT[partyCode]?.[field] : undefined;
  // Jayam's certificate prints values as measured (4.9, 0.1, 117, 0), not padded.
  const decimals = partyCode === "Jayam" ? undefined : (partyFmt?.decimals ?? slotDecimals);
  const method = partyFmt?.method ?? slotMethod ?? null;
  const remarks = spec?.remarks ?? null;
  const hasSpec = !!spec;
  const needsVerification = spec?.needs_verification ?? false;
  // MRF mesh rows report % PASSING = 100 - retained. Transform both the printed
  // value and the raw used for averaging; min/max are already on the passing
  // basis in the spec, so pass/fail compares the transformed value directly.
  const asPassing = spec?.display_as_passing === true;
  const toDisplay = (raw: unknown): { value: number | null; rawForAvg: unknown } => {
    const retained = num(raw);
    if (!asPassing) return { value: retained, rawForAvg: raw };
    if (retained == null) return { value: null, rawForAvg: raw };
    // Round to the source precision so float noise (100 - 1.37 = 98.63000000000001)
    // never reaches the printed value or the AVG column.
    const rs = String(raw);
    const dp = rs.includes(".") ? rs.length - rs.indexOf(".") - 1 : 0;
    const passing = Number((100 - retained).toFixed(dp));
    // keep source precision: 100 - retained preserves decimals of retained
    return { value: passing, rawForAvg: passing };
  };

  const rawPerBatch: unknown[] = [];
  const actuals: ResolvedActual[] = batches.map((b) => {
    const raw = field && b.testResults ? b.testResults[field] : undefined;
    const { value, rawForAvg } = toDisplay(raw);
    rawPerBatch.push(rawForAvg);
    const rawValue = raw != null && raw !== "" ? cleanTextResult(field, String(raw)) : undefined;
    // A typed "Does not comply" result must block a COA just like an out-of-spec number.
    const failsText = value == null && rawValue != null && /^does not comply/i.test(rawValue.trim());
    return { batchNumber: b.batchNumber, value, rawValue, status: failsText ? "fail" as const : statusFor(value, min, max) };
  });

  const rowStatus: RowStatus = actuals.some((a) => a.status === "fail")
    ? "fail"
    : actuals.some((a) => a.status === "pass")
      ? "pass"
      : "none";

  return {
    sr: slot.sr,
    sub: slot.sub,
    label,
    qcSourceField: field,
    min,
    max,
    minDp: limitDpFor(partyCode, field).min,
    maxDp: limitDpFor(partyCode, field).max,
    method,
    remarks,
    unit: spec?.unit ?? null,
    actuals,
    average: averageAtSourcePrecision(rawPerBatch),
    hasSpec,
    needsVerification,
    decimals,
    passing: asPassing,
    rowStatus,
    // ─ C1–C7 Capabilities (095) ──────────────────────────────────────────
    meshBasis: spec?.mesh_basis,
    resultMode: spec?.result_mode,
    isHidden: spec?.is_hidden_row,
    editableAtCoa: spec?.editable_at_coa,
    containerType: spec?.container_type,
    heatLossTemp: spec?.heat_loss_temp,
    fixedPassText: spec?.fixed_pass_text,
    isCalculationInput: spec?.is_calculation_input,
  };
}

/**
 * Parse a date that may be ISO (yyyy-mm-dd) or dd-mm-yyyy into a Date (UTC), or
 * null if unparseable.
 */
function parseFlexibleDate(s: string): Date | null {
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (iso) return new Date(Date.UTC(+iso[1], +iso[2] - 1, +iso[3]));
  const dmy = /^(\d{2})-(\d{2})-(\d{4})/.exec(s);
  if (dmy) return new Date(Date.UTC(+dmy[3], +dmy[2] - 1, +dmy[1]));
  const t = Date.parse(s);
  return Number.isNaN(t) ? null : new Date(t);
}

/**
 * Expiry = EARLIEST mfg date + 2 years, returned as ISO yyyy-mm-dd. Earliest so
 * the certificate never over-states shelf life for the oldest batch in the lot.
 * Returns null if no mfg date parses.
 */
/**
 * Default Code No. for a party. Ceyenar: "2615" when a 325 mesh result is
 * entered for any selected batch, otherwise "Rubber Grade". Every other party
 * keeps its stored default (parties.code_number).
 */
export function defaultCodeNumberFor(
  partyCode: string | null | undefined,
  batches: ResolvedBatch[],
  storedDefault: string | null,
): string | null {
  if (partyCode === "Ceyenar") {
    const has325 = batches.some((b) => {
      const v = b.testResults?.["mesh325_pct"];
      return v !== undefined && v !== null && String(v).trim() !== "";
    });
    return has325 ? "2615" : "Rubber Grade";
  }
  if (partyCode === "Kremoint") return storedDefault?.trim() ? storedDefault : "2615";
  if (partyCode === "Garware") return storedDefault?.trim() ? storedDefault : "2615";
  if (partyCode === "BKT") return storedDefault?.trim() ? storedDefault : "M2615";
  if (partyCode === "Punjab") return storedDefault?.trim() ? storedDefault : "2615";
  if (partyCode === "Jayam") return storedDefault?.trim() ? storedDefault : "Rubber Grade";
  return storedDefault;
}

export function expiryFromMfgDates(mfgDates: string[]): string | null {
  const parsed = mfgDates.map(parseFlexibleDate).filter((d): d is Date => d != null);
  if (parsed.length === 0) return null;
  const earliest = parsed.reduce((a, b) => (a.getTime() <= b.getTime() ? a : b));
  const exp = new Date(Date.UTC(earliest.getUTCFullYear() + 2, earliest.getUTCMonth(), earliest.getUTCDate()));
  const p = (n: number) => String(n).padStart(2, "0");
  return `${exp.getUTCFullYear()}-${p(exp.getUTCMonth() + 1)}-${p(exp.getUTCDate())}`;
}

/** Pull lot_no / mfg_date out of a batch_analysis.test_results JSONB blob. */
export function headerFromTestResults(tr: Record<string, unknown> | null): {
  lotNo: string | null;
  mfgDate: string | null;
} {
  if (!tr) return { lotNo: null, mfgDate: null };
  const lot = tr[BATCH_HEADER_KEYS.lotNo];
  const mfg = tr[BATCH_HEADER_KEYS.mfgDate];
  return {
    lotNo:   lot != null && String(lot).trim() !== "" ? String(lot) : null,
    mfgDate: mfg != null && String(mfg).trim() !== "" ? String(mfg) : null,
  };
}
