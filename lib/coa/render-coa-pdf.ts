// =============================================================================
// COA PDF renderer — reproduces doc JSCI/QC/17 using pdf-lib (pure JS, no
// headless browser). Renders ENTIRELY from a CoaSnapshot so an issued COA always
// looks identical regardless of later QC/spec changes. Generated in memory;
// never written to disk.
//
// Layout mirrors the two real certificates (MRF #395, Dalmia #400):
//   letterhead (company + office/factory blocks) → title → ship-to → meta grid
//   → parameter table (Sr | Parameters | Actual[per batch] | Spec Min | Max |
//   Method | Remarks) → Checked By / Approved By → footer.
// =============================================================================

import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { COA_LETTERHEAD, cleanPurityLabel } from "./catalog";
import { JAISHIL_LOGO_JPEG_BASE64, JAISHIL_LOGO_WIDTH, JAISHIL_LOGO_HEIGHT } from "./logo-data";

export interface SnapshotRow {
  sr:      number;
  sub?:    "a" | "b" | "c" | "d";
  /** Heading row printed above a sub-row group; defaults to "Mesh size". */
  groupLabel?: string;
  /** Print decimals for the Min / Max limits (customer COA format); undefined = as stored. */
  minDp?: number;
  maxDp?: number;
  label:   string;
  min:     number | null;
  max:     number | null;
  method:  string | null;
  remarks: string | null;
  /** Per-batch printed actual values, aligned to snapshot.batchNumbers order. */
  actuals: (string | null)[];
  /** Average across batches (printed only when batchNumbers.length > 1). "-" if none. */
  average?: string;
  hasSpec: boolean;
  /** Unit from the party spec (e.g. "%", "°C"); used by the Jayam layout. */
  unit?: string | null;
  // ─ C1–C7 Capabilities (095) ──────────────────────────────────────────
  meshBasis?: "passing" | "retained" | "selectable";
  resultMode?: "numeric" | "complies" | "numeric_and_complies";
  isHidden?: boolean;
  editableAtCoa?: boolean;
  containerType?: "Crucible" | "Petri dish";
  heatLossTemp?: number;
  fixedPassText?: string;
  isCalculationInput?: boolean;
}

export interface CoaSnapshot {
  testReportNo: number;
  coaDate:      string;        // dd-mm-yyyy or as per C7 format
  docLabel:     string;        // "Invoice No." | "Challan No."
  docValue:     string;        // the invoice/challan number
  vehicleNo:    string;
  lotNo:        string;        // may be "-"
  qty:          string;        // e.g. "10.000 MT"
  batchNumbers: string[];      // e.g. ["347","349"]
  mfgDates:     string[];      // dd-mm-yyyy each or as per C7 format
  expiryDate:   string;        // dd-mm-yyyy or as per C7 format (earliest mfg + 2 years), or "-"
  customerName: string;
  shipTo:       string;        // multi-line ship-to block
  rows:         SnapshotRow[];
  checkedBy:    string;        // logged-in chemist's name
  /** C7: "Code No." printed above the table on every COA (blank = omitted). */
  codeNumber?:  string;
  /** Bridgestone (WE-10/WE-15): PO No. printed in the meta grid. */
  poNo?:        string;
  /** C9: true for the review-step PDF; prints a DRAFT marker, never emailed. */
  draft?:       boolean;
  /** C7: Date format used on this COA. "Mon-YYYY" (Dec-2026) or "DD/MM/YYYY" (17/12/2026). */
  mfgDateFormat?:   "Mon-YYYY" | "DD/MM/YYYY";
  expiryDateFormat?: "Mon-YYYY" | "DD/MM/YYYY";
}

const A4 = { w: 595.28, h: 841.89 };
const MARGIN = 32;

const ink   = rgb(0, 0, 0);
const soft  = rgb(0.35, 0.35, 0.35);
const line  = rgb(0.1, 0.1, 0.1);
const faint = rgb(0.6, 0.6, 0.6);

interface Ctx {
  page: PDFPage;
  reg:  PDFFont;
  bold: PDFFont;
  y:    number;
}

function text(ctx: Ctx, s: string, x: number, y: number, size: number, font?: PDFFont, color = ink) {
  ctx.page.drawText(s, { x, y, size, font: font ?? ctx.reg, color });
}

function hline(ctx: Ctx, x1: number, x2: number, y: number, thickness = 0.8, color = line) {
  ctx.page.drawLine({ start: { x: x1, y }, end: { x: x2, y }, thickness, color });
}

function vline(ctx: Ctx, x: number, y1: number, y2: number, thickness = 0.8, color = line) {
  ctx.page.drawLine({ start: { x, y: y1 }, end: { x, y: y2 }, thickness, color });
}

/** Wrap `s` into lines no wider than maxW at the given size. */
function wrap(font: PDFFont, s: string, size: number, maxW: number): string[] {
  const words = s.split(/\s+/);
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    const trial = cur ? `${cur} ${w}` : w;
    if (font.widthOfTextAtSize(trial, size) > maxW && cur) {
      lines.push(cur);
      cur = w;
    } else {
      cur = trial;
    }
  }
  if (cur) lines.push(cur);
  return lines.length ? lines : [""];
}

/**
 * Spec limit as printed. numeric(12,4) comes back as e.g. "99.0000"; Number()
 * trims the trailing zeros so the value fits its narrow column (C6).
 */
function fmtLimit(v: number | null, dp?: number): string {
  return v == null ? "-" : dp != null ? Number(v).toFixed(dp) : String(Number(v));
}

/** Draw `s` in a cell, shrinking the font (to a floor) so it never spills into the next column. */
function fitText(ctx: Ctx, s: string, x: number, y: number, colW: number, size: number, font?: PDFFont) {
  const f = font ?? ctx.reg;
  let sz = size;
  while (sz > 4.5 && f.widthOfTextAtSize(s, sz) > colW - 4) sz -= 0.25;
  text(ctx, s, x, y, sz, f);
}

/** Draw `s` centred in a cell of width colW starting at x, shrinking to fit. */
function centerText(ctx: Ctx, s: string, x: number, y: number, colW: number, size: number, font?: PDFFont, color = ink) {
  const f = font ?? ctx.reg;
  let sz = size;
  while (sz > 4.5 && f.widthOfTextAtSize(s, sz) > colW - 4) sz -= 0.25;
  const w = f.widthOfTextAtSize(s, sz);
  text(ctx, s, x + Math.max(2, (colW - w) / 2), y, sz, f, color);
}

export async function renderCoaPdf(snap: CoaSnapshot): Promise<Buffer> {
  const doc  = await PDFDocument.create();
  const page = doc.addPage([A4.w, A4.h]);
  const reg  = await doc.embedFont(StandardFonts.HelveticaBold); // all COA text is bold for print legibility
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const ctx: Ctx = { page, reg, bold, y: A4.h - MARGIN };

  const left  = MARGIN;
  const right = A4.w - MARGIN;
  const contentW = right - left;

  // ── Letterhead (matches the reference COAs) ──────────────────────────────
  // Bordered header: logo cell on the left, company name + tagline centred in
  // the rest; then Office (left) / Factory (right) address blocks and a rule.
  const hdrH   = 62;
  const hdrTop = ctx.y + 4;
  const hdrBot = hdrTop - hdrH;
  page.drawRectangle({ x: left, y: hdrBot, width: contentW, height: hdrH, borderColor: line, borderWidth: 1 });
  vline(ctx, left + hdrH, hdrBot, hdrTop, 1);

  try {
    const logo = await doc.embedJpg(Buffer.from(JAISHIL_LOGO_JPEG_BASE64, "base64"));
    const box  = hdrH - 8;                                   // padding inside the cell
    const lh   = box;
    const lw   = box * (JAISHIL_LOGO_WIDTH / JAISHIL_LOGO_HEIGHT);
    const scale = lw > box ? box / lw : 1;                   // never wider than the cell
    page.drawImage(logo, {
      x: left + (hdrH - lw * scale) / 2,
      y: hdrBot + (hdrH - lh * scale) / 2,
      width: lw * scale,
      height: lh * scale,
    });
  } catch {
    /* a missing/corrupt logo must never block issuing a COA */
  }

  const nameArea = right - (left + hdrH);
  let nameSize = 18;
  while (nameSize > 11 && bold.widthOfTextAtSize(COA_LETTERHEAD.companyName, nameSize) > nameArea - 16) nameSize -= 0.5;
  const nameW = bold.widthOfTextAtSize(COA_LETTERHEAD.companyName, nameSize);
  text(ctx, COA_LETTERHEAD.companyName, left + hdrH + (nameArea - nameW) / 2, hdrTop - 26, nameSize, bold);
  const tagW = bold.widthOfTextAtSize(COA_LETTERHEAD.tagline, 9);
  text(ctx, COA_LETTERHEAD.tagline, left + hdrH + (nameArea - tagW) / 2, hdrTop - 44, 9, bold, soft);

  ctx.y = hdrBot - 14;

  // Office (left) + Factory (right) address blocks.
  const colR = left + contentW * 0.56;
  let oy = ctx.y;
  for (const l of COA_LETTERHEAD.office) { text(ctx, l, left, oy, 7.5, bold); oy -= 10; }
  let fy = ctx.y;
  for (const l of COA_LETTERHEAD.factory) { text(ctx, l, colR, fy, 7.5, bold); fy -= 10; }
  ctx.y = Math.min(oy, fy) - 4;
  hline(ctx, left, right, ctx.y, 1.2);
  ctx.y -= 18;

  // C9: review-step PDF is marked so it can never be mistaken for an issued COA.
  if (snap.draft) {
    text(ctx, "DRAFT PREVIEW - NOT ISSUED", right - 150, A4.h - 18, 8, bold, rgb(0.75, 0.1, 0.1));
  }

  // ── Title ─────────────────────────────────────────────────────────────────
  const title = COA_LETTERHEAD.title;
  const tw = bold.widthOfTextAtSize(title, 12);
  text(ctx, title, (A4.w - tw) / 2, ctx.y, 12, bold);
  ctx.y -= 20;

  // ── Ship-to block ("TO,") ───────────────────────────────────────────────
  text(ctx, "TO,", left, ctx.y, 8.5, bold);
  ctx.y -= 11;
  // C1: wrap each address line to the left half of the page (the right half is
  // the meta grid) instead of letting a long line run off the edge / get cut.
  const shipMaxW = contentW * 0.55;
  for (const raw of snap.shipTo.split("\n")) {
    for (const l of wrap(reg, raw.trim(), 8, shipMaxW)) { text(ctx, l, left, ctx.y, 8); ctx.y -= 10; }
  }
  ctx.y -= 6;

  // ── Meta grid (two columns) ─────────────────────────────────────────────
  const metaLeft: Array<[string, string]> = [
    ["TEST REPORT NO:", String(snap.testReportNo)],
    ["DATE:", snap.coaDate],
    [snap.docLabel.toUpperCase() + ":", snap.docValue || "-"],
    ["VEHICLE NO:", snap.vehicleNo || "-"],
  ];
  const metaRight: Array<[string, string]> = [
    ["LOT NO:", snap.lotNo || "-"],
    ["QTY:", snap.qty || "-"],
    ["BATCH NO:", snap.batchNumbers.join(", ") || "-"],
    ["MFG DATE:", Array.from(new Set(snap.mfgDates)).join(", ") || "-"],
    ["EXPIRY DATE:", snap.expiryDate || "-"],   // mfg + 2 years, directly below mfg date
  ];
  let my = ctx.y;
  // Values wrap inside their half of the page (long vehicle numbers, 4-5 batch /
  // date lists) instead of running past the edge or into the other column.
  const metaLeftW  = colR - (left + 88) - 10;
  const metaRightW = right - (colR + 66);
  for (const [k, v] of metaLeft) {
    text(ctx, k, left, my, 8.5, bold);
    for (const l of wrap(reg, v, 8.5, metaLeftW)) { text(ctx, l, left + 88, my, 8.5); my -= 12; }
  }
  let mry = ctx.y;
  for (const [k, v] of metaRight) {
    text(ctx, k, colR, mry, 8.5, bold);
    for (const l of wrap(reg, v, 8.5, metaRightW)) { text(ctx, l, colR + 66, mry, 8.5); mry -= 12; }
  }
  ctx.y = Math.min(my, mry) - 6;

  // ── C7: Code No. — standard line above the table on every COA ────────────
  if (snap.codeNumber && snap.codeNumber.trim()) {
    text(ctx, "CODE NO:", left, ctx.y, 8, bold);
    text(ctx, snap.codeNumber.trim(), left + 50, ctx.y, 8);
    ctx.y -= 14;
  }

  // ── Parameter table ──────────────────────────────────────────────────────
  const nB = snap.batchNumbers.length;
  const showAvg = nB > 1;
  // Per-batch actual value font shrinks as batch count grows so 4–5 narrow
  // columns stay legible on A4.
  const actualSize = nB >= 5 ? 6.5 : nB === 4 ? 7 : 8.5;
  // Column widths: Sr | Parameters | Actual(nB sub-cols) [| Avg] | Min | Max | Method | Remarks
  const wSr = 22;
  const wMin = 38, wMax = 38, wMethod = 52, wRemarks = 54;
  const wAvg = showAvg ? 36 : 0;
  const fixed = wSr + wMin + wMax + wMethod + wRemarks + wAvg;
  const wActualTotal = Math.max(70, contentW * 0.26);
  const wParam = contentW - fixed - wActualTotal;
  const wActualCol = wActualTotal / Math.max(1, nB);

  const xSr      = left;
  const xParam   = xSr + wSr;
  const xActual  = xParam + wParam;
  const xAvg     = xActual + wActualTotal;
  const xMin     = xAvg + wAvg;
  const xMax     = xMin + wMin;
  const xMethod  = xMax + wMax;
  const xRemarks = xMethod + wMethod;
  const xEnd     = right;

  // Header rows (two-deep: top labels, with Actual spanning batch sub-cols,
  // and Spec spanning Min/Max).
  const headH = 28;
  // The header is a function so it can be repeated at the top of a continuation page.
  const drawTableHeader = (headTop: number): number => {
  const headBot = headTop - headH;

  // outer box top
  hline(ctx, left, right, headTop, 1);
  // header texts
  centerText(ctx, "SR", xSr, headTop - 10, wSr, 7.5, bold);
  centerText(ctx, "NO.", xSr, headTop - 20, wSr, 7.5, bold);
  centerText(ctx, "PARAMETERS", xParam, headTop - 16, wParam, 9, bold);
  centerText(ctx, "ACTUAL REPORT", xActual, headTop - 9, wActualTotal, 7.5, bold);
  // batch sub-labels (shrink for 4–5 batches so "B-416" fits the narrow col)
  const subLabelSize = nB >= 5 ? 6 : nB === 4 ? 6.5 : 7.5;
  hline(ctx, xActual, xActual + wActualTotal, headTop - 13, 0.5, faint);
  for (let i = 0; i < nB; i++) {
    const bx = xActual + i * wActualCol;
    centerText(ctx, "B-" + snap.batchNumbers[i], bx, headTop - 23, wActualCol, subLabelSize, reg);
    if (i > 0) vline(ctx, bx, headBot, headTop - 13, 0.5, faint);
  }
  // Average column header (only for multi-batch)
  if (showAvg) {
    centerText(ctx, "AVG.", xAvg, headTop - 16, wAvg, 7.5, bold);
  }
  // "PARTY'S SPEC" is centred over the Min + Max columns; the Min|Max divider
  // starts below it (drawn after the body, see colXs handling) so the title is
  // not cut by a full-height line.
  const specTitle = "PARTY'S SPEC";
  const specTitleW = bold.widthOfTextAtSize(specTitle, 7);
  text(ctx, specTitle, xMin + (wMin + wMax - specTitleW) / 2, headTop - 9, 7, bold);
  hline(ctx, xMin, xMethod, headTop - 13, 0.5, faint);
  const minW = bold.widthOfTextAtSize("MIN", 7.5), maxW = bold.widthOfTextAtSize("MAX", 7.5);
  text(ctx, "MIN", xMin + (wMin - minW) / 2, headTop - 23, 7.5, bold);
  text(ctx, "MAX", xMax + (wMax - maxW) / 2, headTop - 23, 7.5, bold);
  centerText(ctx, "TEST", xMethod, headTop - 11, wMethod, 7.5, bold);
  centerText(ctx, "METHOD", xMethod, headTop - 22, wMethod, 7.5, bold);
  centerText(ctx, "REMARKS", xRemarks, headTop - 16, wRemarks, 7.5, bold);

  hline(ctx, left, right, headBot, 1);
  return headBot;
  };
  const headTop = ctx.y;
  ctx.y = drawTableHeader(headTop);

  // vertical column dividers helper
  const colXs = showAvg
    ? [xSr, xParam, xActual, xAvg, xMin, xMax, xMethod, xRemarks, xEnd]
    : [xSr, xParam, xActual, xMin, xMax, xMethod, xRemarks, xEnd];

  // ── Pagination ───────────────────────────────────────────────────────────
  // A long table (e.g. UPL: 11 rows with a wrapped description) continues on a
  // new page with the header repeated. The signature + footer block needs
  // ~85pt, so rows never run into it.
  const bottomLimit = MARGIN + 85;
  let segTop = headTop;                               // top of the table on this page
  const specSpans: Array<[number, number]> = [];      // rows whose spec TEXT spans Min+Max
  const closeSegment = (bottomY: number) => {
    for (const cx of colXs) {
      if (cx === xMax) {
        // Min|Max divider starts below the "PARTY'S SPEC" title and is NOT drawn
        // through rows whose text specification spans both cells.
        let y0 = segTop - 13;
        for (const [sTop, sBot] of specSpans) {
          if (sTop < y0) vline(ctx, cx, sTop, y0, 0.8);
          y0 = sBot;
        }
        if (bottomY < y0) vline(ctx, cx, bottomY, y0, 0.8);
      } else {
        vline(ctx, cx, bottomY, segTop, 0.8);
      }
    }
    specSpans.length = 0;
  };

  // body rows
  for (const r of snap.rows) {
    // C5: Heat loss label — append container type and temperature when set
    let rowLabel = r.sub ? `${r.sub}) ${r.label.replace(/^[a-d]\)\s*/, "")}` : r.label;
    if (r.containerType && /heat.loss|heat.of.loss/i.test(r.label)) {
      const temp = r.heatLossTemp ?? 70;
      rowLabel = r.label.replace(/\(.*?\)/, `(${temp}°C / 2 hrs.)`);
      // Append container type if not already in label
      if (!/crucible|petri/i.test(rowLabel)) {
        rowLabel = rowLabel.replace(/heat.of.loss|heat.loss/i, (m) => `${m} in ${r.containerType}`);
      }
    }

    rowLabel = cleanPurityLabel(rowLabel);

    // Sulphur purity (CS2 solubility) is the key result: bold the row.
    const isPurity = /purity/i.test(rowLabel);
    const rowFont = isPurity ? bold : reg;

    // Every cell wraps inside its own column; the row grows to the tallest
    // cell so nothing overlaps the next row or column.
    const LINE = 10;
    const paramFontSize = 8.5;
    const paramLines = wrap(rowFont, srLabel({ ...r, label: rowLabel }), paramFontSize, wParam - 8);
    const methodLines = r.method ? wrap(reg, r.method, 7.5, wMethod - 6) : [];
    const remarkLines = r.remarks ? wrap(reg, r.remarks, 7.5, wRemarks - 6) : [];
    const specLines = r.fixedPassText && r.min == null && r.max == null
      ? wrap(rowFont, r.fixedPassText, 8.5, wMin + wMax - 6) : [];
    // Per-batch result text. C2: result_mode = 'complies' prints the chosen text
    // (or derives pass/fail from a stored number); numeric prints the stored value.
    // fixedPassText is the SPECIFICATION text, never the result.
    const valOf = (i: number): string => {
      if (r.resultMode === "complies") {
        const raw = r.actuals[i] ?? "-";
        const n = raw === "-" ? NaN : Number(raw);
        if (!Number.isFinite(n)) return raw;
        const failed = (r.min != null && n < r.min) || (r.max != null && n > r.max);
        return failed ? "does not comply" : "complies";
      }
      return r.actuals[i] ?? "-";
    };
    // Text results wrap inside their batch column (instead of shrinking until
    // they run into the border); the row grows to fit.
    const actualLines = Array.from({ length: nB }, (_, i) => wrap(rowFont, valOf(i), actualSize, wActualCol - 6));
    const nLines = Math.max(1, paramLines.length, methodLines.length, remarkLines.length, specLines.length,
      ...actualLines.map((l) => l.length));
    const rowH = Math.max(20, nLines * LINE + 8);

    // New page if this row (plus its group heading) would run into the signature area.
    if (ctx.y - rowH - (r.sub === "a" ? 18 : 0) < bottomLimit) {
      closeSegment(ctx.y);
      ctx.page = doc.addPage([A4.w, A4.h]);
      ctx.y = A4.h - MARGIN;
      segTop = ctx.y;
      ctx.y = drawTableHeader(segTop);
    }

    // Group heading row ("Mesh size", "Dry sieve test", ...) with the Sr. No.
    // first, as on the issued COAs; the sub-rows below carry "a)", "b)" labels.
    if (r.sub === "a") {
      const hTop = ctx.y;
      const hBot = hTop - 18;
      centerText(ctx, String(r.sr), xSr, hTop - 12, wSr, 8.5, reg);
      text(ctx, r.groupLabel ?? "Mesh size", xParam + 4, hTop - 12, 8.5, reg);
      for (let i = 1; i < nB; i++) vline(ctx, xActual + i * wActualCol, hBot, hTop, 0.4, faint);
      hline(ctx, left, right, hBot, 0.5, faint);
      ctx.y = hBot;
    }

    const top = ctx.y;
    const bot = top - rowH;
    if (specLines.length) specSpans.push([top, bot]);
    // Baseline of the first line of a block of n lines, vertically centred.
    const firstY = (n: number) => top - (rowH - n * LINE) / 2 - LINE + 2;
    const baseY = firstY(1);

    // Sr number (blank on mesh sub-rows; the group heading row carries it)
    if (!r.sub) centerText(ctx, String(r.sr), xSr, baseY, wSr, 8.5, reg);

    // Parameter label (wrapped, left-aligned, vertically centred)
    let ly = firstY(paramLines.length);
    for (const pl of paramLines) { text(ctx, pl, xParam + 4, ly, paramFontSize, rowFont); ly -= LINE; }

    // Per-batch actuals.
    // C2: result_mode = 'complies' → print the chosen text (Complies / Other), or
    //     derive it from pass/fail when a number was stored.
    //     result_mode = 'numeric' (default) → print the stored numeric value.
    for (let i = 0; i < nB; i++) {
      const bx = xActual + i * wActualCol;
      let ay = firstY(actualLines[i].length);
      for (const l of actualLines[i]) { centerText(ctx, l, bx, ay, wActualCol, actualSize, rowFont); ay -= LINE; }
      if (i > 0) vline(ctx, bx, bot, top, 0.4, faint);
    }

    // Average column (only when multi-batch)
    if (showAvg) {
      centerText(ctx, r.average ?? "-", xAvg, baseY, wAvg, 8.5, rowFont);
    }

    // Spec min/max
    if (specLines.length) {
      // Text specification (e.g. Ceyenar "Soluble") spans the Min + Max cells.
      let sy = firstY(specLines.length);
      for (const l of specLines) { centerText(ctx, l, xMin, sy, wMin + wMax, 8.5, rowFont); sy -= LINE; }
    } else {
      centerText(ctx, r.hasSpec ? fmtLimit(r.min, r.minDp) : "-", xMin, baseY, wMin, 8.5, rowFont);
      centerText(ctx, r.hasSpec ? fmtLimit(r.max, r.maxDp) : "-", xMax, baseY, wMax, 8.5, rowFont);
    }

    // Method / remarks (wrapped, centred)
    for (const [mx, mw, mlines] of [
      [xMethod, wMethod, methodLines],
      [xRemarks, wRemarks, remarkLines],
    ] as const) {
      let myy = firstY(mlines.length);
      for (const l of mlines) { centerText(ctx, l, mx, myy, mw, 7.5, reg); myy -= LINE; }
    }

    hline(ctx, left, right, bot, 0.5, faint);
    ctx.y = bot;
  }

  // outer vertical borders down the (last page of the) table
  closeSegment(ctx.y);

  ctx.y -= 26;

  // ── Signatures ────────────────────────────────────────────────────────────
  text(ctx, "CHECKED BY", left, ctx.y, 8, bold);
  // Checked By is left blank for a manual signature, like Approved By.
  hline(ctx, left, left + 130, ctx.y - 24, 0.6, soft);

  const apX = colR + 20;
  text(ctx, "APPROVED BY", apX, ctx.y, 8, bold);
  hline(ctx, apX, apX + 130, ctx.y - 24, 0.6, soft); // blank signature line (manual stamp)

  ctx.y -= 44;

  // ── Footer ──────────────────────────────────────────────────────────────
  hline(ctx, left, right, ctx.y, 0.6, soft);
  ctx.y -= 11;
  text(ctx, COA_LETTERHEAD.footer, left, ctx.y, 7, reg, soft);

  const bytes = await doc.save();
  return Buffer.from(bytes);
}

/** Mesh sub-rows read a little clearer with the group hint stripped. */
function srLabel(r: SnapshotRow): string {
  return r.label;
}


