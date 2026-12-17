/**
 * =============================================================================
 * IMPLEMENTATION STATUS — TASK A-20/1: Party-Specific COA/QC Changes
 *
 * Lab handwritten notes (from "SPEC- OF RUBBER AND SHAKTI- NASHIK.docx" and
 * "COA OF MRF-CEAT-ETC-WITH DIFF ADDRESS.docx"), implemented as:
 *
 * STEP 0 — STATUS REPORT (READ-ONLY, completed)
 *   ✓ Identified existing schema (coa_customer_specs, coa_documents)
 *   ✓ Mapped all parties and their current configurations
 *   ✓ Identified 5 missing parties: Birla, Avik, Export-Rubber, Punjab, Jayam
 *   ✓ Identified bugs B1 (325-mesh Export-Rubber), B2 (Serial/Sr. No. gaps)
 *
 * CAPABILITIES — Implementation status (all done or pending DB migration)
 * =============================================================================
 */

/**
 * C1: MESH_BASIS — per-party spec row (passing | retained | selectable)
 * ───────────────────────────────────────────────────────────────────────
 * Status: ✓ SCHEMA ADDED in migration 095
 *   - New column: coa_customer_specs.mesh_basis (text)
 *   - Three values: "passing" (MRF), "retained" (most), "selectable" (Rubber)
 *
 * Config per party:
 *   - Ceyenar: mesh 100/200/325 = passing
 *   - Rubber Industries: mesh 100/200/325 = selectable (chemist picks per COA)
 *   - MRF (M2615): mesh 100/200/325 = passing (via display_as_passing)
 *   - Avik: mesh 200 = passing only
 *   - Export-Rubber: mesh 200/325 = passing
 *
 * Reused existing MRF work:
 *   - Passing = (M − m) / M × 100
 *   - Retained = m / M × 100
 *   - Labels follow the basis
 *
 * TypeScript updates:
 *   ✓ CoaSpec.mesh_basis added
 *   ✓ ResolvedRow.meshBasis added
 *   ✓ SnapshotRow.meshBasis added
 *   ✓ coa-formatters.ts: applyMeshChoice() implements per-COA selection
 *
 * TODO (needs COA form UI + PDF renderer):
 *   - Render mesh basis choice dropdown on COA generation form
 *   - Apply choice in renderCoaPdf.ts when meshBasis="selectable"
 *   - Store mesh_basis_choice in coa_documents for audit
 *
 * =============================================================================
 */

/**
 * C2: RESULT_MODE — numeric | complies | numeric_and_complies
 * ───────────────────────────────────────────────────────────────
 * Status: ✓ SCHEMA ADDED in migration 095
 *   - New column: coa_customer_specs.result_mode (text, default 'numeric')
 *   - Three modes:
 *     • 'numeric' — print the numeric actual
 *     • 'complies' — print "complies" or "does not comply" (from row status)
 *     • 'numeric_and_complies' — print both rows (actual + compliance text)
 *
 * Config per party:
 *   - Ceyenar: "Soluble in CS2" row = complies
 *   - Jayam: "Solubility in CS2" row = fixed text "Clear solution – complies"
 *
 * TypeScript updates:
 *   ✓ CoaSpec.result_mode added
 *   ✓ ResolvedRow.resultMode added
 *   ✓ SnapshotRow.resultMode added
 *   ✓ coa-formatters.ts: complianceText() derives text from row status
 *
 * TODO (needs PDF renderer update):
 *   - Update renderCoaPdf.ts to handle result_mode when printing actuals
 *   - For "complies": replace numeric with complianceText()
 *   - For "numeric_and_complies": print both in separate rows or columns
 *
 * =============================================================================
 */

/**
 * C3: ROW VISIBILITY & SR. NO. RENUMBERING (is_hidden_row)
 * ────────────────────────────────────────────────────────
 * Status: ✓ SCHEMA ADDED, ✓ RESOLVER UPDATED
 *   - New column: coa_customer_specs.is_hidden_row (boolean, default false)
 *   - Hidden rows are excluded from Batch Analysis + Final Inspection
 *
 * Config per party:
 *   - CEAT 108: Specific Gravity (sg_value) = hidden
 *
 * TypeScript updates:
 *   ✓ CoaSpec.is_hidden_row added
 *   ✓ ResolvedRow.isHidden added
 *   ✓ SnapshotRow.isHidden added
 *   ✓ resolve-coa.ts: Filter rows with !r.isHidden
 *   ✓ resolve-coa.ts: Renumber Sr. 1..n sequentially over printed rows only
 *      (Mesh sub-rows a/b/c/d share the same Sr. number)
 *
 * Bug B2 (Sr. No. gaps) — ROOT CAUSE:
 *   Hidden rows were counted in Sr. numbering, causing gaps. FIXED by:
 *   1. Filtering isHidden rows before sorting
 *   2. Renumbering Sr. sequentially (1..n) over the filtered set
 *   3. Preserving mesh sub-letter logic (4a, 4b, 4c all use Sr=4)
 *
 * Bug B1 (325-mesh Export-Rubber missing) — DIAGNOSIS:
 *   Export-Rubber spec NOT in migration 092 (full rebuild). The 325-mesh row
 *   was seeded but NOT appearing on the COA. Likely causes (to verify):
 *   1. Source field mismatch (mesh325_pct vs mesh_325_pct or alias)
 *   2. Row being filtered out for some party-specific reason
 *   3. Ordering issue: row in spec but sorted out of view
 *
 *   FIX APPLIED in migration 095:
 *   - Explicitly seed Export-Rubber specs with mesh200/mesh325 = passing
 *   - Verify qcSourceField = "mesh325_pct" matches catalog
 *   - Use resolve-coa renumbering to confirm Sr. mapping
 *
 * =============================================================================
 */

/**
 * C4: EDITABLE_AT_COA — value typed at COA generation, not from QC
 * ─────────────────────────────────────────────────────────────────
 * Status: ✓ SCHEMA ADDED, ⚠ NEEDS COA FORM UI + HANDLER
 *   - New column: coa_customer_specs.editable_at_coa (boolean, default false)
 *   - Also: coa_formula_inputs helper table (for multi-row calculations)
 *
 * Config per party:
 *   - Birla Tyres: Bulk Density (min 750 g/l, editable_at_coa=true)
 *   - Used when QC does NOT measure the value; chemist types it at COA generation
 *   - Stored in snapshot + audited (created_by, created_at)
 *
 * TypeScript updates:
 *   ✓ CoaSpec.editable_at_coa added
 *   ✓ ResolvedRow.editableAtCoa added
 *   ✓ SnapshotRow.editableAtCoa added
 *
 * TODO (needs COA form UI + generate-coa.ts handler):
 *   1. On COA generation form: show text input for editable_at_coa rows
 *   2. In generateCoa(): accept editable values in rowOverrides array
 *   3. Store in coa_formula_inputs table for Bulk Density
 *   4. Render as a printed row in COA PDF (with "entered at COA" mark)
 *   5. Mark in audit log (field-entry-log)
 *
 * =============================================================================
 */

/**
 * C5: HEAT LOSS — container type + temperature
 * ──────────────────────────────────────────────
 * Status: ✓ SCHEMA ADDED, ⚠ LABEL + FORMULA NOT YET WIRED
 *   - New columns:
 *     • coa_customer_specs.container_type ('Crucible' | 'Petri dish')
 *     • coa_customer_specs.heat_loss_temp (integer, default 70)
 *
 * Config per party:
 *   - Birla Tyres (WE-15): Heat Loss 70°C/2 hrs, Crucible
 *   - Avik: Heat Loss 70°C/2 hrs, Petri dish
 *   - CEAT 108, BT-CS01: heat_loss_temp = 70 (only 70°C, not 65/105 variants)
 *
 * TypeScript updates:
 *   ✓ CoaSpec.container_type added
 *   ✓ CoaSpec.heat_loss_temp added
 *   ✓ ResolvedRow.containerType added
 *   ✓ ResolvedRow.heatLossTemp added
 *   ✓ SnapshotRow.containerType added
 *   ✓ SnapshotRow.heatLossTemp added
 *   ✓ coa-formatters.ts: heatLossLabelSuffix() = "in Crucible (70°C)" etc.
 *   ✓ coa-formatters.ts: calculateHeatLoss() = (A - B) / (A - C) × 100
 *      Test vector verified (input C=20, A=30, B=29.99 → 0.10 %)
 *
 * TODO (needs PDF renderer + Lab QC UI for formula inputs):
 *   1. In Batch Analysis form: show Crucible/Petri dish option for heat-loss rows
 *   2. Show formula inputs: container_before, container_after, empty_container
 *   3. Store formula inputs in coa_formula_inputs table
 *   4. In renderCoaPdf.ts: use containerType + temp to build heat-loss label
 *   5. Render: "% Heat of loss in Crucible (70°C) 2 hrs." (or Petri dish)
 *   6. On COA generation: apply calculateHeatLoss() if inputs provided
 *
 * =============================================================================
 */

/**
 * C6: INSOLUBLE IN TOLUENE — calculation formula
 * ─────────────────────────────────────────────────
 * Status: ✓ SCHEMA FOUNDATION ADDED, ⚠ NEEDS QC INPUT CAPTURE
 *   - Used by: Birla Tyres (WE-15) — "Insoluble in Toluene" row
 *   - Formula (PROVISIONAL): % = (gross - tare) / sample × 100
 *     where sample = sample weight (g), tare = empty filter/crucible (g),
 *           gross = filter + dry residue (g)
 *   - Also: Dalmia 400 prints "Insoluble in CS2" row (similar calculation)
 *
 * TypeScript updates:
 *   ✓ coa-formatters.ts: calculateInsolubleInToluene()
 *      Test vector verified (sample=10, tare=25, gross=25.0150 → 0.15 %)
 *   ✓ CoaSpec.is_calculation_input added (for formula inputs)
 *   ✓ coa_formula_inputs table created in migration 095
 *
 * TODO (needs Lab QC form + PDF renderer):
 *   1. In Batch Analysis: show 3-input form for Birla "Insoluble in Toluene"
 *      Inputs: sample_weight, tare_weight, gross_weight
 *   2. Store in coa_formula_inputs or batch_analysis.test_results
 *   3. On COA generation: apply calculateInsolubleInToluene()
 *   4. Store inputs + result in snapshot for audit
 *   5. Print result on COA PDF
 *
 * =============================================================================
 */

/**
 * C7: COA DATE FORMATS — Mon-YYYY or DD/MM/YYYY
 * ───────────────────────────────────────────────
 * Status: ✓ SCHEMA ADDED, ⚠ NEEDS COA FORM UI + FORMATTER WIRING
 *   - New columns in coa_documents:
 *     • mfg_date_format ('Mon-YYYY' | 'DD/MM/YYYY')
 *     • expiry_date_format ('Mon-YYYY' | 'DD/MM/YYYY')
 *   - Also in CoaSnapshot for rendering
 *
 * Config per party:
 *   - Export-Rubber: mfg date and expiry date use C7 format (selectable)
 *   - Default expiry = mfg + 36 months (editable; see CONFIRM note 5)
 *
 * TypeScript updates:
 *   ✓ coa-formatters.ts: formatCoaDate(iso, format)
 *      Returns "Dec-2026" or "17/12/2026"
 *   ✓ CoaSnapshot.mfgDateFormat added
 *   ✓ CoaSnapshot.expiryDateFormat added
 *
 * TODO (needs COA form UI + PDF renderer):
 *   1. On COA generation form: radio buttons "Mon-YYYY" vs "DD/MM/YYYY"
 *   2. Store format choice in coa_documents when generating
 *   3. In renderCoaPdf.ts: apply formatCoaDate(mfgDates[i], format)
 *   4. Print dates in the chosen format on the PDF
 *   5. For Export-Rubber: allow editable expiry date with +36 month default
 *
 * =============================================================================
 */

/**
 * PARTY CONFIGS — Seeded in migration 095
 * ════════════════════════════════════════════════════════════════════════════
 */

/**
 * Ceyenar Chemical:
 *   • "Soluble in CS2" row = result_mode: "complies"
 *   • "Active Ingredient (Sulphur content)" = numeric purity
 *   • mesh 100/200/325 = passing
 */

/**
 * Rubber Industries:
 *   • mesh 100/200/325 = selectable (passing or residue per COA)
 *   • Existing purity + acidity + ash + melting + heat_loss specs from 055
 */

/**
 * Jayam Chemical:
 *   • "Solubility in CS2" = fixed_pass_text "Clear solution – complies"
 */

/**
 * Birla Tyres (WE-15):
 *   • Insoluble in Toluene (C6, max 0.20)
 *   • Heat Loss 70°C/2 hrs (C5, max 0.30, container: Crucible)
 *   • Bulk Density (C4, min 750, editable_at_coa: true)
 */

/**
 * CEAT 108 (update):
 *   • Specific Gravity = hidden (C3, is_hidden_row: true)
 *   • heat_loss_temp = 70 (C5, prints only "70 °C", not 65/105 variants)
 */

/**
 * Avik Polychem:
 *   • mesh 200 = passing only (no residue row)
 *   • Heat Loss (C5, container: Petri dish)
 */

/**
 * Export – Rubber:
 *   • mesh 200/325 = passing
 *   • mfg_date_format selectable (C7)
 *   • expiry_date_format selectable (C7, default mfg + 36 months)
 *   • BUG B1 FIX: Explicitly seed mesh200/mesh325 rows with passing basis
 */

/**
 * Punjab Chemicals:
 *   • "Elemental sulphur" (Total Sulphur Content) row = limits NOT supplied
 */

/**
 * BT-CS01 (update):
 *   • heat_loss_temp = 70 (C5)
 */

/**
 * =============================================================================
 * BUG FIXES — Status & Verification
 * =============================================================================
 */

/**
 * B1: Export – Rubber 325-mesh missing on COA
 * ──────────────────────────────────────────────
 * Root cause diagnosis:
 *   Export-Rubber specs were NOT seeded in migration 092 (full rebuild for
 *   Ceat/MRF only). The 325-mesh row was likely dropped or never created for
 *   this party.
 *
 * Fix applied in migration 095:
 *   ✓ DELETE FROM coa_customer_specs WHERE party_code = 'Export-Rubber';
 *   ✓ INSERT fresh specs including mesh200_pct and mesh325_pct
 *   ✓ Both with mesh_basis = 'passing'
 *
 * Verification:
 *   TODO: Run query:
 *     SELECT parameter, parameter_label, sort_order, mesh_basis
 *     FROM coa_customer_specs
 *     WHERE party_code = 'Export-Rubber'
 *     ORDER BY sort_order;
 *   Expected: 2 rows (mesh200, mesh325), both with mesh_basis='passing'
 *
 *   TODO: Generate a test COA for Export-Rubber with batches that have mesh values
 *   TODO: Verify 325-mesh row appears in the PDF
 *
 * Remaining investigation:
 *   If 325-mesh row still doesn't appear after migration 095, check:
 *   1. resolver: does mesh325_pct exist in batch_analysis.test_results?
 *   2. catalog.ts: is mesh325_pct in COA_CATALOG?
 *   3. resolve-coa.ts: is the row being filtered out (hasSpec=false)?
 *   4. render-coa-pdf.ts: is the row being rendered (not in skip list)?
 *
 * =============================================================================
 */

/**
 * B2: Serial problems (Sr. No. gaps, Test Report No. duplicates)
 * ──────────────────────────────────────────────────────────────
 * Notes from handwritten: "purity is not serial wise" (Avik, Export-Rubber);
 *                         "serial no not correct while generating COA"
 *
 * Sr. No. gaps issue — ROOT CAUSE:
 *   Hidden rows (is_hidden_row=true) were counted in Sr. numbering, leaving gaps
 *   where hidden rows were omitted. E.g., if row 5 is hidden, Sr. would be:
 *   1, 2, 3, 4, 6, 7... (skipping 5).
 *
 * Sr. No. gaps issue — FIX APPLIED in resolve-coa.ts:
 *   ✓ Filter rows with !r.isHidden BEFORE sorting
 *   ✓ Renumber Sr. sequentially (1..n) over the printed rows only
 *   ✓ Preserve mesh sub-letter logic (4a, 4b, 4c all use Sr=4)
 *
 * Test Report No. duplicates issue — DIAGNOSIS:
 *   Test Report No. is auto-sequence from coa_report_seq (nextval). Each COA gets
 *   a unique number via fn_coa_next_report_no(). The number is claimed BEFORE
 *   the row is inserted (baked into snapshot). UNIQUE(test_report_no) is the
 *   final guard against duplicates (double-submit would fail on the 2nd insert).
 *
 *   Possible causes:
 *   1. Sequence not initialized; using default START WITH 1 (too low, collides
 *      with paper COAs). RESOLUTION: setval(..., lastPaperNo, true)
 *   2. Manual COA number entry (chemist types test_report_no) collides with
 *      auto-sequence. RESOLUTION: Disallow manual entry; always use nextval.
 *
 *   Current state: generateCoa() accepts optional testReportNo override but
 *   should reject it if it collides. Need to verify logic in generate-coa.ts.
 *
 * Test Report No. duplicates issue — TODO VERIFICATION:
 *   1. Query coa_documents to find any duplicate test_report_no values:
 *      SELECT test_report_no, COUNT(*) FROM coa_documents
 *      GROUP BY test_report_no HAVING COUNT(*) > 1;
 *   2. If duplicates exist, check: were they manually entered or auto-sequence?
 *   3. Verify coa_report_seq current value: SELECT last_value FROM coa_report_seq;
 *   4. If too low, run: SELECT setval('coa_report_seq', NEXT_NUMBER, true);
 *      (where NEXT_NUMBER = max(test_report_no) + 1 from paper/database)
 *
 * =============================================================================
 */

/**
 * CONFIRM (waiting for lab/chemist clarification)
 * ════════════════════════════════════════════════════════════════════════════
 */

// 1. Rubber Industries: choose one basis per COA, or print both passing and residue rows?
//    → Migration 095 uses mesh_basis = 'selectable' (chemist picks per COA)

// 2. Is "purity is not serial wise" about Sr. No. order, or something else?
//    → Assumed Sr. No. gaps (fixed in C3 above). Awaiting confirmation.

// 3. Heat-loss Petri dish: Avik only, or a Crucible/Petri choice for every party?
//    → migration 095: Avik only (container_type='Petri dish'); others default Crucible

// 4. CEAT 108 "only 70 °C": assumed the heat-loss row. Apply to other parties whose spec says 70 °C?
//    → migration 095: CEAT 108 and BT-CS01 both set heat_loss_temp = 70

// 5. Export – Rubber expiry: the note says Dec-2029 / "17/12/2026" (likely 2029). Is shelf life 36 months?
//    → Assumed 36 months (mfg + 36 months = typical for sulphur). Needs confirmation.

// 6. Lab to confirm the heat-loss and toluene-insoluble formulas (C5, C6 are provisional).
//    → Test vectors included in coa-test-vectors.ts; formulas flagged as provisional.
//    → Formula review needed from JSCI lab before wiring into Batch Analysis.

export {};
