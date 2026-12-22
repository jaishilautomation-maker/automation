"use client";

// =============================================================================
// Lab QC — Raw Material QC
//
// A-20/1: Crude Sulphur only — dynamic form driven by qc_test_definitions
//
// A-20:   the 20 materials of the raw material specification RM-SPEC-01 (+ Sulphur Powder)
//   - Sulphur Powder → special branch: search qc_imports for A-20/1 source QC
//     by batch number. Shows imported QC read-only if found.
//   - Every other material → standard dynamic form from qc_test_definitions, with
//     the specification limit and a pass/fail badge per parameter (rm_qc_specs).
// =============================================================================

import { useEffect, useState, useCallback, useRef } from "react";
import { usePathname } from "next/navigation";
import Link from "next/link";
import { createClient } from "@/lib/supabase-browser";
import DateField from "@/components/DateField";
import NumericInput from '@/components/NumericInput';
import { useModule } from "@/lib/module-context";
import { useAuth } from "@/lib/auth-context";
import { useToast } from "@/lib/toast-context";
import { useFormDraft, draftKey } from "@/lib/use-form-draft";
import { evalFormula } from "@/lib/formula";
import { notifyQcFinalized } from "@/lib/qc-exchange/notify";
import QcFieldRenderer, { type PhotoUploadProps } from "@/components/QcFieldRenderer";
import QcSectionHeader from "@/components/QcSectionHeader";

// Decimal places for calculated results that must not use the default rounding.
const RESULT_DECIMALS: Record<string, number> = {
  heat_loss_percent: 3,
  ash_percent: 3,
  // Acidity is typically < 0.01 %; 4 d.p. so e.g. 0.0038 is not shown as 0.004.
  acidity_percent: 4,
  // Moisture: 3 d.p. (e.g. 0.039), not the 2 d.p. "%" default (0.04).
  moisture_percent: 3,
};

// Section a field belongs to: section_label (migration 079), else the label's
// "Purity: ..." prefix so the headers also appear before the migration is run.
function sectionOf(def: QcTestDefinition): string | null {
  if (def.section_label) return def.section_label;
  const m = /^([^:]{2,40}):\s/.exec(def.label);
  return m ? m[1].trim() : null;
}

// Drop the "Purity: " prefix when the field is shown under the "Purity" header.
function labelUnderSection(def: QcTestDefinition, section: string | null): QcTestDefinition {
  if (!section) return def;
  const prefix = new RegExp(`^${section.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*:\\s*`, "i");
  const label = def.label.replace(prefix, "");
  return label === def.label ? def : { ...def, label: label.charAt(0).toUpperCase() + label.slice(1) };
}
import type { PhotoUploaderHandle } from "@/components/PhotoUploader";
import type { Material, QcTestDefinition, RmQcSpec } from "@/lib/types";
import { notifyEvent } from "@/lib/notifications/notify-client";
import { notifyReport } from "@/lib/reports/notify-report-client";
import { buildRmQcEmail } from "@/lib/notifications/lab-qc-emails";
import { useFieldAudit } from "@/lib/use-field-audit";
import { flushPhotoUploads, PHOTO_UPLOAD_FAILED_MSG } from "@/lib/upload";
import { ANALYSIS_BY_KEY } from "@/lib/lab-qc/analysis-by";
import AnalysisBySelect from "@/components/AnalysisBySelect";
import {
  LEGACY_A20_RM_CODES, RM_QC_REQUIRES_RECEIPT, evalSpec, sortMaterials, specHeaderLine, summariseSpecs,
} from "@/lib/lab-qc/rm-spec";
import { useProductAdder, ADD_NEW_VALUE, ADD_NEW_LABEL } from "@/lib/use-product-adder";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------
interface BatchOption {
  id: string;
  batch_number: string;
  lot_number: string | null;
  production_date: string;
}

interface QcImportRow {
  id: string;
  source_factory: string;
  source_batch_number: string | null;
  material: string | null;
  test_result: string | null;
  qc_status: string;
  tested_at: string | null;
  finalized_at: string | null;
  transferred_at: string;
  payload: Record<string, unknown>;
  status: string;
}

interface SpecRow {
  parameter: string;
  parameter_label: string;
  unit: string | null;
  min_value: number | null;
  max_value: number | null;
  target_value: number | null;
  needs_verification: boolean;
}

type RiskStatus = "pass" | "fail" | "none";

type CrudeGrade = "A" | "B" | null;

// Synthetic "party" code seeded in migration 048 carrying the IS-6655 A-Grade
// incoming spec limits for Crude Sulphur. The chemist does NOT pick a grade —
// values are entered and the grade is auto-determined from them against these
// A-grade limits (see determineCrudeGrade below).
const CRUDE_A_GRADE_CODE = "SULPHUR_A_GRADE";

// IS-6655 purity band (% solubility in CS2) used to auto-grade a batch.
// A batch is only ever A or B — there is no reject outcome for crude sulphur.
const CRUDE_PURITY_A_MIN = 98.0;   // >= 98 and within A limits → A; else → B

// Oil incoming spec sheet: Appearance "Clear & Bright", Density 0.850–0.880,
// Viscosity "Report" (recorded, no limit).
const OIL_DENSITY_MIN = 0.850;
const OIL_DENSITY_MAX = 0.880;

// Small inline spec + pass/fail badge (mirrors the crude sulphur badge layout).
/**
 * Appearance dropdown: fixed options plus "Other…", which opens a text box.
 * The stored value is the chosen option or the typed text.
 */
function AppearanceSelect({ options, value, onChange, onCommit }: {
  options: string[];
  value: string;
  onChange: (v: string) => void;
  onCommit?: (v: string) => void;
}) {
  const [other, setOther] = useState(false);
  const isOther = other || (value !== "" && !options.includes(value));
  return (
    <>
      <select
        value={isOther ? "__other__" : value}
        onChange={e => {
          const v = e.target.value;
          if (v === "__other__") { setOther(true); onChange(""); }
          else { setOther(false); onChange(v); onCommit?.(v); }
        }}
      >
        <option value="">— Select —</option>
        {options.map(o => <option key={o} value={o}>{o}</option>)}
        <option value="__other__">Other…</option>
      </select>
      {isOther && (
        <input type="text" placeholder="Type appearance" style={{ marginTop: 6 }}
          value={value}
          onChange={e => onChange(e.target.value)}
          onBlur={e => onCommit?.(e.target.value)} />
      )}
    </>
  );
}

function SpecBadge({ specText, status, needsVerification }: {
  specText: string;
  status: RiskStatus;
  needsVerification?: boolean;
}) {
  const color = status === "pass" ? "var(--ok)" : status === "fail" ? "#c0392b" : "var(--ink-soft)";
  const label = status === "pass" ? "✓ Pass" : status === "fail" ? "✗ Fail" : "—";
  return (
    <div style={{ fontSize: 12, lineHeight: 1.4 }}>
      <div style={{ color: "var(--ink-soft)" }}>
        Spec: <strong>{specText}</strong>
        {needsVerification && (
          <span title="Spec needs verification against the physical sheet"
            style={{ color: "var(--warn)", marginLeft: 4 }}>⚠</span>
        )}
      </div>
      <div style={{ color, fontWeight: 700 }}>{label}</div>
    </div>
  );
}

const isA20_1 = process.env.NEXT_PUBLIC_FACTORY_CODE === "A20_1";

// A-20/1 QC type
type QcRmType = "crude_sulphur" | "oil" | "custom";


export default function RmQcPage() {
  const { user, profile } = useAuth();
  const { showToast } = useToast();
  const { activeFactory } = useModule();
  const supabase = createClient();

  // ── Draft autosave ──────────────────────────────────────────────────────
  const pathname = usePathname();
  interface DraftShape {
    qcRmType: QcRmType;
    crudeInvoiceNumber: string;
    values: Record<string, string>;
    testDate: string;
    remarks: string;
    oilBatchNumber: string;
    oilAppearance: string;
    oilMass: string;
    oilVolume: string;
    oilViscosity: string;
    lotNumber: string;
  }
  const draft = useFormDraft<DraftShape>(
    draftKey(pathname, activeFactory?.id, user?.id),
  );
  const d0 = draft.restored;
  // One-time snapshot of the restored draft (captured at mount). The defs-load
  // effect seeds `values` from this, NOT the live `d0`, so autosaves don't
  // re-seed and clobber what the user is typing.
  const [initialDraft] = useState<DraftShape | null>(() => draft.restored);

  // A-20/1 type selector
  const [qcRmType, setQcRmType] = useState<QcRmType>(d0?.qcRmType ?? "crude_sulphur");

  const [materials, setMaterials]     = useState<Material[]>([]);
  const [loadingMats, setLoadingMats] = useState(true);
  const [materialId, setMaterialId]   = useState("");
  const [batchId, setBatchId]         = useState("");
  // A-20: debounced batch number lookup (replaces dropdown)
  const [batchNumber, setBatchNumber]   = useState("");
  const [lotNumber, setLotNumber]       = useState(d0?.lotNumber ?? "");
  const [batchLookupState, setBatchLookupState] = useState<
    "idle" | "searching" | "found" | "not_found"
  >("idle");
  const [lookedUpBatch, setLookedUpBatch] = useState<BatchOption | null>(null);
  const batchDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // A-20/1 Crude Sulphur: invoice number resolved against rm_receipts.
  // No auto-create — the chemist must enter an invoice that was already
  // registered in the RM Receipt activity.
  const [crudeInvoiceNumber, setCrudeInvoiceNumber] = useState(d0?.crudeInvoiceNumber ?? "");
  const [resolvingInvoice, setResolvingInvoice]     = useState(false);
  const [receiptLinkError, setReceiptLinkError]     = useState<string | null>(null);
  // Pulled read-only from the matched rm_receipts row on successful link.
  const [linkedReceipt, setLinkedReceipt] = useState<{
    id: string;
    supplier_name: string;
    received_date: string;
    quantity: number;
    unit: string;
  } | null>(null);
  // Crude Sulphur A-grade specs — auto-loaded (no grade selector). Drives the
  // inline per-parameter spec + pass/fail badge and the auto-determined grade.
  const [crudeSpecs, setCrudeSpecs] = useState<SpecRow[]>([]);
  const [testDefs, setTestDefs]       = useState<QcTestDefinition[]>([]);
  // A-20: specification limits of the selected material (rm_qc_specs, migration 042).
  const [rmSpecs, setRmSpecs]         = useState<RmQcSpec[]>([]);
  const [loadingDefs, setLoadingDefs] = useState(false);
  const [values, setValues]           = useState<Record<string, string>>({});
  const [testDate, setTestDate]       = useState(d0?.testDate ?? new Date().toISOString().slice(0, 10));
  // Who physically ran the analysis (login user stays authoritative as chemist_id).
  // Stored in test_results.analysis_by.
  const [analysisBy, setAnalysisBy]   = useState("");
  // Chemist name is taken from the logged-in user (profile.full_name) — no
  // manual entry. Used only for email/sheet display; chemist_id = user.id
  // remains the authoritative identity on the record.
  const chemistName = profile?.full_name ?? "";
  const [remarks, setRemarks]         = useState(d0?.remarks ?? "");
  // Crude Sulphur: QC already saved for the typed invoice. Its inputs are loaded
  // back into the form and Save updates that record instead of adding a new one.
  const [existingRmQc, setExistingRmQc] = useState<{ id: string; testDate: string } | null>(null);
  const loadedFromSavedRef = useRef(false);
  const [submitting, setSubmitting]   = useState(false);

  // Oil QC fields
  const [oilBatchNumber, setOilBatchNumber] = useState(d0?.oilBatchNumber ?? "");
  const [oilAppearance, setOilAppearance]   = useState(d0?.oilAppearance ?? "");
  const [oilMass, setOilMass]               = useState(d0?.oilMass ?? "");
  const [oilVolume, setOilVolume]           = useState(d0?.oilVolume ?? "");
  const [oilViscosity, setOilViscosity]     = useState(d0?.oilViscosity ?? "");
  const [oilSubmitting, setOilSubmitting]   = useState(false);
  // Oil QC already saved for the typed batch number: its values are loaded
  // back and Save updates that record (same as Crude Sulphur invoices).
  const [existingOilQc, setExistingOilQc]   = useState<{ id: string; testDate: string } | null>(null);
  const [oilLookingUp, setOilLookingUp]     = useState(false);
  const oilLoadedRef = useRef(false);

  const oilDensity = (parseFloat(oilMass) && parseFloat(oilVolume))
    ? (parseFloat(oilMass) / parseFloat(oilVolume)).toFixed(4)
    : "";

  // Oil QC spec check (fixed spec sheet — Appearance "Clear & Bright",
  // Density 0.850–0.880, Viscosity is "Report" so no pass/fail).
  const oilAppearanceStatus: RiskStatus = (() => {
    const t = oilAppearance.trim().toLowerCase();
    if (!t) return "none";
    const normalized = t.replace(/\band\b/g, "&").replace(/\s+/g, " ");
    return normalized.includes("clear") && normalized.includes("bright")
      ? "pass" : "fail";
  })();
  const oilDensityStatus: RiskStatus = (() => {
    if (!oilDensity) return "none";
    const v = parseFloat(oilDensity);
    if (isNaN(v)) return "none";
    return v >= OIL_DENSITY_MIN && v <= OIL_DENSITY_MAX ? "pass" : "fail";
  })();
  const oilEvaluated: RiskStatus[] = [oilAppearanceStatus, oilDensityStatus].filter(s => s !== "none");
  const oilOverallStatus: RiskStatus =
    oilEvaluated.length === 0 ? "none" : oilEvaluated.some(s => s === "fail") ? "fail" : "pass";

  // Sulphur Powder cross-factory state (A-20 only)
  const [spBatchSearch, setSpBatchSearch]       = useState("");
  const [spSearching, setSpSearching]           = useState(false);
  const [spImport, setSpImport]                 = useState<QcImportRow | null>(null);
  const [spNotFound, setSpNotFound]             = useState(false);
  const [spImporting, setSpImporting]           = useState(false);
  const [spImportedBatchId, setSpImportedBatchId] = useState<string | null>(null);

  const uploaderRefs = useRef<Record<string, PhotoUploaderHandle | null>>({});
  const audit = useFieldAudit();

  // Autosave the live form state on every change (debounced inside the hook).
  const draftSave = draft.save;
  useEffect(() => {
    draftSave({
      qcRmType, crudeInvoiceNumber, values, testDate, remarks,
      oilBatchNumber, oilAppearance, oilMass, oilVolume, oilViscosity, lotNumber,
    });
  }, [qcRmType, crudeInvoiceNumber, values, testDate, remarks,
      oilBatchNumber, oilAppearance, oilMass, oilVolume, oilViscosity, lotNumber, draftSave]);

  const selectedMaterial = materials.find(m => m.id === materialId);
  const isSulphurPowder  = selectedMaterial?.code === "SULPHUR_POWDER";

  // ---------------------------------------------------------------------------
  // Load materials
  // ---------------------------------------------------------------------------
  // A-20: every material flagged is_a20_rm (migration 042, incl. ones users add
  // with "+ Add new product"), A-Z. Before 042 runs the previous fixed list is used.
  async function loadA20Materials() {
    const sb = createClient();
    const primary = await sb.from("materials").select("*").eq("is_a20_rm", true).eq("is_active", true);
    let list = (primary.data ?? []) as Material[];
    if (primary.error || list.length === 0) {
      const legacy = await sb.from("materials").select("*").in("code", LEGACY_A20_RM_CODES).eq("is_active", true);
      list = (legacy.data ?? []) as Material[];
    }
    setMaterials(sortMaterials(list));
    setLoadingMats(false);
  }

  // Selecting a material resets the batch + form (also used after "+ Add new product").
  function pickMaterial(id: string) {
    setMaterialId(id);
    setSpImport(null); setSpNotFound(false); setSpBatchSearch(""); setSpImportedBatchId(null);
    setBatchId(""); setBatchNumber(""); setBatchLookupState("idle"); setLookedUpBatch(null);
    setValues({});
  }

  // Bumped after specs are edited so the form fields and limits reload.
  const [reloadTick, setReloadTick] = useState(0);

  const adder = useProductAdder("material", async (item, mode) => {
    await loadA20Materials();
    if (mode === "create") pickMaterial(item.id);
    setReloadTick(t => t + 1);
  });

  useEffect(() => {
    const sb = createClient();
    if (isA20_1) {
      // For custom A-20/1 materials, load from materials table then fall through
      // to the standard defs-driven form used by A-20.
      if (qcRmType === "custom") {
        const sb = createClient();
        sb.from("materials").select("*")
          .eq("is_a20_rm", true).eq("is_custom", true).eq("is_active", true).order("name")
          .then(({ data }) => {
            setMaterials((data ?? []) as Material[]);
            setLoadingMats(false);
          });
        return;
      }
      sb.from("materials").select("*").eq("code", "SULPHUR_CRUDE").eq("is_active", true)
        .maybeSingle()
        .then(({ data }) => {
          if (data) { setMaterials([data as Material]); setMaterialId((data as Material).id); }
          setLoadingMats(false);
        });
    } else {
      const id = setTimeout(() => { void loadA20Materials(); }, 0);
      return () => clearTimeout(id);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qcRmType]);

  // ---------------------------------------------------------------------------
  // A-20: debounced batch lookup — 400 ms after last keystroke.
  // Batch MUST already exist (created in RM Receipt). Never auto-created here.
  // ---------------------------------------------------------------------------
  useEffect(() => {
    if (isA20_1 || !materialId || isSulphurPowder || !activeFactory) return;
    const bn = batchNumber.trim();
    if (!bn) {
      setBatchLookupState("idle");
      setLookedUpBatch(null);
      setBatchId("");
      return;
    }
    setBatchLookupState("searching");
    if (batchDebounceRef.current) clearTimeout(batchDebounceRef.current);
    batchDebounceRef.current = setTimeout(async () => {
      const { data } = await supabase
        .from("batches")
        .select("id, batch_number, lot_number, production_date")
        .eq("factory_id", activeFactory.id)
        .eq("material_id", materialId)
        .eq("batch_number", bn)
        .maybeSingle();
      if (data) {
        setLookedUpBatch(data as BatchOption);
        setBatchId(data.id);
        setBatchLookupState("found");
      } else {
        setLookedUpBatch(null);
        setBatchId("");
        setBatchLookupState("not_found");
      }
    }, 400);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [batchNumber, materialId, activeFactory, isSulphurPowder]);

  // ---------------------------------------------------------------------------
  // A-20: load the specification limits of the selected material.
  // Missing table / no rows (migration 042 not run) just means no badges.
  // ---------------------------------------------------------------------------
  useEffect(() => {
    let cancelled = false;
    (async () => {
      await Promise.resolve();
      if (cancelled) return;
      if (isA20_1 || !materialId || isSulphurPowder) { setRmSpecs([]); return; }
      const { data, error } = await supabase.from("rm_qc_specs").select("*")
        .eq("material_id", materialId).eq("is_active", true).order("sort_order");
      if (!cancelled) setRmSpecs(error ? [] : ((data ?? []) as RmQcSpec[]));
    })();
    return () => { cancelled = true; };
  }, [materialId, isSulphurPowder, supabase, reloadTick]);

  // ---------------------------------------------------------------------------
  // Load test definitions
  // ---------------------------------------------------------------------------
  useEffect(() => {
    if (!materialId || isSulphurPowder) { setTestDefs([]); setValues({}); return; }
    setLoadingDefs(true);
    supabase.from("qc_test_definitions").select("*")
      .eq("material_id", materialId).eq("phase", "none").eq("is_active", true)
      .order("sort_order")
      .then(({ data }) => {
        const defs = (data ?? []) as QcTestDefinition[];
        setTestDefs(defs);
        const init: Record<string, string> = {};
        defs.forEach(d => { init[d.test_key] = ""; });
        // Merge any saved draft values over the blank init so restored input
        // survives a tab/browser close (one-time; see initialDraft).
        setValues({ ...init, ...(initialDraft?.values ?? {}) });
        setLoadingDefs(false);
      });
  }, [materialId, isSulphurPowder, supabase, initialDraft, reloadTick]);

  // ---------------------------------------------------------------------------
  // Crude Sulphur: auto-load the IS-6655 A-grade specs (no grade selector).
  // The chemist enters values and the grade is determined from them; these
  // A-grade limits drive both the inline per-parameter badge and the grade calc.
  // Uses the same coa_customer_specs table as Batch Analysis.
  // ---------------------------------------------------------------------------
  useEffect(() => {
    if (!isA20_1 || qcRmType !== "crude_sulphur") { setCrudeSpecs([]); return; }
    supabase
      .from("coa_customer_specs")
      .select("parameter, parameter_label, unit, min_value, max_value, target_value, needs_verification")
      .eq("party_code", CRUDE_A_GRADE_CODE)
      .eq("is_active", true)
      .then(({ data }) => setCrudeSpecs((data ?? []) as SpecRow[]));
  }, [qcRmType, supabase]);

  // ---------------------------------------------------------------------------
  // Sulphur Powder: search qc_imports by batch number
  // ---------------------------------------------------------------------------
  const searchSulphurQc = useCallback(async () => {
    const q = spBatchSearch.trim();
    if (!q) { showToast("Enter a batch number to search.", true); return; }

    setSpSearching(true);
    setSpImport(null);
    setSpNotFound(false);

    // Read qc_imports from the SAME project the /receive route writes to.
    // Both are now bound to NEXT_PUBLIC_SUPABASE_URL (the single A-20 project),
    // so a synced row is always visible to this lookup.

    // Match on batch number. Use a case-insensitive exact match and take the
    // most recent active row — there can be more than one if the source QC was
    // re-sent, and requiring exactly one would otherwise error.
    const { data, error } = await supabase
      .from("qc_imports")
      .select("*")
      .ilike("source_batch_number", q)
      .eq("status", "active")
      .order("transferred_at", { ascending: false })
      .limit(1);

    setSpSearching(false);
    if (error) { showToast("Search failed: " + error.message, true); return; }
    if (data && data.length > 0) {
      setSpImport(data[0] as QcImportRow);
      // Has this Sulphur Powder batch already been registered locally in A-20?
      if (activeFactory) {
        const { data: existing } = await supabase
          .from("batches")
          .select("id")
          .eq("factory_id", activeFactory.id)
          .ilike("batch_number", q)
          .maybeSingle();
        setSpImportedBatchId(existing?.id ?? null);
      }
    } else {
      setSpNotFound(true);
    }
  }, [spBatchSearch, supabase, showToast, activeFactory]);

  // ---------------------------------------------------------------------------
  // Sulphur Powder: register the looked-up A-20/1 batch locally in A-20.
  //
  // A-20 does NOT create its own rm_qc row for Sulphur Powder (QC is owned by
  // A-20/1). Instead we register the batch as an A-20 `batches` row so it is
  // usable downstream (Product QC, production), traceable to the A-20/1 source
  // by batch number. No FK to the A-20/1 batch is possible (separate project),
  // so the link is the shared batch number.
  // ---------------------------------------------------------------------------
  const importSulphurBatch = useCallback(async () => {
    if (!user || !activeFactory) { showToast("Session error — refresh.", true); return; }
    if (!spImport) return;
    if (!isSulphurPowder || !materialId) { showToast("Select Sulphur Powder first.", true); return; }

    const bn = (spImport.source_batch_number ?? spBatchSearch).trim();
    if (!bn) { showToast("No batch number to import.", true); return; }

    setSpImporting(true);
    try {
      // Idempotent: reuse an existing local batch with the same number.
      const { data: existing } = await supabase
        .from("batches")
        .select("id")
        .eq("factory_id", activeFactory.id)
        .ilike("batch_number", bn)
        .maybeSingle();

      if (existing) {
        setSpImportedBatchId(existing.id);
        showToast("Batch already registered in A-20 ✓");
        return;
      }

      const prodDate = spImport.tested_at
        ? String(spImport.tested_at).slice(0, 10)
        : new Date().toISOString().slice(0, 10);

      const { data: newBatch, error } = await supabase
        .from("batches")
        .insert({
          batch_number:    bn,
          factory_id:      activeFactory.id,
          material_id:     materialId,       // Sulphur Powder
          product_id:      null,
          batch_type:      "rm",
          production_date: prodDate,
          quantity:        null,
          unit:            null,
          source_batch_id: null,             // A-20/1 batch lives in another project
          created_by:      user.id,
        })
        .select("id")
        .single();

      if (error || !newBatch) {
        showToast("Could not register batch: " + (error?.message ?? "unknown"), true);
        return;
      }
      setSpImportedBatchId(newBatch.id);
      showToast("Sulphur Powder batch registered in A-20 ✓");
    } catch {
      showToast("Network error — try again.", true);
    } finally {
      setSpImporting(false);
    }
  }, [user, activeFactory, spImport, isSulphurPowder, materialId, spBatchSearch, supabase, showToast]);

  // ---------------------------------------------------------------------------
  // Field change
  // ---------------------------------------------------------------------------
  const handleChange = useCallback((key: string, val: string) => {
    setValues(prev => {
      const next = { ...prev, [key]: val };
      testDefs.filter(d => d.is_calculated && d.formula).forEach(d => {
        // Fixed decimals per result (default: 2 for "%" results):
        //   Heat Loss 4 (small %, e.g. 0.0740), Ash Content 3 (e.g. 0.043).
        const dp = RESULT_DECIMALS[d.test_key];
        const result = evalFormula(d.formula!, next, d.unit, dp);
        next[d.test_key] = result === null ? "" : dp != null ? result.toFixed(dp) : String(result);
      });
      return next;
    });
  }, [testDefs]);

  // ---------------------------------------------------------------------------
  // Crude Sulphur: per-parameter spec lookup + pass/fail (mirrors Batch Analysis)
  // ---------------------------------------------------------------------------
  const crudeSpecFor = useCallback(
    (paramKey: string): SpecRow | undefined => crudeSpecs.find(s => s.parameter === paramKey),
    [crudeSpecs]
  );

  const crudeStatusFor = useCallback(
    (paramKey: string, rawVal: string): RiskStatus => {
      const spec = crudeSpecFor(paramKey);
      if (!spec) return "none";
      const v = parseFloat(rawVal);
      if (rawVal === "" || isNaN(v)) return "none";
      if (spec.min_value != null && v < spec.min_value) return "fail";
      if (spec.max_value != null && v > spec.max_value) return "fail";
      return "pass";
    },
    [crudeSpecFor]
  );

  const crudeSpecText = useCallback((s: SpecRow): string => {
    const parts: string[] = [];
    if (s.min_value != null) parts.push(`min ${s.min_value}`);
    if (s.max_value != null) parts.push(`max ${s.max_value}`);
    const base = parts.join(" · ") || "—";
    return s.target_value != null ? `${base} (target ${s.target_value})` : base;
  }, []);

  const buildCrudeSpecBadge = useCallback((paramKey: string): React.ReactNode => {
    const spec = crudeSpecFor(paramKey);
    if (!spec) return null;
    const raw = values[paramKey] ?? "";
    const st = crudeStatusFor(paramKey, raw);
    const color = st === "pass" ? "var(--ok)" : st === "fail" ? "#c0392b" : "var(--ink-soft)";
    const label = st === "pass" ? "✓ Pass" : st === "fail" ? "✗ Fail" : "—";
    return (
      <div style={{ fontSize: 12, lineHeight: 1.4 }}>
        <div style={{ color: "var(--ink-soft)" }}>
          Spec: <strong>{crudeSpecText(spec)}</strong>
          {spec.needs_verification && (
            <span title="Spec needs verification against the physical sheet"
              style={{ color: "var(--warn)", marginLeft: 4 }}>⚠</span>
          )}
        </div>
        <div style={{ color, fontWeight: 700 }}>{label}</div>
      </div>
    );
  }, [crudeSpecFor, crudeStatusFor, values, crudeSpecText]);

  // Per-parameter A-grade pass/fail across crude parameters that have a spec + value
  const crudeEvaluatedRows = crudeSpecs
    .map(s => ({ status: crudeStatusFor(s.parameter, values[s.parameter] ?? "") }))
    .filter(r => r.status !== "none");
  const crudeAnyFail = crudeEvaluatedRows.some(r => r.status === "fail");
  const crudeAllWithinA =
    crudeEvaluatedRows.length > 0 && !crudeAnyFail;

  // --------------------------------------------------------------------------
  // Auto-determine grade from ENTERED values (IS-6655) — no upfront selection.
  // Crude sulphur readings are consistently above the lowest bound, so there is
  // no "Reject" outcome: a batch is either A or B. Any exceptional low reading
  // is captured as B (the safety-side catch-all) rather than rejected.
  //   A    → purity ≥ 98 AND every A-grade limit met (acidity/ash/heat-loss)
  //   B    → anything else (purity < 98, or ≥ 98 with an A limit exceeded)
  //   null → purity not yet entered (nothing to grade)
  // --------------------------------------------------------------------------
  const crudeGrade: CrudeGrade = (() => {
    const purityRaw = values["purity_percent"] ?? "";
    const purity = parseFloat(purityRaw);
    if (purityRaw === "" || isNaN(purity)) return null;
    if (purity >= CRUDE_PURITY_A_MIN && crudeAllWithinA) return "A";
    return "B";
  })();

  // ---------------------------------------------------------------------------
  // Crude Sulphur: resolve invoice number against an EXISTING rm_receipts row.
  //
  // Flow:
  //   1. Look up batches.batch_number = invoice (A-20/1 RM Receipt stores the
  //      invoice number as the batch number, not in rm_receipts.invoice_number).
  //   2. If no batch found → show error, keep test fields locked.
  //   3. If batch found but no rm_receipts row for that batch_id → same error.
  //   4. If rm_receipts row found → pull supplier/date/qty read-only, set
  //      batchId and linkedReceipt. Never auto-create a batch here.
  // ---------------------------------------------------------------------------
  const resolveCrudeInvoice = useCallback(async () => {
    const inv = crudeInvoiceNumber.trim();
    if (!inv) { setBatchId(""); setLinkedReceipt(null); setReceiptLinkError(null); return; }
    if (!activeFactory || !user || !materialId) { setBatchId(""); return; }
    setResolvingInvoice(true);
    setReceiptLinkError(null);
    setLinkedReceipt(null);
    setBatchId("");
    setExistingRmQc(null);
    try {
      // Step 1: find the batch by invoice number (stored as batch_number).
      const { data: batchRow } = await supabase
        .from("batches")
        .select("id")
        .eq("factory_id", activeFactory.id)
        .eq("batch_number", inv)
        .maybeSingle();

      if (!batchRow) {
        setReceiptLinkError(
          `No receipt found for invoice "${inv}" — create it in Raw Material Receipt first.`
        );
        return;
      }

      // Step 2: require an rm_receipts row for this batch.
      const { data: receiptRow } = await supabase
        .from("rm_receipts")
        .select("id, supplier_name, received_date, quantity, unit")
        .eq("batch_id", batchRow.id)
        .eq("factory_id", activeFactory.id)
        .maybeSingle();

      if (!receiptRow) {
        setReceiptLinkError(
          `Invoice "${inv}" has no receipt record — create it in Raw Material Receipt first.`
        );
        return;
      }

      // Success — lock the form to this receipt.
      setBatchId(batchRow.id);
      setLinkedReceipt({
        id:            receiptRow.id,
        supplier_name: receiptRow.supplier_name,
        received_date: receiptRow.received_date,
        quantity:      receiptRow.quantity,
        unit:          receiptRow.unit,
      });

      // Step 3: QC already saved for this invoice → load its inputs back.
      const { data: prev } = await supabase
        .from("rm_qc")
        .select("id, test_date, test_results, remarks")
        .eq("batch_id", batchRow.id)
        .eq("factory_id", activeFactory.id)
        .eq("material_id", materialId)
        .order("submitted_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (prev) {
        const tr = (prev.test_results ?? {}) as Record<string, unknown>;
        setValues(cur => {
          const next = { ...cur };
          for (const k of Object.keys(next)) {
            const v = tr[k];
            next[k] = v === undefined || v === null ? "" : String(v);
          }
          return next;
        });
        const by = tr[ANALYSIS_BY_KEY];
        setAnalysisBy(typeof by === "string" ? by : "");
        if (prev.test_date) setTestDate(String(prev.test_date));
        setRemarks((prev.remarks as string | null) ?? "");
        setExistingRmQc({ id: prev.id as string, testDate: String(prev.test_date ?? "") });
        loadedFromSavedRef.current = true;
      } else if (loadedFromSavedRef.current) {
        // Switched from a saved invoice to a new one: don't carry its values over.
        setValues(cur => Object.fromEntries(Object.keys(cur).map(k => [k, ""])));
        setAnalysisBy("");
        setRemarks("");
        loadedFromSavedRef.current = false;
      }
    } catch {
      setReceiptLinkError("Network error resolving invoice — try again.");
    } finally {
      setResolvingInvoice(false);
    }
  }, [crudeInvoiceNumber, activeFactory, user, materialId, supabase]);

  // ---------------------------------------------------------------------------
  // A-20/1 Oil: typed batch number that already has an Oil QC → load it back.
  // Oil QC rows have material_id NULL (oil has no materials row).
  // ---------------------------------------------------------------------------
  const resolveOilBatch = useCallback(async () => {
    const bn = oilBatchNumber.trim();
    setExistingOilQc(null);
    if (!bn || !activeFactory) return;
    setOilLookingUp(true);
    try {
      const { data: b } = await supabase.from("batches").select("id")
        .eq("factory_id", activeFactory.id).eq("batch_number", bn).maybeSingle();
      const { data: prev } = b
        ? await supabase.from("rm_qc").select("id, test_date, test_results, remarks")
            .eq("batch_id", b.id).eq("factory_id", activeFactory.id).is("material_id", null)
            .order("submitted_at", { ascending: false }).limit(1).maybeSingle()
        : { data: null };
      if (prev) {
        const tr = (prev.test_results ?? {}) as Record<string, unknown>;
        const s = (k: string) => (tr[k] == null ? "" : String(tr[k]));
        setOilAppearance(s("appearance"));
        setOilMass(s("mass_g"));
        setOilVolume(s("volume_ml"));
        setOilViscosity(s("viscosity"));
        setAnalysisBy(s(ANALYSIS_BY_KEY));
        if (prev.test_date) setTestDate(String(prev.test_date));
        setRemarks((prev.remarks as string | null) ?? "");
        setExistingOilQc({ id: prev.id as string, testDate: String(prev.test_date ?? "") });
        oilLoadedRef.current = true;
      } else if (oilLoadedRef.current) {
        // Moved from a saved batch to a new one: don't carry its values over.
        setOilAppearance(""); setOilMass(""); setOilVolume(""); setOilViscosity("");
        setAnalysisBy(""); setRemarks("");
        oilLoadedRef.current = false;
      }
    } finally {
      setOilLookingUp(false);
    }
  }, [oilBatchNumber, activeFactory, supabase]);

  // ---------------------------------------------------------------------------
  // Submit (non-Sulphur Powder materials)
  // ---------------------------------------------------------------------------
  const handleSubmit = async () => {
    if (!user || !activeFactory) { showToast("Session error — refresh.", true); return; }
    if (!materialId) { showToast("Select a material.", true); return; }
    // A-20/1 (crude sulphur invoice) always needs its receipt. A-20 only while RM_QC_REQUIRES_RECEIPT.
    if (!batchId && (isA20_1 || RM_QC_REQUIRES_RECEIPT)) { showToast("Enter a valid batch number.", true); return; }
    if (!batchId && !batchNumber.trim()) { showToast("Enter a batch number.", true); return; }

    setSubmitting(true);
    try {
      // Delinked from Raw Material Receipt: use the batch if it exists, else create it.
      let effectiveBatchId = batchId;
      const effectiveBatchNo = lookedUpBatch?.batch_number ?? batchNumber.trim().replace(/\s+/g, " ");
      if (!effectiveBatchId) {
        const existing = await supabase.from("batches").select("id")
          .eq("factory_id", activeFactory.id).eq("batch_number", effectiveBatchNo).maybeSingle();
        if (existing.data) {
          effectiveBatchId = existing.data.id as string;
          // Update lot number if provided
          if (lotNumber.trim()) {
            await supabase.from("batches").update({ lot_number: lotNumber.trim() })
              .eq("id", effectiveBatchId);
          }
        } else {
          const ins = await supabase.from("batches").insert({
            batch_number:    effectiveBatchNo,
            lot_number:      lotNumber.trim() || null,
            factory_id:      activeFactory.id,
            material_id:     materialId,
            product_id:      null,
            batch_type:      "rm",
            production_date: testDate,
            quantity:        null,
            unit:            null,
            source_batch_id: null,
            created_by:      user.id,
          }).select("id").single();
          if (ins.error || !ins.data) {
            // lost a race with another save of the same batch number: use theirs
            const again = await supabase.from("batches").select("id")
              .eq("factory_id", activeFactory.id).eq("batch_number", effectiveBatchNo).maybeSingle();
            if (!again.data) { showToast("Could not save the batch: " + (ins.error?.message ?? "unknown"), true); return; }
            effectiveBatchId = again.data.id as string;
          } else {
            effectiveBatchId = ins.data.id as string;
          }
        }
      }

      const testResults: Record<string, number | string | boolean> = {};
      testDefs.forEach(d => {
        const raw = values[d.test_key];
        if (raw === "" || raw === undefined) return;
        if (d.input_type === "number") {
          const n = parseFloat(raw); if (!isNaN(n)) testResults[d.test_key] = n;
        } else if (d.input_type === "boolean") {
          testResults[d.test_key] = raw === "true";
        } else {
          testResults[d.test_key] = raw;
        }
      });

      // Crude Sulphur: persist the auto-determined IS-6655 grade alongside the
      // raw values so it flows to the DB, email, and sheet.
      if (analysisBy) testResults[ANALYSIS_BY_KEY] = analysisBy;

      // A-20: overall result against the raw material specification (pass when
      // every evaluated parameter is within its limit).
      if (!isA20_1 && rmSpecSummary.result) testResults["spec_result"] = rmSpecSummary.result;
      const isCrudeSulphur = isA20_1 && qcRmType === "crude_sulphur";
      if (isCrudeSulphur && crudeGrade) {
        testResults["incoming_grade"] = crudeGrade;
      }

      // Crude Sulphur invoice that already has a QC record → update it in place
      // (chemists may update rm_qc since migration 104).
      const updatingId = isCrudeSulphur && existingRmQc && effectiveBatchId === batchId ? existingRmQc.id : null;
      const resaved = !!updatingId;
      const { data: newRow, error } = updatingId
        ? await supabase.from("rm_qc").update({
            test_date:     testDate,
            appearance:    values["appearance"] ?? null,
            test_results:  testResults,
            remarks:       remarks.trim() || null,
            receipt_id:    linkedReceipt?.id ?? null,
            updated_by:    user.id,
          }).eq("id", updatingId).select("id").single()
        : await supabase.from("rm_qc").insert({
            batch_id:             effectiveBatchId,
            factory_id:           activeFactory.id,
            material_id:          materialId,
            chemist_id:           user.id,
            test_date:            testDate,
            appearance:           values["appearance"] ?? null,
            appearance_ok:        null,
            test_results:         testResults,
            remarks:              remarks.trim() || null,
            // Receipt link (migration 060) — authoritative link to the rm_receipts row.
            receipt_id:           linkedReceipt?.id ?? null,
          }).select("id").single();

      if (error || !newRow) {
        // An update blocked by RLS returns no row (migration 104 not applied).
        const hint = updatingId ? " (no permission to update this record — ask admin to apply migration 104)" : "";
        showToast("Could not save: " + (error?.message ?? "unknown") + hint, true); return;
      }

      if (!await flushPhotoUploads(Object.values(uploaderRefs.current), newRow.id)) showToast(PHOTO_UPLOAD_FAILED_MSG, true);
      // Flush field-level audit log (one batched INSERT)
      await audit.flush(supabase, user.id, "rm_qc", newRow.id);

      // Fire-and-forget: generate + email the filled incoming-inspection report.
      void notifyReport({ source: "rm_qc", recordId: newRow.id });

      void notifyQcFinalized({
        sourceTable:   "rm_qc",
        sourceRecordId: newRow.id,
        factoryId:     activeFactory.id,
        batchId:       effectiveBatchId,
        overallResult: "pending",
        testDate:      testDate,
        testResults:   testResults,
        extra:         { material_name: selectedMaterial?.name ?? null, appearance: values["appearance"] ?? null, remarks: remarks.trim() || null },
      });

      // Fire-and-forget email
      const nowISO = new Date().toISOString();
      const selectedBatch = lookedUpBatch;
      const { subject: rmqcSubj, html: rmqcHtml } = buildRmQcEmail({
        materialName:    selectedMaterial?.name ?? "Raw Material",
        // Crude Sulphur email carries no Batch row (identified by invoice/receipt).
        batchNumber:     isCrudeSulphur ? null : (selectedBatch?.batch_number ?? effectiveBatchNo),
        testDate:        testDate,
        chemistName:     chemistName.trim() || null,
        grade:           isCrudeSulphur ? crudeGrade : null,
        testResults,
        remarks:         remarks.trim() || null,
        submittedByName: profile?.full_name ?? "—",
        submittedAt:     nowISO,
      });
      void notifyEvent({
        eventType: "lab_qc_rm_qc",
        subject: rmqcSubj,
        html: rmqcHtml,
        factoryId: activeFactory.id,
        referenceId: newRow.id,
        sheetData: {
          type: "append",
          target: "lab",
          tab: "RM QC",
          values: [
            newRow.id,
            selectedMaterial?.name ?? "Raw Material",
            selectedBatch?.batch_number ?? effectiveBatchNo,
            linkedReceipt?.id ?? null,
            testDate,
            chemistName.trim() || null,
            isCrudeSulphur ? (crudeGrade ?? "") : "",
            JSON.stringify(testResults),
            remarks.trim() || null,
            profile?.full_name ?? null,
            nowISO,
            activeFactory.id,
          ],
        },
      });

      showToast(resaved ? "QC results updated ✓" : "QC results saved ✓");
      setExistingRmQc(null);
      loadedFromSavedRef.current = false;
      setBatchId("");
      setBatchNumber("");
      setBatchLookupState("idle");
      setLookedUpBatch(null);
      setLinkedReceipt(null);
      setReceiptLinkError(null);
      setCrudeInvoiceNumber("");
      setValues(prev => Object.fromEntries(Object.keys(prev).map(k => [k, ""])));
      setRemarks("");
      setAnalysisBy("");
      audit.reset();
      draft.clear();
    } catch {
      showToast("Network error — try again.", true);
    } finally {
      setSubmitting(false);
    }
  };

  // A-20: specification limit + pass/fail for one field (rm_qc_specs).
  const activeSpecs = rmSpecs.filter(s => s.material_id === materialId);
  const rmSpecBadge = (key: string): React.ReactNode => {
    const sp = activeSpecs.find(s => s.test_key === key);
    if (!sp) return null;
    return <SpecBadge specText={sp.spec_text} status={evalSpec(sp, values[key])} />;
  };
  const rmSpecSummary = summariseSpecs(activeSpecs, values);

  const photoProps: PhotoUploadProps | undefined = (user && activeFactory) ? {
    factoryCode:  activeFactory.code,
    factoryId:    activeFactory.id,
    entityType:   "rm_qc",
    entityId:     null,
    userId:       user.id,
    onUploaded:   (key, path) => handleChange(key, path),
    uploaderRefs,
  } : undefined;


  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------
  return (
    <>
      <Link href="/lab-qc" className="back-link">← Activities</Link>

      <div className="card">
        <h3>Raw Material QC</h3>

        {/* A-20/1: type selector */}
        {isA20_1 ? (
          <>
            <label>Material Type *</label>
            <select value={qcRmType} onChange={e => { setQcRmType(e.target.value as QcRmType); }}>
              <option value="crude_sulphur">Crude Sulphur</option>
              <option value="oil">Oil</option>
              <option value="custom">Other / Custom</option>
            </select>

            {/* Custom A-20/1 material: show picker + "+ Add new product" */}
            {qcRmType === "custom" && (
              <>
                <label>Raw Material *</label>
                {loadingMats ? (
                  <div className="field-hint">Loading…</div>
                ) : (
                  <select value={materialId} onChange={e => {
                    if (adder.intercept(e.target.value)) return;
                    pickMaterial(e.target.value);
                  }}>
                    <option value="">— Select material —</option>
                    {materials.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
                    <option value={ADD_NEW_VALUE}>{ADD_NEW_LABEL}</option>
                  </select>
                )}
                {selectedMaterial?.is_custom && (
                  <button type="button" className="btn btn-ghost" style={{ marginTop: 4, width: "auto" }}
                    onClick={() => adder.openEdit({ id: selectedMaterial.id, code: selectedMaterial.code, name: selectedMaterial.name })}>
                    Edit specs
                  </button>
                )}
              </>
            )}
          </>
        ) : (
          <>
            <label>Raw Material *</label>
            {loadingMats ? (
              <div className="field-hint">Loading…</div>
            ) : (
              <select value={materialId} onChange={e => {
                if (adder.intercept(e.target.value)) return;
                pickMaterial(e.target.value);
              }}>
                <option value="">— Select raw material —</option>
                {materials.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
                <option value={ADD_NEW_VALUE}>{ADD_NEW_LABEL}</option>
              </select>
            )}
            {selectedMaterial?.is_custom && (
              <button type="button" className="btn btn-ghost" style={{ width: "auto", marginTop: 6 }}
                onClick={() => adder.openEdit({ id: selectedMaterial.id, code: selectedMaterial.code, name: selectedMaterial.name })}>
                Edit specs
              </button>
            )}
          </>
        )}
      </div>

      {adder.modal}

      {/* ── A-20/1 Crude Sulphur QC (batch selector + dynamic test form) ── */}
      {isA20_1 && qcRmType === "crude_sulphur" && (
        <>
          <div className="card">
            <label>Invoice Number *</label>
            <input
              type="text"
              placeholder="Enter invoice number"
              value={crudeInvoiceNumber}
              onChange={e => {
                setCrudeInvoiceNumber(e.target.value);
                setBatchId("");
                setLinkedReceipt(null);
                setReceiptLinkError(null);
              }}
              onKeyDown={e => {
                if (e.key === "Enter") {
                  // Link on Enter (not just Tab/blur). Prevent an accidental
                  // form submit and blur so the field also loses focus.
                  e.preventDefault();
                  void resolveCrudeInvoice();
                  e.currentTarget.blur();
                }
              }}
              onBlur={resolveCrudeInvoice}
            />
            {resolvingInvoice && <div className="field-hint">Looking up receipt…</div>}
            {!resolvingInvoice && receiptLinkError && (
              <div className="field-hint" style={{ color: "var(--warn)", fontWeight: 600, marginTop: 6 }}>
                ✗ {receiptLinkError}
              </div>
            )}
            {!resolvingInvoice && batchId && linkedReceipt && (
              <div className="field-hint" style={{ color: "var(--ok)" }}>
                {existingRmQc
                  ? `✓ QC already saved for this invoice${existingRmQc.testDate ? ` (${existingRmQc.testDate})` : ""} — values loaded below. Saving will update it.`
                  : "✓ Receipt found — enter test details below."}
              </div>
            )}
            {!resolvingInvoice && crudeInvoiceNumber.trim() && !batchId && !receiptLinkError && (
              <div className="field-hint">Press Enter or tab out to look up this invoice.</div>
            )}
          </div>

          {/* Read-only receipt details — pulled from rm_receipts on successful link */}
          {batchId && linkedReceipt && (
            <div className="card" style={{ background: "var(--ok-soft)", border: "1px solid var(--ok)" }}>
              <h3 style={{ color: "var(--ok)", marginBottom: 8 }}>Receipt Details (read-only)</h3>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "6px 16px", fontSize: 13 }}>
                <div><b>Supplier:</b> {linkedReceipt.supplier_name}</div>
                <div><b>Received Date:</b> {linkedReceipt.received_date}</div>
                <div><b>Quantity:</b> {linkedReceipt.quantity} {linkedReceipt.unit}</div>
              </div>
              <div className="field-hint" style={{ marginTop: 8 }}>
                These details are from the RM Receipt record — edit them there if incorrect.
              </div>
            </div>
          )}

          {batchId && (
            <>
              <div className="card">
                <h3>Test Details</h3>
                <div className="row2">
                  <div>
                    <label>Test Date *</label>
                    <DateField value={testDate} onChange={setTestDate} />
                  </div>
                  <div>
                    <label>Chemist</label>
                    <input type="text" readOnly value={chemistName || "—"}
                      style={{ background: "var(--ok-soft)", fontWeight: 600 }} />
                    <p className="field-hint" style={{ marginTop: 4 }}>From your login</p>
                  </div>
                </div>
                <label>Analysis By</label>
                <AnalysisBySelect
                  value={analysisBy}
                  factoryId={activeFactory?.id}
                  onChange={v => { setAnalysisBy(v); audit.record(ANALYSIS_BY_KEY, v); }}
                  onBlur={v => audit.record(ANALYSIS_BY_KEY, v)}
                />
                {crudeSpecs.length === 0 && (
                  <p className="field-hint" style={{ marginTop: 6, color: "var(--warn)" }}>
                    No IS-6655 specs on file — run migration 048 to enable the
                    inline spec check and auto-grade.
                  </p>
                )}
              </div>

              {loadingDefs ? (
                <div className="card"><div className="empty">Loading test fields…</div></div>
              ) : (
                <div className="card">
                  <h3>Test Results — Crude Sulphur</h3>
                  <p className="field-hint" style={{ marginBottom: 12 }}>
                    Enter the values below. Each parameter shows its IS-6655 A-grade
                    spec and pass/fail, and the grade is determined automatically.
                  </p>
                  {testDefs.map((def, idx) => {
                    const section = sectionOf(def);
                    const prevSection = idx > 0 ? sectionOf(testDefs[idx - 1]) : null;
                    return (
                      <div key={def.id}>
                        {section && section !== prevSection && <QcSectionHeader label={section} />}
                        {def.test_key === "appearance" ? (
                          <div style={{ display: "flex", gap: 12, alignItems: "flex-end" }}>
                            <div style={{ flex: "1 1 auto", minWidth: 0 }}>
                              <label>{labelUnderSection(def, section).label}</label>
                              <AppearanceSelect
                                options={["Yellow Powder"]}
                                value={values["appearance"] ?? ""}
                                onChange={v => handleChange("appearance", v)}
                                onCommit={v => audit.record("appearance", v)}
                              />
                            </div>
                            {crudeSpecs.length > 0 && (
                              <div style={{ flex: "0 0 auto", minWidth: 150, paddingBottom: 2 }}>
                                {buildCrudeSpecBadge("appearance")}
                              </div>
                            )}
                          </div>
                        ) : (
                          <QcFieldRenderer
                            def={labelUnderSection(def, section)}
                            value={values[def.test_key] ?? ""}
                            onChange={handleChange}
                            onBlur={(key, val) => audit.record(key, val)}
                            allValues={values}
                            specBadge={crudeSpecs.length > 0 ? buildCrudeSpecBadge(def.test_key) : null}
                            photoUploadProps={photoProps}
                          />
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Auto-determined grade banner (IS-6655). Grade is computed from
                  the entered values — the chemist does not pick it. */}
              {crudeSpecs.length > 0 && crudeGrade && (() => {
                const isA = crudeGrade === "A";
                const accent = isA ? "var(--ok)" : "var(--warn)";
                const bg = isA ? "var(--ok-soft)" : "#fff4e0";
                return (
                  <div className="card" style={{
                    display: "flex", alignItems: "center", gap: 12,
                    borderLeft: `4px solid ${accent}`,
                  }}>
                    <span style={{
                      fontSize: 14, fontWeight: 700, padding: "4px 14px", borderRadius: 14,
                      background: bg, color: accent,
                    }}>
                      {`GRADE: ${crudeGrade}`}
                    </span>
                    <span className="field-hint" style={{ margin: 0 }}>
                      Auto-determined from entered values (IS-6655) ·{" "}
                      {crudeEvaluatedRows.filter(r => r.status === "pass").length}/{crudeEvaluatedRows.length} parameters within A-grade spec
                    </span>
                  </div>
                );
              })()}

              <div className="card">
                <h3>Remarks</h3>
                <textarea placeholder="Additional observations…" value={remarks}
                  onChange={e => setRemarks(e.target.value)} rows={3} />
              </div>

              <button className="btn btn-primary" type="button"
                disabled={submitting || loadingDefs} onClick={handleSubmit}>
                {submitting ? "Saving…" : "Save QC Results"}
              </button>
            </>
          )}
        </>
      )}

      {/* ── A-20/1 Oil QC ── */}
      {isA20_1 && qcRmType === "oil" && (
        <div className="card">
          <h3>Oil QC</h3>

          <label>Batch Number *</label>
          <input type="text" placeholder="e.g. OIL-260824-001"
            value={oilBatchNumber}
            onChange={e => { setOilBatchNumber(e.target.value); setExistingOilQc(null); }}
            onBlur={() => void resolveOilBatch()}
            onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); void resolveOilBatch(); } }} />
          {oilLookingUp && <div className="field-hint">Looking up batch…</div>}
          {!oilLookingUp && existingOilQc && (
            <div className="field-hint" style={{ color: "var(--ok)" }}>
              {`✓ Oil QC already saved for this batch${existingOilQc.testDate ? ` (${existingOilQc.testDate})` : ""} — values loaded below. Saving will update it.`}
            </div>
          )}

          <h3 style={{ marginTop: 16 }}>Test Details</h3>
          <div className="row2">
            <div>
              <label>Test Date *</label>
              <DateField value={testDate} onChange={setTestDate} />
            </div>
            <div>
              <label>Chemist</label>
              <input type="text" readOnly value={chemistName || "—"}
                style={{ background: "var(--ok-soft)", fontWeight: 600 }} />
              <p className="field-hint" style={{ marginTop: 4 }}>From your login</p>
            </div>
          </div>
          <label>Analysis By</label>
          <AnalysisBySelect
            value={analysisBy}
            factoryId={activeFactory?.id}
            onChange={v => { setAnalysisBy(v); audit.record(ANALYSIS_BY_KEY, v); }}
            onBlur={v => audit.record(ANALYSIS_BY_KEY, v)}
          />

          <h3 style={{ marginTop: 16 }}>Test Results</h3>
          <p className="field-hint" style={{ marginBottom: 12 }}>
            Each parameter shows its spec and pass/fail. Viscosity is recorded
            for report only (no limit).
          </p>

          <div style={{ display: "flex", gap: 12, alignItems: "flex-end" }}>
            <div style={{ flex: "1 1 auto", minWidth: 0 }}>
              <label>Appearance</label>
              <AppearanceSelect
                options={["Clear and bright"]}
                value={oilAppearance}
                onChange={setOilAppearance}
              />
            </div>
            <div style={{ flex: "0 0 auto", minWidth: 150, paddingBottom: 2 }}>
              <SpecBadge specText="Clear &amp; Bright" status={oilAppearanceStatus} />
            </div>
          </div>

          <label style={{ marginTop: 12 }}>Density</label>
          <div className="row2">
            <div>
              <label>Mass of sample, M (g)</label>
              <NumericInput allowDecimal={true} placeholder="0"
                value={oilMass} onChange={e => setOilMass(e.target.value)} />
            </div>
            <div>
              <label>Volume of sample, V (mL)</label>
              <NumericInput allowDecimal={true} placeholder="0"
                value={oilVolume} onChange={e => setOilVolume(e.target.value)} />
            </div>
          </div>
          <div style={{ marginTop: 4, display: "flex", gap: 12, alignItems: "flex-end" }}>
            <div style={{ flex: "1 1 auto", minWidth: 0 }}>
              <label>Density = M/V (g/mL)</label>
              <input type="text" readOnly value={oilDensity}
                style={{ background: "var(--ok-soft)", fontWeight: 600 }}
                placeholder="Auto-calculated" />
            </div>
            <div style={{ flex: "0 0 auto", minWidth: 150, paddingBottom: 2 }}>
              <SpecBadge specText={`${OIL_DENSITY_MIN.toFixed(3)}–${OIL_DENSITY_MAX.toFixed(3)}`} status={oilDensityStatus} />
            </div>
          </div>

          <div style={{ marginTop: 12, display: "flex", gap: 12, alignItems: "flex-end" }}>
            <div style={{ flex: "1 1 auto", minWidth: 0 }}>
              <label>Viscosity (sec)</label>
              <NumericInput allowDecimal={true} placeholder="e.g. 28"
                value={oilViscosity} onChange={e => setOilViscosity(e.target.value)} />
            </div>
            <div style={{ flex: "0 0 auto", minWidth: 150, paddingBottom: 2 }}>
              <div style={{ fontSize: 12, lineHeight: 1.4, color: "var(--ink-soft)" }}>
                Spec: <strong>Report</strong>
                <div>—</div>
              </div>
            </div>
          </div>

          {/* Overall oil pass/fail banner */}
          {oilOverallStatus !== "none" && (
            <div className="card" style={{
              marginTop: 16, display: "flex", alignItems: "center", gap: 12,
              borderLeft: `4px solid ${oilOverallStatus === "pass" ? "var(--ok)" : "#c0392b"}`,
            }}>
              <span style={{
                fontSize: 14, fontWeight: 700, padding: "4px 14px", borderRadius: 14,
                background: oilOverallStatus === "pass" ? "var(--ok-soft)" : "#fde8e8",
                color: oilOverallStatus === "pass" ? "var(--ok)" : "#c0392b",
              }}>
                {oilOverallStatus === "pass" ? "OVERALL: PASS" : "OVERALL: FAIL"}
              </span>
              <span className="field-hint" style={{ margin: 0 }}>
                {oilEvaluated.filter(s => s === "pass").length}/{oilEvaluated.length} parameters within spec
              </span>
            </div>
          )}

          <h3 style={{ marginTop: 16 }}>Remarks</h3>
          <textarea placeholder="Additional observations…" value={remarks}
            onChange={e => setRemarks(e.target.value)} rows={3} />

          <button className="btn btn-primary" type="button"
            disabled={oilSubmitting}
            onClick={async () => {
              if (!user || !activeFactory) { showToast("Session error.", true); return; }
              if (!oilBatchNumber.trim()) { showToast("Batch number required.", true); return; }
              if (!testDate) { showToast("Test date required.", true); return; }

              setOilSubmitting(true);
              try {
                // Find the batch by number
                const { data: batchRow } = await supabase
                  .from("batches")
                  .select("id")
                  .eq("factory_id", activeFactory.id)
                  .eq("batch_number", oilBatchNumber.trim())
                  .maybeSingle();

                let bId = batchRow?.id;
                if (!bId) {
                  // Create batch
                  const { data: nb, error: be } = await supabase.from("batches").insert({
                    batch_number: oilBatchNumber.trim(),
                    factory_id: activeFactory.id,
                    material_id: null, product_id: null,
                    batch_type: "rm",
                    production_date: new Date().toISOString().slice(0, 10),
                    quantity: null, unit: "kg",
                    source_batch_id: null, created_by: user.id,
                  }).select("id").single();
                  if (be || !nb) { showToast("Could not create batch: " + (be?.message ?? ""), true); return; }
                  bId = nb.id;
                }

                const testResults: Record<string, string | number> = {};
                if (oilAppearance) testResults["appearance"] = oilAppearance;
                if (oilMass) testResults["mass_g"] = parseFloat(oilMass);
                if (oilVolume) testResults["volume_ml"] = parseFloat(oilVolume);
                if (oilDensity) testResults["density_g_ml"] = parseFloat(oilDensity);
                if (oilViscosity) testResults["viscosity"] = parseFloat(oilViscosity);
                if (analysisBy) testResults[ANALYSIS_BY_KEY] = analysisBy;
                const oilRemarks = remarks.trim() || null;
                // Persist the spec pass/fail result so it flows to email + sheet.
                const oilResult = oilOverallStatus === "pass" ? "PASS"
                  : oilOverallStatus === "fail" ? "FAIL" : "";
                if (oilResult) testResults["spec_result"] = oilResult;

                // Batch already has an Oil QC (loaded on lookup) → update it in place.
                const oilUpdatingId = existingOilQc && batchRow?.id === bId ? existingOilQc.id : null;
                const { data: oilRow, error } = oilUpdatingId
                  ? await supabase.from("rm_qc").update({
                      test_date: testDate,
                      appearance: oilAppearance || null,
                      test_results: testResults,
                      remarks: oilRemarks,
                      updated_by: user.id,
                    }).eq("id", oilUpdatingId).select("id").single()
                  : await supabase.from("rm_qc").insert({
                      batch_id: bId,
                      factory_id: activeFactory.id,
                      material_id: null,
                      chemist_id: user.id,
                      test_date: testDate,
                      appearance: oilAppearance || null,
                      appearance_ok: null,
                      test_results: testResults,
                      remarks: oilRemarks,
                    }).select("id").single();

                if (error || !oilRow) {
                  const hint = oilUpdatingId ? " (no permission to update this record — ask admin to apply migration 104)" : "";
                  showToast("Could not save: " + (error?.message ?? "unknown") + hint, true); return;
                }
                await audit.flush(supabase, user.id, "rm_qc", oilRow.id);
                // Fire-and-forget: generate + email the incoming-inspection report.
                void notifyReport({ source: "rm_qc", recordId: oilRow.id });

                void notifyQcFinalized({
                  sourceTable:   "rm_qc",
                  sourceRecordId: oilRow.id,
                  factoryId:     activeFactory.id,
                  batchId:       bId,
                  overallResult: "pending",
                  testDate:      testDate,
                  testResults:   testResults,
                  extra:         { material_name: "Oil", appearance: oilAppearance || null, remarks: oilRemarks },
                });

                // Fire-and-forget email
                const oilNowISO = new Date().toISOString();
                const { subject: oilQcSubj, html: oilQcHtml } = buildRmQcEmail({
                  materialName:    "Oil",
                  batchNumber:     oilBatchNumber.trim(),
                  testDate:        testDate,
                  chemistName:     chemistName.trim() || null,
                  grade:           oilResult || null,   // PASS / FAIL vs oil spec
                  testResults,
                  remarks:         oilRemarks,
                  submittedByName: profile?.full_name ?? "—",
                  submittedAt:     oilNowISO,
                });
                void notifyEvent({
                  eventType: "lab_qc_rm_qc",
                  subject: oilQcSubj,
                  html: oilQcHtml,
                  factoryId: activeFactory.id,
                  referenceId: oilRow.id,
                  sheetData: {
                    type: "append",
                    target: "lab",
                    tab: "RM QC",
                    values: [
                      // Same 12 columns as the Crude Sulphur row (receipt id was
                      // missing here, shifting every later column one place left).
                      oilRow.id,
                      "Oil",
                      oilBatchNumber.trim(),
                      null,      // receipt id — oil QC is not linked to a receipt
                      testDate,
                      chemistName.trim() || null,
                      oilResult, // grade column carries the oil PASS/FAIL verdict
                      JSON.stringify(testResults),
                      oilRemarks,
                      profile?.full_name ?? null,
                      oilNowISO,
                      activeFactory.id,
                    ],
                  },
                });

                showToast(oilUpdatingId ? "Oil QC updated ✓" : "Oil QC saved ✓");
                setExistingOilQc(null);
                oilLoadedRef.current = false;
                setOilBatchNumber(""); setOilAppearance("");
                setOilMass(""); setOilVolume(""); setOilViscosity("");
                setRemarks(""); setAnalysisBy("");
                audit.reset();
                draft.clear();
              } catch { showToast("Network error.", true); }
              finally { setOilSubmitting(false); }
            }}
            style={{ marginTop: 12 }}>
            {oilSubmitting ? "Saving…" : "Save Oil QC"}
          </button>
        </div>
      )}

      {/* ── Sulphur Powder: cross-factory QC lookup (A-20 only) ── */}
      {isSulphurPowder && (
        <div className="card">
          <h3>Sulphur Powder QC</h3>
          <div className="field-hint" style={{ marginBottom: 12 }}>
            Sulphur Powder QC is performed at Factory A-20/1.
            Enter the batch number to retrieve the finalized QC record.
          </div>

          <label>Batch Number *</label>
          <div style={{ display: "flex", gap: 8, alignItems: "stretch" }}>
            <input
              type="text"
              placeholder="e.g. SP-260824-001"
              value={spBatchSearch}
              onChange={e => { setSpBatchSearch(e.target.value); setSpImport(null); setSpNotFound(false); setSpImportedBatchId(null); }}
              onKeyDown={e => e.key === "Enter" && searchSulphurQc()}
              style={{ flex: "1 1 auto", width: "auto", minWidth: 0 }}
            />
            <button
              className="btn btn-secondary"
              type="button"
              disabled={spSearching}
              onClick={searchSulphurQc}
              // .btn is width:100% globally; override so it sizes to its label
              // and lets the input take the remaining width in this flex row.
              style={{ flex: "0 0 auto", width: "auto", whiteSpace: "nowrap" }}
            >
              {spSearching ? "Searching…" : "Look up"}
            </button>
          </div>

          {/* Found */}
          {spImport && (
            <div style={{ marginTop: 14 }}>
              <div style={{
                padding: "10px 14px",
                background: "var(--ok-soft)",
                border: "1px solid var(--ok)",
                borderRadius: 8,
                marginBottom: 12,
              }}>
                <div style={{ fontWeight: 700, color: "var(--ok)", marginBottom: 4 }}>
                  ✓ Source QC found
                </div>
                <div style={{ fontSize: 13 }}>
                  <strong>Source:</strong> {spImport.source_factory}<br />
                  <strong>Material:</strong> {spImport.material ?? "Sulphur Powder"}<br />
                  <strong>Batch:</strong> {spImport.source_batch_number}<br />
                  <strong>QC Status:</strong>{" "}
                  <span style={{
                    fontWeight: 700,
                    color: spImport.test_result === "pass" ? "var(--ok)" : "var(--warn)",
                  }}>
                    {(spImport.test_result ?? spImport.qc_status ?? "—").toUpperCase()}
                  </span><br />
                  <strong>QC Date:</strong> {spImport.tested_at ? new Date(spImport.tested_at).toLocaleDateString("en-IN") : "—"}<br />
                  <strong>Received at A-20:</strong> {new Date(spImport.transferred_at).toLocaleDateString("en-IN")}<br />
                  <strong>Source QC ID:</strong> <span style={{ fontSize: 11, color: "var(--ink-soft)" }}>{spImport.id}</span>
                </div>
              </div>

              {/* Full payload read-only */}
              <details>
                <summary style={{ cursor: "pointer", fontSize: 13, color: "var(--clay)", marginBottom: 6 }}>
                  View QC Details (read-only)
                </summary>
                <textarea
                  readOnly
                  rows={10}
                  value={JSON.stringify(spImport.payload, null, 2)}
                  style={{
                    fontFamily: "var(--font-geist-mono, monospace)",
                    fontSize: 11, width: "100%",
                    background: "var(--surface)",
                    border: "1px solid var(--line)",
                    borderRadius: 6, padding: 10,
                    resize: "vertical",
                  }}
                />
              </details>

              <div className="field-hint" style={{ marginTop: 8, color: "var(--ok)" }}>
                This QC record is read-only. It was finalized by Factory A-20/1 and cannot be modified here.
              </div>

              {/* Register the batch locally in A-20 so it is usable downstream */}
              <div style={{ marginTop: 12 }}>
                {spImportedBatchId ? (
                  <div style={{
                    padding: "8px 12px", background: "var(--ok-soft)",
                    border: "1px solid var(--ok)", borderRadius: 8,
                    fontSize: 13, color: "var(--ok)", fontWeight: 600,
                  }}>
                    ✓ This batch is registered in A-20 (batch number {spImport.source_batch_number}).
                    It can now be used in A-20 Product QC / production.
                  </div>
                ) : (
                  <>
                    <button
                      className="btn btn-primary"
                      type="button"
                      disabled={spImporting}
                      onClick={importSulphurBatch}
                    >
                      {spImporting ? "Registering…" : "Register batch in A-20"}
                    </button>
                    <div className="field-hint" style={{ marginTop: 4 }}>
                      Creates a Sulphur Powder batch record in A-20 under this batch number,
                      linked to the A-20/1 source QC above.
                    </div>
                  </>
                )}
              </div>
            </div>
          )}

          {/* Not found */}
          {spNotFound && (
            <div style={{
              marginTop: 12, padding: "10px 14px",
              background: "#fff3e0",
              border: "1px solid var(--warn)",
              borderRadius: 8, fontSize: 13, color: "var(--warn)",
            }}>
              Source QC not found for batch <strong>&ldquo;{spBatchSearch}&rdquo;</strong>.
              Verify the batch number or wait for QC synchronization from A-20/1.
            </div>
          )}
        </div>
      )}

      {/* ── Standard dynamic QC form — A-20, and A-20/1 custom materials ── */}
      {(!isA20_1 && materialId && !isSulphurPowder) || (isA20_1 && qcRmType === "custom" && materialId) ? (
        <>
          {/* Batch — debounced typed lookup. Batch must already exist (created in RM Receipt). */}
          <div className="card">
            <label>Batch Number / Lot Number *</label>
            <input
              type="text"
              placeholder="e.g. B-10"
              value={batchNumber}
              onChange={e => {
                setBatchNumber(e.target.value);
                setBatchLookupState("idle");
              }}
            />
            <div style={{ marginTop: 12 }}>
              <label>Lot Number</label>
              <input
                type="text"
                placeholder="e.g. LOT-2024-001"
                value={lotNumber}
                onChange={e => setLotNumber(e.target.value)}
              />
            </div>
            {batchLookupState === "searching" && (
              <div className="field-hint">Searching…</div>
            )}
            {!RM_QC_REQUIRES_RECEIPT && batchNumber.trim() && batchLookupState !== "found" && batchLookupState !== "searching" && (
              <div className="field-hint" style={{ color: "var(--ink-soft)" }}>
                No receipt on file for batch &ldquo;{batchNumber.trim()}&rdquo;. It will be saved without a receipt.
              </div>
            )}
            {RM_QC_REQUIRES_RECEIPT && batchLookupState === "not_found" && batchNumber.trim() && (
              <div className="field-hint" style={{ color: "var(--warn)" }}>
                ✕ Batch &ldquo;{batchNumber.trim()}&rdquo; not found for {selectedMaterial?.name}.
                {" "}<Link href="/lab-qc/rm-receipt" style={{ color: "var(--clay)" }}>
                  Create a receipt first →
                </Link>
              </div>
            )}
            {batchLookupState === "found" && lookedUpBatch && (
              <div className="readonly-block" style={{ background: "var(--ok-soft)", color: "var(--ok)", marginTop: 8 }}>
                ✓ {lookedUpBatch.batch_number}
                {lookedUpBatch.lot_number ? ` · Lot ${lookedUpBatch.lot_number}` : ""}
                {" · "}{lookedUpBatch.production_date}
              </div>
            )}
          </div>

          {(batchLookupState === "found" || (!RM_QC_REQUIRES_RECEIPT && batchNumber.trim() !== "")) && (
            <>
              <div className="card">
                <h3>Test Details</h3>
                <div className="row2">
                  <div>
                    <label>Test Date *</label>
                    <DateField value={testDate} onChange={setTestDate} />
                  </div>
                  <div>
                    <label>Chemist</label>
                    <input type="text" readOnly value={chemistName || "—"}
                      style={{ background: "var(--ok-soft)", fontWeight: 600 }} />
                    <p className="field-hint" style={{ marginTop: 4 }}>From your login</p>
                  </div>
                </div>
                <label>Analysis By</label>
                <AnalysisBySelect
                  value={analysisBy}
                  factoryId={activeFactory?.id}
                  onChange={v => { setAnalysisBy(v); audit.record(ANALYSIS_BY_KEY, v); }}
                  onBlur={v => audit.record(ANALYSIS_BY_KEY, v)}
                />
              </div>

              {loadingDefs ? (
                <div className="card"><div className="empty">Loading test fields…</div></div>
              ) : testDefs.length === 0 ? (
                <div className="card">
                  <div className="field-hint">
                    No test definitions found for {selectedMaterial?.name}.
                    Run migration 003_a20_qc_seed.sql in the Supabase SQL editor.
                  </div>
                </div>
              ) : (
                <div className="card">
                  <h3>Test Results — {selectedMaterial?.name}</h3>
                  <div className="field-hint" style={{ marginBottom: 12 }}>
                    All test fields are optional unless marked *.
                    Leave blank if the test was not performed.
                    Green fields are auto-calculated from the values you enter.
                  </div>
                  {testDefs.map((def, idx) => {
                    const section = sectionOf(def);
                    const prevSection = idx > 0 ? sectionOf(testDefs[idx - 1]) : null;
                    return (
                      <div key={def.id}>
                        {section && section !== prevSection && <QcSectionHeader label={section} />}
                        <QcFieldRenderer
                          def={labelUnderSection(def, section)}
                          value={values[def.test_key] ?? ""}
                          onChange={handleChange}
                          onBlur={(key, val) => audit.record(key, val)}
                          allValues={values}
                          photoUploadProps={photoProps}
                          specBadge={rmSpecBadge(def.test_key)}
                        />
                      </div>
                    );
                  })}
                </div>
              )}

              {activeSpecs.length > 0 && selectedMaterial && (
                <div className="card">
                  <h3>Specification check — {selectedMaterial.name}</h3>
                  {specHeaderLine(selectedMaterial) && (
                    <div className="field-hint" style={{ marginBottom: 10 }}>{specHeaderLine(selectedMaterial)}</div>
                  )}
                  <div style={{ overflowX: "auto" }}>
                    <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
                      <thead>
                        <tr style={{ textAlign: "left", borderBottom: "2px solid var(--line)" }}>
                          <th style={{ padding: "6px 8px" }}>Parameter</th>
                          <th style={{ padding: "6px 8px" }}>Required specification</th>
                          <th style={{ padding: "6px 8px" }}>Your result</th>
                          <th style={{ padding: "6px 8px" }}>Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {activeSpecs.map(sp => {
                          const st = evalSpec(sp, values[sp.test_key]);
                          const val = (values[sp.test_key] ?? "").trim();
                          return (
                            <tr key={sp.id} style={{ borderBottom: "1px solid var(--line)" }}>
                              <td style={{ padding: "6px 8px", fontWeight: 600 }}>{sp.parameter_label}</td>
                              <td style={{ padding: "6px 8px" }}>
                                {sp.spec_text}{sp.unit ? ` ${sp.unit}` : ""}
                              </td>
                              <td style={{ padding: "6px 8px" }}>{val || "—"}</td>
                              <td style={{ padding: "6px 8px", fontWeight: 700,
                                color: st === "pass" ? "var(--ok)" : st === "fail" ? "#c0392b" : "var(--ink-soft)" }}>
                                {st === "pass" ? "✓ Pass" : st === "fail" ? "✗ Fail" : val ? "Recorded" : "—"}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                  <div style={{ marginTop: 10, fontSize: 13, fontWeight: 700,
                    color: rmSpecSummary.result === "fail" ? "#c0392b" : rmSpecSummary.result === "pass" ? "var(--ok)" : "var(--ink-soft)" }}>
                    {rmSpecSummary.result === null
                      ? "Enter results to see the specification check."
                      : rmSpecSummary.result === "pass"
                        ? `Within specification (${rmSpecSummary.passed}/${rmSpecSummary.evaluated} measured parameters)`
                        : `Out of specification: ${rmSpecSummary.failed} of ${rmSpecSummary.evaluated} measured parameters failed`}
                  </div>
                  <div className="field-hint" style={{ marginTop: 4 }}>
                    Appearance is compared by eye and is not marked pass or fail.
                  </div>
                </div>
              )}

              <div className="card">
                <h3>Remarks</h3>
                <textarea placeholder="Additional observations…" value={remarks}
                  onChange={e => setRemarks(e.target.value)} rows={3} />
              </div>

              <button className="btn btn-primary" type="button"
                disabled={submitting || loadingDefs} onClick={handleSubmit}>
                {submitting ? "Saving…" : "Save QC Results"}
              </button>
            </>
          )}
        </>
      ) : null}
    </>
  );
}
