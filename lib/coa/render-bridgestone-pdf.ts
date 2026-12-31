// =============================================================================
// Bridgestone COA PDF renderer — reproduces the CERTIFICATE OF ANALYSIS format
// used by Bridgestone India Pvt. Ltd. (Grades WE-10 / WE-15).
//
// Source: Two issued JSCI certificates in the reference file
//   • Test Report No. 1001 (21-01-2023, Pithampur, Grade WE-10)
//   • Test Report No. 809  (08-09-2025, Pune/Chakan, Grade WE-10)
//
// Column layout (different from JSCI/QC/17):
//   Sr | Inspection Name | Applicable Test Method | Class | Spec Center |
//   Upper Limit % | Lower Limit % | Actual Report %
//
// Header: "CERTIFICATE OF ANALYSIS" (not "TEST REPORT OF SULPHUR POWDER")
// Same letterhead (logo, office/factory, horizontal rule).
// Meta grid: Test Report No, Date, LOT NO, BATCH NO, PO NO, INVOICE NO, QTY,
//            CHALLAN NO (or INVOICE), TRUCK, GRADE, MFG Date.
// Rows in the fixed order below (13 rows as on the issued COAs).
// =============================================================================

import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { COA_LETTERHEAD, cleanTextResult } from "./catalog";
import { JAISHIL_LOGO_JPEG_BASE64, JAISHIL_LOGO_WIDTH, JAISHIL_LOGO_HEIGHT } from "./logo-data";
import type { CoaSnapshot, SnapshotRow } from "./render-coa-pdf";

const A4   = { w: 595.28, h: 841.89 };
const MARGIN = 32;
const ink  = rgb(0, 0, 0);
const soft = rgb(0.35, 0.35, 0.35);
const line = rgb(0.1, 0.1, 0.1);
const faint= rgb(0.6, 0.6, 0.6);

interface Ctx { page: PDFPage; reg: PDFFont; bold: PDFFont; y: number; }

function text(ctx: Ctx, s: string, x: number, y: number, sz: number, f?: PDFFont, c = ink) {
  if (!s) return;
  ctx.page.drawText(s, { x, y, size: sz, font: f ?? ctx.reg, color: c });
}
function hline(ctx: Ctx, x1: number, x2: number, y: number, t = 0.8, c = line) {
  ctx.page.drawLine({ start: { x: x1, y }, end: { x: x2, y }, thickness: t, color: c });
}
function vline(ctx: Ctx, x: number, y1: number, y2: number, t = 0.8, c = line) {
  ctx.page.drawLine({ start: { x, y: y1 }, end: { x, y: y2 }, thickness: t, color: c });
}
function wrap(font: PDFFont, s: string, sz: number, maxW: number): string[] {
  const words = s.split(/\s+/); const lines: string[] = []; let cur = "";
  for (const w of words) {
    const trial = cur ? `${cur} ${w}` : w;
    if (font.widthOfTextAtSize(trial, sz) > maxW && cur) { lines.push(cur); cur = w; }
    else { cur = trial; }
  }
  if (cur) lines.push(cur);
  return lines.length ? lines : [""];
}
function fitText(ctx: Ctx, s: string, x: number, y: number, cW: number, sz: number, f?: PDFFont) {
  const fnt = f ?? ctx.reg; let size = sz;
  while (size > 4 && fnt.widthOfTextAtSize(s, size) > cW - 2) size -= 0.25;
  text(ctx, s, x, y, size, fnt);
}

/** Bridgestone-specific row data: the catalog rows + extra B-fields. */
export interface BridgestoneRow {
  sr:         number | string;  // e.g. 1, "a", ""
  name:       string;           // Inspection Name
  method:     string;           // Applicable Test Method
  cls:        string;           // Class: A/B/C/R
  center:     string;           // Spec Center (blank if none)
  upper:      string;           // Upper Limit %
  lower:      string;           // Lower Limit %
  actual:     string;           // Actual Report %
  isBold?:    boolean;
  spanLimits?: boolean;  // text limit centred across Upper + Lower (Oil type)
}

export interface BridgestoneSnapshot {
  testReportNo: number;
  coaDate:      string;      // dd-mm-yyyy
  lotNo:        string;
  batchNo:      string;
  poNo:         string;
  invoiceNo:    string;
  invoiceDate:  string;
  qty:          string;
  challanNo?:   string;
  vehicleNo:    string;
  grade:        string;      // WE-10 or WE-15
  mfgDate:      string;
  customerName: string;
  shipTo:       string;
  rows:         BridgestoneRow[];
  checkedBy:    string;
  draft?:       boolean;
  /** Raw test_results JSONB from the batch — used for text fields (softening, melting, oil_type). */
  rawTestResults?: Record<string, unknown>;
}

/**
 * Build a BridgestoneSnapshot from a standard CoaSnapshot.
 * Maps the 13 Bridgestone inspection rows from the resolved COA rows.
 */
export function snapshotToBridgestone(
  snap: CoaSnapshot,
  poNo: string,
  challanNo: string,
  invoiceDate: string,
  grade: "WE-10" | "WE-15",
  rawTestResults?: Record<string, unknown>,
): BridgestoneSnapshot {
  // Helper: find actual value from snapshot rows by matching the label keyword.
  const actual = (keyword: string): string => {
    const r = snap.rows.find(r => r.label.toLowerCase().includes(keyword.toLowerCase()));
    if (!r || !r.actuals[0]) return "";
    return r.actuals[0];
  };
  // Helper: read a text field directly from raw test_results (preserves ranges like "121-122").
  const rawText = (key: string): string => {
    const v = rawTestResults?.[key];
    if (v == null || v === "") return "";
    return cleanTextResult(key, String(v));
  };

  // The 13 inspection rows exactly as on the issued JSCI certificates.
  const rows: BridgestoneRow[] = [
    {
      sr: "", name: "Sieve Residue Jaishil 200 m (%)", method: "ISI METHOD",
      // Blank on the issued certificates when not tested; printed when the chemist enters a result.
      cls: "B", center: "", upper: "0.10", lower: "",
      actual: (() => { const v = actual("200"); return v && v !== "-" ? v : ""; })(),
    },
    {
      sr: 1, name: "Bridgestone (150m) (%)",
      method: "ZEN-Z-ZAI-551-107.2, IS-7086",
      cls: "C", center: "", upper: "0.10", lower: "",
      actual: actual("150") || actual("100 mesh") || actual("mesh"),
    },
    {
      sr: 2, name: "Insoluble Content in Carbon Disulphide (%)",
      method: "ZEN-Z-ZAI-551-109.1,IS-6655",
      cls: "C", center: "", upper: "0.50", lower: "",
      actual: actual("insoluble") || actual("purity") || actual("cs2"),
    },
    {
      sr: 3, name: "Ash Content (%)",
      method: "ZEN-Z-ZAI-551-106",
      cls: "A", center: "", upper: "0.15", lower: "",
      actual: actual("ash"),
    },
    {
      sr: 4, name: "Moisture Content (Heat Loss %)",
      method: "ZEN-Z-ZAI-551-105.2 ,IS-6655",
      cls: "C", center: "", upper: "0.20", lower: "",
      actual: actual("heat") || actual("moisture"),
    },
    {
      sr: 5, name: "Free Acid Content (as H2SO4) (%)",
      method: "ZEN-Z-ZAI-551-111.1,IS-6655",
      cls: "C", center: "", upper: "0.03", lower: "",
      actual: actual("acid"),
    },
    {
      sr: 6, name: "Appearance",
      method: "", cls: "R", center: "", upper: "", lower: "Yellow Powder",
      actual: rawText("colour_appearance") || rawText("appearance") || actual("appearance") || "Bright yellow powder",
    },
    {
      sr: 7, name: "Oil Content (%)",
      method: "ZEN-Z-ZAI-551-110.1 GTIC F-2450",
      cls: "A", center: "5.0", upper: "5.50", lower: "4.50",
      actual: actual("oil"),
    },
    {
      sr: 8, name: "Aniline point (Oil used in product)  \u00B0C",
      method: "", cls: "R", center: "", upper: "105", lower: "", actual: "",
    },
    {
      sr: 9,  name: "Softening point \u00B0C",
      method: "", cls: "", center: "", upper: "", lower: "",
      actual: rawText("softening_point") || actual("soft") || "120-122",
    },
    {
      sr: 10, name: "Acetone solubility (%)",
      method: "", cls: "", center: "", upper: "", lower: "",
      actual: (() => {
        const v = actual("acetone");
        if (!v || v === "-") return v;
        const n = parseFloat(v);
        if (isNaN(n)) return v;
        const insoluble = (100 - n).toFixed(2);
        const solubleFmt = n.toFixed(2).padStart(5, "0");
        return `${solubleFmt}% (${insoluble} %insoluble)`;
      })(),
    },
    {
      sr: 11, name: "Melting point \u00B0C",
      method: "", cls: "", center: "", upper: "", lower: "",
      actual: rawText("melting_point") || actual("melting"),
    },
    {
      sr: 12, name: "Total Sulphur Content %",
      method: "ZEN-Z-ZAI-551-112.1",
      cls: "A", center: "95.0", upper: "95.50", lower: "94.50",
      actual: actual("sulphur"),
    },
    {
      sr: 13, name: "Oil type (Oil used in Product)",
      method: "", cls: "R", center: "", upper: "Naphthenic Oil", lower: "", spanLimits: true,
      actual: rawText("oil_type") || actual("oil type") || "Naphthenic Oil",
    },
  ];

  return {
    testReportNo: snap.testReportNo,
    coaDate:      snap.coaDate,
    lotNo:        snap.lotNo,
    batchNo:      snap.batchNumbers.join(", "),
    poNo,
    invoiceNo:    snap.docValue,
    invoiceDate,
    qty:          snap.qty,
    challanNo,
    vehicleNo:    snap.vehicleNo,
    grade,
    mfgDate:      Array.from(new Set(snap.mfgDates)).join(", "),
    customerName: snap.customerName,
    shipTo:       snap.shipTo,
    // Numbered rows with no entered result print a dash instead of staying blank.
    rows: rows.map((r) => (r.sr !== "" && r.sr !== 8 && !r.actual ? { ...r, actual: "-" } : r)),
    checkedBy:    snap.checkedBy,
    draft:        snap.draft,
    rawTestResults,
  };
}

export async function renderBridgestoneCoaPdf(snap: BridgestoneSnapshot): Promise<Buffer> {
  const doc  = await PDFDocument.create();
  const page = doc.addPage([A4.w, A4.h]);
  const reg  = await doc.embedFont(StandardFonts.HelveticaBold); // all COA text is bold for print legibility
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const ctx: Ctx = { page, reg, bold, y: A4.h - MARGIN };
  const left  = MARGIN, right = A4.w - MARGIN, cW = right - left;

  // ── Letterhead (identical to JSCI/QC/17) ─────────────────────────────────
  const hdrH = 62, hdrTop = ctx.y + 4, hdrBot = hdrTop - hdrH;
  page.drawRectangle({ x: left, y: hdrBot, width: cW, height: hdrH, borderColor: line, borderWidth: 1 });
  vline(ctx, left + hdrH, hdrBot, hdrTop, 1);
  try {
    const logo = await doc.embedJpg(Buffer.from(JAISHIL_LOGO_JPEG_BASE64, "base64"));
    const box = hdrH - 8; const lh = box; const lw = box * (JAISHIL_LOGO_WIDTH / JAISHIL_LOGO_HEIGHT);
    const scale = lw > box ? box / lw : 1;
    page.drawImage(logo, { x: left + (hdrH - lw * scale) / 2, y: hdrBot + (hdrH - lh * scale) / 2, width: lw * scale, height: lh * scale });
  } catch { /* ignore missing logo */ }
  const nameArea = right - (left + hdrH);
  let nameSize = 18;
  while (nameSize > 11 && bold.widthOfTextAtSize(COA_LETTERHEAD.companyName, nameSize) > nameArea - 16) nameSize -= 0.5;
  const nameW = bold.widthOfTextAtSize(COA_LETTERHEAD.companyName, nameSize);
  text(ctx, COA_LETTERHEAD.companyName, left + hdrH + (nameArea - nameW) / 2, hdrTop - 26, nameSize, bold);
  const tagW = bold.widthOfTextAtSize(COA_LETTERHEAD.tagline, 9);
  text(ctx, COA_LETTERHEAD.tagline, left + hdrH + (nameArea - tagW) / 2, hdrTop - 44, 9, bold, soft);
  ctx.y = hdrBot - 14;
  const colR = left + cW * 0.56;
  let oy = ctx.y, fy = ctx.y;
  for (const l of COA_LETTERHEAD.office)   { text(ctx, l, left, oy, 7.5, bold); oy -= 10; }
  for (const l of COA_LETTERHEAD.factory)  { text(ctx, l, colR, fy, 7.5, bold); fy -= 10; }
  ctx.y = Math.min(oy, fy) - 4;
  hline(ctx, left, right, ctx.y, 1.2);
  ctx.y -= 18;

  if (snap.draft) text(ctx, "DRAFT PREVIEW - NOT ISSUED", right - 150, A4.h - 18, 8, bold, rgb(0, 0, 0));

  // ── Title ─────────────────────────────────────────────────────────────────
  const title = "C E R T I F I C A T E  O F  A N A L Y S I S";
  const tw = bold.widthOfTextAtSize(title, 14);
  text(ctx, title, (A4.w - tw) / 2, ctx.y, 14, bold);
  hline(ctx, (A4.w - tw) / 2, (A4.w + tw) / 2, ctx.y - 3, 1);
  ctx.y -= 30;

  // -- Customer + meta box (one bordered box, as on the issued certificate) --
  const boxTop = ctx.y + 8;
  text(ctx, "Customer Name / Address:", left + 8, ctx.y, 8.5, bold); ctx.y -= 11;
  for (const raw of snap.shipTo.split("\n")) {
    for (const l of wrap(bold, raw.trim(), 8.5, cW - 20)) { text(ctx, l, left + 8, ctx.y, 8.5, bold); ctx.y -= 11; }
  }
  ctx.y -= 8;
  const colM = left + cW * 0.48;
  const metaL: string[] = [
    `Test Report No : ${snap.testReportNo}`,
    `LOT NO: -   ${snap.lotNo || "-"}`,
    `PO NO : ${snap.poNo || "-"}`,
    `INVOICE NO: - ${snap.invoiceNo || "-"}`,
  ];
  if (snap.challanNo) metaL.push(`CHALLAN NO:- ${snap.challanNo}`);
  metaL.push(`GRADE: - ${snap.grade}`);
  const metaR: string[] = [
    `Date:- ${snap.coaDate}`,
    `BATCH NO: - ${snap.batchNo || "-"}`,
    `Date:- ${snap.invoiceDate || "-"}`,
    `Date: ${snap.coaDate}   QTY: ${snap.qty}`,
    `TRUCK/CONTAINER NO:- ${snap.vehicleNo || "-"}`,
    ` MFG Date: - ${snap.mfgDate || "-"}`,
  ];
  let my = ctx.y, mry = ctx.y;
  for (const l of metaL) { text(ctx, l, left + 8, my, 8.5, bold); my -= 11; }
  for (const l of metaR) {
    for (const w of wrap(bold, l, 8.5, right - colM - 6)) { text(ctx, w, colM, mry, 8.5, bold); mry -= 11; }
  }
  ctx.y = Math.min(my, mry) - 2;
  page.drawRectangle({ x: left, y: ctx.y, width: cW, height: boxTop - ctx.y, borderColor: line, borderWidth: 1 });
  ctx.y -= 14;

  // ── Parameter table ───────────────────────────────────────────────────────
  // Columns: (blank) | Inspection Name | Test Method | Class | Spec Center |
  //          Upper Limit | Lower Limit | Actual Report
  // Numbers go in first column, center-aligned
  const wNum = 31, wName = 173, wMethod = 99, wClass = 37,
        wCenter = 40, wUpper = 45, wLower = 45;
  const wActual = cW - wNum - wName - wMethod - wClass - wCenter - wUpper - wLower;
  const xNum = left, xName = xNum + wNum, xMethod = xName + wName,
        xClass = xMethod + wMethod, xCenter = xClass + wClass,
        xUpper = xCenter + wCenter, xLower = xUpper + wUpper, xActual = xLower + wLower, xEnd = right;

  // Header: a top row holds "Acceptance Limit" over the last four columns; the
  // other column headings span both header rows (as on the issued certificate).
  const hT0 = ctx.y, hT = hT0 - 16, hB = hT - 36;
  hline(ctx, left, right, hT0, 1.2);
  hline(ctx, xCenter, right, hT, 0.8);
  const accLabel = "Acceptance Limit";
  const accW = wCenter + wUpper + wLower + wActual;
  const accLW = bold.widthOfTextAtSize(accLabel, 9);
  text(ctx, accLabel, xCenter + (accW - accLW) / 2, hT0 - 12, 9, bold);
  const hdr = [
    ["Inspection Name", xName, wName, true],
    ["Applicable Test\nMethod", xMethod, wMethod, true],
    ["Class", xClass, wClass, true],
    ["Spec.\nCenter", xCenter, wCenter, false],
    ["Upper\nLimit %", xUpper, wUpper, false],
    ["Lower\nLimit %", xLower, wLower, false],
    ["Actual\nReport %", xActual, wActual, false],
  ] as [string, number, number, boolean][];
  for (const [txt, x, w, tall] of hdr) {
    const lines = txt.split("\n");
    const top = tall ? hT0 : hT;
    const h = tall ? 52 : 36;
    const ly0 = top - h / 2 - 3 + (lines.length - 1) * 5;
    lines.forEach((l, i) => {
      const lw = bold.widthOfTextAtSize(l, 8);
      text(ctx, l, x + (w - lw) / 2, ly0 - i * 10, 8, bold);
    });
  }
  hline(ctx, left, right, hB, 1.2);
  ctx.y = hB;

  // Body rows
  const colXs = [xNum, xName, xMethod, xClass, xCenter, xEnd];
  const tableTop = hT0;
  const lowerDividers: Array<[number, number]> = [];
  const fitsLim = (s: string, w: number) => reg.widthOfTextAtSize(s, 9.5) <= w - 6;
  const limLines = (s: string, w: number): string[] => (!s ? [] : fitsLim(s, w) ? [s] : wrap(reg, s, 8, w - 6));
  const drawLim = (s: string, lines: string[], x: number, w: number, y0: number) => {
    const sz = fitsLim(s, w) ? 9.5 : 8;
    let y = y0;
    for (const l of lines) {
      const lw = reg.widthOfTextAtSize(l, sz);
      text(ctx, l, x + Math.max(2, (w - lw) / 2), y, sz);
      y -= 10;
    }
  };
  for (const r of snap.rows) {
    // "Acetone solubility" is printed in a smaller font on the certificate.
    const small = r.sr === 10;
    const nSz = small ? 7.5 : 9;
    const aSz = small ? 7.5 : 9;
    const nameLines = wrap(reg, r.name, nSz, wName - 8);
    const methLines = wrap(reg, r.method.replace(/,\s*/g, ", "), 8, wMethod - 8);
    const actLines  = wrap(reg, r.actual || "", aSz, wActual - 4);
    const upW = r.spanLimits ? wUpper + wLower : wUpper;
    const upLines = limLines(r.upper, upW);
    const loLines = r.spanLimits ? [] : limLines(r.lower, wLower);
    const rowH = Math.max(16, Math.max(nameLines.length, methLines.length, actLines.length, upLines.length, loLines.length) * 11 + 8);
    const rTop = ctx.y, rBot = rTop - rowH, baseY = rTop - 13;
    // Serial number: "1." ... "11." then "12", "13" (left-aligned, as issued).
    if (r.sr !== "") {
      const numStr = Number(r.sr) <= 11 ? `${r.sr}.` : `${r.sr}`;
      text(ctx, numStr, xNum + 8, baseY, 9.5, bold);
    }
    let ly = baseY;
    for (const l of nameLines) { text(ctx, l, xName + 4, ly, nSz); ly -= 11; }
    ly = baseY;
    for (const l of methLines) { text(ctx, l, xMethod + 3, ly, 8, reg, ink); ly -= 10; }
    if (r.cls) {
      const clsW = bold.widthOfTextAtSize(r.cls, 9.5);
      text(ctx, r.cls, xClass + (wClass - clsW) / 2, baseY, 9.5, bold);
    }
    if (r.center) {
      const cenW = reg.widthOfTextAtSize(r.center, 9.5);
      text(ctx, r.center, xCenter + (wCenter - cenW) / 2, baseY, 9.5);
    }
    drawLim(r.upper, upLines, xUpper, upW, baseY);
    drawLim(r.lower, loLines, xLower, wLower, baseY);
    if (r.actual) {
      let aly = baseY;
      for (const al of actLines) {
        const alW = reg.widthOfTextAtSize(al, aSz);
        text(ctx, al, xActual + (wActual - alW) / 2, aly, aSz);
        aly -= 11;
      }
    }
    if (!r.spanLimits) lowerDividers.push([rBot, rTop]);
    hline(ctx, left, right, rBot, 0.5, faint);
    ctx.y = rBot;
  }
  // Outer borders (the Acceptance Limit group has no inner lines in the top header row)
  const tableBot = ctx.y;
  for (const cx of colXs) vline(ctx, cx, tableBot, tableTop, 0.8);
  for (const cx of [xUpper, xActual]) vline(ctx, cx, tableBot, hT, 0.8);
  vline(ctx, xLower, hB, hT, 0.8);
  for (const seg of lowerDividers) vline(ctx, xLower, seg[0], seg[1], 0.8);
  ctx.y -= 26;
  // -- Signatures (blank for manual signature; no footer on the issued format) --
  text(ctx, "CHECKED BY", left + 14, ctx.y, 8, bold);
  text(ctx, "APPROVED BY", left + cW * 0.58, ctx.y, 8, bold);
  return Buffer.from(await doc.save());
}
