// =============================================================================
// generate-filled-report.ts
//
// Given a finalized QC record (+ its product/material + form type), produce a
// populated .xlsx report and email it as an attachment. The report is built
// entirely IN-MEMORY and is NEVER written back to Storage or any persistent
// location — the only durable trace is the notification_log row that sendEmail
// writes (proof of submission without keeping the file).
//
// Flow:
//   1. Resolve the template basename from (source, product/material code) and
//      load the .xlsx + field-map .json from the private `report-templates`
//      bucket, in-memory, via the service-role client.
//   2. Load the finalized DB record + a few joins (batch, product/material,
//      chemist) so every field reference in the map can be resolved.
//   3. Open the template with exceljs, write each mapped value into its Named
//      Range, export to a Buffer.
//   4. Attach the Buffer to the outgoing email (role-routed recipients), which
//      also logs the attempt to notification_log.
//
// This module is server-only (uses SUPABASE_SERVICE_ROLE_KEY). Import it only
// from API route handlers.
// =============================================================================

import "server-only";
import ExcelJS from "exceljs";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import {
  sendEmail,
  XLSX_CONTENT_TYPE,
  type EmailAttachment,
} from "@/lib/notifications/send-email";
import { recipientsFor } from "@/lib/reports/recipients";
import {
  templateBasename,
  templateFiles,
  formTypeFor,
  type ReportSource,
  type ReportVariant,
  type ReportFieldMap,
} from "@/lib/reports/template-map";
import {
  paramsForParty,
  applyPartyReportLabels,
  formatSpecLimits,
  type PartySpecLimits,
} from "@/lib/reports/batch-analysis-params";
import { applySpecAliases, cleanTextResult, coaDecimalsFor, formatCoaValue } from "@/lib/coa/catalog";
import { resolveCoa, type CoaSpec } from "@/lib/coa/resolve-coa";
import { fmtDMY } from "@/lib/format-date";

const BUCKET = "report-templates";

// ---------------------------------------------------------------------------
// Service-role client (same inline pattern as the other Lab QC report routes).
// ---------------------------------------------------------------------------
function getServiceClient(): SupabaseClient {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } }
  );
}

export interface GenerateReportArgs {
  /** Which finalization event fired this. Determines the form type. */
  source: ReportSource;
  /** Primary key of the finalized row in the source table. */
  recordId: string;
  /** batch_analysis only: "final" (JSCI/QC/16) vs "inprocess" (Finish Goods). */
  variant?: ReportVariant;
  /** For COA reports: the coa_documents.id (source row is coa_documents). */
  factoryId?: string;
}

export interface GenerateReportResult {
  ok: boolean;
  /** Populated filename that was emailed (for logging / debugging). */
  filename?: string;
  /** Size of the generated attachment in bytes (spot-check the "small" claim). */
  sizeBytes?: number;
  reason?: string;
}

// ---------------------------------------------------------------------------
// Entry point.
// ---------------------------------------------------------------------------
export async function generateAndEmailReport(
  args: GenerateReportArgs
): Promise<GenerateReportResult> {
  const supabase = getServiceClient();

  // 1) Load the finalized record + joins into a flat, referenceable object.
  const record = await loadRecord(supabase, args.source, args.recordId);
  if (!record) {
    return { ok: false, reason: `record not found: ${args.source}/${args.recordId}` };
  }

  const productCode = record.__product_code as string | null;
  const basename = templateBasename(args.source, productCode, args.variant);

  // 2+3) Produce the populated workbook Buffer.
  //   batch_analysis → DYNAMIC: build a party-filtered, results-only table in
  //   code (no fixed template), so the report shows exactly the party's
  //   parameters and nothing blank. Every other source keeps the fixed
  //   named-range template path.
  let filled: Buffer;
  if (args.source === "batch_analysis") {
    filled = await buildBatchAnalysisWorkbook(record, args.variant);
  } else if (args.source === "job_card") {
    filled = await buildJobCardWorkbook(record);
  } else {
    const { xlsx: xlsxName, json: jsonName } = templateFiles(basename);
    const templateBuf = await downloadFile(supabase, xlsxName);
    if (!templateBuf) {
      return { ok: false, reason: `template not found in bucket: ${xlsxName}` };
    }
    const fieldMap = await loadFieldMap(supabase, jsonName);
    if (!fieldMap) {
      return { ok: false, reason: `field map not found in bucket: ${jsonName}` };
    }
    filled = await populateWorkbook(templateBuf, fieldMap, record, {
      // Incoming inspection: results on page 1, raw measurements on page 2.
      rawMeasurementsOnNewPage: args.source === "rm_qc",
    });
  }
  const filename = `${basename}_${safeRef(record)}.xlsx`;

  const attachment: EmailAttachment = {
    filename,
    contentType: XLSX_CONTENT_TYPE,
    content: filled,
  };

  // 4) Email (role-routed) + log. sendEmail never throws and writes
  //    notification_log for us.
  const formType = formTypeFor(args.source, args.variant);
  const recipients = recipientsFor(formType);
  const subject = buildSubject(args.source, record, args.variant);

  await sendEmail({
    eventType: `report_${args.source}`,
    subject,
    html: buildBodyHtml(args.source, record, filename),
    recipients,
    factoryId: (record.factory_id as string) ?? args.factoryId,
    referenceId: args.recordId,
    attachments: [attachment],
  });

  return { ok: true, filename, sizeBytes: filled.byteLength };
}

// ---------------------------------------------------------------------------
// Storage helpers (in-memory only).
// ---------------------------------------------------------------------------
async function downloadFile(
  supabase: SupabaseClient,
  name: string
): Promise<Buffer | null> {
  const { data, error } = await supabase.storage.from(BUCKET).download(name);
  if (error || !data) {
    // Surface the exact reason: missing bucket vs missing object vs auth.
    console.error(
      `[generate-report] storage download failed for "${BUCKET}/${name}":`,
      error ? error.message : "no data returned"
    );
    return null;
  }
  const arrayBuf = await data.arrayBuffer();
  return Buffer.from(arrayBuf);
}

async function loadFieldMap(
  supabase: SupabaseClient,
  jsonName: string
): Promise<ReportFieldMap | null> {
  const buf = await downloadFile(supabase, jsonName);
  if (!buf) return null;
  try {
    return JSON.parse(buf.toString("utf-8")) as ReportFieldMap;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// exceljs population: write each mapped value into its Named Range.
// ---------------------------------------------------------------------------
async function populateWorkbook(
  templateBuf: Buffer,
  fieldMap: ReportFieldMap,
  record: FlatRecord,
  opts: { rawMeasurementsOnNewPage?: boolean } = {}
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  // Pass a fresh ArrayBuffer slice — avoids a Node/exceljs Buffer type-nominal
  // mismatch and gives exceljs an isolated buffer to read.
  const ab = templateBuf.buffer.slice(
    templateBuf.byteOffset,
    templateBuf.byteOffset + templateBuf.byteLength
  ) as ArrayBuffer;
  await workbook.xlsx.load(ab);

  for (const [namedRange, reference] of Object.entries(fieldMap.fields)) {
    const value = resolveReference(reference, record);
    if (value === undefined) continue; // no data → leave the cell blank
    writeNamedRange(workbook, namedRange, value);
  }

  if (opts.rawMeasurementsOnNewPage) {
    applyIncomingSheetFixes(workbook, record);
    breakBeforeRawMeasurements(workbook);
  }

  const out = await workbook.xlsx.writeBuffer();
  return Buffer.from(out as ArrayBuffer);
}

/**
 * Incoming-inspection sheet fixes applied in code (the .xlsx lives in Storage):
 *  - "Lot No:" is replaced by "Source:" with the supplier name beside it.
 *  - "Ash contain" is corrected to "Ash Content".
 */
function applyIncomingSheetFixes(workbook: ExcelJS.Workbook, record: FlatRecord): void {
  const source = typeof record.source_of_material === "string" ? record.source_of_material : "";
  workbook.eachSheet(sheet => {
    const lotLabels: { row: number; col: number }[] = [];
    sheet.eachRow({ includeEmpty: false }, (row, r) => {
      row.eachCell({ includeEmpty: false }, (cell, c) => {
        const v = cell.value;
        if (typeof v !== "string") return;
        if (/^\s*lot\s*no\.?\s*:?\s*$/i.test(v)) lotLabels.push({ row: r, col: c });
        else if (/ash\s+contain\b/i.test(v)) cell.value = v.replace(/ash\s+contain\b/i, "Ash Content");
      });
    });
    for (const { row, col } of lotLabels) {
      sheet.getCell(row, col).value = "Source:";
      sheet.getCell(row, col + 1).value = source;
    }
  });
}

/**
 * Insert a manual page break just above the "Raw Measurements" heading so the
 * results table prints on page 1 and the raw measurements on page 2. Done in
 * code because the .xlsx template lives in Storage. No-op when the heading is
 * absent or already at the top of the sheet.
 */
function breakBeforeRawMeasurements(workbook: ExcelJS.Workbook): void {
  workbook.eachSheet(sheet => {
    let headingRow = 0;
    sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
      if (headingRow) return;
      row.eachCell({ includeEmpty: false }, cell => {
        if (headingRow) return;
        const v = cell.value;
        if (typeof v === "string" && /^\s*raw\s+measurements?\b/i.test(v)) {
          headingRow = rowNumber;
        }
      });
    });
    if (headingRow <= 1) return;
    // A fit-to-one-page template would ignore the break; keep width fitted,
    // let height flow onto as many pages as needed.
    if (sheet.pageSetup?.fitToPage) {
      sheet.pageSetup.fitToWidth = 1;
      sheet.pageSetup.fitToHeight = 0;
    }
    sheet.getRow(headingRow - 1).addPageBreak();
  });
}

// ---------------------------------------------------------------------------
// Dynamic batch-analysis workbook — built entirely in code (no fixed template).
// Shows ONLY the selected party's calculated result parameters (or the full
// default set when no party). Results only — raw inputs stay in the text email.
// ---------------------------------------------------------------------------
async function buildBatchAnalysisWorkbook(
  record: FlatRecord,
  variant?: ReportVariant
): Promise<Buffer> {
  const tr = (record.test_results ?? {}) as Record<string, unknown>;
  const partyKeys = record.__party_result_keys as string[] | undefined;
  const partyCode = record.party_code as string | undefined;
  const params = applyPartyReportLabels(partyCode, paramsForParty(partyKeys, partyCode)).filter(
    // Ceyenar: the 325 mesh row is optional and, like the COA, appears only
    // when a 325 mesh result was entered.
    (p) =>
      !(
        partyCode === "Ceyenar" &&
        p.resultKey === "mesh325_pct" &&
        (tr.mesh325_pct == null || String(tr.mesh325_pct).trim() === "")
      )
  );
  const isInprocess = variant === "inprocess";

  // The in-process / Finish Goods Testing sheet carries the customer's
  // SPECIFICATION next to each observation (5 columns). The Final Inspection
  // record (JSCI/QC/16) keeps its controlled 4-column layout.
  const COLS = isInprocess ? ["A", "B", "C", "D", "E"] : ["A", "B", "C", "D"];
  const lastCol = COLS[COLS.length - 1];
  const obsCol = isInprocess ? "D" : "C";
  const specByKey = new Map(
    ((record.__party_specs ?? []) as PartySpecLimits[]).map((s) => [s.parameter, s])
  );

  const wb = new ExcelJS.Workbook();
  wb.creator = "JSCI Automation";
  const ws = wb.addWorksheet(isInprocess ? "Finish Goods Testing" : "Final Inspection");
  ws.columns = isInprocess
    ? [{ width: 8 }, { width: 40 }, { width: 26 }, { width: 18 }, { width: 28 }]
    : [{ width: 8 }, { width: 40 }, { width: 18 }, { width: 28 }];

  const thin = { style: "thin" as const };
  const medium = { style: "medium" as const };
  const boxAll = { top: thin, left: thin, bottom: thin, right: thin };
  const setBox = (cell: string) => { ws.getCell(cell).border = boxAll; };
  const centre = (cell: string) => {
    ws.getCell(cell).alignment = { horizontal: "center", vertical: "middle" };
  };
  // Shared fills for a cleaner, printable look.
  const HEADER_FILL = "FFEFE7DA"; // warm sand — company header band
  const TABLE_HEAD_FILL = "FFE4EFE3"; // soft green — parameter table header
  const fill = (cell: string, argb: string) => {
    ws.getCell(cell).fill = { type: "pattern", pattern: "solid", fgColor: { argb } };
  };

  // Header band
  ws.mergeCells(`A1:${lastCol}1`);
  ws.getCell("A1").value = "M/s JAISHIL SULPHUR & CHEMICAL INDUSTRIES";
  ws.getCell("A1").font = { bold: true, size: 14 }; centre("A1");
  ws.getRow(1).height = 22;
  ws.mergeCells(`A2:${lastCol}2`);
  ws.getCell("A2").value = "Plot No-A-20/1 MIDC, Phase-I, DOMBIVALI"; centre("A2");
  ws.mergeCells(`A3:${lastCol}3`);
  ws.getCell("A3").value = isInprocess
    ? "FINISH GOODS TESTING OF SULPHUR"
    : "FINAL INSPECTION RECORD";
  ws.getCell("A3").font = { bold: true, underline: true, size: 12 }; centre("A3");
  ws.getRow(3).height = 20;
  // Header band fill + border box around the 3 title rows.
  for (const row of [1, 2, 3]) {
    for (const c of COLS) {
      fill(`${c}${row}`, HEADER_FILL);
    }
  }
  ws.getCell("A1").border = { top: medium, left: medium, right: medium };
  ws.getCell(`${lastCol}1`).border = { top: medium, right: medium };
  ws.getCell("A3").border = { left: medium, bottom: medium };
  ws.getCell(`${lastCol}3`).border = { right: medium, bottom: medium };

  // Meta block — two-column label/value grid (Mfg + Analysis dates included).
  const meta: [string, string][] = [
    ["Manufacturing Date:", fmtIsoDate(tr.mfg_date)],
    ["Analysis Date:", fmtIsoDate(record.analysis_date)],
    ["Item:", "SULPHUR POWDER - 99.5%"],
    ["Sr No:", str(tr.sr_no)],
    ["Job No:", str(tr.job_no)],
    ["Shift:", str(tr.shift)],
    ["Lot No:", str(tr.lot_no)],
    ["Batch No:", str(record.batch_no)],
    ["Customer:", str(record.customer_name) || "— (no party — full set)"],
    ["Checked By:", str(record.chemist_name)],
  ];
  let r = 5;
  for (const [label, value] of meta) {
    ws.getCell(`A${r}`).value = label; ws.getCell(`A${r}`).font = { bold: true };
    // Label spans A:B (column A is only 8 wide and clipped the label); value spans C:end.
    ws.mergeCells(`A${r}:B${r}`);
    ws.getCell(`A${r}`).alignment = { vertical: "middle" };
    ws.mergeCells(`C${r}:${lastCol}${r}`);
    ws.getCell(`C${r}`).value = value;
    ws.getCell(`C${r}`).alignment = { vertical: "middle", wrapText: true };
    for (const c of COLS) setBox(`${c}${r}`);
    r++;
  }

  // Parameter table header
  r++;
  const H = r;
  ws.getCell(`A${H}`).value = "SR NO";
  ws.getCell(`B${H}`).value = "PARAMETER";
  if (isInprocess) ws.getCell(`C${H}`).value = "SPECIFICATION";
  ws.getCell(`${obsCol}${H}`).value = "OBSERVATION IN %";
  ws.getCell(`${lastCol}${H}`).value = "REMARKS";
  ws.getRow(H).height = 18;
  for (const c of COLS) {
    ws.getCell(`${c}${H}`).font = { bold: true };
    fill(`${c}${H}`, TABLE_HEAD_FILL);
    ws.getCell(`${c}${H}`).alignment = { horizontal: "center", vertical: "middle", wrapText: true };
    setBox(`${c}${H}`);
  }
  r++;

  // One row per party (or full) result parameter — RESULT ONLY.
  let sr = 1;
  for (const p of params) {
    const v = tr[p.resultKey];
    // Print the result exactly as the COA does: the party's own decimals for
    // numbers (Jayam prints as measured), the typed text otherwise.
    const asNumber =
      typeof v === "number" ? v
      : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v)
      : null;
    const display =
      v === undefined || v === null || v === "" ? "-"
      : asNumber != null && !((partyCode === "WE-10" || partyCode === "WE-15") && (p.resultKey === "melting_point" || p.resultKey === "softening_point"))
        ? formatCoaValue(
            asNumber,
            partyCode === "Jayam" ? undefined : coaDecimalsFor(partyCode, p.resultKey),
            ((record.__passing_keys ?? []) as string[]).includes(p.resultKey),
          )
        : cleanTextResult(p.resultKey, String(v));
    ws.getCell(`A${r}`).value = sr; centre(`A${r}`);
    const coaLabel = ((record.__coa_labels ?? {}) as Record<string, string>)[p.resultKey];
    ws.getCell(`B${r}`).value = coaLabel ? coaLabel : p.unit ? `${p.label} (${p.unit})` : p.label;
    if (isInprocess) {
      ws.getCell(`C${r}`).value = formatSpecLimits(specByKey.get(p.resultKey));
      ws.getCell(`C${r}`).alignment = { horizontal: "center", vertical: "middle", wrapText: true };
    }
    ws.getCell(`${obsCol}${r}`).value = display;
    for (const c of COLS) setBox(`${c}${r}`);
    r++; sr++;
  }

  // Label (A:B merged) + value (C:end merged, wrapped, row grows with the text) so
  // nothing is clipped or overlapped.
  const labelValueRow = (label: string, value: string) => {
    ws.mergeCells(`A${r}:B${r}`);
    ws.getCell(`A${r}`).value = label;
    ws.getCell(`A${r}`).font = { bold: true };
    ws.getCell(`A${r}`).alignment = { vertical: "middle", wrapText: true };
    ws.mergeCells(`C${r}:${lastCol}${r}`);
    ws.getCell(`C${r}`).value = value;
    ws.getCell(`C${r}`).alignment = { vertical: "top", wrapText: true };
    for (const col of COLS) setBox(`${col}${r}`);
    const valueW = COLS.slice(2).reduce((w, _c, i) => w + (ws.getColumn(i + 3).width ?? 10), 0);
    const lines = value.split("\n").reduce((n, l) => n + Math.max(1, Math.ceil(l.length / Math.max(1, valueW - 2))), 0);
    ws.getRow(r).height = Math.max(20, lines * 15 + 4);
    r++;
  };

  // In-process: rework action + reasons/reassigned party.
  if (isInprocess) {
    r++;
    ws.mergeCells(`A${r}:${lastCol}${r}`);
    ws.getCell(`A${r}`).value = "Confirmation / Non-Confirmation of Finish Goods";
    ws.getCell(`A${r}`).font = { bold: true }; r++;
    labelValueRow("Rework Action:", str(record.rework_label));
    labelValueRow("Reasons / Reassigned Party:", str(record.remarks));
  } else {
    r++;
    labelValueRow("Remarks:", str(record.remarks));
  }

  // Footer
  r++;
  ws.getCell(`A${r}`).value = isInprocess
    ? "Doc. No. JSCI/QC (Finish Goods Testing)"
    : "Doc. No. JSCI/QC/16";
  ws.getCell(`${obsCol}${r}`).value = "Rev: 00";
  ws.getCell(`${lastCol}${r}`).value = "Authorised Sign.";

  const out = await wb.xlsx.writeBuffer();
  return Buffer.from(out as ArrayBuffer);
}

/** Format an ISO "YYYY-MM-DD" as "DD/MM/YYYY"; pass through anything else. */
function fmtIsoDate(v: unknown): string {
  const s = v === null || v === undefined ? "" : String(v);
  return ISO_DATE_RE.test(s) ? fmtDMY(s, s) : s;
}
/** ISO date or timestamp ("2026-12-22", "2026-12-22T05:48:00Z"). */
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}([T ][\d:.]+(Z|[+-]\d{2}:?\d{2})?)?$/;

/** Coerce a record value to a display string (empty for null/undefined). */
function str(v: unknown): string {
  return v === null || v === undefined ? "" : String(v);
}

// ---------------------------------------------------------------------------
// Pulveriser Job Card workbook — code-generated on Lab QC OK finalization.
// Layout mirrors the physical JSCI/PROD/02 form:
//   • Company header (merged, centred)
//   • Production header grid (2×2 pairs across the row)
//   • Batch details + sulphur/oil in a grid
//   • Hourly readings table (with Low Prod Reason column)
//   • Daily checkpoint checkboxes
//   • Stores & Oil consumption summary
//   • Four-column signature block
//   • QC sign-off
// ---------------------------------------------------------------------------
async function buildJobCardWorkbook(record: FlatRecord): Promise<Buffer> {
  const d = record;
  // All entries of this job number (set by loadJobCard). Falls back to the one
  // finalized card when the job has a single entry / null job_number.
  const entries = ((d.__entries as Record<string, unknown>[]) ?? [d]);
  const wb = new ExcelJS.Workbook();
  wb.creator = "JSCI Automation";
  const ws = wb.addWorksheet("Job Card");

  // 8 columns to support the wide table.
  // A   B      C        D       E       F       G       H
  // col widths
  ws.columns = [
    { width: 22 },  // A – labels (Machine, Batch, Supplier, Oil Issued…) + Sr. No.
    { width: 20 },  // B – माल का कोड नंबर / label
    { width: 22 },  // C – Sulphur details / value
    { width: 22 },  // D – Oil details / value
    { width: 14 },  // E – Classifier VFD / value
    { width: 14 },  // F – Blower In / Blower Out
    { width: 14 },  // G – FG Bag / Packing
    { width: 16 },  // H – Work details / notes
  ];

  const thin   = { style: "thin"   as const };
  const medium = { style: "medium" as const };
  const box    = { top: thin, left: thin, bottom: thin, right: thin };
  const mbox   = { top: medium, left: medium, bottom: medium, right: medium };

  const setBox  = (cell: string) => { ws.getCell(cell).border = box; };
  const setMBox = (cell: string) => { ws.getCell(cell).border = mbox; };
  const centre  = (cell: string) => {
    ws.getCell(cell).alignment = { horizontal: "center", vertical: "middle", wrapText: true };
  };
  const wrap = (cell: string) => {
    ws.getCell(cell).alignment = { vertical: "middle", wrapText: true };
  };

  const HEADER_FILL  = "FFEFE7DA";
  const SECTION_FILL = "FFE8F5E9";
  const TABLE_H_FILL = "FFE4EFE3";
  const fillCell = (cell: string, argb: string) => {
    ws.getCell(cell).fill = { type: "pattern", pattern: "solid", fgColor: { argb } };
  };

  // Production values stored in MT; display as kg (×1000).
  const mtToKg = (v: unknown): string =>
    typeof v === "number" ? String(v * 1000) : v == null ? "" : String(v);

  let r = 1;

  // ── Company header ────────────────────────────────────────────────────────
  ws.mergeCells(`A${r}:H${r}`);
  ws.getCell(`A${r}`).value = "M/s JAISHIL SULPHUR & CHEMICAL INDUSTRIES";
  ws.getCell(`A${r}`).font  = { bold: true, size: 14 };
  ws.getRow(r).height = 22; centre(`A${r}`);
  for (const c of ["A","B","C","D","E","F","G","H"]) fillCell(`${c}${r}`, HEADER_FILL);
  r++;

  ws.mergeCells(`A${r}:H${r}`);
  ws.getCell(`A${r}`).value = "Plot No-A-20/1 MIDC, Phase-I, DOMBIVALI";
  centre(`A${r}`);
  for (const c of ["A","B","C","D","E","F","G","H"]) fillCell(`${c}${r}`, HEADER_FILL);
  r++;

  ws.mergeCells(`A${r}:H${r}`);
  ws.getCell(`A${r}`).value = "PULVERISER JOB CARD (Form JSCI/PROD/02)";
  ws.getCell(`A${r}`).font  = { bold: true, underline: true, size: 12 };
  ws.getRow(r).height = 20; centre(`A${r}`);
  for (const c of ["A","B","C","D","E","F","G","H"]) fillCell(`${c}${r}`, HEADER_FILL);
  r++;
  r++; // blank spacer

  // ── Production header grid (4 label-value pairs across 2 rows) ────────────
  // Row 1: Machine | Job Number | Shift | Job Date
  const hdrLabels1 = ["Machine Number", "Job Number", "Shift", "Job Date"];
  const hdrVals1   = [str(d.machine_number), str(d.job_number), str(d.shift), fmtIsoDate(d.job_date)];
  // Columns A–B = Machine, C–D = Job Number, E–F = Shift, G–H = Job Date
  const hdrCols = [["A","B"],["C","D"],["E","F"],["G","H"]];
  for (let i = 0; i < 4; i++) {
    const [lc, vc] = hdrCols[i];
    ws.getCell(`${lc}${r}`).value = hdrLabels1[i];
    ws.getCell(`${lc}${r}`).font  = { bold: true };
    ws.getCell(`${lc}${r}`).border = box; fillCell(`${lc}${r}`, SECTION_FILL);
    ws.getCell(`${vc}${r}`).value = hdrVals1[i];
    ws.getCell(`${vc}${r}`).border = box; centre(`${vc}${r}`);
  }
  ws.getRow(r).height = 18; r++;

  // Row 2: Batch/Material Code | Party/CODE | Planned Production | Oil Required
  // For a multi-entry job these differ per entry, so the header shows a job
  // summary (count + totals) and the per-entry values appear in the table below.
  const multi = entries.length > 1;
  const sumPlannedKg = entries.reduce((s, e) =>
    s + (typeof e.planned_production_mt === "number" ? (e.planned_production_mt as number) * 1000 : 0), 0);
  const sumOilReq = entries.reduce((s, e) =>
    s + (typeof e.oil_required_kg === "number" ? (e.oil_required_kg as number) : 0), 0);
  const hdrLabels2 = ["Batch / Material Code", "Party / CODE", "Planned Prod. (kg)", "Oil Required (kg)"];
  const hdrVals2   = multi
    ? [
        `${entries.length} entries (see below)`,
        `${entries.length} entries (see below)`,
        `${Math.round(sumPlannedKg)} (total)`,
        `${Math.round(sumOilReq)} (total)`,
      ]
    : [
        str(d.material_code), str(d.party_code),
        mtToKg(d.planned_production_mt), str(d.oil_required_kg),
      ];
  for (let i = 0; i < 4; i++) {
    const [lc, vc] = hdrCols[i];
    ws.getCell(`${lc}${r}`).value = hdrLabels2[i];
    ws.getCell(`${lc}${r}`).font  = { bold: true };
    ws.getCell(`${lc}${r}`).border = box; fillCell(`${lc}${r}`, SECTION_FILL);
    ws.getCell(`${vc}${r}`).value = hdrVals2[i];
    ws.getCell(`${vc}${r}`).border = box; centre(`${vc}${r}`);
  }
  ws.getRow(r).height = 18; r++;
  r++;

  // ── Sulphur & Oil side-by-side block ─────────────────────────────────────
  // Only for a single-entry job; for multi-entry jobs each entry's sulphur/oil
  // appears in the per-entry Operator Details table below (avoids showing just
  // the first entry's values as if they were the whole job's).
  if (entries.length <= 1) {
    ws.mergeCells(`A${r}:D${r}`);
    ws.getCell(`A${r}`).value = "Sulphur Details";
    ws.getCell(`A${r}`).font  = { bold: true, color: { argb: "FF1B5E20" } };
    fillCell(`A${r}`, SECTION_FILL);
    ws.mergeCells(`E${r}:H${r}`);
    ws.getCell(`E${r}`).value = "Oil Details";
    ws.getCell(`E${r}`).font  = { bold: true, color: { argb: "FF1B5E20" } };
    fillCell(`E${r}`, SECTION_FILL); r++;

    const sulRows = [
      ["Supplier",   str(d.sulphur_supplier)],
      ["Lot Number", str(d.sulphur_lot_number)],
      ["Date RM Received", fmtIsoDate(d.sulphur_empty_date)],
    ];
    const oilRows = [
      ["Supplier",       str(d.oil_supplier)],
      // oil_batch_number column now holds the Oil Received Date (ISO).
      ["Received Date",  fmtIsoDate(d.oil_batch_number)],
      ["Quantity (kg)",  str(d.oil_quantity ?? "")],
    ];
    for (let i = 0; i < 3; i++) {
      ws.getCell(`A${r}`).value = sulRows[i][0]; ws.getCell(`A${r}`).font = { bold: true };
      ws.mergeCells(`B${r}:D${r}`); ws.getCell(`B${r}`).value = sulRows[i][1];
      ws.getCell(`E${r}`).value = oilRows[i][0]; ws.getCell(`E${r}`).font = { bold: true };
      ws.mergeCells(`F${r}:H${r}`); ws.getCell(`F${r}`).value = oilRows[i][1];
      for (const c of ["A","B","E","F"]) setBox(`${c}${r}`);
      r++;
    }
    r++;
  }

  // ── Operator details table ────────────────────────────────────────────────
  ws.mergeCells(`A${r}:H${r}`);
  ws.getCell(`A${r}`).value = "Operator Details";
  ws.getCell(`A${r}`).font  = { bold: true, size: 11, color: { argb: "FF1B5E20" } };
  fillCell(`A${r}`, SECTION_FILL); r++;

  // Table header row (Hindi labels matching physical form)
  const opHeaders = [
    "#",
    "माल का कोड नंबर",
    "सल्फर सप्लायर / लॉट / तारीख",
    "तेल सप्लायर / प्राप्ति तारीख",
    "Classifier VFD",
    "Blower In / Out",
    "FG Bag / Packing",
    "काम का विवरण",
  ];
  ws.getRow(r).height = 32;
  opHeaders.forEach((h, i) => {
    const cell = ws.getCell(r, i + 1);
    cell.value = h;
    cell.font  = { bold: true, size: 9 };
    cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
    cell.border = box;
    cell.fill   = { type: "pattern", pattern: "solid", fgColor: { argb: TABLE_H_FILL } };
  });
  r++;

  // One data row PER ENTRY of this job number (Production files 1..N entries).
  entries.forEach((en, idx) => {
    ws.getRow(r).height = 28;
    const opValues = [
      String(idx + 1),
      str(en.material_code),
      [str(en.sulphur_supplier), str(en.sulphur_lot_number), fmtIsoDate(en.sulphur_empty_date)].filter(Boolean).join(" / "),
      [str(en.oil_supplier), fmtIsoDate(en.oil_batch_number)].filter(Boolean).join(" / "),
      // Feeder VFD (migration 134) shares the cell: "Classifier / Feeder: x".
      [str(en.classifier_vfd), str(en.feeder_vfd) ? `Feeder: ${str(en.feeder_vfd)}` : ""].filter(Boolean).join(" / "),
      [str(en.blower_inlet_valve), str(en.blower_outlet_valve)].filter(Boolean).join(" / "),
      [str(en.finished_goods_bag) ? `${str(en.finished_goods_bag)} bags` : "", str(en.packing_size) ? `${str(en.packing_size)} kg` : "", Number(en.loose_kg) > 0 ? `+ ${Number(en.loose_kg)} kg loose` : ""].filter(Boolean).join(", "),
      str(en.work_details),
    ];
    opValues.forEach((v, i) => {
      const cell = ws.getCell(r, i + 1);
      cell.value = v;
      cell.alignment = { vertical: "middle", wrapText: true, horizontal: "center" };
      cell.border = box;
    });
    r++;
  });
  r++;

  // ── Daily checkpoints ─────────────────────────────────────────────────────
  ws.mergeCells(`A${r}:H${r}`);
  ws.getCell(`A${r}`).value = "दैनिक जाँच बिंदु (Daily Checkpoints)";
  ws.getCell(`A${r}`).font  = { bold: true, color: { argb: "FF1B5E20" } };
  fillCell(`A${r}`, SECTION_FILL); r++;

  // Checkpoints are per-entry; show one line per entry when there are several.
  entries.forEach((en, idx) => {
    if (entries.length > 1) {
      ws.getCell(`A${r}`).value = `Entry ${idx + 1} — ${str(en.material_code)}`;
      ws.getCell(`A${r}`).font = { bold: true, size: 9, color: { argb: "FF555555" } };
      r++;
    }
    const checks = [
      ["1. मशीन की सफाई (Machine Cleaning)", en.checkpoint_machine_cleaning],
      ["2. रोलर की जाँच (Roller Check)",     en.checkpoint_roller_check],
      ["3. जाली के कपड़े की जाँच (Mesh Cloth Check)", en.checkpoint_mesh_cloth_check],
    ];
    checks.forEach(([label, val], i) => {
      const col = ["A","C","F"][i];
      const vcol= ["B","D","G"][i];
      ws.getCell(`${col}${r}`).value = String(label);
      ws.getCell(`${col}${r}`).font  = { bold: false, size: 10 };
      ws.getCell(`${vcol}${r}`).value = val ? "✓" : "✗";
      ws.getCell(`${vcol}${r}`).font  = { bold: true, size: 13, color: { argb: val ? "FF1B5E20" : "FFCC0000" } };
      ws.getCell(`${vcol}${r}`).alignment = { horizontal: "center" };
      setBox(`${col}${r}`); setBox(`${vcol}${r}`);
    });
    ws.getRow(r).height = 20; r++;
  });
  r++;

  // ── Hourly readings table ──────────────────────────────────────────────────
  const readings = (d.__readings as Record<string, unknown>[]) ?? [];
  ws.mergeCells(`A${r}:H${r}`);
  ws.getCell(`A${r}`).value = `तास रिडींग / Hourly Readings (${readings.length})`;
  ws.getCell(`A${r}`).font  = { bold: true, size: 11, color: { argb: "FF1B5E20" } };
  fillCell(`A${r}`, SECTION_FILL); r++;

  const rdHdrs = ["Date", "Machine", "Start", "Stop", "Hours", "Planned", "Batch No", "Bags"];
  ws.getRow(r).height = 18;
  rdHdrs.forEach((h, i) => {
    const cell = ws.getCell(r, i + 1);
    cell.value = h; cell.font = { bold: true };
    cell.alignment = { horizontal: "center", vertical: "middle" };
    cell.border = box;
    cell.fill   = { type: "pattern", pattern: "solid", fgColor: { argb: TABLE_H_FILL } };
  });
  r++;

  if (readings.length === 0) {
    ws.mergeCells(`A${r}:H${r}`);
    ws.getCell(`A${r}`).value = "No readings recorded.";
    ws.getCell(`A${r}`).alignment = { horizontal: "center" };
    r++;
  } else {
    for (const rd of readings) {
      const row = [
        fmtIsoDate(rd.reading_date), str(rd.machine),
        str(rd.start_time), str(rd.stop_time), str(rd.total_hours),
        str(rd.planned_production), str(rd.batch_no), str(rd.bags),
      ];
      row.forEach((v, i) => {
        const cell = ws.getCell(r, i + 1);
        cell.value = v;
        cell.alignment = { horizontal: "center", vertical: "middle" };
        cell.border = box;
      });
      // Low production reason as a sub-row if present
      if (rd.low_production_reason) {
        r++;
        ws.mergeCells(`A${r}:H${r}`);
        ws.getCell(`A${r}`).value = `  ↳ Low prod. reason: ${str(rd.low_production_reason)}`;
        ws.getCell(`A${r}`).font  = { italic: true, color: { argb: "FFCC6600" }, size: 9 };
      }
      r++;
    }
  }
  r++;

  // ── Machine close / band time table ────────────────────────────────────────
  const closeTimes = (d.__close_times as Record<string, unknown>[]) ?? [];
  ws.mergeCells(`A${r}:H${r}`);
  ws.getCell(`A${r}`).value = `मशीन बंद समय / Machine Close Time (${closeTimes.length})`;
  ws.getCell(`A${r}`).font  = { bold: true, size: 11, color: { argb: "FF1B5E20" } };
  fillCell(`A${r}`, SECTION_FILL); r++;

  const ctHdrs = ["#", "Date", "Close Time", "Restart Time", "Reason / Remark"];
  const ctSpans = [["A","A"], ["B","B"], ["C","C"], ["D","D"], ["E","H"]];
  ws.getRow(r).height = 18;
  ctHdrs.forEach((h, i) => {
    const [lc, rc] = ctSpans[i];
    if (lc !== rc) ws.mergeCells(`${lc}${r}:${rc}${r}`);
    const cell = ws.getCell(`${lc}${r}`);
    cell.value = h; cell.font = { bold: true };
    cell.alignment = { horizontal: "center", vertical: "middle" };
    cell.border = box;
    cell.fill   = { type: "pattern", pattern: "solid", fgColor: { argb: TABLE_H_FILL } };
  });
  r++;

  if (closeTimes.length === 0) {
    ws.mergeCells(`A${r}:H${r}`);
    ws.getCell(`A${r}`).value = "No machine close times recorded.";
    ws.getCell(`A${r}`).alignment = { horizontal: "center" };
    r++;
  } else {
    closeTimes.forEach((ct, idx) => {
      ws.getCell(`A${r}`).value = String(idx + 1);
      ws.getCell(`B${r}`).value = fmtIsoDate(ct.close_date);
      ws.getCell(`C${r}`).value = str(ct.close_time);
      ws.getCell(`D${r}`).value = str(ct.restart_time);
      ws.mergeCells(`E${r}:H${r}`);
      ws.getCell(`E${r}`).value = str(ct.reason);
      for (const c of ["A","B","C","D","E"]) {
        ws.getCell(`${c}${r}`).alignment = { horizontal: "center", vertical: "middle", wrapText: true };
        setBox(`${c}${r}`);
      }
      r++;
    });
  }
  r++;

  // ── Change Over register (with Stores verification status) ────────────────
  const changeOvers = (d.__change_overs as Record<string, unknown>[]) ?? [];
  ws.mergeCells(`A${r}:H${r}`);
  ws.getCell(`A${r}`).value = `Change Over (${changeOvers.length})`;
  ws.getCell(`A${r}`).font  = { bold: true, size: 11, color: { argb: "FF1B5E20" } };
  fillCell(`A${r}`, SECTION_FILL); r++;

  const coHdrs  = ["Sr", "Date / Shift", "Machine", "Previous -> Next", "Time", "Test bags", "Stores verification"];
  const coSpans = [["A","A"], ["B","B"], ["C","C"], ["D","D"], ["E","E"], ["F","F"], ["G","H"]];
  ws.getRow(r).height = 18;
  coHdrs.forEach((h, i) => {
    const [lc, rc] = coSpans[i];
    if (lc !== rc) ws.mergeCells(`${lc}${r}:${rc}${r}`);
    const cell = ws.getCell(`${lc}${r}`);
    cell.value = h; cell.font = { bold: true };
    cell.alignment = { horizontal: "center", vertical: "middle" };
    cell.border = box;
    cell.fill   = { type: "pattern", pattern: "solid", fgColor: { argb: TABLE_H_FILL } };
  });
  r++;

  if (changeOvers.length === 0) {
    ws.mergeCells(`A${r}:H${r}`);
    ws.getCell(`A${r}`).value = "No change over recorded.";
    ws.getCell(`A${r}`).alignment = { horizontal: "center" };
    r++;
  } else {
    changeOvers.forEach(co => {
      const notReq = co.not_required === true;
      const verification = notReq
        ? `Not required: ${str(co.not_required_reason)}`
        : co.status === "approved"
          ? `Approved - counted ${str(co.stores_counted)}${co.stores_remark ? ` (${str(co.stores_remark)})` : ""}`
          : co.status === "rejected"
            ? `Rejected - ${str(co.stores_remark)}`
            : "Pending Stores verification";
      ws.getCell(`A${r}`).value = str(co.seq_no);
      ws.getCell(`B${r}`).value = `${fmtIsoDate(co.change_date)} / ${str(co.shift)}`;
      ws.getCell(`C${r}`).value = str(co.machine_number);
      ws.getCell(`D${r}`).value = `${str(co.previous_code)} -> ${str(co.next_code)}`;
      ws.getCell(`E${r}`).value = notReq ? "-" : str(co.changeover_time).slice(0, 5);
      ws.getCell(`F${r}`).value = notReq ? "-" : `${str(co.bags_count)} x ${str(co.bag_weight_kg)} = ${str(co.total_kg)} kg${co.bag_numbers ? ` (${str(co.bag_numbers)})` : ""}`;
      ws.mergeCells(`G${r}:H${r}`);
      ws.getCell(`G${r}`).value = verification;
      for (const c of ["A","B","C","D","E","F","G"]) {
        ws.getCell(`${c}${r}`).alignment = { horizontal: "center", vertical: "middle", wrapText: true };
        setBox(`${c}${r}`);
      }
      r++;
    });
  }
  r++;

  // ── Stores & Oil consumption summary ──────────────────────────────────────
  ws.mergeCells(`A${r}:H${r}`);
  ws.getCell(`A${r}`).value = "Stores & Oil Consumption";
  ws.getCell(`A${r}`).font  = { bold: true, size: 11, color: { argb: "FF1B5E20" } };
  fillCell(`A${r}`, SECTION_FILL); r++;

  // Oil consumption + stores figures are per entry; render one block per entry.
  entries.forEach((en, idx) => {
    if (entries.length > 1) {
      ws.mergeCells(`A${r}:H${r}`);
      ws.getCell(`A${r}`).value = `Entry ${idx + 1} — ${str(en.material_code)}`;
      ws.getCell(`A${r}`).font = { bold: true, size: 9, color: { argb: "FF555555" } };
      r++;
    }
    const oilSumRows: [string, string][] = [
      ["Oil Issued (kg)",               str(en.oil_issued_kg)],
      ["Actual Production (kg)",        mtToKg(en.actual_production_mt)],
      ["Expected Oil (kg)",             str(en.expected_oil_kg)],
      ["Actual Oil Consumption (kg)",   str(en.actual_oil_consumption_kg)],
      ["Oil Variance (kg)",             str(en.oil_variance_kg)],
      ["Extra / Leftover Balance (kg)", str(en.oil_extra_leftover_balance_kg)],
      ["Oil Consumption %",             typeof en.oil_consumption_percent === "number" ? `${(en.oil_consumption_percent as number).toFixed(2)}%` : str(en.oil_consumption_percent)],
      ["QC Incharge Note",              str(en.qc_incharge_note)],
      ["Stores Incharge Note",          str(en.stores_incharge_note)],
    ];
    // Two pairs per row (4 columns each)
    for (let i = 0; i < oilSumRows.length; i += 2) {
      const [l1, v1] = oilSumRows[i];
      const [l2, v2] = oilSumRows[i + 1] ?? ["", ""];
      ws.getCell(`A${r}`).value = l1; ws.getCell(`A${r}`).font = { bold: true };
      ws.mergeCells(`B${r}:D${r}`); ws.getCell(`B${r}`).value = v1;
      ws.getCell(`E${r}`).value = l2; ws.getCell(`E${r}`).font = { bold: true };
      ws.mergeCells(`F${r}:H${r}`); ws.getCell(`F${r}`).value = v2;
      for (const c of ["A","B","E","F"]) setBox(`${c}${r}`);
      r++;
    }
  });
  r++;

  // ── QC Sign-off ────────────────────────────────────────────────────────────
  ws.mergeCells(`A${r}:H${r}`);
  ws.getCell(`A${r}`).value = "QC Sign-off";
  ws.getCell(`A${r}`).font  = { bold: true, size: 11, color: { argb: "FF1B5E20" } };
  fillCell(`A${r}`, SECTION_FILL); r++;

  const labResult = d.__lab_result === "ok" ? "OK — Finalized ✓" : str(d.__lab_result);
  const qcRows: [string, string][] = [
    ["Lab Result",   labResult],
    ["Lab Remark",   str(d.__lab_remark)],
    ["Reviewed By",  str(d.__lab_by)],
    ["Reviewed At",  fmtIsoDate(d.__lab_at)],
  ];
  for (const [lbl, val] of qcRows) {
    ws.getCell(`A${r}`).value = lbl; ws.getCell(`A${r}`).font = { bold: true };
    ws.mergeCells(`B${r}:H${r}`); ws.getCell(`B${r}`).value = val;
    setBox(`A${r}`); setBox(`B${r}`);
    r++;
  }
  r++;

  // ── Signature block ────────────────────────────────────────────────────────
  ws.getRow(r).height = 40;
  const sigLabels = ["Operator", "Maintenance\nIncharge", "Production\nIncharge", "QC Incharge"];
  const sigCols   = [["A","B"],["C","D"],["E","F"],["G","H"]];
  sigLabels.forEach((lbl, i) => {
    const [lc, vc] = sigCols[i];
    ws.mergeCells(`${lc}${r}:${vc}${r}`);
    ws.getCell(`${lc}${r}`).value = lbl;
    ws.getCell(`${lc}${r}`).font  = { bold: true, size: 9 };
    ws.getCell(`${lc}${r}`).alignment = { horizontal: "center", vertical: "bottom", wrapText: true };
    setMBox(`${lc}${r}`);
  });
  r++;

  // ── Footer ─────────────────────────────────────────────────────────────────
  ws.mergeCells(`A${r}:D${r}`);
  ws.getCell(`A${r}`).value = "DOC NO- JSCI/PROD/02    REV: 02    Date: 01/01/2024";
  ws.getCell(`A${r}`).font  = { size: 8, italic: true };
  ws.mergeCells(`E${r}:H${r}`);
  ws.getCell(`E${r}`).value = "Authorised Sign.";
  ws.getCell(`E${r}`).alignment = { horizontal: "right" };
  ws.getCell(`E${r}`).font  = { bold: true };

  const out = await wb.xlsx.writeBuffer();
  return Buffer.from(out as ArrayBuffer);
}

/**
 * Write a value into every cell of a Named Range. definedNames.getRanges
 * returns entries like `Sheet1!$B$5` or `Sheet1!$B$5:$B$5`; we expand each and
 * set the value on the target cell(s).
 */
function writeNamedRange(
  workbook: ExcelJS.Workbook,
  name: string,
  value: string | number | boolean
): void {
  const { ranges } = workbook.definedNames.getRanges(name);
  if (!ranges || ranges.length === 0) return; // Named Range not in workbook

  for (const rangeStr of ranges) {
    const parsed = parseRange(rangeStr);
    if (!parsed) continue;
    const sheet = workbook.getWorksheet(parsed.sheet);
    if (!sheet) continue;
    // For a single-cell name (the common case) start === end.
    for (let r = parsed.startRow; r <= parsed.endRow; r++) {
      for (let c = parsed.startCol; c <= parsed.endCol; c++) {
        sheet.getCell(r, c).value = value as ExcelJS.CellValue;
      }
    }
  }
}

interface ParsedRange {
  sheet: string;
  startRow: number;
  startCol: number;
  endRow: number;
  endCol: number;
}

/** Parse `Sheet Name!$B$5` or `Sheet!$B$5:$C$7` into row/col bounds. */
function parseRange(rangeStr: string): ParsedRange | null {
  const bang = rangeStr.lastIndexOf("!");
  if (bang < 0) return null;
  let sheet = rangeStr.slice(0, bang);
  // Sheet names with spaces/specials are wrapped in single quotes: 'My Sheet'
  if (sheet.startsWith("'") && sheet.endsWith("'")) {
    sheet = sheet.slice(1, -1).replace(/''/g, "'");
  }
  const addr = rangeStr.slice(bang + 1);
  const [a, b] = addr.split(":");
  const start = parseCellAddress(a);
  if (!start) return null;
  const end = b ? parseCellAddress(b) : start;
  if (!end) return null;
  return {
    sheet,
    startRow: Math.min(start.row, end.row),
    startCol: Math.min(start.col, end.col),
    endRow: Math.max(start.row, end.row),
    endCol: Math.max(start.col, end.col),
  };
}

/** `$B$5` / `B5` → { row, col } (1-indexed). */
function parseCellAddress(a: string): { row: number; col: number } | null {
  const m = /^\$?([A-Za-z]+)\$?(\d+)$/.exec(a.trim());
  if (!m) return null;
  const col = colToNumber(m[1]);
  const row = parseInt(m[2], 10);
  if (!col || !row) return null;
  return { row, col };
}

function colToNumber(letters: string): number {
  let n = 0;
  for (const ch of letters.toUpperCase()) {
    n = n * 26 + (ch.charCodeAt(0) - 64);
  }
  return n;
}

// ---------------------------------------------------------------------------
// Field reference resolution: "table.column" or "table.test_results.key".
// ---------------------------------------------------------------------------
type FlatRecord = Record<string, unknown> & {
  test_results?: Record<string, unknown>;
};

function resolveReference(
  reference: string,
  record: FlatRecord
): string | number | boolean | undefined {
  const parts = reference.split(".");
  // Drop the leading table name — the record is already the right row.
  // Supported: <table>.<column>  and  <table>.test_results.<key>
  if (parts.length >= 3 && parts[1] === "test_results") {
    const key = parts.slice(2).join(".");
    const v = record.test_results?.[key];
    return normaliseValue(v);
  }
  const column = parts[parts.length - 1];
  return normaliseValue(record[column]);
}

function normaliseValue(
  v: unknown
): string | number | boolean | undefined {
  if (v === null || v === undefined || v === "") return undefined;
  if (typeof v === "number" || typeof v === "boolean") return v;
  // ISO dates/timestamps print as dd/mm/yyyy in every filled template.
  if (typeof v === "string") return ISO_DATE_RE.test(v) ? fmtDMY(v, v) : v;
  if (v instanceof Date) return fmtDMY(v);
  // dates / objects → string
  return String(v);
}

// ---------------------------------------------------------------------------
// Record loading — one query per source, flattened with derived aliases so the
// field map can reference `batch_no`, `product_name`, `chemist_name`, etc.
// ---------------------------------------------------------------------------
async function loadRecord(
  supabase: SupabaseClient,
  source: ReportSource,
  recordId: string
): Promise<FlatRecord | null> {
  switch (source) {
    case "rm_qc":
      return loadRmQc(supabase, recordId);
    case "batch_analysis":
      return loadBatchAnalysis(supabase, recordId);
    case "product_qc":
      return loadProductQc(supabase, recordId);
    case "coa":
      return loadCoa(supabase, recordId);
    case "job_card":
      return loadJobCard(supabase, recordId);
  }
}

async function loadJobCard(
  supabase: SupabaseClient,
  id: string
): Promise<FlatRecord | null> {
  const { data, error } = await supabase
    .from("pulveriser_job_cards")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (error) {
    console.error("[generate-report] pulveriser_job_cards load error:", error.message);
    return null;
  }
  if (!data) return null;
  const d = data as Record<string, unknown>;

  // ── Gather ALL entries that share this card's job_number ──────────────────
  // Production files up to several entries under one job_number; the finalized
  // report should cover every entry of that job, not just the one that was
  // reviewed. Fall back to this single card when job_number is null/empty.
  const jobNumber = (d.job_number as string | null) ?? null;
  let entries: Record<string, unknown>[] = [d];
  if (jobNumber && jobNumber.trim() !== "") {
    const { data: siblings } = await supabase
      .from("pulveriser_job_cards")
      .select("*")
      .eq("factory_id", d.factory_id as string)
      .eq("job_number", jobNumber)
      .order("created_at");
    if (siblings && siblings.length > 0) {
      entries = siblings as Record<string, unknown>[];
    }
  }
  const entryIds = entries.map(e => e.id as string);

  // Hourly readings for ALL entries of this job (readings are job-level, but we
  // union across every entry id so none are missed regardless of anchor).
  const { data: readings } = await supabase
    .from("pulveriser_hourly_readings")
    .select("*")
    .in("job_card_id", entryIds)
    .order("created_at");

  // De-duplicate readings (job-level readings are anchored to one id, but a
  // union across ids is safe; dedupe by row id just in case).
  const seenReading = new Set<string>();
  const uniqueReadings = ((readings ?? []) as Record<string, unknown>[]).filter(rd => {
    const rid = rd.id as string;
    if (seenReading.has(rid)) return false;
    seenReading.add(rid);
    return true;
  });
  // When two products of one job run one after the other on the same machine,
  // the later entry's production row can be saved under both cards (the first
  // card is locked once it is sent to QC). Keep only the LATEST row per batch so
  // the report never shows the same batch twice. Rows without a batch are kept.
  const lastIdxByBatch = new Map<string, number>();
  uniqueReadings.forEach((rd, i) => {
    const b = String(rd.batch_no ?? "").trim();
    if (b) lastIdxByBatch.set(b, i);
  });
  const allReadings = uniqueReadings.filter((rd, i) => {
    const b = String(rd.batch_no ?? "").trim();
    return !b || lastIdxByBatch.get(b) === i;
  });

  // Machine close / band times for all entries of this job.
  const { data: closeTimes } = await supabase
    .from("pulveriser_machine_close_times")
    .select("id, close_date, close_time, restart_time, reason")
    .in("job_card_id", entryIds)
    .order("close_date")
    .order("close_time");

  // Change-over register lines (with Stores verification status) for all entries.
  const { data: changeOvers } = await supabase
    .from("pulveriser_change_overs")
    .select("seq_no, change_date, shift, machine_number, previous_code, next_code, changeover_time, bags_count, bag_weight_kg, total_kg, bag_numbers, status, stores_counted, stores_remark, not_required, not_required_reason")
    .in("job_card_id", entryIds)
    .order("change_date")
    .order("seq_no");

  // Latest lab review on the finalized card for the QC sign-off block.
  const { data: review } = await supabase
    .from("pulveriser_job_card_reviews")
    .select("result, remark, reviewed_by, reviewed_at")
    .eq("job_card_id", id)
    .order("reviewed_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const rev = (review ?? null) as Record<string, unknown> | null;
  const labByName = rev?.reviewed_by
    ? await getChemistName(supabase, rev.reviewed_by as string)
    : null;

  return flatten(d, {
    // batch_no alias for the shared filename helper / subject line.
    batch_no: d.job_number ?? d.material_code ?? d.id,
    __entries: entries,
    __readings: allReadings,
    __close_times: (closeTimes ?? []) as Record<string, unknown>[],
    __change_overs: (changeOvers ?? []) as Record<string, unknown>[],
    __lab_result: rev?.result ?? null,
    __lab_remark: rev?.remark ?? null,
    __lab_by: labByName,
    __lab_at: rev?.reviewed_at ?? null,
  });
}

/**
 * Source (supplier) of the received material: the linked receipt, else the
 * latest receipt on the same batch. Prefers the vendors master name, falls
 * back to the free-text supplier_name. Returns null when nothing is found.
 */
async function getRmSource(
  supabase: SupabaseClient,
  qc: Record<string, unknown>
): Promise<string | null> {
  try {
    const cols = "supplier_name, vendor_id";
    type Rec = { supplier_name: string | null; vendor_id: string | null };
    const byId = qc.receipt_id
      ? ((await supabase.from("rm_receipts").select(cols)
          .eq("id", qc.receipt_id as string).maybeSingle()).data as Rec | null)
      : null;
    const byBatch = !byId && qc.batch_id
      ? ((await supabase.from("rm_receipts").select(cols)
          .eq("batch_id", qc.batch_id as string)
          .order("created_at", { ascending: false }).limit(1).maybeSingle()).data as Rec | null)
      : null;
    const rec: Rec | null = byId ?? byBatch;
    if (!rec) return null;
    if (rec.vendor_id) {
      const { data: v } = await supabase.from("vendors").select("vendor_name")
        .eq("id", rec.vendor_id).maybeSingle();
      const name = (v as { vendor_name?: string } | null)?.vendor_name;
      if (name) return name;
    }
    return rec.supplier_name || null;
  } catch (e) {
    console.error("[generate-report] source lookup failed:", e);
    return null;
  }
}

async function loadRmQc(
  supabase: SupabaseClient,
  id: string
): Promise<FlatRecord | null> {
  const { data, error } = await supabase
    .from("rm_qc")
    .select(
      "id, factory_id, batch_id, material_id, chemist_id, test_date, appearance, remarks, test_results, receipt_id"
    )
    .eq("id", id)
    .maybeSingle();
  if (error) {
    console.error("[generate-report] rm_qc load error:", error.message);
    return null;
  }
  if (!data) return null;
  const d = data as Record<string, unknown>;
  const batch = await getBatch(supabase, d.batch_id as string);
  const material = await getMaterial(supabase, d.material_id as string);
  return flatten(d, {
    batch_no: batch?.batch_number ?? null,
    // Raw-material lot number is intentionally not reported on the incoming
    // inspection record; the sheet shows the material's source instead.
    lot_no: null,
    source_of_material: await getRmSource(supabase, d),
    material_name: material?.name ?? null,
    chemist_name: await getChemistName(supabase, d.chemist_id as string),
    __product_code: material?.code ?? null,
  });
}

async function loadBatchAnalysis(
  supabase: SupabaseClient,
  id: string
): Promise<FlatRecord | null> {
  const { data, error } = await supabase
    .from("batch_analysis")
    .select(
      "id, factory_id, batch_id, chemist_id, party_code, rework_action, analysis_date, appearance, remarks, test_results"
    )
    .eq("id", id)
    .maybeSingle();
  if (error) {
    console.error("[generate-report] batch_analysis load error:", error.message);
    return null;
  }
  if (!data) return null;
  const d = data as Record<string, unknown>;
  const batch = await getBatch(supabase, d.batch_id as string);
  const product = batch?.product_id
    ? await getProduct(supabase, batch.product_id as string)
    : null;
  const party = await getPartyName(supabase, d.party_code as string);
  // The party's result-parameter keys drive which rows appear in the report.
  const partyResultKeys = d.party_code
    ? await getPartySpecKeys(supabase, d.party_code as string)
    : [];
  // For passing-basis parameters (MRF mesh), transform stored % retained →
  // % passing (= 100 - retained) so the printed report matches the COA.
  // Raw (retained-basis) results, kept for the COA-label lookup below.
  const rawResults = { ...((d.test_results ?? {}) as Record<string, unknown>) };
  const passingKeys = await getPassingSpecKeys(supabase, d.party_code as string);
  if (passingKeys.length > 0) {
    const tr = { ...((d.test_results ?? {}) as Record<string, unknown>) };
    for (const key of passingKeys) {
      const retained = parseFloat(String(tr[key] ?? ""));
      if (!isNaN(retained)) tr[key] = Number((100 - retained).toFixed(4));
    }
    d.test_results = tr;
  }
  // Human-readable rework action for the in-process report.
  const reworkLabel =
    d.rework_action === "downgrade_grade_b" ? "Downgrade to Grade B"
    : d.rework_action === "reroute_repackaging" ? "Reroute for repackaging"
    : null;
  const partySpecRows = await getPartySpecRows(supabase, d.party_code as string);
  const coaLabels = await getCoaLabels(supabase, d.party_code as string, rawResults, String(batch?.batch_number ?? ""));
  return flatten(d, {
    __coa_labels: coaLabels,
    rework_label: reworkLabel,
    __party_result_keys: partyResultKeys,
    __party_specs: partySpecRows,
    __passing_keys: passingKeys,
    batch_no: batch?.batch_number ?? null,
    lot_no: batch?.lot_number ?? null,
    chemist_name: await getChemistName(supabase, d.chemist_id as string),
    // Customer / party for the Final Inspection header. party_code is the raw
    // code; customer_name is the display name from the parties master.
    customer_name: party?.customer_name ?? (d.party_code as string) ?? null,
    // batch_analysis is Sulphur-Powder-only; fall back to that code if the
    // batch has no product linked.
    __product_code: product?.code ?? "SULPHUR_POWDER_FG",
  });
}

async function loadProductQc(
  supabase: SupabaseClient,
  id: string
): Promise<FlatRecord | null> {
  const { data, error } = await supabase
    .from("product_qc")
    .select(
      "id, factory_id, batch_id, product_id, chemist_id, phase, test_date, appearance, overall_result, remarks, test_results"
    )
    .eq("id", id)
    .maybeSingle();
  if (error) {
    console.error("[generate-report] product_qc load error:", error.message);
    return null;
  }
  if (!data) return null;
  const d = data as Record<string, unknown>;
  const batch = await getBatch(supabase, d.batch_id as string);
  const product = await getProduct(supabase, d.product_id as string);
  return flatten(d, {
    batch_no: batch?.batch_number ?? null,
    lot_no: batch?.lot_number ?? null,
    product_name: product?.name ?? null,
    chemist_name: await getChemistName(supabase, d.chemist_id as string),
    // job_no is not a column; expose null so a template Named Range stays blank.
    job_no: null,
    __product_code: product?.code ?? null,
  });
}

async function loadCoa(
  supabase: SupabaseClient,
  id: string
): Promise<FlatRecord | null> {
  // COA joins in the source product_qc so the field map can pull actual results
  // from `product_qc.test_results.*` alongside coa dispatch metadata.
  const { data, error } = await supabase
    .from("coa_documents")
    .select(
      `id, factory_id, product_qc_id, customer_name, customer_address, test_report_no,
       lot_no, batch_no, qty, invoice_no, vehicle_no, mfg_date, generated_at`
    )
    .eq("id", id)
    .maybeSingle();
  if (error) {
    console.error("[generate-report] coa_documents load error:", error.message);
    return null;
  }
  if (!data) return null;
  const d = data as Record<string, unknown>;

  // Pull actual results from the source product_qc row.
  let pqc: Record<string, unknown> | null = null;
  let product: { code: string | null; name: string | null } | null = null;
  if (d.product_qc_id) {
    const { data: pq } = await supabase
      .from("product_qc")
      .select("product_id, appearance, test_results")
      .eq("id", d.product_qc_id as string)
      .maybeSingle();
    pqc = (pq as Record<string, unknown>) ?? null;
    if (pqc?.product_id) {
      product = await getProduct(supabase, pqc.product_id as string);
    }
  }

  // The COA field map references both `coa.*` and `product_qc.test_results.*`.
  // Flatten so the resolver (which drops the table prefix) finds them: put the
  // product_qc appearance/test_results at the top level.
  const flat: FlatRecord = {
    ...d,
    appearance: (pqc?.appearance as string) ?? null,
    test_results: (pqc?.test_results as Record<string, unknown>) ?? {},
    __product_code: product?.code ?? "SULPHUR_POWDER_FG",
  };
  return flat;
}

// ---------------------------------------------------------------------------
// Follow-up lookups. QC tables reference auth.users(id) for chemist_id, and
// there is no PostgREST FK embed to public.profiles, so we resolve names and
// related rows with simple separate queries (the pattern used elsewhere).
// ---------------------------------------------------------------------------
async function getBatch(
  supabase: SupabaseClient,
  batchId: string | null | undefined
): Promise<{
  batch_number: string | null;
  lot_number: string | null;
  product_id: string | null;
} | null> {
  if (!batchId) return null;
  const { data } = await supabase
    .from("batches")
    .select("batch_number, lot_number, product_id")
    .eq("id", batchId)
    .maybeSingle();
  return (data as {
    batch_number: string | null;
    lot_number: string | null;
    product_id: string | null;
  }) ?? null;
}

async function getProduct(
  supabase: SupabaseClient,
  productId: string | null | undefined
): Promise<{ code: string | null; name: string | null } | null> {
  if (!productId) return null;
  const { data } = await supabase
    .from("products")
    .select("code, name")
    .eq("id", productId)
    .maybeSingle();
  return (data as { code: string | null; name: string | null }) ?? null;
}

async function getMaterial(
  supabase: SupabaseClient,
  materialId: string | null | undefined
): Promise<{ code: string | null; name: string | null } | null> {
  if (!materialId) return null;
  const { data } = await supabase
    .from("materials")
    .select("code, name")
    .eq("id", materialId)
    .maybeSingle();
  return (data as { code: string | null; name: string | null }) ?? null;
}

async function getPartyName(
  supabase: SupabaseClient,
  partyCode: string | null | undefined
): Promise<{ customer_name: string | null } | null> {
  if (!partyCode) return null;
  const { data } = await supabase
    .from("parties")
    .select("customer_name")
    .eq("party_code", partyCode)
    .maybeSingle();
  return (data as { customer_name: string | null }) ?? null;
}

/** The result-parameter keys a party specs on (coa_customer_specs.parameter). */
async function getPartySpecKeys(
  supabase: SupabaseClient,
  partyCode: string
): Promise<string[]> {
  const { data } = await supabase
    .from("coa_customer_specs")
    .select("parameter")
    .eq("party_code", partyCode)
    .eq("is_active", true)
    .or("is_hidden_row.is.null,is_hidden_row.eq.false");
  return ((data ?? []) as { parameter: string }[]).map((r) => r.parameter);
}

/**
 * The label each parameter carries on the party's COA (resolved by the COA
 * engine itself), so the report names every row exactly as the COA does.
 * Empty when the party has no specs or the lookup fails (the report then uses
 * its own default labels).
 */
async function getCoaLabels(
  supabase: SupabaseClient,
  partyCode: string | null | undefined,
  results: Record<string, unknown>,
  batchNumber: string,
): Promise<Record<string, string>> {
  if (!partyCode) return {};
  try {
    const { data } = await supabase
      .from("coa_customer_specs")
      .select("parameter, parameter_label, unit, min_value, max_value, target_value, test_method, remarks, sort_order, needs_verification, display_as_passing, mesh_basis, result_mode, is_hidden_row, editable_at_coa, container_type, heat_loss_temp, fixed_pass_text, is_calculation_input")
      .eq("party_code", partyCode)
      .eq("is_active", true);
    if (!data || data.length === 0) return {};
    const r = resolveCoa(
      [{ batchNumber, testResults: results, lotNo: null, mfgDate: null, partyCode }],
      data as unknown as CoaSpec[],
      partyCode,
    );
    const out: Record<string, string> = {};
    for (const row of r.rows) if (row.qcSourceField) out[row.qcSourceField] = row.label;
    return out;
  } catch {
    return {};
  }
}
/**
 * The party's full spec rows (limits, not just the keys) so the in-process
 * report can print the SPECIFICATION column. Same aliasing as the form / COA
 * (a "moisture" spec is read from Heat Loss).
 */
async function getPartySpecRows(
  supabase: SupabaseClient,
  partyCode: string | null | undefined
): Promise<PartySpecLimits[]> {
  if (!partyCode) return [];
  const { data, error } = await supabase
    .from("coa_customer_specs")
    .select("parameter, min_value, max_value, target_value, display_as_passing, fixed_pass_text")
    .eq("party_code", partyCode)
    .eq("is_active", true)
    .or("is_hidden_row.is.null,is_hidden_row.eq.false");
  if (error) {
    console.error("[generate-report] party spec rows load error:", error.message);
    return [];
  }
  return applySpecAliases((data ?? []) as PartySpecLimits[]);
}

/**
 * Parameter keys where display_as_passing = true for this party. The stored
 * batch_analysis value is % retained; the report should print % passing
 * (= 100 - retained) for these rows (MRF mesh).
 */
async function getPassingSpecKeys(
  supabase: SupabaseClient,
  partyCode: string | null | undefined
): Promise<string[]> {
  if (!partyCode) return [];
  const { data } = await supabase
    .from("coa_customer_specs")
    .select("parameter")
    .eq("party_code", partyCode)
    .eq("is_active", true)
    .eq("display_as_passing", true);
  return ((data ?? []) as { parameter: string }[]).map((r) => r.parameter);
}

async function getChemistName(
  supabase: SupabaseClient,
  chemistId: string | null | undefined
): Promise<string | null> {
  if (!chemistId) return null;
  const { data } = await supabase
    .from("profiles")
    .select("full_name")
    .eq("id", chemistId)
    .maybeSingle();
  return (data as { full_name: string | null })?.full_name ?? null;
}

// ---------------------------------------------------------------------------
// Small helpers.
// ---------------------------------------------------------------------------
function flatten(
  base: Record<string, unknown>,
  derived: Record<string, unknown>
): FlatRecord {
  return { ...base, ...derived } as FlatRecord;
}

function safeRef(record: FlatRecord): string {
  const raw =
    (record.batch_no as string) ||
    (record.test_report_no != null ? `RPT${record.test_report_no}` : "") ||
    (record.id as string) ||
    "report";
  return String(raw).replace(/[^A-Za-z0-9._-]+/g, "-").slice(0, 40);
}

function buildSubject(
  source: ReportSource,
  record: FlatRecord,
  variant?: ReportVariant
): string {
  const batch = (record.batch_no as string) ?? (record.id as string) ?? "";
  switch (source) {
    case "rm_qc":
      return `[JSCI A-20/1] Incoming Inspection Report — ${batch}`;
    case "batch_analysis":
      return variant === "inprocess"
        ? `[JSCI A-20/1] In-Process Inspection Report — ${batch}`
        : `[JSCI A-20/1] Final Inspection Report — ${batch}`;
    case "product_qc":
      return `[JSCI A-20] Final Inspection Report — ${batch}`;
    case "coa":
      return `[JSCI A-20/1] Certificate of Analysis — ${
        (record.customer_name as string) ?? batch
      }`;
    case "job_card":
      return `[JSCI A-20/1] Pulveriser Job Card — ${
        (record.job_number as string) ?? batch
      }`;
  }
}

function buildBodyHtml(
  source: ReportSource,
  record: FlatRecord,
  filename: string
): string {
  const batch = (record.batch_no as string) ?? "—";
  const date =
    (record.test_date as string) ??
    (record.analysis_date as string) ??
    (record.job_date as string) ??
    (record.generated_at as string) ??
    "";
  const rows: string[] = [
    `<tr><td style="padding:2px 8px;color:#555">Report</td><td style="padding:2px 8px"><b>${escapeHtml(
      filename
    )}</b></td></tr>`,
    `<tr><td style="padding:2px 8px;color:#555">Batch</td><td style="padding:2px 8px">${escapeHtml(
      batch
    )}</td></tr>`,
  ];
  if (date) {
    rows.push(
      `<tr><td style="padding:2px 8px;color:#555">Date</td><td style="padding:2px 8px">${escapeHtml(
        fmtIsoDate(date)
      )}</td></tr>`
    );
  }
  if (source === "coa" && record.customer_name) {
    rows.push(
      `<tr><td style="padding:2px 8px;color:#555">Customer</td><td style="padding:2px 8px">${escapeHtml(
        String(record.customer_name)
      )}</td></tr>`
    );
  }
  return `
    <div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#222">
      <p>The attached report was generated automatically on finalization.
      The filled Excel workbook is attached to this email.</p>
      <table style="border-collapse:collapse;margin-top:8px">${rows.join(
        ""
      )}</table>
      <p style="color:#888;font-size:12px;margin-top:14px">
        Generated by JSCI Automation. No copy of this file is stored on the
        server — this email is the record of submission.
      </p>
    </div>`;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
