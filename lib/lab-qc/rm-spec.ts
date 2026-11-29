// Raw material specification helpers (A-20, RM-SPEC-01).
//
// Pure functions shared by RM Receipt and RM QC.

import type { Material, RmQcSpec } from "@/lib/types";

/** The materials A-20 used before the specification document (fallback when migration 042 has not run). */
export const LEGACY_A20_RM_CODES = [
  "SULPHUR_POWDER", "ZINC_OXIDE", "CALCIUM_CHLORIDE", "TEBUCONAZOLE", "BORIC_POWDER", "K_GUM",
];

/**
 * TEMPORARY: Raw Material QC is delinked from Raw Material Receipt (A-20).
 *   false = a batch number can be tested without a receipt. If no batch with that number
 *           exists yet, QC creates it (batch_type rm) and saves the result against it.
 *   true  = the previous rule: the batch must already exist from a Raw Material Receipt.
 * Set back to true to relink. Nothing else needs to change.
 */
export const RM_QC_REQUIRES_RECEIPT = false;

/** Sulphur Powder is made at A-20/1: it is looked up in RM QC, never received here. */
export const SULPHUR_POWDER_CODE = "SULPHUR_POWDER";

export type SpecStatus = "pass" | "fail" | "none";

/** Alphabetical, case-insensitive. */
export function sortMaterials<T extends Pick<Material, "name">>(list: T[]): T[] {
  return [...list].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
}

/**
 * Pass/fail of one entered value against its specification.
 *   number  : within min / max (both optional, inclusive)
 *   select  : equals expected_value
 *   text    : never evaluated (qualitative, shown as text only)
 * An empty value is "none". Comparison uses the raw number (no rounding).
 */
export function evalSpec(spec: RmQcSpec, raw: string | undefined): SpecStatus {
  const v = (raw ?? "").trim();
  if (v === "") return "none";

  if (spec.expected_value != null) {
    return v.toLowerCase() === spec.expected_value.toLowerCase() ? "pass" : "fail";
  }
  if (spec.min_value == null && spec.max_value == null) return "none";

  const n = parseFloat(v);
  if (!Number.isFinite(n)) return "none";
  if (spec.min_value != null && n < Number(spec.min_value)) return "fail";
  if (spec.max_value != null && n > Number(spec.max_value)) return "fail";
  return "pass";
}

export interface SpecSummary {
  evaluated: number;
  passed: number;
  failed: number;
  /** "pass" when at least one parameter was evaluated and none failed; "fail" if any failed; else null. */
  result: "pass" | "fail" | null;
}

export function summariseSpecs(specs: RmQcSpec[], values: Record<string, string>): SpecSummary {
  let passed = 0, failed = 0;
  for (const s of specs) {
    const st = evalSpec(s, values[s.test_key]);
    if (st === "pass") passed += 1;
    else if (st === "fail") failed += 1;
  }
  const evaluated = passed + failed;
  return { evaluated, passed, failed, result: evaluated === 0 ? null : failed > 0 ? "fail" : "pass" };
}

/** One-line spec header for a material: "RM-SPEC-01 · Storage 25-40°C · Shelf life 60 months · CAS 1314-13-2". */
export function specHeaderLine(m: Material): string | null {
  const bits: string[] = [];
  if (m.spec_no) bits.push(m.spec_no);
  if (m.storage_condition) bits.push(`Storage ${m.storage_condition}`);
  if (m.shelf_life_months) bits.push(`Shelf life ${m.shelf_life_months} months`);
  if (m.cas_no) bits.push(`CAS ${m.cas_no}`);
  return bits.length ? bits.join(" · ") : null;
}
