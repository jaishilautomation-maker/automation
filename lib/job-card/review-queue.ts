// Chemist review queue: one row model for both job-card workflows.
//
//   calc     Sulphur SC / Zinc SC: the chemist reviews Phase A and the system
//            calculates Phase B (status phase_a_submitted).
//   approval UPL / InstaCal / K-Gum / InstaBor: the chemist approves or rejects
//            Phase A and Phase B (status phase_a_pending / phase_b_pending).

export const PRODUCT_TITLES: Record<string, string> = {
  SULPHUR_SC_UPL: "Sulphur SC UPL",
  SULPHUR_SC:     "Sulphur SC 55.16%",
  NUTRIZIN:       "Zinc SC (Nutrizin ZnO 39.5%)",
  INSTACAL:       "InstaCal 160",
  K_GUM:          "Kelzan Plus 1.4%",
  INSTABORE:      "InstaBor 150",
};

export type ReviewKind = "calc" | "approval";
/** What the chemist has to do. Only set for cards waiting on the chemist. */
export type NeedKey = "calc" | "approveA" | "approveB";

export interface ReviewRow {
  id: string;
  lot_no: string;
  status: string;
  job_date: string;
  batch_size_kg: number;
  operator_name: string | null;
  phase_a_kg: number | null;
  updated_at: string;
  product_code: string;
  product_name: string;
  kind: ReviewKind;
  /** null = nothing for the chemist to do on this card right now */
  need: NeedKey | null;
  /** A calculation card can still be recalculated until the operator starts Phase B. */
  canRecalc: boolean;
}

export interface RawReviewCard {
  id: string;
  lot_no: string;
  status: string;
  job_date: string;
  batch_size_kg: number;
  operator_name: string | null;
  collected_slurry_phase_a_kg: number | null;
  updated_at: string;
  products: { name: string; code: string } | null;
}

export function toReviewRow(c: RawReviewCard, calcCodes: Set<string>): ReviewRow {
  const code = c.products?.code ?? "";
  const kind: ReviewKind = calcCodes.has(code) ? "calc" : "approval";
  let need: NeedKey | null = null;
  if (kind === "calc" && c.status === "phase_a_submitted") need = "calc";
  if (kind === "approval" && c.status === "phase_a_pending") need = "approveA";
  if (kind === "approval" && c.status === "phase_b_pending") need = "approveB";
  return {
    id: c.id, lot_no: c.lot_no, status: c.status, job_date: c.job_date,
    batch_size_kg: c.batch_size_kg, operator_name: c.operator_name,
    phase_a_kg: c.collected_slurry_phase_a_kg, updated_at: c.updated_at,
    product_code: code, product_name: PRODUCT_TITLES[code] ?? c.products?.name ?? "—",
    kind, need,
    canRecalc: kind === "calc" && (c.status === "phase_b_ready" || c.status === "rejected_limit_exceeded"),
  };
}

export const NEED_LABEL: Record<NeedKey, string> = {
  calc:     "Calculate Phase B",
  approveA: "Approve / reject Phase A",
  approveB: "Approve / reject Phase B",
};

export const NEED_BUTTON: Record<NeedKey, string> = {
  calc:     "Review & calculate",
  approveA: "Review Phase A",
  approveB: "Review Phase B",
};

/** "5 min", "3 h", "2 d" since the card last changed. */
export function waiting(ts: string, now = Date.now()): string {
  const mins = Math.max(0, Math.round((now - new Date(ts).getTime()) / 60000));
  if (mins < 60) return `${mins} min`;
  const h = Math.round(mins / 60);
  if (h < 48) return `${h} h`;
  return `${Math.round(h / 24)} d`;
}

export function fmtDate(iso: string): string {
  const [y, m, d] = iso.split("-");
  return `${d}/${m}/${y}`;
}
