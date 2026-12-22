// =============================================================================
// Shared date display format for A-20/1 Lab QC (UI, emails, COA): dd/mm/yyyy.
//
// Accepts ISO dates ("2026-12-22"), ISO timestamps, dd-mm-yyyy / dd/mm/yyyy
// strings and Date objects. Plain dates are formatted as written (no timezone
// shift); timestamps are shown in IST (Asia/Kolkata).
// Party-specific COA formats (Export-Rubber Mon-YYYY, Jayam dd/mm/yy) are
// handled by their own code and do not use this helper.
// =============================================================================

const p2 = (n: number) => String(n).padStart(2, "0");

function istParts(d: Date): { dd: string; mm: string; yyyy: string; hh: string; mi: string } {
  // IST = UTC + 5:30, no DST.
  const t = new Date(d.getTime() + 330 * 60 * 1000);
  return {
    dd: p2(t.getUTCDate()), mm: p2(t.getUTCMonth() + 1), yyyy: String(t.getUTCFullYear()),
    hh: p2(t.getUTCHours()), mi: p2(t.getUTCMinutes()),
  };
}

/** dd/mm/yyyy, or `empty` for blank / unparseable input. */
export function fmtDMY(v: string | Date | null | undefined, empty = "—"): string {
  if (v == null || v === "") return empty;
  if (v instanceof Date) {
    if (isNaN(v.getTime())) return empty;
    const x = istParts(v);
    return `${x.dd}/${x.mm}/${x.yyyy}`;
  }
  const s = String(v).trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (iso) return `${iso[3]}/${iso[2]}/${iso[1]}`;
  const dmy = /^(\d{2})[-/.](\d{2})[-/.](\d{4})$/.exec(s);
  if (dmy) return `${dmy[1]}/${dmy[2]}/${dmy[3]}`;
  const d = new Date(s);
  if (isNaN(d.getTime())) return s;
  const x = istParts(d);
  return `${x.dd}/${x.mm}/${x.yyyy}`;
}

/** dd/mm/yyyy HH:mm (24 h, IST) for timestamps. */
export function fmtDMYTime(v: string | Date | null | undefined, empty = "—"): string {
  if (v == null || v === "") return empty;
  // Local date-time with no zone (e.g. datetime-local "2026-12-22T11:18") is
  // already IST wall time: print as written, no conversion.
  const local = typeof v === "string" ? /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(:\d{2}(\.\d+)?)?$/.exec(v.trim()) : null;
  if (local) return `${local[3]}/${local[2]}/${local[1]} ${local[4]}:${local[5]}`;
  const d = v instanceof Date ? v : new Date(String(v));
  if (isNaN(d.getTime())) return String(v);
  const x = istParts(d);
  return `${x.dd}/${x.mm}/${x.yyyy} ${x.hh}:${x.mi}`;
}
