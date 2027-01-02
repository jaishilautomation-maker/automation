"use client";

// =============================================================================
// NutrizinJobCardForm
//   "PROCESS JOB CARD FOR ZINC OXIDE 39.5% SC (NUTRIZIN)"
//
// Template: A20 JOB CARDS FOR AUTOMATION.xlsx — "NUTRIZIN" sheet
//
// The workbook provides two distinct batch variants (843 kg and 808 kg).
// They are NOT proportionally scaled — they carry different quantities.
// The operator selects the batch size and sees the correct Phase A + Phase B
// ingredient tables for that batch.
//
// DB phase keys in product_formula_items.phase (TEXT):
//   'A_843', 'B_843'  — 843 kg batch
//   'A_808', 'B_808'  — 808 kg batch
//
// Template-stated totals:
//   843 kg Phase A: 592.25 kg  ⚠ ingredient sum = 608.48 (discrepancy flagged)
//   843 kg Phase B: 235.33 kg  ✓
//   808 kg Phase A: 567.03 kg  ✓
//   808 kg Phase B: 225.31 kg  ⚠ ingredient sum = 225.32 (discrepancy flagged)
//
// Columns match Excel: Order | Components | Batch no. | Instructions (kgs) |
//                      Added (kgs) | DRUM / BAG NO.
// Water row: DRUM/BAG column shows TDS input.
// ZNO row:   Added (kgs) is editable + auto-filled from bag-weight grid below.
//
// Edit mode: editCardId → UPDATE existing record, no duplicate.
// =============================================================================

import { useEffect, useState, useCallback } from "react";
import { usePathname } from "next/navigation";
import DateField from "@/components/DateField";
import NumericInput from '@/components/NumericInput';
import TimeField from "@/components/TimeField";
import { createClient } from "@/lib/supabase-browser";
import { useToast } from "@/lib/toast-context";
import { useFormDraft, draftKey } from "@/lib/use-form-draft";
import type { Product, ProductFormulaItem, ProductionJobCard } from "@/lib/types";
import { useJobCardLang } from "@/lib/job-card-lang-context";
import { makeJcT } from "@/lib/job-card-translations";
import DynamicIngredientRows, { type ExtraRow } from "@/components/DynamicIngredientRows";
import { parseExtraRows, serialiseExtraRows, extraInstructedTotal, extraAddedTotal } from "@/lib/extra-ingredient-rows";
import { normalizeLot } from "@/lib/job-card/phase-b-calc";
import PhaseWorkflowPanel from "@/components/PhaseWorkflowPanel";
import PhaseWorkflowActions from "@/components/PhaseWorkflowActions";
import type { PhaseBSnapshot } from "@/lib/job-card/phase-b-review";

import { notifyJobCardStage } from "@/lib/notifications/notify-client";
// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

type BatchVariant = 843 | 808;

const BATCH_OPTIONS: BatchVariant[] = [843, 808];

// Template-stated totals — may differ from sum of ingredient values (flagged)
const STATED_TOTALS: Record<string, number> = {
  A_843: 592.25,
  B_843: 235.33,
  A_808: 567.03,
  B_808: 225.31,
};

const DISCREPANCY_THRESHOLD = 0.005;
const ACCENT    = "#1565c0";
const BAG_COUNT = 20;

// JSC code options for order 6 (JSC18)
const JSC7_OPTIONS = ["JSC18", "JSC17"] as const;
type Jsc7Option = (typeof JSC7_OPTIONS)[number];

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface FormulaRow {
  formulaItemId: string;
  orderNo: number;
  phaseKey: string;
  componentName: string;
  jscCode: string | null;
  instructedQty: number;    // stored at exact template value
  addedQty: string;
  rmBatchNo: string;
  drumBagNo: string;
  tds: string;
}

type RowInputMap = Record<string, { addedQty: string; rmBatchNo: string; drumBagNo: string; tds: string }>;

interface DraftShape {
  batchVariant: number;
  customBatchKg: string;
  operatorName: string;
  lotNo: string;
  jobDate: string;
  rowInputs: RowInputMap;
  znoBags843: string[];
  znoAdded843: string;
  znoBags808: string[];
  znoAdded808: string;
  znoEmptyBagWeightKg: string;
  jsc7Selection: string;        // row 6 JSC18: JSC18 | JSC17 | custom
  premixStart: string;
  premixEnd: string;
  beadMillStart: string;
  flowRate: string;
  beadMillEnd: string;
  slurryA: string;
  slurryB: string;
  meterInitial: string;
  meterFinal: string;
  totalScKg: string;
  extraRows: ExtraRow[];
  totalScL: string;
  cpCoolingTower: string;
  cpMechSeal: string;
  cpPipes: string;
  qcZincContent: string;
  qcSuspensibility: string;
  qcDensity: string;
  qcPh: string;
  qcViscosity: string;
  signOperator: string;
  signChemist: string;
  signManager: string;
}

type ExtCard = ProductionJobCard & {
  operator_name: string | null;
  sulphur_bag_weights: { bag_no: number; weight_kg: number | null }[] | null;
  sulphur_added_kg: number | null;
  total_sc_collected_kg: number | null;
  total_sc_collected_l: number | null;
  checkpoint_cooling_tower: string | null;
  checkpoint_mech_seal: string | null;
  checkpoint_pipes: string | null;
  qc_sulphur_content: string | null;
  qc_suspensibility: string | null;
  qc_density: string | null;
  qc_ph: string | null;
  qc_viscosity_sec: string | null;
  sign_operator: string | null;
  sign_chemist: string | null;
  sign_manager: string | null;
  // Stores extra NUTRIZIN fields as JSON
  water_tds_phase_a: string | null;
  // migration 044
  empty_bag_weight_kg: number | null;
  // migration 045
  jsc7_code_selection: string | null;
  meter_reading_initial: number | null;
  meter_reading_final:   number | null;
  // migration 039 (Phase A -> chemist -> Phase B workflow)
  phase_b_calc: PhaseBSnapshot | null;
  limit_exceeded_case: number | null;
  limit_remark: string | null;
};

type ItemRow = {
  formula_item_id: string;
  instructed_qty_kg: number | null;
  added_qty_kg: number | null;
  rm_batch_no: string | null;
  drum_bag_no: string | null;
  remark: string | null;
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function todayISO() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}
/** Return draftDate only when it equals today; otherwise return today's date.
 *  Prevents a stale localStorage draft from showing yesterday's date. */
function freshDate(draftDate: string | undefined | null): string {
  const t = todayISO();
  return draftDate === t ? t : t;
}
function num(s: string) { const n = parseFloat(s); return isNaN(n) ? 0 : n; }
function blankBags() { return Array.from({ length: BAG_COUNT }, () => ""); }

function SectionHeader({ title }: { title: string }) {
  return (
    <div style={{
      background: ACCENT + "12", borderLeft: `4px solid ${ACCENT}`,
      padding: "8px 14px", fontWeight: 700, fontSize: 13,
      color: ACCENT, marginBottom: 12, borderRadius: "0 6px 6px 0",
    }}>
      {title}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Props
// ---------------------------------------------------------------------------

interface Props {
  product: Product;
  factoryId: string;
  userId: string;
  editCardId?: string | null;
  onDone: () => void;
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export default function NutrizinJobCardForm({ product, factoryId, userId, editCardId, onDone }: Props) {
  const { showToast } = useToast();
  const lang = useJobCardLang();
  const t = makeJcT(lang);
  const supabase = createClient();
  const pathname = usePathname();
  const isEdit = !!editCardId;

  const draft = useFormDraft<DraftShape>(
    draftKey(pathname, factoryId, userId, "NUTRIZIN", editCardId ?? "new"),
  );
  const d0 = draft.restored;

  // ── Header ────────────────────────────────────────────────────────────────
  const [batchVariant, setBatchVariant] = useState<BatchVariant>(
    (d0?.batchVariant as BatchVariant) ?? 843,
  );
  // batchIsCustom: true when operator wants to record a custom kg value
  // that doesn't match a standard variant. The formula rows still use
  // batchVariant (843 or 808) since quantities are pre-stored per variant.
  const [batchIsCustom, setBatchIsCustom] = useState<boolean>(false);
  const [customBatchKg, setCustomBatchKg] = useState<string>(d0?.customBatchKg ?? "");
  const [operatorName, setOperatorName] = useState(d0?.operatorName ?? "");
  const [lotNo, setLotNo]               = useState(d0?.lotNo ?? "");
  const [jobDate, setJobDate]           = useState(freshDate(d0?.jobDate));

  // ── All formula rows (all 4 phase keys) ───────────────────────────────────
  const [rows, setRows]                   = useState<FormulaRow[]>([]);
  const [loadingFormula, setLoadingFormula] = useState(true);

  // ── ZNO bags per batch ────────────────────────────────────────────────────
  const [znoBags843, setZnoBags843]     = useState<string[]>(d0?.znoBags843 ?? blankBags());
  const [znoAdded843, setZnoAdded843]   = useState(d0?.znoAdded843 ?? "");
  const [bagMismatch843, setBagMismatch843] = useState(false);

  const [znoBags808, setZnoBags808]     = useState<string[]>(d0?.znoBags808 ?? blankBags());
  const [znoAdded808, setZnoAdded808]   = useState(d0?.znoAdded808 ?? "");
  const [bagMismatch808, setBagMismatch808] = useState(false);
  // Empty bag weight — entered manually by operator after the 20-bag grid.
  const [emptyBagWeightKg, setEmptyBagWeightKg] = useState(d0?.znoEmptyBagWeightKg ?? "");
  // Row 6 — JSC18: JSC18 | JSC17 | custom
  const [jsc7Selection, setJsc7Selection] = useState(d0?.jsc7Selection ?? "");
  const [jsc7IsCustom,  setJsc7IsCustom]  = useState(
    !!d0?.jsc7Selection && !JSC7_OPTIONS.includes(d0.jsc7Selection as Jsc7Option),
  );

  // ── Observations ──────────────────────────────────────────────────────────
  const [premixStart, setPremixStart]     = useState(d0?.premixStart ?? "");
  const [premixEnd, setPremixEnd]         = useState(d0?.premixEnd ?? "");
  const [beadMillStart, setBeadMillStart] = useState(d0?.beadMillStart ?? "");
  const [flowRate, setFlowRate]           = useState(d0?.flowRate ?? "");
  const [beadMillEnd, setBeadMillEnd]     = useState(d0?.beadMillEnd ?? "");
  const [slurryA, setSlurryA]             = useState(d0?.slurryA ?? "");
  const [slurryB, setSlurryB]             = useState(d0?.slurryB ?? "");

  // ── Meter readings ────────────────────────────────────────────────────────
  const [meterInitial, setMeterInitial] = useState(d0?.meterInitial ?? "");
  const [meterFinal, setMeterFinal]     = useState(d0?.meterFinal ?? "");

  // ── Dynamic extra ingredient rows ─────────────────────────────────────────
  const [extraRows, setExtraRows] = useState<ExtraRow[]>(d0?.extraRows ?? []);

  // ── Final / QC / sign-offs ─────────────────────────────────────────────
  const [totalScKg, setTotalScKg] = useState(d0?.totalScKg ?? "");
  const [totalScL, setTotalScL]   = useState(d0?.totalScL ?? "");
  const [cpCoolingTower, setCpCoolingTower] = useState(d0?.cpCoolingTower ?? "");
  const [cpMechSeal, setCpMechSeal]         = useState(d0?.cpMechSeal ?? "");
  const [cpPipes, setCpPipes]               = useState(d0?.cpPipes ?? "");
  const [qcZincContent, setQcZincContent]   = useState(d0?.qcZincContent ?? "");
  const [qcSuspensibility, setQcSuspensibility] = useState(d0?.qcSuspensibility ?? "");
  const [qcDensity, setQcDensity]           = useState(d0?.qcDensity ?? "");
  const [qcPh, setQcPh]                     = useState(d0?.qcPh ?? "");
  const [qcViscosity, setQcViscosity]       = useState(d0?.qcViscosity ?? "");
  const [signOperator, setSignOperator] = useState(d0?.signOperator ?? "");
  const [signChemist, setSignChemist]   = useState(d0?.signChemist ?? "");
  const [signManager, setSignManager]   = useState(d0?.signManager ?? "");

  const [submitting, setSubmitting] = useState(false);

  // ── Phase A -> chemist -> Phase B workflow state (loaded from the card) ───
  // Legacy cards (saved "submitted" before the workflow) keep the old behaviour.
  const [wfStatus, setWfStatus]       = useState<string>("draft");
  const [snapshot, setSnapshot]       = useState<PhaseBSnapshot | null>(null);
  const [limitCase, setLimitCase]     = useState<number | null>(null);
  const [limitRemark, setLimitRemark] = useState("");
  const isLegacy       = wfStatus === "submitted" && !snapshot;
  const phaseBHasQty   = !!snapshot?.outputs && wfStatus !== "draft" && wfStatus !== "phase_a_submitted";
  // Phase B appears once the chemist has calculated it (Case 1 has no quantities).
  const showPhaseB     = isLegacy || (phaseBHasQty && limitCase !== 1);
  // Phase B actuals unlock when the chemist has calculated Phase B (phase_b_ready,
  // rejected_limit_exceeded) OR the operator has already started entering values
  // (phase_b_started), OR for legacy records submitted before the calc workflow.
  const phaseBEditable = wfStatus === "phase_b_started"
    || wfStatus === "phase_b_ready"
    || wfStatus === "rejected_limit_exceeded"
    || isLegacy;

  // ── Derived ───────────────────────────────────────────────────────────────
  const rowsOf = (pk: string) => rows.filter(r => r.phaseKey === pk);
  const bagTotal843 = znoBags843.reduce((s, w) => s + num(w), 0);
  const bagTotal808 = znoBags808.reduce((s, w) => s + num(w), 0);
  // Net weight = gross − (emptyBagWeight × filled bag count)
  const emptyBagWt       = num(emptyBagWeightKg);
  const filledBagCount843 = znoBags843.filter(w => w !== "").length;
  const filledBagCount808 = znoBags808.filter(w => w !== "").length;
  const bagNetTotal843   = Math.max(0, bagTotal843 - emptyBagWt * filledBagCount843);
  const bagNetTotal808   = Math.max(0, bagTotal808 - emptyBagWt * filledBagCount808);

  function sumIngredients(pk: string): number {
    return Math.round(rowsOf(pk).reduce((s, r) => s + r.instructedQty, 0) * 100) / 100;
  }
  function discrepancy(pk: string): number {
    return Math.round((sumIngredients(pk) - (STATED_TOTALS[pk] ?? 0)) * 100) / 100;
  }
  function addedTotal(pk: string): number {
    const sum = rowsOf(pk).reduce((s, r) => {
      // ZNO row uses the dedicated bag total field
      if (r.componentName.toUpperCase() === "ZNO") {
        const added = pk.includes("843") ? znoAdded843 : znoAdded808;
        return s + num(added);
      }
      return s + num(r.addedQty);
    }, 0);
    return Math.round(sum * 100) / 100;
  }

  // ── Meter reading calculation ─────────────────────────────────────────────
  const meterRunningTime: { hours: number; minutes: number } | null = (() => {
    const ini = parseFloat(meterInitial);
    const fin = parseFloat(meterFinal);
    if (isNaN(ini) || isNaN(fin) || meterInitial === "" || meterFinal === "") return null;
    if (fin < ini) return null;
    const diff = fin - ini;
    const hours   = Math.floor(diff / 100);
    const minutes = Math.round(((diff % 100) / 100) * 60);
    return { hours, minutes };
  })();
  const meterNegative =
    meterInitial !== "" && meterFinal !== "" &&
    !isNaN(parseFloat(meterInitial)) && !isNaN(parseFloat(meterFinal)) &&
    parseFloat(meterFinal) < parseFloat(meterInitial);

  // ── Load formula ──────────────────────────────────────────────────────────
  const loadFormula = useCallback(async (savedInputs?: RowInputMap) => {
    setLoadingFormula(true);
    const { data } = await supabase
      .from("product_formula_items")
      .select("*")
      .eq("product_id", product.id)
      .order("phase").order("order_no");

    const defs = (data ?? []) as ProductFormulaItem[];
    setRows(defs.map(d => {
      const saved = savedInputs?.[d.id];
      return {
        formulaItemId: d.id,
        orderNo:       d.order_no,
        phaseKey:      d.phase ?? "",
        componentName: d.component_name,
        jscCode:       d.jsc_code,
        instructedQty: d.instructed_qty_kg,   // stored at exact 2dp template value
        addedQty:      saved?.addedQty  ?? "",
        rmBatchNo:     saved?.rmBatchNo ?? "",
        drumBagNo:     saved?.drumBagNo ?? "",
        tds:           saved?.tds       ?? "",
      };
    }));
    setLoadingFormula(false);
  }, [supabase, product.id]);

  // Initial load
  useEffect(() => {
    if (isEdit && editCardId) {
      (async () => {
        setLoadingFormula(true);
        const [{ data: rawCard }, { data: items }, { data: formulaDefs }] = await Promise.all([
          supabase.from("production_job_cards").select("*").eq("id", editCardId).single(),
          supabase.from("production_job_card_items")
            .select("formula_item_id, instructed_qty_kg, added_qty_kg, rm_batch_no, drum_bag_no, remark")
            .eq("job_card_id", editCardId),
          supabase.from("product_formula_items").select("*")
            .eq("product_id", product.id).order("phase").order("order_no"),
        ]);
        if (!rawCard) { showToast(t("toastLoadFailed"), true); onDone(); return; }
        const card = rawCard as unknown as ExtCard;

        setBatchVariant((card.batch_size_kg === 808 ? 808 : 843) as BatchVariant);
        // If saved batch_size_kg is not one of the standard variants, expose it as a custom value
        if (card.batch_size_kg != null && card.batch_size_kg !== 808 && card.batch_size_kg !== 843) {
          setBatchIsCustom(true);
          setCustomBatchKg(String(card.batch_size_kg));
        }
        setOperatorName(card.operator_name ?? "");
        setLotNo(card.lot_no ?? "");
        setJobDate(card.job_date ?? todayISO());
        setPremixStart(card.premix_start ?? "");
        setPremixEnd(card.premix_end ?? "");
        setBeadMillStart(card.bead_mill_start ?? "");
        setFlowRate(card.flow_rate != null ? String(card.flow_rate) : "");
        setBeadMillEnd(card.bead_mill_end ?? "");
        setSlurryA(card.collected_slurry_phase_a_kg != null ? String(card.collected_slurry_phase_a_kg) : "");
        setSlurryB(card.collected_slurry_phase_b_kg != null ? String(card.collected_slurry_phase_b_kg) : "");

        // Extra fields from JSON in water_tds_phase_a
        try {
          const extra = card.water_tds_phase_a ? JSON.parse(card.water_tds_phase_a) : {};
          const empW = card.empty_bag_weight_kg ?? 0;
          if (Array.isArray(extra.znoBags843)) {
            setZnoBags843(extra.znoBags843);
            const gross   = (extra.znoBags843 as string[]).reduce((s: number, w: string) => s + num(w), 0);
            const filled  = (extra.znoBags843 as string[]).filter((w: string) => w !== "").length;
            const net     = Math.max(0, gross - empW * filled);
            setZnoAdded843(net > 0 ? net.toFixed(2) : "");
          } else {
            setZnoAdded843(extra.znoAdded843 ?? "");
          }
          if (Array.isArray(extra.znoBags808)) {
            setZnoBags808(extra.znoBags808);
            const gross   = (extra.znoBags808 as string[]).reduce((s: number, w: string) => s + num(w), 0);
            const filled  = (extra.znoBags808 as string[]).filter((w: string) => w !== "").length;
            const net     = Math.max(0, gross - empW * filled);
            setZnoAdded808(net > 0 ? net.toFixed(2) : "");
          } else {
            setZnoAdded808(extra.znoAdded808 ?? "");
          }
        } catch { /* ignore */ }
        // Empty bag weight (migration 044)
        setEmptyBagWeightKg(card.empty_bag_weight_kg != null ? String(card.empty_bag_weight_kg) : "");
        // JSC18 row selection (migration 045)
        setJsc7Selection(card.jsc7_code_selection ?? "");
        setJsc7IsCustom(
          !!card.jsc7_code_selection &&
          !JSC7_OPTIONS.includes(card.jsc7_code_selection as Jsc7Option),
        );

        // Meter readings
        setMeterInitial(card.meter_reading_initial != null ? String(card.meter_reading_initial) : "");
        setMeterFinal(card.meter_reading_final   != null ? String(card.meter_reading_final)   : "");

        // Extra dynamic rows
        type NutCardFull = typeof card & { extra_ingredient_rows: unknown };
        setExtraRows(parseExtraRows((card as unknown as NutCardFull).extra_ingredient_rows));

        setTotalScKg(card.total_sc_collected_kg != null ? String(card.total_sc_collected_kg) : "");
        setTotalScL(card.total_sc_collected_l  != null ? String(card.total_sc_collected_l)  : "");
        setCpCoolingTower(card.checkpoint_cooling_tower ?? "");
        setCpMechSeal(card.checkpoint_mech_seal ?? "");
        setCpPipes(card.checkpoint_pipes ?? "");
        setQcZincContent(card.qc_sulphur_content ?? "");
        setQcSuspensibility(card.qc_suspensibility ?? "");
        setQcDensity(card.qc_density ?? "");
        setQcPh(card.qc_ph ?? "");
        setQcViscosity(card.qc_viscosity_sec ?? "");
        setSignOperator(card.sign_operator ?? "");
        setSignChemist(card.sign_chemist ?? "");
        setSignManager(card.sign_manager ?? "");

        // Workflow state
        setWfStatus(card.status);
        setSnapshot(card.phase_b_calc ?? null);
        setLimitCase(card.limit_exceeded_case ?? null);
        setLimitRemark(card.limit_remark ?? "");

        const itemMap: Record<string, ItemRow> = {};
        for (const it of (items ?? []) as ItemRow[]) itemMap[it.formula_item_id] = it;

        setRows(((formulaDefs ?? []) as ProductFormulaItem[]).map(d => {
          const it = itemMap[d.id];
          return {
            formulaItemId: d.id,
            orderNo:       d.order_no,
            phaseKey:      d.phase ?? "",
            componentName: d.component_name,
            jscCode:       d.jsc_code,
            // Phase B: the chemist's stored quantity (full precision, shown at 2 dp).
            instructedQty: (d.phase ?? "").toUpperCase().startsWith("B") && card.phase_b_calc && it?.instructed_qty_kg != null
              ? Number(it.instructed_qty_kg)
              : d.instructed_qty_kg,
            addedQty:      it?.added_qty_kg != null ? String(it.added_qty_kg) : "",
            rmBatchNo:     it?.rm_batch_no  ?? "",
            drumBagNo:     it?.drum_bag_no  ?? "",
            tds:           it?.remark       ?? "",
          };
        }));
        setLoadingFormula(false);
      })();
    } else {
      loadFormula(d0?.rowInputs);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Draft autosave
  const draftSave = draft.save;
  useEffect(() => {
    if (isEdit) return;
    const rowInputs: RowInputMap = {};
    rows.forEach(r => { rowInputs[r.formulaItemId] = { addedQty: r.addedQty, rmBatchNo: r.rmBatchNo, drumBagNo: r.drumBagNo, tds: r.tds }; });
    draftSave({
      batchVariant, customBatchKg, operatorName, lotNo, jobDate, rowInputs,
      znoBags843, znoAdded843, znoBags808, znoAdded808, znoEmptyBagWeightKg: emptyBagWeightKg,
      jsc7Selection,
      premixStart, premixEnd, beadMillStart, flowRate, beadMillEnd,
      slurryA, slurryB, meterInitial, meterFinal, extraRows,
      totalScKg, totalScL,
      cpCoolingTower, cpMechSeal, cpPipes,
      qcZincContent, qcSuspensibility, qcDensity, qcPh, qcViscosity,
      signOperator, signChemist, signManager,
    });
  }, [batchVariant, customBatchKg, operatorName, lotNo, jobDate, rows,
      znoBags843, znoAdded843, znoBags808, znoAdded808, emptyBagWeightKg, jsc7Selection,
      premixStart, premixEnd, beadMillStart, flowRate, beadMillEnd,
      slurryA, slurryB, meterInitial, meterFinal, extraRows,
      totalScKg, totalScL,
      cpCoolingTower, cpMechSeal, cpPipes,
      qcZincContent, qcSuspensibility, qcDensity, qcPh, qcViscosity,
      signOperator, signChemist, signManager, draftSave, isEdit]);

  // ── Row updater ───────────────────────────────────────────────────────────
  type RowField = "addedQty" | "rmBatchNo" | "drumBagNo" | "tds";
  const updateRow = (id: string, field: RowField, val: string) =>
    setRows(prev => prev.map(r => r.formulaItemId === id ? { ...r, [field]: val } : r));

  // ── Bag helpers ───────────────────────────────────────────────────────────
  function updateBag843(idx: number, val: string) {
    setZnoBags843(prev => {
      const next = [...prev]; next[idx] = val;
      const gross  = next.reduce((s, w) => s + num(w), 0);
      const filled = next.filter(w => w !== "").length;
      const net    = Math.max(0, gross - num(emptyBagWeightKg) * filled);
      setZnoAdded843(net > 0 ? net.toFixed(2) : "");
      setBagMismatch843(false); return next;
    });
  }
  function updateBag808(idx: number, val: string) {
    setZnoBags808(prev => {
      const next = [...prev]; next[idx] = val;
      const gross  = next.reduce((s, w) => s + num(w), 0);
      const filled = next.filter(w => w !== "").length;
      const net    = Math.max(0, gross - num(emptyBagWeightKg) * filled);
      setZnoAdded808(net > 0 ? net.toFixed(2) : "");
      setBagMismatch808(false); return next;
    });
  }

  // Re-sync both net Added values whenever emptyBagWeightKg changes independently.
  useEffect(() => {
    const empW = num(emptyBagWeightKg);
    const gross843  = znoBags843.reduce((s, w) => s + num(w), 0);
    const filled843 = znoBags843.filter(w => w !== "").length;
    const net843    = Math.max(0, gross843 - empW * filled843);
    setZnoAdded843(net843 > 0 ? net843.toFixed(2) : "");
    const gross808  = znoBags808.reduce((s, w) => s + num(w), 0);
    const filled808 = znoBags808.filter(w => w !== "").length;
    const net808    = Math.max(0, gross808 - empW * filled808);
    setZnoAdded808(net808 > 0 ? net808.toFixed(2) : "");
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [emptyBagWeightKg]);

  // ── Validation ────────────────────────────────────────────────────────────
  function validate(): string | null {
    if (!normalizeLot(lotNo)) return t("valLotRequired");
    if (batchVariant === 843 && bagMismatch843) return t("valZno843Mismatch");
    if (batchVariant === 808 && bagMismatch808) return t("valZno808Mismatch");
    return null;
  }

  /** Extra checks before Phase A goes to the chemist. */
  function validateForChemist(): string | null {
    const base = validate();
    if (base) return base;
    if (!(parseFloat(slurryA) > 0)) {
      return lang === "hi"
        ? "केमिस्ट को भेजने से पहले 'Collected slurry Phase A (kg)' भरें।"
        : "Enter the collected Phase A slurry (kg) before submitting to the chemist.";
    }
    return null;
  }

  // ── Save ──────────────────────────────────────────────────────────────────
  // statusVal: status to move to, or null to keep the current one.
  //   new card : "draft" | "phase_a_submitted"
  //   edit     : null | "phase_b_started" | "submitted"  (rules: DB trigger)
  const handleSave = async (statusVal: string | null) => {
    const nextStatus = isEdit ? (statusVal ?? wfStatus) : (statusVal ?? "draft");
    const err = nextStatus === "phase_a_submitted" ? validateForChemist() : validate();
    if (err) { showToast(err, true); return; }
    setSubmitting(true);
    try {
      // ZNO bags for the active variant go into sulphur_bag_weights
      const activeBags = batchVariant === 843 ? znoBags843 : znoBags808;
      const znoBagJson = activeBags.map((w, i) => ({
        bag_no: i + 1, weight_kg: w !== "" ? parseFloat(w) : null,
      }));
      const activeZnoAdded = batchVariant === 843 ? znoAdded843 : znoAdded808;

      // All bag data serialised into water_tds_phase_a for completeness
      const extraJson = JSON.stringify({
        znoBags843, znoAdded843, znoBags808, znoAdded808,
      });

      const cardPayload = {
        factory_id:                  factoryId,
        product_id:                  product.id,
        lot_no:                      normalizeLot(lotNo),
        job_date:                    jobDate,
        operator_id:                 userId,
        batch_size_kg:               batchIsCustom && customBatchKg ? parseFloat(customBatchKg) : batchVariant,
        operator_name:               operatorName.trim() || null,
        premix_start:                premixStart   || null,
        premix_end:                  premixEnd     || null,
        bead_mill_start:             beadMillStart || null,
        bead_mill_end:               beadMillEnd   || null,
        flow_rate:                   flowRate ? parseFloat(flowRate) : null,
        collected_slurry_phase_a_kg: slurryA ? parseFloat(slurryA) : null,
        collected_slurry_phase_b_kg: slurryB ? parseFloat(slurryB) : null,
        sulphur_bag_weights:         znoBagJson,
        sulphur_added_kg:            activeZnoAdded ? parseFloat(activeZnoAdded) : null,
        empty_bag_weight_kg:         emptyBagWeightKg ? parseFloat(emptyBagWeightKg) : null,
        jsc7_code_selection:         jsc7Selection || null,
        water_tds_phase_a:           extraJson,
        total_sc_collected_kg:       totalScKg ? parseFloat(totalScKg) : null,
        total_sc_collected_l:        totalScL  ? parseFloat(totalScL)  : null,
        checkpoint_cooling_tower:    cpCoolingTower || null,
        checkpoint_mech_seal:        cpMechSeal     || null,
        checkpoint_pipes:            cpPipes        || null,
        qc_sulphur_content:          qcZincContent  || null,
        qc_suspensibility:           qcSuspensibility || null,
        qc_density:                  qcDensity      || null,
        qc_ph:                       qcPh           || null,
        qc_viscosity_sec:            qcViscosity    || null,
        sign_operator:               signOperator   || null,
        sign_chemist:                signChemist    || null,
        sign_manager:                signManager    || null,
        meter_reading_initial:       meterInitial ? parseFloat(meterInitial) : null,
        meter_reading_final:         meterFinal   ? parseFloat(meterFinal)   : null,
        extra_ingredient_rows:       serialiseExtraRows(extraRows),
        status:                      nextStatus,
      };

      // Only save formula rows for the active batch variant
      const pk_a = `A_${batchVariant}`;
      const pk_b = `B_${batchVariant}`;
      const activeRows = rows.filter(r => r.phaseKey === pk_a || r.phaseKey === pk_b);

      let cardId: string;

      if (isEdit && editCardId) {
        const { data, error } = await supabase
          .from("production_job_cards").update(cardPayload)
          .eq("id", editCardId).select("id").single();
        if (error || !data) { showToast(t("toastUpdateFailed") + (error?.message ?? t("toastUnknown")), true); return; }
        cardId = editCardId;
        // ZNO's Added value is the net bag total (znoAdded843/808), not r.addedQty.
        const addedQtyFor = (r: typeof activeRows[number]): string | null =>
          r.componentName.toUpperCase() === "ZNO"
            ? (activeZnoAdded || null)
            : (r.addedQty || null);
        for (const r of activeRows) {
          if (r.phaseKey === pk_b) {
            // Phase B: the instructed quantity belongs to the chemist; the operator's
            // save never writes it (the DB would also reject it once calculated).
            const actuals = {
              added_qty_kg: r.addedQty ? parseFloat(r.addedQty) : null,
              rm_batch_no:  r.rmBatchNo || null,
              drum_bag_no:  r.drumBagNo || null,
              remark:       r.tds || null,
            };
            const { data: upd } = await supabase.from("production_job_card_items")
              .update(actuals).eq("job_card_id", cardId).eq("formula_item_id", r.formulaItemId)
              .select("formula_item_id");
            if (!upd || upd.length === 0) {
              await supabase.from("production_job_card_items").insert({
                job_card_id: cardId, formula_item_id: r.formulaItemId,
                instructed_qty_kg: r.instructedQty, ...actuals,
              });
            }
            continue;
          }
          const aq = addedQtyFor(r);
          await supabase.from("production_job_card_items").upsert({
            job_card_id: cardId, formula_item_id: r.formulaItemId,
            instructed_qty_kg: r.instructedQty,
            added_qty_kg: aq != null && aq !== "" ? parseFloat(aq) : null,
            rm_batch_no: r.rmBatchNo || null,
            drum_bag_no: r.drumBagNo || null,
            remark: r.tds || null,
          }, { onConflict: "job_card_id,formula_item_id" });
        }
      } else {
        const { data, error } = await supabase
          .from("production_job_cards").insert(cardPayload).select("id").single();
        if (error || !data) { showToast(t("toastSaveFailed") + (error?.message ?? t("toastUnknown")), true); return; }
        cardId = data.id;
        if (activeRows.length > 0) {
          const { error: itemErr } = await supabase.from("production_job_card_items").insert(
            activeRows.map(r => {
              const aq = r.componentName.toUpperCase() === "ZNO"
                ? (activeZnoAdded || null)
                : (r.addedQty || null);
              return {
                job_card_id: cardId, formula_item_id: r.formulaItemId,
                instructed_qty_kg: r.instructedQty,
                added_qty_kg: aq != null && aq !== "" ? parseFloat(aq) : null,
                rm_batch_no: r.rmBatchNo || null,
                drum_bag_no: r.drumBagNo || null,
                remark: r.tds || null,
              };
            })
          );
          if (itemErr) { showToast(t("toastItemsFailed") + itemErr.message, true); return; }
        }
        draft.clear();
      }

      const workflowToast = () => {
        if (nextStatus === "draft") return lang === "hi" ? "ड्राफ्ट सेव हुआ ✓" : "Draft saved ✓";
        if (nextStatus === "phase_a_submitted" && (!isEdit || wfStatus !== "phase_a_submitted"))
          return lang === "hi" ? "फेज़ A केमिस्ट को भेज दिया गया ✓" : "Phase A sent to the chemist ✓";
        if (nextStatus === "phase_b_started" && wfStatus !== "phase_b_started")
          return lang === "hi" ? "फेज़ B शुरू हुआ ✓" : "Phase B started ✓";
        if (nextStatus === "submitted") return t("toastSubmitted");
        return t("toastUpdated");
      };
      if (cardId) void notifyJobCardStage(cardId);
      showToast(workflowToast());
      onDone();
    } catch (e: unknown) {
      showToast(t("toastNetworkError") + (e instanceof Error ? e.message : String(e)), true);
    } finally { setSubmitting(false); }
  };

  // ---------------------------------------------------------------------------
  // Submit Phase B in one step
  // ---------------------------------------------------------------------------
  // Validates, saves Phase B actuals (phase_b_started), then immediately
  // advances to submitted — satisfying the DB trigger's required transitions
  // phase_b_ready → phase_b_started → submitted in a single operator action.
  const handleSubmitPhaseB = async () => {
    if (submitting) return;             // prevent double-click
    const err = validate();
    if (err) { showToast(err, true); return; }
    setSubmitting(true);
    try {
      if (!isEdit || !editCardId) return;

      const activeBags = batchVariant === 843 ? znoBags843 : znoBags808;
      const znoBagJson = activeBags.map((w, i) => ({
        bag_no: i + 1, weight_kg: w !== "" ? parseFloat(w) : null,
      }));
      const activeZnoAdded = batchVariant === 843 ? znoAdded843 : znoAdded808;
      const extraJson = JSON.stringify({ znoBags843, znoAdded843, znoBags808, znoAdded808 });

      const actuals = {
        collected_slurry_phase_b_kg: slurryB ? parseFloat(slurryB) : null,
        sulphur_bag_weights:         znoBagJson,
        sulphur_added_kg:            activeZnoAdded ? parseFloat(activeZnoAdded) : null,
        empty_bag_weight_kg:         emptyBagWeightKg ? parseFloat(emptyBagWeightKg) : null,
        jsc7_code_selection:         jsc7Selection || null,
        water_tds_phase_a:           extraJson,
        total_sc_collected_kg:       totalScKg ? parseFloat(totalScKg) : null,
        total_sc_collected_l:        totalScL  ? parseFloat(totalScL)  : null,
        checkpoint_cooling_tower:    cpCoolingTower || null,
        checkpoint_mech_seal:        cpMechSeal     || null,
        checkpoint_pipes:            cpPipes        || null,
        qc_sulphur_content:          qcZincContent  || null,
        qc_suspensibility:           qcSuspensibility || null,
        qc_density:                  qcDensity      || null,
        qc_ph:                       qcPh           || null,
        qc_viscosity_sec:            qcViscosity    || null,
        sign_operator:               signOperator   || null,
        sign_chemist:                signChemist    || null,
        sign_manager:                signManager    || null,
        meter_reading_initial:       meterInitial ? parseFloat(meterInitial) : null,
        meter_reading_final:         meterFinal   ? parseFloat(meterFinal)   : null,
        extra_ingredient_rows:       serialiseExtraRows(extraRows),
      };

      // Step 1: save actuals + transition to phase_b_started
      const { error: err1 } = await supabase
        .from("production_job_cards")
        .update({ ...actuals, status: "phase_b_started" })
        .eq("id", editCardId);
      if (err1) { showToast(t("toastUpdateFailed") + err1.message, true); return; }

      // Save Phase B item actuals
      const pk_b = `B_${batchVariant}`;
      for (const r of rows.filter(ro => ro.phaseKey === pk_b)) {
        const itemActuals = {
          added_qty_kg: r.addedQty ? parseFloat(r.addedQty) : null,
          rm_batch_no:  r.rmBatchNo || null,
          drum_bag_no:  r.drumBagNo || null,
          remark:       r.tds       || null,
        };
        const { data: upd } = await supabase.from("production_job_card_items")
          .update(itemActuals).eq("job_card_id", editCardId).eq("formula_item_id", r.formulaItemId)
          .select("formula_item_id");
        if (!upd || upd.length === 0) {
          await supabase.from("production_job_card_items").insert({
            job_card_id: editCardId, formula_item_id: r.formulaItemId,
            instructed_qty_kg: r.instructedQty, ...itemActuals,
          });
        }
      }

      // Step 2: advance to submitted
      const { error: err2 } = await supabase
        .from("production_job_cards")
        .update({ status: "submitted" })
        .eq("id", editCardId);
      if (err2) { showToast(t("toastUpdateFailed") + err2.message, true); return; }
      void notifyJobCardStage(editCardId);

      showToast(lang === "hi"
        ? "फेज़ B सबमिट हुआ ✓ — केमिस्ट को भेजा गया"
        : "Phase B submitted to the chemist ✓");
      onDone();
    } catch (e: unknown) {
      showToast(t("toastNetworkError") + (e instanceof Error ? e.message : String(e)), true);
    } finally {
      setSubmitting(false);
    }
  };

  // ---------------------------------------------------------------------------
  // Phase table renderer
  // ---------------------------------------------------------------------------
  const thS: React.CSSProperties = {
    padding: "6px 10px", textAlign: "left", fontWeight: 600,
    color: "var(--ink-soft)", whiteSpace: "nowrap", background: ACCENT + "10",
  };
  const tdS: React.CSSProperties = { padding: "5px 10px" };

  function renderPhaseTable(phaseKey: string, znoAdded: string, setZnoAdded: React.Dispatch<React.SetStateAction<string>>, mismatch: boolean, setMismatch: React.Dispatch<React.SetStateAction<boolean>>) {
    const groupRows = rowsOf(phaseKey);
    const stated = STATED_TOTALS[phaseKey] ?? 0;
    const sumIngr = sumIngredients(phaseKey);
    const diff = Math.round((sumIngr - stated) * 100) / 100;
    const isPhaseA = phaseKey.startsWith("A");
    // Workflow Phase B: quantities come from the chemist, not the template, so the
    // template-total discrepancy banner no longer applies.
    const wfB = !isPhaseA && !isLegacy;
    const hasMismatch = !wfB && Math.abs(diff) >= DISCREPANCY_THRESHOLD;
    const addedTotalVal = addedTotal(phaseKey);

    if (loadingFormula) return <div className="empty">{t("loading")}</div>;
    if (groupRows.length === 0) return (
      <div className="field-hint" style={{ color: "var(--warn)" }}>
        No formula items found for {phaseKey}. Run migration 014.
      </div>
    );

    return (
      <>
        {hasMismatch && (
          <div style={{
            marginBottom: 10, padding: "10px 14px", borderRadius: 8,
            background: "#fff8e1", border: "1px solid #f9a825",
            fontSize: 13, color: "#e65100",
          }}>
            ⚠ <b>{t("discrepancyLabel")}</b> {t("discrepancyText")} {sumIngr.toFixed(2)} kg,
            {t("discrepancyStated")} {stated.toFixed(2)} kg
            ({diff > 0 ? "+" : ""}{diff.toFixed(2)} kg).
            {t("discrepancyNote")}
          </div>
        )}
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
            <thead>
              <tr style={{ borderBottom: `2px solid ${ACCENT}40` }}>
                <th style={thS}>Order</th>
                <th style={thS}>Components</th>
                <th style={thS}>Batch no.</th>
                <th style={{ ...thS, textAlign: "right" }}>Instructions (kgs)</th>
                <th style={{ ...thS, textAlign: "right" }}>Added (kgs)</th>
                <th style={thS}>DRUM / BAG NO.</th>
              </tr>
            </thead>
            <tbody>
              {groupRows.map(r => {
                const isZno   = r.componentName.toUpperCase() === "ZNO";
                const isWater = r.componentName.toLowerCase() === "water";
                const isJsc7  = r.orderNo === 6 && isPhaseA;
                return (
                  <tr key={r.formulaItemId}
                    style={{ borderBottom: "1px solid var(--line)", background: isZno ? "#e3f2fd" : undefined }}>
                    <td style={tdS}>{r.orderNo}</td>
                    <td style={{ ...tdS, fontWeight: 600 }}>
                      {isJsc7 ? (
                        <span style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                          <select
                            value={jsc7IsCustom ? "__other__" : jsc7Selection}
                            onChange={e => {
                              if (e.target.value === "__other__") { setJsc7IsCustom(true); setJsc7Selection(""); }
                              else { setJsc7IsCustom(false); setJsc7Selection(e.target.value); }
                            }}
                            style={{ fontSize: 13, padding: "3px 6px", borderRadius: 4, border: "1px solid var(--line)" }}>
                            <option value="">{t("selectOption")}</option>
                            {JSC7_OPTIONS.map(o => <option key={o} value={o}>{o}</option>)}
                            <option value="__other__">{lang === "hi" ? "अन्य…" : "Other…"}</option>
                          </select>
                          {jsc7IsCustom && (
                            <input type="text" autoFocus
                              placeholder={lang === "hi" ? "JSC कोड दर्ज करें" : "Enter JSC code"}
                              value={jsc7Selection} onChange={e => setJsc7Selection(e.target.value)}
                              style={{ fontSize: 13, padding: "3px 6px", borderRadius: 4, width: 110,
                                border: !jsc7Selection ? "2px solid var(--warn)" : "1px solid var(--line)" }} />
                          )}
                        </span>
                      ) : (
                        r.componentName
                      )}
                    </td>
                    <td style={{ ...tdS, padding: "4px 6px" }}>
                      <input type="text" placeholder={t("colBatchNoLower")} value={r.rmBatchNo}
                        onChange={e => updateRow(r.formulaItemId, "rmBatchNo", e.target.value)}
                        style={{ width: 90 }} />
                    </td>
                    <td style={{ ...tdS, textAlign: "right", fontWeight: 700, color: ACCENT }}>
                      {r.instructedQty.toFixed(3)}
                    </td>
                    <td style={{ ...tdS, padding: "4px 6px", textAlign: "right" }}>
                      {isZno ? (
                        <NumericInput allowDecimal={true}
                          placeholder={r.instructedQty.toFixed(3)}
                          value={znoAdded}
                          onChange={e => {
                            setZnoAdded(e.target.value);
                            const bagNet = phaseKey.includes("843") ? bagNetTotal843 : bagNetTotal808;
                            setMismatch(e.target.value !== "" && Math.abs(num(e.target.value) - bagNet) > 0.01 && bagNet > 0);
                          }}
                          style={{ width: 90, textAlign: "right",
                            borderColor: mismatch ? "var(--warn)" : undefined }} />
                      ) : (
                        <NumericInput allowDecimal={true}
                          placeholder={r.instructedQty.toFixed(3)}
                          value={r.addedQty}
                          onChange={e => updateRow(r.formulaItemId, "addedQty", e.target.value)}
                          style={{ width: 90, textAlign: "right" }} />
                      )}
                    </td>
                    <td style={{ ...tdS, padding: "4px 6px" }}>
                      {isZno ? (
                        <input type="text" placeholder={t("placeholderDrumBag")} value={r.drumBagNo}
                          onChange={e => updateRow(r.formulaItemId, "drumBagNo", e.target.value)}
                          style={{ width: 90 }} />
                      ) : isWater ? (
                        <input type="text" placeholder={t("placeholderTds")} value={r.tds}
                          onChange={e => updateRow(r.formulaItemId, "tds", e.target.value)}
                          style={{ width: 80 }} />
                      ) : (
                        <input type="text" placeholder={t("placeholderDrumBag")} value={r.drumBagNo}
                          onChange={e => updateRow(r.formulaItemId, "drumBagNo", e.target.value)}
                          style={{ width: 90 }} />
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr style={{ background: ACCENT + "08", fontWeight: 700, fontSize: 13 }}>
                <td colSpan={2} style={{ padding: "6px 10px" }}>
                  {isPhaseA ? t("totalPHASEA") : t("totalPHASEB")}
                  {hasMismatch && (
                    <span style={{ marginLeft: 8, fontSize: 11, color: "#e65100" }}>
                      ⚠ ingredient sum = {sumIngr.toFixed(2)}
                    </span>
                  )}
                </td>
                <td style={{ padding: "6px 10px" }} />
                <td style={{ padding: "6px 10px", textAlign: "right", color: ACCENT }}>
                  {wfB ? sumIngr.toFixed(2) : stated.toFixed(2)}
                </td>
                <td style={{ padding: "6px 10px", textAlign: "right" }}>
                  {(addedTotalVal + extraAddedTotal(extraRows, phaseKey)) > 0
                    ? (addedTotalVal + extraAddedTotal(extraRows, phaseKey)).toFixed(2)
                    : "—"}
                </td>
                <td style={{ padding: "6px 10px" }} />
              </tr>
            </tfoot>
          </table>
        </div>
        <DynamicIngredientRows
          rows={extraRows.filter(r => r.phase === phaseKey)}
          onChange={updated => setExtraRows([
            ...extraRows.filter(r => r.phase !== phaseKey),
            ...updated,
          ])}
          phase={phaseKey}
          accent={ACCENT}
          lang={lang}
        />
      </>
    );
  }

  // ── ZNO bag grid renderer ─────────────────────────────────────────────────
  function renderBagGrid(
    bags: string[],
    updateFn: (idx: number, val: string) => void,
    znoAdded: string,
    bagGross: number,
    bagNet: number,
    filledCount: number,
    mismatch: boolean,
  ) {
    return (
      <div className="card">
        <SectionHeader title={t("secZnoBagDetails")} />
        <div className="field-hint" style={{ marginBottom: 12 }}>
          Enter weight per bag. Total auto-fills the Added (kgs) field in the ZNO row above.
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
          {[0, 10].map(offset => (
            <table key={offset} style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
              <thead>
                <tr style={{ background: ACCENT + "10" }}>
                  <th style={thS}>Bag No.</th>
                  <th style={{ ...thS, textAlign: "right" }}>Weight (kg)</th>
                </tr>
              </thead>
              <tbody>
                {Array.from({ length: 10 }, (_, i) => offset + i).map(i => (
                  <tr key={i} style={{ borderBottom: "1px solid var(--line)" }}>
                    <td style={tdS}>{i + 1}</td>
                    <td style={{ ...tdS, padding: "3px 6px" }}>
                      <NumericInput allowDecimal={true} placeholder="—" value={bags[i]}
                        onChange={e => updateFn(i, e.target.value)}
                        style={{ width: "100%", textAlign: "right" }} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ))}
        </div>
        <div style={{
          marginTop: 14, padding: "10px 14px", background: ACCENT + "08",
          borderRadius: 8, display: "flex", gap: 24, flexWrap: "wrap", alignItems: "center",
        }}>
          <div style={{ fontSize: 13 }}>
            <span style={{ color: "var(--ink-soft)" }}>Gross bag total:</span>{" "}
            <b style={{ color: "var(--ink-soft)" }}>{bagGross.toFixed(2)} kg</b>
          </div>
          {emptyBagWt > 0 && filledCount > 0 && (
            <div style={{ fontSize: 13 }}>
              <span style={{ color: "var(--ink-soft)" }}>Less empty bags:</span>{" "}
              <b style={{ color: "var(--ink-soft)" }}>−{(emptyBagWt * filledCount).toFixed(2)} kg ({filledCount} × {emptyBagWt.toFixed(4)} kg)</b>
            </div>
          )}
          <div style={{ fontSize: 13 }}>
            <span style={{ color: "var(--ink-soft)" }}>Net bag total:</span>{" "}
            <b style={{ color: ACCENT }}>{bagNet.toFixed(2)} kg</b>
          </div>
          <div style={{ fontSize: 13, color: "var(--ink-soft)" }}>
            ↑ Auto-fills ZNO Added (kgs) in the table above
          </div>
        </div>
        {mismatch && (
          <div style={{
            marginTop: 10, padding: "10px 14px", borderRadius: 8,
            background: "var(--warn-soft)", border: "1px solid var(--warn)",
            fontSize: 13, color: "var(--warn)", fontWeight: 600,
          }}>
            ⚠ ZNO Added ({znoAdded} kg) differs from net bag total ({bagNet.toFixed(2)} kg).
            Reconcile before saving.
          </div>
        )}
      </div>
    );
  }

  // ── Render ────────────────────────────────────────────────────────────────
  const pk_a = `A_${batchVariant}` as const;
  const pk_b = `B_${batchVariant}` as const;
  const is843 = batchVariant === 843;
  const znoBagsActive    = is843 ? znoBags843   : znoBags808;
  const znoAddedActive   = is843 ? znoAdded843  : znoAdded808;
  const updateBagActive  = is843 ? updateBag843 : updateBag808;
  const bagTotalActive   = is843 ? bagTotal843  : bagTotal808;
  const bagNetActive     = is843 ? bagNetTotal843 : bagNetTotal808;
  const filledBagActive  = is843 ? filledBagCount843 : filledBagCount808;
  const bagMismatchActive = is843 ? bagMismatch843 : bagMismatch808;

  return (
    <>
      <button type="button" className="back-link" onClick={onDone}>{t("backLink")}</button>

      {/* Banner */}
      <div style={{ background: ACCENT, color: "#fff", padding: "16px 20px", borderRadius: 10, marginBottom: 16 }}>
        <div style={{ fontSize: 11, fontWeight: 600, letterSpacing: "0.8px", opacity: 0.8, marginBottom: 2 }}>
          {t("companyName")}
        </div>
        <div style={{ fontSize: 16, fontWeight: 800, lineHeight: 1.3 }}>
          PROCESS JOB CARD FOR ZINC OXIDE 39.5% SC (NUTRIZIN)
        </div>
        {isEdit && <div style={{ fontSize: 12, marginTop: 4, opacity: 0.85 }}>{t("editingBanner")}</div>}
      </div>

      {/* ── 0. WORKFLOW STATUS (Phase A -> chemist -> Phase B) ─────────────── */}
      {!isLegacy && (
        <PhaseWorkflowPanel
          jobCardId={editCardId ?? null}
          status={wfStatus}
          snapshot={snapshot}
          limitCase={limitCase}
          limitRemark={limitRemark}
          onRemarkSaved={r => setLimitRemark(r)}
          activeIngredient="Zinc"
          accent={ACCENT}
        />
      )}

      {/* ── 1. HEADER ─────────────────────────────────────────────────────── */}
      <div className="card">
        <SectionHeader title={t("secJobCardHeader")} />
        <div className="row2">
          <div>
            <label>{t("operatorName")}</label>
            <input type="text" placeholder={t("placeholderName")} value={operatorName}
              onChange={e => setOperatorName(e.target.value)} />
          </div>
          <div>
            <label>{t("batchSizeKg")}</label>
            <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 6 }}>
              <select
                value={batchIsCustom ? "__custom__" : String(batchVariant)}
                onChange={e => {
                  if (isEdit) return;
                  if (e.target.value === "__custom__") {
                    setBatchIsCustom(true);
                  } else {
                    setBatchIsCustom(false);
                    setCustomBatchKg("");
                    setBatchVariant(Number(e.target.value) as BatchVariant);
                  }
                }}
                disabled={isEdit}
                style={{
                  fontSize: 14, fontWeight: 700,
                  padding: "8px 12px", borderRadius: 8,
                  border: `2px solid ${ACCENT}`,
                  background: "#fff", color: ACCENT,
                  cursor: isEdit ? "not-allowed" : "pointer",
                  appearance: "auto",
                }}
              >
                {BATCH_OPTIONS.map(size => (
                  <option key={size} value={size}>{size} kg</option>
                ))}
                <option value="__custom__">{lang === "hi" ? "कस्टम मान दर्ज करें…" : "Enter custom value…"}</option>
              </select>
              {batchIsCustom && !isEdit && (
                <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <input
                    type="number"
                    step="any"
                    autoFocus
                    placeholder={lang === "hi" ? "बैच kg दर्ज करें" : "Enter batch kg"}
                    value={customBatchKg}
                    onChange={e => setCustomBatchKg(e.target.value)}
                    style={{
                      fontSize: 14, fontWeight: 700,
                      padding: "8px 12px", borderRadius: 8,
                      border: `2px solid ${ACCENT}`,
                      color: ACCENT, width: 140,
                    }}
                  />
                  <span style={{ fontSize: 13, color: "var(--ink-soft)" }}>kg</span>
                </div>
              )}
              {batchIsCustom && !isEdit && (
                <div className="field-hint" style={{ color: ACCENT }}>
                  {lang === "hi"
                    ? `फॉर्मूला पंक्तियाँ ${batchVariant} kg वेरिएंट के अनुसार दिखाई जाएंगी`
                    : `Formula rows shown for the ${batchVariant} kg variant`}
                </div>
              )}
            </div>
            {isEdit && (
              <div className="field-hint" style={{ marginTop: 4 }}>
                {t("batchVariantNotChange")}
              </div>
            )}
          </div>
        </div>
        <div className="row2">
          <div>
            <label>{t("lotNo")}</label>
            <input type="text" placeholder={t("placeholderLotNo")} value={lotNo}
              disabled={wfStatus === "phase_b_started"}
              onChange={e => setLotNo(e.target.value)}
              onBlur={() => setLotNo(v => normalizeLot(v))} />
            <div className="field-hint">
              {lang === "hi"
                ? "इसी लॉट नंबर से केमिस्ट Product QC का फेज़ A रिज़ल्ट खोजता है।"
                : "The chemist uses this lot number to find the Phase A QC result (spaces and case are ignored)."}
            </div>
          </div>
          <div>
            <label>{t("date")}</label>
            <DateField value={jobDate} onChange={setJobDate} />
          </div>
        </div>
      </div>

      {/* ── 2. PHASE A ────────────────────────────────────────────────────── */}
      <div className="card">
        <SectionHeader title={`${lang === "hi" ? "फेज़ A" : "PHASE A"} — ${batchVariant} kg`} />
        {renderPhaseTable(pk_a, znoAddedActive, is843 ? setZnoAdded843 : setZnoAdded808, bagMismatchActive, is843 ? setBagMismatch843 : setBagMismatch808)}
      </div>

      {/* ── 3. ZNO BAG DETAILS ───────────────────────────────────────────── */}
      {renderBagGrid(znoBagsActive, updateBagActive, znoAddedActive, bagTotalActive, bagNetActive, filledBagActive, bagMismatchActive)}

      {/* Empty Bag Weight — entered immediately after the 20-bag grid */}
      <div className="card" style={{ padding: "12px 16px" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 16, flexWrap: "wrap" }}>
          <div style={{ flex: 1, minWidth: 220 }}>
            <label style={{ fontSize: 13, fontWeight: 600 }}>{t("emptyBagWeightKg")}</label>
            <div style={{ fontSize: 11, color: "var(--ink-soft)", marginBottom: 6 }}>{t("emptyBagWeightHint")}</div>
            <NumericInput
              allowDecimal={true}
              placeholder={t("emptyBagWeightPlaceholder")}
              value={emptyBagWeightKg}
              onChange={e => {
                const v = e.target.value;
                if (v === "" || (!isNaN(parseFloat(v)) && parseFloat(v) >= 0)) {
                  setEmptyBagWeightKg(v);
                }
              }}
              style={{ width: 160 }}
            />
            {emptyBagWeightKg !== "" && parseFloat(emptyBagWeightKg) < 0 && (
              <div style={{ marginTop: 6, fontSize: 12, color: "var(--warn)", fontWeight: 600 }}>
                {t("emptyBagWeightNegative")}
              </div>
            )}
          </div>
          {emptyBagWeightKg !== "" && !isNaN(parseFloat(emptyBagWeightKg)) && parseFloat(emptyBagWeightKg) >= 0 && (
            <div style={{ fontSize: 13, color: "var(--ink-soft)" }}>
              {lang === "hi" ? "दर्ज: " : "Entered: "}
              <b style={{ color: ACCENT }}>{parseFloat(emptyBagWeightKg).toFixed(4)} kg</b>
            </div>
          )}
        </div>
      </div>

      {/* ── 4. OBSERVATIONS ──────────────────────────────────────────────── */}
      <div className="card">
        <SectionHeader title={t("secObservations")} />

        {/* Pre-Mix */}
        <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 8 }}>{t("preMix")}</div>
        <div className="row2">
          <div><label>{t("startTime")}</label>
            <TimeField value={premixStart} onChange={setPremixStart} /></div>
          <div><label>{t("endTime")}</label>
            <TimeField value={premixEnd} onChange={setPremixEnd} /></div>
        </div>

        {/* Bead Mill */}
        <div style={{ fontWeight: 600, fontSize: 13, marginTop: 14, marginBottom: 8 }}>{t("beadMill")}</div>
        {/* Row 1: Start Time + End Time */}
        <div className="row2">
          <div><label>{t("startTime")}</label>
            <TimeField value={beadMillStart} onChange={setBeadMillStart} /></div>
          <div><label>{t("endTime")}</label>
            <TimeField value={beadMillEnd} onChange={setBeadMillEnd} /></div>
        </div>
        {/* Row 2: Flow Rate + Total Phase A Added */}
        <div className="row2" style={{ marginTop: 8 }}>
          <div><label>{t("flowRateSL")}</label>
            <NumericInput allowDecimal={true} placeholder="0" value={flowRate}
              onChange={e => setFlowRate(e.target.value)} /></div>
          <div>
            <label>{t("totalPhaseAAddedCalc")}</label>
            <input type="number" readOnly value={addedTotal(pk_a) > 0 ? addedTotal(pk_a).toFixed(2) : ""}
              style={{ background: "var(--surface)", color: "var(--ink-soft)" }} />
          </div>
        </div>
        {/* Row 3: Collected Slurry Phase A */}
        <div className="row2" style={{ marginTop: 8 }}>
          <div>
            <label>{t("collectedSlurryA")}</label>
            <NumericInput allowDecimal={true} placeholder="0" value={slurryA}
              onChange={e => setSlurryA(e.target.value)} />
          </div>
          <div />
        </div>
      </div>

      {/* ── 4b. MACHINE METER READING ────────────────────────────────────── */}
      <div className="card">
        <SectionHeader title={t("secMeterReading")} />
        <div className="row2">
          <div>
            <label>{t("meterInitial")}</label>
            <NumericInput allowDecimal={false} placeholder={t("meterPlaceholder")}
              value={meterInitial} onChange={e => setMeterInitial(e.target.value)} />
          </div>
          <div>
            <label>{t("meterFinal")}</label>
            <NumericInput allowDecimal={false} placeholder={t("meterPlaceholder")}
              value={meterFinal} onChange={e => setMeterFinal(e.target.value)} />
          </div>
        </div>
        {meterNegative && (
          <div style={{ marginTop: 10, padding: "10px 14px", borderRadius: 8,
            background: "#fff3e0", border: "1px solid #fb8c00",
            fontSize: 13, color: "#e65100", fontWeight: 600 }}>
            {t("meterNegative")}
          </div>
        )}
        {meterRunningTime !== null && !meterNegative && (
          <div style={{ marginTop: 12, padding: "12px 16px", borderRadius: 8,
            background: ACCENT + "10", border: `1px solid ${ACCENT}40`,
            fontSize: 14, fontWeight: 700, color: ACCENT }}>
            {t("meterRunningTime")}:{" "}
            {meterRunningTime.hours} {t("meterHours")} {meterRunningTime.minutes} {t("meterMinutes")}
          </div>
        )}
      </div>

      {/* ── PHASE B (gated by chemist approval of Phase A) ──────────────── */}
      {showPhaseB ? (
      /* Phase B quantities are the chemist's calculation (read-only); actuals unlock on "Start Phase B". */
      <fieldset disabled={!phaseBEditable} style={{ border: "none", padding: 0, margin: 0 }}>

      {/* ── 5. PHASE B ────────────────────────────────────────────────────── */}
      <div className="card">
        <SectionHeader title={`${lang === "hi" ? "फेज़ B" : "PHASE B"} — ${batchVariant} kg`} />
        {renderPhaseTable(pk_b, znoAddedActive, is843 ? setZnoAdded843 : setZnoAdded808, bagMismatchActive, is843 ? setBagMismatch843 : setBagMismatch808)}
        <div className="row2" style={{ marginTop: 14 }}>
          <div>
            <label>{t("totalPhaseBAddedCalc")}</label>
            <input type="number" readOnly value={addedTotal(pk_b) > 0 ? addedTotal(pk_b).toFixed(2) : ""}
              style={{ background: "var(--surface)", color: "var(--ink-soft)" }} />
          </div>
          <div>
            <label>{t("collectedSlurryB")}</label>
            <NumericInput allowDecimal={true} placeholder="0" value={slurryB}
              onChange={e => setSlurryB(e.target.value)} />
          </div>
        </div>
      </div>

      {/* ── 6. FINAL COLLECTION ──────────────────────────────────────────── */}
      <div className="card">
        <SectionHeader title={t("secFinalCollection")} />
        <div className="row2">
          <div><label>{t("totalScCollectedKg")}</label>
            <NumericInput allowDecimal={true} placeholder="0" value={totalScKg}
              onChange={e => setTotalScKg(e.target.value)} /></div>
          <div><label>{t("totalScCollectedL")}</label>
            <NumericInput allowDecimal={true} placeholder="0" value={totalScL}
              onChange={e => setTotalScL(e.target.value)} /></div>
        </div>
      </div>

      {/* ── 7. CHECK POINTS ──────────────────────────────────────────────── */}
      <div className="card">
        <SectionHeader title={t("secCheckPoints")} />
        {([
          [t("cpCoolingTower"), cpCoolingTower, setCpCoolingTower],
          [t("cpMechSeal"),        cpMechSeal,     setCpMechSeal],
          [t("cpPipes"), cpPipes, setCpPipes],
        ] as [string, string, React.Dispatch<React.SetStateAction<string>>][]).map(([label, val, setter]) => (
          <div key={label} style={{ display: "flex", alignItems: "center", gap: 16, marginBottom: 10 }}>
            <span style={{ minWidth: 240, fontSize: 13, fontWeight: 500 }}>{label}</span>
            <input type="text" placeholder={t("cpObsPlaceholder")} value={val}
              onChange={e => setter(e.target.value)} style={{ flex: 1 }} />
          </div>
        ))}
      </div>

      </fieldset>
      ) : (
        <div style={{
          padding: "16px 20px", marginBottom: 16,
          background: "#f5f5f5", borderRadius: 10,
          border: "1px dashed #bbb",
          textAlign: "center", color: "var(--ink-soft)", fontSize: 13,
        }}>
          {limitCase === 1
            ? (lang === "hi"
                ? "🔒 सीमा पार: फेज़ B की कोई मात्रा जारी नहीं की गई"
                : "🔒 Limit exceeded: no Phase B quantities were issued for this lot")
            : (lang === "hi"
                ? "🔒 फेज़ B की मात्रा केमिस्ट की गणना के बाद दिखेगी"
                : "🔒 Phase B quantities appear after the chemist reviews Phase A")}
        </div>
      )}

      {/* ── Actions ───────────────────────────────────────────────────────── */}
      <PhaseWorkflowActions
        isEdit={isEdit} isLegacy={isLegacy} status={wfStatus}
        limitCase={limitCase} limitRemark={limitRemark}
        submitting={submitting} hindi={lang === "hi"}
        labels={{
          saving: t("saving"), saveChanges: t("saveChanges"), saveAsDraft: t("saveAsDraft"),
          submitJobCard: t("submitJobCard"), cancel: t("cancel"),
        }}
        onSave={handleSave}
        onSubmitPhaseB={handleSubmitPhaseB}
        onCancel={onDone}
      />
    </>
  );
}

