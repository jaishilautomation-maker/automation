"use client";

// =============================================================================
// PhaseBCalcReview
//
// Detail view for one Sulphur SC / Zinc SC job card: the chemist checks the
// Phase A concentration (fetched from Product QC by lot, or typed), and SAVES.
// The server calculates the Phase B quantities (lib/job-card/phase-b-review.ts)
// and sends the card back to the operator. Saving again recalculates, until the
// operator starts Phase B. Opened from the queue on /lab-qc/phase-a-review.
// =============================================================================

import { useCallback, useEffect, useRef, useState } from "react";
import NumericInput from "@/components/NumericInput";
import { useAuth } from "@/lib/auth-context";
import { useToast } from "@/lib/toast-context";
import { fmtKg, fmtPct } from "@/lib/job-card/phase-b-calc";
import { statusColors, statusLabel } from "@/lib/job-card/phase-workflow";
import type { PhaseBSnapshot, CompMode } from "@/lib/job-card/phase-b-review";

interface Preview {
  productName: string;
  productCode: string;
  config: { active_ingredient: string; qc_phase_a_test_key: string; default_target_pct: number | null };
  lot: string;
  status: string;
  qc: { recordId: string; batchNo: string | null; testDate: string | null; concPct: number | null; testKey: string } | null;
  snapshot: PhaseBSnapshot;
  canSave: boolean;
  blockers: string[];
}

interface Props {
  cardId: string;
  onBack: () => void;
  /** Open another card (the previous lot link in the compensation box). */
  onOpenCard: (id: string) => void;
  /** Called after a save so the queue can refresh. */
  onChanged: () => void;
}

export default function PhaseBCalcReview({ cardId, onBack, onOpenCard, onChanged }: Props) {
  const { user } = useAuth();
  const { showToast } = useToast();

  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [apiError, setApiError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [concSource, setConcSource] = useState<"qc_record" | "manual">("qc_record");
  const [manualConc, setManualConc] = useState("");
  const [target, setTarget] = useState("");
  const [compMode, setCompMode] = useState<CompMode>("suggested");
  const [overrideTarget, setOverrideTarget] = useState("");
  const seeded = useRef(false);

  const buildBody = useCallback((action: "preview" | "save") => ({
    action,
    jobCardId: cardId,
    concSource,
    concPct: concSource === "manual" && manualConc !== "" ? parseFloat(manualConc) : null,
    targetPct: target !== "" ? parseFloat(target) : null,
    compMode,
    overrideTargetPct: compMode === "override" && overrideTarget !== "" ? parseFloat(overrideTarget) : null,
  }), [cardId, concSource, manualConc, target, compMode, overrideTarget]);

  const runPreview = useCallback(async () => {
    setPreviewing(true);
    try {
      const res = await fetch("/api/job-card/phase-b", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(buildBody("preview")),
      });
      const json = await res.json();
      if (!res.ok) { setApiError(json.error ?? "Could not calculate."); setPreview(null); return; }
      setApiError(null);
      const p = json as Preview;
      setPreview(p);
      // First response: fill the inputs from the saved values / product default.
      if (!seeded.current) {
        seeded.current = true;
        const inp = p.snapshot.inputs;
        setTarget(inp.targetPctBase != null ? String(inp.targetPctBase) : "");
        setConcSource(inp.concSource);
        if (inp.concSource === "manual" && inp.concPct != null) setManualConc(String(inp.concPct));
        setCompMode(inp.compMode === "none" ? "suggested" : inp.compMode);
        if (inp.compMode === "override" && inp.appliedTargetPct != null) setOverrideTarget(String(inp.appliedTargetPct));
      }
    } catch {
      setApiError("Network error - try again.");
    } finally {
      setPreviewing(false);
    }
  }, [buildBody]);

  // Debounced live preview on any input change.
  useEffect(() => {
    const h = setTimeout(runPreview, 350);
    return () => clearTimeout(h);
  }, [runPreview]);

  async function save() {
    setSaving(true);
    try {
      const res = await fetch("/api/job-card/phase-b", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(buildBody("save")),
      });
      const json = await res.json();
      if (!res.ok) { showToast(json.error ?? "Save failed.", true); return; }
      if (json.status === "rejected_limit_exceeded") {
        showToast(
          json.email && !json.email.configured
            ? "LIMIT EXCEEDED - lot rejected. No management recipients are configured, default mailbox notified."
            : "LIMIT EXCEEDED - lot rejected. Management notified.",
          true,
        );
      } else {
        showToast("Phase A saved - Phase B quantities sent to the operator ✓");
      }
      onChanged();
      await runPreview();
    } catch {
      showToast("Network error - try again.", true);
    } finally {
      setSaving(false);
    }
  }

  const snap = preview?.snapshot ?? null;
  const out = snap?.outputs ?? null;
  const comp = snap?.compensation ?? null;
  const qc = preview?.qc ?? null;
  const ing = preview?.config.active_ingredient ?? "Active";
  const qcHasValue = qc?.concPct != null;

  if (apiError) {
    return (
      <div className="card" role="alert" style={{ borderLeft: "4px solid #b71c1c", color: "#7f0000" }}>
        {apiError}
        <div style={{ marginTop: 10 }}>
          <button type="button" className="btn btn-ghost" onClick={onBack}>Back to the list</button>
        </div>
      </div>
    );
  }

  if (!preview || !snap) {
    return <div className="card"><div className="empty">Loading the job card...</div></div>;
  }

  return (
    <>
      <div className="card">
        <h3 style={{ marginTop: 0 }}>
          {preview.productName} · Lot {preview.lot}
          <span style={{ marginLeft: 10, fontSize: 11, fontWeight: 700, padding: "2px 8px", borderRadius: 10,
            background: statusColors(preview.status).bg, color: statusColors(preview.status).fg }}>
            {statusLabel(preview.status)}
          </span>
        </h3>

        <div className="row2">
          <div>
            <label>Phase A weight (kg), from the operator</label>
            <input type="text" readOnly value={fmtKg(snap.inputs.phaseAKg)}
              style={{ background: "var(--surface)", color: "var(--ink-soft)" }} />
          </div>
          <div>
            <label htmlFor="target-pct">Target active content (%)</label>
            <NumericInput id="target-pct" allowDecimal value={target}
              onChange={e => setTarget(e.target.value)} />
            <div className="field-hint">
              Default {fmtPct(preview.config.default_target_pct)} % for this product. Only the chemist can change it.
            </div>
          </div>
        </div>

        <div style={{ marginTop: 12 }}>
          <label>{ing} content in Phase A (%)</label>
          {qcHasValue ? (
            <div className="field-hint" style={{ color: "var(--ok)", marginBottom: 6 }}>
              Phase A QC result found for this lot: <b>{fmtPct(qc!.concPct, 4)} %</b>
              {qc!.batchNo ? ` · batch ${qc!.batchNo}` : ""}{qc!.testDate ? ` · tested ${qc!.testDate}` : ""}
            </div>
          ) : (
            <div className="field-hint" style={{ color: "var(--warn)", marginBottom: 6 }}>
              {qc
                ? `A Phase A QC record exists for this lot but has no ${preview.config.qc_phase_a_test_key} value.`
                : "No Phase A QC record was found for this lot."}{" "}
              Type the measured concentration below.
            </div>
          )}
          <div style={{ display: "flex", gap: 16, flexWrap: "wrap", alignItems: "center" }}>
            {qcHasValue && (
              <label style={{ display: "flex", gap: 6, alignItems: "center" }}>
                <input type="radio" name="conc-src" checked={concSource === "qc_record"}
                  onChange={() => setConcSource("qc_record")} /> Use QC value
              </label>
            )}
            <label style={{ display: "flex", gap: 6, alignItems: "center" }}>
              <input type="radio" name="conc-src" checked={concSource === "manual" || !qcHasValue}
                onChange={() => setConcSource("manual")} /> {qcHasValue ? "Type a value" : "Measured value"}
            </label>
            {(concSource === "manual" || !qcHasValue) && (
              <NumericInput allowDecimal aria-label={`${ing} content in Phase A, percent`}
                value={manualConc} placeholder="e.g. 65"
                onChange={e => { setConcSource("manual"); setManualConc(e.target.value); }}
                style={{ width: 140 }} />
            )}
          </div>
        </div>
      </div>

      {comp && (
        <div className="card" style={{ borderLeft: "4px solid #1565c0" }}>
          <h3 style={{ marginTop: 0 }}>Compensation for previous lot</h3>
          <div className="field-hint" style={{ marginBottom: 6 }}>
            The previous lot of this product was rejected (limit exceeded):{" "}
            <button type="button" onClick={() => onOpenCard(comp.previousCardId)}
              style={{ background: "none", border: "none", padding: 0, color: "#1565c0", fontWeight: 700,
                cursor: "pointer", textDecoration: "underline" }}>
              {comp.previousLot}
            </button>{" "}
            (produced {fmtKg(comp.previousProducedKg)} kg at {fmtPct(comp.previousAchievedPct)} %).
            Setting this lot&apos;s target higher lets the two lots blend to the desired {fmtPct(snap.inputs.targetPctBase)} %.
            Applies to this lot only.
          </div>
          {comp.result.suggestedTargetPct != null && (
            <div style={{ fontSize: 13, marginBottom: 6 }}>
              Suggested target: <b>{fmtPct(comp.result.suggestedTargetPct)} %</b>{" "}
              · lot weight {fmtKg(comp.result.lot2WeightKg)} kg · blend total {fmtKg(comp.result.blendTotalKg)} kg ·
              max achievable {fmtPct(comp.result.maxAchievablePct)} %
            </div>
          )}
          {!comp.result.feasible && (
            <div role="alert" style={{ color: "#b71c1c", fontWeight: 700, marginBottom: 6 }}>
              Cannot be compensated in one lot. {comp.result.message}
            </div>
          )}
          <div style={{ display: "flex", gap: 16, flexWrap: "wrap", alignItems: "center" }}>
            {([
              ["suggested", "Accept suggested target"],
              ["override", "Override target"],
              ["none", "Don't compensate"],
            ] as [CompMode, string][]).map(([v, label]) => (
              <label key={v} style={{ display: "flex", gap: 6, alignItems: "center" }}>
                <input type="radio" name="comp-mode" checked={compMode === v} onChange={() => setCompMode(v)} /> {label}
              </label>
            ))}
            {compMode === "override" && (
              <NumericInput allowDecimal aria-label="Override target percent" value={overrideTarget}
                onChange={e => setOverrideTarget(e.target.value)} style={{ width: 120 }} placeholder="%" />
            )}
          </div>
        </div>
      )}

      <div className="card">
        <h3 style={{ marginTop: 0 }}>
          Phase B calculation {previewing && <span className="field-hint">updating...</span>}
        </h3>

        {preview.blockers.length > 0 && (
          <ul style={{ color: "var(--warn)", fontSize: 13, paddingLeft: 18 }}>
            {preview.blockers.map(b => <li key={b}>{b}</li>)}
          </ul>
        )}

        {out && (
          <>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(200px,1fr))", gap: 6, fontSize: 13 }}>
              <div>Applied target: <b>{fmtPct(snap.inputs.appliedTargetPct)} %</b></div>
              <div>{ing} (active): <b>{fmtKg(out.activeKg)} kg</b></div>
              <div>Target batch weight: <b>{fmtKg(out.targetWeight)} kg</b></div>
              <div>Phase B total: <b>{fmtKg(out.producedWeightKg != null ? out.producedWeightKg - snap.inputs.phaseAKg : out.phaseBTotal)} kg</b></div>
              {out.achievedActivePct != null && <div>Achieved active: <b>{fmtPct(out.achievedActivePct)} %</b></div>}
            </div>

            {snap.limit && (
              <div role="alert" style={{ marginTop: 10, padding: "10px 14px", borderRadius: 8, background: "#fdecea",
                border: "1px solid #e57373", color: "#7f0000", fontSize: 13 }}>
                <b>LIMIT EXCEEDED (Case {snap.limit.case})</b>
                <div>{snap.limit.message}</div>
                {snap.limit.case === 2 && (
                  <div>
                    Needed {fmtKg(out.neededKg)} kg, available {fmtKg(out.availableKg)} kg.
                    Achieved active content {fmtPct(out.achievedActivePct)} %.
                  </div>
                )}
                <div>Saving will mark this lot as rejected and email management.</div>
              </div>
            )}

            {snap.limit?.case !== 1 && (
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13, marginTop: 12 }}>
                <thead>
                  <tr style={{ borderBottom: "2px solid var(--line)", textAlign: "left" }}>
                    <th style={{ padding: "6px 8px" }}>Phase B ingredient</th>
                    <th style={{ padding: "6px 8px", textAlign: "right" }}>% of final batch</th>
                    <th style={{ padding: "6px 8px", textAlign: "right" }}>Quantity (kg)</th>
                  </tr>
                </thead>
                <tbody>
                  {out.ingredients.map(r => (
                    <tr key={r.id} style={{ borderBottom: "1px solid var(--line)" }}>
                      <td style={{ padding: "5px 8px" }}>{r.name}{r.isWater ? " (balance)" : ""}</td>
                      <td style={{ padding: "5px 8px", textAlign: "right" }}>
                        {r.isWater ? "—" : r.formulationPct === 0 ? "not used" : fmtPct(r.formulationPct, 3)}
                      </td>
                      <td style={{ padding: "5px 8px", textAlign: "right", fontWeight: 700 }}>{r.qty != null && r.qty > 0 && r.qty < 1 ? r.qty.toFixed(3) : fmtKg(r.qty)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </>
        )}

        <div style={{ display: "flex", gap: 10, marginTop: 14, flexWrap: "wrap" }}>
          <button type="button" className="btn btn-primary" onClick={save}
            disabled={saving || previewing || !preview.canSave || !user}>
            {saving ? "Saving..." : "Save Phase A review"}
          </button>
          <button type="button" className="btn btn-ghost" onClick={onBack}>Back to the list</button>
        </div>
        <div className="field-hint" style={{ marginTop: 6 }}>
          Saving sends the card back to the operator. You can save again to recalculate until the operator starts Phase B.
        </div>
      </div>
    </>
  );
}
