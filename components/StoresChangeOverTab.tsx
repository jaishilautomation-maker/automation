"use client";
// =============================================================================
// StoresChangeOverTab - Stores module, "Change Over" tab (migration 117).
// Stores physically counts the operator's test bags, then approves or rejects.
// One row at a time (no bulk approve). Other roles see the list read-only.
// All display strings are plain ASCII (same rule as the Stores page).
// =============================================================================
import { useCallback, useEffect, useState } from "react";
import { createClient } from "@/lib/supabase-browser";
import { useAuth } from "@/lib/auth-context";
import { useToast } from "@/lib/toast-context";
import NumericInput from "@/components/NumericInput";
import { to12h } from "@/components/TimeField";
import { useFieldAudit } from "@/lib/use-field-audit";
import {
 notifyChangeOver,
 timeToInput,
 type ChangeOver,
} from "@/lib/pulveriser/change-over";

const HISTORY_DAYS = 7;

type Row = ChangeOver & { job_number: string | null; operator_name: string | null };

function fmtDate(iso: string): string {
 const [y, m, d] = iso.split("-");
 return y && m && d ? d + "/" + m + "/" + y : iso;
}

export default function StoresChangeOverTab({ onPendingCount }: { onPendingCount?: (n: number) => void }) {
 const { user, profile } = useAuth();
 const { showToast } = useToast();
 const supabase = createClient();
 const audit = useFieldAudit();
 const canAct = profile?.role === "stores";

 const [pending, setPending]     = useState<Row[]>([]);
 const [history, setHistory]     = useState<Row[]>([]);
 const [loading, setLoading]     = useState(true);
 const [activeId, setActiveId]   = useState<string | null>(null);
 const [mode, setMode]           = useState<"approve" | "reject">("approve");
 const [counted, setCounted]     = useState("");
 const [remark, setRemark]       = useState("");
 const [saving, setSaving]       = useState(false);

 const load = useCallback(async () => {
  setLoading(true);
  const since = new Date(Date.now() - HISTORY_DAYS * 86400000).toISOString();
  const [p, h] = await Promise.all([
   supabase.from("pulveriser_change_overs").select("*")
    .eq("status", "pending_verification").eq("not_required", false)
    .order("operator_at"),
   supabase.from("pulveriser_change_overs").select("*")
    .in("status", ["approved", "rejected"]).gte("verified_at", since)
    .order("verified_at", { ascending: false }),
  ]);
  if (p.error || h.error) {
   showToast("Could not load change overs: " + (p.error?.message ?? h.error?.message), true);
   setLoading(false);
   return;
  }
  const all = [...((p.data ?? []) as ChangeOver[]), ...((h.data ?? []) as ChangeOver[])];
  const cardIds = Array.from(new Set(all.map(r => r.job_card_id)));
  const userIds = Array.from(new Set(all.map(r => r.operator_by).filter((x): x is string => !!x)));
  const [cards, people] = await Promise.all([
   cardIds.length
    ? supabase.from("pulveriser_job_cards").select("id, job_number").in("id", cardIds)
    : Promise.resolve({ data: [] }),
   userIds.length
    ? supabase.from("profiles").select("id, full_name").in("id", userIds)
    : Promise.resolve({ data: [] }),
  ]);
  const jobOf = new Map(((cards.data ?? []) as { id: string; job_number: string | null }[]).map(c => [c.id, c.job_number]));
  const nameOf = new Map(((people.data ?? []) as { id: string; full_name: string | null }[]).map(c => [c.id, c.full_name]));
  const enrich = (r: ChangeOver): Row => ({
   ...r,
   job_number: jobOf.get(r.job_card_id) ?? null,
   operator_name: r.operator_by ? nameOf.get(r.operator_by) ?? null : null,
  });
  const pRows = ((p.data ?? []) as ChangeOver[]).map(enrich);
  setPending(pRows);
  setHistory(((h.data ?? []) as ChangeOver[]).filter(r => !r.not_required).map(enrich));
  onPendingCount?.(pRows.length);
  setLoading(false);
 // eslint-disable-next-line react-hooks/exhaustive-deps
 }, [supabase]);

 useEffect(() => { load(); }, [load]);

 const open = (r: Row, m: "approve" | "reject") => {
  audit.reset();
  setActiveId(r.id); setMode(m);
  setCounted(String(r.bags_count)); setRemark("");
 };
 const close = () => { setActiveId(null); setRemark(""); setCounted(""); audit.reset(); };

 const submit = async (r: Row) => {
  if (saving || !user) return;
  const n = Number(counted);
  if (!Number.isFinite(n) || n < 0 || counted.trim() === "") { showToast("Enter the counted bags.", true); return; }
  const needsRemark = mode === "reject" || n !== r.bags_count;
  if (needsRemark && remark.trim() === "") {
   showToast(mode === "reject" ? "A remark is required to reject." : "A remark is required when the count differs.", true);
   return;
  }
  setSaving(true);
  try {
   const status = mode === "approve" ? "approved" : "rejected";
   const { data, error } = await supabase
    .from("pulveriser_change_overs")
    .update({ status, stores_counted: n, stores_remark: remark.trim() || null })
    .eq("id", r.id)
    .eq("status", "pending_verification")
    .select("id");
   if (error) { showToast("Save failed: " + error.message, true); return; }
   if (!data || data.length === 0) {
    showToast("Not saved - already verified or no permission.", true);
    await load();
    return;
   }
   audit.record("status", status);
   audit.record("stores_counted", String(n));
   audit.record("stores_remark", remark.trim() || null);
   await audit.flush(supabase, user.id, "change_over", r.id);
   void notifyChangeOver(supabase, mode === "approve" ? "change_over_approved" : "change_over_rejected", r.id);
   showToast(mode === "approve" ? "Change over approved" : "Change over rejected");
   close();
   await load();
  } catch (e: unknown) {
   showToast("Save failed: " + (e instanceof Error ? e.message : String(e)), true);
  } finally {
   setSaving(false);
  }
 };

 const line = (r: Row) => (
  <>
   <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 700 }}>
    <span>{r.machine_number + " | " + (r.previous_code ?? "-") + " -> " + (r.next_code ?? "-")}</span>
    <span>{fmtDate(r.change_date) + " | " + (r.shift ?? "-") + " | Sr " + r.seq_no}</span>
   </div>
   <div style={{ fontSize: 13, marginTop: 4 }}>
    {r.bags_count + " x " + r.bag_weight_kg + " kg = " + r.total_kg + " kg"}
    {" | Bag nos: " + (r.bag_numbers ?? "-")}
    {" | Time: " + (r.changeover_time ? to12h(timeToInput(r.changeover_time)) : "-")}
   </div>
   <div style={{ fontSize: 12, color: "var(--ink-soft)", marginTop: 2 }}>
    {"Operator: " + (r.operator_name ?? "-") + " | Job: " + (r.job_number ?? "-")}
   </div>
  </>
 );

 return (
  <div>
   <div className="card">
    <h3>{"Change Over - pending verification (" + pending.length + ")"}</h3>
    <div className="field-hint" style={{ marginBottom: 10 }}>
     Count the test bags physically, then approve or reject. Each row is verified on its own.
    </div>
    {loading ? (
     <div className="empty">Loading...</div>
    ) : pending.length === 0 ? (
     <div className="empty">No change over is waiting for verification.</div>
    ) : pending.map(r => (
     <div key={r.id} className="pending-item" style={{ cursor: "default", marginBottom: 10 }}>
      {line(r)}
      {canAct && activeId !== r.id && (
       <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
        <button type="button" className="btn btn-primary" onClick={() => open(r, "approve")}>Approve</button>
        <button type="button" className="btn btn-secondary" onClick={() => open(r, "reject")}>Reject</button>
       </div>
      )}
      {canAct && activeId === r.id && (
       <div style={{ marginTop: 8, paddingTop: 8, borderTop: "1px solid var(--line)" }}>
        <label>Counted bags *</label>
        <NumericInput allowDecimal={false} min="0" value={counted}
         onChange={e => setCounted(e.target.value)} />
        <label style={{ marginTop: 8 }}>
         {mode === "reject" ? "Remark * (required)"
          : Number(counted) !== r.bags_count ? "Remark * (count differs from operator)" : "Remark (optional)"}
        </label>
        <input type="text" value={remark} onChange={e => setRemark(e.target.value)} />
        <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
         <button type="button" className="btn btn-primary" disabled={saving} onClick={() => submit(r)}>
          {saving ? "Saving..." : mode === "approve" ? "Confirm approve" : "Confirm reject"}
         </button>
         <button type="button" className="btn btn-ghost" disabled={saving} onClick={close}>Cancel</button>
        </div>
       </div>
      )}
     </div>
    ))}
   </div>

   <div className="card">
    <h3>{"Approved / Rejected - last " + HISTORY_DAYS + " days"}</h3>
    {history.length === 0 ? (
     <div className="empty">Nothing yet.</div>
    ) : history.map(r => (
     <div key={r.id} className="pending-item" style={{ cursor: "default", marginBottom: 10 }}>
      {line(r)}
      <div style={{
       fontSize: 12, marginTop: 4, fontWeight: 700,
       color: r.status === "approved" ? "var(--ok)" : "#b3261e",
      }}>
       {(r.status === "approved" ? "Approved" : "Rejected") +
        " | Counted: " + (r.stores_counted ?? "-") +
        (r.stores_remark ? " | " + r.stores_remark : "")}
      </div>
     </div>
    ))}
   </div>
  </div>
 );
}
