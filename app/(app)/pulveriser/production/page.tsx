"use client";

// =============================================================================
// Pulveriser Job Card — Production (Form JSCI/PROD/02)
//
// Production creates 1–6 ENTRIES under a single shared JOB NUMBER. Each entry
// is its own pulveriser_job_cards row (Option A) with its own Party/CODE and a
// full set of details (batch number + production plan + sulphur + oil), filled
// in sequence. On "Create", one row per entry is inserted, all sharing the same
// job_number / machine / date / shift. Each row starts as 'pending_stores' and
// moves through Stores → Operator → Lab independently.
//
// Shared (header) fields: machine_number, job_number, shift, job_date.
// Per-entry fields: party_code, material_code (BATCH NUMBER), planned_production_mt,
//   sulphur_supplier/lot/empty_date, oil_supplier/batch/quantity.
// =============================================================================

import { useCallback, useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { createClient } from "@/lib/supabase-browser";
import DateField, { isoToDisplay } from "@/components/DateField";
import NumericInput from '@/components/NumericInput';
import { useFormDraft, draftKey } from "@/lib/use-form-draft";
import { useAuth } from "@/lib/auth-context";
import { useModule } from "@/lib/module-context";
import { useToast } from "@/lib/toast-context";
import {
  PULVERISER_MACHINES,
  groupByJobNumber,
  type PulveriserMachine,
  type VfdParameter,
  type PulveriserJobCard,
  type PulveriserJobCardReview,
  type PulveriserStatus,
  type Vendor,
  type SulphurLotRemaining,
} from "@/lib/types";
import { notifyEvent } from "@/lib/notifications/notify-client";
import { buildProductionEmail } from "@/lib/notifications/pulveriser-emails";
import { useFieldAudit } from "@/lib/use-field-audit";

// Crude sulphur vendor list is loaded from the vendors table (migration 058).
// The static SULPHUR_VENDORS array has been replaced by a DB query on mount.

const MAX_ENTRIES = 6;

// Preferred display order for the Party/CODE dropdown (matches vfd_parameters
// party_code labels after migration 043). Codes not listed here fall to the end,
// alphabetically.
const PARTY_CODE_ORDER = [
  "Ceat 108",
  "M2615",
  "Plain-2615",
  "Apollo 160108",
  "LANXESS",
  "Ceat R5299",
  "Plain Lanxess",
  "JKI-108",
  "Shakti",
  "Rubber",
  "WE-10",
  "Sulphur Powder",
  "HARVEST",
  "A20 SC",
  "Export",
] as const;

function partyCodeRank(code: string): number {
  const idx = PARTY_CODE_ORDER.indexOf(code as (typeof PARTY_CODE_ORDER)[number]);
  return idx === -1 ? PARTY_CODE_ORDER.length : idx;
}

function todayISO() {
  return new Date().toISOString().slice(0, 10);
}

// One Party/CODE entry within a job. Each becomes its own job-card row.
interface Entry {
  key: string;
  partyCode: string;
  batchNumber: string;      // was माल का कोड नंबर — stored in material_code
  plannedKg: string;        // entered in KG; converted to MT (÷1000) on save
  sulVendorId: string;      // selected vendor id (from vendors table)
  sulSourceReceiptId: string; // selected rm_receipts.id (from v_sulphur_receipt_remaining)
  sulLot: string;
  sulEmptyDate: string;
  oilSupplier: string;
  oilReceivedDate: string;   // ISO YYYY-MM-DD; shown as DD/MM/YYYY. Stored in oil_batch_number column.
  oilQty: string;
}

function blankEntry(): Entry {
  return {
    key: `e-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    partyCode: "", batchNumber: "", plannedKg: "",
    sulVendorId: "", sulSourceReceiptId: "", sulLot: "", sulEmptyDate: "",
    oilSupplier: "", oilReceivedDate: "", oilQty: "",
  };
}

export default function PulveriserProductionPage() {
  const { user, profile } = useAuth();
  const { activeFactory } = useModule();
  const { showToast } = useToast();
  const supabase = createClient();

  // Which sub-view is showing: the new-job-card form, the "my cards" list, or
  // the rejected queue.
  const [view, setView] = useState<"new" | "mine" | "rejected">("new");
  const [rejectedCount, setRejectedCount] = useState(0);
  const audit = useFieldAudit();

  // ── Edit mode ───────────────────────────────────────────────────────────
  // When set, the form is editing ONE existing job-card row (UPDATE) instead
  // of creating new rows. Only a single entry is shown while editing, because
  // each entry is its own pulveriser_job_cards row.
  const [editId, setEditId] = useState<string | null>(null);
  const [editStatus, setEditStatus] = useState<string | null>(null);

  // ── Draft autosave ────────────────────────────────────────────────────────
  // Persist the whole in-progress job card locally so a closed tab/browser
  // never loses typed data. Keyed per route + factory + user.
  const pathname = usePathname();
  interface DraftShape {
    machine: PulveriserMachine;
    jobNumber: string;
    shift: "Day" | "Night" | "";
    jobDate: string;
    entries: Entry[];
    inchargeRemarks: string;
  }
  const draft = useFormDraft<DraftShape>(
    draftKey(pathname, activeFactory?.id, user?.id),
  );
  const d0 = draft.restored;

  // Shared header (seeded from any saved draft)
  const [machine, setMachine]     = useState<PulveriserMachine>(d0?.machine ?? "M1");
  const [jobNumber, setJobNumber] = useState(d0?.jobNumber ?? "");
  const [shift, setShift]         = useState<"Day" | "Night" | "">(d0?.shift ?? "");
  const [jobDate, setJobDate]     = useState(d0?.jobDate ?? todayISO());

  // 1–6 entries (seeded from any saved draft)
  const [entries, setEntries]     = useState<Entry[]>(
    d0?.entries && d0.entries.length > 0 ? d0.entries : [blankEntry()],
  );
  const [inchargeRemarks, setInchargeRemarks] = useState(d0?.inchargeRemarks ?? "");
  const [submitting, setSubmitting] = useState(false);

  // Mill-type VFD rows drive the Party/CODE dropdown + oil standard lookup.
  const [millParams, setMillParams] = useState<VfdParameter[]>([]);
  // Customer names keyed by party_code — loaded from the parties table so the
  // production dropdown shows the same "code · name" label as batch analysis.
  const [partyNames, setPartyNames] = useState<Record<string, string>>({});
  // Crude sulphur vendors (from vendors table, migration 058).
  const [sulVendors, setSulVendors] = useState<Vendor[]>([]);
  // Available receipt lots keyed by vendor_id (from v_sulphur_lot_remaining).
  // Only lots with quantity_remaining_mt > 0 are shown; depleted ones are
  // listed separately so Production can see but is warned.
  const [sulLots, setSulLots] = useState<SulphurLotRemaining[]>([]);

  const loadParams = useCallback(async () => {
    const [{ data, error }, { data: pData }, { data: vData }, { data: lData }] = await Promise.all([
      supabase.from("vfd_parameters").select("*").eq("machine_type", "mill").order("party_code"),
      supabase.from("parties").select("party_code, customer_name").eq("is_active", true),
      supabase.from("vendors").select("*").eq("vendor_type", "crude_sulphur").eq("is_active", true).order("vendor_name"),
      supabase.from("v_sulphur_receipt_remaining").select("*").order("received_date", { ascending: false }),
    ]);
    if (error) { showToast("VFD codes load nahi hue: " + error.message, true); return; }
    setMillParams((data ?? []) as VfdParameter[]);
    const names: Record<string, string> = {};
    for (const p of (pData ?? []) as { party_code: string; customer_name: string | null }[]) {
      if (p.customer_name && p.customer_name !== p.party_code) names[p.party_code] = p.customer_name;
    }
    setPartyNames(names);
    setSulVendors((vData ?? []) as Vendor[]);
    setSulLots((lData ?? []) as SulphurLotRemaining[]);
  }, [supabase, showToast]);

  useEffect(() => { loadParams(); }, [loadParams]);

  // Party codes that run without oil dosing. If their mill row ever has a NULL
  // oil_feed_std (data drift after the 043 renames), treat it as 0 so oil
  // required computes to a real 0 kg instead of showing "NA". Migration 051
  // fixes the DB side; this keeps the UI correct even before it is applied.
  const ZERO_OIL_CODES = new Set<string>([
    "Shakti", "Rubber", "Ceat 108", "Plain-2615", "Plain Lanxess", "Sulphur Powder",
    "HARVEST", "A20 SC", "Export",
  ]);

  const oilStdFor = (partyCode: string): number | null => {
    const std = millParams.find(p => p.party_code === partyCode)?.oil_feed_std ?? null;
    if (std === null && ZERO_OIL_CODES.has(partyCode)) return 0;
    return std;
  };
  const paramFor = (partyCode: string): VfdParameter | null =>
    millParams.find(p => p.party_code === partyCode) ?? null;

  // Planned production is entered in KG. The DB column planned_production_mt is
  // still in MT (no schema change), so convert KG → MT (÷1000) at the boundary.
  const plannedMtFor = (e: Entry): number | null => {
    const kg = e.plannedKg.trim() === "" ? null : Number(e.plannedKg);
    return kg !== null && Number.isFinite(kg) ? kg / 1000 : null;
  };

  const oilRequiredFor = (e: Entry): number | null => {
    const std = oilStdFor(e.partyCode);
    const kg = e.plannedKg.trim() === "" ? null : Number(e.plannedKg);
    // oil required (kg) = planned KG × oil_feed_std  (== MT×1000×std)
    return kg !== null && std !== null && Number.isFinite(kg) ? kg * std : null;
  };

  const updateEntry = (key: string, patch: Partial<Entry>) =>
    setEntries(prev => prev.map(e => e.key === key ? { ...e, ...patch } : e));

  const addEntry = () => {
    if (entries.length >= MAX_ENTRIES) {
      showToast(`Ek job number mein maximum ${MAX_ENTRIES} entries.`, true);
      return;
    }
    setEntries(prev => [...prev, blankEntry()]);
  };

  const removeEntry = (key: string) => {
    if (entries.length === 1) { showToast("Kam se kam ek entry zaroori hai.", true); return; }
    setEntries(prev => prev.filter(e => e.key !== key));
  };

  // Autosave the live form state on every change (debounced inside the hook).
  // Skipped while editing an existing card so an edit never overwrites the
  // "new card" draft.
  const draftSave = draft.save;
  useEffect(() => {
    if (editId) return;
    draftSave({ machine, jobNumber, shift, jobDate, entries, inchargeRemarks });
  }, [machine, jobNumber, shift, jobDate, entries, inchargeRemarks, draftSave, editId]);

  const reset = () => {
    setJobNumber(""); setShift(""); setJobDate(todayISO());
    setEntries([blankEntry()]);
    setInchargeRemarks("");
    audit.reset();
    draft.clear();
  };

  // Leave edit mode and return the form to a clean "create new" state.
  const cancelEdit = useCallback(() => {
    setEditId(null);
    setEditStatus(null);
    setMachine("M1");
    setJobNumber(""); setShift(""); setJobDate(todayISO());
    setEntries([blankEntry()]);
    audit.reset();
    draft.clear();
  }, [audit, draft]);

  // Load one existing job-card row into the form for editing. The create form
  // becomes a single-entry editor; "Create" turns into "Update".
  const loadForEdit = useCallback((jc: PulveriserJobCard) => {
    // Don't let a half-typed draft overwrite the loaded values.
    draft.clear();
    audit.reset();

    setEditId(jc.id);
    setEditStatus(jc.status);
    setMachine((jc.machine_number ?? "M1") as PulveriserMachine);
    setJobNumber(jc.job_number ?? "");
    setShift((jc.shift as "Day" | "Night" | "") ?? "");
    setJobDate(jc.job_date ?? todayISO());

    // Rebuild the single Entry from the row's Production-owned columns.
    // planned_production_mt is stored in MT; the form edits KG (×1000).
    setEntries([{
      key:                `edit-${jc.id}`,
      partyCode:          jc.party_code ?? "",
      batchNumber:        jc.material_code ?? "",
      plannedKg:          jc.planned_production_mt != null ? String(jc.planned_production_mt * 1000) : "",
      // The form's vendor/receipt pickers are keyed by ids we don't have on the
      // row (only the denormalised text). Prefill the free-text sulphur fields
      // so they're preserved; the user can re-pick a receipt if they need to.
      sulVendorId:        "",
      sulSourceReceiptId: jc.sulphur_source_receipt_id ?? "",
      sulLot:             jc.sulphur_lot_number ?? "",
      sulEmptyDate:       jc.sulphur_empty_date ?? "",
      oilSupplier:        jc.oil_supplier ?? "",
      // oil_batch_number column stores the Oil Received Date (ISO).
      oilReceivedDate:    jc.oil_batch_number ?? "",
      oilQty:             jc.oil_quantity != null ? String(jc.oil_quantity) : "",
    }]);

    setView("new");
    if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "smooth" });
  }, [draft, audit]);

  // Update ONE existing job-card row (edit mode). Writes only Production-owned
  // columns. The DB RLS (pulv_jc_update_production) permits this only while the
  // row is still 'pending'; if it has moved on, the update is blocked and we
  // surface a clear message rather than failing silently.
  const handleUpdate = async () => {
    if (!user) { showToast("Session expired — sign in again.", true); return; }
    if (!activeFactory) { showToast("Select a factory/module first.", true); return; }
    if (!editId) return;

    const e = entries[0];
    if (!e) { showToast("Nothing to update.", true); return; }
    if (!e.partyCode)        { showToast("Party/CODE required (drives the oil standard).", true); return; }
    if (!e.batchNumber.trim()) { showToast("Batch Number required.", true); return; }

    setSubmitting(true);
    try {
      const patch = {
        machine_number:        machine,
        job_number:            jobNumber.trim() || null,
        shift:                 shift || null,
        job_date:              jobDate || null,
        material_code:         e.batchNumber.trim(),
        party_code:            e.partyCode,
        planned_production_mt: plannedMtFor(e),
        oil_required_kg:       oilRequiredFor(e),
        sulphur_supplier:      (() => {
          const v = sulVendors.find(v => v.id === e.sulVendorId);
          return v ? v.vendor_name : (e.sulLot.trim() || null);
        })(),
        sulphur_lot_number:    e.sulLot.trim() || null,
        sulphur_empty_date:    (() => {
          const lot = sulLots.find(l => l.receipt_id === e.sulSourceReceiptId);
          return lot?.received_date ?? (e.sulEmptyDate || null);
        })(),
        sulphur_source_receipt_id: e.sulSourceReceiptId || null,
        oil_supplier:          e.oilSupplier.trim() || null,
        oil_batch_number:      e.oilReceivedDate || null,
        oil_quantity:          e.oilQty.trim() === "" ? null : Number(e.oilQty),
      };

      const { data, error } = await supabase
        .from("pulveriser_job_cards")
        .update(patch)
        .eq("id", editId)
        .select("id");

      if (error) { showToast("Could not update: " + error.message, true); return; }
      if (!data || data.length === 0) {
        showToast(
          "Update blocked — this card can only be edited before it is submitted for QC " +
          `(current status: ${editStatus ?? "unknown"}).`,
          true,
        );
        return;
      }

      void audit.flush(supabase, user.id, "job_card", editId);
      showToast("Job card updated ✓");
      cancelEdit();
    } catch {
      showToast("Network error — try again.", true);
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreate = async () => {
    if (!user) { showToast("Session expired — sign in again.", true); return; }
    if (!activeFactory) { showToast("Select a factory/module first.", true); return; }

    // Validate every entry before inserting anything.
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      if (!e.partyCode) {
        showToast(`Entry ${i + 1}: Party/CODE required (drives the oil standard).`, true);
        return;
      }
      if (!e.batchNumber.trim()) {
        showToast(`Entry ${i + 1}: Batch Number required.`, true);
        return;
      }
    }

    setSubmitting(true);
    try {
      const nowISO = new Date().toISOString();
      const rows = entries.map(e => {
        const mt = plannedMtFor(e);
        return {
          factory_id:            activeFactory.id,
          status:                "pending_stores" as const,
          machine_number:        machine,
          job_number:            jobNumber.trim() || null,
          shift:                 shift || null,
          job_date:              jobDate || null,
          material_code:         e.batchNumber.trim(),   // BATCH NUMBER
          party_code:            e.partyCode,
          planned_production_mt: mt,
          oil_required_kg:       oilRequiredFor(e),
          // Backward-compat: populate legacy text fields from the selected receipt
          // so downstream pages (operator, lab, stores, reports) still read them.
          sulphur_supplier:      (() => {
            const v = sulVendors.find(v => v.id === e.sulVendorId);
            return v ? v.vendor_name : (e.sulLot.trim() || null);
          })(),
          sulphur_lot_number:    e.sulLot.trim() || null,
          sulphur_empty_date:    (() => {
            const lot = sulLots.find(l => l.receipt_id === e.sulSourceReceiptId);
            return lot?.received_date ?? (e.sulEmptyDate || null);
          })(),
          // Receipt link (migration 060)
          sulphur_source_receipt_id: e.sulSourceReceiptId || null,
          oil_supplier:          e.oilSupplier.trim() || null,
          // oil_batch_number column now stores the Oil Received Date (ISO YYYY-MM-DD).
          oil_batch_number:      e.oilReceivedDate || null,
          oil_quantity:          e.oilQty.trim() === "" ? null : Number(e.oilQty),
          production_by:         user.id,
          production_at:         nowISO,
          incharge_remarks:      inchargeRemarks.trim() || null,
        };
      });

      // Insert all entries in one call. .select() so an RLS-blocked insert
      // surfaces a real error instead of a silent 204.
      const { data, error } = await supabase
        .from("pulveriser_job_cards")
        .insert(rows)
        .select("id");

      if (error) { showToast("Could not create job card: " + error.message, true); return; }
      if (!data || data.length === 0) {
        showToast("Save was blocked — your account may not have access to this factory.", true);
        return;
      }

      // Fire-and-forget email for each created job card entry (reuses nowISO from above)
      for (let i = 0; i < entries.length; i++) {
        const e  = entries[i];
        // Derive backward-compat sulphur fields from the receipt selection.
        const sulVendorName = sulVendors.find(v => v.id === e.sulVendorId)?.vendor_name ?? null;
        const sulReceiptDate = sulLots.find(l => l.receipt_id === e.sulSourceReceiptId)?.received_date ?? (e.sulEmptyDate || null);
        const { subject, html } = buildProductionEmail({
          jobNumber:           jobNumber.trim() || null,
          machineNumber:       machine,
          materialCode:        e.batchNumber.trim(),
          partyCode:           e.partyCode,
          plannedProductionMt: plannedMtFor(e),
          oilRequiredKg:       oilRequiredFor(e),
          sulphurSupplier:     sulVendorName,
          sulphurLotNumber:    e.sulLot.trim()  || null,
          sulphurEmptyDate:    sulReceiptDate,
          oilSupplier:         e.oilSupplier.trim()  || null,
          // Oil Received Date — pass as DD/MM/YYYY for display in the email.
          oilBatchNumber:      e.oilReceivedDate ? isoToDisplay(e.oilReceivedDate) : null,
          oilQuantity:         e.oilQty.trim() === "" ? null : Number(e.oilQty),
          submittedByName:     profile?.full_name ?? "—",
          submittedAt:         nowISO,
          jobDate:             jobDate || null,
          shift:               shift   || null,
        });
        void notifyEvent({
          eventType:   "pulveriser_production",
          subject,
          html,
          factoryId:   activeFactory.id,
          referenceId: data[i]?.id,
          sheetData: {
            type: "job_card",
            row: {
              job_number:                jobNumber.trim() || `row-${data[i]?.id}`,
              party_code:                e.partyCode || null,
              machine_number:            machine,
              material_code:             e.batchNumber.trim(),
              status:                    "pending_stores",
              planned_production_kg:     plannedMtFor(e) != null ? plannedMtFor(e)! * 1000 : null,
              oil_required_kg:           oilRequiredFor(e),
              sulphur_vendor:            sulVendorName,
              sulphur_lot_number:        e.sulLot.trim()  || null,
              date_rm_received:          sulReceiptDate,
              sulphur_source_receipt_id: e.sulSourceReceiptId || null,
              oil_supplier:              e.oilSupplier.trim()  || null,
              // oil_batch_number column now carries the Oil Received Date (ISO).
              oil_batch_number:          e.oilReceivedDate     || null,
              oil_quantity:              e.oilQty.trim() === "" ? null : Number(e.oilQty),
              production_by:             profile?.full_name ?? null,
              production_at:             nowISO,
            },
          },
        });
      }

      showToast(
        `${data.length} ${data.length === 1 ? "entry" : "entries"} created ✓ — ` +
        "Stores will issue oil, then the operator fills their part.",
      );
      // Flush field-level audit log — one INSERT per job card entry
      for (let i = 0; i < data.length; i++) {
        if (data[i]?.id) {
          void audit.flush(supabase, user.id, "job_card", data[i].id);
        }
      }
      reset();
    } catch {
      showToast("Network error — try again.", true);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      {/* Sub-tabs: New Job Card | My Job Cards | Rejected Job Cards */}
      <div style={{ display: "flex", gap: 8, marginBottom: 14, flexWrap: "wrap" }}>
        <button type="button"
          className={`chip${view === "new" ? " selected" : ""}`}
          onClick={() => setView("new")}>
          {editId ? "Editing Job Card" : "New Pulveriser Job Card"}
        </button>
        <button type="button"
          className={`chip${view === "mine" ? " selected" : ""}`}
          onClick={() => setView("mine")}>
          Job Cards
        </button>
        <button type="button"
          className={`chip${view === "rejected" ? " selected" : ""}`}
          onClick={() => setView("rejected")}
          style={rejectedCount > 0 ? { borderColor: "var(--warn)", color: "var(--warn)" } : undefined}>
          Rejected Job Cards
          {rejectedCount > 0 && (
            <span style={{
              marginLeft: 8, background: "var(--warn)", color: "#fff",
              borderRadius: 10, padding: "1px 8px", fontSize: 11, fontWeight: 700,
            }}>{rejectedCount}</span>
          )}
        </button>
      </div>

      {/* Job Cards — full factory list; click a card to load it for editing. */}
      {view === "mine" && (
        <AllJobCards onEdit={loadForEdit} editingId={editId} />
      )}

      {/* Keep TriageQueue mounted so it always reports the live count for the
          badge, but only show its full UI on the Rejected tab. */}
      <TriageQueue onCount={setRejectedCount} hidden={view !== "rejected"} />

      {view === "new" && (
      <>
      {editId && (
        <div className="card" style={{
          borderLeft: "4px solid var(--brand, #c0632f)", background: "#fff8f3",
          display: "flex", alignItems: "center", justifyContent: "space-between",
          gap: 12, flexWrap: "wrap",
        }}>
          <div>
            <strong>Editing a started job card</strong>
            <div className="field-hint">
              {jobNumber ? `Job ${jobNumber} · ` : ""}status: {editStatus ?? "—"}.
              Correct the fields below and press Update. Editing is allowed in any
              pre-QC stage; once a card is submitted for QC it becomes read-only.
            </div>
          </div>
          <button type="button" className="btn btn-secondary"
            style={{ width: "auto" }} disabled={submitting} onClick={cancelEdit}>
            Cancel edit
          </button>
        </div>
      )}

      <div className="card">
        <h3>{editId ? "Edit Pulveriser Job Card" : "New Pulveriser Job Card"}</h3>
        <div className="field-hint" style={{ marginBottom: 12 }}>
          {editId
            ? "You are editing one existing entry. Multiple-entry editing is not supported — each entry is its own card."
            : `One Job Number can hold up to ${MAX_ENTRIES} entries (different Party/CODE). Fill each entry fully, then add another or create.`}
        </div>

        <div className="row2">
          <div>
            <label>Machine Number *</label>
            <select value={machine} onChange={e => { setMachine(e.target.value as PulveriserMachine); audit.record("machine_number", e.target.value); }}>
              {PULVERISER_MACHINES.map(m => <option key={m} value={m}>{m}</option>)}
            </select>
          </div>
          <div>
            <label>Job Number</label>
            <input type="text" placeholder="e.g. JB-0451" value={jobNumber}
              onChange={e => setJobNumber(e.target.value)}
              onBlur={() => audit.record("job_number", jobNumber)} />
          </div>
        </div>

        <div className="row2">
          <div>
            <label>Job Date</label>
            <DateField value={jobDate} onChange={setJobDate}
              onBlur={() => audit.record("job_date", jobDate)} />
          </div>
          <div>
            <label>Shift</label>
            <div className="chip-group">
              {(["Day", "Night"] as const).map(s => (
                <div key={s} className={`chip${shift === s ? " selected" : ""}`}
                  onClick={() => setShift(s)}>
                  {s === "Day" ? "Day (8am–8pm)" : "Night (8pm–8am)"}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {entries.map((e, idx) => {
        const param = paramFor(e.partyCode);
        const oilStd = param?.oil_feed_std ?? null;
        const oilReq = oilRequiredFor(e);
        return (
          <div className="card" key={e.key} style={{ borderColor: "var(--brand, var(--line))" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
              <h3 style={{ margin: 0 }}>Entry {idx + 1}</h3>
              {entries.length > 1 && (
                <button type="button" className="btn btn-ghost"
                  style={{ fontSize: 12, padding: "3px 10px", color: "var(--warn)" }}
                  onClick={() => removeEntry(e.key)}>
                  Remove
                </button>
              )}
            </div>

            {/* Identity: Party/CODE + Batch Number */}
            <div className="row2">
              <div>
                <label>Party / CODE *</label>
                <select value={e.partyCode}
                  onChange={ev => updateEntry(e.key, { partyCode: ev.target.value })}>
                  <option value="">— select party/code —</option>
                  {[...millParams]
                    .sort((a, b) => {
                      const ra = partyCodeRank(a.party_code);
                      const rb = partyCodeRank(b.party_code);
                      return ra !== rb ? ra - rb : a.party_code.localeCompare(b.party_code);
                    })
                    .map(p => (
                      <option key={p.id} value={p.party_code}>
                        {p.party_code}{partyNames[p.party_code] ? ` · ${partyNames[p.party_code]}` : ""}
                      </option>
                    ))}
                </select>
              </div>
              <div>
                <label>Batch Number *</label>
                <input type="text" placeholder="e.g. B-1024" value={e.batchNumber}
                  onChange={ev => updateEntry(e.key, { batchNumber: ev.target.value })}
                  onBlur={() => audit.record(`entry_${idx}_batch_number`, e.batchNumber)} />
              </div>
            </div>
            {e.partyCode && param && (
              <div className="field-hint" style={{ marginTop: 6 }}>
                Oil standard (oil_feed_std): {oilStd ?? "NA"}
                {" · "}Classifier VFD: {param.classifier_vfd ?? "—"}
                {" · "}Feeder VFD: {param.feeder_vfd ?? "—"}
              </div>
            )}

            {/* Production plan */}
            <label style={{ marginTop: 12 }}>Planned Production (kg)</label>
            <NumericInput allowDecimal={false} min="0" placeholder="0"
              value={e.plannedKg}
              onChange={ev => updateEntry(e.key, { plannedKg: ev.target.value })}
              onBlur={() => audit.record(`entry_${idx}_planned_kg`, e.plannedKg)} />
            <div className="field-hint" style={{ marginTop: 8 }}>
              Oil required (auto):{" "}
              {oilReq !== null ? (
                <b>{oilReq.toFixed(3)} kg</b>
              ) : oilStd === null && e.partyCode ? (
                <span>— no oil standard for this code (NA)</span>
              ) : (
                <span>— enter planned MT and select a code</span>
              )}
            </div>

            {/* Crude Sulphur */}
            <div style={{ marginTop: 14, fontWeight: 700, fontSize: 13 }}>Crude Sulphur</div>
            {/* Step 1 — Vendor */}
            <label>Vendor</label>
            <select value={e.sulVendorId}
              onChange={ev => {
                // Switching vendor clears the receipt selection.
                updateEntry(e.key, { sulVendorId: ev.target.value, sulSourceReceiptId: "", sulEmptyDate: "" });
              }}>
              <option value="">-- Select vendor --</option>
              {sulVendors.map(v => (
                <option key={v.id} value={v.id}>{v.vendor_name}</option>
              ))}
            </select>

            {/* Step 2 — Receipt date (filtered to this vendor's available lots) */}
            {e.sulVendorId && (() => {
              const vendorLots = sulLots.filter(l => l.vendor_id === e.sulVendorId);
              const availableLots = vendorLots.filter(l => (l.quantity_remaining_mt ?? 0) > 0);
              const depletedLots  = vendorLots.filter(l => (l.quantity_remaining_mt ?? 0) <= 0);
              const selectedLot   = sulLots.find(l => l.receipt_id === e.sulSourceReceiptId);

              return (
                <>
                  {vendorLots.length === 0 ? (
                    <div className="field-hint" style={{ marginTop: 6, color: "var(--warn)" }}>
                      No receipts recorded for this vendor yet. Ask Lab to enter
                      the incoming inspection (RM QC) for this delivery first.
                    </div>
                  ) : (
                    <>
                      <label style={{ marginTop: 10 }}>Receipt Date</label>
                      <select value={e.sulSourceReceiptId}
                        onChange={ev => {
                          const lot = sulLots.find(l => l.receipt_id === ev.target.value);
                          updateEntry(e.key, {
                            sulSourceReceiptId: ev.target.value,
                            sulEmptyDate: lot?.received_date ?? "",
                          });
                        }}>
                        <option value="">-- Select receipt --</option>
                        {availableLots.map(l => (
                          <option key={l.receipt_id} value={l.receipt_id}>
                            {l.received_date} — {l.quantity_remaining_mt?.toFixed(3)} MT remaining
                            {l.has_null_ratio_cards ? " ⚠ estimate (ratio not set)" : ""}
                          </option>
                        ))}
                        {depletedLots.length > 0 && (
                          <optgroup label="— Depleted / over-allocated —">
                            {depletedLots.map(l => (
                              <option key={l.receipt_id} value={l.receipt_id} disabled>
                                {l.received_date} — {l.quantity_remaining_mt?.toFixed(3)} MT (depleted)
                              </option>
                            ))}
                          </optgroup>
                        )}
                      </select>

                      {/* Stock display for selected lot */}
                      {selectedLot && (
                        <div style={{
                          marginTop: 8, padding: "8px 12px", borderRadius: 6, fontSize: 13,
                          background: (selectedLot.quantity_remaining_mt ?? 0) <= 0
                            ? "var(--warn-soft)"
                            : (selectedLot.quantity_remaining_mt ?? 0) < 5
                              ? "#fff8e1"
                              : "var(--ok-soft)",
                        }}>
                          <div>
                            <b>Received:</b> {selectedLot.quantity_received_mt?.toFixed(3)} MT
                            {" · "}
                            <b>Drawn (planned):</b> {selectedLot.total_planned_draw_mt.toFixed(3)} MT
                            {" · "}
                            <b style={{ color: (selectedLot.quantity_remaining_mt ?? 0) <= 0 ? "var(--warn)" : "var(--ok)" }}>
                              Remaining: {selectedLot.quantity_remaining_mt?.toFixed(3)} MT
                            </b>
                          </div>
                          {selectedLot.has_null_ratio_cards && (
                            <div style={{ marginTop: 4, color: "var(--warn)", fontSize: 12 }}>
                              ⚠ Some linked job cards have no sulphur_ratio set — remaining is an underestimate.
                            </div>
                          )}
                          {(selectedLot.quantity_remaining_mt ?? 0) <= 0 && (
                            <div style={{ marginTop: 4, color: "var(--warn)", fontWeight: 700 }}>
                              ⚠ This lot is depleted. Select a different receipt or ask Lab to record a new delivery.
                            </div>
                          )}
                        </div>
                      )}
                    </>
                  )}
                </>
              );
            })()}

            <div className="row2" style={{ marginTop: 12 }}>
              <div>
                <label>Lot Number</label>
                <input type="text" value={e.sulLot}
                  onChange={ev => updateEntry(e.key, { sulLot: ev.target.value })} />
              </div>
              <div>
                <label>Date RM was received</label>
                <DateField value={e.sulEmptyDate}
                  onChange={v => updateEntry(e.key, { sulEmptyDate: v })} />
              </div>
            </div>

            {/* Oil */}
            <div style={{ marginTop: 14, fontWeight: 700, fontSize: 13 }}>Oil</div>
            <div className="row2">
              <div>
                <label>Supplier</label>
                <input type="text" value={e.oilSupplier}
                  onChange={ev => updateEntry(e.key, { oilSupplier: ev.target.value })} />
              </div>
              <div>
                <label>Oil Received Date</label>
                <DateField value={e.oilReceivedDate}
                  onChange={v => updateEntry(e.key, { oilReceivedDate: v })} />
              </div>
            </div>
            {/* Oil Quantity input removed (29-09-26): oil required is
                auto-calculated from Planned Production × oil standard. */}
          </div>
        );
      })}

      <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
        {!editId && (
          <button type="button" className="btn btn-ghost"
            disabled={entries.length >= MAX_ENTRIES} onClick={addEntry}>
            + Add entry ({entries.length}/{MAX_ENTRIES})
          </button>
        )}

        {/* In-charge Remarks/Notes */}
        <div className="card" style={{ marginTop: 20 }}>
          <label>प्रोडक्शन इंचार्ज टिप्पणियाँ / नोट्स<br/>Production In-charge Remarks / Notes</label>
          <textarea
            rows={3}
            placeholder="यहाँ कोई भी नोट्स या टिप्पणियाँ दर्ज करें... / Enter any notes or remarks here..."
            value={inchargeRemarks}
            onChange={e => setInchargeRemarks(e.target.value)}
            style={{ width: "100%", padding: "10px", fontSize: "14px", border: "1px solid var(--border)", borderRadius: "6px" }}
          />
          <div className="field-hint">
            ये टिप्पणियाँ ऑपरेटर, स्टोर्स और केमिस्ट सभी को दिखेंगी।<br/>
            These remarks will be visible to operator, stores, and chemist.
          </div>
        </div>

        {editId ? (
          <>
            <button className="btn btn-primary" type="button"
              disabled={submitting} onClick={handleUpdate}>
              {submitting ? "Updating…" : "Update Job Card"}
            </button>
            <button className="btn btn-ghost" type="button"
              disabled={submitting} onClick={cancelEdit}>
              Cancel
            </button>
          </>
        ) : (
          <button className="btn btn-primary" type="button"
            disabled={submitting} onClick={handleCreate}>
            {submitting
              ? "Creating…"
              : `Create Job Card${entries.length > 1 ? ` (${entries.length} entries)` : ""}`}
          </button>
        )}
      </div>
      </>
      )}
    </>
  );
}

// =============================================================================
// TriageQueue — rejected job cards awaiting Production's decision.
//
// When Lab marks a card NOT OK, the DB trigger sets it to 'pending_production'
// (migration 052/053). Production reviews the Lab remark here and decides:
//   • Stores issue   → route back to 'pending_stores' (Stores re-issues oil)
//   • Operator issue → route back to 'pending'        (Operator re-runs batch)
// From there the card flows normally back to Lab for final approval.
// =============================================================================

interface RejectInfo {
  remark: string | null;
  rejected_stage: string | null;
  reviewed_at: string;
}

function TriageQueue({ onCount, hidden }: {
  onCount?: (n: number) => void;
  hidden?: boolean;
}) {
  const { user } = useAuth();
  const { activeFactory } = useModule();
  const { showToast } = useToast();
  const supabase = createClient();

  const [cards, setCards]     = useState<PulveriserJobCard[]>([]);
  const [loading, setLoading] = useState(true);
  const [rejectInfo, setRejectInfo] = useState<Record<string, RejectInfo>>({});
  const [routingId, setRoutingId]   = useState<string | null>(null);

  // Report the live count up so the parent tab can show a badge.
  useEffect(() => { onCount?.(cards.length); }, [cards.length, onCount]);

  const load = useCallback(async () => {
    if (!activeFactory) { setCards([]); setLoading(false); return; }
    setLoading(true);
    const { data, error } = await supabase
      .from("pulveriser_job_cards")
      .select("*")
      .eq("status", "pending_production")
      .eq("factory_id", activeFactory.id)
      .order("updated_at", { ascending: false });
    if (error) { showToast("Rejected cards load nahi hue: " + error.message, true); setLoading(false); return; }
    const rows = (data ?? []) as PulveriserJobCard[];
    setCards(rows);

    // Pull the latest NOT-OK review for each card (Lab remark + suggested stage).
    if (rows.length > 0) {
      const ids = rows.map(r => r.id);
      const { data: reviews } = await supabase
        .from("pulveriser_job_card_reviews")
        .select("job_card_id, result, remark, rejected_stage, reviewed_at")
        .in("job_card_id", ids)
        .eq("result", "not_ok")
        .order("reviewed_at", { ascending: false });
      const map: Record<string, RejectInfo> = {};
      for (const rv of (reviews ?? []) as {
        job_card_id: string; remark: string | null; rejected_stage: string | null; reviewed_at: string;
      }[]) {
        // First (most recent) wins because the query is ordered desc.
        if (!map[rv.job_card_id]) {
          map[rv.job_card_id] = {
            remark: rv.remark, rejected_stage: rv.rejected_stage, reviewed_at: rv.reviewed_at,
          };
        }
      }
      setRejectInfo(map);
    } else {
      setRejectInfo({});
    }
    setLoading(false);
  }, [supabase, activeFactory, showToast]);

  useEffect(() => { load(); }, [load]);

  // Route a rejected card onward. target:
  //   'pending_stores' = Stores issue (re-issue oil)
  //   'pending'        = Operator issue (operator re-runs)
  const route = async (jc: PulveriserJobCard, target: "pending_stores" | "pending") => {
    if (!user) { showToast("Session expired — sign in again.", true); return; }
    if (target === "pending" && jc.oil_issued_kg == null) {
      showToast("Operator ko bhejne se pehle oil issue hona zaroori hai. Stores ko bhejein.", true);
      return;
    }
    setRoutingId(jc.id);
    try {
      const { data, error } = await supabase
        .from("pulveriser_job_cards")
        .update({ status: target })
        .eq("id", jc.id)
        .eq("status", "pending_production")
        .select("id");
      if (error) { showToast("Route nahi hua: " + error.message, true); return; }
      if (!data || data.length === 0) {
        showToast("Save blocked — check your access or the card status.", true);
        return;
      }
      void notifyEvent({
        eventType: "pulveriser_production_triage",
        subject: `Rework routed: ${jc.job_number ?? jc.id} → ${target === "pending_stores" ? "Stores" : "Operator"}`,
        html: `<p>Production routed rejected job card <b>${jc.job_number ?? jc.id}</b> `
          + `(Party/CODE ${jc.party_code ?? "—"}) to `
          + `<b>${target === "pending_stores" ? "Stores (re-issue oil)" : "Operator (re-run batch)"}</b>.</p>`,
        factoryId: jc.factory_id,
        referenceId: jc.id,
        sheetData: {
          type: "job_card",
          row: {
            job_number: jc.job_number ?? jc.id,
            party_code: jc.party_code ?? null,
            status:     target,
          },
        },
      });
      showToast(
        target === "pending_stores"
          ? "Sent to Stores — they will re-issue oil / material."
          : "Sent to Operator — they will re-run the batch."
      );
      load();
    } catch {
      showToast("Network error — try again.", true);
    } finally {
      setRoutingId(null);
    }
  };

  // Stay mounted (so the count keeps reporting) but render nothing when the
  // parent is showing the New Job Card tab.
  if (hidden) return null;

  if (loading) {
    return (
      <div className="card">
        <h3>Rejected Job Cards</h3>
        <div className="empty">Loading…</div>
      </div>
    );
  }

  if (cards.length === 0) {
    return (
      <div className="card">
        <h3>Rejected Job Cards</h3>
        <div className="empty">No rejected job cards right now. 🎉</div>
      </div>
    );
  }

  return (
    <div className="card" style={{ borderColor: "var(--warn)" }}>
      <h3 style={{ color: "var(--warn)" }}>
        Rejected by Lab — decide where each batch goes ({cards.length})
      </h3>
      <div className="field-hint" style={{ marginBottom: 12 }}>
        Lab marked these NOT OK. Review the reason, then send each card to Stores
        (oil / material issue) or Operator (re-run the batch). It goes back to Lab
        for final approval afterwards.
      </div>

      {groupByJobNumber(cards).map(group => (
        <div key={group.jobNumber ?? group.entries[0].id} style={{ marginBottom: 14 }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: "var(--ink-soft)", margin: "4px 2px" }}>
            Job: {group.jobNumber ?? "—"}
            {group.entries.length > 1 && ` · ${group.entries.length} entries`}
          </div>
          {group.entries.map((jc, i) => {
            const info = rejectInfo[jc.id];
            const suggested = info?.rejected_stage;
            return (
              <div key={jc.id} style={{
                border: "1px solid var(--line)", borderRadius: 8,
                padding: 12, marginBottom: 10,
              }}>
                <div style={{ fontSize: 13, fontWeight: 700 }}>
                  Entry {i + 1} · {jc.machine_number ?? "—"} · Batch {jc.material_code ?? "—"}
                  {" · "}Party/CODE {jc.party_code ?? "—"}
                </div>

                {info?.remark && (
                  <div style={{
                    marginTop: 8, padding: "8px 12px", borderRadius: 6,
                    background: "var(--warn-soft)", fontSize: 13,
                  }}>
                    <div style={{ fontSize: 11, color: "var(--ink-soft)", marginBottom: 2 }}>
                      Lab remark ({new Date(info.reviewed_at).toLocaleString("en-IN")}):
                    </div>
                    <div style={{ fontWeight: 600, color: "var(--warn)" }}>{info.remark}</div>
                  </div>
                )}

                {suggested && (
                  <div style={{ fontSize: 12, color: "var(--ink-soft)", marginTop: 6 }}>
                    Lab suggested: <b>{suggested === "production" ? "Production/Stores issue" : "Operator issue"}</b>
                  </div>
                )}

                <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginTop: 10 }}>
                  <button type="button" className="btn btn-secondary"
                    style={{ width: "auto", padding: "8px 16px", marginTop: 0 }}
                    disabled={routingId === jc.id}
                    onClick={() => route(jc, "pending_stores")}>
                    {routingId === jc.id ? "…" : "Send to Stores (oil / material issue)"}
                  </button>
                  <button type="button" className="btn btn-primary"
                    style={{ width: "auto", padding: "8px 16px", marginTop: 0 }}
                    disabled={routingId === jc.id || jc.oil_issued_kg == null}
                    title={jc.oil_issued_kg == null ? "Oil not issued yet — send to Stores first" : undefined}
                    onClick={() => route(jc, "pending")}>
                    {routingId === jc.id ? "…" : "Send to Operator (re-run batch)"}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}

// =============================================================================
// AllJobCards — the factory's pulveriser job cards (consolidated list).
//
// Replaces the old separate "My submissions" page and the earlier "My Job
// Cards" tab. Shows ALL job cards for the active factory (RLS still scopes to
// factories the user can access), newest first, grouped by job number, with:
//   • status badge
//   • review/approval timeline (sent to Stores / oil issued / submitted for QC)
//   • Lab review trail (OK / NOT OK remarks) from pulveriser_job_card_reviews
//   • click-to-edit — loads the card back into the form (RLS gates pre-QC only)
//
// Rejected-card triage keeps its own tab (TriageQueue); this is the read +
// edit list.
// =============================================================================
const JC_STATUS_META: Record<PulveriserStatus, { label: string; editable: boolean }> = {
  pending:            { label: "At Production",       editable: true  },
  pending_stores:     { label: "With Stores",         editable: true  },
  pending_production: { label: "Rejected — in triage", editable: true  },
  submitted_for_qc:   { label: "Submitted for QC",    editable: false },
  finalized:          { label: "Finalized (locked)",  editable: false },
};

function fmtDateTime(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("en-IN", {
    day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false,
  });
}

function AllJobCards({ onEdit, editingId }: {
  onEdit: (jc: PulveriserJobCard) => void;
  editingId: string | null;
}) {
  const { activeFactory } = useModule();
  const { showToast } = useToast();
  const supabase = createClient();

  const [cards, setCards]     = useState<PulveriserJobCard[]>([]);
  const [reviews, setReviews] = useState<Record<string, PulveriserJobCardReview[]>>({});
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    if (!activeFactory) { setCards([]); setLoading(false); return; }
    setLoading(true);
    const { data, error } = await supabase
      .from("pulveriser_job_cards")
      .select("*")
      .eq("factory_id", activeFactory.id)
      .order("created_at", { ascending: false })
      .limit(200);
    if (error) { showToast("Job cards load nahi hue: " + error.message, true); setLoading(false); return; }
    const list = (data ?? []) as PulveriserJobCard[];
    setCards(list);

    // Load the Lab review trail for these cards.
    if (list.length > 0) {
      const { data: rev } = await supabase
        .from("pulveriser_job_card_reviews")
        .select("*")
        .in("job_card_id", list.map(c => c.id))
        .order("reviewed_at", { ascending: false });
      const grouped: Record<string, PulveriserJobCardReview[]> = {};
      for (const r of (rev ?? []) as PulveriserJobCardReview[]) {
        (grouped[r.job_card_id] ??= []).push(r);
      }
      setReviews(grouped);
    } else {
      setReviews({});
    }
    setLoading(false);
  }, [supabase, activeFactory, showToast]);

  useEffect(() => { load(); }, [load]);

  if (loading) {
    return (
      <div className="card">
        <h3>Job Cards</h3>
        <div className="empty">Loading…</div>
      </div>
    );
  }

  if (cards.length === 0) {
    return (
      <div className="card">
        <h3>Job Cards</h3>
        <div className="empty">No job cards yet.</div>
      </div>
    );
  }

  return (
    <div className="card">
      <div className="helper-row">
        <h3 style={{ margin: 0 }}>Job Cards</h3>
        <span className="count">{cards.length}</span>
      </div>
      <div className="field-hint" style={{ marginBottom: 12 }}>
        Click a card to load it back into the form and correct it. Cards in any
        pre-QC stage can be saved; once submitted for QC they become read-only.
      </div>

      {groupByJobNumber(cards).map(group => (
        <div key={group.jobNumber ?? group.entries[0].id} style={{ marginBottom: 16 }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: "var(--ink-soft)", margin: "4px 2px" }}>
            Job: {group.jobNumber ?? "—"}
            {group.entries.length > 1 && ` · ${group.entries.length} entries`}
          </div>
          {group.entries.map((jc, i) => {
            const meta  = JC_STATUS_META[jc.status] ?? { label: jc.status, editable: false };
            const trail = reviews[jc.id] ?? [];
            const isEditing = editingId === jc.id;
            return (
              <div
                key={jc.id}
                role="button"
                tabIndex={0}
                aria-label={`Edit entry ${i + 1} of job ${group.jobNumber ?? ""}`}
                onClick={() => onEdit(jc)}
                onKeyDown={ev => {
                  if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); onEdit(jc); }
                }}
                style={{
                  border: "1px solid var(--line)", borderRadius: 8,
                  padding: 12, marginBottom: 10, cursor: "pointer",
                  outline: isEditing ? "2px solid var(--brand, #c0632f)" : undefined,
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <div style={{ fontSize: 13, fontWeight: 700 }}>
                    {group.entries.length > 1 ? `Entry ${i + 1} · ` : ""}
                    {jc.machine_number ?? "—"} · Batch {jc.material_code ?? "—"}
                    {" · "}Party/CODE {jc.party_code ?? "—"}
                  </div>
                  <span style={{
                    fontSize: 11, fontWeight: 600, padding: "2px 8px", borderRadius: 12,
                    background: meta.editable ? "var(--ok-soft)" : "#eee",
                    color: meta.editable ? "var(--ok)" : "var(--ink-soft)",
                  }}>
                    {isEditing ? "editing…" : meta.label}
                  </span>
                </div>

                <div className="field-hint" style={{ marginTop: 6 }}>
                  {jc.job_date ?? "—"}
                  {jc.shift ? ` · ${jc.shift}` : ""}
                  {jc.planned_production_mt != null ? ` · planned ${(jc.planned_production_mt * 1000).toFixed(0)} kg` : ""}
                </div>

                {/* Approval timeline */}
                {(jc.production_at || jc.oil_issued_at || jc.operator_submitted_at) && (
                  <div style={{ fontSize: 11, color: "var(--ink-soft)", lineHeight: 1.8, marginTop: 6 }}>
                    {jc.production_at && <div>📋 Sent to Stores: <b>{fmtDateTime(jc.production_at)}</b></div>}
                    {jc.oil_issued_at && <div>🛢 Oil issued by Stores: <b>{fmtDateTime(jc.oil_issued_at)}</b></div>}
                    {jc.operator_submitted_at && <div>✅ Submitted for QC: <b>{fmtDateTime(jc.operator_submitted_at)}</b></div>}
                  </div>
                )}

                {/* Lab review trail */}
                {trail.length > 0 && (
                  <div style={{ marginTop: 8, paddingLeft: 10, borderLeft: "2px solid var(--line)" }}>
                    <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 4 }}>
                      Review trail ({trail.length})
                    </div>
                    {trail.map(r => (
                      <div key={r.id} style={{ fontSize: 12, lineHeight: 1.6, marginBottom: 4 }}>
                        <span className={`badge ${r.result === "ok" ? "ok" : "warn"}`}>
                          {r.result === "ok" ? "OK" : "NOT OK"}
                        </span>{" "}
                        {fmtDateTime(r.reviewed_at)}
                        {r.rejected_stage && ` · reopened: ${r.rejected_stage}`}
                        {r.remark && <div style={{ marginLeft: 4 }}>&ldquo;{r.remark}&rdquo;</div>}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}
