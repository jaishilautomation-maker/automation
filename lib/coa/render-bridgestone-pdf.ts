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
import { COA_LETTERHEAD } from "./catalog";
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
): BridgestoneSnapshot {
  // Helper: find actual value from snapshot rows by matching the label keyword.
  const actual = (keyword: string): string => {
    const r = snap.rows.find(r => r.label.toLowerCase().includes(keyword.toLowerCase()));
    if (!r || !r.actuals[0]) return "";
    return r.actuals[0];
  };

  // The 13 inspection rows exactly as on the issued JSCI certificates.
  const rows: BridgestoneRow[] = [
    {
      sr: "", name: "Sieve Residue Jaishil 200 m (%)", method: "ISI METHOD",
      cls: "B", center: "", upper: "0.10", lower: "", actual: "",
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
      sr: 5, name: "Free Acid Content (as H\u2082SO\u2084) (%)",
      method: "ZEN-Z-ZAI-551-111.1,IS-6655",
      cls: "C", center: "", upper: "0.03", lower: "",
      actual: actual("acid"),
    },
    {
      sr: 6, name: "Appearance",
      method: "", cls: "R", center: "", upper: "Yellow Powder", lower: "",
      actual: "Bright yellow powder",
    },
    {
      sr: 7, name: "Oil Content (%)",
      method: "ZEN-Z-ZAI-551-110.1 GTIC F-2450",
      cls: "A", center: "5.0", upper: "5.50", lower: "4.50",
      actual: actual("oil"),
    },
    {
      sr: 8, name: "Analine point (Oil used in product)  \u00B0C",
      method: "", cls: "R", center: "", upper: "105", lower: "", actual: "",
    },
    {
      sr: 9,  name: "Softening point \u00B0C",
      method: "", cls: "", center: "", upper: "", lower: "",
      actual: actual("soft") || "120-122",
    },
    {
      sr: 10, name: "Acetone solubility (%)",
      method: "", cls: "", center: "", upper: "", lower: "",
      actual: actual("acetone"),
    },
    {
      sr: 11, name: "Melting point \u00B0C",
      method: "", cls: "", center: "", upper: "", lower: "",
      actual: actual("melting"),
    },
    {
      sr: 12, name: "Total Sulphur Content %",
      method: "ZEN-Z-ZAI-551-112.1",
      cls: "A", center: "95.0", upper: "95.50", lower: "94.50",
      actual: actual("sulphur"),
    },
    {
      sr: 13, name: "Oil type (Oil used in Product)",
      method: "", cls: "R", center: "", upper: "Napthenic Oil", lower: "",
      actual: "Napthenic Oil",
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
    mfgDate:      snap.mfgDates.join(", "),
    customerName: snap.customerName,
    shipTo:       snap.shipTo,
    rows,
    checkedBy:    snap.checkedBy,
    draft:        snap.draft,
  };
}

export async function renderBridgestoneCoaPdf(snap: BridgestoneSnapshot): Promise<Buffer> {
  const doc  = await PDFDocument.create();
  const page = doc.addPage([A4.w, A4.h]);
  const reg  = await doc.embedFont(StandardFonts.Helvetica);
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

  if (snap.draft) text(ctx, "DRAFT PREVIEW - NOT ISSUED", right - 150, A4.h - 18, 8, bold, rgb(0.75, 0.1, 0.1));

  // ── Title ─────────────────────────────────────────────────────────────────
  const title = "C E R T I F I C A T E  O F  A N A L Y S I S";
  const tw = bold.widthOfTextAtSize(title, 11);
  text(ctx, title, (A4.w - tw) / 2, ctx.y, 11, bold);
  ctx.y -= 20;

  // ── Ship-to block ─────────────────────────────────────────────────────────
  text(ctx, "TO,", left, ctx.y, 8.5, bold); ctx.y -= 11;
  for (const raw of snap.shipTo.split("\n")) {
    for (const l of wrap(reg, raw.trim(), 8, cW * 0.55)) { text(ctx, l, left, ctx.y, 8); ctx.y -= 10; }
  }
  ctx.y -= 6;

  // ── Meta grid ─────────────────────────────────────────────────────────────
  const metaL: Array<[string, string]> = [
    ["Test Report No.:-", String(snap.testReportNo)],
    ["LOT NO: -", snap.lotNo || "-"],
    ["PO NO.", snap.poNo || "-"],
    ["INVOICE NO: -", snap.invoiceNo || "-"],
    ["CHALLAN NO:-", snap.challanNo || "-"],
    ["GRADE: -", snap.grade],
  ];
  const metaR: Array<[string, string]> = [
    ["Date:-", snap.coaDate],
    ["BATCH NO: -", snap.batchNo || "-"],
    ["Date:-", snap.invoiceDate || "-"],
    ["Date:", snap.coaDate + "   QTY: -" + " " + snap.qty],
    ["TRUCK/CONTAINER NO:-", snap.vehicleNo || "-"],
    ["MFG Date: -", snap.mfgDate || "-"],
  ];
  let my = ctx.y, mry = ctx.y;
  for (const [k, v] of metaL) { text(ctx, k, left, my, 7.5, bold); text(ctx, v, left + 90, my, 7.5); my -= 11; }
  for (const [k, v] of metaR) { text(ctx, k, colR, mry, 7.5, bold); text(ctx, v, colR + 70, mry, 7.5); mry -= 11; }
  ctx.y = Math.min(my, mry) - 6;

  // ── Parameter table ───────────────────────────────────────────────────────
  // Columns: Sr | Inspection Name | Test Method | Class | Spec Center |
  //          Upper Limit | Lower Limit | Actual Report
  const wSr = 20, wName = 160, wMethod = 110, wClass = 22,
        wCenter = 36, wUpper = 36, wLower = 36;
  const wActual = cW - wSr - wName - wMethod - wClass - wCenter - wUpper - wLower;
  const xSr = left, xName = xSr + wSr, xMethod = xName + wName,
        xClass = xMethod + wMethod, xCenter = xClass + wClass,
        xUpper = xCenter + wCenter, xLower = xUpper + wUpper, xActual = xLower + wLower, xEnd = right;

  // Header
  const hT = ctx.y, hB = hT - 24;
  hline(ctx, left, right, hT, 1);
  for (const [txt, x, w] of [
    ["SR", xSr + 2, wSr], ["INSPECTION\nNAME", xName + 2, wName],
    ["APPLICABLE\nTEST METHOD", xMethod + 2, wMethod],
    ["CLASS", xClass + 1, wClass], ["SPEC.\nCENTER", xCenter + 1, wCenter],
    ["UPPER\nLIMIT %", xUpper + 1, wUpper], ["LOWER\nLIMIT %", xLower + 1, wLower],
    ["ACTUAL\nREPORT %", xActual + 1, wActual],
  ] as [string, number, number][]) {
    const lines = txt.split("\n");
    const ly0 = hT - (lines.length === 1 ? 13 : 9);
    lines.forEach((l, i) => {
      const lw = bold.widthOfTextAtSize(l, 5.5);
      fitText(ctx, l, x + (w - lw) / 2 - 2, ly0 - i * 8, w, 5.5, bold);
    });
  }
  hline(ctx, left, right, hB, 1);
  ctx.y = hB;

  // "Acceptance Limit" super-header over upper/lower/actual
  const accLabel = "Acceptance Limit";
  const accX = xUpper, accW = wUpper + wLower + wActual;
  const accLW = bold.widthOfTextAtSize(accLabel, 5.5);
  text(ctx, accLabel, accX + (accW - accLW) / 2, hT + 6, 5.5, bold);

  // Body rows
  const colXs = [xSr, xName, xMethod, xClass, xCenter, xUpper, xLower, xActual, xEnd];
  const tableTop = hT;

  for (const r of snap.rows) {
    const nameLines = wrap(reg, r.name, 7, wName - 4);
    const methLines = wrap(reg, r.method, 6, wMethod - 4);
    const rowH = Math.max(14, Math.max(nameLines.length, methLines.length) * 8 + 4);
    const rTop = ctx.y, rBot = rTop - rowH, baseY = rTop - 10;

    fitText(ctx, String(r.sr), xSr + 2, baseY, wSr, 7);
    let ly = baseY;
    for (const l of nameLines) { text(ctx, l, xName + 2, ly, 7); ly -= 8; }
    ly = baseY;
    for (const l of methLines) { text(ctx, l, xMethod + 2, ly, 6, reg, soft); ly -= 8; }
    fitText(ctx, r.cls,    xClass  + 1, baseY, wClass,  7);
    fitText(ctx, r.center, xCenter + 1, baseY, wCenter, 7);
    fitText(ctx, r.upper,  xUpper  + 1, baseY, wUpper,  7);
    fitText(ctx, r.lower,  xLower  + 1, baseY, wLower,  7);
    fitText(ctx, r.actual, xActual + 1, baseY, wActual, 7);

    hline(ctx, left, right, rBot, 0.4, faint);
    ctx.y = rBot;
  }

  // Outer borders
  const tableBot = ctx.y;
  for (const cx of colXs) vline(ctx, cx, tableBot, tableTop, 0.8);
  ctx.y -= 26;

  // ── Signatures ────────────────────────────────────────────────────────────
  text(ctx, "CHECKED BY", left, ctx.y, 8, bold);
  text(ctx, snap.checkedBy || "", left + 2, ctx.y - 20, 8);
  hline(ctx, left, left + 130, ctx.y - 24, 0.6, soft);
  const apX = colR + 20;
  text(ctx, "APPROVED BY", apX, ctx.y, 8, bold);
  hline(ctx, apX, apX + 130, ctx.y - 24, 0.6, soft);
  ctx.y -= 44;

  // ── Footer ────────────────────────────────────────────────────────────────
  hline(ctx, left, right, ctx.y, 0.6, soft);
  ctx.y -= 11;
  text(ctx, COA_LETTERHEAD.footer, left, ctx.y, 7, reg, soft);

  return Buffer.from(await doc.save());
}
