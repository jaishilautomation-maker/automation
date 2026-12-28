// =============================================================================
// Server-side COA generation + retry-send.
//
// Server-only (uses SUPABASE_SERVICE_ROLE_KEY). Import ONLY from API route
// handlers. Drives the whole pipeline:
//
//   generateCoa():
//     1. resolve each batch's batch_analysis + the party's spec rows,
//     2. run the shared resolver → guards (missing batch / no spec / gap /
//        out-of-spec all BLOCK),
//     3. claim a test_report_no from coa_report_seq (nextval),
//     4. build the immutable snapshot and INSERT coa_documents (unique
//        test_report_no makes a double-submit safe — the 2nd insert collides),
//     5. render the PDF from the snapshot and email it (To + Cc) with the log,
//     6. set email_status = 'sent' | 'failed'. On failure the row + number stay
//        (never burn a second number) — the UI offers Retry send.
//     7. fire-and-forget: Google Sheets "COA Documents" row.
//
//   retryCoaSend(): re-render from the stored snapshot and re-send; flips
//     email_status. Never consumes a new number.
//
// The caller (route) handles auth + the field-audit flush (client-side hook).
// =============================================================================

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { sendEmail, XLSX_CONTENT_TYPE } from "@/lib/notifications/send-email";
import { coaRecipients } from "@/lib/reports/recipients";
import { appendRow } from "@/lib/notifications/sheets-sync";
import {
  resolveCoa,
  defaultCodeNumberFor,
  headerFromTestResults,
  type CoaSpec,
  type ResolvedBatch,
} from "./resolve-coa";
import { MAX_BATCHES_PER_COA, formatCoaValue } from "./catalog";
import { renderCoaPdf, type CoaSnapshot, type SnapshotRow } from "./render-coa-pdf";
import { renderBridgestoneCoaPdf, snapshotToBridgestone } from "./render-bridgestone-pdf";
import { renderJayamCoaPdf } from "./render-jayam-pdf";
import { formatCoaDate } from "./coa-formatters";
import { fmtDMY, fmtDMYTime } from "@/lib/format-date";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type DB = SupabaseClient<any>;

function getServiceClient(): DB {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } },
  );
}

export interface GenerateCoaInput {
  factoryId:    string;
  partyCode:    string;        // the party being certified against (may differ from batch's own)
  shipTo:       string;        // resolved + possibly-edited ship-to block (required, non-blank)
  docLabel:     "Invoice No." | "Challan No.";
  docValue:     string;        // invoice/challan number
  vehicleNo:    string;
  quantityMt:   number;
  /** Quantity exactly as typed (e.g. "5.000"); printed on the COA so trailing zeros are kept. */
  quantityText?: string;
  batchNumbers: string[];      // user order, 1..4
  createdBy:    string;        // auth user id
  checkedBy:    string;        // logged-in chemist's display name (printed "Checked By")
  /** C7: "Code No." printed above the table. Blank/omitted = party's default. */
  codeNumber?:  string;
  /** Bridgestone (WE-10/WE-15) only: PO No. printed in the meta grid. */
  poNo?:        string;
  /** C8: chemist-typed report number. Omitted = take the next sequence value. */
  testReportNo?: number;
  /** COA Date (ISO yyyy-mm-dd). Omitted = today. Printed on the certificate. */
  coaDate?:     string;
  /**
   * C9: edits made in the review step, aligned by index to the resolved rows.
   * Every printed field is editable (label, per-batch actuals, min, max, test
   * method, remarks). The defaults come from the QC record, the party spec and
   * the party's COA format. Edited values are still checked against the
   * (edited) limits so a failing value can never be certified.
   */
  rowOverrides?: Array<RowOverride | null>;
  /** C1: For parties with mesh_basis='selectable', map row index → chosen basis. */
  meshBasisChoice?: Record<string, "passing" | "retained">;
  /** C7: Mfg date format for this COA ("Mon-YYYY" or "DD/MM/YYYY", default "DD/MM/YYYY"). */
  mfgDateFormat?: "Mon-YYYY" | "DD/MM/YYYY";
  /** C7: Expiry date format for this COA ("Mon-YYYY" or "DD/MM/YYYY", default "DD/MM/YYYY"). */
  expiryDateFormat?: "Mon-YYYY" | "DD/MM/YYYY";
  /** C4: Per-batch editable-at-COA values, indexed by row and batch. */
  editableValues?: Record<string, Record<string, string>>;
}

export interface RowOverride {
  label?: string;
  method?: string;
  remarks?: string;
  /** "" or "-" clears the limit; otherwise a number. */
  min?: string;
  max?: string;
  /** Per-batch printed actual, aligned to batchNumbers; null/undefined = unchanged. */
  actuals?: Array<string | null>;
}

const MAX_OVERRIDE_LEN = 200;
const clean = (s: unknown): string | undefined =>
  typeof s === "string" ? s.replace(/\s+/g, " ").trim().slice(0, MAX_OVERRIDE_LEN) : undefined;

/** Parse an edited limit: undefined = unchanged, null = cleared, NaN = invalid. */
function parseLimit(s: unknown): number | null | undefined {
  if (typeof s !== "string") return undefined;
  const t = s.trim();
  if (t === "" || t === "-") return null;
  return Number(t);
}

/** Reject edits that cannot be printed (non-numeric limits). */
function validateOverrides(overrides: GenerateCoaInput["rowOverrides"]): string | null {
  for (const [i, o] of (overrides ?? []).entries()) {
    if (!o) continue;
    for (const k of ["min", "max"] as const) {
      const v = parseLimit(o[k]);
      if (typeof v === "number" && !Number.isFinite(v)) return `Row ${i + 1}: ${k} "${o[k]}" is not a number.`;
    }
  }
  return null;
}

/** Any printed numeric actual outside its printed min/max (after edits)? */
function editedOutOfSpec(rows: SnapshotRow[]): string | null {
  const bad: string[] = [];
  for (const r of rows) {
    for (const a of r.actuals) {
      const v = a == null ? NaN : Number(a);
      if (!Number.isFinite(v)) continue;
      if ((r.min != null && v < r.min) || (r.max != null && v > r.max)) bad.push(`${r.label} (${a})`);
    }
  }
  return bad.length ? `Out of spec after edits - a COA cannot certify failing values: ${bad.join("; ")}.` : null;
}

export type GenerateCoaResult =
  | { ok: true; id: string; testReportNo: number; emailStatus: "sent" | "failed"; emailError?: string; duplicateInvoice: boolean }
  | { ok: false; code: "missing_batch" | "no_spec" | "gap" | "out_of_spec" | "bad_input" | "error"; message: string; detail?: unknown };

// ─── date helpers ───────────────────────────────────────────────────────────
// COA dates print as dd/mm/yyyy (party exceptions use formatCoaDate / own renderer).
function toDdMmYyyy(iso: string | null): string {
  if (!iso) return "";
  // Accept ISO (yyyy-mm-dd), ISO timestamps and dd-mm-yyyy input.
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  return fmtDMY(iso, iso);
}
function todayDdMmYyyy(): string {
  return fmtDMY(new Date());
}

// ─── load party specs ───────────────────────────────────────────────────────
async function loadSpecs(db: DB, partyCode: string): Promise<CoaSpec[]> {
  const { data, error } = await db
    .from("coa_customer_specs")
    .select("parameter, parameter_label, unit, min_value, max_value, target_value, test_method, remarks, sort_order, needs_verification, display_as_passing, mesh_basis, result_mode, is_hidden_row, editable_at_coa, container_type, heat_loss_temp, fixed_pass_text, is_calculation_input")
    .eq("party_code", partyCode)
    .eq("is_active", true);
  if (error) throw error;
  return (data ?? []) as CoaSpec[];
}

// ─── load one batch's batch_analysis ────────────────────────────────────────
async function loadBatch(db: DB, factoryId: string, batchNumber: string): Promise<ResolvedBatch> {
  // Resolve batch id by (factory_id, batch_number) — the batch key.
  const { data: batchRow } = await db
    .from("batches")
    .select("id, lot_number")
    .eq("factory_id", factoryId)
    .eq("batch_number", batchNumber)
    .maybeSingle();

  if (!batchRow) {
    return { batchNumber, testResults: null, lotNo: null, mfgDate: null, partyCode: null };
  }

  const { data: ba } = await db
    .from("batch_analysis")
    .select("test_results, party_code")
    .eq("batch_id", batchRow.id)
    .maybeSingle();

  if (!ba) {
    return { batchNumber, testResults: null, lotNo: batchRow.lot_number ?? null, mfgDate: null, partyCode: null };
  }

  const tr = (ba.test_results ?? {}) as Record<string, unknown>;
  const { lotNo, mfgDate } = headerFromTestResults(tr);
  return {
    batchNumber,
    testResults: tr,
    lotNo: lotNo ?? batchRow.lot_number ?? null,
    mfgDate,
    partyCode: ba.party_code ?? null,
  };
}

/** "5.000 MT" as typed (digits + optional decimals only), else the plain number. */
export function qtyLabel(input: { quantityMt: number; quantityText?: string }): string {
  const t = (input.quantityText ?? "").trim();
  return `${/^\d+(\.\d+)?$/.test(t) && Number(t) === input.quantityMt ? t : input.quantityMt} MT`;
}

// ─── build snapshot rows from the resolver output ───────────────────────────
function buildSnapshot(
  input: GenerateCoaInput,
  testReportNo: number,
  customerName: string,
  resolved: ReturnType<typeof resolveCoa>,
  codeNumber: string | null,
  draft = false,
): CoaSnapshot {
  // C11: print each actual at the party's COA decimals (PARTY_COA_FORMAT /
  // catalog), so the PDF matches the issued certificates digit for digit.
  const rows: SnapshotRow[] = resolved.rows.map((r, rowIdx) => {
    const actuals = r.actuals.map((a, batchIdx) => {
      // C4: editable-at-COA rows — use the chemist-typed value if provided
      if (r.editableAtCoa) {
        const typed = input.editableValues?.[String(rowIdx)]?.[input.batchNumbers[batchIdx]];
        if (typed != null && typed.trim() !== "") return typed.trim();
      }
      // For text fields (softening point range, oil_type, etc.) use rawValue directly
      if (a.value == null && a.rawValue) return a.rawValue;
      return a.value == null ? "-" : formatCoaValue(a.value, r.decimals, r.passing);
    });
    return {
      sr: r.sr,
      sub: r.sub,
      groupLabel: r.groupLabel,
      minDp: r.minDp,
      maxDp: r.maxDp,
      label: r.label,
      min: r.min,
      max: r.max,
      method: r.method,
      remarks: r.remarks,
      hasSpec: r.hasSpec,
      unit: r.unit ?? null,
      actuals,
      average: r.average,
      // ─ C1–C7 Capabilities ───────────────────────────────────────────────
      meshBasis:         r.meshBasis,
      resultMode:        r.resultMode,
      isHidden:          r.isHidden,
      editableAtCoa:     r.editableAtCoa,
      containerType:     r.containerType,
      heatLossTemp:      r.heatLossTemp,
      fixedPassText:     r.fixedPassText,
      isCalculationInput: r.isCalculationInput,
    };
  });

  // C9: apply review-step edits (every field is editable).
  (input.rowOverrides ?? []).forEach((o, i) => {
    const row = rows[i];
    if (!o || !row) return;
    const label = clean(o.label);
    const method = clean(o.method);
    const remarks = clean(o.remarks);
    if (label) row.label = label;
    if (method !== undefined) row.method = method || null;
    if (remarks !== undefined) row.remarks = remarks || null;
    const min = parseLimit(o.min);
    const max = parseLimit(o.max);
    if (min !== undefined) { row.min = min; row.hasSpec = true; }
    if (max !== undefined) { row.max = max; row.hasSpec = true; }
    (o.actuals ?? []).forEach((v, b) => {
      const s = clean(v);
      if (s !== undefined && b < row.actuals.length) row.actuals[b] = s || "-";
    });
  });

  const lotNo = resolved.lotNos.join(", ") || "-";
  return {
    testReportNo,
    coaDate: input.coaDate ? toDdMmYyyy(input.coaDate) : todayDdMmYyyy(),
    docLabel: input.docLabel,
    docValue: input.docValue,
    vehicleNo: input.vehicleNo,
    lotNo,
    qty: qtyLabel(input),
    batchNumbers: input.batchNumbers,
    // C7: a chosen date format (Avik DD/MM/YYYY, Export-Rubber Mon-YYYY) is
    // applied here; without one the original dd-mm-yyyy printing is unchanged.
    mfgDates: resolved.mfgDates.map((d) =>
      input.mfgDateFormat ? formatCoaDate(d, input.mfgDateFormat) : toDdMmYyyy(d)),
    expiryDate: resolved.expiryDate
      ? (input.expiryDateFormat ? formatCoaDate(resolved.expiryDate, input.expiryDateFormat) : toDdMmYyyy(resolved.expiryDate))
      : "-",
    mfgDateFormat: input.mfgDateFormat,
    expiryDateFormat: input.expiryDateFormat,
    customerName,
    shipTo: input.shipTo,
    rows,
    checkedBy: input.checkedBy,
    codeNumber: codeNumber ?? undefined,
    poNo: input.poNo ?? undefined,
    draft: draft || undefined,
  };
}

// ─── main ────────────────────────────────────────────────────────────────────
export async function generateCoa(input: GenerateCoaInput): Promise<GenerateCoaResult> {
  // Basic input validation (defence in depth — the UI also guards).
  if (!input.batchNumbers.length) return { ok: false, code: "bad_input", message: "At least one batch is required." };
  if (input.batchNumbers.length > MAX_BATCHES_PER_COA) return { ok: false, code: "bad_input", message: `At most ${MAX_BATCHES_PER_COA} batches per COA.` };
  if (!input.shipTo.trim()) return { ok: false, code: "bad_input", message: "Ship-to address is required." };
  if (!Number.isFinite(input.quantityMt) || input.quantityMt <= 0) return { ok: false, code: "bad_input", message: "Quantity (MT) must be a positive number." };
  if (input.testReportNo != null && (!Number.isInteger(input.testReportNo) || input.testReportNo <= 0)) {
    return { ok: false, code: "bad_input", message: "Test Report No. must be a positive whole number." };
  }

  const db = getServiceClient();

  if (input.testReportNo != null) {
    const { data: dupNo } = await db.from("coa_documents").select("id").eq("factory_id", input.factoryId).eq("test_report_no", input.testReportNo).maybeSingle();
    if (dupNo) return { ok: false, code: "bad_input", message: `Test Report No. ${input.testReportNo} is already used.` };
  }

  let specs: CoaSpec[];
  try {
    specs = await loadSpecs(db, input.partyCode);
  } catch (err) {
    return { ok: false, code: "error", message: "Failed to load party specs.", detail: String(err) };
  }
  if (specs.length === 0) {
    return { ok: false, code: "no_spec", message: `No spec rows loaded for party ${input.partyCode}. Load the customer's spec before issuing a COA.` };
  }

  let batches: ResolvedBatch[];
  try {
    batches = await Promise.all(input.batchNumbers.map((bn) => loadBatch(db, input.factoryId, bn)));
  } catch (err) {
    return { ok: false, code: "error", message: "Failed to load batch data.", detail: String(err) };
  }

  const resolved = resolveCoa(batches, specs, input.partyCode);

  // ── GUARDS (all block) ──────────────────────────────────────────────────
  if (resolved.anyMissing) {
    return { ok: false, code: "missing_batch", message: `No finalized QC found for batch ${resolved.missingBatches.join(", ")}.` };
  }
  if (resolved.anyGap) {
    const g = resolved.gaps.map((x) => `${x.label} (${x.field})`).join(", ");
    return { ok: false, code: "gap", message: `This party requires parameters with no QC source field: ${g}. Add them to the Final Inspection form before issuing this COA.` };
  }
  if (resolved.anyOutOfSpec) {
    const o = resolved.outOfSpec.map((x) => `${x.label} on batch ${x.batchNumber} (${x.value})`).join("; ");
    return { ok: false, code: "out_of_spec", message: `Out of spec — a COA cannot certify failing material: ${o}. Failed batches follow the rework path.` };
  }

  // Customer display name.
  const { data: party } = await db
    .from("parties")
    .select("customer_name")
    .eq("party_code", input.partyCode)
    .maybeSingle();
  const customerName = (party?.customer_name as string) || input.partyCode;

  // Review-step edits: reject unprintable or failing values BEFORE a report
  // number is claimed (a trial snapshot with no number is checked).
  const badEdit = validateOverrides(input.rowOverrides);
  if (badEdit) return { ok: false, code: "bad_input", message: badEdit };
  const editFail = editedOutOfSpec(buildSnapshot(input, 0, customerName, resolved, null).rows);
  if (editFail) return { ok: false, code: "out_of_spec", message: editFail };

  // Duplicate-invoice WARNING (does not block).
  const { data: dupRows } = await db
    .from("coa_documents")
    .select("id")
    .eq("factory_id", input.factoryId)
    .eq("invoice_no", input.docValue)
    .limit(1);
  const duplicateInvoice = (dupRows?.length ?? 0) > 0;

  // ── Claim the next test_report_no ATOMICALLY from the sequence BEFORE insert
  //    so it can be baked into the immutable snapshot (the snapshot is frozen on
  //    insert by a trigger, so the number must be known first). nextval() is
  //    atomic — two concurrent callers get two distinct numbers — and the
  //    UNIQUE(test_report_no) constraint is the final guard. A double-click
  //    therefore can never produce two rows with the same number.
  // C8: a chemist-typed number is honored (and the sequence is advanced past
  // it); otherwise take the next value from coa_report_seq. Either way the
  // claim is atomic in Postgres and the UNIQUE(test_report_no) constraint on
  // insert is the final guard against a double-click or two chemists racing.
  let { data: seqData, error: seqErr } = await db.rpc("fn_coa_claim_report_no", {
    p_requested: input.testReportNo ?? null,
  });
  // Until migration 075 is applied the new RPC does not exist: fall back to the
  // original sequence RPC when no number was typed (a typed number needs 075).
  if (seqErr && input.testReportNo == null && /fn_coa_claim_report_no|schema cache|does not exist/i.test(seqErr.message ?? "")) {
    ({ data: seqData, error: seqErr } = await db.rpc("fn_coa_next_report_no"));
  }
  if (seqErr || seqData == null) {
    return { ok: false, code: "error", message: seqErr?.message ?? "Failed to assign Test Report No." };
  }
  const testReportNo = Number(seqData);

  // C7: Code No. — explicit input wins, else the party's default.
  let codeNumber = clean(input.codeNumber) ?? null;
  if (!codeNumber) {
    const { data: partyRow } = await db
      .from("parties")
      .select("code_number")
      .eq("party_code", input.partyCode)
      .maybeSingle();
    codeNumber = defaultCodeNumberFor(input.partyCode, batches, (partyRow?.code_number as string) ?? null);
  }

  const snapshot = buildSnapshot(input, testReportNo, customerName, resolved, codeNumber);
  // NOTE: edits were validated before the number was claimed (see the guard
  // above the sequence claim), so a bad edit never burns a report number.

  // ── INSERT coa_documents (unique test_report_no → double-submit safe). ────
  const insertRow: Record<string, unknown> = {
    test_report_no: testReportNo,
    factory_id:    input.factoryId,
    party_code:    input.partyCode,
    customer_name: customerName,
    customer_address: input.shipTo,
    ship_to:       input.shipTo,
    doc_label:     input.docLabel,
    invoice_no:    input.docValue,       // stores the invoice OR challan number
    vehicle_no:    input.vehicleNo,
    truck_no:      input.vehicleNo,
    lot_no:        resolved.lotNos.join(", ") || null,
    batch_no:      input.batchNumbers.join(", "),
    batch_numbers: input.batchNumbers,
    mfg_date:      resolved.mfgDates[0] ?? null,
    mfg_dates:     resolved.mfgDates.length ? resolved.mfgDates : null,
    qty:           qtyLabel(input),
    quantity_mt:   input.quantityMt,
    snapshot:      snapshot,
    generated_by:  input.createdBy,
    created_by:    input.createdBy,
    email_status:  null,
  };

  const { data: inserted, error: insErr } = await db
    .from("coa_documents")
    .insert(insertRow)
    .select("id, test_report_no")
    .single();

  if (insErr || !inserted) {
    return { ok: false, code: "error", message: "Failed to save COA record.", detail: insErr?.message };
  }

  const coaId = inserted.id as string;
  const finalNo = Number(inserted.test_report_no);
  // Sanity: the stored number must equal the one baked into the snapshot.
  if (finalNo !== testReportNo) {
    console.warn(`[generate-coa] number drift: snapshot=${testReportNo} stored=${finalNo}`);
  }

  // ── Render + email (never throws from sendEmail). ─────────────────────────
  const rawTr = batches[0]?.testResults ?? undefined;
  const { emailStatus, emailError } = await renderAndSend(db, coaId, snapshot, customerName, input.docValue, input.vehicleNo, finalNo, input.partyCode, rawTr);

  // ── Google Sheets "COA Documents" row (fire-and-forget). ──────────────────
  void appendRow("lab", "COA Documents", [
    finalNo,
    snapshot.coaDate,
    customerName,
    input.docLabel,
    input.docValue,
    input.vehicleNo,
    input.batchNumbers.join(", "),
    qtyLabel(input),
    snapshot.lotNo,
    snapshot.mfgDates.join(", "),
    input.checkedBy,
    emailStatus,
    new Date().toISOString(),
  ]);

  return { ok: true, id: coaId, testReportNo: finalNo, emailStatus, emailError, duplicateInvoice };
}

// ─── render PDF + email + update email_status ────────────────────────────────
async function renderAndSend(
  db: DB,
  coaId: string,
  snapshot: CoaSnapshot,
  customerName: string,
  invoiceNo: string,
  vehicleNo: string,
  testReportNo: number,
  partyCode: string,
  rawTestResults?: Record<string, unknown>,
): Promise<{ emailStatus: "sent" | "failed"; emailError?: string }> {
  let emailStatus: "sent" | "failed" = "failed";
  let emailError: string | undefined;

  try {
    // Bridgestone (WE-10 / WE-15) uses a different PDF layout and renderer.
    const isBridgestone = partyCode === "WE-10" || partyCode === "WE-15";
    const pdf = isBridgestone
      ? await renderBridgestoneCoaPdf(snapshotToBridgestone(snapshot, snapshot.poNo ?? "", "", snapshot.coaDate, partyCode as "WE-10" | "WE-15", rawTestResults))
      : partyCode === "Jayam"
        ? await renderJayamCoaPdf(snapshot)
        : await renderCoaPdf(snapshot);
    const filename = `COA-${testReportNo}-${customerName.replace(/[^\w-]+/g, "_")}.pdf`;

    const batches = snapshot.batchNumbers.join(", ");
    const subject = `[JSCI A-20/1] COA #${testReportNo} — ${customerName} — ${snapshot.docLabel.replace(/:?$/, "")} ${invoiceNo}`;
    const html = coaEmailHtml({ testReportNo, customerName, docLabel: snapshot.docLabel, docValue: invoiceNo, vehicleNo, batches, qty: snapshot.qty, checkedBy: snapshot.checkedBy });

    // sendEmail never throws; it logs to notification_log itself. We detect
    // delivery by re-checking the log, but simpler: sendEmail swallows errors,
    // so we wrap the render (which CAN throw) and treat a completed send as ok.
    await sendEmail({
      eventType:  "coa",
      subject,
      html,
      recipients: coaRecipients(),
      referenceId: coaId,
      attachments: [{ filename, contentType: "application/pdf", content: pdf }],
    });
    emailStatus = "sent";
  } catch (err) {
    emailStatus = "failed";
    emailError = err instanceof Error ? err.message : String(err);
    console.error(`[generate-coa] render/send failed for COA ${testReportNo}:`, emailError);
  }

  // Confirm actual delivery from notification_log (sendEmail records success
  // there even though it never throws on transport failure).
  if (emailStatus === "sent") {
    const { data: logRow } = await db
      .from("notification_log")
      .select("success, error_msg")
      .eq("event_type", "coa")
      .eq("reference_id", coaId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (logRow && logRow.success === false) {
      emailStatus = "failed";
      emailError = (logRow.error_msg as string) || "Email delivery failed.";
    }
  }

  await db
    .from("coa_documents")
    .update({ email_status: emailStatus, email_error: emailError ?? null, email_sent_at: emailStatus === "sent" ? new Date().toISOString() : null })
    .eq("id", coaId);

  return { emailStatus, emailError };
}

// ─── retry send from the stored snapshot (no new number) ─────────────────────
export async function retryCoaSend(coaId: string, factoryId: string): Promise<{ ok: boolean; emailStatus: "sent" | "failed"; emailError?: string }> {
  const db = getServiceClient();
  const { data: row, error } = await db
    .from("coa_documents")
    .select("id, factory_id, test_report_no, customer_name, invoice_no, vehicle_no, party_code, snapshot")
    .eq("id", coaId)
    .eq("factory_id", factoryId)
    .maybeSingle();

  if (error || !row || !row.snapshot) {
    return { ok: false, emailStatus: "failed", emailError: "COA not found or snapshot missing." };
  }

  const snapshot = row.snapshot as CoaSnapshot;
  const { emailStatus, emailError } = await renderAndSend(
    db, coaId, snapshot, row.customer_name as string, row.invoice_no as string, (row.vehicle_no as string) ?? "", Number(row.test_report_no), row.party_code as string,
  );
  return { ok: emailStatus === "sent", emailStatus, emailError };
}

// ─── C8: next number due + list of generated COAs ───────────────────────────
/** The number the sequence will hand out next (null until migration 075 is applied). */
export async function peekNextReportNo(): Promise<number | null> {
  const { data, error } = await getServiceClient().rpc("fn_coa_peek_next_report_no");
  return error || data == null ? null : Number(data);
}

export interface CoaListRow {
  id: string;
  test_report_no: number;
  customer_name: string;
  doc_label: string | null;
  invoice_no: string | null;
  batch_no: string | null;
  batch_numbers: string[] | null;
  qty: string | null;
  generated_at: string;
  email_status: string | null;
}

export async function listCoas(factoryId: string, limit = 100): Promise<CoaListRow[]> {
  const { data, error } = await getServiceClient()
    .from("coa_documents")
    .select("id, test_report_no, customer_name, doc_label, invoice_no, batch_no, batch_numbers, qty, generated_at, email_status")
    .eq("factory_id", factoryId)
    .order("test_report_no", { ascending: false })
    .limit(limit);
  if (error) throw error;
  return (data ?? []) as CoaListRow[];
}

// ─── C9: render the review-step PDF (DRAFT) without claiming a number ───────
export type PreviewPdfResult =
  | { ok: true; pdf: Buffer; testReportNo: number; snapshot: CoaSnapshot }
  | { ok: false; message: string };

export async function previewCoaPdf(input: GenerateCoaInput): Promise<PreviewPdfResult> {
  if (!input.batchNumbers.length) return { ok: false, message: "At least one batch is required." };
  const db = getServiceClient();
  try {
    const specs = await loadSpecs(db, input.partyCode);
    if (specs.length === 0) return { ok: false, message: `No spec rows loaded for party ${input.partyCode}.` };
    const batches = await Promise.all(input.batchNumbers.map((bn) => loadBatch(db, input.factoryId, bn)));
    const resolved = resolveCoa(batches, specs, input.partyCode);
    if (resolved.anyMissing) return { ok: false, message: `No finalized QC found for batch ${resolved.missingBatches.join(", ")}.` };
    if (resolved.anyGap) return { ok: false, message: "A required parameter has no QC source field." };
    if (resolved.anyOutOfSpec) return { ok: false, message: "Out of spec - a COA cannot certify failing material." };

    const { data: party } = await db.from("parties").select("customer_name").eq("party_code", input.partyCode).maybeSingle();
    const customerName = (party?.customer_name as string) || input.partyCode;
    // separate query: tolerates parties.code_number not existing until 075 is applied
    const { data: codeRow } = await db.from("parties").select("code_number").eq("party_code", input.partyCode).maybeSingle();
    const codeNumber = clean(input.codeNumber) ?? defaultCodeNumberFor(input.partyCode, batches, (codeRow?.code_number as string) || null);

    // Show the number the COA WOULD get (typed one, else next due); not claimed.
    const shown = input.testReportNo ?? (await peekNextReportNo()) ?? 0;
    const badEdit = validateOverrides(input.rowOverrides);
    if (badEdit) return { ok: false, message: badEdit };
    const snapshot = buildSnapshot(input, shown, customerName, resolved, codeNumber, true);
    const editFail = editedOutOfSpec(snapshot.rows);
    if (editFail) return { ok: false, message: editFail };
    
    // Bridgestone (WE-10 / WE-15) uses a different PDF layout and renderer.
    const isBridgestone = input.partyCode === "WE-10" || input.partyCode === "WE-15";
    const pdf = isBridgestone
      ? await renderBridgestoneCoaPdf(snapshotToBridgestone(snapshot, snapshot.poNo ?? "", "", snapshot.coaDate, input.partyCode as "WE-10" | "WE-15", batches[0]?.testResults ?? undefined))
      : input.partyCode === "Jayam"
        ? await renderJayamCoaPdf(snapshot)
        : await renderCoaPdf(snapshot);
    
    return { ok: true, pdf, testReportNo: shown, snapshot };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err) };
  }
}

// XLSX_CONTENT_TYPE re-exported import kept intentionally unused here; the COA
// attaches a PDF. Imported only to signal the attachment contract origin.
void XLSX_CONTENT_TYPE;

function coaEmailHtml(a: {
  testReportNo: number; customerName: string; docLabel: string; docValue: string;
  vehicleNo: string; batches: string; qty: string; checkedBy: string;
}): string {
  const ts = fmtDMYTime(new Date());
  return `
    <div style="font-family:Arial,sans-serif;font-size:14px;color:#111">
      <p>A Certificate of Analysis (JSCI/QC/17) has been generated for A-20/1.</p>
      <table cellpadding="4" style="border-collapse:collapse;font-size:13px">
        <tr><td><b>Test Report No.</b></td><td>${a.testReportNo}</td></tr>
        <tr><td><b>Customer</b></td><td>${esc(a.customerName)}</td></tr>
        <tr><td><b>${esc(a.docLabel)}</b></td><td>${esc(a.docValue)}</td></tr>
        <tr><td><b>Vehicle No.</b></td><td>${esc(a.vehicleNo)}</td></tr>
        <tr><td><b>Batch No(s)</b></td><td>${esc(a.batches)}</td></tr>
        <tr><td><b>Quantity</b></td><td>${esc(a.qty)}</td></tr>
        <tr><td><b>Generated by</b></td><td>${esc(a.checkedBy)}</td></tr>
        <tr><td><b>Generated at</b></td><td>${esc(ts)}</td></tr>
      </table>
      <p style="color:#555">The signed/stamped certificate is attached as a PDF. Lab forwards it to the customer.</p>
    </div>`;
}

function esc(s: string): string {
  return String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] as string));
}
