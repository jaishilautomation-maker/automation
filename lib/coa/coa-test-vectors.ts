// =============================================================================
// COA Test Vectors (from TASK A-20/1)
//
// Provisional formulae verification:
//   C5: Heat loss = (A - B) / (A - C) × 100
//   C6: Insoluble = (gross - tare) / sample × 100
//
// Test inputs and expected outputs.
// =============================================================================

import { calculateHeatLoss, calculateInsolubleInToluene } from "./coa-formatters";

/**
 * TEST C5: Heat loss formula
 * Input:  C=20.0000, A=30.0000, B=29.9900
 * Expected: 0.10 %
 * Formula: (A - B) / (A - C) = (30.0000 - 29.9900) / (30.0000 - 20.0000)
 *                             = 0.0100 / 10 = 0.001 = 0.10 %
 */
export function testHeatLossFormula(): void {
  const result = calculateHeatLoss(30.0000, 29.9900, 20.0000);
  const expected = 0.10;
  if (result === null || Math.abs(result - expected) > 0.0001) {
    console.error(`Heat Loss test FAILED: got ${result}, expected ${expected}`);
  } else {
    console.log("✓ Heat Loss formula verified: 0.10 %");
  }
}

/**
 * TEST C6: Insoluble in Toluene formula
 * Input:  sample=10.0000, tare=25.0000, gross=25.0150
 * Expected: 0.15 %
 * Formula: (gross - tare) / sample × 100
 *         = (25.0150 - 25.0000) / 10.0000 × 100
 *         = 0.0150 / 10 × 100 = 0.15 %
 */
export function testInsolubleInTolueneFormula(): void {
  const result = calculateInsolubleInToluene(10.0000, 25.0000, 25.0150);
  const expected = 0.15;
  if (result === null || Math.abs(result - expected) > 0.0001) {
    console.error(`Insoluble Toluene test FAILED: got ${result}, expected ${expected}`);
  } else {
    console.log("✓ Insoluble in Toluene formula verified: 0.15 %");
  }
}

/**
 * TEST C1: Mesh basis conversion (passing ↔ retained)
 * Input:  M (retained %)=20, m (should be passing)=0.7811
 * Expected: passing = 96.0945, retained = 3.9055
 * Formula: passing = (M - m) / M × 100
 *         retained = m / M × 100
 */
export function testMeshBasisConversion(): void {
  const M = 20;
  const m = 0.7811;
  const passing = ((M - m) / M) * 100;
  const retained = (m / M) * 100;

  const expectedPassing = 96.0945;
  const expectedRetained = 3.9055;

  if (Math.abs(passing - expectedPassing) > 0.001) {
    console.error(`Mesh Passing test FAILED: got ${passing}, expected ${expectedPassing}`);
  } else {
    console.log(`✓ Mesh basis passing verified: ${passing.toFixed(4)} %`);
  }

  if (Math.abs(retained - expectedRetained) > 0.001) {
    console.error(`Mesh Retained test FAILED: got ${retained}, expected ${expectedRetained}`);
  } else {
    console.log(`✓ Mesh basis retained verified: ${retained.toFixed(4)} %`);
  }
}
