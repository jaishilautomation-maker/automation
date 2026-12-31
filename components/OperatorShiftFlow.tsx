"use client";
// =============================================================================
// OperatorShiftFlow - A-20/1 operator job card as one step-by-step shift screen.
//
// One job number = one machine shift that may run several products one after
// the other (e.g. HARVEST then M2615). Each product is still its own job card
// (Production files them under the same job number), but the operator fills the
// whole shift in one flow:
//
//   1 शुरू        meter start reading (from the previous card's stop reading),
//                 change-over at the start of the shift, first product's checks
//   2 <product>   prefilled plan/oil/sulphur, machine settings, finished goods
//   3 चेंज ओवर    previous -> next product, time, machine stopped?, bags,
//                 next product's checks                     (one per later product)
//   4 <product>   ...
//   5 अंत और QC   meter stop reading, hours, per-product summary, work details,
//                 notes, missing-items list, ONE "QC को भेजें" for every product
//
// Machine close (band) times are one list for the whole shift. Each stop is
// saved under the product that was running at that time (decided by the
// change-over time). A change-over that stopped the machine adds its own stop.
//
// Hours rule for a shift: shift = 12 h (Day 08:00-20:00, Night 20:00-08:00);
// running hours = 12 h - total machine close time. Meter units = stop - start.
//
// Data is the same as the classic operator form (job card fields, hourly
// readings, close times, change-over register), plus feeder VFD and loose kg
// (migration 134). Everything is kept as a local draft while typing and saved
// to the database on every step change; submit sends each product to QC.
// =============================================================================
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { createClient } from "@/lib/supabase-browser";
import NumericInput from "@/components/NumericInput";
import TimeField from "@/components/TimeField";
import { useAuth } from "@/lib/auth-context";
import { useToast } from "@/lib/toast-context";
import { useFormDraft, draftKey, peekDraft } from "@/lib/use-form-draft";
import { useFieldAudit } from "@/lib/use-field-audit";
import { notifyEvent } from "@/lib/notifications/notify-client";
import { buildOperatorEmail } from "@/lib/notifications/pulveriser-emails";
import {
  PULVERISER_LOW_PROD_REASONS,
  parseVfdRange,
  type PulveriserJobCard,
  type VfdParameter,
} from "@/lib/types";
import {
  CHANGE_OVER_STOP,
  CHANGE_OVER_OTHER,
  CHANGE_OVER_DEFAULT_WEIGHT_KG,
  changeOverTotalKg,
  nowHHMM,
  timeToInput,
  notifyChangeOver,
  type ChangeOver,
} from "@/lib/pulveriser/change-over";
// ── constants ────────────────────────────────────────────────────────────────
const SHIFT_HOURS = 12;
const SHIFT_START_MIN: Record<string, number> = { Day: 8 * 60, Night: 20 * 60 };
const PACK_SIZES = ["25", "50", "20", "500"] as const;
const AUTO_CO_REASON = "चेंज ओवर (अपने आप)";
const NO_START_CO_REASON = "शुरू में चेंज ओवर माल नहीं निकला";
// ── types ────────────────────────────────────────────────────────────────────
interface EntryState {
  classifierVfd: string; feederVfd: string; blowerIn: string; blowerOut: string;
  packingSize: string; packingOther: boolean; bags: string; looseKg: string;
  plannedBags: string; lowReasons: string[];
  chkClean: boolean; chkRoller: boolean; chkMesh: boolean;
  readingId: string | null;          // persisted hourly reading row for this product
}
interface CoState {
  persistedId: string | null;
  answer: "" | "yes" | "no";         // first product only: change-over material at start?
  prevSel: string; prevOther: string;
  time: string; stopped: "" | "yes" | "no"; restart: string;
  bags: string; weight: string; bagNumbers: string;
  status: string | null;             // pending_verification / approved / rejected
}
interface CloseRow {
  key: string; persistedId: string | null; cardId: string | null;
  close: string; restart: string; reason: string; autoFor: string | null;
}
interface ShiftState {
  order: string[];                   // card ids in running order
  meterStart: string; meterStop: string; meterHint: string;
  workDetails: string; qcNote: string; storesNote: string;
  entries: Record<string, EntryState>;
  cos: Record<string, CoState>;
  closes: CloseRow[];
}
interface Props {
  cards: PulveriserJobCard[];        // pending cards of one job number
  partyCodes: string[];
  onExit: (reload: boolean) => void;
}
// ── small helpers ────────────────────────────────────────────────────────────
const toMin = (t: string): number | null => {
  const m = /^(\d{1,2}):(\d{2})/.exec(t || "");
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};
const durMin = (a: string, b: string): number | null => {
  const x = toMin(a), y = toMin(b);
  if (x == null || y == null) return null;
  return (y - x + 1440) % 1440;
};
const fmtHM = (min: number) => `${Math.floor(min / 60)} घं ${Math.round(min % 60)} मि`;
const fmt12 = (t: string) => {
  const m = toMin(t); if (m == null) return "—";
  const h = Math.floor(m / 60), mm = m % 60, ap = h >= 12 ? "PM" : "AM";
  return `${((h + 11) % 12) + 1}:${String(mm).padStart(2, "0")} ${ap}`;
};
const addDays = (iso: string, n: number) => {
  const d = new Date(iso + "T00:00:00"); d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const ddmm = (iso: string) => { const [, m, d] = iso.split("-"); return `${d}/${m}`; };
const ddmmyyyy = (iso: string | null | undefined) => {
  if (!iso) return "—"; const s = iso.slice(0, 10).split("-"); return s.length === 3 ? `${s[2]}/${s[1]}/${s[0]}` : iso;
};
const num = (s: string) => { const n = Number(s); return s.trim() !== "" && Number.isFinite(n) ? n : null; };
const kgFmt = (n: number) => n.toLocaleString("en-IN", { maximumFractionDigits: 3 });
let keySeq = 1;
const newKey = () => `tmp-${Date.now()}-${keySeq++}`;
const blankCo = (): CoState => ({
  persistedId: null, answer: "", prevSel: CHANGE_OVER_STOP, prevOther: "",
  time: "", stopped: "", restart: "", bags: "", weight: String(CHANGE_OVER_DEFAULT_WEIGHT_KG), bagNumbers: "", status: null,
});
// ── styles ───────────────────────────────────────────────────────────────────
const ACCENT = "#a64b1e";
const S = {
  prefill: { background: "#e3edf3", borderRadius: 10, padding: "12px 16px", marginBottom: 14, color: "#143b52" } as React.CSSProperties,
  bigBtn: (on: boolean): React.CSSProperties => ({
    flex: 1, padding: "12px 10px", borderRadius: 8, fontSize: 15, fontWeight: 600, cursor: "pointer",
    border: on ? `2px solid ${ACCENT}` : "1px solid #6b665c", background: on ? "#f6e6dc" : "#fff", color: "#1c1c1a",
  }),
  check: { display: "flex", alignItems: "center", gap: 12, padding: "12px 14px", border: "1px solid #6b665c", borderRadius: 8, marginBottom: 8, cursor: "pointer", fontSize: 15 } as React.CSSProperties,
  primary: { flex: 2, padding: "14px", borderRadius: 8, border: "none", background: ACCENT, color: "#fff", fontSize: 16, fontWeight: 700, cursor: "pointer" } as React.CSSProperties,
  secondary: { flex: 1, padding: "14px", borderRadius: 8, border: "1px solid #6b665c", background: "#fff", fontSize: 16, fontWeight: 600, cursor: "pointer" } as React.CSSProperties,
  small: { fontSize: 13, color: "#5b574f" } as React.CSSProperties,
};
export default function OperatorShiftFlow({ cards, partyCodes, onExit }: Props) {
  const { user, profile } = useAuth();
  const { showToast } = useToast();
  const supabase = useMemo(() => createClient(), []);
  const audit = useFieldAudit();
  const pathname = usePathname();
  const first = cards[0];
  const jobKey = first.job_number ?? first.id;
  const jobDate = first.job_date ?? new Date().toISOString().slice(0, 10);
  const shift = first.shift ?? "Day";
  const machine = first.machine_number ?? "";
  const draft = useFormDraft<ShiftState>(draftKey(pathname, user?.id, "shift", jobKey));
  const draftSave = draft.save;
  const [st, setSt] = useState<ShiftState | null>(null);
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [vfd, setVfd] = useState<Record<string, VfdParameter | null>>({});
  const [reviews, setReviews] = useState<Record<string, { remark: string | null; reviewed_at: string }>>({});
  const [machinePrev, setMachinePrev] = useState<string>(CHANGE_OVER_STOP);
  const [editClose, setEditClose] = useState<string | null>(null);
  const [newColsOk, setNewColsOk] = useState(true);
  const persistedCo = useRef<Record<string, string>>({});   // last saved change-over body per card (JSON)
  const savedSig = useRef<Record<string, string>>({});      // last saved body per close / reading / card row (JSON)
  const byId = useMemo(() => new Map(cards.map((c) => [c.id, c])), [cards]);
  // ── load ──────────────────────────────────────────────────────────────────
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const ids = cards.map((c) => c.id);
      const [coRes, rdRes, clRes, rvRes] = await Promise.all([
        supabase.from("pulveriser_change_overs").select("*").in("job_card_id", ids).order("created_at"),
        supabase.from("pulveriser_hourly_readings").select("*").in("job_card_id", ids).order("created_at"),
        supabase.from("pulveriser_machine_close_times").select("*").in("job_card_id", ids).order("close_date").order("close_time"),
        supabase.from("pulveriser_job_card_reviews").select("job_card_id, result, remark, reviewed_at").in("job_card_id", ids).eq("result", "not_ok").order("reviewed_at", { ascending: false }),
      ]);
      const coRows = (coRes.data ?? []) as ChangeOver[];
      const readings = (rdRes.data ?? []) as Record<string, unknown>[];
      const closesDb = (clRes.data ?? []) as Record<string, unknown>[];
      const rv: Record<string, { remark: string | null; reviewed_at: string }> = {};
      for (const r of (rvRes.data ?? []) as { job_card_id: string; remark: string | null; reviewed_at: string }[]) {
        if (!rv[r.job_card_id]) rv[r.job_card_id] = { remark: r.remark, reviewed_at: r.reviewed_at };
      }
      // VFD standards per product.
      const parties = Array.from(new Set(cards.map((c) => c.party_code).filter((p): p is string => !!p)));
      const vf: Record<string, VfdParameter | null> = {};
      if (parties.length) {
        const { data: vp } = await supabase.from("vfd_parameters").select("*").eq("machine_type", "mill").in("party_code", parties);
        for (const p of parties) vf[p] = ((vp ?? []) as VfdParameter[]).find((v) => v.party_code === p) ?? null;
      }
      // Running order: a card whose change-over came FROM another card of this job runs after it.
      const sorted = [...cards].sort((a, b) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : a.id < b.id ? -1 : 1));
      const coOf = (id: string) => coRows.filter((r) => r.job_card_id === id).slice(-1)[0];
      const order: string[] = [];
      const left = [...sorted];
      while (left.length) {
        const i = left.findIndex((c) => {
          const prev = coOf(c.id)?.previous_code;
          return !left.some((o) => o.id !== c.id && o.party_code && o.party_code === prev);
        });
        order.push(left.splice(i >= 0 ? i : 0, 1)[0].id);
      }
      // Machine's previous status (for the first change-over): last product of the
      // machine's previous shift, else STOP.
      let prevStatus = CHANGE_OVER_STOP;
      {
        const prevDate = shift === "Night" ? jobDate : addDays(jobDate, -1);
        const prevShift = shift === "Night" ? "Day" : "Night";
        const { data: pc } = await supabase.from("pulveriser_job_cards")
          .select("id, party_code, created_at")
          .eq("factory_id", first.factory_id).eq("machine_number", machine)
          .eq("job_date", prevDate).eq("shift", prevShift)
          .order("created_at", { ascending: false });
        const prevCards = (pc ?? []) as { id: string; party_code: string | null }[];
        if (prevCards.length) {
          const { data: pco } = await supabase.from("pulveriser_change_overs").select("next_code, operator_at")
            .in("job_card_id", prevCards.map((p) => p.id)).order("operator_at", { ascending: false }).limit(1);
          const code = (pco as { next_code: string | null }[] | null)?.[0]?.next_code ?? prevCards[0].party_code;
          if (code) prevStatus = code;
        }
      }
      // Meter start from the machine's previous stop reading.
      let meterStart = "", meterStop = "", meterHint = "";
      const r0 = readings[0];
      if (r0) { meterStart = String(r0.start_time ?? ""); meterStop = String(r0.stop_time ?? ""); }
      if (!meterStart && machine) {
        const { data: last } = await supabase.from("pulveriser_hourly_readings")
          .select("stop_time, job_card_id, created_at").eq("factory_id", first.factory_id).eq("machine", machine)
          .not("stop_time", "is", null).order("created_at", { ascending: false }).limit(10);
        const hit = ((last ?? []) as { stop_time: string | null; job_card_id: string }[]).find((x) => !ids.includes(x.job_card_id) && (x.stop_time ?? "").trim() !== "");
        if (hit) { meterStart = String(hit.stop_time); meterHint = "पिछले कार्ड की बंद रीडिंग से आया। मीटर से मिलाएँ।"; }
      }
      // Per product.
      const entries: Record<string, EntryState> = {};
      const cos: Record<string, CoState> = {};
      for (const c of cards) {
        const rd = readings.find((r) => (r.batch_no as string | null) === c.material_code) ?? (cards.length === 1 ? readings[0] : undefined);
        const size = c.packing_size ?? "";
        entries[c.id] = {
          classifierVfd: c.classifier_vfd ?? "", feederVfd: c.feeder_vfd ?? "",
          blowerIn: c.blower_inlet_valve ?? "", blowerOut: c.blower_outlet_valve ?? "",
          packingSize: size, packingOther: !!size && !(PACK_SIZES as readonly string[]).includes(size),
          bags: c.finished_goods_bag ?? (rd?.bags != null ? String(rd.bags) : ""),
          looseKg: c.loose_kg != null ? String(c.loose_kg) : "",
          plannedBags: rd?.planned_production != null ? String(rd.planned_production) : "",
          lowReasons: rd?.low_production_reason ? String(rd.low_production_reason).split(", ").filter(Boolean) : [],
          chkClean: !!c.checkpoint_machine_cleaning, chkRoller: !!c.checkpoint_roller_check, chkMesh: !!c.checkpoint_mesh_cloth_check,
          readingId: (rd?.id as string | undefined) ?? null,
        };
        const co = coOf(c.id);
        const cs = blankCo();
        if (co) {
          cs.persistedId = co.id; cs.status = co.status;
          cs.answer = co.not_required ? "no" : "yes";
          const pv = co.previous_code ?? CHANGE_OVER_STOP;
          if (pv === CHANGE_OVER_STOP || partyCodes.includes(pv)) cs.prevSel = pv; else { cs.prevSel = CHANGE_OVER_OTHER; cs.prevOther = pv; }
          cs.time = timeToInput(co.changeover_time);
          cs.bags = co.not_required ? "" : String(co.bags_count);
          cs.weight = String(co.bag_weight_kg);
          cs.bagNumbers = co.bag_numbers ?? "";
          const auto = closesDb.find((x) => x.job_card_id === c.id && x.reason === AUTO_CO_REASON);
          cs.stopped = co.not_required ? "" : auto ? "yes" : "no";
          cs.restart = auto ? timeToInput(auto.restart_time as string | null) : "";
        }
        cos[c.id] = cs;
      }
      for (const x of closesDb) {
        savedSig.current["close:" + (x.id as string)] = JSON.stringify([
          x.job_card_id, x.close_date, timeToInput(x.close_time as string | null), timeToInput(x.restart_time as string | null) || null, (x.reason as string | null) ?? null,
        ]);
      }
      const closes: CloseRow[] = closesDb.map((x) => ({
        key: x.id as string, persistedId: x.id as string, cardId: x.job_card_id as string,
        close: timeToInput(x.close_time as string | null), restart: timeToInput(x.restart_time as string | null),
        reason: (x.reason as string | null) ?? "",
        autoFor: x.reason === AUTO_CO_REASON ? (x.job_card_id as string) : null,
      }));
      let state: ShiftState = {
        order, meterStart, meterStop, meterHint,
        workDetails: first.work_details ?? "", qcNote: first.qc_incharge_note ?? "", storesNote: first.stores_incharge_note ?? "",
        entries, cos, closes,
      };
      // A local draft (unsaved typing) wins, as long as it is for the same cards.
      const saved = peekDraft<ShiftState>(draftKey(pathname, user?.id, "shift", jobKey));
      if (saved && saved.order?.length === order.length && saved.order.every((id) => byId.has(id))) {
        state = { ...saved, closes: saved.closes ?? closes };
      }
      // Default the previous code of the first change-over to the machine's previous status.
      const firstCo = state.cos[state.order[0]];
      if (firstCo && !firstCo.persistedId && firstCo.prevSel === CHANGE_OVER_STOP && prevStatus !== CHANGE_OVER_STOP) {
        if (partyCodes.includes(prevStatus)) firstCo.prevSel = prevStatus; else { firstCo.prevSel = CHANGE_OVER_OTHER; firstCo.prevOther = prevStatus; }
      }
      for (const c of cards) {
        const co = state.cos[c.id];
        if (co?.persistedId) persistedCo.current[c.id] = JSON.stringify(coBody(c, co, state, prevStatus));
      }
      if (cancelled) return;
      setVfd(vf); setReviews(rv); setMachinePrev(prevStatus); setSt(state);
    })();
    return () => { cancelled = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Local draft while typing.
  useEffect(() => { if (st) draftSave(st); }, [st, draftSave]);
  // ── derived ───────────────────────────────────────────────────────────────
  const ordered = useMemo(() => (st ? st.order.map((id) => byId.get(id)!).filter(Boolean) : []), [st, byId]);
  const shiftStart = SHIFT_START_MIN[shift] ?? SHIFT_START_MIN.Day;
  const offset = useCallback((t: string) => { const m = toMin(t); return m == null ? null : (m - shiftStart + 1440) % 1440; }, [shiftStart]);
  const dateFor = useCallback((t: string) => {
    const m = toMin(t);
    if (m == null) return jobDate;
    return shift === "Night" && m < 12 * 60 ? addDays(jobDate, 1) : jobDate;
  }, [jobDate, shift]);
  const shiftEnded = useMemo(() => {
    const endDate = shift === "Night" ? addDays(jobDate, 1) : jobDate;
    const end = new Date(`${endDate}T${shift === "Night" ? "08:00" : "20:00"}:00`);
    return Date.now() > end.getTime();
  }, [jobDate, shift]);
  /** Card a stop belongs to: the product running at that time (by change-over times). */
  const cardForTime = useCallback((t: string): string => {
    if (!st) return first.id;
    const e = offset(t);
    let owner = st.order[0];
    st.order.forEach((id, i) => {
      if (i === 0) return;
      const co = offset(st.cos[id]?.time ?? "");
      if (e != null && co != null && co <= e) owner = id;
    });
    return owner;
  }, [st, offset, first.id]);
  const closesView = useMemo(() => {
    if (!st) return [];
    return st.closes.map((c) => ({ ...c, owner: c.autoFor ?? cardForTime(c.close), mins: c.restart ? durMin(c.close, c.restart) : null }))
      .sort((a, b) => (offset(a.close) ?? 0) - (offset(b.close) ?? 0));
  }, [st, cardForTime, offset]);
  const totalCloseMin = closesView.reduce((s, c) => s + (c.mins ?? 0), 0);
  const runMin = Math.max(0, SHIFT_HOURS * 60 - totalCloseMin);
  const meterUnits = st && num(st.meterStart) != null && num(st.meterStop) != null ? num(st.meterStop)! - num(st.meterStart)! : null;
  const sizeOf = (e: EntryState) => num(e.packingSize) ?? 0;
  const finishedKg = (e: EntryState) => (num(e.bags) ?? 0) * sizeOf(e) + (num(e.looseKg) ?? 0);
  const planKg = (c: PulveriserJobCard) => (c.planned_production_mt != null ? c.planned_production_mt * 1000 : null);
  // Steps: start, P1, [CO2, P2] ..., end
  type Step = { kind: "start" } | { kind: "product"; id: string } | { kind: "co"; id: string } | { kind: "end" };
  const steps: Step[] = useMemo(() => {
    const s: Step[] = [{ kind: "start" }];
    ordered.forEach((c, i) => { if (i > 0) s.push({ kind: "co", id: c.id }); s.push({ kind: "product", id: c.id }); });
    s.push({ kind: "end" });
    return s;
  }, [ordered]);
  const stepLabel = (s: Step) => s.kind === "start" ? "शुरू" : s.kind === "end" ? "अंत और QC" : s.kind === "co" ? "चेंज ओवर" : (byId.get(s.id)?.party_code ?? "उत्पाद");
  // ── change-over body (DB row) ─────────────────────────────────────────────
  function coBody(c: PulveriserJobCard, co: CoState, s: ShiftState, prevStatus: string) {
    const idx = s.order.indexOf(c.id);
    const prevCard = idx > 0 ? byId.get(s.order[idx - 1]) : null;
    const notReq = idx === 0 && co.answer === "no";
    const prevCode = idx > 0 ? (prevCard?.party_code ?? prevStatus) : co.prevSel === CHANGE_OVER_OTHER ? co.prevOther.trim() : co.prevSel;
    return {
      change_date: co.time ? dateForStatic(co.time, jobDate, shift) : jobDate,
      shift: c.shift, machine_number: c.machine_number,
      previous_code: notReq ? (c.party_code ?? prevCode) : prevCode,
      next_code: c.party_code,
      changeover_time: notReq ? null : co.time || null,
      bags_count: notReq ? 4 : Number(co.bags),
      bag_weight_kg: notReq ? CHANGE_OVER_DEFAULT_WEIGHT_KG : Number(co.weight),
      bag_numbers: notReq ? null : co.bagNumbers.trim() || null,
      not_required: notReq,
      not_required_reason: notReq ? NO_START_CO_REASON : null,
    };
  }
  const coComplete = (id: string): boolean => {
    if (!st) return false;
    const co = st.cos[id]; const idx = st.order.indexOf(id);
    if (!co) return false;
    if (idx === 0 && co.answer === "no") return true;
    if (idx === 0 && co.answer !== "yes") return false;
    const prev = co.prevSel === CHANGE_OVER_OTHER ? co.prevOther.trim() : co.prevSel;
    if (idx === 0 && !prev) return false;
    if (!co.time || !(Number(co.bags) > 0) || !(Number(co.weight) > 0) || co.stopped === "") return false;
    if (co.stopped === "yes" && !co.restart) return false;
    return true;
  };
  // ── missing items (submit gate) ───────────────────────────────────────────
  const missing = useMemo(() => {
    const out: { step: number; label: string }[] = [];
    if (!st) return out;
    steps.forEach((s, i) => {
      if (s.kind === "start") {
        const id = st.order[0];
        if (!coComplete(id)) out.push({ step: i, label: `${byId.get(id)?.party_code ?? ""} का चेंज ओवर (हाँ / नहीं)` });
      } else if (s.kind === "co") {
        if (!coComplete(s.id)) out.push({ step: i, label: `${byId.get(s.id)?.party_code ?? ""} का चेंज ओवर पूरा करें` });
      } else if (s.kind === "product") {
        const e = st.entries[s.id]; const p = byId.get(s.id)?.party_code ?? "";
        const miss = [!e.classifierVfd.trim() && "क्लासिफायर VFD", !e.blowerIn.trim() && "ब्लोअर इनलेट", !e.blowerOut.trim() && "ब्लोअर आउटलेट"].filter(Boolean);
        if (miss.length) out.push({ step: i, label: `${p}: ${miss.join(", ")}` });
      } else if (s.kind === "end") {
        if (!st.workDetails.trim()) out.push({ step: i, label: "अंत और QC: कार्य विवरण" });
      }
    });
    return out;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [st, steps, byId]);
  const stepDone = (i: number) => !missing.some((m) => m.step === i);
  // ── state updaters ────────────────────────────────────────────────────────
  const upd = (fn: (s: ShiftState) => ShiftState) => setSt((s) => (s ? fn(s) : s));
  const setEntry = (id: string, patch: Partial<EntryState>) => upd((s) => ({ ...s, entries: { ...s.entries, [id]: { ...s.entries[id], ...patch } } }));
  const setCo = (id: string, patch: Partial<CoState>) => upd((s) => ({ ...s, cos: { ...s.cos, [id]: { ...s.cos[id], ...patch } } }));
  // ── save ──────────────────────────────────────────────────────────────────
  const saveAll = async (submit: boolean): Promise<boolean> => {
    if (!st || !user) return false;
    setBusy(true);
    try {
      // 1. Change-overs (only complete ones, only when changed). Each event mails Stores once.
      const autoWanted: Record<string, { close: string; restart: string } | null> = {};
      for (const c of ordered) {
        const co = st.cos[c.id];
        const idx = st.order.indexOf(c.id);
        autoWanted[c.id] = idx > 0 || co.answer === "yes" ? (co.stopped === "yes" && co.time && co.restart ? { close: co.time, restart: co.restart } : null) : null;
        if (!coComplete(c.id)) continue;
        const body = coBody(c, co, st, machinePrev);
        const sig = JSON.stringify(body);
        if (co.persistedId && persistedCo.current[c.id] === sig) continue;
        let id = co.persistedId;
        if (id) {
          const { data, error } = await supabase.from("pulveriser_change_overs").update({ ...body, status: "pending_verification" }).eq("id", id).select("id");
          if (error || !data?.length) throw new Error("चेंज ओवर सहेजा नहीं जा सका: " + (error?.message ?? "पहुँच नहीं"));
        } else {
          const { data, error } = await supabase.from("pulveriser_change_overs")
            .insert({ ...body, status: "pending_verification", factory_id: c.factory_id, job_card_id: c.id, operator_by: user.id })
            .select("id").single();
          if (error) throw new Error("चेंज ओवर सहेजा नहीं जा सका: " + error.message);
          id = (data as { id: string }).id;
          setCo(c.id, { persistedId: id, status: "pending_verification" });
        }
        persistedCo.current[c.id] = sig;
        audit.record("previous_code", body.previous_code);
        audit.record("changeover_time", body.changeover_time);
        audit.record("bags_count", String(body.bags_count));
        audit.record("bag_weight_kg", String(body.bag_weight_kg));
        audit.record("bag_numbers", body.bag_numbers);
        audit.record("not_required", String(body.not_required));
        await audit.flush(supabase, user.id, "change_over", id!);
        void notifyChangeOver(supabase, "change_over_submitted", id!);
      }
      // 2. Machine close times (one list; each saved under the product running then).
      let closes = [...st.closes];
      for (const c of ordered) {
        const want = autoWanted[c.id];
        const i = closes.findIndex((x) => x.autoFor === c.id);
        if (want && i < 0) closes.push({ key: newKey(), persistedId: null, cardId: c.id, close: want.close, restart: want.restart, reason: AUTO_CO_REASON, autoFor: c.id });
        else if (want && i >= 0) closes[i] = { ...closes[i], close: want.close, restart: want.restart };
        else if (!want && i >= 0) {
          const row = closes[i];
          if (row.persistedId) await supabase.from("pulveriser_machine_close_times").delete().eq("id", row.persistedId);
          closes = closes.filter((_, j) => j !== i);
        }
      }
      const savedCloses: CloseRow[] = [];
      for (const row of closes) {
        if (!row.close) { savedCloses.push(row); continue; }
        const owner = row.autoFor ?? cardForTime(row.close);
        const oc = byId.get(owner)!;
        const body = {
          job_card_id: owner, factory_id: oc.factory_id, close_date: dateFor(row.close), close_time: row.close,
          restart_time: row.restart || null, reason: row.reason.trim() || null, recorded_by: user.id,
        };
        const sig = JSON.stringify([body.job_card_id, body.close_date, body.close_time, body.restart_time, body.reason]);
        if (row.persistedId && savedSig.current["close:" + row.persistedId] === sig) { savedCloses.push({ ...row, cardId: owner }); continue; }
        if (row.persistedId) {
          const { error } = await supabase.from("pulveriser_machine_close_times").update(body).eq("id", row.persistedId);
          if (error) throw new Error("बंद समय सहेजा नहीं जा सका: " + error.message);
          savedSig.current["close:" + row.persistedId] = sig;
          savedCloses.push({ ...row, cardId: owner });
        } else {
          const { data, error } = await supabase.from("pulveriser_machine_close_times").insert(body).select("id").single();
          if (error) throw new Error("बंद समय सहेजा नहीं जा सका: " + error.message);
          const pid = (data as { id: string }).id;
          savedSig.current["close:" + pid] = sig;
          savedCloses.push({ ...row, key: pid, persistedId: pid, cardId: owner });
        }
      }
      upd((s) => ({ ...s, closes: savedCloses }));
      // 3. Hourly reading (one row per product, saved under its own card).
      const hours = Math.round((runMin / 60) * 100) / 100;
      const readingIds: Record<string, string> = {};
      for (const c of ordered) {
        const e = st.entries[c.id];
        const body = {
          job_card_id: c.id, factory_id: c.factory_id, machine: machine || null,
          start_time: st.meterStart.trim() || null, stop_time: st.meterStop.trim() || null,
          total_hours: st.meterStop.trim() ? hours : null,
          reading_date: jobDate,
          planned_production: num(e.plannedBags),
          low_production_reason: e.lowReasons.length ? e.lowReasons.join(", ") : null,
          batch_no: c.material_code ?? null,
          bags: num(e.bags) != null ? Math.round(num(e.bags)!) : null,
        };
        const rsig = JSON.stringify(body);
        if (e.readingId && savedSig.current["reading:" + c.id] === rsig) { readingIds[c.id] = e.readingId; continue; }
        if (e.readingId) {
          const { error } = await supabase.from("pulveriser_hourly_readings").update(body).eq("id", e.readingId);
          if (error) throw new Error("रीडिंग सहेजी नहीं जा सकी: " + error.message);
          readingIds[c.id] = e.readingId;
        } else {
          const { data, error } = await supabase.from("pulveriser_hourly_readings").insert(body).select("id").single();
          if (error) throw new Error("रीडिंग सहेजी नहीं जा सकी: " + error.message);
          readingIds[c.id] = (data as { id: string }).id;
        }
        savedSig.current["reading:" + c.id] = rsig;
      }
      upd((s) => ({ ...s, entries: Object.fromEntries(Object.entries(s.entries).map(([k, v]) => [k, readingIds[k] ? { ...v, readingId: readingIds[k] } : v])) }));
      // 4. Job card fields per product.
      const nowISO = new Date().toISOString();
      let colsOk = newColsOk;
      for (const c of ordered) {
        const e = st.entries[c.id];
        const fin = finishedKg(e);
        const base: Record<string, unknown> = {
          actual_production_mt: fin > 0 ? fin / 1000 : null,
          classifier_vfd: e.classifierVfd.trim() || null,
          blower_inlet_valve: e.blowerIn.trim() || null,
          blower_outlet_valve: e.blowerOut.trim() || null,
          finished_goods_bag: e.bags.trim() || null,
          packing_size: e.packingSize.trim() || null,
          qc_incharge_note: st.qcNote.trim() || null,
          stores_incharge_note: st.storesNote.trim() || null,
          work_details: st.workDetails.trim() || null,
          checkpoint_machine_cleaning: e.chkClean,
          checkpoint_roller_check: e.chkRoller,
          checkpoint_mesh_cloth_check: e.chkMesh,
          operator_by: user.id,
        };
        if (submit) { base.status = "submitted_for_qc"; base.operator_submitted_at = nowISO; }
        const extra = { feeder_vfd: e.feederVfd.trim() || null, loose_kg: num(e.looseKg) };
        const csig = JSON.stringify({ ...base, ...extra });
        if (!submit && savedSig.current["card:" + c.id] === csig) continue;
        let res = await supabase.from("pulveriser_job_cards").update(colsOk ? { ...base, ...extra } : base).eq("id", c.id).select("id");
        if (res.error && colsOk && /feeder_vfd|loose_kg/i.test(res.error.message)) {
          colsOk = false; setNewColsOk(false);
          res = await supabase.from("pulveriser_job_cards").update(base).eq("id", c.id).select("id");
        }
        if (res.error) throw new Error("सहेजा नहीं जा सका: " + res.error.message);
        if (!res.data?.length) throw new Error("सहेजना रोका गया — कार्ड की स्थिति या फ़ैक्टरी पहुँच जाँचें।");
        savedSig.current["card:" + c.id] = csig;
      }
      if (!colsOk) showToast("फीडर VFD / खुला माल सहेजने के लिए migration 134 चलाना बाकी है।", true);
      // 5. On submit: one email + sheet row per product (only that product's reading).
      if (submit) {
        for (const c of ordered) {
          const e = st.entries[c.id];
          const { data: u } = await supabase.from("pulveriser_job_cards")
            .select("actual_production_mt,expected_oil_kg,actual_oil_consumption_kg,oil_variance_kg,oil_extra_leftover_balance_kg")
            .eq("id", c.id).single();
          const reading = {
            machine: machine || null, start_time: st.meterStart || null, stop_time: st.meterStop || null,
            total_hours: st.meterStop ? hours : null, batch_no: c.material_code ?? null, bags: num(e.bags),
          };
          const { subject, html } = buildOperatorEmail({
            jobNumber: c.job_number, materialCode: c.material_code,
            actualProductionMt: u?.actual_production_mt ?? (finishedKg(e) > 0 ? finishedKg(e) / 1000 : null),
            expectedOilKg: u?.expected_oil_kg ?? null, actualOilConsumptionKg: u?.actual_oil_consumption_kg ?? null,
            oilVarianceKg: u?.oil_variance_kg ?? null, oilExtraLeftoverBalanceKg: u?.oil_extra_leftover_balance_kg ?? null,
            checkpointMachineCleaning: e.chkClean, checkpointRollerCheck: e.chkRoller, checkpointMeshClothCheck: e.chkMesh,
            hourlyReadings: [reading], submittedByName: profile?.full_name ?? "—", submittedAt: nowISO,
          });
          void notifyEvent({
            eventType: "pulveriser_operator", subject, html, factoryId: c.factory_id, referenceId: c.id,
            sheetData: {
              type: "job_card",
              row: {
                job_number: c.job_number ?? c.id, party_code: c.party_code ?? null, status: "submitted_for_qc",
                actual_production_kg: u?.actual_production_mt != null ? u.actual_production_mt * 1000 : finishedKg(e) || null,
                expected_oil_kg: u?.expected_oil_kg ?? null, actual_oil_consumption_kg: u?.actual_oil_consumption_kg ?? null,
                oil_variance_kg: u?.oil_variance_kg ?? null, oil_extra_leftover_balance_kg: u?.oil_extra_leftover_balance_kg ?? null,
                classifier_vfd: e.classifierVfd.trim() || null, blower_inlet_valve: e.blowerIn.trim() || null,
                blower_outlet_valve: e.blowerOut.trim() || null, finished_goods_bag: e.bags.trim() || null,
                packing_size: e.packingSize.trim() || null, qc_incharge_note: st.qcNote.trim() || null,
                stores_incharge_note: st.storesNote.trim() || null, work_details: st.workDetails.trim() || null,
                checkpoint_machine_cleaning: e.chkClean ? "Yes" : "No", checkpoint_roller_check: e.chkRoller ? "Yes" : "No",
                checkpoint_mesh_cloth_check: e.chkMesh ? "Yes" : "No",
                operator_by: profile?.full_name ?? null, operator_submitted_at: nowISO,
              },
            },
          });
          void notifyEvent({
            eventType: "pulveriser_hourly_reading", factoryId: c.factory_id, referenceId: c.id,
            sheetData: {
              type: "append", target: "jobcard", tab: "Hourly Readings",
              values: [
                c.job_number ?? c.id, c.party_code ?? null, jobDate, machine || null,
                st.meterStart || null, st.meterStop || null, st.meterStop ? hours : null,
                num(e.plannedBags), c.material_code ?? null, num(e.bags),
                e.lowReasons.length ? e.lowReasons.join(", ") : null, profile?.full_name ?? null, nowISO,
              ],
            },
          });
        }
      }
      setSavedAt(new Date().toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" }));
      return true;
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), true);
      return false;
    } finally {
      setBusy(false);
    }
  };
  const go = async (to: number) => {
    if (to < 0 || to >= steps.length || busy) return;
    await saveAll(false);
    setStep(to);
    if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "smooth" });
  };
  const submit = async () => {
    if (missing.length) { showToast("भेजने से पहले बाकी जानकारी भरें।", true); return; }
    const ok = await saveAll(true);
    if (!ok) return;
    draft.clear();
    showToast("QC के लिए भेजा गया ✓");
    onExit(true);
  };
  if (!st) return <div className="card"><div className="empty">लोड हो रहा है…</div></div>;
  // ── pieces ────────────────────────────────────────────────────────────────
  const cur = steps[step];
  const YesNo = ({ value, onChange }: { value: string; onChange: (v: "yes" | "no") => void }) => (
    <div style={{ display: "flex", gap: 10 }}>
      <button type="button" style={S.bigBtn(value === "no")} onClick={() => onChange("no")}>नहीं</button>
      <button type="button" style={S.bigBtn(value === "yes")} onClick={() => onChange("yes")}>हाँ</button>
    </div>
  );
  const Checks = ({ id, title }: { id: string; title: string }) => {
    const e = st.entries[id];
    const items: [keyof EntryState, string][] = [["chkClean", "मशीन की सफाई"], ["chkRoller", "रोलर की जाँच"], ["chkMesh", "जाली के कपड़े की जाँच"]];
    return (
      <div className="card">
        <h3 style={{ marginTop: 0 }}>{title}</h3>
        {items.map(([k, label]) => (
          <label key={k} style={S.check}>
            <input type="checkbox" style={{ width: 20, height: 20 }} checked={e[k] as boolean} onChange={(ev) => setEntry(id, { [k]: ev.target.checked } as Partial<EntryState>)} />
            {label}
          </label>
        ))}
      </div>
    );
  };
  const timeHint = shiftEnded
    ? "शिफ्ट खत्म हो चुकी है। चेंज ओवर का असली समय लिखें।"
    : shift === "Night" ? `रात 12 बजे के बाद तारीख अपने आप ${ddmm(addDays(jobDate, 1))} होगी।` : "";
  const CoFields = ({ id, isFirst }: { id: string; isFirst: boolean }) => {
    const co = st.cos[id];
    const total = changeOverTotalKg(co.bags || 0, co.weight || 0) ?? 0;
    return (
      <>
        {isFirst && (
          <>
            <label>पिछला कोड (मशीन की पिछली स्थिति)</label>
            <select value={co.prevSel} onChange={(ev) => setCo(id, { prevSel: ev.target.value })}>
              <option value={CHANGE_OVER_STOP}>STOP</option>
              {partyCodes.map((p) => <option key={p} value={p}>{p}</option>)}
              <option value={CHANGE_OVER_OTHER}>दूसरा…</option>
            </select>
            {co.prevSel === CHANGE_OVER_OTHER && <input type="text" placeholder="कोड लिखें" value={co.prevOther} onChange={(ev) => setCo(id, { prevOther: ev.target.value })} />}
          </>
        )}
        <label>चेंज ओवर का समय</label>
        <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
          <div style={{ flex: 1 }}><TimeField value={co.time} onChange={(v) => setCo(id, { time: v })} /></div>
          {!shiftEnded && <button type="button" style={S.bigBtn(false)} onClick={() => setCo(id, { time: nowHHMM() })}>अभी का समय</button>}
        </div>
        {timeHint && <div className="field-hint">{timeHint}</div>}
        <label style={{ marginTop: 12 }}>चेंज ओवर के लिए मशीन बंद की?</label>
        {YesNo({ value: co.stopped, onChange: (v) => setCo(id, { stopped: v }) })}
        {co.stopped === "yes" && (
          <>
            <label style={{ marginTop: 10 }}>मशीन फिर से कब चालू हुई?</label>
            <TimeField value={co.restart} onChange={(v) => setCo(id, { restart: v })} />
            <div className="field-hint">यह बंद समय सूची में अपने आप जुड़ जाएगा।</div>
          </>
        )}
        <div className="row2" style={{ marginTop: 12 }}>
          <div>
            <label>चेंज ओवर बैग</label>
            <NumericInput allowDecimal={false} min="0" placeholder="गिनकर लिखें" value={co.bags} onChange={(ev) => setCo(id, { bags: ev.target.value })} />
          </div>
          <div>
            <label>प्रति बैग वज़न (kg)</label>
            <NumericInput allowDecimal min="0" value={co.weight} onChange={(ev) => setCo(id, { weight: ev.target.value })} />
          </div>
        </div>
        <div style={{ fontWeight: 700, margin: "6px 0 10px" }}>कुल: {kgFmt(total)} kg</div>
        <label>बैग नंबर (वैकल्पिक)</label>
        <input type="text" placeholder="जैसे 101, 102, 103" value={co.bagNumbers} onChange={(ev) => setCo(id, { bagNumbers: ev.target.value })} />
        {co.status && (
          <div className="field-hint" style={{ marginTop: 8 }}>
            Stores जाँच: {co.status === "approved" ? "मंज़ूर ✓" : co.status === "rejected" ? "अस्वीकार ✗" : "बाकी"}
          </div>
        )}
      </>
    );
  };
  const Closes = () => (
    <div className="card">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 10 }}>
        <div>
          <h3 style={{ margin: 0 }}>मशीन बंद समय</h3>
          <div style={S.small}>पूरी शिफ्ट की एक सूची</div>
        </div>
        <button type="button" style={{ ...S.bigBtn(false), flex: "none" }} onClick={() => {
          const k = newKey();
          upd((s) => ({ ...s, closes: [...s.closes, { key: k, persistedId: null, cardId: null, close: "", restart: "", reason: "", autoFor: null }] }));
          setEditClose(k);
        }}>+ बंद समय जोड़ें</button>
      </div>
      {closesView.map((c) => {
        const owner = byId.get(c.owner)?.party_code ?? "";
        if (editClose === c.key && !c.autoFor) {
          return (
            <div key={c.key} style={{ borderTop: "1px solid #ddd", marginTop: 12, paddingTop: 12 }}>
              <div className="row2">
                <div><label>बंद समय *</label><TimeField value={c.close} onChange={(v) => upd((s) => ({ ...s, closes: s.closes.map((x) => (x.key === c.key ? { ...x, close: v } : x)) }))} /></div>
                <div><label>फिर चालू</label><TimeField value={c.restart} onChange={(v) => upd((s) => ({ ...s, closes: s.closes.map((x) => (x.key === c.key ? { ...x, restart: v } : x)) }))} /></div>
              </div>
              <label>कारण / टिप्पणी</label>
              <input type="text" placeholder="जैसे बिजली बंद, सफाई और जाँच" value={c.reason} onChange={(ev) => upd((s) => ({ ...s, closes: s.closes.map((x) => (x.key === c.key ? { ...x, reason: ev.target.value } : x)) }))} />
              <div style={{ display: "flex", gap: 10, marginTop: 10 }}>
                <button type="button" style={S.secondary} onClick={async () => {
                  if (c.persistedId) {
                    const { error } = await supabase.from("pulveriser_machine_close_times").delete().eq("id", c.persistedId);
                    if (error) { showToast("हटाया नहीं जा सका: " + error.message, true); return; }
                  }
                  upd((s) => ({ ...s, closes: s.closes.filter((x) => x.key !== c.key) })); setEditClose(null);
                }}>हटाएँ</button>
                <button type="button" style={S.primary} onClick={() => setEditClose(null)}>ठीक है</button>
              </div>
            </div>
          );
        }
        return (
          <div key={c.key} style={{ borderTop: "1px solid #ddd", marginTop: 12, paddingTop: 12, display: "flex", justifyContent: "space-between", gap: 10 }}>
            <div>
              <div style={{ fontWeight: 600, fontSize: 16 }}>{c.close ? `${ddmm(dateFor(c.close))}, ${fmt12(c.close)}` : "समय नहीं भरा"}{c.restart ? ` से ${fmt12(c.restart)}` : " (चालू नहीं हुई)"}</div>
              <div style={S.small}>{c.mins != null ? fmtHM(c.mins) : "—"} · {c.autoFor ? "चेंज ओवर से अपने आप" : c.reason || "कारण नहीं"} · {owner}</div>
            </div>
            {!c.autoFor && <button type="button" style={{ ...S.bigBtn(false), flex: "none", padding: "8px 14px" }} onClick={() => setEditClose(c.key)}>बदलें</button>}
          </div>
        );
      })}
    </div>
  );
  const Nav = ({ next }: { next?: string }) => (
    <div style={{ display: "flex", gap: 10, margin: "14px 0 30px" }}>
      {step > 0 && <button type="button" style={S.secondary} disabled={busy} onClick={() => go(step - 1)}>पीछे</button>}
      {next && <button type="button" style={S.primary} disabled={busy} onClick={() => go(step + 1)}>{busy ? "सहेज रहे हैं…" : next}</button>}
    </div>
  );
  const nextLabel = () => {
    const n = steps[step + 1];
    if (!n) return undefined;
    return n.kind === "end" ? "आगे: शिफ्ट का अंत" : `आगे: ${stepLabel(n)}`;
  };
  // ── screens ───────────────────────────────────────────────────────────────
  const renderStart = () => {
    const c0 = ordered[0];
    const co = st.cos[c0.id];
    return (
      <>
        <h2>शिफ्ट शुरू करें</h2>
        <div style={S.prefill}>
          <div style={{ fontWeight: 700, marginBottom: 4 }}>पहले से भरा है</div>
          <div>आज {machine} पर {ordered.length} उत्पाद: {ordered.map((c, i) => (
            <span key={c.id}>{i > 0 ? ", फिर " : ""}<strong>{c.party_code}</strong> ({c.material_code ?? "—"}{c.planned_production_mt != null ? `, ${c.planned_production_mt} MT` : ""})</span>
          ))}</div>
          <div>मशीन की पिछली स्थिति: <strong>{machinePrev}</strong></div>
        </div>
        {ordered.length > 1 && (
          <div className="field-hint" style={{ marginBottom: 10 }}>
            क्रम गलत है?{" "}
            <button type="button" className="btn btn-ghost" style={{ width: "auto", padding: "2px 10px" }}
              onClick={() => upd((s) => ({ ...s, order: [...s.order.slice(1), s.order[0]] }))}>क्रम बदलें</button>
          </div>
        )}
        <div className="card">
          <label>मीटर की शुरू रीडिंग</label>
          <NumericInput allowDecimal={false} placeholder="जैसे 780" value={st.meterStart} onChange={(ev) => upd((s) => ({ ...s, meterStart: ev.target.value, meterHint: "" }))} />
          {st.meterHint && <div className="field-hint" style={{ color: "#143b52" }}>{st.meterHint}</div>}
          <label style={{ marginTop: 14 }}>{c0.party_code} शुरू करते समय चेंज ओवर माल निकला?</label>
          {YesNo({ value: co.answer, onChange: (v) => setCo(c0.id, { answer: v }) })}
          {co.answer === "yes" && <div style={{ marginTop: 12 }}>{CoFields({ id: c0.id, isFirst: true })}</div>}
        </div>
        {Checks({ id: c0.id, title: "शुरू करने से पहले जाँच" })}
        {Closes()}
        {Nav({ next: nextLabel() })}
      </>
    );
  };
  const renderCo = (id: string) => {
    const idx = st.order.indexOf(id);
    const c = byId.get(id)!; const p = byId.get(st.order[idx - 1])!;
    return (
      <>
        <h2>चेंज ओवर</h2>
        <div style={{ ...S.prefill, display: "flex", alignItems: "center", gap: 16 }}>
          <div style={{ flex: 1 }}>
            <div style={{ fontWeight: 700, marginBottom: 4 }}>पहले से भरा है</div>
            <div style={S.small}>पिछला कोड</div>
            <div style={{ fontSize: 24, fontWeight: 800 }}>{p.party_code}</div>
            <div>बैच {p.material_code ?? "—"}</div>
          </div>
          <div style={{ fontSize: 28 }}>→</div>
          <div style={{ flex: 1 }}>
            <div style={{ height: 22 }} />
            <div style={S.small}>अगला कोड</div>
            <div style={{ fontSize: 24, fontWeight: 800 }}>{c.party_code}</div>
            <div>बैच {c.material_code ?? "—"}</div>
          </div>
        </div>
        <div className="card">{CoFields({ id, isFirst: false })}</div>
        {Checks({ id, title: `${c.party_code} चलाने से पहले जाँच` })}
        {Closes()}
        {Nav({ next: nextLabel() })}
      </>
    );
  };
  const renderProduct = (id: string) => {
    const c = byId.get(id)!; const e = st.entries[id];
    const idx = st.order.indexOf(id);
    const prev = idx > 0 ? st.entries[st.order[idx - 1]] : null;
    const prevName = idx > 0 ? byId.get(st.order[idx - 1])?.party_code : null;
    const v = c.party_code ? vfd[c.party_code] : null;
    const clsR = parseVfdRange(v?.classifier_vfd), fdR = parseVfdRange(v?.feeder_vfd);
    const out = (r: [number, number] | null, s: string) => { const n = num(s); return r && n != null && (n < r[0] || n > r[1]); };
    const plan = planKg(c); const fin = finishedKg(e);
    const short = plan != null && fin > 0 && fin < plan ? plan - fin : 0;
    const rv = reviews[id];
    const co = st.cos[id];
    const Same = ({ val, onUse }: { val: string; onUse: () => void }) => (prev && val.trim()
      ? <button type="button" onClick={onUse} style={{ width: "100%", marginTop: 6, padding: "10px", borderRadius: 8, border: "1px dashed #143b52", background: "#e3edf3", color: "#143b52", fontWeight: 600, cursor: "pointer" }}>{prevName} जैसा ही: {val}</button>
      : null);
    return (
      <>
        <h2>{c.party_code} <span style={{ color: "#6b665c", fontWeight: 500 }}>बैच {c.material_code ?? "—"}</span></h2>
        {rv && (
          <div style={{ padding: "12px 16px", borderRadius: 8, marginBottom: 14, background: "var(--warn-soft)", border: "2px solid var(--warn)" }}>
            <div style={{ fontWeight: 700, color: "var(--warn)" }}>Lab ने यह उत्पाद वापस भेजा है (Not OK)</div>
            <div style={{ fontSize: 13 }}>{rv.remark || "कोई टिप्पणी नहीं"} · {ddmmyyyy(rv.reviewed_at)}</div>
          </div>
        )}
        <div style={{ ...S.prefill, display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", gap: 12 }}>
          <div style={{ gridColumn: "1 / -1", fontWeight: 700 }}>पहले से भरा है</div>
          <div><div style={S.small}>योजना</div><div style={{ fontWeight: 800, fontSize: 18 }}>{c.planned_production_mt != null ? `${c.planned_production_mt} MT` : "—"}</div><div style={S.small}>Production से</div></div>
          <div><div style={S.small}>तेल जारी</div><div style={{ fontWeight: 800, fontSize: 18 }}>{c.oil_issued_kg != null ? `${c.oil_issued_kg} kg` : "—"}</div><div style={S.small}>Stores से{c.oil_supplier ? `, ${c.oil_supplier}` : ""} {ddmmyyyy(c.oil_issued_at)}</div></div>
          <div><div style={S.small}>सल्फर</div><div style={{ fontWeight: 800, fontSize: 18 }}>{[c.sulphur_supplier, c.sulphur_lot_number].filter(Boolean).join(" / ") || "—"}</div><div style={S.small}>Production से{c.sulphur_empty_date ? `, ${ddmmyyyy(c.sulphur_empty_date)}` : ""}</div></div>
          <div><div style={S.small}>चेंज ओवर</div><div style={{ fontWeight: 800, fontSize: 18 }}>{co?.time ? fmt12(co.time) : idx === 0 && co?.answer === "no" ? "नहीं" : "—"}</div><div style={S.small}>{idx > 0 ? `${prevName} के बाद` : machinePrev !== CHANGE_OVER_STOP ? `${machinePrev} के बाद` : "शिफ्ट की शुरुआत"}</div></div>
        </div>
        <div className="card">
          <h3 style={{ marginTop: 0 }}>मशीन सेटिंग</h3>
          <div className="row2">
            <div>
              <label>क्लासिफायर VFD *</label>
              <input type="text" placeholder="यहाँ लिखें" value={e.classifierVfd} onChange={(ev) => setEntry(id, { classifierVfd: ev.target.value })} />
              {v?.classifier_vfd && <div className="field-hint">{c.party_code} का मानक: {v.classifier_vfd}</div>}
              {out(clsR, e.classifierVfd) && <div className="field-hint" style={{ color: "var(--warn)" }}>⚠ मानक से बाहर — जाँच लें।</div>}
            </div>
            <div>
              <label>फीडर VFD</label>
              <input type="text" placeholder="यहाँ लिखें" value={e.feederVfd} onChange={(ev) => setEntry(id, { feederVfd: ev.target.value })} />
              {v?.feeder_vfd && <div className="field-hint">{c.party_code} का मानक: {v.feeder_vfd.replace("-", " से ")}</div>}
              {out(fdR, e.feederVfd) && <div className="field-hint" style={{ color: "var(--warn)" }}>⚠ मानक से बाहर — जाँच लें।</div>}
            </div>
          </div>
          <div className="row2">
            <div>
              <label>ब्लोअर इनलेट वाल्व *</label>
              <input type="text" placeholder="जैसे Full" value={e.blowerIn} onChange={(ev) => setEntry(id, { blowerIn: ev.target.value })} />
              {Same({ val: prev?.blowerIn ?? "", onUse: () => setEntry(id, { blowerIn: prev!.blowerIn }) })}
            </div>
            <div>
              <label>ब्लोअर आउटलेट वाल्व *</label>
              <input type="text" placeholder="जैसे Full" value={e.blowerOut} onChange={(ev) => setEntry(id, { blowerOut: ev.target.value })} />
              {Same({ val: prev?.blowerOut ?? "", onUse: () => setEntry(id, { blowerOut: prev!.blowerOut }) })}
            </div>
          </div>
        </div>
        <div className="card">
          <h3 style={{ marginTop: 0 }}>तैयार माल</h3>
          <label>पैकिंग साइज़</label>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {PACK_SIZES.map((sz) => (
              <button key={sz} type="button" style={{ ...S.bigBtn(!e.packingOther && e.packingSize === sz), minWidth: 80 }}
                onClick={() => setEntry(id, { packingSize: sz, packingOther: false })}>{sz} kg</button>
            ))}
            <button type="button" style={{ ...S.bigBtn(e.packingOther), minWidth: 80 }} onClick={() => setEntry(id, { packingOther: true, packingSize: "" })}>दूसरा</button>
          </div>
          {e.packingOther && <NumericInput allowDecimal min="0" placeholder="kg प्रति बैग" value={e.packingSize} onChange={(ev) => setEntry(id, { packingSize: ev.target.value })} />}
          <div className="row2" style={{ marginTop: 12 }}>
            <div>
              <label>{c.party_code} के बैग</label>
              <NumericInput allowDecimal={false} min="0" placeholder="गिनकर लिखें" value={e.bags} onChange={(ev) => setEntry(id, { bags: ev.target.value })} />
            </div>
            <div>
              <label>खुला माल (kg)</label>
              <NumericInput allowDecimal min="0" placeholder="अगर हो" value={e.looseKg} onChange={(ev) => setEntry(id, { looseKg: ev.target.value })} />
            </div>
          </div>
          <div style={{ marginTop: 6 }}><strong>{kgFmt(fin)} kg</strong>{plan != null ? ` / योजना ${kgFmt(plan)} kg` : ""}</div>
          {plan != null && plan > 0 && (
            <div style={{ height: 10, background: "#e5e1d8", borderRadius: 6, marginTop: 6, overflow: "hidden" }}>
              <div style={{ width: `${Math.min(100, (fin / plan) * 100)}%`, height: "100%", background: ACCENT }} />
            </div>
          )}
          <label style={{ marginTop: 12 }}>नियोजित उत्पादन (बैग)</label>
          <NumericInput allowDecimal={false} min="0" placeholder={plan && sizeOf(e) ? String(Math.round(plan / sizeOf(e))) : "0"} value={e.plannedBags} onChange={(ev) => setEntry(id, { plannedBags: ev.target.value })} />
          {(short > 0 || e.lowReasons.length > 0) && (
            <>
              <label style={{ marginTop: 12 }}>{short > 0 ? `योजना से ${kgFmt(short)} kg कम — कारण` : "कम उत्पादन का कारण"}</label>
              {PULVERISER_LOW_PROD_REASONS.map((r) => (
                <label key={r} style={{ ...S.check, padding: "8px 12px" }}>
                  <input type="checkbox" style={{ width: 18, height: 18 }} checked={e.lowReasons.includes(r)}
                    onChange={(ev) => setEntry(id, { lowReasons: ev.target.checked ? [...e.lowReasons, r] : e.lowReasons.filter((x) => x !== r) })} />
                  {r}
                </label>
              ))}
            </>
          )}
        </div>
        {Closes()}
        {Nav({ next: nextLabel() })}
      </>
    );
  };
  const renderEnd = () => {
    const perProductClose = (id: string) => closesView.filter((c) => c.owner === id).reduce((s, c) => s + (c.mins ?? 0), 0);
    return (
      <>
        <h2>शिफ्ट खत्म करें और QC को भेजें</h2>
        <div className="card">
          <label>मीटर की बंद रीडिंग</label>
          <NumericInput allowDecimal={false} placeholder="जैसे 1350" value={st.meterStop} onChange={(ev) => upd((s) => ({ ...s, meterStop: ev.target.value }))} />
          <div className="field-hint">शुरू रीडिंग: {st.meterStart || "—"}</div>
          {meterUnits != null && meterUnits < 0 && <div className="field-hint" style={{ color: "var(--warn)" }}>⚠ बंद रीडिंग शुरू रीडिंग से कम है।</div>}
          <div style={{ ...S.prefill, marginTop: 12, marginBottom: 0, display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(120px, 1fr))", gap: 10 }}>
            <div><div style={S.small}>मीटर यूनिट</div><div style={{ fontWeight: 800, fontSize: 18 }}>{meterUnits ?? "—"}</div></div>
            <div><div style={S.small}>शिफ्ट के घंटे</div><div style={{ fontWeight: 800, fontSize: 18 }}>{SHIFT_HOURS} घं</div></div>
            <div><div style={S.small}>कुल बंद समय</div><div style={{ fontWeight: 800, fontSize: 18 }}>{fmtHM(totalCloseMin)}</div></div>
            <div><div style={S.small}>बंद समय हटाकर घंटे</div><div style={{ fontWeight: 800, fontSize: 18 }}>{fmtHM(runMin)}</div></div>
          </div>
        </div>
        <div className="card" style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14 }}>
            <thead>
              <tr style={{ borderBottom: "2px solid #1c1c1a" }}>
                <th style={{ textAlign: "left", padding: 8, color: "#6b665c" }}>{machine} · {shift}</th>
                {ordered.map((c) => <th key={c.id} style={{ textAlign: "left", padding: 8 }}>{c.party_code}</th>)}
              </tr>
            </thead>
            <tbody>
              <tr style={{ borderBottom: "1px solid #ddd" }}><td style={{ padding: 8, color: "#6b665c" }}>बैच</td>{ordered.map((c) => <td key={c.id} style={{ padding: 8 }}>{c.material_code ?? "—"}</td>)}</tr>
              <tr style={{ borderBottom: "1px solid #ddd" }}><td style={{ padding: 8, color: "#6b665c" }}>तैयार माल</td>{ordered.map((c) => { const e = st.entries[c.id]; return (
                <td key={c.id} style={{ padding: 8 }}><strong>{kgFmt(finishedKg(e))} kg</strong><div>{e.bags || 0} × {e.packingSize || "—"} kg{num(e.looseKg) ? ` + ${e.looseKg} kg खुला` : ""}</div></td>); })}</tr>
              <tr style={{ borderBottom: "1px solid #ddd" }}><td style={{ padding: 8, color: "#6b665c" }}>योजना से</td>{ordered.map((c) => { const e = st.entries[c.id]; const plan = planKg(c); const fin = finishedKg(e); return (
                <td key={c.id} style={{ padding: 8 }}>{plan == null ? "—" : fin >= plan ? "पूरा" : `${kgFmt(plan - fin)} kg कम${e.lowReasons.length ? ", " + e.lowReasons.map((r) => r.replace(/^.*\((.*)\)$/, "$1")).join(", ") : ""}`}</td>); })}</tr>
              <tr><td style={{ padding: 8, color: "#6b665c" }}>बंद समय</td>{ordered.map((c) => <td key={c.id} style={{ padding: 8 }}>{fmtHM(perProductClose(c.id))}</td>)}</tr>
            </tbody>
          </table>
        </div>
        {ordered.map((c, i) => {
          const co = st.cos[c.id];
          if (i === 0 && co.answer !== "yes") return null;
          const from = i > 0 ? byId.get(st.order[i - 1])?.party_code : co.prevSel === CHANGE_OVER_OTHER ? co.prevOther : co.prevSel;
          return <div key={c.id} style={{ margin: "0 4px 12px" }}>चेंज ओवर {from} से {c.party_code}: <strong>{co.bags || 0} बैग, {kgFmt(changeOverTotalKg(co.bags || 0, co.weight || 0) ?? 0)} kg, {co.time ? fmt12(co.time) : "—"}</strong></div>;
        })}
        <div className="card">
          <label>कार्य विवरण *</label>
          <textarea rows={2} placeholder="शिफ्ट में क्या काम हुआ" value={st.workDetails} onChange={(ev) => upd((s) => ({ ...s, workDetails: ev.target.value }))} />
          <div className="row2" style={{ marginTop: 10 }}>
            <div><label>QC इंचार्ज के लिए नोट (वैकल्पिक)</label><input type="text" placeholder="यहाँ लिखें" value={st.qcNote} onChange={(ev) => upd((s) => ({ ...s, qcNote: ev.target.value }))} /></div>
            <div><label>Stores इंचार्ज के लिए नोट (वैकल्पिक)</label><input type="text" placeholder="यहाँ लिखें" value={st.storesNote} onChange={(ev) => upd((s) => ({ ...s, storesNote: ev.target.value }))} /></div>
          </div>
        </div>
        {Closes()}
        {missing.length > 0 && (
          <div style={{ border: "2px solid #b3261e", borderRadius: 10, padding: "12px 16px", marginBottom: 14 }}>
            <div style={{ color: "#b3261e", fontWeight: 700, marginBottom: 8 }}>भेजने से पहले {missing.length} जानकारी बाकी है</div>
            {missing.map((m) => (
              <div key={m.label} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, padding: "6px 0" }}>
                <div><strong>{stepLabel(steps[m.step])}:</strong> {m.label.replace(/^[^:]*: /, "")}</div>
                <button type="button" style={{ ...S.bigBtn(false), flex: "none", padding: "6px 14px" }} onClick={() => go(m.step)}>भरें</button>
              </div>
            ))}
          </div>
        )}
        <div style={{ display: "flex", gap: 10, margin: "14px 0 30px" }}>
          <button type="button" style={S.secondary} disabled={busy} onClick={() => go(step - 1)}>पीछे</button>
          <button type="button" style={{ ...S.primary, background: missing.length ? "#6b665c" : ACCENT }} disabled={busy} onClick={submit}>{busy ? "भेज रहे हैं…" : "QC को भेजें"}</button>
        </div>
      </>
    );
  };
  return (
    <div>
      <button className="back-link" type="button" onClick={() => onExit(false)}>← सूची पर वापस जाएँ</button>
      <div style={{ background: "#1c1c1a", color: "#fff", borderRadius: "12px 12px 0 0", padding: "16px 20px", display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
        <div>
          <div style={{ fontSize: 22, fontWeight: 800 }}>जॉब {first.job_number ?? "—"} · मशीन {machine || "—"}</div>
          <div style={{ color: "#d6d2c8" }}>{ddmmyyyy(jobDate)} · {shift} शिफ्ट · {profile?.full_name ?? ""}</div>
        </div>
        <div style={{ color: "#d6d2c8", fontSize: 13, alignSelf: "center" }}>{busy ? "सहेज रहे हैं…" : savedAt ? `सहेजा गया ${savedAt}` : "अपने आप सेव हो रहा है"}</div>
      </div>
      <div style={{ background: "#fff", borderBottom: "1px solid #ddd", display: "flex", gap: 4, padding: "10px 8px", overflowX: "auto", marginBottom: 16 }}>
        {steps.map((s, i) => {
          const active = i === step, done = i < step && stepDone(i);
          return (
            <button key={i} type="button" onClick={() => go(i)} style={{ flex: 1, minWidth: 80, border: "none", borderRadius: 8, padding: "8px 4px", cursor: "pointer", background: active ? "#f6e6dc" : "transparent" }}>
              <div style={{ width: 34, height: 34, borderRadius: "50%", margin: "0 auto 4px", display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 700,
                background: active ? ACCENT : done ? "#1c1c1a" : "#fff", color: active || done ? "#fff" : "#1c1c1a", border: active || done ? "none" : "2px solid #6b665c" }}>
                {done ? "✓" : i + 1}
              </div>
              <div style={{ fontSize: 12, fontWeight: active ? 700 : 400, whiteSpace: "nowrap" }}>{stepLabel(s)}</div>
            </button>
          );
        })}
      </div>
      {cur.kind === "start" && renderStart()}
      {cur.kind === "co" && renderCo(cur.id)}
      {cur.kind === "product" && renderProduct(cur.id)}
      {cur.kind === "end" && renderEnd()}
    </div>
  );
}
/** Change-over date: Night shift times after midnight belong to the next day. */
function dateForStatic(t: string, jobDate: string, shift: string): string {
  const m = /^(\d{1,2}):(\d{2})/.exec(t);
  if (!m) return jobDate;
  const mins = Number(m[1]) * 60 + Number(m[2]);
  if (shift !== "Night" || mins >= 12 * 60) return jobDate;
  const d = new Date(jobDate + "T00:00:00"); d.setDate(d.getDate() + 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
