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
    return String(v);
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
      sr: 5, name: "Free Acid Content (as H2SO4) (%)",
      method: "ZEN-Z-ZAI-551-111.1,IS-6655",
      cls: "C", center: "", upper: "0.03", lower: "",
      actual: actual("acid"),
    },
    {
      sr: 6, name: "Appearance",
      method: "", cls: "R", center: "", upper: "Yellow Powder", lower: "",
      actual: rawText("colour_appearance") || rawText("appearance") || actual("appearance") || "Bright yellow powder",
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
      method: "", cls: "R", center: "", upper: "Napthenic Oil", lower: "",
      actual: rawText("oil_type") || actual("oil type") || "Napthenic Oil",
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
    rows: rows.map((r) => (r.sr !== "" && !r.actual ? { ...r, actual: "-" } : r)),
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

  if (snap.draft) text(ctx, "DRAFT PREVIEW - NOT ISSUED", right - 150, A4.h - 18, 8, bold, rgb(0.75, 0.1, 0.1));

  // ── Title ─────────────────────────────────────────────────────────────────
  const title = "C E R T I F I C A T E  O F  A N A L Y S I S";
  const tw = bold.widthOfTextAtSize(title, 11);
  text(ctx, title, (A4.w - tw) / 2, ctx.y, 11, bold);
  ctx.y -= 20;

  // ── Ship-to block ─────────────────────────────────────────────────────────
  text(ctx, "Customer Name / Address:", left, ctx.y, 8.5, bold); ctx.y -= 12;
  for (const raw of snap.shipTo.split("\n")) {
    for (const l of wrap(bold, raw.trim(), 8.5, cW * 0.55)) { text(ctx, l, left, ctx.y, 8.5, bold, rgb(0.7, 0.1, 0.1)); ctx.y -= 11; }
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
  // Right-hand values start after the longest label ("TRUCK/CONTAINER NO:-")
  // and wrap inside the page instead of running over the label / past the edge.
  const valXL = left + 95, valXR = colR + 112;
  for (const [k, v] of metaL) {
    text(ctx, k, left, my, 8.5, bold);
    for (const l of wrap(reg, v, 8.5, colR - valXL - 10)) { text(ctx, l, valXL, my, 8.5); my -= 12; }
  }
  for (const [k, v] of metaR) {
    text(ctx, k, colR, mry, 8.5, bold);
    for (const l of wrap(reg, v, 8.5, right - valXR)) { text(ctx, l, valXR, mry, 8.5); mry -= 12; }
  }
  ctx.y = Math.min(my, mry) - 8;

  // ── Parameter table ───────────────────────────────────────────────────────
  // Columns: (blank) | Inspection Name | Test Method | Class | Spec Center |
  //          Upper Limit | Lower Limit | Actual Report
  // Numbers go in first column, center-aligned
  const wNum = 26, wName = 140, wMethod = 104, wClass = 28,
        wCenter = 40, wUpper = 46, wLower = 46;
  const wActual = cW - wNum - wName - wMethod - wClass - wCenter - wUpper - wLower;
  const xNum = left, xName = xNum + wNum, xMethod = xName + wName,
        xClass = xMethod + wMethod, xCenter = xClass + wClass,
        xUpper = xCenter + wCenter, xLower = xUpper + wUpper, xActual = xLower + wLower, xEnd = right;

  // Header
  const hT = ctx.y, hB = hT - 36;
  hline(ctx, left, right, hT, 1.2);
  
  // "Acceptance Limit" super-header over center/upper/lower/actual
  const accLabel = "Acceptance Limit";
  const accX = xCenter, accW = wCenter + wUpper + wLower + wActual;
  const accLW = bold.widthOfTextAtSize(accLabel, 9);
  text(ctx, accLabel, accX + (accW - accLW) / 2, hT + 8, 9, bold);
  
  // Column headers (centered)
  const hdr = [
    ["", xNum, wNum], 
    ["Inspection Name", xName, wName],
    ["Applicable Test\nMethod", xMethod, wMethod],
    ["Class", xClass, wClass],
    ["Spec.\nCenter", xCenter, wCenter],
    ["Upper\nLimit %", xUpper, wUpper],
    ["Lower\nLimit %", xLower, wLower],
    ["Actual\nReport %", xActual, wActual],
  ] as [string, number, number][];
  
  for (const [txt, x, w] of hdr) {
    if (!txt) continue;
    const lines = txt.split("\n");
    const ly0 = hT - (lines.length === 1 ? 20 : 14);
    lines.forEach((l, i) => {
      const lw = bold.widthOfTextAtSize(l, 8);
      text(ctx, l, x + (w - lw) / 2, ly0 - i * 10, 8, bold);
    });
  }
  hline(ctx, left, right, hB, 1.2);
  ctx.y = hB;

  // Body rows
  const colXs = [xNum, xName, xMethod, xClass, xCenter, xUpper, xLower, xActual, xEnd];
  const tableTop = hT;

  for (const r of snap.rows) {
    const nameLines = wrap(reg, r.name, 9.5, wName - 6);
    // Allow a break after a comma (e.g. "ZEN-Z-ZAI-551-109.1,IS-6655") so the
    // method never runs into the Class column.
    const methLines = wrap(reg, r.method.replace(/,\s*/g, ", "), 8, wMethod - 8);
    const actLines  = wrap(reg, r.actual || "", 9, wActual - 4);
    // Text limits ("Yellow Powder", "Napthenic Oil") wrap in the narrow limit column.
    const upperFits = reg.widthOfTextAtSize(r.upper || "", 9.5) <= wUpper - 6;
    const upLines   = r.upper ? (upperFits ? [r.upper] : wrap(reg, r.upper, 8, wUpper - 6)) : [];
    const rowH = Math.max(16, Math.max(nameLines.length, methLines.length, actLines.length, upLines.length) * 11 + 8);
    const rTop = ctx.y, rBot = rTop - rowH, baseY = rTop - 13;

    // Number (center-aligned in first column)
    if (r.sr) {
      const numStr = String(r.sr);
      const numW = bold.widthOfTextAtSize(numStr, 9.5);
      text(ctx, numStr, xNum + (wNum - numW) / 2, baseY, 9.5, bold);
    }
    
    // Inspection Name
    let ly = baseY;
    for (const l of nameLines) { text(ctx, l, xName + 3, ly, 9.5); ly -= 11; }
    
    // Test Method (soft grey)
    ly = baseY;
    for (const l of methLines) { text(ctx, l, xMethod + 3, ly, 8, reg, ink); ly -= 10; }
    
    // Class (center-aligned)
    if (r.cls) {
      const clsW = bold.widthOfTextAtSize(r.cls, 9.5);
      text(ctx, r.cls, xClass + (wClass - clsW) / 2, baseY, 9.5, bold);
    }
    
    // Spec Center (center-aligned)
    if (r.center) {
      const cenW = reg.widthOfTextAtSize(r.center, 9.5);
      text(ctx, r.center, xCenter + (wCenter - cenW) / 2, baseY, 9.5);
    }
    
    // Upper Limit (center-aligned)
    {
      let uy = baseY;
      for (const l of upLines) {
        const sz = upperFits ? 9.5 : 8;
        const uw = reg.widthOfTextAtSize(l, sz);
        text(ctx, l, xUpper + Math.max(2, (wUpper - uw) / 2), uy, sz);
        uy -= 10;
      }
    }
    
    // Lower Limit (center-aligned)
    if (r.lower) {
      const lowW = reg.widthOfTextAtSize(r.lower, 9.5);
      text(ctx, r.lower, xLower + (wLower - lowW) / 2, baseY, 9.5);
    }
    
    // Actual (center-aligned, shrink font to fit)
    if (r.actual) {
      const actLines = wrap(reg, r.actual, 9, wActual - 4);
      let aly = baseY;
      for (const al of actLines) {
        const alW = reg.widthOfTextAtSize(al, 9);
        text(ctx, al, xActual + (wActual - alW) / 2, aly, 9);
        aly -= 11;
      }
    }

    hline(ctx, left, right, rBot, 0.5, faint);
    ctx.y = rBot;
  }

  // Outer borders
  const tableBot = ctx.y;
  for (const cx of colXs) vline(ctx, cx, tableBot, tableTop, 0.8);
  ctx.y -= 26;

  // ── Signatures ────────────────────────────────────────────────────────────
  text(ctx, "CHECKED BY", left, ctx.y, 8, bold);
  // Checked By is left blank for a manual signature, like Approved By.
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
