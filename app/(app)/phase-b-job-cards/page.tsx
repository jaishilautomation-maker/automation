"use client";

// =============================================================================
// Phase B Job Cards — A-20 Operator Section
//
// Shows all production job cards where Phase A has been approved by the
// chemist and the card is now ready for the operator to complete Phase B.
//
// Statuses shown here:
//   phase_a_approved  — chemist approved Phase A; operator can start Phase B
//   phase_b_rejected  — chemist rejected Phase B; operator must correct & resubmit
//   phase_b_pending   — operator submitted Phase B; awaiting chemist final approval
//
// Statuses NOT shown here:
//   draft / phase_a_pending / phase_a_rejected  → still in Production Job Card
//   completed                                   → workflow finished
//
// Opening a card routes into the same dedicated form components used by
// Production Job Card, in edit mode — no duplicate data, same lot number.
// =============================================================================

import { useEffect, useState, useCallback } from "react";
import { createClient } from "@/lib/supabase-browser";
import { useAuth } from "@/lib/auth-context";
import { useModule } from "@/lib/module-context";
import { LanguageContext } from "@/lib/job-card-lang-context";
import { type JobCardStatus } from "@/lib/job-card-workflow";
import type { Product, ProductionJobCard } from "@/lib/types";
import UplJobCardForm       from "../production-job-card/UplJobCardForm";
import SulphurScJobCardForm from "../production-job-card/SulphurScJobCardForm";
import NutrizinJobCardForm  from "../production-job-card/NutrizinJobCardForm";
import InstacalJobCardForm  from "../production-job-card/InstacalJobCardForm";
import KgumJobCardForm      from "../production-job-card/KgumJobCardForm";
import InstaborJobCardForm  from "../production-job-card/InstaborJobCardForm";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const PRODUCT_SECTION_TITLE: Record<string, string> = {
  SULPHUR_SC_UPL: "Sulphur SC UPL Grade",
  SULPHUR_SC:     "Sulphur SC 55.16% (Gain/Instasul)",
  NUTRIZIN:       "Zinc Oxide 39.5% SC (Nutrizin)",
  INSTACAL:       "InstaCal 160",
  K_GUM:          "Kelzan Plus 1.4% Solution",
  INSTABORE:      "InstaBor 150",
};

const PRODUCT_SECTION_TITLE_HI: Record<string, string> = {
  SULPHUR_SC_UPL: "सल्फर SC UPL ग्रेड",
  SULPHUR_SC:     "सल्फर SC (55.16%) (GAIN / INSTASUL)",
  NUTRIZIN:       "जिंक ऑक्साइड 39.5% SC (NUTRIZIN)",
  INSTACAL:       "InstaCal 160",
  K_GUM:          "केल्ज़न प्लस 1.4% सोल्यूशन",
  INSTABORE:      "InstaBor 150",
};

const PRODUCT_COLOR: Record<string, string> = {
  SULPHUR_SC_UPL: "#b5451b",
  SULPHUR_SC:     "#b5451b",
  NUTRIZIN:       "#1565c0",
  INSTACAL:       "#2e7d32",
  K_GUM:          "#6a1b9a",
  INSTABORE:      "#0277bd",
};

// The statuses that belong in this Phase B list.
// Covers BOTH workflows:
//   Approval flow  (UPL, InstaCal, K-Gum, InstaBor):
//     phase_a_approved   → operator can enter Phase B
//     phase_b_rejected   → operator corrects Phase B
//     phase_b_pending    → awaiting chemist final (read-only)
//   Calc flow  (SULPHUR_SC, NUTRIZIN):
//     phase_b_ready             → chemist has calculated Phase B; operator can start
//     rejected_limit_exceeded   → limit exceeded; operator must add remark
//     phase_b_started           → operator has started Phase B (editable, not yet submitted)
const PHASE_B_STATUSES: string[] = [
  // approval-flow
  "phase_a_approved",
  "phase_b_rejected",
  "phase_b_pending",
  // calc-flow
  "phase_b_ready",
  "rejected_limit_exceeded",
  "phase_b_started",
];

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function fmtDate(iso: string) {
  if (!iso) return "—";
  const [y, m, d] = iso.split("-");
  return `${d}/${m}/${y}`;
}

// ---------------------------------------------------------------------------
// Extended card row type (includes operator_name from migration 012)
// ---------------------------------------------------------------------------

interface PhaseBCard extends ProductionJobCard {
  operator_name: string | null;
  products: { id: string; name: string; code: string } | null;
}

// ---------------------------------------------------------------------------
// Main page
// ---------------------------------------------------------------------------

export default function PhaseBJobCardsPage() {
  const { user, profile } = useAuth();
  const { activeFactory }  = useModule();
  const supabase           = createClient();

  const [cards, setCards]       = useState<PhaseBCard[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading]   = useState(true);
  const [refreshKey, setRefreshKey] = useState(0);

  // Language toggle
  const isOperator = profile?.role === "operator";
  const [lang, setLang] = useState<"en" | "hi">("en");
  const isHi = lang === "hi";

  // Active form state
  const [activeCard, setActiveCard]     = useState<PhaseBCard | null>(null);
  const [activeProduct, setActiveProduct] = useState<Product | null>(null);

  // ---------------------------------------------------------------------------
  // Load Phase B cards
  // ---------------------------------------------------------------------------
  const loadCards = useCallback(async () => {
    if (!activeFactory) return;
    setLoading(true);
    const { data, error } = await supabase
      .from("production_job_cards")
      .select("*, products(id, name, code)")
      .eq("factory_id", activeFactory.id)
      .in("status", PHASE_B_STATUSES)
      .order("updated_at", { ascending: false });

    if (!error) setCards((data ?? []) as unknown as PhaseBCard[]);
    setLoading(false);
  }, [supabase, activeFactory]);

  useEffect(() => { loadCards(); }, [loadCards, refreshKey]);

  // Also load products list for routing
  useEffect(() => {
    supabase
      .from("products")
      .select("*")
      .in("code", Object.keys(PRODUCT_SECTION_TITLE))
      .eq("is_active", true)
      .then(({ data }) => setProducts((data ?? []) as Product[]));
  }, [supabase]);

  // ---------------------------------------------------------------------------
  // Open a card in its dedicated form (edit mode)
  // ---------------------------------------------------------------------------
  const openCard = (card: PhaseBCard) => {
    if (!card.products) return;
    const prod = products.find(p => p.code === card.products!.code)
      ?? (card.products as unknown as Product);
    setActiveCard(card);
    setActiveProduct(prod);
  };

  const handleDone = () => {
    setActiveCard(null);
    setActiveProduct(null);
    setRefreshKey(k => k + 1);
  };

  // ---------------------------------------------------------------------------
  // Form view — open the matching dedicated form in edit mode
  // ---------------------------------------------------------------------------
  if (activeCard && activeProduct && user && activeFactory) {
    const sharedProps = {
      product:    activeProduct,
      factoryId:  activeFactory.id,
      userId:     user.id,
      editCardId: activeCard.id,
      onDone:     handleDone,
    };

    const formNode = (() => {
      switch (activeProduct.code) {
        case "SULPHUR_SC_UPL": return <UplJobCardForm       {...sharedProps} />;
        case "SULPHUR_SC":     return <SulphurScJobCardForm {...sharedProps} />;
        case "NUTRIZIN":       return <NutrizinJobCardForm  {...sharedProps} />;
        case "INSTACAL":       return <InstacalJobCardForm  {...sharedProps} />;
        case "K_GUM":          return <KgumJobCardForm      {...sharedProps} />;
        case "INSTABORE":      return <InstaborJobCardForm  {...sharedProps} />;
        default:               return null;
      }
    })();

    if (!formNode) {
      return (
        <div className="card">
          <button type="button" className="back-link" onClick={handleDone}>
            {isHi ? "← वापस जाएं" : "← Back"}
          </button>
          <div className="empty">Form not available for this product.</div>
        </div>
      );
    }

    return (
      <LanguageContext.Provider value={lang}>
        {formNode}
      </LanguageContext.Provider>
    );
  }

  // ---------------------------------------------------------------------------
  // Landing — list of Phase B cards
  // ---------------------------------------------------------------------------

  // Split cards into groups.
  // Actionable = operator can open and work on Phase B right now.
  // Awaiting   = submitted to chemist, read-only until chemist acts.
  const actionable = cards.filter(c =>
    c.status === "phase_a_approved" ||    // approval-flow: approved, not yet submitted
    c.status === "phase_b_rejected" ||    // approval-flow: rejected, needs correction
    c.status === "phase_b_ready"    ||    // calc-flow: chemist calculated, operator not started
    c.status === "phase_b_started"  ||    // calc-flow: operator started Phase B
    c.status === "rejected_limit_exceeded" // calc-flow: limit exceeded, needs remark
  );
  const awaitingChemist = cards.filter(c =>
    c.status === "phase_b_pending"        // approval-flow only: submitted, awaiting final
  );

  return (
    <div>
      {/* ── Header ──────────────────────────────────────────────────────── */}
      <div style={{
        display: "flex", alignItems: "flex-start", justifyContent: "space-between",
        flexWrap: "wrap", gap: 8, marginBottom: 16,
      }}>
        <div>
          <h2 style={{ margin: 0, fontSize: 18, fontWeight: 800, color: "#1565c0" }}>
            {isHi ? "फेज़ B जॉब कार्ड" : "Phase B Job Cards"}
          </h2>
          <div className="field-hint" style={{ marginTop: 3 }}>
            {activeFactory?.name ?? "A-20"} ·{" "}
            {isHi
              ? "केमिस्ट द्वारा फेज़ A अनुमोदित — फेज़ B उत्पादन के लिए तैयार"
              : "Phase A approved by chemist — ready for Phase B production"}
          </div>
        </div>

        {/* Language toggle */}
        {isOperator && (
          <button
            type="button"
            onClick={() => setLang(l => l === "en" ? "hi" : "en")}
            aria-label={isHi ? "Switch to English" : "हिन्दी में बदलें"}
            style={{
              fontSize: 12, fontWeight: 700, padding: "5px 12px", borderRadius: 14,
              border: "1px solid #1565c0", background: "#e3f2fd",
              color: "#1565c0", cursor: "pointer", whiteSpace: "nowrap",
            }}
          >
            🌐 {isHi ? "EN" : "हिन्दी"}
          </button>
        )}
      </div>

      {/* ── Summary strip ───────────────────────────────────────────────── */}
      <div style={{
        display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(130px,1fr))",
        gap: 10, marginBottom: 16,
      }}>
        {[
          { label: isHi ? "फेज़ B तैयार"       : "Ready for Phase B",    value: actionable.length,      color: "#2e7d32" },
          { label: isHi ? "केमिस्ट के पास"     : "Awaiting Chemist",     value: awaitingChemist.length, color: "#1565c0" },
          { label: isHi ? "कुल"                : "Total active",         value: cards.length,           color: "#b5451b" },
        ].map(m => (
          <div key={m.label} className="card" style={{ padding: "12px 14px", textAlign: "center" }}>
            <div style={{ fontSize: 24, fontWeight: 800, color: m.color }}>{m.value}</div>
            <div style={{ fontSize: 11, color: "var(--ink-soft)", marginTop: 2 }}>{m.label}</div>
          </div>
        ))}
      </div>

      {/* ── Loading ──────────────────────────────────────────────────────── */}
      {loading && <div className="empty">{isHi ? "लोड हो रहा है…" : "Loading…"}</div>}

      {/* ── Empty state ──────────────────────────────────────────────────── */}
      {!loading && cards.length === 0 && (
        <div className="card" style={{ textAlign: "center", padding: "32px 20px" }}>
          <div style={{ fontSize: 36, marginBottom: 10 }}>✅</div>
          <div style={{ fontWeight: 700, fontSize: 15, marginBottom: 6 }}>
            {isHi ? "कोई फेज़ B जॉब कार्ड नहीं" : "No Phase B job cards at this time"}
          </div>
          <div className="field-hint">
            {isHi
              ? "जब केमिस्ट फेज़ A अनुमोदित करेगा, वे जॉब कार्ड यहाँ दिखेंगे।"
              : "Job cards will appear here once the chemist approves Phase A."}
          </div>
        </div>
      )}

      {/* ── Actionable cards (phase_a_approved or phase_b_rejected) ──────── */}
      {!loading && actionable.length > 0 && (
        <>
          <div style={{ fontWeight: 700, fontSize: 13, color: "var(--ink-soft)",
            textTransform: "uppercase", letterSpacing: "0.5px", marginBottom: 8 }}>
            {isHi ? "▶ फेज़ B भरें" : "▶ Enter Phase B"}
          </div>

          <div style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fill, minmax(300px,1fr))",
            gap: 12, marginBottom: 20,
          }}>
            {actionable.map(card => <PhaseBCard
              key={card.id}
              card={card}
              lang={lang}
              onOpen={() => openCard(card)}
            />)}
          </div>
        </>
      )}

      {/* ── Pending chemist approval (phase_b_pending) ───────────────────── */}
      {!loading && awaitingChemist.length > 0 && (
        <>
          <div style={{ fontWeight: 700, fontSize: 13, color: "var(--ink-soft)",
            textTransform: "uppercase", letterSpacing: "0.5px", marginBottom: 8 }}>
            {isHi ? "⏳ केमिस्ट अनुमोदन प्रतीक्षित" : "⏳ Awaiting Chemist Final Approval"}
          </div>

          <div style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fill, minmax(300px,1fr))",
            gap: 12, marginBottom: 20,
          }}>
            {awaitingChemist.map(card => <PhaseBCard
              key={card.id}
              card={card}
              lang={lang}
              onOpen={undefined}   // read-only while pending
            />)}
          </div>
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// PhaseBCard tile
// ---------------------------------------------------------------------------

interface PhaseBCardProps {
  card: PhaseBCard;
  lang: "en" | "hi";
  onOpen: (() => void) | undefined;
}

function PhaseBCard({ card, lang, onOpen }: PhaseBCardProps) {
  const isHi = lang === "hi";
  const status  = card.status;
  const code    = card.products?.code ?? "";
  const title   = isHi
    ? (PRODUCT_SECTION_TITLE_HI[code] ?? card.products?.name ?? "—")
    : (PRODUCT_SECTION_TITLE[code]    ?? card.products?.name ?? "—");
  const color   = PRODUCT_COLOR[code] ?? "#1565c0";

  // Status badge — covers both workflows via phase-workflow.ts combined labels
  const { statusColors, statusLabel } = (() => {
    // inline helpers to avoid extra imports
    const LABEL: Record<string, string> = {
      phase_a_approved:         "Phase A Approved",
      phase_b_rejected:         "Phase B Rejected",
      phase_b_pending:          "Pending Chemist Approval – Phase B",
      phase_b_ready:            "Phase B Ready",
      phase_b_started:          "Phase B In Progress",
      rejected_limit_exceeded:  "Limit Exceeded",
    };
    const LABEL_HI: Record<string, string> = {
      phase_a_approved:         "फेज़ A अनुमोदित",
      phase_b_rejected:         "फेज़ B अस्वीकृत",
      phase_b_pending:          "केमिस्ट अनुमोदन प्रतीक्षित – फेज़ B",
      phase_b_ready:            "फेज़ B तैयार",
      phase_b_started:          "फेज़ B जारी है",
      rejected_limit_exceeded:  "सीमा अधिकतम",
    };
    const BG: Record<string, string> = {
      phase_a_approved:        "#e8f5e9",
      phase_b_rejected:        "#fce4ec",
      phase_b_pending:         "#e3f2fd",
      phase_b_ready:           "#e8f5e9",
      phase_b_started:         "#fff3e0",
      rejected_limit_exceeded: "#fdecea",
    };
    const FG: Record<string, string> = {
      phase_a_approved:        "#2e7d32",
      phase_b_rejected:        "#c62828",
      phase_b_pending:         "#1565c0",
      phase_b_ready:           "#2e7d32",
      phase_b_started:         "#e65100",
      rejected_limit_exceeded: "#b71c1c",
    };
    return {
      statusColors: { bg: BG[status] ?? "#f5f5f5", fg: FG[status] ?? "#666" },
      statusLabel:  isHi ? (LABEL_HI[status] ?? status) : (LABEL[status] ?? status),
    };
  })();

  const isRejected      = status === "phase_b_rejected";
  const isPending       = status === "phase_b_pending";
  const isLimitExceeded = status === "rejected_limit_exceeded";
  const isActionable    = !isPending;

  // Rejection remarks: approval-flow uses chemist_remarks_phase_b
  const rejectionRemarks = card.chemist_remarks_phase_b;

  return (
    <div style={{
      border: `2px solid ${isRejected || isLimitExceeded ? "#c62828" : isActionable ? color : "#90caf9"}`,
      borderRadius: 12, padding: "16px 18px", background: "#fff",
      position: "relative", opacity: isPending ? 0.85 : 1,
    }}>
      {/* Top colour bar */}
      <div style={{
        position: "absolute", top: 0, left: 0, right: 0, height: 4,
        borderRadius: "10px 10px 0 0",
        background: isRejected || isLimitExceeded ? "#c62828" : isActionable ? color : "#90caf9",
      }} />

      {/* Product name */}
      <div style={{ fontSize: 13, fontWeight: 700,
        color: isRejected || isLimitExceeded ? "#c62828" : color,
        lineHeight: 1.4, marginTop: 4, marginBottom: 8 }}>
        {title}
      </div>

      {/* Lot + date + batch */}
      <div style={{ fontSize: 12, color: "var(--ink-soft)", marginBottom: 6 }}>
        <span style={{ fontWeight: 700, color: "var(--ink)", fontFamily: "monospace" }}>
          {card.lot_no || "—"}
        </span>
        {" · "}{fmtDate(card.job_date)}
        {" · "}{card.batch_size_kg} kg
        {card.operator_name ? ` · ${card.operator_name}` : ""}
      </div>

      {/* Status badge */}
      <span style={{
        display: "inline-block", fontSize: 11, fontWeight: 700,
        padding: "3px 10px", borderRadius: 10, marginBottom: 10,
        background: statusColors.bg, color: statusColors.fg,
        border: `1px solid ${statusColors.fg}30`,
      }}>
        {statusLabel}
      </span>

      {/* Rejection remarks (approval-flow Phase B rejection) */}
      {isRejected && rejectionRemarks && (
        <div style={{
          marginBottom: 10, padding: "8px 12px", borderRadius: 8,
          background: "#fce4ec", border: "1px solid #e57373", fontSize: 12,
        }}>
          <span style={{ fontWeight: 700, color: "#c62828" }}>
            {isHi ? "केमिस्ट टिप्पणी: " : "Chemist Remarks: "}
          </span>
          {rejectionRemarks}
        </div>
      )}

      {/* Limit exceeded note (calc-flow) */}
      {isLimitExceeded && (
        <div style={{
          marginBottom: 10, padding: "8px 12px", borderRadius: 8,
          background: "#fdecea", border: "1px solid #ef9a9a", fontSize: 12,
          color: "#b71c1c",
        }}>
          {isHi
            ? "सक्रिय सामग्री की सीमा अधिक हुई। कार्ड खोलें और आगे बढ़ें।"
            : "Active ingredient limit exceeded. Open the card to proceed."}
        </div>
      )}

      {/* Action button */}
      {isActionable && onOpen ? (
        <button
          type="button"
          onClick={onOpen}
          style={{
            width: "100%", padding: "8px 14px",
            background: isRejected || isLimitExceeded ? "#c62828" : color,
            color: "#fff", border: "none", borderRadius: 8,
            fontSize: 13, fontWeight: 700, cursor: "pointer",
          }}
        >
          {isRejected
            ? (isHi ? "✏️ फेज़ B सुधारें"   : "✏️ Correct Phase B")
            : (isHi ? "▶ फेज़ B जारी रखें"  : "▶ Continue Phase B")}
        </button>
      ) : (
        <div style={{
          padding: "8px 14px", borderRadius: 8, textAlign: "center",
          background: "#e3f2fd", color: "#1565c0", fontSize: 12, fontWeight: 600,
        }}>
          {isHi ? "⏳ केमिस्ट की प्रतीक्षा है" : "⏳ Awaiting chemist review"}
        </div>
      )}
    </div>
  );
}
