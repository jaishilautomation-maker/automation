// =============================================================================
// Jayam Chemicals COA renderer (A-20/1) — reproduces the customer's own
// "Certificate of Analysis of Sulphur Powder (FF grade)" format:
//   letterhead (2 factories + logo + company/office) → "To," → title →
//   Batch No / Manufacturing Date / Expiry Date → table
//   (Sr. No. | Parameter | Units | Specification | Test Results) → Company Seal.
//
// Renders entirely from a CoaSnapshot, like renderCoaPdf. Unlike the standard
// JSCI/QC/17 layout there is no Test Report No., invoice, vehicle, Checked By
// or footer: the reference certificate does not print them.
// =============================================================================

import { PDFDocument, StandardFonts, rgb, type PDFFont } from "pdf-lib";
import type { CoaSnapshot, SnapshotRow } from "./render-coa-pdf";
import { JAISHIL_LOGO_JPEG_BASE64, JAISHIL_LOGO_WIDTH, JAISHIL_LOGO_HEIGHT } from "./logo-data";

const A4 = { w: 595.28, h: 841.89 };
const ink = rgb(0, 0, 0);
const lineCol = rgb(0.1, 0.1, 0.1);

function wrap(font: PDFFont, s: string, size: number, maxW: number): string[] {
  const out: string[] = [];
  let cur = "";
  for (const w of s.split(/\s+/).filter(Boolean)) {
    const trial = cur ? `${cur} ${w}` : w;
    if (font.widthOfTextAtSize(trial, size) > maxW && cur) { out.push(cur); cur = w; } else cur = trial;
  }
  if (cur) out.push(cur);
  return out.length ? out : [""];
}

const num = (v: number) => String(Number(v));

/** Specification column text: fixed text if set, else Max / Min / range. */
function specText(r: SnapshotRow): string {
  if (r.fixedPassText) return r.fixedPassText;
  const { min, max } = r;
  if (min != null && max != null) return min === max ? num(min) : `${num(min)}-${num(max)}`;
  if (max != null) return `Max ${num(max)}`;
  if (min != null) return `Min ${num(min)}`;
  return "-";
}

/** dd-mm-yyyy (or dd/mm/yyyy) -> Date (UTC), null if unparseable. */
function parseDmy(s: string): Date | null {
  const m = /^(\d{2})[-/](\d{2})[-/](\d{4})/.exec(s.trim());
  return m ? new Date(Date.UTC(+m[3], +m[2] - 1, +m[1])) : null;
}
const p2 = (n: number) => String(n).padStart(2, "0");
/** Date -> dd/mm/yy as printed on the Jayam certificate. */
const fmtDmy2 = (d: Date) => `${p2(d.getUTCDate())}/${p2(d.getUTCMonth() + 1)}/${String(d.getUTCFullYear()).slice(-2)}`;

export async function renderJayamCoaPdf(snap: CoaSnapshot): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([A4.w, A4.h]);
  const reg = await doc.embedFont(StandardFonts.HelveticaBold); // all COA text is bold for print legibility
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);

  const t = (s: string, x: number, y: number, size: number, font: PDFFont = reg) =>
    page.drawText(s, { x, y, size, font, color: ink });
  const centered = (s: string, cx: number, y: number, size: number, font: PDFFont = reg) =>
    t(s, cx - font.widthOfTextAtSize(s, size) / 2, y, size, font);

  const left = 48;
  const right = A4.w - 48;
  let y = A4.h - 40;

  // ── Letterhead ────────────────────────────────────────────────────────────
  const fac1 = ["FACTORY :", "PLOT NO. A-20, A-20/1", "& B-11/2, PHASE-1, M.I.D.C.,", "DOMBIVLI - 421 203.DIST. THANE"];
  const fac2 = ["FACTORY :", "52 KM STONE, OPP MURTHAL HAVELI,", "DHATURI-MALIKPUR, NH-1, MURTHAL,", "SONEPATH, HARYANA - 131027."];
  const hdrTop = y;
  let fy = hdrTop - 20;
  for (const l of fac1) { t(l, left, fy, 6.5); fy -= 9; }
  fy = hdrTop - 20;
  for (const l of fac2) { t(l, left + 120, fy, 6.5); fy -= 9; }

  try {
    const logo = await doc.embedJpg(Buffer.from(JAISHIL_LOGO_JPEG_BASE64, "base64"));
    const box = 56;
    const lw = box * (JAISHIL_LOGO_WIDTH / JAISHIL_LOGO_HEIGHT);
    page.drawImage(logo, { x: left + 262, y: hdrTop - 52, width: lw, height: box });
  } catch { /* a missing logo must never block issuing a COA */ }

  const rx = left + 330;
  const rw = right - rx;
  let ry = hdrTop - 8;
  for (const l of wrap(bold, "JAISHIL SULPHUR & CHEMICAL INDUSTRIES", 12, rw)) { t(l, rx, ry, 12, bold); ry -= 13; }
  ry -= 2;
  t("Manufacturers of :", rx, ry, 6.5); ry -= 8;
  t("SULPHUR POWDER, AGRO FORMULATIONS", rx, ry, 6.5); ry -= 11;
  const office = [
    "OFFICE :",
    "B-202/203, 2nd Floor, Pratik Industrial Estate,",
    "Mulund Goregaon Link Road,",
    "Near Fortis hospital,",
    "Bhandup (West), Mumbai - 400 078. India.",
    "Off.: 614 07900",
    "FAX: 614 07979",
    "E-MAIL: jaishil@vsnl.net",
    "website: www.jaishilsulphur.com",
  ];
  for (const l of office) { t(l, rx, ry, 6.5); ry -= 8.5; }

  y = Math.min(fy, ry) - 22;

  if (snap.draft) t("DRAFT PREVIEW - NOT ISSUED", right - 150, A4.h - 20, 8, bold);

  // ── To, ───────────────────────────────────────────────────────────────────
  t("To,", left, y, 11, bold);
  y -= 14;
  for (const raw of snap.shipTo.split("\n")) {
    for (const l of wrap(reg, raw.trim(), 10.5, 300)) { t(l, left, y, 10.5); y -= 13; }
  }
  y -= 22;

  // ── Title ─────────────────────────────────────────────────────────────────
  centered("Certificate of Analysis of Sulphur Powder (FF grade):", A4.w / 2, y, 11.5, bold);
  y -= 30;

  // ── Batch / dates ─────────────────────────────────────────────────────────
  const mfgs = snap.mfgDates.map(parseDmy).filter((d): d is Date => d != null);
  const mfgTxt = mfgs.length ? mfgs.map(fmtDmy2).join(", ") : "-";
  // Reference certificate: Mfg 02/08/23 -> Expiry 01/08/25 (mfg + 2 years - 1 day).
  const expRaw = parseDmy(snap.expiryDate ?? "");
  const expTxt = expRaw ? fmtDmy2(new Date(expRaw.getTime() - 24 * 3600 * 1000)) : "-";
  t(`Batch No.: ${snap.batchNumbers.join(", ")}`, left, y, 11); y -= 14;
  t(`Manufacturing Date: ${mfgTxt}`, left, y, 11); y -= 14;
  t(`Expiry Date: ${expTxt}`, left, y, 11); y -= 14;
  // Code No. — Jayam's grade; falls back to "Rubber Grade" when none was entered.
  t(`Code No.: ${snap.codeNumber?.trim() || "Rubber Grade"}`, left, y, 11); y -= 22;

  // ── Table ─────────────────────────────────────────────────────────────────
  const nB = Math.max(1, snap.batchNumbers.length);
  const tw = right - left;
  const wSr = 52, wUnit = 66, wSpec = 128, wRes = 112;
  const wPar = tw - wSr - wUnit - wSpec - wRes;
  const xSr = left, xPar = xSr + wSr, xUnit = xPar + wPar, xSpec = xUnit + wUnit, xRes = xSpec + wSpec;
  const headH = nB > 1 ? 30 : 18;
  const tableTop = y;

  t("Sr. No.:", xSr + 6, tableTop - 13, 10.5, bold);
  centered("Parameter:", xPar + wPar / 2, tableTop - 13, 10.5, bold);
  centered("Units", xUnit + wUnit / 2, tableTop - 13, 10.5, bold);
  centered("Specification", xSpec + wSpec / 2, tableTop - 13, 10.5, bold);
  centered("Test Results", xRes + wRes / 2, tableTop - 13, 10.5, bold);
  const bw = wRes / nB;
  if (nB > 1) {
    for (let i = 0; i < nB; i++) centered(`B-${snap.batchNumbers[i]}`, xRes + bw * i + bw / 2, tableTop - 25, 7, reg);
  }
  y = tableTop - headH;
  page.drawLine({ start: { x: left, y: tableTop }, end: { x: right, y: tableTop }, thickness: 0.8, color: lineCol });
  page.drawLine({ start: { x: left, y }, end: { x: right, y }, thickness: 0.8, color: lineCol });

  const rows = snap.rows;
  rows.forEach((r, idx) => {
    const unit = r.unit ?? "";
    const parLines = wrap(reg, r.label, 10.5, wPar - 10);
    const specLines = wrap(reg, specText(r), 10.5, wSpec - 18);
    // Result text wraps inside its batch column (no shrinking into the border).
    const resFont = nB === 1 ? 10.5 : 9;
    const batchLines = Array.from({ length: nB }, (_, b) =>
      wrap(reg, r.actuals[b] ?? "-", resFont, (nB === 1 ? wRes : bw) - 8));
    const nLines = Math.max(parLines.length, specLines.length, ...batchLines.map((l) => l.length), 1);
    const rowH = nLines * 12.5 + 8;
    const midY = (lines: string[]) => y - (rowH - lines.length * 12.5) / 2 - 10;

    centered(String(idx + 1) + ".", xSr + wSr / 2, midY([""]), 10.5);
    parLines.forEach((l, i) => centered(l, xPar + wPar / 2, midY(parLines) - i * 12.5, 10.5));
    if (unit) centered(unit, xUnit + wUnit / 2, midY([""]), 10.5);
    specLines.forEach((l, i) => centered(l, xSpec + wSpec / 2, midY(specLines) - i * 12.5, 10.5));
    for (let b = 0; b < nB; b++) {
      const cx = xRes + bw * b + bw / 2;
      batchLines[b].forEach((v, i) => {
        let sz = resFont;
        while (sz > 5 && reg.widthOfTextAtSize(v, sz) > bw - 4) sz -= 0.5;   // one long token only
        centered(v, cx, midY(batchLines[b]) - i * 12.5, sz);
      });
    }
    y -= rowH;
    page.drawLine({ start: { x: left, y }, end: { x: right, y }, thickness: 0.8, color: lineCol });
  });

  // Vertical borders
  for (const cx of [xSr, xPar, xUnit, xSpec, xRes, right]) {
    page.drawLine({ start: { x: cx, y: tableTop }, end: { x: cx, y }, thickness: 0.8, color: lineCol });
  }
  if (nB > 1) {
    for (let b = 1; b < nB; b++) {
      page.drawLine({ start: { x: xRes + bw * b, y: tableTop - 17 }, end: { x: xRes + bw * b, y }, thickness: 0.4, color: lineCol });
    }
    page.drawLine({ start: { x: xRes, y: tableTop - 17 }, end: { x: right, y: tableTop - 17 }, thickness: 0.4, color: lineCol });
  }

  // ── Company seal ──────────────────────────────────────────────────────────
  y -= 44;
  t("Company Seal:", left + 10, y, 11, bold);

  return Buffer.from(await doc.save());
}
