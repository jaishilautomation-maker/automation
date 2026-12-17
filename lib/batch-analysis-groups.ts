// =============================================================================
// Batch Analysis Parameter Groups Generator
//
// Generates parameter input/output groupings dynamically based on party code
// and PARTY_PARAM_ORDER. Each group shows:
//   - Heading (parameter label)
//   - Input fields (raw inputs for calculation)
//   - Auto-calculated output (result_key)
// =============================================================================

import { PARTY_PARAM_ORDER, BATCH_ANALYSIS_PARAMS } from "./reports/batch-analysis-params";
import type { QcTestDefinition } from "./types";

export interface ParameterGroup {
  heading: string;
  inputKeys: string[];
  resultKey: string;
}

/**
 * Generate parameter groups for a party in COA order
 * @param partyCode - party_code (e.g., 'Ceyenar', 'Rubber', 'Jayam')
 * @param testDefs - full set of QC test definitions
 * @returns array of ParameterGroup ordered by party's COA sequence
 */
export function generateParameterGroups(
  partyCode: string | null,
  testDefs: QcTestDefinition[]
): ParameterGroup[] {
  if (!partyCode || !PARTY_PARAM_ORDER[partyCode]) {
    return [];
  }

  const orderedKeys = PARTY_PARAM_ORDER[partyCode];
  const groups: ParameterGroup[] = [];

  for (const resultKey of orderedKeys) {
    // Find the parameter definition in BATCH_ANALYSIS_PARAMS
    const param = BATCH_ANALYSIS_PARAMS.find(p => p.resultKey === resultKey);
    if (!param) continue;

    // Find the QC test definition for this result key
    const testDef = testDefs.find(t => t.test_key === resultKey);
    if (!testDef) continue;

    groups.push({
      heading: param.label,
      inputKeys: param.rawInputs,
      resultKey: resultKey,
    });
  }

  return groups;
}

/**
 * Get display label for a raw input key
 * (e.g., 'purity_e' → 'Empty crucible E (g)')
 */
export function inputLabel(key: string): string {
  const labels: Record<string, string> = {
    // Purity inputs
    purity_e: "Empty crucible E (g)",
    purity_w1: "Sample taken W1 (g)",
    purity_w2: "Empty + residue W2 (g)",

    // Ash inputs
    ash_m1: "Residue M1 (g)",
    ash_m: "Sample M (g)",

    // Acidity inputs
    acidity_v1: "Titre material V1 (mL)",
    acidity_v2: "Titre blank V2 (mL)",
    acidity_n: "Normality N",
    acidity_m: "Sample M (g)",

    // Mesh inputs
    mesh100_m: "100 Mesh sample M (g)",
    mesh100_m_ret: "100 Mesh retained m (g)",
    mesh170_m: "170 Mesh sample M (g)",
    mesh170_m_ret: "170 Mesh retained m (g)",
    mesh200_m: "200 Mesh sample M (g)",
    mesh200_m_ret: "200 Mesh retained m (g)",
    mesh325_m: "325 Mesh sample M (g)",
    mesh325_m_ret: "325 Mesh retained m (g)",

    // Oil inputs
    oil_mass_loss: "Oil mass loss (g)",
    oil_original_mass: "Oil original mass (g)",

    // Heat loss inputs
    heat_loss_temp: "Heat loss temp (°C)",
    heat_loss_crucible: "Empty crucible E (g)",
    heat_loss_m_before: "Sample taken W (g)",
    heat_loss_w2: "Crucible + residue W2 (g)",

    // Specific gravity inputs
    sg_w1: "SG W1",
    sg_w2: "SG W2",
    sg_w3: "SG W3",
    sg_w4: "SG W4",
    sg_sl: "SG of liquid",

    // Bulk density inputs
    bd_mass: "Bulk density mass (g)",
    bd_volume: "Bulk density volume (mL)",

    // Free acid inputs
    free_acid_ml: "0.01 mol/L NaOH consumed (mL)",
    free_acid_f: "Factor F of 0.01 mol/L NaOH",
    free_acid_m: "Original sample mass (g)",
  };

  return labels[key] || key.replace(/_/g, " ");
}
