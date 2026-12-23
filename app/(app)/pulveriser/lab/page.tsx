"use client";

// =============================================================================
// Pulveriser Job Card — Lab review (Form JSCI/PROD/02)
//
// Lab reviews a 'submitted_for_qc' card (read-only view of ALL fields):
//   OK     → inserts review(result='ok');  DB trigger sets card 'finalized'.
//   NOT OK → inserts review(result='not_ok'); DB trigger sets card
//            'pending_production' (migration 052/053). Production then triages
//            the reject and routes it to Stores or Operator, and it comes back
//            here for final approval. The rejected_stage flag ('production' vs
//            'operator') is a hint shown to Production to pre-select its route.
//
// Every review is appended to pulveriser_job_card_reviews — full history is
// kept and shown if the card has been through rework before.
// =============================================================================

import { useCallback, useEffect, useState } from "react";
import type { ChangeOver } from "@/lib/pulveriser/change-over";
import { createClient } from "@/lib/supabase-browser";
import { isoToDisplay } from "@/components/DateField";
import { useAuth } from "@/lib/auth-context";
import { useToast } from "@/lib/toast-context";
import {
  groupByJobNumber,
  type PulveriserJobCard,
  type PulveriserHourlyReading,
  type PulveriserJobCardReview,
} from "@/lib/types";
import { notifyEvent } from "@/lib/notifications/notify-client";
import { notifyReport } from "@/lib/reports/notify-report-client";
import { buildLabEmail } from "@/lib/notifications/pulveriser-emails";

// Machine close/band time row (pulveriser_machine_close_times).
interface MachineCloseTimeRow {
  id: string;
  close_date: string | null;
  close_time: string | null;
  restart_time: string | null;
  reason: string | null;
}

/** Read-only labelled field row. */
function F({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div style={{ fontSize: 13, lineHeight: 1.6 }}>
      <b>{label}:</b> {value ?? "—"}
    </div>
  );
}

export default function PulveriserLabPage() {
  const { user, profile } = useAuth();
  const { showToast } = useToast();
  const supabase = createClient();

  const [pending, setPending]         = useState<PulveriserJobCard[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [active, setActive]           = useState<PulveriserJobCard | null>(null);
  const [readings, setReadings]       = useState<PulveriserHourlyReading[]>([]);
  const [closeTimes, setCloseTimes]   = useState<MachineCloseTimeRow[]>([]);
  const [history, setHistory]         = useState<PulveriserJobCardReview[]>([]);
  const [remark, setRemark]           = useState("");
  const [reopenProduction, setReopenProduction] = useState(false);
  const [submitting, setSubmitting]   = useState(false);
  // Change-over register (migration 117): informational warning only - never blocks Lab's OK.
  const [changeOvers, setChangeOvers] = useState<ChangeOver[]>([]);

  const loadPending = useCallback(async () => {
    setLoadingList(true);
    const { data, error } = await supabase
      .from("pulveriser_job_cards")
      .select("*")
      .eq("status", "submitted_for_qc")
      .order("operator_submitted_at", { ascending: false });
    if (error) showToast("Could not load: " + error.message, true);
    else setPending((data ?? []) as PulveriserJobCard[]);
    setLoadingList(false);
  }, [supabase, showToast]);

  useEffect(() => { loadPending(); }, [loadPending]);

  const openCard = async (jc: PulveriserJobCard) => {
    setActive(jc);
    setRemark("");
    setReopenProduction(false);
    setChangeOvers([]);
    void supabase.from("pulveriser_change_overs").select("*")
      .eq("job_card_id", jc.id).order("created_at")
      .then(({ data: co }) => setChangeOvers((co ?? []) as ChangeOver[]));
    const [{ data: rd }, { data: hist }, { data: ct }] = await Promise.all([
      supabase.from("pulveriser_hourly_readings").select("*")
        .eq("job_card_id", jc.id).order("created_at"),
      supabase.from("pulveriser_job_card_reviews").select("*")
        .eq("job_card_id", jc.id).order("reviewed_at", { ascending: false }),
      supabase.from("pulveriser_machine_close_times")
        .select("id, close_date, close_time, restart_time, reason")
        .eq("job_card_id", jc.id).order("close_date").order("close_time"),
    ]);
    setReadings((rd ?? []) as PulveriserHourlyReading[]);
    setHistory((hist ?? []) as PulveriserJobCardReview[]);
    setCloseTimes((ct ?? []) as MachineCloseTimeRow[]);
  };

  const goBack = () => { setActive(null); setReadings([]); setHistory([]); setCloseTimes([]); };

  const submitReview = async (result: "ok" | "not_ok") => {
    if (!active || !user) return;
    setSubmitting(true);
    try {
      const { data, error } = await supabase
        .from("pulveriser_job_card_reviews")
        .insert({
          job_card_id:    active.id,
          factory_id:     active.factory_id,
          reviewed_by:    user.id,
          result,
          remark:         remark.trim() || null,
          rejected_stage: result === "not_ok" ? (reopenProduction ? "production" : "operator") : null,
        })
        .select("id")
        .single();
      if (error) { showToast("Could not submit review: " + error.message, true); return; }
      if (!data) {
        showToast("Review was blocked — check your factory access or the card status.", true);
        return;
      }

      // Fire-and-forget email notification
      const nowISO = new Date().toISOString();
      const { subject, html } = buildLabEmail({
        jobNumber:      active.job_number,
        materialCode:   active.material_code,
        result,
        remark:         remark.trim() || null,
        reviewedByName: profile?.full_name ?? "—",
        reviewedAt:     nowISO,
      });
      void notifyEvent({
        eventType:   "pulveriser_lab",
        subject,
        html,
        factoryId:   active.factory_id,
        referenceId: active.id,
        sheetData: {
          type: "job_card",
          row: {
            job_number:  active.job_number ?? active.id,
            party_code:  active.party_code ?? null,
            status:      result === "ok" ? "finalized" : "pending_production",
            lab_result:  result,
            lab_remark:  remark.trim() || null,
            lab_by:      profile?.full_name ?? null,
            lab_at:      nowISO,
          },
        },
      });

      // On OK the card is finalized. The Excel report now covers EVERY entry of
      // the job number, so only issue it once — when ALL entries of this job
      // are finalized. (If entries finalize at different times, the report
      // fires on the last one.) NOT OK sends it to rework, so no report.
      if (result === "ok") {
        let allFinalized = true;
        if (active.job_number && active.job_number.trim() !== "") {
          const { data: siblings } = await supabase
            .from("pulveriser_job_cards")
            .select("id, status")
            .eq("factory_id", active.factory_id)
            .eq("job_number", active.job_number);
          // This card just became finalized; treat its own row as finalized
          // regardless of the (possibly stale) status read.
          allFinalized = (siblings ?? []).every(
            (s: { id: string; status: string }) => s.id === active.id || s.status === "finalized",
          );
        }
        if (allFinalized) {
          void notifyReport({ source: "job_card", recordId: active.id });
        }
      }

      showToast(result === "ok"
        ? "Marked OK ✓ — job card finalized."
        : "Marked NOT OK — sent to Production to decide the rework route.");

      // ── Direct FG stock update on OK (client-side, no trigger dependency) ──
      // The DB trigger trg_pulveriser_fg_ledger_entry also attempts this, but
      // can silently skip due to item_code mismatches or RLS restrictions.
      // This client-side insert is the reliable path: it runs as the logged-in
      // user (who has full stores_stock_ledger INSERT access) and uses the
      // exact same data the lab page already has in memory.
      if (result === "ok") {
        try {
          // Re-fetch the job card so we have the latest actual_production_mt
          // (set by the operator) and packing_size.
          const { data: jc } = await supabase
            .from("pulveriser_job_cards")
            .select("id, factory_id, job_date, job_number, party_code, material_code, actual_production_mt, packing_size, finished_goods_bag, operator_by")
            .eq("id", active.id)
            .single();

          if (jc && jc.actual_production_mt != null && jc.actual_production_mt > 0) {
            // Duplicate guard
            const { data: existing } = await supabase
              .from("stores_stock_ledger")
              .select("id")
              .eq("reference_id", jc.id)
              .eq("reference_type", "production_fg")
              .limit(1)
              .maybeSingle();

            if (!existing) {
              // Find the matching FG stock item.
              // Resolution order (most → least specific):
              //   1. Exact item_code = party_code
              //   2. item_code ILIKE party_code  (catches capitalisation)
              //   3. item_name ILIKE party_code  (catches old auto-generated codes)
              //   4. Auto-create new FG item for this party_code (first-time product)
              const matchCode = (jc.party_code ?? "").trim() || (jc.material_code ?? "").trim();
              let fgItemId: string | null = null;
              let fgFactoryId: string = jc.factory_id;

              if (matchCode) {
                // 1. Exact item_code match
                const { data: exactItem } = await supabase
                  .from("stores_stock_items")
                  .select("id, factory_id")
                  .eq("factory_id", jc.factory_id)
                  .eq("category", "finished_good")
                  .eq("item_code", matchCode)
                  .eq("is_active", true)
                  .limit(1)
                  .maybeSingle();

                if (exactItem) {
                  fgItemId = exactItem.id;
                  fgFactoryId = exactItem.factory_id;
                }

                // 2. ILIKE item_code match (capitalisation differences)
                if (!fgItemId) {
                  const { data: ilikeCodeItem } = await supabase
                    .from("stores_stock_items")
                    .select("id, factory_id")
                    .eq("factory_id", jc.factory_id)
                    .eq("category", "finished_good")
                    .eq("is_active", true)
                    .ilike("item_code", matchCode)
                    .limit(1)
                    .maybeSingle();
                  if (ilikeCodeItem) {
                    fgItemId = ilikeCodeItem.id;
                    fgFactoryId = ilikeCodeItem.factory_id;
                  }
                }

                // 3. ILIKE item_name match (covers old auto-generated item_codes)
                if (!fgItemId) {
                  const { data: ilikeNameItem } = await supabase
                    .from("stores_stock_items")
                    .select("id, factory_id")
                    .eq("factory_id", jc.factory_id)
                    .eq("category", "finished_good")
                    .eq("is_active", true)
                    .ilike("item_name", `%${matchCode}%`)
                    .limit(1)
                    .maybeSingle();
                  if (ilikeNameItem) {
                    fgItemId = ilikeNameItem.id;
                    fgFactoryId = ilikeNameItem.factory_id;
                  }
                }

                // 4. No existing item — auto-create a new FG stock item for this
                //    product code so first-time production is never silently dropped.
                if (!fgItemId) {
                  const { data: newItem } = await supabase
                    .from("stores_stock_items")
                    .insert({
                      factory_id: jc.factory_id,
                      item_code:  matchCode,
                      item_name:  matchCode + " FG",
                      category:   "finished_good",
                      unit:       "kg",
                      is_active:  true,
                    })
                    .select("id, factory_id")
                    .single();
                  if (newItem) {
                    fgItemId = newItem.id;
                    fgFactoryId = newItem.factory_id;
                  }
                }
              }

              if (fgItemId) {
                const qtyKg = jc.actual_production_mt * 1000;

                // Fetch latest closing balance for this FG item.
                const { data: lastRow } = await supabase
                  .from("stores_stock_ledger")
                  .select("closing_balance")
                  .eq("item_id", fgItemId)
                  .order("created_at", { ascending: false })
                  .limit(1)
                  .maybeSingle();
                const prevBal = (lastRow as { closing_balance: number } | null)?.closing_balance ?? 0;
                const newBal  = prevBal + qtyKg;

                const packingKg  = jc.packing_size ? Number(jc.packing_size) : null;
                const bagsCount  = packingKg && packingKg > 0
                  ? Math.floor(qtyKg / packingKg)
                  : null;

                await supabase.from("stores_stock_ledger").insert({
                  item_id:            fgItemId,
                  factory_id:         fgFactoryId,
                  transaction_date:   jc.job_date ?? new Date().toISOString().slice(0, 10),
                  transaction_source: "manual",         // RLS only allows 'manual' from client
                  qty_received:       qtyKg,
                  qty_issued:         0,
                  dispatch_qty:       0,
                  closing_balance:    newBal,
                  reference_id:       jc.id,
                  reference_type:     "production_fg",  // marks this as QC-approved FG receipt
                  remark:             JSON.stringify({
                    source:        "QC OK — Lab finalization",
                    job_number:    jc.job_number ?? null,
                    party_code:    jc.party_code ?? null,
                    material_code: jc.material_code ?? null,
                    actual_kg:     qtyKg,
                    packing_size:  jc.packing_size ?? null,
                    bags:          bagsCount,
                    fg_bag_type:   jc.finished_goods_bag ?? null,
                  }),
                  entered_by: user.id,
                });
              }
            }
          }
        } catch {
          // FG ledger update is best-effort — never block the review toast
        }
      }
      goBack();
      loadPending();
    } catch (e: unknown) {
      showToast("Could not submit: " + (e instanceof Error ? e.message : String(e)), true);
    } finally {
      setSubmitting(false);
    }
  };

  // ── List view ───────────────────────────────────────────────────────────
  if (!active) {
    return (
      <div className="card">
        <h3>Job cards awaiting QC review</h3>
        <div className="field-hint" style={{ marginBottom: 10 }}>
          Operator has submitted these. Review and mark OK or NOT OK.
        </div>
        {loadingList ? (
          <div className="empty">Loading…</div>
        ) : pending.length === 0 ? (
          <div className="empty">No job cards awaiting review.</div>
        ) : (
          groupByJobNumber(pending).map(group => (
            <div key={group.jobNumber ?? group.entries[0].id} style={{ marginBottom: 14 }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: "var(--ink-soft)", margin: "4px 2px" }}>
                Job: {group.jobNumber ?? "—"}
                {group.entries.length > 1 && ` · ${group.entries.length} entries`}
              </div>
              {group.entries.map((jc, i) => (
                <div className="pending-item" key={jc.id} onClick={() => openCard(jc)}>
                  <div className="pi-top">
                    <span>Entry {i + 1} · {jc.machine_number} · {jc.job_date ?? "—"}</span>
                    <span>{jc.shift ?? "—"}</span>
                  </div>
                  <div className="pi-sub">
                    Batch: {jc.material_code} · Party/CODE: {jc.party_code ?? "—"}
                  </div>
                  {jc.operator_submitted_at && (
                    <div style={{ fontSize: 11, color: "var(--ink-soft)", marginTop: 4 }}>
                      ✅ Submitted for QC:{" "}
                      {new Date(jc.operator_submitted_at).toLocaleString("en-IN", {
                        day: "2-digit", month: "short", year: "numeric",
                        hour: "2-digit", minute: "2-digit",
                      })}
                    </div>
                  )}
                </div>
              ))}
            </div>
          ))
        )}
      </div>
    );
  }

  // ── Review view (read-only) ───────────────────────────────────────────────
  return (
    <>
      <button className="back-link" type="button" onClick={goBack}>← Back to list</button>

      {history.length > 0 && (
        <div className="card" style={{ borderColor: "var(--warn)" }}>
          <h3>Review history ({history.length})</h3>
          <div className="field-hint" style={{ marginBottom: 8 }}>
            This card has been through review before.
          </div>
          {history.map(h => (
            <div key={h.id} className="batch-block">
              <span className={`badge ${h.result === "ok" ? "ok" : "warn"}`}>
                {h.result === "ok" ? "OK" : "NOT OK"}
              </span>{" "}
              <span style={{ fontSize: 12, color: "var(--ink-soft)" }}>
                {new Date(h.reviewed_at).toLocaleString()}
                {h.rejected_stage && ` · reopened: ${h.rejected_stage}`}
              </span>
              {h.remark && <div style={{ fontSize: 13, marginTop: 4 }}>{h.remark}</div>}
            </div>
          ))}
        </div>
      )}

      <div className="card">
        <h3>Production details</h3>
        <F label="Machine" value={active.machine_number} />
        <F label="Job Number" value={active.job_number} />
        <F label="Shift" value={active.shift} />
        <F label="Job Date" value={active.job_date} />
        <F label="Batch Number" value={active.material_code} />
        <F label="Party / CODE" value={active.party_code} />
        <F label="Sulphur Supplier" value={active.sulphur_supplier} />
        <F label="Sulphur Lot" value={active.sulphur_lot_number} />
        <F label="Sulphur Empty Date" value={active.sulphur_empty_date} />
        <F label="Oil Supplier" value={active.oil_supplier} />
        <F label="Oil Received Date" value={active.oil_batch_number ? (isoToDisplay(active.oil_batch_number) || active.oil_batch_number) : null} />
        <F label="Oil Quantity" value={active.oil_quantity} />
        <F label="Planned Production (kg)" value={active.planned_production_mt != null ? active.planned_production_mt * 1000 : null} />
        <F label="Oil Required (kg)" value={active.oil_required_kg} />
        {(() => {
          // Temporary warning (does not block OK): no change-over, or one not yet approved.
          const open = changeOvers.filter(c => !c.not_required && c.status !== "approved");
          if (changeOvers.length > 0 && open.length === 0) return null;
          return (
            <div style={{
              marginTop: 10, padding: "8px 12px", borderRadius: 6, fontSize: 12, fontWeight: 700,
              background: "var(--warn-soft)", color: "var(--warn)",
              border: "1px solid color-mix(in srgb, var(--warn) 40%, transparent)",
            }}>
              {changeOvers.length === 0
                ? "Warning: no change over recorded for this card."
                : "Warning: change over " + open.map(c => c.status === "rejected" ? "rejected by Stores" : "awaiting Stores verification").join(", ") + "."}
            </div>
          );
        })()}
        {(active.production_at || active.oil_issued_at || active.operator_submitted_at) && (
          <div style={{ marginTop: 10, paddingTop: 10, borderTop: "1px solid var(--line)" }}>
            <div style={{ fontSize: 12, fontWeight: 700, color: "var(--ink-soft)", marginBottom: 6 }}>
              Timeline
            </div>
            {active.production_at && (
              <div style={{ fontSize: 12, lineHeight: 1.8 }}>
                📋 <b>Sent by Production:</b>{" "}
                {new Date(active.production_at).toLocaleString("en-IN", {
                  day: "2-digit", month: "short", year: "numeric",
                  hour: "2-digit", minute: "2-digit",
                })}
              </div>
            )}
            {active.oil_issued_at && (
              <div style={{ fontSize: 12, lineHeight: 1.8 }}>
                🛢 <b>Oil issued by Stores:</b>{" "}
                {new Date(active.oil_issued_at).toLocaleString("en-IN", {
                  day: "2-digit", month: "short", year: "numeric",
                  hour: "2-digit", minute: "2-digit",
                })}
              </div>
            )}
            {active.operator_submitted_at && (
              <div style={{ fontSize: 12, lineHeight: 1.8 }}>
                ✅ <b>Submitted for QC by Operator:</b>{" "}
                {new Date(active.operator_submitted_at).toLocaleString("en-IN", {
                  day: "2-digit", month: "short", year: "numeric",
                  hour: "2-digit", minute: "2-digit",
                })}
              </div>
            )}
          </div>
        )}
      </div>

      <div className="card">
        <h3>Stores &amp; oil consumption</h3>
        <F label="Oil Issued (kg)" value={active.oil_issued_kg} />
        <F label="Actual Production (kg)" value={active.actual_production_mt != null ? active.actual_production_mt * 1000 : null} />
        <F label="Expected Oil (kg)" value={active.expected_oil_kg} />
        <F label="Actual Oil Consumption (kg)" value={active.actual_oil_consumption_kg} />
        <F label="Oil Variance (kg)" value={active.oil_variance_kg} />
        <F label="Extra / Leftover Balance (kg)" value={active.oil_extra_leftover_balance_kg} />
        <F label="Oil Consumption %" value={
          active.oil_consumption_percent != null
            ? `${active.oil_consumption_percent.toFixed(2)}%`
            : null
        } />
      </div>

      <div className="card">
        <h3>Operator details</h3>
        <F label="Classifier VFD" value={active.classifier_vfd} />
        <F label="Blower Inlet Valve" value={active.blower_inlet_valve} />
        <F label="Blower Outlet Valve" value={active.blower_outlet_valve} />
        <F label="Finished Goods Bag" value={active.finished_goods_bag} />
        <F label="Packing Size" value={active.packing_size} />
        <F label="QC Incharge Note" value={active.qc_incharge_note} />
        <F label="Stores Incharge Note" value={active.stores_incharge_note} />
        <F label="Work Details" value={active.work_details} />
        <F label="Machine Cleaning" value={active.checkpoint_machine_cleaning ? "✓" : "✗"} />
        <F label="Roller Check" value={active.checkpoint_roller_check ? "✓" : "✗"} />
        <F label="Mesh Cloth Check" value={active.checkpoint_mesh_cloth_check ? "✓" : "✗"} />
      </div>

      <div className="card">
        <h3>Hourly readings ({readings.length})</h3>
        {readings.length === 0 ? (
          <div className="empty">No readings recorded.</div>
        ) : (
          readings.map((r, i) => (
            <div className="batch-block" key={r.id}>
              <span className="batch-label">Reading {i + 1} · {r.reading_date ?? "—"}</span>
              <div style={{ fontSize: 13, lineHeight: 1.6 }}>
                {r.machine ?? "—"} · reading {r.start_time ?? "—"}→{r.stop_time ?? "—"} ·{" "}
                {r.total_hours ?? "—"} hrs · Planned {r.planned_production ?? "—"} ·{" "}
                Batch {r.batch_no ?? "—"} · {r.bags ?? "—"} bags
                {r.low_production_reason && (
                  <div style={{ color: "var(--warn)" }}>Low prod: {r.low_production_reason}</div>
                )}
              </div>
            </div>
          ))
        )}
      </div>

      <div className="card">
        <h3>Machine close / band time ({closeTimes.length})</h3>
        {closeTimes.length === 0 ? (
          <div className="empty">No machine close times recorded.</div>
        ) : (
          closeTimes.map((c, i) => (
            <div className="batch-block" key={c.id}>
              <span className="batch-label">
                Close {i + 1} · {c.close_date ? (isoToDisplay(c.close_date) || c.close_date) : "—"}
              </span>
              <div style={{ fontSize: 13, lineHeight: 1.6 }}>
                Closed {c.close_time ?? "—"}
                {c.restart_time ? ` · Restarted ${c.restart_time}` : ""}
                {c.reason ? ` · ${c.reason}` : ""}
              </div>
            </div>
          ))
        )}
      </div>

      <div className="card">
        <h3>QC decision</h3>
        <label>Remark (optional)</label>
        <textarea rows={2} value={remark} onChange={e => setRemark(e.target.value)} />
        <div className="checkline" style={{ marginTop: 8 }}>
          <input type="checkbox" checked={reopenProduction}
            onChange={e => setReopenProduction(e.target.checked)} />
          <span>This looks like a Production / Stores issue (hint for Production&apos;s triage)</span>
        </div>
        <div className="field-hint" style={{ marginTop: 6 }}>
          NOT OK goes to Production first. They decide whether it&apos;s a Stores
          issue or an Operator issue and route the batch accordingly; it returns
          here for final approval.
        </div>
      </div>

      <div style={{ display: "flex", gap: 10 }}>
        <button className="btn btn-primary" type="button"
          disabled={submitting} onClick={() => submitReview("ok")}>
          {submitting ? "…" : "OK — Finalize"}
        </button>
        <button className="btn btn-ghost" type="button"
          style={{ color: "var(--warn)" }}
          disabled={submitting} onClick={() => submitReview("not_ok")}>
          {submitting ? "…" : "NOT OK — Send to Production"}
        </button>
      </div>
    </>
  );
}
