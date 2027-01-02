"use client";

// =============================================================================
// InstaborJobCardForm — "InstaBor 150 Job Card"
//
// Template: A20 JOB CARDS FOR AUTOMATION.xlsx — "INSTABORE" sheet
//           (sheet title says "revised" — app section is "InstaBor 150 Job Card")
//
// Default batch size: 555 kg
//
// Phase A (5 rows, ref 555 kg):
//   1 Water           65.83666... kg
//   2 JSC72            0.58333... kg
//   3 JSC73          128.99666... kg
//   4 Water (rinse)    4.66666... kg
//   5 BORIC ACID     349.91666... kg
//   Total Phase A ≈ 550.00 kg
//
// Phase B (2 rows, ref 555 kg):
//   1 JSC67    0.00147408 kg
//   2 JSC71    5.58333333 kg
//   Total Phase B ≈ 5.584807 kg
//
// BORIC ACID (Phase A row 5) has 20-bag grid — auto-fills Added, mismatch warns.
//
// Extra fields vs other job cards:
//   Heating Start / Heating Stop  (Phase A) — stored in migration 017 columns
//   Boron Content, Appearance (Clear/Not Clear), pH, Specific Gravity
//   TOTAL LOT WT, REMARKS / NOTES
//
// DB column mapping:
//   premix_start / premix_end        → Phase A Mixing Start/End
//   heating_start / heating_stop     → Phase A Heating Start/Stop (migration 017)
//   bead_mill_start / bead_mill_end  → Phase B Mixing Start/End
//   sulphur_bag_weights (jsonb)      → Boric Acid bags 1–20
//   sulphur_added_kg                 → Boric Acid Added (kg)
//   total_sc_collected_kg            → Total Lot Weight
//   qc_sulphur_content               → Boron Content
//   qc_density                       → Appearance
//   qc_ph                            → pH
//   qc_specific_gravity              → Specific Gravity (migration 017)
//   water_tds_phase_a (text, JSON)   → remarks + phaseAObs + phaseBObs
//   sign_operator/chemist/manager
//
// Edit mode: editCardId → UPDATE, no duplicate.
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
import JobCardWorkflowBanner from "@/components/JobCardWorkflowBanner";
import JobCardPhaseActions from "@/components/JobCardPhaseActions";
import { type JobCardStatus, phaseAApproved, isCompleted } from "@/lib/job-card-workflow";

import { notifyJobCardStage } from "@/lib/notifications/notify-client";
// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const REF_BATCH_KG      = 555;
const PHASE_A_TOTAL     = 550.00;    // Template-stated total Phase A
const ACCENT            = "#0277bd"; // Blue for InstaBor (Boron product)
const BAG_COUNT         = 20;

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface FormulaRow {
  formulaItemId: string;
  orderNo: number;
  phase: "A" | "B";
  componentName: string;
  jscCode: string | null;
  instructedQty: number;
  addedQty: string;
  rmBatchNo: string;
  drumBagNo: string;
}

type RowInputMap = Record<string, { addedQty: string; rmBatchNo: string; drumBagNo: string }>;

interface DraftShape {
  operatorName: string;
  batchSize: string;
  lotNo: string;
  jobDate: string;
  rowInputs: RowInputMap;
  boricAcidBags: string[];
  boricAcidAdded: string;
  boricAcidEmptyBagWeightKg: string;
  phaseAMixStart: string;
  phaseAMixEnd: string;
  heatingDate: string;
  heatingStart: string;
  heatingStop: string;
  mixingDate: string;
  maintainingDate: string;
  maintainingStart: string;
  maintainingStop: string;
  coolingDate: string;
  coolingStart: string;
  coolingStop: string;
  phaseAObs: string;
  phaseBMixStart: string;
  phaseBMixEnd: string;
  phaseBObs: string;
  totalLotKg: string;
  totalLotL: string;
  remarks: string;
  qcBoronContent: string;
  qcAppearance: string;
  qcPh: string;
  qcSpGravity: string;
  signOperator: string;
  signChemist: string;
  signManager: string;
  extraRows: ExtraRow[];
}

type ExtCard = ProductionJobCard & {
  operator_name: string | null;
  premix_start: string | null;
  premix_end: string | null;
  heating_start: string | null;      // migration 017
  heating_stop: string | null;       // migration 017
  bead_mill_start: string | null;
  bead_mill_end: string | null;
  sulphur_bag_weights: { bag_no: number; weight_kg: number | null }[] | null;
  sulphur_added_kg: number | null;
  total_sc_collected_kg: number | null;
  total_sc_collected_l: number | null;
  qc_sulphur_content: string | null;
  qc_density: string | null;
  qc_ph: string | null;
  qc_specific_gravity: string | null; // migration 017
  sign_operator: string | null;
  sign_chemist: string | null;
  sign_manager: string | null;
  water_tds_phase_a: string | null;   // JSON: { remarks, phaseAObs, phaseBObs }
  // migration 044
  empty_bag_weight_kg: number | null;
};

type ItemRow = {
  formula_item_id: string;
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

function scaleQty(instructed: number, ref: number, actual: number): number {
  if (!ref || !actual || actual === ref) return instructed;
  return instructed / ref * actual;
}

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

export default function InstaborJobCardForm({ product, factoryId, userId, editCardId, onDone }: Props) {
  const { showToast } = useToast();
  const lang = useJobCardLang();
  const t = makeJcT(lang);
  const supabase = createClient();
  const pathname = usePathname();
  const isEdit = !!editCardId;

  const draft = useFormDraft<DraftShape>(
    draftKey(pathname, factoryId, userId, "INSTABORE", editCardId ?? "new"),
  );
  const d0 = draft.restored;

  // ── Header ────────────────────────────────────────────────────────────────
  const [operatorName, setOperatorName] = useState(d0?.operatorName ?? "");
  const [batchSize, setBatchSize]       = useState(d0?.batchSize ?? String(REF_BATCH_KG));
  const [lotNo, setLotNo]               = useState(d0?.lotNo ?? "");
  const [jobDate, setJobDate]           = useState(freshDate(d0?.jobDate));

  // ── Formula rows ──────────────────────────────────────────────────────────
  const [rowsA, setRowsA]                   = useState<FormulaRow[]>([]);
  const [rowsB, setRowsB]                   = useState<FormulaRow[]>([]);
  const [loadingFormula, setLoadingFormula] = useState(true);

  // ── Boric Acid bags ───────────────────────────────────────────────────────
  const [boricAcidBags, setBoricAcidBags]     = useState<string[]>(d0?.boricAcidBags ?? blankBags());
  const [boricAcidAdded, setBoricAcidAdded]   = useState(d0?.boricAcidAdded ?? "");
  const [bagMismatch, setBagMismatch]         = useState(false);
  // Empty bag weight — entered manually by operator after the 20-bag grid.
  const [emptyBagWeightKg, setEmptyBagWeightKg] = useState(d0?.boricAcidEmptyBagWeightKg ?? "");

  // ── Phase A mixing + heating ──────────────────────────────────────────────
  const [phaseAMixStart, setPhaseAMixStart] = useState(d0?.phaseAMixStart ?? "");
  const [phaseAMixEnd, setPhaseAMixEnd]     = useState(d0?.phaseAMixEnd ?? "");
  const [heatingDate, setHeatingDate]       = useState(d0?.heatingDate ?? "");
  const [heatingStart, setHeatingStart]     = useState(d0?.heatingStart ?? "");
  const [heatingStop, setHeatingStop]       = useState(d0?.heatingStop ?? "");
  const [mixingDate, setMixingDate]         = useState(d0?.mixingDate ?? "");
  // Maintaining phase
  const [maintainingDate, setMaintainingDate]   = useState(d0?.maintainingDate ?? "");
  const [maintainingStart, setMaintainingStart] = useState(d0?.maintainingStart ?? "");
  const [maintainingStop, setMaintainingStop]   = useState(d0?.maintainingStop ?? "");
  // Cooling phase
  const [coolingDate, setCoolingDate]   = useState(d0?.coolingDate ?? "");
  const [coolingStart, setCoolingStart] = useState(d0?.coolingStart ?? "");
  const [coolingStop, setCoolingStop]   = useState(d0?.coolingStop ?? "");
  const [phaseAObs, setPhaseAObs]       = useState(d0?.phaseAObs ?? "");

  // ── Phase B mixing ────────────────────────────────────────────────────────
  const [phaseBMixStart, setPhaseBMixStart] = useState(d0?.phaseBMixStart ?? "");
  const [phaseBMixEnd, setPhaseBMixEnd]     = useState(d0?.phaseBMixEnd ?? "");
  const [phaseBObs, setPhaseBObs]           = useState(d0?.phaseBObs ?? "");

  // ── Final / QC ────────────────────────────────────────────────────────────
  const [totalLotKg, setTotalLotKg]         = useState(d0?.totalLotKg ?? "");
  const [totalLotL, setTotalLotL]           = useState(d0?.totalLotL ?? "");
  const [remarks, setRemarks]               = useState(d0?.remarks ?? "");
  const [qcBoronContent, setQcBoronContent] = useState(d0?.qcBoronContent ?? "");
  const [qcAppearance, setQcAppearance]     = useState(d0?.qcAppearance ?? "");
  const [qcPh, setQcPh]                     = useState(d0?.qcPh ?? "");
  const [qcSpGravity, setQcSpGravity]       = useState(d0?.qcSpGravity ?? "");

  // ── Sign-offs ─────────────────────────────────────────────────────────────
  const [signOperator, setSignOperator] = useState(d0?.signOperator ?? "");
  const [signChemist, setSignChemist]   = useState(d0?.signChemist ?? "");
  const [signManager, setSignManager]   = useState(d0?.signManager ?? "");

  // ── Dynamic extra ingredient rows ─────────────────────────────────────────
  const [extraRows, setExtraRows] = useState<ExtraRow[]>(d0?.extraRows ?? []);

  const [submitting, setSubmitting] = useState(false);

  // ── Workflow status ────────────────────────────────────────────────────────
  const [cardStatus, setCardStatus] = useState<JobCardStatus>("draft");
  const [chemistRemarksA, setChemistRemarksA] = useState<string | null>(null);
  const [chemistRemarksB, setChemistRemarksB] = useState<string | null>(null);

  // Phase B is visible only after the chemist has approved Phase A.
  // Derived from the saved DB status so it survives refresh / navigation.
  const showPhaseB = phaseAApproved(cardStatus);

  // ── Derived ───────────────────────────────────────────────────────────────
  const bsKg = parseFloat(batchSize) || REF_BATCH_KG;

  const bagTotal       = boricAcidBags.reduce((s, w) => s + num(w), 0);
  const emptyBagWt     = num(emptyBagWeightKg);
  const filledBagCount = boricAcidBags.filter(w => w !== "").length;
  const bagNetTotal    = Math.max(0, bagTotal - emptyBagWt * filledBagCount);

  function phaseAddedTotal(rws: FormulaRow[], isBoric = false): number {
    return rws.reduce((s, r) => {
      if (r.componentName === "BORIC ACID") return s + num(isBoric ? boricAcidAdded : r.addedQty);
      return s + num(r.addedQty);
    }, 0);
  }

  const phaseAAdded = phaseAddedTotal(rowsA, true);
  const phaseBAdded = rowsB.reduce((s, r) => s + num(r.addedQty), 0);

  // Scaled instruction totals
  const phaseAInstrTotal = bsKg === REF_BATCH_KG
    ? PHASE_A_TOTAL
    : Math.round(rowsA.reduce((s, r) => s + scaleQty(r.instructedQty, REF_BATCH_KG, bsKg), 0) * 1000) / 1000;
  const phaseBInstrTotal = Math.round(rowsB.reduce((s, r) => {
    const q = bsKg === REF_BATCH_KG ? r.instructedQty : scaleQty(r.instructedQty, REF_BATCH_KG, bsKg);
    return s + q;
  }, 0) * 1000000) / 1000000;

  const calcLotWt = Math.round((phaseAInstrTotal + phaseBInstrTotal) * 1000) / 1000;

  // ── Load formula ──────────────────────────────────────────────────────────
  const loadFormula = useCallback(async (batchKg: number, savedInputs?: RowInputMap) => {
    setLoadingFormula(true);
    const { data } = await supabase
      .from("product_formula_items")
      .select("*")
      .eq("product_id", product.id)
      .order("phase").order("order_no");

    const defs = (data ?? []) as ProductFormulaItem[];
    const makeRow = (d: ProductFormulaItem): FormulaRow => {
      const saved = savedInputs?.[d.id];
      return {
        formulaItemId: d.id,
        orderNo:       d.order_no,
        phase:         d.phase as "A" | "B",
        componentName: d.component_name,
        jscCode:       d.jsc_code,
        instructedQty: bsKg === REF_BATCH_KG
          ? d.instructed_qty_kg
          : scaleQty(d.instructed_qty_kg, d.reference_batch_size_kg, batchKg),
        addedQty:  saved?.addedQty  ?? "",
        rmBatchNo: saved?.rmBatchNo ?? "",
        drumBagNo: saved?.drumBagNo ?? "",
      };
    };
    setRowsA(defs.filter(d => d.phase === "A").map(makeRow));
    setRowsB(defs.filter(d => d.phase === "B").map(makeRow));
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
            .select("formula_item_id, added_qty_kg, rm_batch_no, drum_bag_no")
            .eq("job_card_id", editCardId),
          supabase.from("product_formula_items").select("*")
            .eq("product_id", product.id).order("phase").order("order_no"),
        ]);
        if (!rawCard) { showToast(t("toastLoadFailed"), true); onDone(); return; }
        const card = rawCard as unknown as ExtCard;

        setOperatorName(card.operator_name ?? "");
        setBatchSize(String(card.batch_size_kg ?? REF_BATCH_KG));
        setLotNo(card.lot_no ?? "");
        setJobDate(card.job_date ?? todayISO());
        setPhaseAMixStart(card.premix_start ?? "");
        setPhaseAMixEnd(card.premix_end ?? "");
        setHeatingStart(card.heating_start ?? "");
        setHeatingStop(card.heating_stop ?? "");
        setPhaseBMixStart(card.bead_mill_start ?? "");
        setPhaseBMixEnd(card.bead_mill_end ?? "");
        setTotalLotKg(card.total_sc_collected_kg != null ? String(card.total_sc_collected_kg) : "");
        setTotalLotL(card.total_sc_collected_l  != null ? String(card.total_sc_collected_l)  : "");
        setQcBoronContent(card.qc_sulphur_content ?? "");
        setQcAppearance(card.qc_density ?? "");
        setQcPh(card.qc_ph ?? "");
        setQcSpGravity(card.qc_specific_gravity ?? "");
        setSignOperator(card.sign_operator ?? "");
        setSignChemist(card.sign_chemist ?? "");
        setSignManager(card.sign_manager ?? "");

        // Workflow status
        setCardStatus((card.status as JobCardStatus) ?? "draft");
        setChemistRemarksA(card.chemist_remarks_phase_a ?? null);
        setChemistRemarksB(card.chemist_remarks_phase_b ?? null);

        // Extra JSON fields
        try {
          const extra = card.water_tds_phase_a ? JSON.parse(card.water_tds_phase_a) : {};
          setRemarks(extra.remarks ?? "");
          setPhaseAObs(extra.phaseAObs ?? "");
          setPhaseBObs(extra.phaseBObs ?? "");
          // New time/date fields (stored in JSON)
          setHeatingDate(extra.heatingDate ?? "");
          setMixingDate(extra.mixingDate ?? "");
          setMaintainingDate(extra.maintainingDate ?? "");
          setMaintainingStart(extra.maintainingStart ?? "");
          setMaintainingStop(extra.maintainingStop ?? "");
          setCoolingDate(extra.coolingDate ?? "");
          setCoolingStart(extra.coolingStart ?? "");
          setCoolingStop(extra.coolingStop ?? "");
        } catch { /* ignore */ }

        // Extra dynamic ingredient rows
        type InstaborCardFull = typeof card & { extra_ingredient_rows: unknown };
        setExtraRows(parseExtraRows((card as unknown as InstaborCardFull).extra_ingredient_rows));

        // Boric Acid bags
        const bags = card.sulphur_bag_weights;
        if (Array.isArray(bags) && bags.length === BAG_COUNT) {
          const loaded  = bags.map(b => b.weight_kg != null ? String(b.weight_kg) : "");
          const empW    = card.empty_bag_weight_kg ?? 0;
          const gross   = loaded.reduce((s, w) => s + num(w), 0);
          const filled  = loaded.filter(w => w !== "").length;
          const net     = Math.max(0, gross - empW * filled);
          setBoricAcidBags(loaded);
          setBoricAcidAdded(net > 0 ? net.toFixed(3) : "");
        }
        // Empty bag weight (migration 044)
        setEmptyBagWeightKg(card.empty_bag_weight_kg != null ? String(card.empty_bag_weight_kg) : "");

        const itemMap: Record<string, ItemRow> = {};
        for (const it of (items ?? []) as ItemRow[]) itemMap[it.formula_item_id] = it;

        const defs = (formulaDefs ?? []) as ProductFormulaItem[];
        setRowsA(defs.filter(d => d.phase === "A").map(d => {
          const it = itemMap[d.id];
          return { formulaItemId: d.id, orderNo: d.order_no, phase: "A" as const,
            componentName: d.component_name, jscCode: d.jsc_code,
            instructedQty: d.instructed_qty_kg,
            addedQty: it?.added_qty_kg != null ? String(it.added_qty_kg) : "",
            rmBatchNo: it?.rm_batch_no ?? "", drumBagNo: it?.drum_bag_no ?? "" };
        }));
        setRowsB(defs.filter(d => d.phase === "B").map(d => {
          const it = itemMap[d.id];
          return { formulaItemId: d.id, orderNo: d.order_no, phase: "B" as const,
            componentName: d.component_name, jscCode: d.jsc_code,
            instructedQty: d.instructed_qty_kg,
            addedQty: it?.added_qty_kg != null ? String(it.added_qty_kg) : "",
            rmBatchNo: it?.rm_batch_no ?? "", drumBagNo: it?.drum_bag_no ?? "" };
        }));
        setLoadingFormula(false);
      })();
    } else {
      loadFormula(bsKg, d0?.rowInputs);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Re-scale on batch size change (new mode only)
  const batchSizeForEffect = batchSize;
  useEffect(() => {
    if (isEdit || loadingFormula) return;
    const batchKg = parseFloat(batchSizeForEffect) || REF_BATCH_KG;
    const saved: RowInputMap = {};
    [...rowsA, ...rowsB].forEach(r => { saved[r.formulaItemId] = { addedQty: r.addedQty, rmBatchNo: r.rmBatchNo, drumBagNo: r.drumBagNo }; });
    loadFormula(batchKg, saved);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [batchSizeForEffect]);

  // Draft autosave
  const draftSave = draft.save;
  useEffect(() => {
    if (isEdit) return;
    const rowInputs: RowInputMap = {};
    [...rowsA, ...rowsB].forEach(r => { rowInputs[r.formulaItemId] = { addedQty: r.addedQty, rmBatchNo: r.rmBatchNo, drumBagNo: r.drumBagNo }; });
    draftSave({
      operatorName, batchSize, lotNo, jobDate, rowInputs,
      boricAcidBags, boricAcidAdded, boricAcidEmptyBagWeightKg: emptyBagWeightKg,
      phaseAMixStart, phaseAMixEnd,
      heatingDate, heatingStart, heatingStop,
      mixingDate,
      maintainingDate, maintainingStart, maintainingStop,
      coolingDate, coolingStart, coolingStop,
      phaseAObs,
      phaseBMixStart, phaseBMixEnd, phaseBObs,
      totalLotKg, totalLotL, remarks,
      qcBoronContent, qcAppearance, qcPh, qcSpGravity,
      signOperator, signChemist, signManager, extraRows,
    });
  }, [operatorName, batchSize, lotNo, jobDate, rowsA, rowsB,
      boricAcidBags, boricAcidAdded, emptyBagWeightKg,
      phaseAMixStart, phaseAMixEnd,
      heatingDate, heatingStart, heatingStop,
      mixingDate,
      maintainingDate, maintainingStart, maintainingStop,
      coolingDate, coolingStart, coolingStop,
      phaseAObs,
      phaseBMixStart, phaseBMixEnd, phaseBObs,
      totalLotKg, totalLotL, remarks,
      qcBoronContent, qcAppearance, qcPh, qcSpGravity,
      signOperator, signChemist, signManager, draftSave, isEdit, extraRows]);

  // ── Row updater ───────────────────────────────────────────────────────────
  type RowField = "addedQty" | "rmBatchNo" | "drumBagNo";
  const updateRowA = (id: string, field: RowField, val: string) =>
    setRowsA(prev => prev.map(r => r.formulaItemId === id ? { ...r, [field]: val } : r));
  const updateRowB = (id: string, field: RowField, val: string) =>
    setRowsB(prev => prev.map(r => r.formulaItemId === id ? { ...r, [field]: val } : r));

  // ── Boric Acid bag helpers ────────────────────────────────────────────────
  function updateBag(idx: number, val: string) {
    setBoricAcidBags(prev => {
      const next = [...prev]; next[idx] = val;
      const gross  = next.reduce((s, w) => s + num(w), 0);
      const filled = next.filter(w => w !== "").length;
      const net    = Math.max(0, gross - num(emptyBagWeightKg) * filled);
      setBoricAcidAdded(net > 0 ? net.toFixed(3) : "");
      setBagMismatch(false);
      return next;
    });
  }

  // Re-sync net Added when emptyBagWeightKg changes independently.
  useEffect(() => {
    const gross  = boricAcidBags.reduce((s, w) => s + num(w), 0);
    const filled = boricAcidBags.filter(w => w !== "").length;
    const net    = Math.max(0, gross - num(emptyBagWeightKg) * filled);
    setBoricAcidAdded(net > 0 ? net.toFixed(3) : "");
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [emptyBagWeightKg]);

  function handleBoricAddedChange(val: string) {
    setBoricAcidAdded(val);
    setBagMismatch(val !== "" && Math.abs(num(val) - bagTotal) > 0.001 && bagTotal > 0);
  }

  // ── Validation ────────────────────────────────────────────────────────────
  function validate(): string | null {
    if (!lotNo.trim()) return t("valLotRequired");
    if (!batchSize || isNaN(parseFloat(batchSize))) return t("valBatchRequired");
    if (bagMismatch) return t("valBoricMismatch");
    return null;
  }

  // ── Save ──────────────────────────────────────────────────────────────────
  const handleSave = async (statusVal: JobCardStatus) => {
    const err = validate();
    if (err) { showToast(err, true); return; }
    setSubmitting(true);
    try {
      const batchKg = parseFloat(batchSize);
      const boricBagJson = boricAcidBags.map((w, i) => ({
        bag_no: i + 1, weight_kg: w !== "" ? parseFloat(w) : null,
      }));
      const extraJson = JSON.stringify({
        remarks, phaseAObs, phaseBObs,
        mixingDate,
        heatingDate,
        maintainingDate, maintainingStart, maintainingStop,
        coolingDate, coolingStart, coolingStop,
      });

      const cardPayload = {
        factory_id:           factoryId,
        product_id:           product.id,
        lot_no:               lotNo.trim(),
        job_date:             jobDate,
        operator_id:          userId,
        batch_size_kg:        batchKg,
        operator_name:        operatorName.trim() || null,
        premix_start:         phaseAMixStart || null,
        premix_end:           phaseAMixEnd   || null,
        heating_start:        heatingStart   || null,
        heating_stop:         heatingStop    || null,
        bead_mill_start:      phaseBMixStart || null,
        bead_mill_end:        phaseBMixEnd   || null,
        sulphur_bag_weights:  boricBagJson,
        sulphur_added_kg:     boricAcidAdded ? parseFloat(boricAcidAdded) : null,
        empty_bag_weight_kg:  emptyBagWeightKg ? parseFloat(emptyBagWeightKg) : null,
        total_sc_collected_kg: totalLotKg ? parseFloat(totalLotKg) : (calcLotWt || null),
        total_sc_collected_l:  totalLotL  ? parseFloat(totalLotL)  : null,
        qc_sulphur_content:   qcBoronContent || null,
        qc_density:           qcAppearance   || null,
        qc_ph:                qcPh           || null,
        qc_specific_gravity:  qcSpGravity    || null,
        sign_operator:        signOperator   || null,
        sign_chemist:         signChemist    || null,
        sign_manager:         signManager    || null,
        water_tds_phase_a:    extraJson,
        extra_ingredient_rows: serialiseExtraRows(extraRows),
        status:               statusVal,
      };

      const allRows = [...rowsA, ...rowsB];
      let cardId: string;

      if (isEdit && editCardId) {
        const { data, error } = await supabase
          .from("production_job_cards").update(cardPayload)
          .eq("id", editCardId).select("id").single();
        if (error || !data) { showToast(t("toastUpdateFailed") + (error?.message ?? t("toastUnknown")), true); return; }
        cardId = editCardId;
        for (const r of allRows) {
          await supabase.from("production_job_card_items").upsert({
            job_card_id:       cardId,
            formula_item_id:   r.formulaItemId,
            instructed_qty_kg: r.instructedQty,
            added_qty_kg:      r.componentName === "BORIC ACID"
              ? (boricAcidAdded ? parseFloat(boricAcidAdded) : null)
              : (r.addedQty ? parseFloat(r.addedQty) : null),
            rm_batch_no: r.rmBatchNo || null,
            drum_bag_no: r.drumBagNo || null,
          }, { onConflict: "job_card_id,formula_item_id" });
        }
      } else {
        const { data, error } = await supabase
          .from("production_job_cards").insert(cardPayload).select("id").single();
        if (error || !data) { showToast(t("toastSaveFailed") + (error?.message ?? t("toastUnknown")), true); return; }
        cardId = data.id;
        if (allRows.length > 0) {
          const { error: itemErr } = await supabase.from("production_job_card_items").insert(
            allRows.map(r => ({
              job_card_id:       cardId,
              formula_item_id:   r.formulaItemId,
              instructed_qty_kg: r.instructedQty,
              added_qty_kg:      r.componentName === "BORIC ACID"
                ? (boricAcidAdded ? parseFloat(boricAcidAdded) : null)
                : (r.addedQty ? parseFloat(r.addedQty) : null),
              rm_batch_no: r.rmBatchNo || null,
              drum_bag_no: r.drumBagNo || null,
            }))
          );
          if (itemErr) { showToast(t("toastItemsFailed") + itemErr.message, true); return; }
        }
        draft.clear();
      }

      const workflowToast = () => {
        if (statusVal === "draft") return lang === "hi" ? "ड्राफ्ट सेव हुआ ✓" : "Draft saved ✓";
        if (statusVal === "phase_a_pending") return lang === "hi" ? "फेज़ A केमिस्ट को भेजा ✓" : "Phase A submitted for chemist review ✓";
        if (statusVal === "phase_b_pending") return lang === "hi" ? "फेज़ B केमिस्ट को भेजा ✓" : "Phase B submitted for chemist review ✓";
        return t("toastUpdated");
      };
      if (cardId) void notifyJobCardStage(cardId);
      showToast(workflowToast());
      onDone();
    } catch (e: unknown) {
      showToast(t("toastNetworkError") + (e instanceof Error ? e.message : String(e)), true);
    } finally { setSubmitting(false); }
  };

  // ── Table renderer ────────────────────────────────────────────────────────
  const thS: React.CSSProperties = {
    padding: "6px 10px", textAlign: "left", fontWeight: 600,
    color: "var(--ink-soft)", whiteSpace: "nowrap", background: ACCENT + "10",
  };
  const tdS: React.CSSProperties = { padding: "5px 10px" };

  function renderTable(rws: FormulaRow[], updater: (id: string, f: RowField, v: string) => void) {
    const instrTotal = rws === rowsA ? phaseAInstrTotal : phaseBInstrTotal;
    const addedTot   = rws === rowsA ? phaseAAdded : phaseBAdded;
    const isA = rws === rowsA;

    if (loadingFormula) return <div className="empty">{t("loadingFormula")}</div>;
    if (rws.length === 0) return (
      <div className="field-hint" style={{ color: "var(--warn)" }}>
        No formula items found. Run migration 017 on the A-20 Supabase project.
      </div>
    );

    return (
      <>
      <div style={{ overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
          <thead>
            <tr style={{ borderBottom: `2px solid ${ACCENT}40` }}>
              <th style={thS}>Order</th>
              <th style={thS}>Components</th>
              <th style={thS}>Batch No.</th>
              <th style={{ ...thS, textAlign: "right" }}>Instructions (kgs)</th>
              <th style={{ ...thS, textAlign: "right" }}>Added (kgs)</th>
              <th style={thS}>Drum / Bag No.</th>
            </tr>
          </thead>
          <tbody>
            {rws.map(r => {
              const isBoric = r.componentName === "BORIC ACID";
              return (
                <tr key={r.formulaItemId}
                  style={{ borderBottom: "1px solid var(--line)", background: isBoric ? "#e1f5fe" : undefined }}>
                  <td style={tdS}>{r.orderNo}</td>
                  <td style={{ ...tdS, fontWeight: 600 }}>{r.componentName}</td>
                  <td style={{ ...tdS, padding: "4px 6px" }}>
                    <input type="text" placeholder={t("colBatchNo")} value={r.rmBatchNo}
                      onChange={e => updater(r.formulaItemId, "rmBatchNo", e.target.value)}
                      style={{ width: 90 }} />
                  </td>
                  <td style={{ ...tdS, textAlign: "right", fontWeight: 700, color: ACCENT }}>
                    {/* Use enough dp to show small quantities without losing precision */}
                    {r.componentName === "JSC67" ? r.instructedQty.toFixed(8)
                     : r.instructedQty < 1 ? r.instructedQty.toFixed(8)
                     : r.instructedQty.toFixed(3)}
                  </td>
                  <td style={{ ...tdS, padding: "4px 6px", textAlign: "right" }}>
                    {isBoric ? (
                      <NumericInput allowDecimal={true}
                        placeholder={r.instructedQty.toFixed(3)}
                        value={boricAcidAdded}
                        onChange={e => handleBoricAddedChange(e.target.value)}
                        style={{ width: 90, textAlign: "right",
                          borderColor: bagMismatch ? "var(--warn)" : undefined }} />
                    ) : (
                      <NumericInput allowDecimal={true}
                        placeholder={r.instructedQty < 1 ? r.instructedQty.toFixed(8) : r.instructedQty.toFixed(3)}
                        value={r.addedQty}
                        onChange={e => updater(r.formulaItemId, "addedQty", e.target.value)}
                        style={{ width: 90, textAlign: "right" }} />
                    )}
                  </td>
                  <td style={{ ...tdS, padding: "4px 6px" }}>
                    <input type="text" placeholder={t("placeholderDrumBag")} value={r.drumBagNo}
                      onChange={e => updater(r.formulaItemId, "drumBagNo", e.target.value)}
                      style={{ width: 90 }} />
                  </td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr style={{ background: ACCENT + "08", fontWeight: 700, fontSize: 13 }}>
              <td colSpan={2} style={{ padding: "6px 10px" }}>
                {isA ? t("totalPhaseA") : t("totalPhaseB")}
              </td>
              <td style={{ padding: "6px 10px" }} />
              <td style={{ padding: "6px 10px", textAlign: "right", color: ACCENT }}>
                {(() => {
                  const phaseKey = isA ? "A" : "B";
                  const total = instrTotal + extraInstructedTotal(extraRows, phaseKey);
                  return isA ? total.toFixed(3) : total.toFixed(6);
                })()} kg
              </td>
              <td style={{ padding: "6px 10px", textAlign: "right" }}>
                {(() => {
                  const phaseKey = isA ? "A" : "B";
                  const total = addedTot + extraAddedTotal(extraRows, phaseKey);
                  return total > 0 ? total.toFixed(3) : "—";
                })()} kg
              </td>
              <td style={{ padding: "6px 10px" }} />
            </tr>
          </tfoot>
        </table>
      </div>
      <DynamicIngredientRows
        rows={extraRows.filter(r => r.phase === (isA ? "A" : "B"))}
        onChange={updated => {
          const phaseKey = isA ? "A" : "B";
          setExtraRows([
            ...extraRows.filter(r => r.phase !== phaseKey),
            ...updated,
          ]);
        }}
        phase={isA ? "A" : "B"}
        accent={ACCENT}
        lang={lang}
      />
      </>
    );
  }

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <>
      <button type="button" className="back-link" onClick={onDone}>{t("backLink")}</button>

      {/* Banner */}
      <div style={{ background: ACCENT, color: "#fff", padding: "16px 20px", borderRadius: 10, marginBottom: 16 }}>
        <div style={{ fontSize: 11, fontWeight: 600, letterSpacing: "0.8px", opacity: 0.8, marginBottom: 2 }}>
          {t("companyName")}
        </div>
        <div style={{ fontSize: 16, fontWeight: 800, lineHeight: 1.3 }}>
          InstaBor 150 Job Card
        </div>
        {isEdit && <div style={{ fontSize: 12, marginTop: 4, opacity: 0.85 }}>{t("editingBanner")}</div>}
      </div>

      {/* ── Workflow status banner ─────────────────────────────────────────── */}
      {isEdit && (
        <JobCardWorkflowBanner
          status={cardStatus}
          chemistRemarksA={chemistRemarksA}
          chemistRemarksB={chemistRemarksB}
          lang={lang}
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
            <NumericInput allowDecimal={true} value={batchSize}
              onChange={e => !isEdit && setBatchSize(e.target.value)} />
            {isEdit && <div className="field-hint" style={{ marginTop: 4 }}>Batch size cannot be changed when editing.</div>}
            {parseFloat(batchSize) !== REF_BATCH_KG && !isEdit && (
              <div className="field-hint" style={{ color: ACCENT }}>
                Template batch: {REF_BATCH_KG} kg · quantities scaled proportionally
              </div>
            )}
          </div>
        </div>
        <div className="row2">
          <div>
            <label>{t("lotNo")}</label>
            <input type="text" placeholder={t("placeholderLotNo")} value={lotNo}
              onChange={e => setLotNo(e.target.value)} />
          </div>
          <div>
            <label>{t("date")}</label>
            <DateField value={jobDate} onChange={setJobDate} />
          </div>
        </div>
      </div>

      {/* ── 2. PHASE A — RAW MATERIALS ───────────────────────────────────── */}
      <div className="card">
        <SectionHeader title={t("secPhaseARawMat")} />
        {renderTable(rowsA, updateRowA)}
      </div>

      {/* ── 3. BORIC ACID BAG DETAILS ────────────────────────────────────── */}
      <div className="card">
        <SectionHeader title={t("secBoricBagDetails")} />
        <div className="field-hint" style={{ marginBottom: 12 }}>
          Enter weight of each bag. Total auto-fills the BORIC ACID Added (kgs) field above.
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
                      <NumericInput allowDecimal={true} placeholder="—"
                        value={boricAcidBags[i]}
                        onChange={e => updateBag(i, e.target.value)}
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
            <b style={{ color: "var(--ink-soft)" }}>{bagTotal.toFixed(3)} kg</b>
          </div>
          {emptyBagWt > 0 && filledBagCount > 0 && (
            <div style={{ fontSize: 13 }}>
              <span style={{ color: "var(--ink-soft)" }}>Less empty bags:</span>{" "}
              <b style={{ color: "var(--ink-soft)" }}>−{(emptyBagWt * filledBagCount).toFixed(3)} kg ({filledBagCount} × {emptyBagWt.toFixed(4)} kg)</b>
            </div>
          )}
          <div style={{ fontSize: 13 }}>
            <span style={{ color: "var(--ink-soft)" }}>Net bag total:</span>{" "}
            <b style={{ color: ACCENT }}>{bagNetTotal.toFixed(3)} kg</b>
          </div>
          <div style={{ fontSize: 13, color: "var(--ink-soft)" }}>↑ Auto-fills BORIC ACID Added (kgs) above</div>
        </div>
        {bagMismatch && (
          <div style={{
            marginTop: 10, padding: "10px 14px", borderRadius: 8,
            background: "var(--warn-soft)", border: "1px solid var(--warn)",
            fontSize: 13, color: "var(--warn)", fontWeight: 600,
          }}>
            ⚠ BORIC ACID Added ({boricAcidAdded} kg) differs from bag total ({bagTotal.toFixed(3)} kg).
            Reconcile before saving.
          </div>
        )}
        {/* Empty Bag Weight — entered immediately after the 20-bag grid */}
        <div style={{ marginTop: 14, padding: "12px 16px", background: "var(--surface)", borderRadius: 8,
          border: "1px solid var(--line)", display: "flex", alignItems: "center", gap: 16, flexWrap: "wrap" }}>
          <div style={{ flex: 1, minWidth: 220 }}>
            <label style={{ fontSize: 13, fontWeight: 600 }}>Empty Bag Weight (kg)</label>
            <div style={{ fontSize: 11, color: "var(--ink-soft)", marginBottom: 6 }}>
              Weight of one empty bag. Decimal values allowed (e.g. 0.52, 1.26).
            </div>
            <NumericInput
              allowDecimal={true}
              placeholder="e.g. 0.52"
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
                ⚠ Empty Bag Weight cannot be negative.
              </div>
            )}
          </div>
          {emptyBagWeightKg !== "" && !isNaN(parseFloat(emptyBagWeightKg)) && parseFloat(emptyBagWeightKg) >= 0 && (
            <div style={{ fontSize: 13, color: "var(--ink-soft)" }}>
              Entered: <b style={{ color: ACCENT }}>{parseFloat(emptyBagWeightKg).toFixed(4)} kg</b>
            </div>
          )}
        </div>
      </div>

      {/* ── 4. PHASE A MIXING & HEATING ──────────────────────────────────── */}
      {/* ── 5. PHASE A OBSERVATIONS ──────────────────────────────────────── */}
      {/* Combined: Mixing Start/End, Heating Start/Stop, Total Added, Observations */}
      <div className="card">
        <SectionHeader title={t("secPhaseAMixHeat")} />

        {/* Mixing: Date + Start Time + End Time */}
        <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 8 }}>{t("phaseAMixingSubhead")}</div>
        <div className="row2" style={{ marginBottom: 8 }}>
          <div>
            <label>Mixing Date</label>
            <DateField value={mixingDate} onChange={setMixingDate} />
          </div>
          <div />
        </div>
        <div className="row2">
          <div><label>{t("startTime")}</label>
            <TimeField value={phaseAMixStart} onChange={setPhaseAMixStart} /></div>
          <div><label>{t("endTime")}</label>
            <TimeField value={phaseAMixEnd} onChange={setPhaseAMixEnd} /></div>
        </div>

        {/* Heating phase: Date + Start/Stop */}
        <div style={{ fontWeight: 600, fontSize: 13, marginTop: 14, marginBottom: 8 }}>{t("heatingSubhead")}</div>
        <div className="row2" style={{ marginBottom: 8 }}>
          <div>
            <label>Heating Date</label>
            <DateField value={heatingDate} onChange={setHeatingDate} />
          </div>
          <div />
        </div>
        <div className="row2">
          <div><label>{t("heatingStartTime")}</label>
            <TimeField value={heatingStart} onChange={setHeatingStart} /></div>
          <div><label>{t("heatingStopTime")}</label>
            <TimeField value={heatingStop} onChange={setHeatingStop} /></div>
        </div>

        {/* Maintaining phase: Date + Start/Stop */}
        <div style={{ fontWeight: 600, fontSize: 13, marginTop: 14, marginBottom: 8 }}>Maintaining</div>
        <div className="row2" style={{ marginBottom: 8 }}>
          <div>
            <label>Maintaining Date</label>
            <DateField value={maintainingDate} onChange={setMaintainingDate} />
          </div>
          <div />
        </div>
        <div className="row2">
          <div><label>Maintaining Start Time</label>
            <TimeField value={maintainingStart} onChange={setMaintainingStart} /></div>
          <div><label>Maintaining End Time</label>
            <TimeField value={maintainingStop} onChange={setMaintainingStop} /></div>
        </div>

        {/* Cooling phase: Date + Start/Stop */}
        <div style={{ fontWeight: 600, fontSize: 13, marginTop: 14, marginBottom: 8 }}>Cooling</div>
        <div className="row2" style={{ marginBottom: 8 }}>
          <div>
            <label>Cooling Date</label>
            <DateField value={coolingDate} onChange={setCoolingDate} />
          </div>
          <div />
        </div>
        <div className="row2">
          <div><label>Cooling Start Time</label>
            <TimeField value={coolingStart} onChange={setCoolingStart} /></div>
          <div><label>Cooling End Time</label>
            <TimeField value={coolingStop} onChange={setCoolingStop} /></div>
        </div>

        {/* Total Phase A Added */}
        <div className="row2" style={{ marginTop: 14 }}>
          <div>
            <label>{t("totalPhaseAAddedKgs")}</label>
            <input type="number" readOnly
              value={phaseAAdded > 0 ? phaseAAdded.toFixed(3) : ""}
              style={{ background: "var(--surface)", color: "var(--ink-soft)" }} />
          </div>
          <div />
        </div>

        {/* Phase A Observations text */}
        <label style={{ marginTop: 12 }}>Phase A Observations</label>
        <textarea rows={3} placeholder={t("phaseAObsPlaceholder2")}
          value={phaseAObs} onChange={e => setPhaseAObs(e.target.value)}
          style={{ width: "100%", resize: "vertical" }} />
      </div>

      {/* ── PHASE B (gated by chemist approval of Phase A) ──────────────── */}
      {showPhaseB ? (
      <fieldset disabled={cardStatus === "phase_b_pending" || isCompleted(cardStatus)} style={{ border: "none", padding: 0, margin: 0 }}>

      {/* ── 6. PHASE B — RAW MATERIALS ───────────────────────────────────── */}
      <div className="card">
        <SectionHeader title={t("secPhaseBRawMat")} />
        {renderTable(rowsB, updateRowB)}
      </div>

      {/* ── 7. PHASE B MIXING ─────────────────────────────────────────────── */}
      {/* ── 8. PHASE B OBSERVATIONS ──────────────────────────────────────── */}
      {/* Combined: Start Time, End Time, Total Added, Observations */}
      <div className="card">
        <SectionHeader title={t("secPhaseBMixing")} />
        {/* Row 1: Start Time + End Time */}
        <div className="row2">
          <div><label>{t("startTime")}</label>
            <TimeField value={phaseBMixStart} onChange={setPhaseBMixStart} /></div>
          <div><label>{t("endTime")}</label>
            <TimeField value={phaseBMixEnd} onChange={setPhaseBMixEnd} /></div>
        </div>
        {/* Row 2: Total Phase B Added */}
        <div className="row2" style={{ marginTop: 8 }}>
          <div>
            <label>{t("totalPhaseBAddedKgs")}</label>
            <input type="number" readOnly
              value={phaseBAdded > 0 ? phaseBAdded.toFixed(6) : ""}
              style={{ background: "var(--surface)", color: "var(--ink-soft)" }} />
          </div>
          <div />
        </div>
        {/* Phase B Observations text */}
        <label style={{ marginTop: 12 }}>Phase B Observations</label>
        <textarea rows={3} placeholder={t("phaseBObsPlaceholder2")}
          value={phaseBObs} onChange={e => setPhaseBObs(e.target.value)}
          style={{ width: "100%", resize: "vertical" }} />
      </div>

      {/* ── 9. TOTAL LOT WEIGHT ──────────────────────────────────────────── */}
      <div className="card">
        <SectionHeader title={t("secTotalLotWeight")} />
        <div className="field-hint" style={{ marginBottom: 10 }}>
          Phase A ({phaseAInstrTotal.toFixed(3)} kg) + Phase B ({phaseBInstrTotal.toFixed(6)} kg)
          = <b style={{ color: ACCENT }}>{calcLotWt.toFixed(3)} kg</b> (calculated from instruction totals)
        </div>
        <div className="row2">
          <div>
            <label>TOTAL LOT WT (kg) — confirmed actual</label>
            <NumericInput allowDecimal={true}
              placeholder={calcLotWt.toFixed(3)}
              value={totalLotKg}
              onChange={e => setTotalLotKg(e.target.value)} />
          </div>
          <div>
            <label>{t("totalLotLitres")}</label>
            <input type="number" step="any" placeholder="0"
              value={totalLotL}
              onChange={e => setTotalLotL(e.target.value)} />
          </div>
        </div>
      </div>

      </fieldset>
      ) : (
        <div style={{
          padding: "16px 20px", marginBottom: 16,
          background: "#f5f5f5", borderRadius: 10,
          border: "1px dashed #bbb",
          textAlign: "center", color: "var(--ink-soft)", fontSize: 13,
        }}>
          {lang === "hi"
            ? "🔒 फेज़ B केमिस्ट अनुमोदन के पश्चात् उपलब्ध होगा"
            : "🔒 Phase B will be available after the chemist approves Phase A"}
        </div>
      )}

      {/* ── Actions ───────────────────────────────────────────────────────── */}
      <JobCardPhaseActions
        status={cardStatus}
        isEdit={isEdit}
        submitting={submitting}
        isSinglePhase={false}
        lang={lang}
        accent={ACCENT}
        onSavePhaseA={() => handleSave("phase_a_pending")}
        onSaveDraft={() => handleSave("draft")}
        onSavePhaseB={() => handleSave("phase_b_pending")}
        onCancel={onDone}
      />
    </>
  );
}

