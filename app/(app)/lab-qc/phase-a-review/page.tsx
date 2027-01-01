"use client";

// =============================================================================
// Lab QC - Job Card Review (chemist work queue)
//
// One list for every job card that needs the chemist, across both workflows:
//   - Sulphur SC / Zinc SC: review Phase A, the system calculates Phase B
//   - UPL / InstaCal / K-Gum / InstaBor: approve or reject Phase A and Phase B
//
// Two tabs: "To do" (waiting on the chemist) and "Done". Search, filters and
// paging keep it usable with many cards. "Review" opens one card; "Back" returns
// to the list. Deep link: /lab-qc/phase-a-review?card=<id>
// =============================================================================

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase-browser";
import { useAuth } from "@/lib/auth-context";
import { useModule } from "@/lib/module-context";
import { fmtKg } from "@/lib/job-card/phase-b-calc";
import { statusColors, statusLabel } from "@/lib/job-card/phase-workflow";
import {
  NEED_BUTTON, NEED_LABEL, fmtDate, toReviewRow, waiting,
  type NeedKey, type RawReviewCard, type ReviewRow,
} from "@/lib/job-card/review-queue";
import PhaseBCalcReview from "@/components/PhaseBCalcReview";
import JobCardApprovalPanel from "@/components/JobCardApprovalPanel";

const PAGE_SIZE = 15;
const FALLBACK_CALC_CODES = ["SULPHUR_SC", "SULPHUR_SC_UPL", "NUTRIZIN"];

type Tab = "todo" | "done";
type NeedFilter = "all" | NeedKey;

const thS: React.CSSProperties = {
  padding: "8px 10px", textAlign: "left", fontWeight: 600, fontSize: 12,
  color: "var(--ink-soft)", whiteSpace: "nowrap", borderBottom: "2px solid var(--line)",
};
const tdS: React.CSSProperties = { padding: "9px 10px", fontSize: 13, verticalAlign: "middle" };

function setUrlCard(id: string | null) {
  const url = new URL(window.location.href);
  if (id) url.searchParams.set("card", id); else url.searchParams.delete("card");
  window.history.replaceState(null, "", url.toString());
}

export default function JobCardReviewPage() {
  const { profile } = useAuth();
  const { activeFactory } = useModule();
  const supabase = createClient();

  const [rows, setRows] = useState<ReviewRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("todo");
  const [needFilter, setNeedFilter] = useState<NeedFilter>("all");
  const [productFilter, setProductFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);

  const role = profile?.role;
  const canReview = role === "chemist" || role === "lab_manager" || role === "factory_admin" || role === "company_admin";

  const load = useCallback(async () => {
    if (!activeFactory) return;
    const { data: cfg } = await supabase.from("job_card_phase_config")
      .select("job_card_product_code").eq("is_active", true);
    const calcCodes = new Set<string>(
      (cfg ?? []).length ? (cfg ?? []).map(c => c.job_card_product_code as string) : FALLBACK_CALC_CODES,
    );
    const { data, error } = await supabase.from("production_job_cards")
      .select("id, lot_no, status, job_date, batch_size_kg, operator_name, collected_slurry_phase_a_kg, updated_at, products(name, code)")
      .eq("factory_id", activeFactory.id)
      .neq("status", "draft")
      .order("updated_at", { ascending: false })
      .limit(500);
    if (error) { setLoadError("Could not load the job cards: " + error.message); setLoading(false); return; }
    setLoadError(null);
    setRows(((data ?? []) as unknown as RawReviewCard[]).map(c => toReviewRow(c, calcCodes)));
    setLoading(false);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeFactory]);

  useEffect(() => {
    const id = setTimeout(load, 0);
    return () => clearTimeout(id);
  }, [load]);

  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("card");
    if (!id) return;
    const t = setTimeout(() => setSelectedId(id), 0);
    return () => clearTimeout(t);
  }, []);

  function openCard(id: string | null) {
    setSelectedId(id);
    setUrlCard(id);
    if (id) window.scrollTo({ top: 0 });
  }

  // ---- counts, filters, paging -------------------------------------------
  const todo = useMemo(() => rows.filter(r => r.need !== null), [rows]);
  const done = useMemo(() => rows.filter(r => r.need === null), [rows]);
  const needCounts = useMemo(() => {
    const c: Record<NeedKey, number> = { calc: 0, approveA: 0, approveB: 0 };
    todo.forEach(r => { if (r.need) c[r.need] += 1; });
    return c;
  }, [todo]);

  const base = tab === "todo" ? todo : done;
  const productOptions = useMemo(() => {
    const m = new Map<string, string>();
    base.forEach(r => m.set(r.product_code, r.product_name));
    return [...m.entries()];
  }, [base]);
  const statusOptions = useMemo(
    () => [...new Set(done.map(r => r.status))],
    [done],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return base
      .filter(r => (tab === "todo" && needFilter !== "all") ? r.need === needFilter : true)
      .filter(r => productFilter === "all" || r.product_code === productFilter)
      .filter(r => (tab === "done" && statusFilter !== "all") ? r.status === statusFilter : true)
      .filter(r => !q || r.lot_no.toLowerCase().includes(q) || r.product_name.toLowerCase().includes(q)
        || (r.operator_name ?? "").toLowerCase().includes(q))
      // To do: longest waiting first. Done: newest first (already ordered).
      .sort((a, b) => tab === "todo"
        ? new Date(a.updated_at).getTime() - new Date(b.updated_at).getTime()
        : new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime());
  }, [base, tab, needFilter, productFilter, statusFilter, search]);

  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const curPage = Math.min(page, pages);
  const pageRows = filtered.slice((curPage - 1) * PAGE_SIZE, curPage * PAGE_SIZE);
  const filtersActive = search.trim() !== "" || productFilter !== "all" || statusFilter !== "all" || needFilter !== "all";

  function switchTab(t: Tab) {
    setTab(t); setPage(1); setNeedFilter("all"); setProductFilter("all"); setStatusFilter("all"); setSearch("");
  }
  function clearFilters() {
    setSearch(""); setProductFilter("all"); setStatusFilter("all"); setNeedFilter("all"); setPage(1);
  }

  // ---- render -------------------------------------------------------------
  if (profile && !canReview) {
    return (
      <div className="module-wrap">
        <div className="card">You do not have permission to review job cards.</div>
      </div>
    );
  }

  const selected = selectedId ? rows.find(r => r.id === selectedId) ?? null : null;

  // Detail view -------------------------------------------------------------
  if (selectedId) {
    const showCalc = selected ? selected.kind === "calc" : false;
    return (
      <div className="module-wrap">
        <button type="button" className="back-link" onClick={() => openCard(null)}
          style={{ background: "none", border: "none", cursor: "pointer", padding: 0, marginBottom: 12 }}>
          ← All job cards
        </button>
        {loading ? (
          <div className="card"><div className="empty">Loading...</div></div>
        ) : !selected ? (
          <div className="card">
            This job card was not found in the list for this factory.
            <div style={{ marginTop: 10 }}>
              <button type="button" className="btn btn-ghost" onClick={() => openCard(null)}>Back to the list</button>
            </div>
          </div>
        ) : showCalc ? (
          <PhaseBCalcReview key={selected.id} cardId={selected.id}
            onBack={() => openCard(null)} onOpenCard={openCard} onChanged={load} />
        ) : (
          <JobCardApprovalPanel key={selected.id} row={selected}
            onBack={() => openCard(null)} onDone={load} />
        )}
      </div>
    );
  }

  // List view ---------------------------------------------------------------
  return (
    <div className="module-wrap">
      <div className="module-header">
        <div className="title">🧪 Job Card Review</div>
        <div className="sub">{activeFactory?.name} · Cards that need the chemist</div>
      </div>

      <Link href="/lab-qc" className="back-link">← Lab QC</Link>

      {/* Tabs */}
      <div role="tablist" aria-label="Job card review" style={{ display: "flex", gap: 8, margin: "12px 0" }}>
        {([
          ["todo", "To do", todo.length],
          ["done", "Done", done.length],
        ] as [Tab, string, number][]).map(([t, label, n]) => {
          const on = tab === t;
          return (
            <button key={t} type="button" role="tab" aria-selected={on} onClick={() => switchTab(t)}
              style={{
                padding: "9px 20px", borderRadius: 10, fontSize: 14, fontWeight: 700, cursor: "pointer",
                border: on ? "2px solid var(--clay)" : "1.5px solid var(--line)",
                background: on ? "var(--clay)" : "#fff", color: on ? "#fff" : "var(--ink)",
              }}>
              {label}{" "}
              <span style={{
                fontSize: 12, padding: "1px 8px", borderRadius: 10, marginLeft: 4,
                background: on ? "rgba(255,255,255,0.25)" : "#eee", color: on ? "#fff" : "var(--ink-soft)",
              }}>{n}</span>
            </button>
          );
        })}
      </div>

      <div className="card">
        {/* Quick filter chips (To do only) */}
        {tab === "todo" && todo.length > 0 && (
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
            {([
              ["all", "All", todo.length],
              ["calc", "Calculate Phase B", needCounts.calc],
              ["approveA", "Approve Phase A", needCounts.approveA],
              ["approveB", "Approve Phase B", needCounts.approveB],
            ] as [NeedFilter, string, number][]).filter(([k, , n]) => k === "all" || n > 0).map(([k, label, n]) => {
              const on = needFilter === k;
              return (
                <button key={k} type="button" aria-pressed={on}
                  onClick={() => { setNeedFilter(k); setPage(1); }}
                  style={{
                    padding: "5px 12px", borderRadius: 16, fontSize: 12, fontWeight: 600, cursor: "pointer",
                    border: on ? "1.5px solid #1565c0" : "1px solid var(--line)",
                    background: on ? "#e3f2fd" : "#fff", color: on ? "#1565c0" : "var(--ink)",
                  }}>
                  {label} ({n})
                </button>
              );
            })}
          </div>
        )}

        {/* Search + filters */}
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center", marginBottom: 12 }}>
          <input type="search" value={search} placeholder="Search lot, product or operator"
            aria-label="Search job cards"
            onChange={e => { setSearch(e.target.value); setPage(1); }}
            style={{ flex: "1 1 220px", minWidth: 200 }} />
          {productOptions.length > 1 && (
            <select aria-label="Filter by product" value={productFilter}
              onChange={e => { setProductFilter(e.target.value); setPage(1); }}>
              <option value="all">All products</option>
              {productOptions.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
            </select>
          )}
          {tab === "done" && statusOptions.length > 1 && (
            <select aria-label="Filter by status" value={statusFilter}
              onChange={e => { setStatusFilter(e.target.value); setPage(1); }}>
              <option value="all">All statuses</option>
              {statusOptions.map(s => <option key={s} value={s}>{statusLabel(s)}</option>)}
            </select>
          )}
          {filtersActive && (
            <button type="button" className="btn btn-ghost" onClick={clearFilters}>Clear filters</button>
          )}
        </div>

        {loadError && <div role="alert" style={{ color: "#b71c1c", marginBottom: 10 }}>{loadError}</div>}

        {loading ? (
          <div className="empty">Loading job cards...</div>
        ) : filtered.length === 0 ? (
          <div className="field-hint" style={{ padding: "18px 4px" }}>
            {filtersActive
              ? "No job cards match these filters."
              : tab === "todo"
                ? "All caught up. No job cards are waiting for you."
                : "No reviewed job cards yet."}
          </div>
        ) : (
          <>
            <div style={{ overflowX: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse" }}>
                <thead>
                  <tr>
                    <th style={thS}>Product</th>
                    <th style={thS}>Lot</th>
                    <th style={thS}>Date</th>
                    <th style={{ ...thS, textAlign: "right" }}>Phase A (kg)</th>
                    <th style={thS}>Operator</th>
                    <th style={thS}>{tab === "todo" ? "What to do" : "Status"}</th>
                    {tab === "todo" && <th style={thS}>Waiting</th>}
                    <th style={thS} aria-label="Action" />
                  </tr>
                </thead>
                <tbody>
                  {pageRows.map(r => {
                    const col = statusColors(r.status);
                    return (
                      <tr key={r.id} style={{ borderBottom: "1px solid var(--line)" }}>
                        <td style={{ ...tdS, fontWeight: 600 }}>{r.product_name}</td>
                        <td style={{ ...tdS, fontWeight: 700 }}>{r.lot_no}</td>
                        <td style={{ ...tdS, whiteSpace: "nowrap" }}>{fmtDate(r.job_date)}</td>
                        <td style={{ ...tdS, textAlign: "right" }}>{fmtKg(r.phase_a_kg)}</td>
                        <td style={tdS}>{r.operator_name ?? "—"}</td>
                        <td style={tdS}>
                          {tab === "todo" && r.need ? (
                            <span style={{ fontWeight: 600 }}>{NEED_LABEL[r.need]}</span>
                          ) : (
                            <span style={{
                              fontSize: 11, fontWeight: 700, padding: "2px 8px", borderRadius: 10,
                              background: col.bg, color: col.fg, whiteSpace: "nowrap",
                            }}>{statusLabel(r.status)}</span>
                          )}
                        </td>
                        {tab === "todo" && (
                          <td style={{ ...tdS, whiteSpace: "nowrap", color: "var(--ink-soft)" }}>{waiting(r.updated_at)}</td>
                        )}
                        <td style={{ ...tdS, textAlign: "right", whiteSpace: "nowrap" }}>
                          {r.need ? (
                            <button type="button" className="btn btn-primary" onClick={() => openCard(r.id)}>
                              {NEED_BUTTON[r.need]}
                            </button>
                          ) : r.canRecalc ? (
                            <button type="button" className="btn btn-secondary" onClick={() => openCard(r.id)}>
                              Recalculate
                            </button>
                          ) : (
                            <span style={{ color: "var(--ink-soft)", fontSize: 12 }}>—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Paging */}
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center",
              gap: 10, flexWrap: "wrap", marginTop: 12, fontSize: 13 }}>
              <span style={{ color: "var(--ink-soft)" }}>
                Showing {(curPage - 1) * PAGE_SIZE + 1}-{Math.min(curPage * PAGE_SIZE, filtered.length)} of {filtered.length}
              </span>
              {pages > 1 && (
                <span style={{ display: "flex", gap: 8, alignItems: "center" }}>
                  <button type="button" className="btn btn-ghost" disabled={curPage <= 1}
                    onClick={() => setPage(curPage - 1)}>← Previous</button>
                  <span>Page {curPage} of {pages}</span>
                  <button type="button" className="btn btn-ghost" disabled={curPage >= pages}
                    onClick={() => setPage(curPage + 1)}>Next →</button>
                </span>
              )}
            </div>
          </>
        )}
      </div>

      {tab === "done" && !loading && done.length > 0 && (
        <div className="field-hint" style={{ marginTop: 8 }}>
          Sulphur SC and Zinc SC cards stay open for &quot;Recalculate&quot; until the operator starts Phase B.
          {rows.length >= 500 ? " Showing the 500 most recently updated cards." : ""}
        </div>
      )}
    </div>
  );
}
