// =============================================================================
// COA Formatters — C5–C7 date formats, container labels, and formula calculations
//
// C5: Heat loss container type (Crucible vs Petri dish)
// C6: Insoluble in Toluene calculation formula
// C7: COA date formats (Mon-YYYY or DD/MM/YYYY)
// =============================================================================

/**
 * C7: Format an ISO date (yyyy-mm-dd) according to the requested format.
 * @param iso ISO date string (yyyy-mm-dd), or null/"" for no date
 * @param format "Mon-YYYY" (Dec-2026) or "DD/MM/YYYY" (17/12/2026). Default "DD/MM/YYYY"
 * @returns Formatted date string, or "-" if iso is null/blank
 */
export function formatCoaDate(iso: string | null | undefined, format: "Mon-YYYY" | "DD/MM/YYYY" = "DD/MM/YYYY"): string {
  if (!iso || iso.trim() === "") return "-";

  const d = parseIsoDate(iso);
  if (!d) return iso; // Fallback: return as-is if unparseable

  if (format === "Mon-YYYY") {
    const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    return `${months[d.getUTCMonth()]}-${d.getUTCFullYear()}`;
  } else {
    // DD/MM/YYYY
    const dd = String(d.getUTCDate()).padStart(2, "0");
    const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
    const yyyy = d.getUTCFullYear();
    return `${dd}/${mm}/${yyyy}`;
  }
}

/**
 * C5: Heat loss label suffix based on container type and temperature.
 * @param containerType "Crucible" (default) or "Petri dish"
 * @param temp Temperature in °C (default 70)
 * @returns Label suffix, e.g. "in Crucible (70°C)" or "in Petri dish (70°C)"
 */
export function heatLossLabelSuffix(containerType: "Crucible" | "Petri dish" = "Crucible", temp: number = 70): string {
  return `in ${containerType} (${temp}°C)`;
}

/**
 * C5: Heat loss formula (provisional).
 * % = (A − B) / (A − C) × 100
 *   A = container + sample before heating
 *   B = container + sample after heating
 *   C = empty container
 * @returns Calculated heat loss %, or null if inputs invalid
 */
export function calculateHeatLoss(containerBefore: number, containerAfter: number, emptyContainer: number): number | null {
  const numerator = containerBefore - containerAfter;
  const denominator = containerBefore - emptyContainer;

  if (denominator === 0) return null; // Division by zero
  const result = (numerator / denominator) * 100;
  return Number.isFinite(result) ? result : null;
}

/**
 * C6: Insoluble in Toluene formula (provisional).
 * % = (gross − tare) / sample × 100
 *   sample = sample weight (g)
 *   tare = empty filter/crucible weight (g)
 *   gross = filter + dry residue weight (g)
 * @returns Calculated insoluble %, or null if inputs invalid
 */
export function calculateInsolubleInToluene(sampleWeight: number, tareWeight: number, grossWeight: number): number | null {
  if (sampleWeight === 0) return null; // Division by zero
  const residue = grossWeight - tareWeight;
  if (residue < 0) return null; // Invalid: gross < tare
  const result = (residue / sampleWeight) * 100;
  return Number.isFinite(result) ? result : null;
}

/**
 * C2: Derive compliance text from pass/fail status.
 * @param status "pass" | "fail" | "none"
 * @returns "complies", "does not comply", or "-"
 */
export function complianceText(status: "pass" | "fail" | "none"): string {
  switch (status) {
    case "pass":
      return "complies";
    case "fail":
      return "does not comply";
    default:
      return "-";
  }
}

/**
 * C1: Convert retained % to passing % (or vice versa).
 * @param value The retained or passing percentage
 * @param decimals Decimals to preserve in the result
 * @returns 100 - value, formatted to decimals
 */
export function invertMeshBasis(value: number, decimals: number = 2): string {
  const inverted = 100 - value;
  return inverted.toFixed(decimals);
}

// ─── Helper: parse ISO date safely ──────────────────────────────────────────

function parseIsoDate(s: string): Date | null {
  // Try ISO format: yyyy-mm-dd
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (iso) {
    return new Date(Date.UTC(+iso[1], +iso[2] - 1, +iso[3]));
  }

  // Try dd/mm/yyyy or dd-mm-yyyy
  const dmy = /^(\d{2})[/-](\d{2})[/-](\d{4})/.exec(s);
  if (dmy) {
    return new Date(Date.UTC(+dmy[3], +dmy[2] - 1, +dmy[1]));
  }

  return null;
}

/**
 * C1: Mesh basis decision logic for selectable rows.
 * When a row has mesh_basis = "selectable", the chemist picks "passing" or
 * "retained" at COA generation (stored in mesh_basis_choice). This function
 * applies that choice to the row's label and actual value.
 *
 * @param label Original label (e.g., "% residue on wet sieve (75µ) 200 mesh")
 * @param passing If true, label becomes "passing", value becomes 100 - retained
 * @param value The numeric actual from QC (assumed retained %)
 * @param decimals Decimals for formatting
 * @returns { label, value } with choice applied
 */
export function applyMeshChoice(
  label: string,
  passing: boolean,
  value: number | null,
  decimals: number = 2,
): { label: string; value: string | null } {
  if (value === null) {
    return { label, value: null };
  }

  const newValue = passing ? 100 - value : value;
  const newLabel = label
    .replace(/% residue on/, `% ${passing ? "passing" : "residue"} on`)
    .replace(/% passing on/, `% ${passing ? "passing" : "residue"} on`);

  return {
    label: newLabel,
    value: newValue.toFixed(decimals),
  };
}
