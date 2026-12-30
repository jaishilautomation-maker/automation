"use client";

// =============================================================================
// Dashboard — module-aware
//
// Job Card mode  → existing shifts table + CSV/Excel export
// Lab QC mode    → per-factory daily QC pass/fail summary from
//                  v_factory_qc_summary + recent QC records overview
//
// Active module is read from ModuleContext (set on the select-module page).
// Falls back to Job Card view if no module is selected.
// =============================================================================

import { useEffect, useState } from "react";
import DateField from "@/components/DateField";
import { createClient } from "@/lib/supabase-browser";
import { useToast } from "@/lib/toast-context";
import { useModule } from "@/lib/module-context";
import { useAuth } from "@/lib/auth-context";
import { statusLabel, stageRoleLabel } from "@/lib/pulveriser/job-card-stage";
import type { FactoryQcSummary } from "@/lib/types";
import { resolveCoa, type CoaSpec } from "@/lib/coa/resolve-coa";
import {
  type JobCardStatus,
  STATUS_LABEL_EN,
  statusBadgeStyle,
} from "@/lib/job-card-workflow";

// ---------------------------------------------------------------------------
// Job Card types (unchanged from original)
// ---------------------------------------------------------------------------
interface ShiftRow {
  id: string;
  shift_date: string;
  machine: string;
  shift_type: string;
  operator: string | null;
  planned: number | null;
  actual: number | null;
  bags: number | null;
  production_submitted: boolean;
  lab_submitted: boolean;
  batch_no: string | null;
  jobno: string | null;
  checkpoint_cleaning: boolean;
  checkpoint_roller: boolean;
  checkpoint_mesh: boolean;
  hours_total: number | null;
  reason: string | null;
  sig_operator: string | null;
  sig_maintenance: string | null;
  sig_production: string | null;
  sig_qc: string | null;
  created_at: string;
}

// ---------------------------------------------------------------------------
// Production dashboard source filter types
// ---------------------------------------------------------------------------
type ProdSource = "job_card" | "breakdown" | "preventive";

interface JobCardRow {
  id: string;
  status: "pending_stores" | "pending" | "submitted_for_qc" | "pending_production" | "finalized";
  machine_number: string | null;
  job_date: string | null;
  shift: string | null;
  job_number: string | null;
  material_code: string | null;
  party_code: string | null;
  created_at: string;
}
interface BreakdownDashRow {
  id: string;
  sr_no: number | null;
  machine_name: string;
  start_at: string;
  finish_at: string | null;
  nature_of_breakdown: string | null;
}
interface PmDashRow {
  id: string;
  completed_at: string;
  pm_schedule_items: { machine: string; component: string; task: string } | null;
}

const EXPORT_COLS: [keyof ShiftRow, string][] = [
  ["shift_date","Date"], ["machine","Machine"], ["shift_type","Shift"],
  ["operator","Operator"], ["jobno","Job No"],
  ["checkpoint_cleaning","Cleaning Done"], ["checkpoint_roller","Roller Checked"], ["checkpoint_mesh","Mesh Checked"],
  ["hours_total","Total Hours"],
  ["planned","Planned (bags)"], ["actual","Actual (bags)"], ["batch_no","Batch No"],
  ["bags","Bags (final)"], ["reason","Low Production Reason"],
  ["sig_operator","Operator Sign"], ["sig_maintenance","Maintenance Sign"],
  ["sig_production","Production Sign"], ["sig_qc","QC Sign"],
  ["production_submitted","Production Submitted"], ["lab_submitted","Lab Submitted"],
  ["created_at","Created At"],
];

function csvEscape(val: unknown): string {
  if (val === null || val === undefined) return "";
  const s = String(val);
  if (s.includes(",") || s.includes('"') || s.includes("\n"))
    return '"' + s.replace(/"/g, '""') + '"';
  return s;
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function todayISO() { return new Date().toISOString().slice(0, 10); }

// ---------------------------------------------------------------------------
// OperatorDashboard — full activity history for A-20 operators
// Shows: Production Job Cards · Packing Maintenance · Packing Breakdown
// ---------------------------------------------------------------------------

interface PjcRow {
  id: string;
  lot_no: string;
  job_date: string;
  batch_size_kg: number;
  status: string;
  created_at: string;
  updated_at: string;
  operator_name: string | null;
  products: { name: string; code: string } | null;
}

interface PmRow {
  id: string;
  checklist_date: string;
  created_at: string;
  operator_sign: string | null;
}

interface PbRow {
  id: string;
  document_no: string | null;
  machine_code: string | null;
  machine_name: string | null;
  fault_details: string | null;
  created_at: string;
  status: string | null;
}

function fmtDate(iso: string): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

type ActivityTab = "job_cards" | "packing_maintenance" | "packing_breakdown";

function OperatorDashboard() {
  const supabase = createClient();
  const { activeFactory } = useModule();
  const { user } = useAuth();
  const { showToast } = useToast();

  const [tab, setTab] = useState<ActivityTab>("job_cards");
  const [pjcRows, setPjcRows]         = useState<PjcRow[]>([]);
  const [pmRows, setPmRows]           = useState<PmRow[]>([]);
  const [pbRows, setPbRows]           = useState<PbRow[]>([]);
  const [loading, setLoading]         = useState(false);
  const [search, setSearch]           = useState("");

  useEffect(() => {
    if (!activeFactory) return;
    setLoading(true);
    setSearch("");

    if (tab === "job_cards") {
      supabase
        .from("production_job_cards")
        .select("id, lot_no, job_date, batch_size_kg, status, created_at, updated_at, operator_name, products(name, code)")
        .eq("factory_id", activeFactory.id)
        .order("updated_at", { ascending: false })
        .limit(300)
        .then(({ data, error }) => {
          if (error) showToast("Could not load job cards: " + error.message, true);
          else setPjcRows((data ?? []) as unknown as PjcRow[]);
          setLoading(false);
        });

    } else if (tab === "packing_maintenance") {
      supabase
        .from("packing_maintenance_checklists")
        .select("id, checklist_date, created_at, operator_sign")
        .eq("factory_id", activeFactory.id)
        .order("checklist_date", { ascending: false })
        .limit(300)
        .then(({ data, error }) => {
          if (error) showToast("Could not load maintenance records: " + error.message, true);
          else setPmRows((data ?? []) as PmRow[]);
          setLoading(false);
        });

    } else {
      supabase
        .from("packing_breakdown_reports")
        .select("id, document_no, machine_code, machine_name, fault_details, created_at, status")
        .eq("factory_id", activeFactory.id)
        .order("created_at", { ascending: false })
        .limit(300)
        .then(({ data, error }) => {
          if (error) showToast("Could not load breakdown records: " + error.message, true);
          else setPbRows((data ?? []) as PbRow[]);
          setLoading(false);
        });
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, activeFactory]);

  // ── derived counts ────────────────────────────────────────────────────────
  const pjcTotal     = pjcRows.length;
  const pjcCompleted = pjcRows.filter(r => r.status === "completed").length;
  const pjcPending   = pjcRows.filter(r => r.status === "phase_a_pending" || r.status === "phase_b_pending").length;

  // ── filtered lists ────────────────────────────────────────────────────────
  const q = search.toLowerCase();
  const filteredPjc = q
    ? pjcRows.filter(r =>
        (r.lot_no ?? "").toLowerCase().includes(q) ||
        (r.products?.name ?? "").toLowerCase().includes(q) ||
        (r.operator_name ?? "").toLowerCase().includes(q) ||
        STATUS_LABEL_EN[r.status as JobCardStatus]?.toLowerCase().includes(q)
      )
    : pjcRows;
  const filteredPm = q
    ? pmRows.filter(r => (r.checklist_date ?? "").includes(q) || (r.operator_sign ?? "").toLowerCase().includes(q))
    : pmRows;
  const filteredPb = q
    ? pbRows.filter(r =>
        (r.document_no ?? "").toLowerCase().includes(q) ||
        (r.machine_code ?? "").toLowerCase().includes(q) ||
        (r.machine_name ?? "").toLowerCase().includes(q) ||
        (r.fault_details ?? "").toLowerCase().includes(q)
      )
    : pbRows;

  const TABS: { key: ActivityTab; label: string; labelHi: string; count: number }[] = [
    { key: "job_cards",          label: "Production Job Cards",   labelHi: "प्रोडक्शन जॉब कार्ड", count: pjcRows.length },
    { key: "packing_maintenance",label: "Packing Maintenance",    labelHi: "पैकिंग मेंटेनेंस",    count: pmRows.length  },
    { key: "packing_breakdown",  label: "Packing Breakdown",      labelHi: "पैकिंग ब्रेकडाउन",     count: pbRows.length  },
  ];

  const ACCENT = "#b5451b";

  return (
    <div>
      {/* ── Page heading ─────────────────────────────────────────────────── */}
      <div style={{ marginBottom: 16 }}>
        <h2 style={{ margin: 0, fontSize: 18, fontWeight: 800 }}>
          Dashboard — Activity History
        </h2>
        <div style={{ fontSize: 13, color: "var(--ink-soft)", marginTop: 3 }}>
          {activeFactory?.name ?? "A-20"} · All records saved by operators
        </div>
      </div>

      {/* ── Summary metrics ──────────────────────────────────────────────── */}
      <div style={{
        display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(140px, 1fr))",
        gap: 10, marginBottom: 16,
      }}>
        {[
          { label: "Total Job Cards",    value: pjcTotal,     color: ACCENT },
          { label: "Completed",          value: pjcCompleted, color: "#2e7d32" },
          { label: "Awaiting Chemist",   value: pjcPending,   color: "#1565c0" },
          { label: "Maint. Checklists",  value: pmRows.length, color: "#6a1b9a" },
          { label: "Breakdown Reports",  value: pbRows.length, color: "#0277bd" },
        ].map(m => (
          <div key={m.label} className="card" style={{ padding: "12px 14px", textAlign: "center" }}>
            <div style={{ fontSize: 24, fontWeight: 800, color: m.color }}>{m.value}</div>
            <div style={{ fontSize: 11, color: "var(--ink-soft)", marginTop: 2 }}>{m.label}</div>
          </div>
        ))}
      </div>

      {/* ── Tab bar ──────────────────────────────────────────────────────── */}
      <div style={{
        display: "flex", overflowX: "auto",
        background: "var(--panel)", borderBottom: "1px solid var(--line)",
        marginBottom: 14,
      }}>
        {TABS.map(tb => (
          <button key={tb.key} type="button" onClick={() => setTab(tb.key)}
            style={{
              flex: "0 0 auto", padding: "10px 18px",
              border: "none", background: "none", fontSize: 13, fontWeight: 700,
              cursor: "pointer", fontFamily: "inherit",
              color: tab === tb.key ? ACCENT : "var(--ink-soft)",
              borderBottom: tab === tb.key ? `3px solid ${ACCENT}` : "3px solid transparent",
              whiteSpace: "nowrap",
            }}>
            {tb.label}
            {tb.count > 0 && (
              <span style={{
                marginLeft: 7, fontSize: 11, fontWeight: 700,
                background: tab === tb.key ? ACCENT + "20" : "var(--surface)",
                color: tab === tb.key ? ACCENT : "var(--ink-soft)",
                padding: "1px 7px", borderRadius: 10,
              }}>{tb.count}</span>
            )}
          </button>
        ))}
      </div>

      {/* ── Search bar ───────────────────────────────────────────────────── */}
      <div style={{ marginBottom: 12 }}>
        <input
          type="search"
          placeholder={tab === "job_cards" ? "Search lot no, product, operator, status…"
                      : tab === "packing_maintenance" ? "Search date, operator…"
                      : "Search document no, machine, description…"}
          value={search}
          onChange={e => setSearch(e.target.value)}
          style={{ width: "100%", maxWidth: 400, fontSize: 13, padding: "7px 12px", borderRadius: 8, border: "1px solid var(--line)" }}
        />
      </div>

      {/* ── Production Job Cards table ────────────────────────────────────── */}
      {tab === "job_cards" && (
        <div className="card">
          {loading ? (
            <div className="empty">Loading…</div>
          ) : filteredPjc.length === 0 ? (
            <div className="empty">{search ? "No matching records." : "No job cards saved yet."}</div>
          ) : (
            <div style={{ overflowX: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
                <thead>
                  <tr style={{ background: ACCENT + "10", borderBottom: `2px solid ${ACCENT}30` }}>
                    {["Date", "Product", "Lot No", "Batch (kg)", "Operator", "Status", "Last Updated"].map(h => (
                      <th key={h} style={{ padding: "8px 10px", textAlign: "left", fontWeight: 700, color: "var(--ink-soft)", whiteSpace: "nowrap" }}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {filteredPjc.map(r => {
                    const badge = statusBadgeStyle(r.status as JobCardStatus);
                    const label = STATUS_LABEL_EN[r.status as JobCardStatus] ?? r.status;
                    return (
                      <tr key={r.id} style={{ borderBottom: "1px solid var(--line)" }}>
                        <td style={{ padding: "7px 10px", whiteSpace: "nowrap" }}>{fmtDate(r.job_date)}</td>
                        <td style={{ padding: "7px 10px", fontWeight: 600 }}>
                          {r.products?.name ?? r.products?.code ?? "—"}
                        </td>
                        <td style={{ padding: "7px 10px", fontFamily: "monospace", fontSize: 12 }}>{r.lot_no || "—"}</td>
                        <td style={{ padding: "7px 10px", textAlign: "right" }}>{r.batch_size_kg}</td>
                        <td style={{ padding: "7px 10px" }}>{r.operator_name ?? "—"}</td>
                        <td style={{ padding: "7px 10px" }}>
                          <span style={{
                            fontSize: 11, fontWeight: 700, padding: "3px 10px",
                            borderRadius: 10, whiteSpace: "nowrap",
                            background: badge.background, color: badge.color,
                            border: `1px solid ${badge.color}30`,
                          }}>
                            {label}
                          </span>
                        </td>
                        <td style={{ padding: "7px 10px", whiteSpace: "nowrap", color: "var(--ink-soft)", fontSize: 12 }}>
                          {fmtDate(r.updated_at)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {!loading && filteredPjc.length > 0 && (
            <div style={{ marginTop: 10, fontSize: 12, color: "var(--ink-soft)", textAlign: "right" }}>
              {filteredPjc.length} record{filteredPjc.length !== 1 ? "s" : ""}
              {search ? ` (filtered from ${pjcRows.length})` : ""}
            </div>
          )}
        </div>
      )}

      {/* ── Packing Maintenance table ─────────────────────────────────────── */}
      {tab === "packing_maintenance" && (
        <div className="card">
          {loading ? (
            <div className="empty">Loading…</div>
          ) : filteredPm.length === 0 ? (
            <div className="empty">{search ? "No matching records." : "No maintenance checklists saved yet."}</div>
          ) : (
            <div style={{ overflowX: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
                <thead>
                  <tr style={{ background: "#6a1b9a10", borderBottom: "2px solid #6a1b9a30" }}>
                    {["Checklist Date", "Operator Sign", "Saved At"].map(h => (
                      <th key={h} style={{ padding: "8px 10px", textAlign: "left", fontWeight: 700, color: "var(--ink-soft)", whiteSpace: "nowrap" }}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {filteredPm.map(r => (
                    <tr key={r.id} style={{ borderBottom: "1px solid var(--line)" }}>
                      <td style={{ padding: "7px 10px", fontWeight: 600 }}>{fmtDate(r.checklist_date)}</td>
                      <td style={{ padding: "7px 10px" }}>{r.operator_sign ?? "—"}</td>
                      <td style={{ padding: "7px 10px", color: "var(--ink-soft)", fontSize: 12 }}>{fmtDate(r.created_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {!loading && filteredPm.length > 0 && (
            <div style={{ marginTop: 10, fontSize: 12, color: "var(--ink-soft)", textAlign: "right" }}>
              {filteredPm.length} record{filteredPm.length !== 1 ? "s" : ""}
            </div>
          )}
        </div>
      )}

      {/* ── Packing Breakdown table ───────────────────────────────────────── */}
      {tab === "packing_breakdown" && (
        <div className="card">
          {loading ? (
            <div className="empty">Loading…</div>
          ) : filteredPb.length === 0 ? (
            <div className="empty">{search ? "No matching records." : "No breakdown reports saved yet."}</div>
          ) : (
            <div style={{ overflowX: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
                <thead>
                  <tr style={{ background: "#0277bd10", borderBottom: "2px solid #0277bd30" }}>
                    {["Date", "Document No", "Machine", "Fault Description", "Status"].map(h => (
                      <th key={h} style={{ padding: "8px 10px", textAlign: "left", fontWeight: 700, color: "var(--ink-soft)", whiteSpace: "nowrap" }}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {filteredPb.map(r => (
                    <tr key={r.id} style={{ borderBottom: "1px solid var(--line)" }}>
                      <td style={{ padding: "7px 10px", whiteSpace: "nowrap" }}>{fmtDate(r.created_at)}</td>
                      <td style={{ padding: "7px 10px", fontFamily: "monospace", fontSize: 12 }}>{r.document_no ?? "—"}</td>
                      <td style={{ padding: "7px 10px" }}>{r.machine_code ?? r.machine_name ?? "—"}</td>
                      <td style={{ padding: "7px 10px", maxWidth: 260 }}>{r.fault_details ?? "—"}</td>
                      <td style={{ padding: "7px 10px" }}>
                        {r.status ? (
                          <span style={{
                            fontSize: 11, fontWeight: 700, padding: "2px 9px",
                            borderRadius: 10, whiteSpace: "nowrap",
                            background: r.status === "resolved" ? "#e8f5e9" : "#fff3e0",
                            color: r.status === "resolved" ? "#2e7d32" : "#e65100",
                            border: `1px solid ${r.status === "resolved" ? "#a5d6a730" : "#ffcc8030"}`,
                          }}>
                            {r.status.charAt(0).toUpperCase() + r.status.slice(1)}
                          </span>
                        ) : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {!loading && filteredPb.length > 0 && (
            <div style={{ marginTop: 10, fontSize: 12, color: "var(--ink-soft)", textAlign: "right" }}>
              {filteredPb.length} record{filteredPb.length !== 1 ? "s" : ""}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main page
// ---------------------------------------------------------------------------
export default function DashboardPage() {
  const { showToast } = useToast();
  const { activeModule, activeFactory } = useModule();
  const { profile } = useAuth();
  const supabase = createClient();

  const isLabQc = activeModule === "lab_qc";
  const isOperator = profile?.role === "operator";

  // ── Job Card state ───────────────────────────────────────────────────────
  const [shifts, setShifts]      = useState<ShiftRow[]>([]);
  const [loadingShifts, setLoadingShifts] = useState(false);
  const [xlsxBusy, setXlsxBusy] = useState(false);

  // ── Production dashboard source filter (job_card | breakdown | preventive) ─
  const [prodSource, setProdSource] = useState<ProdSource>("job_card");
  const [jobCards, setJobCards]     = useState<JobCardRow[]>([]);
  const [breakdowns, setBreakdowns] = useState<BreakdownDashRow[]>([]);
  const [pmItems, setPmItems]       = useState<PmDashRow[]>([]);
  const [loadingProd, setLoadingProd] = useState(false);

  // ── Lab QC state ─────────────────────────────────────────────────────────
  const [qcSummary, setQcSummary]       = useState<FactoryQcSummary[]>([]);
  const [loadingQc, setLoadingQc]       = useState(false);
  const [qcDateRange, setQcDateRange]   = useState(30); // days
  // Custom date filter (ISO yyyy-mm-dd). When either is set it replaces the 7/30/90-day chips.
  const [qcFrom, setQcFrom]             = useState("");
  const [qcTo, setQcTo]                 = useState("");
  const [recentBatches, setRecentBatches] = useState<{
    id: string; batch_number: string; product_name: string | null;
    analysis_date: string; party_code: string | null;
    overall_result: string | null; coa_issued: boolean; coa_no: number | null;
  }[]>([]);

  // ─────────────────────────────────────────────────────────────────────────
  // Load data based on active module
  // ─────────────────────────────────────────────────────────────────────────

  useEffect(() => {
    if (isOperator) return;
    if (isLabQc) {
      loadQcSummary();
    } else {
      loadShifts();
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLabQc, activeFactory, qcDateRange, qcFrom, qcTo]);

  // Production dashboard: load the selected source (job card / breakdown / PM)
  useEffect(() => {
    if (isOperator || isLabQc || !activeFactory) return;
    const loadProd = async () => {
      setLoadingProd(true);
      try {
        if (prodSource === "job_card") {
          const { data } = await supabase
            .from("pulveriser_job_cards")
            .select("id, status, machine_number, job_date, shift, job_number, material_code, party_code, created_at")
            .eq("factory_id", activeFactory.id)
            .order("created_at", { ascending: false });
          setJobCards((data ?? []) as JobCardRow[]);
        } else if (prodSource === "breakdown") {
          const { data } = await supabase
            .from("breakdown_register")
            .select("id, sr_no, machine_name, start_at, finish_at, nature_of_breakdown")
            .eq("factory_id", activeFactory.id)
            .order("created_at", { ascending: false });
          setBreakdowns((data ?? []) as BreakdownDashRow[]);
        } else {
          const { data } = await supabase
            .from("pm_completions")
            .select("id, completed_at, pm_schedule_items(machine, component, task)")
            .order("completed_at", { ascending: false })
            .limit(200);
          setPmItems((data ?? []) as unknown as PmDashRow[]);
        }
      } finally {
        setLoadingProd(false);
      }
    };
    loadProd();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLabQc, activeFactory, prodSource]);

  const loadShifts = async () => {
    setLoadingShifts(true);
    const { data, error } = await supabase
      .from("shifts")
      .select("*")
      .order("created_at", { ascending: false });
    if (error) showToast("Could not load: " + error.message, true);
    else setShifts(data ?? []);
    setLoadingShifts(false);
  };

  const loadQcSummary = async () => {
    if (!activeFactory) return;
    setLoadingQc(true);
    const sinceDate = new Date();
    sinceDate.setDate(sinceDate.getDate() - qcDateRange);
    const customRange = !!(qcFrom || qcTo);
    const sinceISO = qcFrom || (customRange ? "1970-01-01" : sinceDate.toISOString().slice(0, 10));
    const untilISO = qcTo;
    let summaryQuery = supabase
      .from("v_factory_qc_summary")
      .select("*")
      .eq("factory_id", activeFactory.id)
      .gte("test_date", sinceISO);
    if (untilISO) summaryQuery = summaryQuery.lte("test_date", untilISO);
    const { data, error } = await summaryQuery.order("test_date", { ascending: false });
    let viewRows: FactoryQcSummary[] = [];
    if (error) {
      // v_factory_qc_summary does not exist in every deployment (A-20 project
      // doesn't have it — it's an A-20/1-only view). Silently skip rather than
      // showing an error toast; the empty state renders a "No QC records" message.
      if (!error.message.includes("schema cache")) {
        showToast("Could not load QC summary: " + error.message, true);
      }
    } else {
      // Batch Analysis rows from the view carry no pass/fail (appearance_ok is
      // never filled by the sulphur form), so they are replaced below by a
      // result computed from each party's specification limits.
      viewRows = ((data ?? []) as FactoryQcSummary[]).filter(r => r.product_name !== "Batch Analysis");
    }
    // Load batch analysis entries in the selected period
    let batchQuery = supabase
      .from("batch_analysis")
      .select("id, analysis_date, party_code, test_results, batch_id, batches(batch_number, products(name))")
      .eq("factory_id", activeFactory.id)
      .gte("analysis_date", sinceISO);
    if (untilISO) batchQuery = batchQuery.lte("analysis_date", untilISO);
    const { data: batches } = await batchQuery
      .order("analysis_date", { ascending: false })
      .limit(1000);
    // Party specification limits (same rows the COA uses) + customer names.
    const partyCodes = Array.from(new Set((batches ?? []).map((b: Record<string, unknown>) => b.party_code as string | null).filter((x): x is string => !!x)));
    const specsByParty = new Map<string, CoaSpec[]>();
    const partyName = new Map<string, string>();
    if (partyCodes.length > 0) {
      const [{ data: specRows }, { data: partyRows }] = await Promise.all([
        supabase
          .from("coa_customer_specs")
          .select("party_code, parameter, parameter_label, unit, min_value, max_value, target_value, test_method, remarks, sort_order, needs_verification, display_as_passing, mesh_basis, result_mode, is_hidden_row, editable_at_coa, container_type, heat_loss_temp, fixed_pass_text, is_calculation_input")
          .in("party_code", partyCodes)
          .eq("is_active", true),
        supabase.from("parties").select("party_code, customer_name").in("party_code", partyCodes),
      ]);
      for (const s of (specRows ?? []) as (CoaSpec & { party_code: string })[]) {
        const arr = specsByParty.get(s.party_code) ?? [];
        arr.push(s);
        specsByParty.set(s.party_code, arr);
      }
      for (const p of (partyRows ?? []) as { party_code: string; customer_name: string | null }[]) {
        if (p.customer_name) partyName.set(p.party_code, p.customer_name);
      }
    }
    // Overall result of one batch against its party's limits:
    // any parameter out of spec -> fail; all checked parameters in spec -> pass; no limits -> null.
    const overallFor = (party: string | null, tr: Record<string, unknown>, batchNo: string): string | null => {
      const specs = party ? specsByParty.get(party) : undefined;
      if (!party || !specs || specs.length === 0) return null;
      try {
        const r = resolveCoa([{ batchNumber: batchNo, testResults: tr, lotNo: null, mfgDate: null, partyCode: party }], specs, party);
        if (r.rows.some(x => x.rowStatus === "fail")) return "fail";
        if (r.rows.some(x => x.rowStatus === "pass")) return "pass";
      } catch { /* a malformed record must never break the dashboard */ }
      return null;
    };
    const productFor = (party: string | null, fromBatch: string | null): string =>
      fromBatch ?? (party ? `Sulphur Powder · ${party}${partyName.get(party) ? ` (${partyName.get(party)})` : ""}` : "Sulphur Powder");
    const computedRows = new Map<string, FactoryQcSummary>();
    // Load issued COAs to cross-reference batch numbers
    const { data: coas } = await supabase
      .from("coa_documents")
      .select("test_report_no, batch_numbers, party_code")
      .eq("factory_id", activeFactory.id)
      .order("test_report_no", { ascending: false })
      .limit(200);
    const coaMap = new Map<string, { coa_no: number; party_code: string | null }>();
    (coas ?? []).forEach((c: { test_report_no: number; batch_numbers: string[] | null; party_code: string | null }) => {
      (c.batch_numbers ?? []).forEach(bn => {
        if (!coaMap.has(bn)) coaMap.set(bn, { coa_no: c.test_report_no, party_code: c.party_code });
      });
    });
    const allBatches = (batches ?? []).map((b: Record<string, unknown>) => {
      const ba = b.batches as { batch_number: string; products: { name: string } | { name: string }[] | null } | null;
      const product = Array.isArray(ba?.products) ? ba?.products[0] : ba?.products;
      const batchNo = ba?.batch_number ?? "—";
      const coa = coaMap.get(batchNo);
      const tr = (b.test_results ?? {}) as Record<string, unknown>;
      const party = (b.party_code as string | null) ?? coa?.party_code ?? null;
      const stored = typeof tr.overall_result === "string" ? tr.overall_result : null;
      const result = stored ?? overallFor(party, tr, batchNo);
      const productName = productFor(party, product?.name ?? null);
      // Feed the summary table: one aggregated row per date + product.
      if (result) {
        const key = `${b.analysis_date}|${productName}`;
        const row = computedRows.get(key) ?? {
          factory_id: activeFactory.id, factory_name: activeFactory.name,
          test_date: b.analysis_date as string, product_name: productName,
          total_tests: 0, passed: 0, failed: 0,
        };
        row.total_tests += 1;
        if (result === "pass") row.passed += 1; else row.failed += 1;
        computedRows.set(key, row);
      }
      return {
        id: b.id as string,
        batch_number: batchNo,
        product_name: productName,
        analysis_date: b.analysis_date as string,
        party_code: party,
        overall_result: result,
        coa_issued: !!coa,
        coa_no: coa?.coa_no ?? null,
      };
    });
    // The table shows the latest 30; the summary counts every batch in the period.
    setRecentBatches(allBatches.slice(0, 30));
    setQcSummary([...viewRows, ...Array.from(computedRows.values())]);
    setLoadingQc(false);
  };

  // ─────────────────────────────────────────────────────────────────────────
  // Job Card export helpers (unchanged)
  // ─────────────────────────────────────────────────────────────────────────

  const totalBags = shifts.reduce((s, r) => s + (r.bags ?? 0), 0);
  const flagged   = shifts.filter(r => (r.planned ?? 0) > 0 && (r.actual ?? 0) < (r.planned ?? 0)).length;

  const handleCSV = () => {
    if (shifts.length === 0) { showToast("No data to export", true); return; }
    const header = EXPORT_COLS.map(c => c[1]).join(",");
    const rows   = shifts.map(r => EXPORT_COLS.map(c => csvEscape(r[c[0]])).join(","));
    const csv    = [header, ...rows].join("\n");
    downloadBlob(new Blob([csv], { type: "text/csv;charset=utf-8;" }), `jobcard-shifts-${todayISO()}.csv`);
    showToast("CSV downloaded");
  };

  const handleXLSX = async () => {
    if (shifts.length === 0) { showToast("No data to export", true); return; }
    setXlsxBusy(true);
    try {
      const XLSX = (await import("xlsx")).default;
      const shiftIds = shifts.map(s => s.id);
      const { data: batchRows } = await supabase
        .from("batch_entries")
        .select("*")
        .in("shift_id", shiftIds)
        .order("seq");

      const shiftsData = shifts.map(r => {
        const obj: Record<string, unknown> = {};
        EXPORT_COLS.forEach(c => (obj[c[1]] = r[c[0]]));
        return obj;
      });

      const BATCH_COLS: [string, string][] = [
        ["shift_id","Shift ID"], ["seq","Batch #"], ["from_time","From"], ["to_time","To"],
        ["material","Material Code"], ["sulphur","Sulphur Supplier/Lot/Date"],
        ["oil","Oil Supplier/Batch/Qty"], ["calcifier","Calcifier VFD"],
        ["blower_in","Blower Inlet Valve"], ["blower_out","Blower Outlet Valve"],
        ["bag","Finished Bag"], ["packing","Packing Size"],
        ["qc","QC Incharge"], ["stores","Stores Incharge"], ["work","Work Details"],
      ];
      const batchData = (batchRows ?? []).map(r => {
        const obj: Record<string, unknown> = {};
        BATCH_COLS.forEach(c => (obj[c[1]] = (r as Record<string, unknown>)[c[0]]));
        return obj;
      });

      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(shiftsData), "Shifts");
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(batchData), "Batch Entries");
      XLSX.writeFile(wb, `jobcard-full-export-${todayISO()}.xlsx`);
      showToast("Excel file downloaded");
    } catch (e: unknown) {
      showToast("Export failed: " + (e instanceof Error ? e.message : String(e)), true);
    } finally {
      setXlsxBusy(false);
    }
  };

  // ─────────────────────────────────────────────────────────────────────────
  // Lab QC summary aggregation
  // ─────────────────────────────────────────────────────────────────────────

  const totalQcTests  = qcSummary.reduce((s, r) => s + r.total_tests, 0);
  const totalQcPassed = qcSummary.reduce((s, r) => s + r.passed, 0);
  const totalQcFailed = qcSummary.reduce((s, r) => s + r.failed, 0);
  const passRate = totalQcTests > 0
    ? Math.round((totalQcPassed / totalQcTests) * 100)
    : null;

  // Group by product for the table
  const byProduct: Record<string, { total: number; passed: number; failed: number }> = {};
  qcSummary.forEach(r => {
    if (!byProduct[r.product_name]) byProduct[r.product_name] = { total: 0, passed: 0, failed: 0 };
    byProduct[r.product_name].total  += r.total_tests;
    byProduct[r.product_name].passed += r.passed;
    byProduct[r.product_name].failed += r.failed;
  });

  // ─────────────────────────────────────────────────────────────────────────
  // Render
  // ─────────────────────────────────────────────────────────────────────────

  // Operators must not see aggregate data — blocked even by direct URL.
  if (isOperator) {
    return <OperatorDashboard />;
  }

  // ── Lab QC dashboard ─────────────────────────────────────────────────────
  if (isLabQc) {
    return (
      <>
        {/* Metrics */}
        <div className="metric-grid">
          <div className="metric">
            <div className="num">{loadingQc ? "…" : totalQcTests}</div>
            <div className="lbl">Tests ({qcFrom || qcTo ? "selected dates" : `${qcDateRange}d`})</div>
          </div>
          <div className="metric">
            <div className="num" style={{ color: "var(--ok)" }}>
              {loadingQc ? "…" : passRate !== null ? `${passRate}%` : "—"}
            </div>
            <div className="lbl">Pass rate</div>
          </div>
          <div className="metric">
            <div className="num" style={{ color: totalQcFailed > 0 ? "var(--warn)" : "var(--ink)" }}>
              {loadingQc ? "…" : totalQcFailed}
            </div>
            <div className="lbl">Failed</div>
          </div>
        </div>

        {/* Date range selector */}
        <div className="card" style={{ padding: "10px 16px" }}>
          <div className="helper-row" style={{ margin: 0 }}>
            <span style={{ fontSize: 12, color: "var(--ink-soft)" }}>
              {activeFactory?.name} · Last
            </span>
            <div className="chip-group" style={{ margin: 0 }}>
              {[7, 30, 90].map(d => (
                <div
                  key={d}
                  className={`chip${!qcFrom && !qcTo && qcDateRange === d ? " selected" : ""}`}
                  style={{ padding: "5px 12px", fontSize: 12 }}
                  onClick={() => { setQcFrom(""); setQcTo(""); setQcDateRange(d); }}
                >
                  {d}d
                </div>
              ))}
            </div>
            <span style={{ fontSize: 12, color: "var(--ink-soft)", marginLeft: 12 }}>or dates</span>
            <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
              <span style={{ fontSize: 12 }}>From</span>
              <div style={{ width: 140 }}><DateField value={qcFrom} onChange={setQcFrom} /></div>
              <span style={{ fontSize: 12 }}>To</span>
              <div style={{ width: 140 }}><DateField value={qcTo} onChange={setQcTo} /></div>
              {(qcFrom || qcTo) && (
                <button type="button" className="btn btn-ghost" style={{ padding: "4px 10px", fontSize: 12 }}
                  onClick={() => { setQcFrom(""); setQcTo(""); }}>Clear</button>
              )}
            </div>
          </div>
        </div>

        {/* Per-product summary table */}
        <div className="card">
          <h3>QC Summary by Product</h3>
          {loadingQc ? (
            <div className="empty">Loading…</div>
          ) : Object.keys(byProduct).length === 0 ? (
            <div className="empty">No QC records in this period.</div>
          ) : (
            <div style={{ overflowX: "auto" }}>
              <table className="dash">
                <thead>
                  <tr>
                    <th>Product</th>
                    <th>Tests</th>
                    <th>Passed</th>
                    <th>Failed</th>
                    <th>Pass rate</th>
                  </tr>
                </thead>
                <tbody>
                  {Object.entries(byProduct).map(([product, stats]) => {
                    const pr = Math.round((stats.passed / stats.total) * 100);
                    return (
                      <tr key={product}>
                        <td>{product}</td>
                        <td>{stats.total}</td>
                        <td>
                          <span className="badge ok">{stats.passed}</span>
                        </td>
                        <td>
                          {stats.failed > 0
                            ? <span className="badge warn">{stats.failed}</span>
                            : <span className="badge ok">0</span>}
                        </td>
                        <td>
                          <span className={`badge ${pr >= 80 ? "ok" : "warn"}`}>
                            {pr}%
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="small-note">
          Batch Analysis pass/fail compares each batch&apos;s results with its party&apos;s
          specification limits (the same limits used on the COA): any value outside its limit is a
          fail. Batches whose party has no limits on file are not counted.
        </div>

        {/* Recent batch analysis entries with COA status */}
        <div className="card">
          <h3>Recent Batch Analysis Entries</h3>
          {loadingQc ? (
            <div className="empty">Loading…</div>
          ) : recentBatches.length === 0 ? (
            <div className="empty">No batch analysis entries yet.</div>
          ) : (
            <div style={{ overflowX: "auto" }}>
              <table className="dash" style={{ fontSize: 13 }}>
                <thead>
                  <tr>
                    <th style={{ textAlign: "left" }}>Batch No.</th>
                    <th style={{ textAlign: "left" }}>Product</th>
                    <th>Date</th>
                    <th>Result</th>
                    <th>COA Status</th>
                  </tr>
                </thead>
                <tbody>
                  {recentBatches.map(b => (
                    <tr key={b.id}>
                      <td style={{ fontWeight: 700 }}>{b.batch_number}</td>
                      <td>{b.product_name ?? "—"}</td>
                      <td style={{ textAlign: "center" }}>{b.analysis_date}</td>
                      <td style={{ textAlign: "center" }}>
                        {b.overall_result ? (
                          <span className={`badge ${b.overall_result === "pass" ? "ok" : "warn"}`}>
                            {b.overall_result.toUpperCase()}
                          </span>
                        ) : "—"}
                      </td>
                      <td style={{ textAlign: "center" }}>
                        {b.coa_issued ? (
                          <span className="badge ok" style={{ fontSize: 11 }}>
                            COA #{b.coa_no}
                          </span>
                        ) : (
                          <span className="badge" style={{ background: "#fff3e0", color: "#e65100", fontSize: 11 }}>
                            Not issued
                          </span>
                        )}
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

  // ── Production dashboard (source-filtered: Job Card / Breakdown / Preventive)
  const PROD_SOURCES: { key: ProdSource; label: string }[] = [
    { key: "job_card",   label: "Job Card" },
    { key: "breakdown",  label: "Breakdown" },
    { key: "preventive", label: "Preventive" },
  ];

  const jcFinalized = jobCards.filter(j => j.status === "finalized").length;
  const jcPending   = jobCards.filter(j => j.status !== "finalized").length;
  const bdOngoing   = breakdowns.filter(b => !b.finish_at).length;

  // How many in-progress job cards are waiting on each role (for the summary
  // strip). Uses the same status→role mapping as the WhatsApp notifier.
  const waitingByRole = jobCards.reduce<Record<string, number>>((acc, j) => {
    const role = stageRoleLabel(j.status);
    if (role) acc[role] = (acc[role] ?? 0) + 1;
    return acc;
  }, {});
  const WAITING_ROLE_ORDER = ["Stores", "Operator", "Lab QC", "Production"];

  return (
    <>
      {/* Source filter */}
      <div className="card" style={{ padding: "10px 16px", marginBottom: 12 }}>
        <div className="helper-row" style={{ margin: 0 }}>
          <span style={{ fontSize: 12, color: "var(--ink-soft)" }}>
            {activeFactory?.name ?? ""} · Dashboard
          </span>
          <div className="chip-group" style={{ margin: 0 }}>
            {PROD_SOURCES.map(s => (
              <div
                key={s.key}
                className={`chip${prodSource === s.key ? " selected" : ""}`}
                style={{ padding: "5px 12px", fontSize: 12 }}
                onClick={() => setProdSource(s.key)}
              >
                {s.label}
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* ── Job Card view ── */}
      {prodSource === "job_card" && (
        <>
          <div className="metric-grid">
            <div className="metric">
              <div className="num">{loadingProd ? "…" : jobCards.length}</div>
              <div className="lbl">Job cards</div>
            </div>
            <div className="metric">
              <div className="num" style={{ color: "var(--ok)" }}>{loadingProd ? "…" : jcFinalized}</div>
              <div className="lbl">Finalized</div>
            </div>
            <div className="metric">
              <div className="num" style={{ color: jcPending > 0 ? "var(--warn)" : "var(--ink)" }}>
                {loadingProd ? "…" : jcPending}
              </div>
              <div className="lbl">In progress</div>
            </div>
          </div>

          {/* Waiting-on-role summary: how many in-progress cards sit at each stage */}
          {!loadingProd && jcPending > 0 && (
            <div className="card" style={{ padding: "10px 16px", marginBottom: 12 }}>
              <div className="helper-row" style={{ margin: 0, flexWrap: "wrap", gap: 8 }}>
                <span style={{ fontSize: 12, color: "var(--ink-soft)" }}>Waiting on</span>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                  {WAITING_ROLE_ORDER.filter(r => waitingByRole[r]).map(r => (
                    <span key={r} className="badge warn" style={{ fontSize: 12 }}>
                      {r}: {waitingByRole[r]}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          )}

          <div className="card">
            <div className="helper-row"><h3 style={{ margin: 0 }}>Pulveriser job cards</h3></div>
            <div style={{ overflowX: "auto" }}>
              <table className="dash">
                <thead>
                  <tr><th>Date</th><th>Machine</th><th>Shift</th><th>Job</th><th>Batch</th><th>Party/CODE</th><th>Status</th></tr>
                </thead>
                <tbody>
                  {!loadingProd && jobCards.map(j => (
                    <tr key={j.id}>
                      <td>{j.job_date ?? "—"}</td>
                      <td>{j.machine_number ?? "—"}</td>
                      <td>{j.shift ?? "—"}</td>
                      <td>{j.job_number ?? "—"}</td>
                      <td>{j.material_code ?? "—"}</td>
                      <td>{j.party_code ?? "—"}</td>
                      <td>
                        <span className={`badge ${j.status === "finalized" ? "ok" : "warn"}`}>
                          {statusLabel(j.status)}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {loadingProd && <div className="empty">Loading…</div>}
            {!loadingProd && jobCards.length === 0 && <div className="empty">No job cards yet.</div>}
          </div>
        </>
      )}

      {/* ── Breakdown view ── */}
      {prodSource === "breakdown" && (
        <>
          <div className="metric-grid">
            <div className="metric">
              <div className="num">{loadingProd ? "…" : breakdowns.length}</div>
              <div className="lbl">Breakdowns</div>
            </div>
            <div className="metric">
              <div className="num" style={{ color: bdOngoing > 0 ? "var(--warn)" : "var(--ink)" }}>
                {loadingProd ? "…" : bdOngoing}
              </div>
              <div className="lbl">Ongoing</div>
            </div>
            <div className="metric">
              <div className="num" style={{ color: "var(--ok)" }}>
                {loadingProd ? "…" : breakdowns.length - bdOngoing}
              </div>
              <div className="lbl">Resolved</div>
            </div>
          </div>
          <div className="card">
            <div className="helper-row"><h3 style={{ margin: 0 }}>Breakdown register</h3></div>
            <div style={{ overflowX: "auto" }}>
              <table className="dash">
                <thead>
                  <tr><th>SR</th><th>Machine</th><th>Start</th><th>Nature</th><th>Status</th></tr>
                </thead>
                <tbody>
                  {!loadingProd && breakdowns.map(b => (
                    <tr key={b.id}>
                      <td>{b.sr_no ?? "—"}</td>
                      <td>{b.machine_name}</td>
                      <td>{new Date(b.start_at).toLocaleDateString("en-IN")}</td>
                      <td>{b.nature_of_breakdown ?? "—"}</td>
                      <td>
                        <span className={`badge ${b.finish_at ? "ok" : "warn"}`}>
                          {b.finish_at ? "Resolved" : "Ongoing"}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {loadingProd && <div className="empty">Loading…</div>}
            {!loadingProd && breakdowns.length === 0 && <div className="empty">No breakdown entries yet.</div>}
          </div>
        </>
      )}

      {/* ── Preventive view ── */}
      {prodSource === "preventive" && (
        <>
          <div className="metric-grid">
            <div className="metric">
              <div className="num">{loadingProd ? "…" : pmItems.length}</div>
              <div className="lbl">Completions</div>
            </div>
          </div>
          <div className="card">
            <div className="helper-row"><h3 style={{ margin: 0 }}>Preventive maintenance — completions</h3></div>
            <div style={{ overflowX: "auto" }}>
              <table className="dash">
                <thead>
                  <tr><th>Date</th><th>Machine</th><th>Component</th><th>Task</th></tr>
                </thead>
                <tbody>
                  {!loadingProd && pmItems.map(c => (
                    <tr key={c.id}>
                      <td>{new Date(c.completed_at).toLocaleDateString("en-IN")}</td>
                      <td>{c.pm_schedule_items?.machine ?? "—"}</td>
                      <td>{c.pm_schedule_items?.component ?? "—"}</td>
                      <td>{c.pm_schedule_items?.task ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {loadingProd && <div className="empty">Loading…</div>}
            {!loadingProd && pmItems.length === 0 && <div className="empty">No maintenance completions yet.</div>}
          </div>
        </>
      )}

      {/* Legacy shift export kept available under Job Card view */}
      {prodSource === "job_card" && shifts.length > 0 && (
        <div className="card">
          <div className="helper-row"><h3 style={{ margin: 0 }}>Legacy shift export</h3></div>
          <div className="field-hint" style={{ marginBottom: 8 }}>
            {shifts.length} legacy shift record(s) · {totalBags} bags · {flagged} below target
          </div>
          <button className="btn btn-secondary" type="button" onClick={handleCSV}>↙ Download CSV</button>
          <button className="btn btn-secondary" type="button" onClick={handleXLSX} disabled={xlsxBusy}>
            {xlsxBusy ? "Preparing file…" : "↙ Download Excel (.xlsx)"}
          </button>
        </div>
      )}
    </>
  );
}
