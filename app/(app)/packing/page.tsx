"use client";

// =============================================================================
// Packing — A-20 Operator Section
//
// Job Card for Gain, Instabore, Instacal, Nutrizin & Ziddi DF Packing.
// Matches the physical paper form exactly:
//
//  Header         : MFG Date, Batch No, Lot No Used
//  Section 1      : Product Information
//  Section 2      : Bottling (Filling, Capping, Sealing)
//  Section 3      : Capping & Sealing
//  Section 4      : Labelling & Measur Cup
//  Section 5      : Leaflet & Shrink Wrapping of Bottles
//  Section 6      : Box Filling Done
//  Section 7      : Box Finished with Liner or Box Shrink
//  Remarks / Sign : Prepared By, Verified By, Confirmed By
//  Packing Material Table (11 items)
//  Bottom Sign-offs: Operator, Supervisor, Manager
//
// All section data is stored in form_data JSONB (migration 046).
// =============================================================================

import { useEffect, useState, useCallback } from "react";
import { usePathname } from "next/navigation";
import { createClient } from "@/lib/supabase-browser";
import DateField from "@/components/DateField";
import NumericInput from "@/components/NumericInput";
import TimeField from "@/components/TimeField";
import { useAuth } from "@/lib/auth-context";
import { useModule } from "@/lib/module-context";
import { useToast } from "@/lib/toast-context";
import { useFormDraft, draftKey } from "@/lib/use-form-draft";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const ACCENT = "#b5451b";

const PRODUCT_OPTIONS = [
  "Gain",
  "Instabore",
  "Instacal",
  "Nutrizin",
  "Ziddi DF",
];

const PACKING_MATERIAL_ITEMS = [
  "Bottle",
  "Cap",
  "Measur Cap",
  "Labels",
  "Leaflet",
  "Shrink Pouch",
  "Box",
  "Partition",
  "Corner",
  "Liner",
  "Tape",
] as const;

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface PackingMaterialRow {
  taken: string;
  consume: string;
  balance: string;
  wastage: string;
  remark: string;
}

type PackingMaterialTable = Record<string, PackingMaterialRow>;

interface SectionTiming {
  startDate: string;
  startTime: string;
  endDate: string;
  endTime: string;
}

interface FormData {
  // Section 2 — Bottling
  bottling: SectionTiming & {
    totalBottledProduction: string;
    workers: [string, string, string];
  };
  // Section 3 — Capping & Sealing
  capping: SectionTiming & {
    workers: [string, string, string];
  };
  // Section 4 — Labelling & Measur Cup
  labelling: SectionTiming & {
    rollInitialWeight: string;
    rollFinalWeight: string;
    measureCapNo: string;
    bottleLabelledNos: string;
    measureCupWastedNos: string;
    labelsWastedNos: string;
    boxLabelledNos: string;
    totalLabelsConsumed: string;
    workers: [string, string, string];
  };
  // Section 5 — Leaflet & Shrink Wrapping
  leafletShrink: SectionTiming & {
    leafletConsumed: string;
    shrinkWrapConsumed: string;
    workers: [string, string, string];
  };
  // Section 6 — Box Filling
  boxFilling: SectionTiming & {
    totalBoxConsumed: string;
    totalPartitionConsumed: string;
    totalCornerTriangleConsumed: string;
    workers: [string, string, string];
  };
  // Section 7 — Box Finishing
  boxFinishing: SectionTiming & {
    totalShrinkWrapLinerConsumed: string;
    boxGrossWeight: [string, string, string, string, string];
    workers: [string, string, string];
  };
  // Packing Material Table
  packingMaterial: PackingMaterialTable;
}

interface PackingRecord {
  id: string;
  mfg_date: string | null;
  batch_no: string | null;
  lot_no_used: string | null;
  product_name: string | null;
  expiry_date: string | null;
  density: string | null;
  net_weight: string | null;
  mrp: string | null;
  gross_weight: string | null;
  bottle_tare_weight: string | null;
  licence_no: string | null;
  package: string | null;
  operator_name: string | null;
  product_manager: string | null;
  form_data: FormData;
  remarks: string | null;
  prepared_by: string | null;
  verified_by: string | null;
  confirmed_by: string | null;
  sign_operator: string | null;
  sign_supervisor: string | null;
  sign_manager: string | null;
  created_at: string;
}

interface DraftShape {
  // Header
  mfgDate: string;
  batchNo: string;
  lotNoUsed: string;
  // Section 1
  productName: string;
  expiryDate: string;
  density: string;
  netWeight: string;
  mrp: string;
  grossWeight: string;
  bottleTareWeight: string;
  licenceNo: string;
  packageDesc: string;
  operatorName: string;
  productManager: string;
  // Sections 2–7 as JSON string in draft
  formDataJson: string;
  // Footer
  remarks: string;
  preparedBy: string;
  verifiedBy: string;
  confirmedBy: string;
  signOperator: string;
  signSupervisor: string;
  signManager: string;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function todayISO() {
  return new Date().toISOString().slice(0, 10);
}

function fmtDate(iso: string | null | undefined) {
  if (!iso) return "—";
  const [y, m, d] = iso.slice(0, 10).split("-");
  return `${d}/${m}/${y}`;
}

function blankTiming(): SectionTiming {
  return { startDate: "", startTime: "", endDate: "", endTime: "" };
}

function blankFormData(): FormData {
  const mat: PackingMaterialTable = {};
  PACKING_MATERIAL_ITEMS.forEach(item => {
    mat[item] = { taken: "", consume: "", balance: "", wastage: "", remark: "" };
  });
  return {
    bottling:     { ...blankTiming(), totalBottledProduction: "", workers: ["", "", ""] },
    capping:      { ...blankTiming(), workers: ["", "", ""] },
    labelling:    { ...blankTiming(), rollInitialWeight: "", rollFinalWeight: "", measureCapNo: "", bottleLabelledNos: "", measureCupWastedNos: "", labelsWastedNos: "", boxLabelledNos: "", totalLabelsConsumed: "", workers: ["", "", ""] },
    leafletShrink:{ ...blankTiming(), leafletConsumed: "", shrinkWrapConsumed: "", workers: ["", "", ""] },
    boxFilling:   { ...blankTiming(), totalBoxConsumed: "", totalPartitionConsumed: "", totalCornerTriangleConsumed: "", workers: ["", "", ""] },
    boxFinishing: { ...blankTiming(), totalShrinkWrapLinerConsumed: "", boxGrossWeight: ["", "", "", "", ""], workers: ["", "", ""] },
    packingMaterial: mat,
  };
}

function normaliseFormData(raw: Partial<FormData> | null | undefined): FormData {
  const blank = blankFormData();
  if (!raw) return blank;
  // Deep-merge each section: blank provides defaults for missing/incomplete fields.
  // Specifically guards against old records that lacked workers on boxFilling/boxFinishing
  // or had only 2-element workers arrays before the 3-worker update.
  const norm3 = (arr?: string[]): [string, string, string] =>
    [arr?.[0] ?? "", arr?.[1] ?? "", arr?.[2] ?? ""];
  const normTiming = (s?: Partial<SectionTiming>): SectionTiming => ({
    startDate: s?.startDate ?? "",
    startTime: s?.startTime ?? "",
    endDate:   s?.endDate   ?? "",
    endTime:   s?.endTime   ?? "",
  });
  return {
    bottling: {
      ...normTiming(raw.bottling),
      totalBottledProduction: raw.bottling?.totalBottledProduction ?? "",
      workers: norm3(raw.bottling?.workers),
    },
    capping: {
      ...normTiming(raw.capping),
      workers: norm3(raw.capping?.workers),
    },
    labelling: {
      ...normTiming(raw.labelling),
      rollInitialWeight:    raw.labelling?.rollInitialWeight    ?? "",
      rollFinalWeight:      raw.labelling?.rollFinalWeight      ?? "",
      measureCapNo:         raw.labelling?.measureCapNo         ?? "",
      bottleLabelledNos:    raw.labelling?.bottleLabelledNos    ?? "",
      measureCupWastedNos:  raw.labelling?.measureCupWastedNos  ?? "",
      labelsWastedNos:      raw.labelling?.labelsWastedNos      ?? "",
      boxLabelledNos:       raw.labelling?.boxLabelledNos        ?? "",
      totalLabelsConsumed:  raw.labelling?.totalLabelsConsumed  ?? "",
      workers: norm3(raw.labelling?.workers),
    },
    leafletShrink: {
      ...normTiming(raw.leafletShrink),
      leafletConsumed:    raw.leafletShrink?.leafletConsumed    ?? "",
      shrinkWrapConsumed: raw.leafletShrink?.shrinkWrapConsumed ?? "",
      workers: norm3(raw.leafletShrink?.workers),
    },
    boxFilling: {
      ...normTiming(raw.boxFilling),
      totalBoxConsumed:            raw.boxFilling?.totalBoxConsumed            ?? "",
      totalPartitionConsumed:      raw.boxFilling?.totalPartitionConsumed      ?? "",
      totalCornerTriangleConsumed: raw.boxFilling?.totalCornerTriangleConsumed ?? "",
      workers: norm3(raw.boxFilling?.workers),
    },
    boxFinishing: {
      ...normTiming(raw.boxFinishing),
      totalShrinkWrapLinerConsumed: raw.boxFinishing?.totalShrinkWrapLinerConsumed ?? "",
      boxGrossWeight: [
        raw.boxFinishing?.boxGrossWeight?.[0] ?? "",
        raw.boxFinishing?.boxGrossWeight?.[1] ?? "",
        raw.boxFinishing?.boxGrossWeight?.[2] ?? "",
        raw.boxFinishing?.boxGrossWeight?.[3] ?? "",
        raw.boxFinishing?.boxGrossWeight?.[4] ?? "",
      ],
      workers: norm3(raw.boxFinishing?.workers),
    },
    packingMaterial: (() => {
      const mat: PackingMaterialTable = {};
      PACKING_MATERIAL_ITEMS.forEach(item => {
        const existing = raw.packingMaterial?.[item];
        mat[item] = {
          taken:   existing?.taken   ?? "",
          consume: existing?.consume ?? "",
          balance: existing?.balance ?? "",
          wastage: existing?.wastage ?? "",
          remark:  existing?.remark  ?? "",
        };
      });
      return mat;
    })(),
  };
}

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------

function SectionHeader({ title, number }: { title: string; number?: number }) {
  return (
    <div style={{
      background: ACCENT + "12", borderLeft: `4px solid ${ACCENT}`,
      padding: "8px 14px", fontWeight: 700, fontSize: 13,
      color: ACCENT, marginBottom: 12, borderRadius: "0 6px 6px 0",
      display: "flex", alignItems: "center", gap: 8,
    }}>
      {number != null && (
        <span style={{
          background: ACCENT, color: "#fff", borderRadius: "50%",
          width: 22, height: 22, display: "inline-flex",
          alignItems: "center", justifyContent: "center",
          fontSize: 11, fontWeight: 700, flexShrink: 0,
        }}>{number}</span>
      )}
      {title}
    </div>
  );
}

function FieldRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
      <span style={{ fontSize: 12, color: "var(--ink-soft)", minWidth: 180, flexShrink: 0 }}>{label}</span>
      <div style={{ flex: 1 }}>{children}</div>
    </div>
  );
}

function TimingBlock({
  timing,
  onChange,
}: {
  timing: SectionTiming;
  onChange: (t: SectionTiming) => void;
}) {
  return (
    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
      <div>
        <label style={{ fontSize: 12 }}>Start Date</label>
        <DateField value={timing.startDate} onChange={v => onChange({ ...timing, startDate: v })} />
      </div>
      <div>
        <label style={{ fontSize: 12 }}>End Date</label>
        <DateField value={timing.endDate} onChange={v => onChange({ ...timing, endDate: v })} />
      </div>
      <div>
        <label style={{ fontSize: 12 }}>Start Time</label>
        <TimeField value={timing.startTime} onChange={v => onChange({ ...timing, startTime: v })} />
      </div>
      <div>
        <label style={{ fontSize: 12 }}>End Time</label>
        <TimeField value={timing.endTime} onChange={v => onChange({ ...timing, endTime: v })} />
      </div>
    </div>
  );
}

function WorkersBlock({
  workers,
  onChange,
}: {
  workers: [string, string, string];
  onChange: (w: [string, string, string]) => void;
}) {
  return (
    <div style={{ marginTop: 12 }}>
      <label style={{ fontSize: 12, fontWeight: 600 }}>Name of Worker</label>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8, marginTop: 4 }}>
        {([0, 1, 2] as const).map(i => (
          <input key={i} type="text" placeholder={`Worker ${i + 1}`}
            value={workers[i] ?? ""}
            onChange={e => {
              const w: [string, string, string] = [...workers] as [string, string, string];
              w[i] = e.target.value;
              onChange(w);
            }}
          />
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main page component
// ---------------------------------------------------------------------------

export default function PackingPage() {
  const { user, profile } = useAuth();
  const { showToast } = useToast();
  const { activeFactory } = useModule();
  const supabase = createClient();
  const pathname = usePathname();
  const factoryId = activeFactory?.id ?? "";

  const draft = useFormDraft<DraftShape>(
    draftKey(pathname, factoryId, user?.id ?? "", "packing", "new"),
  );
  const d0 = draft.restored;

  // ── Header state ──────────────────────────────────────────────────────────
  const [mfgDate,       setMfgDate]       = useState(d0?.mfgDate ?? todayISO());
  const [batchNo,       setBatchNo]       = useState(d0?.batchNo ?? "");
  const [lotNoUsed,     setLotNoUsed]     = useState(d0?.lotNoUsed ?? "");

  // ── Section 1 — Product Information ──────────────────────────────────────
  const [productName,       setProductName]       = useState(d0?.productName ?? "");
  const [expiryDate,        setExpiryDate]        = useState(d0?.expiryDate ?? "");
  const [density,           setDensity]           = useState(d0?.density ?? "");
  const [netWeight,         setNetWeight]         = useState(d0?.netWeight ?? "");
  const [mrp,               setMrp]               = useState(d0?.mrp ?? "");
  const [grossWeight,       setGrossWeight]       = useState(d0?.grossWeight ?? "");
  const [bottleTareWeight,  setBottleTareWeight]  = useState(d0?.bottleTareWeight ?? "");
  const [licenceNo,         setLicenceNo]         = useState(d0?.licenceNo ?? "");
  const [packageDesc,       setPackageDesc]       = useState(d0?.packageDesc ?? "");
  const [operatorName,      setOperatorName]      = useState(d0?.operatorName ?? profile?.full_name ?? "");
  const [productManager,    setProductManager]    = useState(d0?.productManager ?? "");

  // ── Sections 2–7 ──────────────────────────────────────────────────────────
  const [formData, setFormData] = useState<FormData>(() => {
    if (d0?.formDataJson) {
      try { return normaliseFormData(JSON.parse(d0.formDataJson) as Partial<FormData>); } catch { /* fall through */ }
    }
    return blankFormData();
  });

  // ── Footer ────────────────────────────────────────────────────────────────
  const [remarks,       setRemarks]       = useState(d0?.remarks ?? "");
  const [preparedBy,    setPreparedBy]    = useState(d0?.preparedBy ?? "");
  const [verifiedBy,    setVerifiedBy]    = useState(d0?.verifiedBy ?? "");
  const [confirmedBy,   setConfirmedBy]   = useState(d0?.confirmedBy ?? "");
  const [signOperator,  setSignOperator]  = useState(d0?.signOperator ?? "");
  const [signSupervisor,setSignSupervisor]= useState(d0?.signSupervisor ?? "");
  const [signManager,   setSignManager]   = useState(d0?.signManager ?? "");

  const [submitting, setSubmitting] = useState(false);
  const [editId,     setEditId]     = useState<string | null>(null);
  const [records,    setRecords]    = useState<PackingRecord[]>([]);
  const [loading,    setLoading]    = useState(true);

  // ── formData updater helpers ──────────────────────────────────────────────
  function updSection<K extends keyof FormData>(
    key: K,
    patch: Partial<FormData[K]>,
  ) {
    setFormData(prev => ({ ...prev, [key]: { ...prev[key], ...patch } }));
  }

  function updMaterial(item: string, field: keyof PackingMaterialRow, val: string) {
    setFormData(prev => ({
      ...prev,
      packingMaterial: {
        ...prev.packingMaterial,
        [item]: { ...prev.packingMaterial[item], [field]: val },
      },
    }));
  }

  // ── Draft autosave ────────────────────────────────────────────────────────
  const draftSave = draft.save;
  useEffect(() => {
    if (editId) return;
    draftSave({
      mfgDate, batchNo, lotNoUsed,
      productName, expiryDate, density, netWeight, mrp,
      grossWeight, bottleTareWeight, licenceNo, packageDesc,
      operatorName, productManager,
      formDataJson: JSON.stringify(formData),
      remarks, preparedBy, verifiedBy, confirmedBy,
      signOperator, signSupervisor, signManager,
    });
  }, [mfgDate, batchNo, lotNoUsed, productName, expiryDate, density, netWeight, mrp,
      grossWeight, bottleTareWeight, licenceNo, packageDesc, operatorName, productManager,
      formData, remarks, preparedBy, verifiedBy, confirmedBy,
      signOperator, signSupervisor, signManager, draftSave, editId]);

  // ── Load records ──────────────────────────────────────────────────────────
  const loadRecords = useCallback(async () => {
    if (!factoryId) return;
    setLoading(true);
    const { data, error } = await supabase
      .from("packing_records")
      .select("*")
      .eq("factory_id", factoryId)
      .order("created_at", { ascending: false })
      .limit(50);
    if (error) showToast("Could not load packing records: " + error.message, true);
    else setRecords((data ?? []) as PackingRecord[]);
    setLoading(false);
  }, [supabase, factoryId, showToast]);

  useEffect(() => { loadRecords(); }, [loadRecords]);

  // ── Reset ─────────────────────────────────────────────────────────────────
  const resetForm = () => {
    setMfgDate(todayISO()); setBatchNo(""); setLotNoUsed("");
    setProductName(""); setExpiryDate(""); setDensity(""); setNetWeight(""); setMrp("");
    setGrossWeight(""); setBottleTareWeight(""); setLicenceNo(""); setPackageDesc("");
    setOperatorName(profile?.full_name ?? ""); setProductManager("");
    setFormData(blankFormData());
    setRemarks(""); setPreparedBy(""); setVerifiedBy(""); setConfirmedBy("");
    setSignOperator(""); setSignSupervisor(""); setSignManager("");
    setEditId(null); draft.clear();
  };

  // ── Load into form for editing ────────────────────────────────────────────
  const startEdit = (r: PackingRecord) => {
    setEditId(r.id);
    setMfgDate(r.mfg_date ?? "");
    setBatchNo(r.batch_no ?? "");
    setLotNoUsed(r.lot_no_used ?? "");
    setProductName(r.product_name ?? "");
    setExpiryDate(r.expiry_date ?? "");
    setDensity(r.density ?? "");
    setNetWeight(r.net_weight ?? "");
    setMrp(r.mrp ?? "");
    setGrossWeight(r.gross_weight ?? "");
    setBottleTareWeight(r.bottle_tare_weight ?? "");
    setLicenceNo(r.licence_no ?? "");
    setPackageDesc(r.package ?? "");
    setOperatorName(r.operator_name ?? "");
    setProductManager(r.product_manager ?? "");
    setFormData(normaliseFormData(r.form_data));
    setRemarks(r.remarks ?? "");
    setPreparedBy(r.prepared_by ?? "");
    setVerifiedBy(r.verified_by ?? "");
    setConfirmedBy(r.confirmed_by ?? "");
    setSignOperator(r.sign_operator ?? "");
    setSignSupervisor(r.sign_supervisor ?? "");
    setSignManager(r.sign_manager ?? "");
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  // ── Save ──────────────────────────────────────────────────────────────────
  const handleSave = async () => {
    if (!user || !factoryId) { showToast("Not authenticated.", true); return; }
    setSubmitting(true);
    try {
      const payload = {
        factory_id:         factoryId,
        mfg_date:           mfgDate || null,
        batch_no:           batchNo.trim() || null,
        lot_no_used:        lotNoUsed.trim() || null,
        product_name:       productName.trim() || null,
        expiry_date:        expiryDate || null,
        density:            density.trim() || null,
        net_weight:         netWeight.trim() || null,
        mrp:                mrp.trim() || null,
        gross_weight:       grossWeight.trim() || null,
        bottle_tare_weight: bottleTareWeight.trim() || null,
        licence_no:         licenceNo.trim() || null,
        package:            packageDesc.trim() || null,
        operator_name:      operatorName.trim() || null,
        product_manager:    productManager.trim() || null,
        form_data:          formData,
        remarks:            remarks.trim() || null,
        prepared_by:        preparedBy.trim() || null,
        verified_by:        verifiedBy.trim() || null,
        confirmed_by:       confirmedBy.trim() || null,
        sign_operator:      signOperator.trim() || null,
        sign_supervisor:    signSupervisor.trim() || null,
        sign_manager:       signManager.trim() || null,
        created_by:         user.id,
      };

      if (editId) {
        const { error } = await supabase.from("packing_records").update(payload).eq("id", editId);
        if (error) { showToast("Update failed: " + error.message, true); return; }
        showToast("Packing record updated ✓");
      } else {
        const { error } = await supabase.from("packing_records").insert(payload);
        if (error) { showToast("Save failed: " + error.message, true); return; }
        showToast("Packing record saved ✓");
      }

      resetForm();
      loadRecords();
    } catch (e: unknown) {
      showToast("Error: " + (e instanceof Error ? e.message : String(e)), true);
    } finally { setSubmitting(false); }
  };

  // ── Render ─────────────────────────────────────────────────────────────────
  const fd = formData;

  return (
    <>
      {/* Page banner */}
      <div style={{ background: ACCENT, color: "#fff", padding: "16px 20px", borderRadius: 10, marginBottom: 16 }}>
        <div style={{ fontSize: 11, fontWeight: 600, letterSpacing: "0.8px", opacity: 0.8, marginBottom: 2 }}>
          JAISHIL SULPHUR AND CHEMICAL INDUSTRIES
        </div>
        <div style={{ fontSize: 16, fontWeight: 700 }}>
          Job Card for Gain, Instabore, Instacal, Nutrizin &amp; Ziddi DF Packing
        </div>
      </div>

      {/* Edit banner */}
      {editId && (
        <div style={{
          background: "var(--warn-soft)", border: "1px solid var(--warn)",
          borderRadius: 8, padding: "10px 14px", marginBottom: 12,
          display: "flex", justifyContent: "space-between", alignItems: "center",
        }}>
          <span style={{ fontSize: 13, fontWeight: 700, color: "var(--warn)" }}>✏️ Editing existing packing record.</span>
          <button type="button" className="btn btn-ghost"
            style={{ width: "auto", padding: "6px 14px", fontSize: 12, marginTop: 0 }}
            onClick={resetForm}>Cancel Edit</button>
        </div>
      )}

      {/* ── FILLING NOTE / HEADER ───────────────────────────────────────── */}
      <div className="card">
        <SectionHeader title="Filling Note / Header" />
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 12 }}>
          <div>
            <label>MFG Date</label>
            <DateField value={mfgDate} onChange={setMfgDate} />
          </div>
          <div>
            <label>Batch No.</label>
            <input type="text" placeholder="e.g. JSG10"
              value={batchNo} onChange={e => setBatchNo(e.target.value)} />
          </div>
          <div>
            <label>Lot No. Used</label>
            <input type="text" placeholder="e.g. 06+07"
              value={lotNoUsed} onChange={e => setLotNoUsed(e.target.value)} />
          </div>
        </div>
      </div>

      {/* ── SECTION 1 — PRODUCT INFORMATION ────────────────────────────── */}
      <div className="card">
        <SectionHeader title="Product Information" number={1} />
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
          <div>
            <label>Product Name</label>
            <select value={productName} onChange={e => setProductName(e.target.value)}>
              <option value="">— Select product —</option>
              {PRODUCT_OPTIONS.map(p => <option key={p} value={p}>{p}</option>)}
            </select>
          </div>
          <div>
            <label>Batch No.</label>
            <input type="text" placeholder="e.g. JSG10"
              value={batchNo} onChange={e => setBatchNo(e.target.value)} />
          </div>
          <div>
            <label>MFG Date</label>
            <DateField value={mfgDate} onChange={setMfgDate} />
          </div>
          <div>
            <label>Expiry Date</label>
            <DateField value={expiryDate} onChange={setExpiryDate} />
          </div>
          <div>
            <label>Density</label>
            <input type="text" placeholder="e.g. 1.400"
              value={density} onChange={e => setDensity(e.target.value)} />
          </div>
          <div>
            <label>Net Weight</label>
            <input type="text" placeholder="e.g. 1.400kg"
              value={netWeight} onChange={e => setNetWeight(e.target.value)} />
          </div>
          <div>
            <label>Lot No. Used</label>
            <input type="text" placeholder="e.g. 06+07"
              value={lotNoUsed} onChange={e => setLotNoUsed(e.target.value)} />
          </div>
          <div>
            <label>MRP</label>
            <input type="text" placeholder="e.g. ₹400/-"
              value={mrp} onChange={e => setMrp(e.target.value)} />
          </div>
          <div>
            <label>Gross Weight</label>
            <input type="text" placeholder="e.g. 16.03 kg"
              value={grossWeight} onChange={e => setGrossWeight(e.target.value)} />
          </div>
          <div>
            <label>Bottle Tare Weight</label>
            <input type="text" placeholder="e.g. 0.110kg"
              value={bottleTareWeight} onChange={e => setBottleTareWeight(e.target.value)} />
          </div>
          <div>
            <label>Licence No.</label>
            <input type="text" placeholder="e.g. LCIM0820220122"
              value={licenceNo} onChange={e => setLicenceNo(e.target.value)} />
          </div>
          <div>
            <label>Product Manager</label>
            <input type="text" placeholder="Name"
              value={productManager} onChange={e => setProductManager(e.target.value)} />
          </div>
          <div>
            <label>Package</label>
            <input type="text" placeholder="Package description"
              value={packageDesc} onChange={e => setPackageDesc(e.target.value)} />
          </div>
          <div>
            <label>Operator</label>
            <input type="text" placeholder="Operator name"
              value={operatorName} onChange={e => setOperatorName(e.target.value)} />
          </div>
        </div>
      </div>

      {/* ── SECTION 2 — BOTTLING (FILLING, CAPPING, SEALING) ───────────── */}
      <div className="card">
        <SectionHeader title="Bottling (Filling Capping Sealing)" number={2} />
        <TimingBlock timing={fd.bottling} onChange={t => updSection("bottling", t)} />
        <div style={{ marginTop: 10 }}>
          <label>Total Bottled Production</label>
          <input type="text" placeholder="Quantity"
            value={fd.bottling.totalBottledProduction}
            onChange={e => updSection("bottling", { totalBottledProduction: e.target.value })}
            style={{ maxWidth: 220 }} />
        </div>
        <WorkersBlock workers={fd.bottling.workers}
          onChange={w => updSection("bottling", { workers: w })} />
      </div>

      {/* ── SECTION 3 — CAPPING & SEALING ──────────────────────────────── */}
      <div className="card">
        <SectionHeader title="Capping &amp; Sealing" number={3} />
        <TimingBlock timing={fd.capping} onChange={t => updSection("capping", t)} />
        <WorkersBlock workers={fd.capping.workers}
          onChange={w => updSection("capping", { workers: w })} />
      </div>

      {/* ── SECTION 4 — LABELLING & MEASUR CUP ─────────────────────────── */}
      <div className="card">
        <SectionHeader title="Labelling &amp; Measur Cup" number={4} />
        <TimingBlock timing={fd.labelling} onChange={t => updSection("labelling", t)} />
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginTop: 10 }}>
          <div>
            <label>Roll Initial Weight</label>
            <input type="text" placeholder=""
              value={fd.labelling.rollInitialWeight}
              onChange={e => updSection("labelling", { rollInitialWeight: e.target.value })} />
          </div>
          <div>
            <label>Roll Final Weight</label>
            <input type="text" placeholder=""
              value={fd.labelling.rollFinalWeight}
              onChange={e => updSection("labelling", { rollFinalWeight: e.target.value })} />
          </div>
          <div>
            <label>Bottle Labelled Nos.</label>
            <input type="text" placeholder=""
              value={fd.labelling.bottleLabelledNos}
              onChange={e => updSection("labelling", { bottleLabelledNos: e.target.value })} />
          </div>
          <div>
            <label>Measure Cap No.</label>
            <input type="text" placeholder=""
              value={fd.labelling.measureCapNo}
              onChange={e => updSection("labelling", { measureCapNo: e.target.value })} />
          </div>
          <div>
            <label>Labels Wasted Nos.</label>
            <input type="text" placeholder=""
              value={fd.labelling.labelsWastedNos}
              onChange={e => updSection("labelling", { labelsWastedNos: e.target.value })} />
          </div>
          <div>
            <label>Measur Cup Wasted Nos.</label>
            <input type="text" placeholder=""
              value={fd.labelling.measureCupWastedNos}
              onChange={e => updSection("labelling", { measureCupWastedNos: e.target.value })} />
          </div>
          <div>
            <label>Box Labelled Nos.</label>
            <input type="text" placeholder=""
              value={fd.labelling.boxLabelledNos}
              onChange={e => updSection("labelling", { boxLabelledNos: e.target.value })} />
          </div>
          <div>
            <label>Total Labels Consumed</label>
            <input type="text" placeholder=""
              value={fd.labelling.totalLabelsConsumed}
              onChange={e => updSection("labelling", { totalLabelsConsumed: e.target.value })} />
          </div>
        </div>
        <WorkersBlock workers={fd.labelling.workers}
          onChange={w => updSection("labelling", { workers: w })} />
      </div>

      {/* ── SECTION 5 — LEAFLET & SHRINK WRAPPING OF BOTTLES ───────────── */}
      <div className="card">
        <SectionHeader title="Leaflet &amp; Shrink Wrapping of Bottles" number={5} />
        <TimingBlock timing={fd.leafletShrink} onChange={t => updSection("leafletShrink", t)} />
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginTop: 10 }}>
          <div>
            <label>Leaflet Consumed</label>
            <input type="text" placeholder=""
              value={fd.leafletShrink.leafletConsumed}
              onChange={e => updSection("leafletShrink", { leafletConsumed: e.target.value })} />
          </div>
          <div>
            <label>Shrink Wrap Consumed</label>
            <input type="text" placeholder=""
              value={fd.leafletShrink.shrinkWrapConsumed}
              onChange={e => updSection("leafletShrink", { shrinkWrapConsumed: e.target.value })} />
          </div>
        </div>
        <WorkersBlock workers={fd.leafletShrink.workers}
          onChange={w => updSection("leafletShrink", { workers: w })} />
      </div>

      {/* ── SECTION 6 — BOX FILLING DONE ───────────────────────────────── */}
      <div className="card">
        <SectionHeader title="Box Filling Done" number={6} />
        <TimingBlock timing={fd.boxFilling} onChange={t => updSection("boxFilling", t)} />
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 10, marginTop: 10 }}>
          <div>
            <label>Total Box Consumed</label>
            <input type="text" placeholder=""
              value={fd.boxFilling.totalBoxConsumed}
              onChange={e => updSection("boxFilling", { totalBoxConsumed: e.target.value })} />
          </div>
          <div>
            <label>Total Partition Consumed</label>
            <input type="text" placeholder=""
              value={fd.boxFilling.totalPartitionConsumed}
              onChange={e => updSection("boxFilling", { totalPartitionConsumed: e.target.value })} />
          </div>
          <div>
            <label>Total Corner Triangle Consumed</label>
            <input type="text" placeholder=""
              value={fd.boxFilling.totalCornerTriangleConsumed}
              onChange={e => updSection("boxFilling", { totalCornerTriangleConsumed: e.target.value })} />
          </div>
        </div>
        <WorkersBlock workers={fd.boxFilling.workers}
          onChange={w => updSection("boxFilling", { workers: w })} />
      </div>

      {/* ── SECTION 7 — BOX FINISHED WITH LINER OR BOX SHRINK ──────────── */}
      <div className="card">
        <SectionHeader title="Box Finished with Liner or Box Shrink" number={7} />
        <TimingBlock timing={fd.boxFinishing} onChange={t => updSection("boxFinishing", t)} />
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginTop: 10 }}>
          <div>
            <label>Total Shrink Wrap / Liner Consumed</label>
            <input type="text" placeholder=""
              value={fd.boxFinishing.totalShrinkWrapLinerConsumed}
              onChange={e => updSection("boxFinishing", { totalShrinkWrapLinerConsumed: e.target.value })} />
          </div>
          <div>
            <label>Box Gross Weight (1–5)</label>
            <div style={{ display: "flex", gap: 6 }}>
              {fd.boxFinishing.boxGrossWeight.map((v, i) => (
                <input key={i} type="text" placeholder={String(i + 1)}
                  value={v}
                  onChange={e => {
                    const arr = [...fd.boxFinishing.boxGrossWeight] as [string, string, string, string, string];
                    arr[i] = e.target.value;
                    updSection("boxFinishing", { boxGrossWeight: arr });
                  }}
                  style={{ width: 60, textAlign: "center" }} />
              ))}
            </div>
          </div>
        </div>
        <WorkersBlock workers={fd.boxFinishing.workers}
          onChange={w => updSection("boxFinishing", { workers: w })} />
      </div>

      {/* ── REMARKS + SIGN BLOCK ────────────────────────────────────────── */}
      <div className="card">
        <SectionHeader title="Remarks &amp; Sign-offs" />
        <div>
          <label>Remarks</label>
          <textarea rows={2} placeholder="Any remarks…"
            value={remarks} onChange={e => setRemarks(e.target.value)}
            style={{ width: "100%", resize: "vertical" }} />
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 10, marginTop: 10 }}>
          <div><label>Prepared By</label>
            <input type="text" placeholder="Name"
              value={preparedBy} onChange={e => setPreparedBy(e.target.value)} /></div>
          <div><label>Verified By</label>
            <input type="text" placeholder="Name"
              value={verifiedBy} onChange={e => setVerifiedBy(e.target.value)} /></div>
          <div><label>Confirmed By</label>
            <input type="text" placeholder="Name"
              value={confirmedBy} onChange={e => setConfirmedBy(e.target.value)} /></div>
        </div>
      </div>

      {/* ── PACKING MATERIAL TABLE ──────────────────────────────────────── */}
      <div className="card">
        <SectionHeader title="Packing Material" />
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
            <thead>
              <tr style={{ background: ACCENT + "10", borderBottom: `2px solid ${ACCENT}40` }}>
                <th style={{ padding: "7px 10px", textAlign: "left", fontWeight: 600, color: "var(--ink-soft)" }}>Sr.No</th>
                <th style={{ padding: "7px 10px", textAlign: "left", fontWeight: 600, color: "var(--ink-soft)" }}>Item</th>
                <th style={{ padding: "7px 10px", fontWeight: 600, color: "var(--ink-soft)" }}>Taken</th>
                <th style={{ padding: "7px 10px", fontWeight: 600, color: "var(--ink-soft)" }}>Consume</th>
                <th style={{ padding: "7px 10px", fontWeight: 600, color: "var(--ink-soft)" }}>Balance</th>
                <th style={{ padding: "7px 10px", fontWeight: 600, color: "var(--ink-soft)" }}>Wastage</th>
                <th style={{ padding: "7px 10px", fontWeight: 600, color: "var(--ink-soft)" }}>Remark</th>
              </tr>
            </thead>
            <tbody>
              {PACKING_MATERIAL_ITEMS.map((item, idx) => {
                const row = fd.packingMaterial[item] ?? { taken: "", consume: "", balance: "", wastage: "", remark: "" };
                return (
                  <tr key={item} style={{ borderBottom: "1px solid var(--line)" }}>
                    <td style={{ padding: "5px 10px", color: "var(--ink-soft)" }}>{idx + 1}</td>
                    <td style={{ padding: "5px 10px", fontWeight: 600 }}>{item}</td>
                    {(["taken", "consume", "balance", "wastage"] as const).map(field => (
                      <td key={field} style={{ padding: "3px 6px" }}>
                        <input type="text" value={row[field]}
                          onChange={e => updMaterial(item, field, e.target.value)}
                          style={{ width: 80, textAlign: "center" }} />
                      </td>
                    ))}
                    <td style={{ padding: "3px 6px" }}>
                      <input type="text" value={row.remark}
                        onChange={e => updMaterial(item, "remark", e.target.value)}
                        style={{ width: 120 }} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* ── BOTTOM SIGN-OFFS ────────────────────────────────────────────── */}
      <div className="card">
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 10 }}>
          <div><label>Operator</label>
            <input type="text" placeholder="Name"
              value={signOperator} onChange={e => setSignOperator(e.target.value)} /></div>
          <div><label>Supervisor</label>
            <input type="text" placeholder="Name"
              value={signSupervisor} onChange={e => setSignSupervisor(e.target.value)} /></div>
          <div><label>Manager</label>
            <input type="text" placeholder="Name"
              value={signManager} onChange={e => setSignManager(e.target.value)} /></div>
        </div>
      </div>

      {/* ── SAVE BUTTON ─────────────────────────────────────────────────── */}
      <div style={{ display: "flex", gap: 10, marginBottom: 24 }}>
        <button type="button" className="btn btn-primary"
          style={{ width: "auto", padding: "12px 32px", marginTop: 0, fontSize: 15 }}
          disabled={submitting}
          onClick={handleSave}>
          {submitting ? "Saving…" : editId ? "Save Changes" : "Save Packing Record"}
        </button>
        {(editId || batchNo || productName) && (
          <button type="button" className="btn btn-ghost"
            style={{ width: "auto", padding: "12px 20px", marginTop: 0 }}
            onClick={resetForm}>
            Clear
          </button>
        )}
      </div>

      {/* ── PAST RECORDS ────────────────────────────────────────────────── */}
      <div className="card">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
          <SectionHeader title="Recent Packing Records (last 50)" />
          <button type="button" className="btn btn-ghost"
            style={{ width: "auto", padding: "6px 14px", fontSize: 12, marginTop: 0 }}
            onClick={loadRecords}>Refresh</button>
        </div>
        {loading ? (
          <div className="empty">Loading…</div>
        ) : records.length === 0 ? (
          <div className="empty">No packing records yet. Save your first record above.</div>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table className="dash" style={{ minWidth: 640 }}>
              <thead>
                <tr>
                  <th>MFG Date</th>
                  <th>Batch No.</th>
                  <th>Product</th>
                  <th>Lot No. Used</th>
                  <th>Operator</th>
                  <th>Saved On</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {records.map(r => (
                  <tr key={r.id}>
                    <td style={{ whiteSpace: "nowrap", fontSize: 13 }}>{fmtDate(r.mfg_date)}</td>
                    <td style={{ fontWeight: 600, fontSize: 13 }}>{r.batch_no ?? "—"}</td>
                    <td style={{ fontSize: 12 }}>{r.product_name ?? "—"}</td>
                    <td style={{ fontSize: 12 }}>{r.lot_no_used ?? "—"}</td>
                    <td style={{ fontSize: 12 }}>{r.operator_name ?? "—"}</td>
                    <td style={{ fontSize: 11, color: "var(--ink-soft)", whiteSpace: "nowrap" }}>
                      {new Date(r.created_at).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })}
                    </td>
                    <td>
                      <button type="button" className="btn btn-ghost"
                        style={{ width: "auto", padding: "4px 10px", fontSize: 11, marginTop: 0 }}
                        onClick={() => startEdit(r)}>
                        Edit
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}
