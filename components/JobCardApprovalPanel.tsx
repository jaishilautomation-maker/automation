"use client";

// =============================================================================
// JobCardApprovalPanel
//
// Detail view for one UPL / InstaCal / K-Gum / InstaBor job card waiting for the
// chemist: approve or reject Phase A or Phase B, with remarks (required when
// rejecting). Opened from the queue on /lab-qc/phase-a-review.
// =============================================================================

import { useState } from "react";
import { createClient } from "@/lib/supabase-browser";
import { useAuth } from "@/lib/auth-context";
import { useToast } from "@/lib/toast-context";
import { notifyJobCardStage } from "@/lib/notifications/notify-client";
import { fmtDate, type ReviewRow } from "@/lib/job-card/review-queue";

const ACCENT = "#1565c0";

// Products where the chemist enters a sulphur content reading when approving Phase A.
const SULPHUR_AC_CODES = new Set(["SULPHUR_SC_UPL", "SULPHUR_SC", "NUTRIZIN"]);

interface Props {
  row: ReviewRow;
  onBack: () => void;
  /** Called after a decision is saved so the queue can refresh. */
  onDone: () => void;
}

export default function JobCardApprovalPanel({ row, onBack, onDone }: Props) {
  const { user } = useAuth();
  const { showToast } = useToast();
  const supabase = createClient();

  const [remarks, setRemarks]             = useState("");
  const [action, setAction]               = useState<"approve" | "reject" | null>(null);
  const [sulphurContent, setSulphurContent] = useState("");
  const [busy, setBusy]   = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isPhaseA = row.status === "phase_a_pending";
  const phase: "A" | "B" = isPhaseA ? "A" : "B";
  const waiting = row.need === "approveA" || row.need === "approveB";
  const showSulphurField = isPhaseA && SULPHUR_AC_CODES.has(row.product_code);

  async function submit() {
    if (!action || !user) return;
    if (action === "reject" && !remarks.trim()) {
      setError("Enter the rejection remarks before rejecting.");
      return;
    }
    setError(null);
    setBusy(true);
    const newStatus = isPhaseA
      ? (action === "approve" ? "phase_a_approved" : "phase_a_rejected")
      : (action === "approve" ? "completed" : "phase_b_rejected");
    const now = new Date().toISOString();
    const patch: Record<string, unknown> = { status: newStatus };
    if (isPhaseA) {
      patch.chemist_remarks_phase_a = remarks.trim() || null;
      patch.approved_by_phase_a     = user.id;
      patch.phase_a_reviewed_at     = now;
      // For Sulphur-AC grades: save the sulphur content reading entered by the chemist.
      if (showSulphurField && sulphurContent.trim()) {
        patch.qc_sulphur_content = sulphurContent.trim();
      }
    } else {
      patch.chemist_remarks_phase_b = remarks.trim() || null;
      patch.approved_by_phase_b     = user.id;
      patch.phase_b_reviewed_at     = now;
    }
    const { error: err } = await supabase.from("production_job_cards").update(patch).eq("id", row.id);
    setBusy(false);
    if (err) { setError("Could not save the decision: " + err.message); return; }
    void notifyJobCardStage(row.id);
    showToast(action === "approve" ? `Phase ${phase} approved ✓` : `Phase ${phase} rejected, sent back to the operator`);
    onDone();
    onBack();
  }

  return (
    <div className="card" style={{ borderLeft: `4px solid ${ACCENT}` }}>
      <h3 style={{ marginTop: 0 }}>
        {row.product_name} · Lot {row.lot_no}
      </h3>
      <div className="field-hint" style={{ marginBottom: 14 }}>
        {fmtDate(row.job_date)} · {row.batch_size_kg} kg
        {row.operator_name ? ` · Operator: ${row.operator_name}` : ""}
      </div>

      {!waiting ? (
        <div className="field-hint">This card is not waiting for a decision any more.</div>
      ) : (
        <>
          <div style={{ fontWeight: 700, marginBottom: 8 }}>Decision for Phase {phase}</div>

          {/* Sulphur content entry for Sulphur-AC grades (UPL, SC) */}
          {showSulphurField && (
            <div style={{ marginBottom: 14 }}>
              <label style={{ fontSize: 13, fontWeight: 600, display: "block", marginBottom: 4 }}>
                Sulphur Content % <span style={{ color: "var(--ink-soft)", fontWeight: 400 }}>(enter before approving)</span>
              </label>
              <input
                type="number" inputMode="decimal" step="0.01"
                value={sulphurContent}
                onChange={e => setSulphurContent(e.target.value)}
                placeholder="e.g. 55.21"
                style={{ maxWidth: 180, padding: "8px 10px", fontSize: 13,
                  borderRadius: 8, border: "1px solid var(--line)" }}
              />
            </div>
          )}

          <div style={{ display: "flex", gap: 10, marginBottom: 14, flexWrap: "wrap" }}>
            <button type="button" onClick={() => setAction("approve")} aria-pressed={action === "approve"}
              style={{
                padding: "8px 20px", borderRadius: 8, fontSize: 13, fontWeight: 700, cursor: "pointer",
                border: action === "approve" ? "2px solid #2e7d32" : "1.5px solid var(--line)",
                background: action === "approve" ? "#e8f5e9" : "#fff",
                color: action === "approve" ? "#2e7d32" : "var(--ink)",
              }}>
              ✓ Approve Phase {phase}
            </button>
            <button type="button" onClick={() => setAction("reject")} aria-pressed={action === "reject"}
              style={{
                padding: "8px 20px", borderRadius: 8, fontSize: 13, fontWeight: 700, cursor: "pointer",
                border: action === "reject" ? "2px solid #c62828" : "1.5px solid var(--line)",
                background: action === "reject" ? "#fce4ec" : "#fff",
                color: action === "reject" ? "#c62828" : "var(--ink)",
              }}>
              ✗ Reject Phase {phase}
            </button>
          </div>

          <label htmlFor="approval-remarks" style={{ fontSize: 13, fontWeight: 600, display: "block", marginBottom: 4 }}>
            Remarks{action === "reject" && <span style={{ color: "#c62828" }}> (required)</span>}
          </label>
          <textarea id="approval-remarks" rows={3} value={remarks} onChange={e => setRemarks(e.target.value)}
            placeholder={action === "reject" ? "Why is this being rejected?" : "Optional notes"}
            aria-invalid={!!error}
            style={{ width: "100%", resize: "vertical", fontSize: 13, padding: "8px 10px", borderRadius: 8,
              border: "1px solid var(--line)", marginBottom: 10 }} />
          {error && <div role="alert" style={{ color: "#c62828", marginBottom: 10, fontSize: 13 }}>{error}</div>}

          <div style={{ display: "flex", gap: 10 }}>
            <button type="button" className="btn btn-primary" disabled={!action || busy} onClick={submit}>
              {busy ? "Saving..." : "Confirm decision"}
            </button>
            <button type="button" className="btn btn-ghost" onClick={onBack}>Cancel</button>
          </div>
        </>
      )}
    </div>
  );
}
