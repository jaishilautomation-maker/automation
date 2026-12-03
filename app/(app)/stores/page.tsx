"use client";

// =============================================================================
// Stores Module -- JSCI A-20/1 (all English)
// Tabs: Oil Issue | Raw Material | Stock Ledger | Issue Slip | PRN | Dispatch
// NOTE: All display strings use plain ASCII only (no em-dash, minus sign,
//    ellipsis or other multi-byte Unicode) to prevent Turbopack parse errors.
// =============================================================================

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { useFormDraft, draftKey } from "@/lib/use-form-draft";
import {
 fetchCurrentStock,
 isStockMovementRow,
 rowNetMovement,
} from "@/lib/stores/stock-balance";
import { createClient } from "@/lib/supabase-browser";
import DateField, { isoToDisplay } from "@/components/DateField";
import NumericInput from '@/components/NumericInput';
import { useAuth } from "@/lib/auth-context";
import { useToast } from "@/lib/toast-context";
import { groupByJobNumber, type PulveriserJobCard } from "@/lib/types";
import { notifyEvent } from "@/lib/notifications/notify-client";
import { buildStoresEmail } from "@/lib/notifications/pulveriser-emails";
import {
 buildRawMaterialEmail,
 buildReceivedEmail,
 buildSuppliedEmail,
 buildDailyProductionEmail,
 buildDailyDispatchEmail,
 buildPackingMaterialEmail,
 buildFinishedGoodsEmail,
 buildBallMillEmail,
 buildBatchWiseEmail,
 buildOilConsumptionEmail,
 buildIssueSlipEmail,
 buildPrnEmail,
 buildDispatchEmail,
} from "@/lib/notifications/stores-emails";
import type {
 StoresStockItem,
 StoresStockLedger,
 PurchaseRequisition,
 StockItemCategory,
 PrnStatus,
} from "@/lib/types";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const PLANT_OPTIONS = ["A20/1", "A20", "NSK", "SNP"] as const;

const PRN_STATUS_LABEL: Record<PrnStatus, string> = {
 draft:    "Draft",
 submitted:  "Submitted",
 approved:   "Approved",
 ordered:   "Ordered",
 partial:   "Partial",
 fulfilled:  "Fulfilled",
 cancelled:  "Cancelled",
 auto_flagged: "Auto-flagged",
};

const OPEN_PRN_STATUSES: PrnStatus[] = [
 "draft","submitted","approved","ordered","partial","auto_flagged",
];

const CATEGORY_LABEL: Record<StockItemCategory, string> = {
 raw_material:    "Raw Material (RM)",
 finished_good:   "Finished Good (FG)",
 packaging_material: "Packing Material (PM)",
};

type Tab = "job_cards" | "received" | "supplied" | "daily_prod" | "daily_dispatch" | "packing_material" | "finished_goods" | "ball_mill" | "batch_wise" | "oil_consumption" | "approval" | "ledger" | "issue" | "prn" | "dispatch";

// One-click "Create Issue Slip" carries this context from a Job Card into the
// Issue Slip tab so the form opens pre-filled (no re-typing). matchItemName is
// used to auto-select the matching stock item (e.g. an oil item by name).
interface SlipPrefill {
 matchItemName: string | null;  // stock item name to try to auto-select
 qtyRequired: number | null;    // oil required (kg) from the job card
 usedFor: string;               // e.g. "Job JB-0451 / Ceat 108 / Batch B-1024"
 remark: string;
 plannedProduction: number | null; // planned production (kg) from the job card
}

// ---------------------------------------------------------------------------
// Helpers -- plain ASCII only
// ---------------------------------------------------------------------------
function fmt(n: number | null | undefined, dec = 3): string {
 if (n == null) return "N/A";
 return n.toFixed(dec);
}
function fmtDate(iso: string | null | undefined): string {
 if (!iso) return "N/A";
 const parts = iso.slice(0, 10).split("-");
 return parts[2] + "/" + parts[1] + "/" + parts[0];
}
function today(): string {
 return new Date().toISOString().slice(0, 10);
}
function nilText(s: string | null | undefined): string {
 return (s && s.trim()) ? s.trim() : "N/A";
}
// Return the correct display unit for a stock item.
// Packing materials are counted in Nos. regardless of what the DB row says.
// Raw materials stay as-is (always 'kg').
function displayUnit(unit: string, category?: string): string {
 if (category === "packaging_material") return "nos";
 return unit || "kg";
}

// Parse the bag weight (kg) embedded in a packing material item name.
// Looks for a number immediately before "KG" or "kg" in the name.
// Examples: "CEAT R5299 25 KG" -> 25, "JKI-108 50 KG" -> 50,
//           "JUMBO BAGS 500 KG" -> 500, "Plain Bags EXPORT 25 kg for Export" -> 25
// Returns null if no weight is found (e.g. THREAD CONE, WOODEN PALLETS).
function parseBagWeight(itemName: string): number | null {
 const match = itemName.match(/(\d+(?:\.\d+)?)\s*kg/i);
 if (!match) return null;
 const w = Number(match[1]);
 return w > 0 ? w : null;
}

// Parse a quantity from a free-text weight/count string like "2034.000",
// "2034 Nos", "500 kg", "1200". Returns null if unparseable or zero.
function parseQty(s: string): number | null {
 if (!s || !s.trim()) return null;
 const match = s.trim().match(/^(\d+(?:\.\d+)?)/);
 if (!match) return null;
 const n = Number(match[1]);
 return Number.isFinite(n) && n > 0 ? n : null;
}

// Maps RECEIVED_CODES / SUPPLIED_CODES values to stores_stock_items.item_name
// patterns. Used to look up the matching item in the DB for ledger stock updates.
// Match is done case-insensitively via ILIKE in the query.
const CODE_TO_ITEM_NAME_PATTERN: Record<string, string> = {
 "Ceat108 bag":            "CEAT 108",
 "M2615 bag":              "MRF M-2615",
 "Lanxess bag":            "LANXESS",
 "R5299 bag":              "CEAT R5299",
 "Apollo bag":             "APOLLO TYRE",
 "W10 bag":                "BRIDGESTONE WE-10",
 "Rubber bag":             "RUBBER MAKER",
 "JKI bag":                "JKI-108",
 "Jumbo bag":              "JUMBO BAGS",
 "old bag":                "Old Bags",
 "Export Bag":             "Plain Bags EXPORT",
 "Chem Grind Oil":         "Chem Grind Oil",
 "Gear oil 320":           "Gear Oil 320",
 "Power Oil M4150":        "Power Oil Citrine",
 "ELASTO 541 OIL":         "Elasto 541 Oil",
 "Magnesium Carbonate":    "Magnesium Carbonate",
 "Liquid Sulphur(Molten)": "Crude Sulphur",
};

// ---------------------------------------------------------------------------
// Shared stock-movement helpers (Received / Supplied / edit flows)
//
// Every save writes TWO rows: a zero-qty logbook (audit) row and a genuine
// movement row that carries the qty. The movement row is linked to its
// logbook row via reference_id, so editing an entry updates the SAME
// movement row in place instead of double-counting.
// ---------------------------------------------------------------------------

type StoresClient = ReturnType<typeof createClient>;

interface StockItemLite {
 id: string;
 factory_id: string;
 item_name: string;
 item_code: string;
 unit: string;
 category: string;
}

// Resolve the stock item a Received / Supplied entry belongs to.
// Priority: exact material_code > materials text ILIKE > code -> pattern map.
async function resolveStockItem(
 supabase: StoresClient,
 materialCodeText: string,
 materialsText: string,
 code: string,
): Promise<StockItemLite | null> {
 if (materialCodeText) {
  const { data } = await supabase
   .from("stores_stock_items")
   .select("id, factory_id, item_name, item_code, unit, category")
   .eq("is_active", true)
   .eq("item_code", materialCodeText)
   .limit(1).maybeSingle();
  if (data) return data as StockItemLite;
 }
 const pattern =
  materialsText ||
  (code ? CODE_TO_ITEM_NAME_PATTERN[code] ?? "" : "");
 if (pattern) {
  const { data } = await supabase
   .from("stores_stock_items")
   .select("id, factory_id, item_name, item_code, unit, category")
   .eq("is_active", true)
   .ilike("item_name", `%${pattern}%`)
   .limit(1).maybeSingle();
  if (data) return data as StockItemLite;
 }
 return null;
}

interface LinkedMovementRow {
 id: string;
 item_id: string;
 factory_id: string;
 qty_received: number;
 qty_issued: number;
}

// Find the genuine movement row linked to a logbook row (post-fix rows).
async function findLinkedMovementRow(
 supabase: StoresClient,
 logbookId: string,
): Promise<LinkedMovementRow | null> {
 const { data } = await supabase
  .from("stores_stock_ledger")
  .select("id, item_id, factory_id, qty_received, qty_issued")
  .eq("reference_id", logbookId)
  .in("reference_type", ["received_entry", "supplied_entry"])
  .limit(10);
 const rows = (data ?? []) as LinkedMovementRow[];
 return (
  rows.find(r => (r.qty_received ?? 0) > 0 || (r.qty_issued ?? 0) > 0) ?? null
 );
}

// Adopt a legacy (pre-fix, unlinked) movement row for an edited logbook row.
// The old code inserted the movement row a few seconds after the logbook row,
// so we look for a same-type qty row created shortly afterwards. When the
// logbook payload carries a material code / invoice no, the candidate's
// remark must match it to avoid adopting the wrong row.
async function findLegacyMovementRow(
 supabase: StoresClient,
 referenceType: "received_entry" | "supplied_entry",
 logbookCreatedAt: string,
 matchText: string,
): Promise<LinkedMovementRow | null> {
 const from = new Date(logbookCreatedAt).getTime();
 const to = from + 5 * 60 * 1000; // 5-minute window
 const { data } = await supabase
  .from("stores_stock_ledger")
  .select("id, item_id, factory_id, qty_received, qty_issued, remark, created_at")
  .eq("reference_type", referenceType)
  .is("reference_id", null)
  .gte("created_at", new Date(from).toISOString())
  .lte("created_at", new Date(to).toISOString())
  .limit(50);
 const rows = (data ?? []) as (LinkedMovementRow & { remark: string | null; created_at: string })[];
 const withQty = rows.filter(r => (r.qty_received ?? 0) > 0 || (r.qty_issued ?? 0) > 0);
 if (withQty.length === 0) return null;
 if (matchText) {
  const hit = withQty.find(r => {
   try { return (r.remark ?? "").includes(matchText); } catch { return false; }
  });
  if (hit) return hit;
 }
 return withQty[0] ?? null;
}

// ---------------------------------------------------------------------------
// Main page
// ---------------------------------------------------------------------------
export default function StoresPage() {
 const [tab, setTab] = useState<Tab>("job_cards");
 // Pending prefill for the Issue Slip tab (set by the one-click action on a
 // Job Card). Consumed + cleared by IssueSlipSection on mount.
 const [slipPrefill, setSlipPrefill] = useState<SlipPrefill | null>(null);

 // One-click: stash the job-card context and jump straight to the Issue Slip.
 const createSlipFromJobCard = (prefill: SlipPrefill) => {
  setSlipPrefill(prefill);
  setTab("issue");
 };

 const TABS: { id: Tab; label: string }[] = [
  { id: "job_cards",        label: "Job Cards" },
  { id: "received",         label: "Received" },
  { id: "supplied",         label: "Supplied" },
  { id: "daily_prod",       label: "Daily Production" },
  { id: "daily_dispatch",   label: "Daily Dispatch" },
  { id: "packing_material", label: "Packing Material" },
  { id: "finished_goods",   label: "Finished Goods" },
  { id: "ball_mill",        label: "Ball Mill" },
  { id: "batch_wise",       label: "Batch Wise" },
  { id: "oil_consumption",  label: "Oil Consumption" },
  { id: "approval",         label: "Approved / Rejected" },
  { id: "ledger",           label: "Stock Ledger" },
  { id: "issue",            label: "Issue Slip" },
  { id: "prn",              label: "PRN" },
  { id: "dispatch",         label: "Dispatch" },
 ];

 return (
  <div>
   <div style={{
    display: "flex", overflowX: "auto",
    background: "var(--panel)", borderBottom: "1px solid var(--line)",
    marginBottom: 14, position: "sticky", top: 104, zIndex: 10,
   }}>
    {TABS.map(t => (
     <button key={t.id} type="button" onClick={() => setTab(t.id)}
      style={{
       flex: "0 0 auto", minWidth: 100, padding: "11px 12px",
       border: "none", background: "none", fontSize: 13, fontWeight: 700,
       cursor: "pointer", fontFamily: "inherit",
       color: tab === t.id ? "var(--clay)" : "var(--ink-soft)",
       borderBottom: tab === t.id
        ? "3px solid var(--clay)"
        : "3px solid transparent",
      }}>
      {t.label}
     </button>
   ))}
   </div>

   {tab === "job_cards"        && <JobCardsSection onGoToTab={setTab} onCreateSlip={createSlipFromJobCard} />}
   {tab === "received"         && <ReceivedSection />}
   {tab === "supplied"         && <SuppliedSection />}
   {tab === "daily_prod"   && <DailyProductionSection />}
   {tab === "daily_dispatch"  && <DailyDispatchSection />}
   {tab === "packing_material" && <PackingMaterialSection />}
   {tab === "finished_goods"  && <FinishedGoodsSection />}
   {tab === "ball_mill"    && <BallMillSection />}
   {tab === "batch_wise"      && <BatchWiseSection />}
   {tab === "oil_consumption" && <OilConsumptionSection />}
   {tab === "approval"       && <ApprovalSection />}
   {tab === "ledger"          && <StockLedgerSection />}
   {tab === "issue"   && <IssueSlipSection prefill={slipPrefill} onPrefillConsumed={() => setSlipPrefill(null)} />}
   {tab === "prn"    && <PrnSection />}
   {tab === "dispatch"  && <DispatchSection />}
  </div>
);
}

// =============================================================================
// TAB 0 -- JOB CARDS FROM PRODUCTION
//
// Shows ALL pulveriser job cards that Production has created, grouped by status.
// Stores can see everything Production filled in without re-entering any data.
// From here Stores can:
//  1. Issue oil (jumps to Oil Issue tab with the card pre-selected)
//  2. Create a pre-filled Material Issue Slip for sulphur or oil
//  3. View finalized cards for reference
//
// Status filter: Pending Stores (action needed) | All Recent
// =============================================================================
function JobCardsSection({ onGoToTab, onCreateSlip }: {
 onGoToTab: (t: Tab) => void;
 onCreateSlip: (prefill: SlipPrefill) => void;
}) {
 const { user, profile } = useAuth();
 const { showToast } = useToast();
 const supabase = createClient();

 // -- Card list state -------------------------------------------------------
 const [cards, setCards]   = useState<PulveriserJobCard[]>([]);
 const [loading, setLoading] = useState(true);
 const [filter, setFilter]  = useState<"pending" | "all">("pending");
 const [selected, setSelected] = useState<PulveriserJobCard | null>(null);

 // -- Oil issue state (merged from OilIssueSection) -------------------------
 const [oilIssued, setOilIssued]   = useState("");
 const [storesNote, setStoresNote] = useState("");
 const [submitting, setSubmitting] = useState(false);
 const [rejectionHistory, setRejectionHistory] = useState<{
  result: string; remark: string | null; reviewed_at: string;
 }[]>([]);

 // -- Oil item selector (stock deduction) ---------------------------------
 const [oilItems, setOilItems]           = useState<StoresStockItem[]>([]);
 const [selectedOilItemId, setSelectedOilItemId] = useState("");
 const [oilItemBalance, setOilItemBalance]     = useState<number | null>(null);

 // -- Bags issued state (fetched from slip ledger for selected card) --------
 interface BagsIssuedRow {
  bagType: string;
  qtyIssued: number;
  issuedAt: string; // ISO datetime from ledger created_at
 }
 const [bagsIssued, setBagsIssued] = useState<BagsIssuedRow[]>([]);

 // Load all active oil-related items from stores_stock_items once
 const loadOilItems = useCallback(async () => {
  const { data } = await supabase
   .from("stores_stock_items")
   .select("*")
   .eq("is_active", true)
   .eq("category", "raw_material")
   .order("item_name");
  if (data) {
   // Filter to items whose names contain oil-related keywords
   const oilKeywords = ["oil", "grind", "lubric", "elasto", "sapphire", "citrine", "parthan"];
   const oils = (data as StoresStockItem[]).filter(i =>
    oilKeywords.some(k => i.item_name.toLowerCase().includes(k))
   );
   setOilItems(oils);
  }
 }, [supabase]);

 // Fetch current balance for a selected oil item
 const handleOilItemChange = async (itemId: string) => {
  setSelectedOilItemId(itemId);
  setOilItemBalance(null);
  if (!itemId) return;
  // Live balance = sum of all genuine movement rows (received/issued) for
  // this oil item -- never the closing_balance of the latest (possibly
  // zero-qty logbook) row.
  setOilItemBalance(await fetchCurrentStock(supabase, itemId));
 };

 // Open a card � load rejection history and bags-issued slips
 const openCard = async (jc: PulveriserJobCard) => {
  setSelected(jc);
  setOilIssued(jc.oil_issued_kg?.toString() ?? "");
  setStoresNote(jc.stores_incharge_note ?? "");
  setRejectionHistory([]);
  setSelectedOilItemId("");
  setOilItemBalance(null);
  setBagsIssued([]);

  const [{ data: reviews }, { data: slipRows }] = await Promise.all([
   supabase
    .from("pulveriser_job_card_reviews")
    .select("result, remark, reviewed_at")
    .eq("job_card_id", jc.id)
    .order("reviewed_at", { ascending: false }),
   supabase
    .from("stores_stock_ledger")
    .select("remark, created_at")
    .eq("reference_type", "slip")
    .order("created_at", { ascending: false })
    .limit(200),
  ]);

  if (reviews?.length) {
   setRejectionHistory(reviews as { result: string; remark: string | null; reviewed_at: string }[]);
  }

  // Filter slip rows to those linked to this job card (used_for contains the
  // job number or batch number) and that are packaging materials (nos unit or
  // bag weight present in name). Supports both the legacy single-material
  // payload and the v2 multi-material payload.
  if (slipRows?.length) {
   const jobRef = jc.job_number ? `Job ${jc.job_number}` : null;
   const batchRef = jc.material_code ? jc.material_code : null;
   const rows: BagsIssuedRow[] = [];
   for (const row of slipRows as { remark: string | null; created_at: string }[]) {
    try {
     const p = JSON.parse(row.remark ?? "{}") as Partial<SlipPayload> & Partial<SlipPayloadV2>;
     // Collect the material entries from this slip row (v2 list, or the
     // legacy single top-level material).
     const entries: {
      material_description: string; unit: string; qty_issued: number;
     }[] = Array.isArray((p as Partial<SlipPayloadV2>).materials)
      ? ((p as Partial<SlipPayloadV2>).materials!.map(m => ({
         material_description: m.material_description,
         unit: m.unit,
         qty_issued: m.qty_issued,
        })))
      : ((p as Partial<SlipPayload>).material_description
        ? [{
           material_description: (p as Partial<SlipPayload>).material_description!,
           unit: (p as Partial<SlipPayload>).unit ?? "kg",
           qty_issued: (p as Partial<SlipPayload>).qty_issued ?? 0,
          }]
        : []);
     if (entries.length === 0) continue;
     // Match to this job card
     const usedFor = (p as Partial<SlipPayloadV2>).used_for
      ?? (p as Partial<SlipPayload>).used_for
      ?? "";
     const matched =
      (jobRef && usedFor.includes(jobRef)) ||
      (batchRef && usedFor.includes(batchRef));
     if (!matched) continue;
     for (const e of entries) {
      if (!e.material_description || !e.qty_issued) continue;
      // Only packaging material slips (unit is nos, or bag weight in name)
      const isPacking =
       e.unit === "nos" ||
       e.unit === "bags" ||
       parseBagWeight(e.material_description) != null;
      if (!isPacking) continue;
      rows.push({
       bagType: e.material_description,
       qtyIssued: e.qty_issued,
       issuedAt: row.created_at,
      });
     }
    } catch { /* skip malformed */ }
   }
   setBagsIssued(rows);
  }
 };

 const loadCards = useCallback(async () => {
  setLoading(true);
  let q = supabase
   .from("pulveriser_job_cards")
   .select("*")
   .order("created_at", { ascending: false })
   .limit(100);
  if (filter === "pending") q = q.eq("status", "pending_stores");
  const { data, error } = await q;
  if (error) showToast("Could not load job cards: " + error.message, true);
  else setCards((data ?? []) as PulveriserJobCard[]);
  setLoading(false);
 }, [supabase, showToast, filter]);

 useEffect(() => { loadCards(); loadOilItems(); }, [loadCards, loadOilItems]);

 const closeCard = () => {
  setSelected(null);
  setOilIssued("");
  setStoresNote("");
  setRejectionHistory([]);
  setSelectedOilItemId("");
  setOilItemBalance(null);
  setBagsIssued([]);
 };

 // Issue oil � the core action
 const handleIssue = async () => {
  if (!selected || !user) return;
  const n = Number(oilIssued);
  if (!Number.isFinite(n) || n < 0) {
   showToast("Enter a valid oil quantity (0 or more).", true); return;
  }
  setSubmitting(true);
  try {
   // Fresh stock check BEFORE the card is updated: issue must not exceed
   // the live available oil stock (sum of all genuine movements).
   if (selectedOilItemId && n > 0) {
    const liveBal = await fetchCurrentStock(supabase, selectedOilItemId);
    if (liveBal < n) {
     showToast(
      "Insufficient oil stock: available " + liveBal.toFixed(3) +
      " kg, requested " + n + " kg. Issue blocked.", true);
     setOilItemBalance(liveBal);
     return;
    }
   }

   const { data, error } = await supabase
    .from("pulveriser_job_cards")
    .update({
     oil_issued_kg:        n,
     oil_issued_by:        user.id,
     oil_issued_at:        new Date().toISOString(),
     stores_incharge_note: storesNote.trim() || null,
     status:               "pending",
    })
    .eq("id", selected.id)
    .select("id");
   if (error) { showToast("Save failed: " + error.message, true); return; }
   if (!data?.length) {
    showToast("Save blocked -- check factory access or card status.", true); return;
   }

   // Deduct issued oil from stock ledger (only if oil item selected AND qty > 0)
   if (selectedOilItemId && n > 0) {
    const selectedOilItem = oilItems.find(i => i.id === selectedOilItemId);
    const prevBal = await fetchCurrentStock(supabase, selectedOilItemId);
    const newBal  = prevBal - n;
    await supabase.from("stores_stock_ledger").insert({
     item_id:            selectedOilItemId,
     factory_id:         selectedOilItem?.factory_id ?? selected.factory_id,
     transaction_date:   new Date().toISOString().slice(0, 10),
     transaction_source: "manual",
     qty_received:       0,
     qty_issued:         n,
     dispatch_qty:       0,
     closing_balance:    newBal,
     reference_type:     "oil_issue",
     remark:             JSON.stringify({
      source:    "Oil Issue � Job Card",
      job_number: selected.job_number ?? selected.id,
      party_code: selected.party_code ?? null,
      remark:    storesNote.trim() || null,
     }),
     entered_by: user.id,
    });
   }

   const nowISO = new Date().toISOString();
   const selectedOilItem = oilItems.find(i => i.id === selectedOilItemId);
   const { subject, html } = buildStoresEmail({
    jobNumber:       selected.job_number,
    materialCode:    selected.material_code,
    oilRequiredKg:   selected.oil_required_kg,
    oilIssuedKg:     n,
    submittedByName: profile?.full_name ?? "Unknown",
    submittedAt:     nowISO,
   });
   void notifyEvent({
    eventType: "pulveriser_stores", subject, html,
    factoryId: selected.factory_id, referenceId: selected.id,
    sheetData: {
     type: "job_card",
     row: {
      job_number:    selected.job_number ?? selected.id,
      party_code:    selected.party_code ?? null,
      status:        "pending",
      oil_issued_kg: n,
      stores_by:     profile?.full_name ?? null,
      stores_at:     nowISO,
     },
    },
   });
   const isRework = rejectionHistory.some(r => r.result === "not_ok");
   showToast(
    n === 0
     ? "Confirmed � no oil required. Operator can now run the batch."
     : (isRework ? "Rework oil re-issued" : "Oil issued") +
       (selectedOilItem ? " from " + selectedOilItem.item_name : "") +
       " -- operator can now run the batch."
   );
   closeCard();
   loadCards();
  } catch (e: unknown) {
   showToast("Error: " + (e instanceof Error ? e.message : String(e)), true);
  } finally { setSubmitting(false); }
 };

 const statusBadge = (status: string) => {
  const map: Record<string, { label: string; color: string; bg: string }> = {
   pending_stores:   { label: "Pending Oil Issue",  color: "var(--warn)",     bg: "var(--warn-soft)" },
   pending:          { label: "Pending Operator",   color: "var(--clay)",     bg: "var(--clay-soft)" },
   submitted_for_qc: { label: "In QC Review",       color: "#1a6b3c",         bg: "#e4efe3" },
   finalized:        { label: "Finalized",           color: "var(--ok)",       bg: "var(--ok-soft)" },
  };
  const s = map[status] ?? { label: status, color: "var(--ink-soft)", bg: "var(--line)" };
  return (
   <span style={{
    fontSize: 11, fontWeight: 700, padding: "2px 8px", borderRadius: 10,
    color: s.color, background: s.bg, whiteSpace: "nowrap",
   }}>
    {s.label}
   </span>
  );
 };

 // -- Detail / oil-issue view -----------------------------------------------
 if (selected) {
  const jc = selected;
  const isReworkCard  = rejectionHistory.some(r => r.result === "not_ok");
  const lastRejection = rejectionHistory.find(r => r.result === "not_ok");

  return (
   <>
    <button className="back-link" type="button" onClick={closeCard}>
     Back to Job Cards
    </button>

    {/* Status banner */}
    <div style={{
     padding: "12px 16px", borderRadius: 8, marginBottom: 14,
     background: jc.status === "pending_stores" ? "var(--warn-soft)" : "var(--clay-soft)",
     display: "flex", justifyContent: "space-between", alignItems: "center",
    }}>
     <div>
      <div style={{ fontWeight: 700, fontSize: 14 }}>
       Job {jc.job_number ?? jc.id.slice(0, 8)}
      </div>
      <div style={{ fontSize: 12, marginTop: 2 }}>{statusBadge(jc.status)}</div>
     </div>
    </div>

    {/* REWORK banner */}
    {isReworkCard && (
     <div style={{
      padding: "12px 16px", borderRadius: 8, marginBottom: 14,
      background: "var(--warn-soft)",
      border: "2px solid color-mix(in srgb, var(--warn) 50%, transparent)",
     }}>
      <div style={{ fontWeight: 700, fontSize: 14, color: "var(--warn)", marginBottom: 6 }}>
       ! REWORK BATCH -- Previously Rejected by Lab
      </div>
      <div style={{ fontSize: 12, color: "var(--ink)", marginBottom: 6 }}>
       This batch was sent back from Lab QC. Review the rejection reason before
       re-issuing oil. The operator will see this context on their screen.
      </div>
      {lastRejection && (
       <div style={{
        padding: "8px 12px", borderRadius: 6, background: "#fff",
        border: "1px solid color-mix(in srgb, var(--warn) 30%, transparent)",
       }}>
        <div style={{ fontSize: 11, color: "var(--ink-soft)", marginBottom: 2 }}>
         Lab rejection ({new Date(lastRejection.reviewed_at).toLocaleString("en-IN")}):
        </div>
        <div style={{ fontSize: 13, fontWeight: 600,
         color: lastRejection.remark ? "var(--warn)" : "var(--ink-soft)",
         fontStyle: lastRejection.remark ? "normal" : "italic" }}>
         {lastRejection.remark ?? "(No reason given by Lab)"}
        </div>
       </div>
      )}
      {rejectionHistory.length > 1 && (
       <div style={{ fontSize: 11, color: "var(--ink-soft)", marginTop: 6 }}>
        Total review cycles: {rejectionHistory.length}
        {" -- "}{rejectionHistory.filter(r => r.result === "not_ok").length} rejection(s),
        {" "}{rejectionHistory.filter(r => r.result === "ok").length} approval(s)
       </div>
      )}
     </div>
    )}

    {/* Production details */}
    <div className="card">
     <h3>Production Details</h3>
     <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr",
      gap: "6px 16px", fontSize: 13, lineHeight: 1.8 }}>
      <div><b>Machine:</b> {jc.machine_number ?? "N/A"}</div>
      <div><b>Job Number:</b> {jc.job_number ?? "N/A"}</div>
      <div><b>Date:</b> {fmtDate(jc.job_date)}</div>
      <div><b>Shift:</b> {jc.shift ?? "N/A"}</div>
      <div><b>Batch No.:</b> {jc.material_code ?? "N/A"}</div>
      <div><b>Party / CODE:</b> {jc.party_code ?? "N/A"}</div>
      <div><b>Planned Production:</b> {jc.planned_production_mt != null ? (jc.planned_production_mt * 1000) + " kg" : "N/A"}</div>
      <div>
       <b>Oil Required:</b>{" "}
       <span style={{ fontWeight: 700, color: "var(--clay)" }}>
        {jc.oil_required_kg != null ? jc.oil_required_kg + " kg" : "N/A"}
       </span>
      </div>
      <div><b>Sulphur Supplier:</b> {jc.sulphur_supplier ?? "N/A"}</div>
      <div><b>Sulphur Lot:</b> {jc.sulphur_lot_number ?? "N/A"}</div>
      <div><b>Oil Supplier:</b> {jc.oil_supplier ?? "N/A"}</div>
      <div><b>Oil Received Date:</b> {jc.oil_batch_number ? (isoToDisplay(jc.oil_batch_number) || jc.oil_batch_number) : "N/A"}</div>
      {jc.production_at && (
       <div style={{ gridColumn: "1 / -1", paddingTop: 6, borderTop: "1px solid var(--line)" }}>
        <b>Sent by Production:</b>{" "}
        {new Date(jc.production_at).toLocaleString("en-IN", {
         day: "2-digit", month: "short", year: "numeric",
         hour: "2-digit", minute: "2-digit",
        })}
       </div>
      )}
     </div>
    </div>

    {/* Operator details (if already filled) */}
    {jc.actual_production_mt != null && (
     <div className="card">
      <h3>Operator Details</h3>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr",
       gap: "6px 16px", fontSize: 13, lineHeight: 1.8 }}>
       <div><b>Actual Production:</b> {jc.actual_production_mt != null ? (jc.actual_production_mt * 1000) + " kg" : "N/A"}</div>
       <div><b>Expected Oil:</b> {jc.expected_oil_kg ?? "N/A"} kg</div>
       <div><b>Actual Oil Consumption:</b> {jc.actual_oil_consumption_kg ?? "N/A"} kg</div>
       <div><b>Oil Variance:</b> {jc.oil_variance_kg ?? "N/A"} kg</div>
      </div>
     </div>
    )}

    {/* -- Oil Issue form � shown for pending_stores cards ------------------ */}
    {jc.status === "pending_stores" && (
     <div className="card">
      <h3 style={{ color: isReworkCard ? "var(--warn)" : undefined }}>
       {isReworkCard ? "Re-Issue Oil (Rework Batch)" : "Issue Oil"}
      </h3>
      <div className="field-hint" style={{ marginBottom: 12 }}>
       Select the oil type and enter the quantity to issue.
       {jc.oil_required_kg != null && jc.oil_required_kg > 0 && (
        <span style={{ fontWeight: 700, color: "var(--clay)" }}>
         {" "}Required: {jc.oil_required_kg} kg
        </span>
       )}
       {(jc.oil_required_kg == null || jc.oil_required_kg === 0) && (
        <span style={{ fontWeight: 700, color: "var(--ok)" }}>
         {" "}No oil required for this batch � enter 0 to proceed.
        </span>
       )}
      </div>

      {/* Oil type dropdown */}
      <label>Oil Type *</label>
      {oilItems.length === 0 ? (
       <div className="field-hint" style={{ marginBottom: 8 }}>
        No oil items found in Stock Ledger. Add oil items via Stock Ledger ? Stock Items first.
       </div>
      ) : (
       <select
        value={selectedOilItemId}
        onChange={e => handleOilItemChange(e.target.value)}
        style={{ marginBottom: 4 }}>
        <option value="">-- Select oil type (optional) --</option>
        {oilItems.map(item => (
         <option key={item.id} value={item.id}>
          {item.item_name} ({item.item_code})
         </option>
        ))}
       </select>
      )}

      {/* Current stock balance for selected oil */}
      {selectedOilItemId && (
       <div style={{
        marginBottom: 12, padding: "8px 12px", borderRadius: 6,
        background: oilItemBalance != null && Number(oilIssued) > (oilItemBalance ?? 0)
         ? "var(--warn-soft)" : "var(--ok-soft)",
        fontSize: 13,
       }}>
        <b>Current Stock:</b>{" "}
        <span style={{ fontWeight: 700, color: "var(--ok)" }}>
         {oilItemBalance != null ? oilItemBalance.toFixed(3) + " kg" : "Loading..."}
        </span>
        {oilIssued && Number.isFinite(Number(oilIssued)) && Number(oilIssued) > 0 && oilItemBalance != null && (
         <span style={{ marginLeft: 12 }}>
          ? After issue:{" "}
          <span style={{
           fontWeight: 700,
           color: (oilItemBalance - Number(oilIssued)) < 0 ? "var(--warn)" : "var(--ok)",
          }}>
           {(oilItemBalance - Number(oilIssued)).toFixed(3)} kg
          </span>
          {(oilItemBalance - Number(oilIssued)) < 0 && (
           <span style={{ color: "var(--warn)", marginLeft: 6 }}>? Insufficient stock</span>
          )}
         </span>
        )}
       </div>
      )}

      <label>Oil Issued (kg) � enter 0 if no oil required</label>
      <NumericInput allowDecimal={true} min="0" placeholder="0"
       value={oilIssued} onChange={e => setOilIssued(e.target.value)} />
      <label style={{ marginTop: 12 }}>Stores Incharge Note</label>
      <input type="text"
       placeholder={isReworkCard
        ? "e.g. Re-checked sulphur lot, confirmed batch quality..."
        : "Optional note for the operator..."}
       value={storesNote} onChange={e => setStoresNote(e.target.value)} />
      <div className="field-hint" style={{ marginTop: 4 }}>
       {isReworkCard
        ? "This note + the rejection reason will be shown to the operator."
        : "This note will be visible to the operator."}
       {selectedOilItemId && Number(oilIssued) > 0 && " The issued quantity will be deducted from the selected oil stock."}
      </div>
      <button className="btn btn-primary" type="button"
       disabled={submitting || oilIssued.trim() === ""}
       onClick={handleIssue}
       style={{ marginTop: 16, ...(isReworkCard ? { background: "var(--warn)" } : {}) }}>
       {submitting ? "Saving..."
        : isReworkCard ? "Re-Issue Oil for Rework Batch"
        : Number(oilIssued) === 0 ? "Confirm No Oil � Send to Operator"
        : "Issue Oil and Send to Operator"}
      </button>
     </div>
    )}

    {/* Already issued info (for non-pending_stores cards) */}
    {jc.oil_issued_kg != null && jc.status !== "pending_stores" && (
     <div className="card">
      <h3>Oil Issued</h3>
      <div style={{ overflowX: "auto" }}>
       <table className="dash" style={{ minWidth: 480 }}>
        <thead>
         <tr>
          <th>Oil Type</th>
          <th style={{ textAlign: "right" }}>Quantity Issued (kg)</th>
          <th>Issued At</th>
         </tr>
        </thead>
        <tbody>
         <tr>
          <td style={{ fontWeight: 600, fontSize: 13 }}>
           {jc.oil_supplier ?? "Oil"}
          </td>
          <td style={{ textAlign: "right", fontWeight: 700, color: "var(--ok)", fontSize: 13 }}>
           {jc.oil_issued_kg} kg
          </td>
          <td style={{ fontSize: 12, whiteSpace: "nowrap" }}>
           {jc.oil_issued_at
            ? new Date(jc.oil_issued_at).toLocaleString("en-IN", {
               day: "2-digit", month: "short", year: "numeric",
               hour: "2-digit", minute: "2-digit",
              })
            : "N/A"}
          </td>
         </tr>
        </tbody>
       </table>
      </div>
     </div>
    )}

    {/* Bags Issued � fetched from Material Issue Slip records for this job card */}
    <div className="card">
     <h3>Bags Issued</h3>
     {bagsIssued.length === 0 ? (
      <div className="empty" style={{ fontSize: 13, color: "var(--ink-soft)", padding: "8px 0" }}>
       No bags have been issued for this job card yet.
      </div>
     ) : (
      <div style={{ overflowX: "auto" }}>
       <table className="dash" style={{ minWidth: 480 }}>
        <thead>
         <tr>
          <th>Bag Type</th>
          <th style={{ textAlign: "right" }}>Quantity Issued (nos)</th>
          <th>Issued At</th>
         </tr>
        </thead>
        <tbody>
         {bagsIssued.map((row, i) => (
          <tr key={i}>
           <td style={{ fontWeight: 600, fontSize: 13 }}>{row.bagType}</td>
           <td style={{ textAlign: "right", fontWeight: 700, color: "var(--ok)", fontSize: 13 }}>
            {row.qtyIssued}
           </td>
           <td style={{ fontSize: 12, whiteSpace: "nowrap" }}>
            {new Date(row.issuedAt).toLocaleString("en-IN", {
             day: "2-digit", month: "short", year: "numeric",
             hour: "2-digit", minute: "2-digit",
            })}
           </td>
          </tr>
         ))}
        </tbody>
       </table>
      </div>
     )}
    </div>

    {/* Shortcut actions */}
    <div className="card">
     <h3>Other Actions</h3>
     <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
      <button type="button" className="btn btn-secondary"
       style={{ width: "auto", padding: "10px 18px", marginTop: 0 }}
       onClick={() => {
        const usedForParts = [
         jc.job_number ? `Job ${jc.job_number}` : null,
         jc.party_code ?? null,
         jc.material_code ? `Batch ${jc.material_code}` : null,
        ].filter(Boolean);
        onCreateSlip({
         matchItemName: jc.oil_supplier ?? null,
         qtyRequired: jc.oil_required_kg ?? null,
         usedFor: usedForParts.join(" / "),
         remark: "",
         plannedProduction: jc.planned_production_mt != null
          ? jc.planned_production_mt * 1000
          : null,
        });
        closeCard();
       }}>
       Create Issue Slip
      </button>
      <button type="button" className="btn btn-secondary"
       style={{ width: "auto", padding: "10px 18px", marginTop: 0 }}
       onClick={() => { closeCard(); onGoToTab("received"); }}>
       Received Entry Book
      </button>
     </div>
    </div>
   </>
  );
 }

 // -- List view -------------------------------------------------------------
 const groups = groupByJobNumber(cards);

 return (
  <>
   <div style={{ display: "flex", justifyContent: "space-between",
    alignItems: "center", marginBottom: 12 }}>
    <div className="chip-group" style={{ margin: 0 }}>
     <button type="button"
      className={"chip" + (filter === "pending" ? " selected" : "")}
      onClick={() => setFilter("pending")}>
      Pending Oil Issue
     </button>
     <button type="button"
      className={"chip" + (filter === "all" ? " selected" : "")}
      onClick={() => setFilter("all")}>
      All Recent
     </button>
    </div>
    <button type="button" className="btn btn-ghost"
     style={{ width: "auto", padding: "6px 14px", marginTop: 0, fontSize: 12 }}
     onClick={loadCards}>
     Refresh
    </button>
   </div>

   {filter === "pending" && (
    <div style={{
     padding: "10px 14px", borderRadius: 8, marginBottom: 14,
     background: "var(--warn-soft)", fontSize: 13,
     color: "var(--warn)", fontWeight: 600,
    }}>
     These job cards are waiting for oil to be issued before the operator can start the batch.
    </div>
   )}

   {loading
    ? <div className="empty">Loading...</div>
    : groups.length === 0
     ? <div className="empty">
       {filter === "pending" ? "No job cards waiting for oil issue." : "No job cards found."}
      </div>
     : groups.map(group => (
      <div key={group.jobNumber ?? group.entries[0].id} style={{ marginBottom: 16 }}>
       <div style={{
        fontSize: 12, fontWeight: 700, color: "var(--ink-soft)",
        margin: "4px 2px 6px", textTransform: "uppercase", letterSpacing: "0.5px",
       }}>
        Job: {group.jobNumber ?? "No Job Number"}
        {group.entries.length > 1 && " (" + group.entries.length + " entries)"}
       </div>

       {group.entries.map((jc, i) => (
        <div key={jc.id} className="pending-item" style={{ marginBottom: 8 }}
         onClick={() => openCard(jc)}>
         <div className="pi-top">
          <span style={{ fontWeight: 700 }}>
           Entry {i + 1} -- {jc.machine_number} -- {fmtDate(jc.job_date)} -- {jc.shift ?? "N/A"} Shift
          </span>
          {statusBadge(jc.status)}
         </div>
         <div className="pi-sub" style={{ marginTop: 6 }}>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "2px 12px" }}>
           <span><b>Batch:</b> {jc.material_code ?? "N/A"}</span>
           <span><b>Party/Code:</b> {jc.party_code ?? "N/A"}</span>
           <span><b>Planned:</b> {jc.planned_production_mt != null ? (jc.planned_production_mt * 1000) + " kg" : "N/A"}</span>
           <span>
            <b>Oil Required:</b>{" "}
            <span style={{ color: "var(--clay)", fontWeight: 700 }}>
             {jc.oil_required_kg != null ? jc.oil_required_kg + " kg" : "N/A"}
            </span>
           </span>
           {jc.oil_issued_kg != null && (
            <span>
             <b>Oil Issued:</b>{" "}
             <span style={{ color: "var(--ok)", fontWeight: 700 }}>
              {jc.oil_issued_kg} kg
             </span>
            </span>
           )}
           {jc.sulphur_supplier && (
            <span><b>Sulphur:</b> {jc.sulphur_supplier} / {jc.sulphur_lot_number ?? "N/A"}</span>
           )}
          </div>
         </div>
        </div>
       ))}
      </div>
     ))
   }
  </>
 );
}

// =============================================================================
// TAB 3 -- RECEIVED ENTRY BOOK
//
// Mirrors the RECEIVED worksheet in DPR For A20 26-27 Oct-26 to Mar-27.xlsm.
// All 13 columns from the Excel: Date | Particular/Supplier | Transport |
// Materials | Vehicle No. | O/WT | F/WT | Bags/Loose | INV No. |
// Material Code/Old Code | Remarks | PO No. | Additional Remarks/QC Status
// =============================================================================

// =============================================================================
// SHARED -- Transport names list (used in Received section)
// =============================================================================
const TRANSPORT_NAMES = [
 "Amar Transport",
 "Balu Transport",
 "By Hand",
 "Chandrbhaga",
 "Dombivali Janseva Transport",
 "Ganesh Transport Company",
 "HTC",
 "Ketan Roadlines",
 "Krishna Logistics",
 "Nisha Transport",
 "Om Sai Ram Container Services",
 "Palak Roadways",
 "Party Transport",
 "Preamchand",
 "Priy roadlines",
 "R.H. Bulk Carriers",
 "Shree Dwarkadhish Enterprise",
 "Shree Raj Transport",
 "Siddharth Transport Corp.",
 "V-Trans",
] as const;

/** Materials list organized by Material Type � used in Received and Supplied sections. */
const MATERIALS_BY_TYPE: Record<string, readonly string[]> = {
 RM: [
  "Crude Sulphur",
  "Elasto 541 Oil",
  "P. Silica",
  "Chem Grind Oil",
  "Poweroil Sapphire L3060",
  "Poweroil Citrine L4070",
  "Gear Oil 320/PARTHAN",
  "Magnesium Carbonate in kg",
  "Power oil Citrine M 4150",
 ],
 PM: [
  "CEAT 108/EXPORT",
  "MRF- M-2615",
  "LANXESS",
  "WOODEN PALLETS",
  "CEAT R5299",
  "APOLLO TYRE - 160108",
  "Plain Bags EXPORT 25 kg for Export",
  "THREAD CONE",
  "BRIDGESTONE WE-10",
  "RUBBER MAKER 50 KG",
  "JKI-108 50 KG",
  "JUMBO BAGS 500 KG",
  "Old Bags",
 ],
 FG: [
  "CEAT-108 / EXPORT",
  "MRF LIMITED (M-2615)",
  "EXPORT Plain Bag 25 KG A2052",
  "LANXESS INDIA PVT LTD",
  "CEAT HALOL/NAGPUR-R5299 (Halol/Nagpur/Chennai/Ambernath)",
  "APOLLO TYRE/CLASSIC AUTO 160108",
  "CODE 2615 w/o Oil (MRF Grade)",
  "Lanxess 2% Oil",
  "MRF Ltd 2615 - Rejected",
  "Lanxess R.M. 25 KG - Rejected",
  "CEAT R5299 - Rejected",
  "Apollo 160108 - Rejected",
  "Jayam Chemicals 0.5% Silica",
  "EOC POLYMERS",
  "BRIDGESTONE WE-10 FINISHED",
  "BRIDGESTONE/Lanxess(Semifinish) PLAIN",
  "RUBBER MAKER 50 KG",
  "OLD BAGS (SHAKTI & OTHERS)",
  "J.K. INDUSTRIES",
  "FOR PESTICIDE FORMULATION (SC)",
  "Sulphur Powder(Jumbo Bag-550 KG)",
  "BRIDGESTONE WE-10(500 KG JUMBO)",
  "RUBBER MAKER 50 KG - Rejected",
 ],
};

/** Returns the materials list for the selected type, or all combined if none selected. */
function getMaterialsList(materialType: string): readonly string[] {
 if (materialType && MATERIALS_BY_TYPE[materialType]) {
  return MATERIALS_BY_TYPE[materialType];
 }
 // No type selected � return all combined (deduped)
 return Array.from(new Set(Object.values(MATERIALS_BY_TYPE).flat())) as string[];
}

const PARTICULARS_NAMES = [
 "A.K.ENTERPRISES",
 "A-20 Jaishil Sulphur Chemical",
 "Acharya Chemicals",
 "AD.Pharma chem Pvt.Ltd.",
 "Amines And Plasticizers Ltd",
 "Anand Electrical Works",
 "Aone Lifter",
 "Apar Industries Ltd.",
 "Apollo Tyres Ltd. - Baroda",
 "APS Power Systems PVT Ltd",
 "APS Solution",
 "Aquaproof Plastics",
 "Arihant Enterprise",
 "Ashapura Trading Company",
 "ASSOCIATED CEAT (PVT) LTD.",
 "Avik Polychem",
 "B P CHEMICALS",
 "B.K.Rubber Industries Pvt.Ltd",
 "B/11 Jaishil Sulphur Chemical",
 "Bharat Petroleum Corporation Ltd",
 "Bridgestone India Pvt. Ltd. (Pune)",
 "CEAT Kelani International Tyres (Pvt)",
 "Ceat Limited, Ambernath",
 "Ceat Ltd. - Nasik",
 "Ceat Ltd. Bhandup",
 "Ceyenar Chemical Pvt. Ltd.",
 "CHYUAN HARVEST INDUSTRIES CO., LTD.",
 "DALMIA BHARAT REFRACTORIES LIMITED",
 "DEEP FINECHEM PRIVATE LIMITED",
 "Deep Rubber Products",
 "Delta Finochem Pvt. Ltd.",
 "Devansh Chemicals",
 "Domsjo Fabriker AB",
 "Dossa Chemicals Pvt. Ltd",
 "ENVIRO SCIENCE",
 "Fino Lab Chem",
 "Galaxy Scientific Equipments",
 "Gandhi Tyers",
 "Ganesh Rathode (Lab)",
 "Garware Fulflex India Private Limited.",
 "Ghanshayam Engineering",
 "Global Enterprise",
 "Gobind Kamble",
 "Godi Seal Kamgar Sahakari Sanstha Ltd",
 "Greasoil Engineering solutions",
 "Gualith Industries",
 "Gulf Fertilizers And Chemicals FZE",
 "Gurudev Store",
 "H.M. Traders, Dombivali",
 "Himanshu Earth Movers",
 "Hindustan Petroleum Corporation Ltd",
 "HMSU Rollers India Pvt.Ltd.",
 "Indigo Chemicals Pvt.Ltd",
 "Instrumech Engineers Pvt Ltd",
 "J.K.Tyres & Industries Ltd-Kankroli",
 "Jai Gurudev",
 "JAY BHAVANI ENTERPRISES",
 "JAYAM CHEMICALS LLP",
 "JK Tyre Industries Ltd.",
 "Jyotipriyaa INC",
 "Katleshwari Enterprises ( Swami )",
 "Kremoint Pharma Pvt.Ltd",
 "Kuber Specialities.",
 "Lanxess India Pvt. Ltd. - Gujarat",
 "Loba Chemie Pvt. Ltd.",
 "M/s Global Chemicals (India)",
 "Madan Udyog Pvt. Ltd.",
 "Magnichem Industries",
 "Master Pulverisers(India) Pvt Ltd",
 "Max Spare ltd.",
 "Meetu-Raj Enterprise",
 "Mistri Bhagavan Bahi",
 "Mistri Bhagwan Bhai",
 "Mitsubishi Belting India Pvt. Ltd",
 "Mivan Chemicals",
 "MRF LIMITED - KOTTAYAM",
 "MRF LIMITED-DAHEJ",
 "MRF LIMITED-GOA",
 "MRF LIMITED-MEDAK",
 "Mujub Scrap",
 "NX Safety Fire Services",
 "Om Sai Engineering work",
 "Om Sai Hydra",
 "Patni Stationery Stores",
 "Pream Bhai",
 "Precise Biopharma Pvt. Ltd.",
 "Prince Trading",
 "Qualitech Industrial Products",
 "Rahul Enterprises",
 "Rajesh Service center",
 "Raju auto electrician",
 "RESEARCH LAB FINE CHEM INDUSTRIES",
 "Revival Engineers Private Limited",
 "Row Labels",
 "S. Engineering",
 "S.S Services",
 "Samiear Crak serives",
 "Sarvoday Press",
 "Separation Machines FY 26-27",
 "Setco Trading FZE",
 "Shakti synergetics Pvt Ltd.Nashik",
 "Shree Samarth Krupa Automobile",
 "Shree Shankeshwar traders",
 "Shushil Scrap",
 "SK Water Supplier",
 "SKY Screen International Pvt Ltd",
 "SUN ENTERPRISES",
 "Swaminarayan Engineering Works",
 "Techno Petrol Pump Indian Oil",
 "Tulsiram Hanumanbagas Gilada",
 "UPL Limited - Gujarat",
 "Vidya Electrical Works",
 "Yes Eng. Work",
 "Zolfo Impex",
] as const;

/**
 * Autocomplete text input with full keyboard navigation.
 * - ArrowDown/ArrowUp: move highlighted suggestion
 * - Enter: select highlighted suggestion (prevents form submit)
 * - Escape: close suggestion list
 * - Mouse click still works as before
 */
function AutocompleteInput({
 value,
 onChange,
 suggestions,
 placeholder,
}: {
 value: string;
 onChange: (v: string) => void;
 suggestions: readonly string[];
 placeholder?: string;
}) {
 const [open, setOpen] = useState(false);
 const [activeIdx, setActiveIdx] = useState(-1);
 const listRef = useRef<HTMLDivElement>(null);

 const filtered = value.trim().length >= 1
  ? suggestions.filter(s =>
    s.toLowerCase().includes(value.trim().toLowerCase())
   )
  : [];

 // Reset highlight whenever the filtered list changes
 useEffect(() => { setActiveIdx(-1); }, [value]);

 const scrollItemIntoView = (idx: number) => {
  if (!listRef.current) return;
  const items = listRef.current.querySelectorAll<HTMLDivElement>("[data-acitem]");
  items[idx]?.scrollIntoView({ block: "nearest" });
 };

 const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
  if (!open || filtered.length === 0) {
   if (e.key === "Escape") setOpen(false);
   return;
  }
  if (e.key === "ArrowDown") {
   e.preventDefault();
   const next = activeIdx < filtered.length - 1 ? activeIdx + 1 : 0;
   setActiveIdx(next);
   scrollItemIntoView(next);
  } else if (e.key === "ArrowUp") {
   e.preventDefault();
   const prev = activeIdx > 0 ? activeIdx - 1 : filtered.length - 1;
   setActiveIdx(prev);
   scrollItemIntoView(prev);
  } else if (e.key === "Enter") {
   if (activeIdx >= 0 && activeIdx < filtered.length) {
    e.preventDefault(); // stop form submission
    onChange(filtered[activeIdx]);
    setOpen(false);
    setActiveIdx(-1);
   }
  } else if (e.key === "Escape") {
   e.preventDefault();
   setOpen(false);
   setActiveIdx(-1);
  }
 };

 return (
  <div style={{ position: "relative" }}>
   <input
    type="text"
    placeholder={placeholder ?? "Start typing..."}
    value={value}
    onChange={e => { onChange(e.target.value); setOpen(true); setActiveIdx(-1); }}
    onFocus={() => setOpen(true)}
    onBlur={() => setTimeout(() => setOpen(false), 150)}
    onKeyDown={handleKeyDown}
    autoComplete="off"
   />
   {open && filtered.length > 0 && (
    <div ref={listRef} style={{
     position: "absolute", top: "100%", left: 0, right: 0, zIndex: 300,
     background: "#fff", border: "1px solid var(--line)", borderRadius: 8,
     boxShadow: "0 4px 16px rgba(0,0,0,.12)",
     maxHeight: 220, overflowY: "auto",
    }}>
     {filtered.map((s, i) => (
      <div key={s}
       data-acitem
       onMouseDown={() => { onChange(s); setOpen(false); setActiveIdx(-1); }}
       onMouseEnter={() => setActiveIdx(i)}
       onMouseLeave={() => setActiveIdx(-1)}
       style={{
        padding: "9px 14px", cursor: "pointer", fontSize: 13,
        background: i === activeIdx
         ? "var(--clay-soft)"
         : s === value ? "var(--clay-soft)" : undefined,
        color: i === activeIdx || s === value ? "var(--clay)" : "var(--ink)",
       }}
      >
       {/* Highlight the matching part */}
       {(() => {
        const lower = s.toLowerCase();
        const q     = value.trim().toLowerCase();
        const idx   = lower.indexOf(q);
        if (idx < 0 || q.length === 0) return s;
        return (
         <>
          {s.slice(0, idx)}
          <span style={{ fontWeight: 700, color: "var(--clay)" }}>
           {s.slice(idx, idx + q.length)}
          </span>
          {s.slice(idx + q.length)}
         </>
        );
       })()}
      </div>
     ))}
    </div>
   )}
  </div>
 );
}

// =============================================================================
// SHARED -- Searchable Code dropdown (used by both Received and Supplied)
// =============================================================================

/** Reusable searchable single-select dropdown for Code fields � with keyboard navigation */
function CodeDropdown({
 codes,
 value,
 onChange,
 placeholder,
}: {
 codes: readonly string[];
 value: string;
 onChange: (v: string) => void;
 placeholder?: string;
}) {
 const [search, setSearch]  = useState("");
 const [open, setOpen]    = useState(false);
 const [activeIdx, setActiveIdx] = useState(-1);
 const listRef = useRef<HTMLDivElement>(null);

 const filtered = search.trim()
  ? codes.filter(c => c.toLowerCase().includes(search.toLowerCase()))
  : codes;

 // Index 0 = "(Blanks) -- Clear", indices 1..N = filtered items
 const totalItems = 1 + filtered.length;

 useEffect(() => { setActiveIdx(-1); }, [search]);

 const scrollItemIntoView = (idx: number) => {
  if (!listRef.current) return;
  const items = listRef.current.querySelectorAll<HTMLDivElement>("[data-cditem]");
  items[idx]?.scrollIntoView({ block: "nearest" });
 };

 const selectByIdx = (idx: number) => {
  if (idx === 0) {
   onChange(""); setOpen(false); setSearch("");
  } else {
   onChange(filtered[idx - 1]); setOpen(false); setSearch("");
  }
  setActiveIdx(-1);
 };

 const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
  if (e.key === "ArrowDown") {
   e.preventDefault();
   const next = activeIdx < totalItems - 1 ? activeIdx + 1 : 0;
   setActiveIdx(next);
   scrollItemIntoView(next);
  } else if (e.key === "ArrowUp") {
   e.preventDefault();
   const prev = activeIdx > 0 ? activeIdx - 1 : totalItems - 1;
   setActiveIdx(prev);
   scrollItemIntoView(prev);
  } else if (e.key === "Enter") {
   e.preventDefault();
   if (activeIdx >= 0) {
    selectByIdx(activeIdx);
   } else if (filtered.length === 1) {
    // Auto-select the only remaining result on Enter
    selectByIdx(1);
   }
  } else if (e.key === "Escape") {
   e.preventDefault();
   setOpen(false); setSearch(""); setActiveIdx(-1);
  }
 };

 const isActive = (idx: number) => idx === activeIdx;

 return (
  <div style={{ position: "relative" }}>
   <div onClick={() => { setOpen(p => !p); setSearch(""); setActiveIdx(-1); }} style={{
    width: "100%", padding: "10px 12px",
    border: "1px solid var(--line)", borderRadius: 8,
    fontSize: 15, background: "#fff", cursor: "pointer",
    color: value ? "var(--ink)" : "var(--ink-soft)", userSelect: "none",
   }}>
    {value || placeholder || "-- Select code --"}
   </div>
   {open && (
    <div style={{
     position: "absolute", top: "100%", left: 0, right: 0,
     background: "#fff", border: "1px solid var(--line)", borderRadius: 8,
     zIndex: 200, boxShadow: "0 4px 16px rgba(0,0,0,.12)",
     maxHeight: 300, display: "flex", flexDirection: "column",
    }}>
     <div style={{ padding: "8px 10px", borderBottom: "1px solid var(--line)" }}>
      <input autoFocus type="text" placeholder="Search..."
       value={search}
       onChange={e => setSearch(e.target.value)}
       onClick={e => e.stopPropagation()}
       onKeyDown={handleSearchKeyDown}
       style={{ width: "100%", padding: "6px 10px",
        border: "1px solid var(--line)", borderRadius: 6, fontSize: 13 }} />
     </div>
     <div ref={listRef} style={{ overflowY: "auto", flex: 1 }}>
      <div data-cditem
       onClick={() => { onChange(""); setOpen(false); setSearch(""); }}
       onMouseEnter={() => setActiveIdx(0)}
       onMouseLeave={() => setActiveIdx(-1)}
       style={{ padding: "9px 14px", cursor: "pointer", fontSize: 13,
        color: "var(--ink-soft)", borderBottom: "1px solid var(--line)",
        background: isActive(0) || !value ? "var(--clay-soft)" : undefined }}>
       (Blanks) -- Clear
      </div>
      {filtered.map((c, i) => (
       <div key={c} data-cditem
        onClick={() => { onChange(c); setOpen(false); setSearch(""); }}
        onMouseEnter={() => setActiveIdx(i + 1)}
        onMouseLeave={() => setActiveIdx(-1)}
        style={{ padding: "9px 14px", cursor: "pointer", fontSize: 13,
         background: isActive(i + 1) || value === c ? "var(--clay-soft)" : undefined,
         color: isActive(i + 1) || value === c ? "var(--clay)" : "var(--ink)" }}>
        {c}
       </div>
     ))}
      {filtered.length === 0 && (
       <div style={{ padding: "12px 14px", fontSize: 13, color: "var(--ink-soft)" }}>
        No results
       </div>
     )}
     </div>
    </div>
  )}
  </div>
);
}

/** Reusable multi-select filter dropdown for history table � with keyboard navigation */
function CodeFilterDropdown({
 codes,
 selected,
 onToggle,
 onClear,
 onClose,
}: {
 codes: readonly string[];
 selected: string[];
 onToggle: (v: string) => void;
 onClear: () => void;
 onClose: () => void;
}) {
 const [search, setSearch] = useState("");
 const [activeIdx, setActiveIdx] = useState(-1);
 const listRef = useRef<HTMLDivElement>(null);

 const filtered = search.trim()
  ? codes.filter(c => c.toLowerCase().includes(search.toLowerCase()))
  : codes;

 // Index layout: 0 = "(Select All)", 1 = "(Blanks)", 2..N = filtered items
 const totalItems = 2 + filtered.length;

 useEffect(() => { setActiveIdx(-1); }, [search]);

 const scrollItemIntoView = (idx: number) => {
  if (!listRef.current) return;
  const items = listRef.current.querySelectorAll<HTMLElement>("[data-cfditem]");
  items[idx]?.scrollIntoView({ block: "nearest" });
 };

 const toggleByIdx = (idx: number) => {
  if (idx === 0) onClear();
  else if (idx === 1) onToggle("");
  else onToggle(filtered[idx - 2]);
 };

 const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
  if (e.key === "ArrowDown") {
   e.preventDefault();
   const next = activeIdx < totalItems - 1 ? activeIdx + 1 : 0;
   setActiveIdx(next);
   scrollItemIntoView(next);
  } else if (e.key === "ArrowUp") {
   e.preventDefault();
   const prev = activeIdx > 0 ? activeIdx - 1 : totalItems - 1;
   setActiveIdx(prev);
   scrollItemIntoView(prev);
  } else if (e.key === "Enter") {
   e.preventDefault();
   if (activeIdx >= 0) toggleByIdx(activeIdx);
  } else if (e.key === "Escape") {
   e.preventDefault();
   onClose();
  }
 };

 const isActive = (idx: number) => idx === activeIdx;

 return (
  <div style={{
   position: "absolute", top: "100%", right: 0,
   background: "#fff", border: "1px solid var(--line)", borderRadius: 8,
   zIndex: 200, boxShadow: "0 4px 16px rgba(0,0,0,.12)",
   width: 280, maxHeight: 340, display: "flex", flexDirection: "column",
  }}>
   <div style={{ padding: "8px 10px", borderBottom: "1px solid var(--line)" }}>
    <input autoFocus type="text" placeholder="Search..."
     value={search} onChange={e => setSearch(e.target.value)}
     onKeyDown={handleSearchKeyDown}
     style={{ width: "100%", padding: "6px 10px",
      border: "1px solid var(--line)", borderRadius: 6, fontSize: 13 }} />
   </div>
   <div ref={listRef} style={{ overflowY: "auto", flex: 1 }}>
    <label data-cfditem
     onMouseEnter={() => setActiveIdx(0)}
     onMouseLeave={() => setActiveIdx(-1)}
     style={{ display: "flex", alignItems: "center", gap: 8,
      padding: "9px 14px", cursor: "pointer", fontSize: 13,
      fontWeight: 700, borderBottom: "1px solid var(--line)",
      background: isActive(0) ? "var(--clay-soft)" : undefined }}>
     <input type="checkbox" checked={selected.length === 0}
      onChange={() => onClear()} />
     (Select All)
   </label>
    <label data-cfditem
     onMouseEnter={() => setActiveIdx(1)}
     onMouseLeave={() => setActiveIdx(-1)}
     style={{ display: "flex", alignItems: "center", gap: 8,
      padding: "9px 14px", cursor: "pointer", fontSize: 13,
      borderBottom: "1px solid var(--line)",
      background: isActive(1) ? "var(--clay-soft)" : undefined }}>
     <input type="checkbox" checked={selected.includes("")}
      onChange={() => onToggle("")} />
     (Blanks)
   </label>
    {filtered.map((c, i) => (
     <label key={c} data-cfditem
      onMouseEnter={() => setActiveIdx(i + 2)}
      onMouseLeave={() => setActiveIdx(-1)}
      style={{ display: "flex", alignItems: "center", gap: 8,
       padding: "8px 14px", cursor: "pointer", fontSize: 13,
       background: isActive(i + 2) ? "var(--clay-soft)" : undefined }}>
      <input type="checkbox" checked={selected.includes(c)}
       onChange={() => onToggle(c)} />
      {c}
    </label>
   ))}
   </div>
   <div style={{ padding: "8px 10px", borderTop: "1px solid var(--line)", display: "flex", gap: 8 }}>
    <button type="button" className="btn btn-primary"
     style={{ padding: "6px 14px", fontSize: 12, marginTop: 0 }}
     onClick={onClose}>Apply</button>
    <button type="button" className="btn btn-ghost"
     style={{ padding: "6px 14px", fontSize: 12, marginTop: 0 }}
     onClick={() => { onClear(); onClose(); }}>Clear</button>
   </div>
  </div>
);
}

// =============================================================================
// TAB 3 -- RECEIVED ENTRY BOOK
//
// Mirrors the RECEIVED worksheet in DPR For A20 26-27 Oct-26 to Mar-27.xlsm
//
// Columns (all from the Excel RECEIVED worksheet):
//   Date | Particular / Supplier Name | Transport | Materials | Vehicle No. |
//   O/WT | F/WT | Bags / Loose | INV No. | Material Code / Old Code |
//   Remarks | PO No. | Additional Remarks / QC Status
// =============================================================================

const RECEIVED_CODES = [
 "Ceat108 bag",
 "M2615 bag",
 "Lanxess bag",
 "R5299 bag",
 "Apollo bag",
 "W10 bag",
 "Rubber bag",
 "JKI bag",
 "Jumbo bag",
 "old bag",
 "Export Bag",
 "Wooden Pallet",
 "Chem Grind Oil",
 "Gear oil 320",
 "Power Oil M4150",
 "ELASTO 541 OIL",
 "Magnesium Carbonate",
 "Liquid Sulphur(Molten)",
] as const;

// Material code / old code suggestions — covers both internal item codes and
// legacy codes from the Excel RECEIVED worksheet.
const MATERIAL_CODE_SUGGESTIONS = [
 // RM codes
 "CRUDE_SULPHUR", "SULPHUR", "OIL", "ELASTO_541_OIL", "CHEM_GRIND_OIL",
 "POWER_OIL_CITRINE", "GEAR_OIL_320", "MAGNESIUM_CARBONATE",
 // PM codes (bag codes from Excel)
 "BAG_CEAT_108_EXPORT", "BAG_MRF_M2615", "BAG_LANXESS", "BAG_CEAT_R5299",
 "BAG_APOLLO_160108", "BAG_BRIDGESTONE_WE10", "BAG_RUBBER_MAKER_50KG",
 "BAG_JKI_108_50KG", "BAG_OLD_BAGS",
 // FG codes (party codes matching job cards)
 "CEAT-108/EXPORT", "MRF-M2615", "R5299", "Lanxess", "BKT", "Rubber",
 "Shakti", "JKI108", "160108",
 // Legacy / old codes from the Excel
 "C-108", "M-2615", "L-BG", "WE10", "RM50", "JK108",
] as const;

// QC Status / COA suggestions for Additional Remarks field
const QC_STATUS_SUGGESTIONS = [
 "COA Received",
 "COA Pending",
 "COA Attached",
 "QC Approved",
 "QC Rejected",
 "QC Pending",
 "Under QC Hold",
 "Released after QC",
 "Sample Sent to Lab",
 "Test Report OK",
 "Test Report Awaited",
 "Conditional Release",
 "Rejected — Return to Supplier",
] as const;

interface ReceivedEntry {
 date: string;
 particular: string;       // Particular / Supplier Name
 transport: string;
 materials: string;
 vehicle_no: string;
 o_wt: string;             // Outer / Gross Weight
 f_wt: string;             // Final / Net Weight
 bags_loose: string;       // Bags / Loose quantity/description
 inv_chl_no: string;       // INV No. (Invoice / Challan)
 material_code: string;    // Material Code / Old Code
 code: string;             // legacy code field (kept for backward compat)
 remarks: string;
 po_no: string;
 qc_status: string;        // Additional Remarks / QC Status (COA, etc.)
 material_type: "RM" | "PM" | "FG" | "Maintenance" | "Other" | "";
 material_type_other: string;
}
interface SavedReceivedRow extends ReceivedEntry { id: string; _edited?: boolean; }

function blankReceivedEntry(date?: string): ReceivedEntry {
 return {
  date: date ?? today(), particular: "", transport: "", materials: "",
  vehicle_no: "", o_wt: "", f_wt: "", bags_loose: "",
  inv_chl_no: "", material_code: "", code: "", remarks: "", po_no: "",
  qc_status: "",
  material_type: "", material_type_other: "",
 };
}

function ReceivedSection() {
 const { user } = useAuth();
 const { showToast } = useToast();
 const supabase = createClient();
 const pathname = usePathname();
 const draft = useFormDraft<ReceivedEntry>(draftKey(pathname, "received", user?.id));

 const [entry, setEntry]     = useState<ReceivedEntry>(() => draft.restored ?? blankReceivedEntry());
 const draftSave = draft.save;
 useEffect(() => { draftSave(entry); }, [entry, draftSave]);
 const [submitting, setSubmitting] = useState(false);
 const [history, setHistory]   = useState<SavedReceivedRow[]>([]);
 const [histLoading, setHistLoading] = useState(true);
 const [filterCodes, setFilterCodes] = useState<string[]>([]);
 const [filterDropOpen, setFilterDropOpen] = useState(false);
 const [filterDate, setFilterDate] = useState("");
 const [editId, setEditId] = useState<string | null>(null);

 const setField = (k: keyof ReceivedEntry, v: string) =>
  setEntry(prev => ({ ...prev, [k]: v }));

 const startEdit = (row: SavedReceivedRow) => {
  setEditId(row.id);
  setEntry({
   date:              row.date,
   particular:        row.particular,
   transport:         row.transport,
   materials:         row.materials,
   vehicle_no:        row.vehicle_no,
   o_wt:              row.o_wt,
   f_wt:              row.f_wt,
   bags_loose:        row.bags_loose,
   inv_chl_no:        row.inv_chl_no,
   material_code:     row.material_code,
   code:              row.code,
   remarks:           row.remarks,
   po_no:             row.po_no,
   qc_status:         row.qc_status,
   material_type:     row.material_type,
   material_type_other: row.material_type_other,
  });
  window.scrollTo({ top: 0, behavior: "smooth" });
 };

 const cancelEdit = () => {
  setEditId(null);
  setEntry(blankReceivedEntry(entry.date));
  draft.clear();
 };

 const loadHistory = useCallback(async () => {
  setHistLoading(true);
  // Only fetch logbook rows (qty all zero) to avoid duplicate stock-update rows
  const { data, error } = await supabase
   .from("stores_stock_ledger")
   .select("id, transaction_date, remark, created_at")
   .eq("reference_type", "received_entry")
   .eq("qty_received", 0)
   .eq("qty_issued", 0)
   .eq("dispatch_qty", 0)
   .order("transaction_date", { ascending: false })
   .order("created_at", { ascending: false })
   .limit(500);
  if (error) { showToast("Could not load: " + error.message, true); setHistLoading(false); return; }
  const rows: SavedReceivedRow[] = [];
  for (const row of (data ?? []) as { id: string; transaction_date: string; remark: string | null; created_at: string }[]) {
   try {
    const p = JSON.parse(row.remark ?? "{}") as Partial<ReceivedEntry> & { _edited?: boolean };
    rows.push({
     id:            row.id,
     date:          row.transaction_date,
     particular:    p.particular ?? "",
     transport:     p.transport ?? "",
     materials:     p.materials ?? "",
     vehicle_no:    p.vehicle_no ?? "",
     o_wt:          p.o_wt ?? "",
     f_wt:          p.f_wt ?? "",
     bags_loose:    p.bags_loose ?? "",
     inv_chl_no:    p.inv_chl_no ?? "",
     material_code: p.material_code ?? "",
     code:          p.code ?? (p as Record<string,string>).remark ?? "",
     remarks:       p.remarks ?? "",
     po_no:         p.po_no ?? "",
     qc_status:     p.qc_status ?? "",
     material_type: (p.material_type as "RM" | "PM" | "FG" | "Maintenance" | "Other" | "") ?? "",
     material_type_other: (p.material_type_other as string) ?? "",
     _edited:       p._edited ?? false,
    });
   } catch { /* skip */ }
  }
  setHistory(rows);
  setHistLoading(false);
 }, [supabase, showToast]);

 useEffect(() => { loadHistory(); }, [loadHistory]);

 const [showAll, setShowAll] = useState(false);

 const histFiltered = history.filter(r => {
  if (filterCodes.length > 0 && !filterCodes.includes(r.material_code) && !filterCodes.includes(r.code)) return false;
  if (filterDate && r.date !== filterDate) return false;
  return true;
 });

 // Default: latest 10. Expand if the row being edited is beyond index 10.
 const editIdxInFiltered = editId ? histFiltered.findIndex(r => r.id === editId) : -1;
 const needsExpand = editIdxInFiltered >= 10;
 const histVisible = (showAll || needsExpand) ? histFiltered : histFiltered.slice(0, 10);

 // ── Build the full payload object from form state ─────────────────────────
 function buildPayload(edited: boolean): ReceivedEntry & { _edited?: boolean } {
  return {
   date:              entry.date,
   particular:        entry.particular.trim(),
   transport:         entry.transport.trim(),
   materials:         entry.materials.trim(),
   vehicle_no:        entry.vehicle_no.trim(),
   o_wt:              entry.o_wt.trim(),
   f_wt:              entry.f_wt.trim(),
   bags_loose:        entry.bags_loose.trim(),
   inv_chl_no:        entry.inv_chl_no.trim(),
   material_code:     entry.material_code.trim(),
   code:              entry.code,
   remarks:           entry.remarks.trim(),
   po_no:             entry.po_no.trim(),
   qc_status:         entry.qc_status.trim(),
   material_type:     entry.material_type,
   material_type_other: entry.material_type_other.trim(),
   ...(edited ? { _edited: true } : {}),
  };
 }

 const handleUpdate = async () => {
  if (!editId || submitting) return;
  if (!entry.date) { showToast("Enter a date.", true); return; }
  if (!entry.particular.trim() && !entry.materials.trim()) {
   showToast("Enter at least Particular / Supplier Name or Materials.", true); return;
  }
  if (!user) return;
  setSubmitting(true);
  try {
   const payload = buildPayload(true);

   // ── Resolve the stock item + the linked movement row ─────────────────
   const receivedQty      = parseQty(entry.f_wt);
   const materialCodeText = entry.material_code.trim();
   const materialsText    = entry.materials.trim();
   const stockItem        = await resolveStockItem(supabase, materialCodeText, materialsText, entry.code);

   const { data: logRow } = await supabase
    .from("stores_stock_ledger")
    .select("id, created_at")
    .eq("id", editId)
    .maybeSingle();
   let linked = logRow
    ? await findLinkedMovementRow(supabase, editId)
    : null;
   if (!linked && logRow) {
    // Pre-fix entries have no reference_id link. Adopt the movement row
    // that was inserted alongside the logbook row so we update it instead
    // of adding a second, double-counted row.
    linked = await findLegacyMovementRow(
     supabase, "received_entry", logRow.created_at,
     materialCodeText || entry.inv_chl_no.trim(),
    );
   }
   const oldQty = linked ? (linked.qty_received ?? 0) : 0;

   // ── 1. Update the logbook row ────────────────────────────────────────
   const { error } = await supabase
    .from("stores_stock_ledger")
    .update({ transaction_date: entry.date, remark: JSON.stringify(payload) })
    .eq("id", editId);
   if (error) { showToast("Update failed: " + error.message, true); return; }

   // ── 2. Update the linked stock movement row (no double count) ────────
   // The balance is the SUM of genuine movement rows, so changing this
   // row's qty in place recalculates the balance correctly, whether the
   // qty, the material, or both changed.
   if (stockItem && receivedQty != null && receivedQty > 0) {
    const prevBal  = await fetchCurrentStock(supabase, stockItem.id);
    const sameItem = linked ? linked.item_id === stockItem.id : true;
    const newBal   = prevBal - (linked && sameItem ? oldQty : 0) + receivedQty;
    if (newBal < 0) {
     showToast("Cannot update: new stock balance would be negative (" + newBal.toFixed(3) + " " + displayUnit(stockItem.unit, stockItem.category) + ").", true);
     return;
    }
    const remarkJson = JSON.stringify({
     source: "Received Entry Book (edited)",
     material: materialsText || null,
     material_code: materialCodeText || null,
     code: entry.code || null,
     inv_chl_no: payload.inv_chl_no || null,
     vehicle_no: payload.vehicle_no || null,
     remark: payload.remarks || null,
     po_no: payload.po_no || null,
    });
    if (linked) {
     const { error: updErr } = await supabase
      .from("stores_stock_ledger")
      .update({
       item_id:          stockItem.id,
       qty_received:     receivedQty,
       qty_issued:       0,
       transaction_date: entry.date,
       closing_balance:  newBal,
       reference_id:      editId,
       remark:           remarkJson,
      })
      .eq("id", linked.id);
     if (updErr) {
      // Update blocked (e.g. another user's row) -- apply the DIFFERENCE as
      // a fresh movement row so the balance stays correct either way.
      const delta = receivedQty - oldQty;
      if (delta !== 0) {
       const { error: deltaErr } = await supabase.from("stores_stock_ledger").insert({
        item_id: stockItem.id, factory_id: stockItem.factory_id,
        transaction_date: entry.date, transaction_source: "manual",
        qty_received: delta > 0 ? delta : 0,
        qty_issued: delta < 0 ? -delta : 0,
        dispatch_qty: 0,
        closing_balance: newBal,
        reference_type: "received_entry", reference_id: editId,
        remark: remarkJson, entered_by: user.id,
       });
       if (deltaErr) showToast("Stock correction failed: " + deltaErr.message, true);
      }
     }
    } else {
     const { error: insErr } = await supabase.from("stores_stock_ledger").insert({
      item_id: stockItem.id, factory_id: stockItem.factory_id,
      transaction_date: entry.date, transaction_source: "manual",
      qty_received: receivedQty, qty_issued: 0, dispatch_qty: 0,
      closing_balance: newBal,
      reference_type: "received_entry", reference_id: editId,
      remark: remarkJson, entered_by: user.id,
     });
     if (insErr) showToast("Stock update failed: " + insErr.message, true);
    }
   } else if (linked) {
    // Qty removed or material no longer matched -- neutralise the movement.
    const curBal = await fetchCurrentStock(supabase, linked.item_id);
    const newBal = curBal - oldQty;
    const { error: updErr } = await supabase
     .from("stores_stock_ledger")
     .update({ qty_received: 0, closing_balance: Math.max(newBal, 0) })
     .eq("id", linked.id);
    if (updErr && oldQty > 0) {
     await supabase.from("stores_stock_ledger").insert({
      item_id: linked.item_id,
      factory_id: linked.factory_id,
      transaction_date: entry.date, transaction_source: "manual",
      qty_received: 0, qty_issued: oldQty, dispatch_qty: 0,
      closing_balance: newBal,
      reference_type: "received_entry", reference_id: editId,
      remark: JSON.stringify({ source: "Received Entry Book (edit reversal)" }),
      entered_by: user.id,
     });
    }
   }

   showToast("Received entry updated.");
   setEditId(null);
   draft.clear();
   setEntry(blankReceivedEntry(entry.date));
   loadHistory();
  } catch (e: unknown) {
   showToast("Error: " + (e instanceof Error ? e.message : String(e)), true);
  } finally { setSubmitting(false); }
 };

 const handleSave = async () => {
  if (submitting) return; // duplicate-submit guard
  if (!entry.date) { showToast("Enter a date.", true); return; }
  if (!entry.particular.trim() && !entry.materials.trim()) {
   showToast("Enter at least Particular / Supplier Name or Materials.", true); return;
  }
  if (!user) return;
  setSubmitting(true);
  try {
   const { data: itemData } = await supabase
    .from("stores_stock_items").select("id, factory_id")
    .eq("is_active", true).limit(1).maybeSingle();
   if (!itemData) {
    showToast("No stock items found. Run migration 027 in Supabase first.", true);
    setSubmitting(false); return;
   }
   const payload = buildPayload(false);

   // ── 1. Logbook row (audit record — qty all 0) ─────────────────────────
   // Its id is captured so the genuine movement row (step 2) can reference
   // it. Editing the entry later updates the SAME movement row.
   const { data: logRow, error } = await supabase.from("stores_stock_ledger").insert({
    item_id:            itemData.id,
    factory_id:         itemData.factory_id,
    transaction_date:   entry.date,
    transaction_source: "manual",
    qty_received:       0,
    qty_issued:         0,
    dispatch_qty:       0,
    closing_balance:    0,
    reference_type:     "received_entry",
    remark:             JSON.stringify(payload),
    entered_by:         user.id,
   }).select("id").single();
   if (error) { showToast("Save failed: " + error.message, true); return; }

   // ── 2. Stock ledger update — ADD received qty to the existing stock ──
   // New Stock = Previous Stock + Received Quantity. The previous stock is
   // summed from every earlier genuine movement (see stock-balance.ts), so
   // nothing is overwritten and concurrent receivers cannot clobber each
   // other with a stale value.
   const receivedQty       = parseQty(entry.f_wt);
   const materialsText     = entry.materials.trim();
   const materialCodeText  = entry.material_code.trim();
   if (receivedQty != null) {
    const stockItem = await resolveStockItem(supabase, materialCodeText, materialsText, entry.code);
    if (stockItem) {
     const prevBal = await fetchCurrentStock(supabase, stockItem.id);
     const newBal  = prevBal + receivedQty;
     const { error: stockErr } = await supabase.from("stores_stock_ledger").insert({
      item_id:            stockItem.id,
      factory_id:         stockItem.factory_id,
      transaction_date:   entry.date,
      transaction_source: "manual",
      qty_received:       receivedQty,
      qty_issued:         0,
      dispatch_qty:       0,
      closing_balance:    newBal,
      reference_type:     "received_entry",
      reference_id:       logRow.id,
      remark:             JSON.stringify({
       source:        "Received Entry Book",
       material:      materialsText || null,
       material_code: materialCodeText || null,
       code:          entry.code || null,
       particular:    payload.particular || null,
       inv_chl_no:    payload.inv_chl_no || null,
       vehicle_no:    payload.vehicle_no || null,
       remark:        payload.remarks || null,
       qc_status:     payload.qc_status || null,
       po_no:         payload.po_no || null,
      }),
      entered_by: user.id,
     });
     if (stockErr) {
      showToast("Entry saved, but stock update failed: " + stockErr.message, true);
     } else {
      showToast("Stock updated: " + stockItem.item_name + " " + prevBal.toFixed(3) + " + " + receivedQty + " = " + newBal.toFixed(3) + " " + displayUnit(stockItem.unit, stockItem.category));
     }
    }
   }

   const nowISO = new Date().toISOString();
   const { subject, html } = buildReceivedEmail({
    date:          entry.date,
    particular:    payload.particular || null,
    transport:     payload.transport || null,
    materials:     payload.materials || null,
    vehicleNo:     payload.vehicle_no || null,
    oWt:           payload.o_wt || null,
    fWt:           payload.f_wt || null,
    bagsLoose:     payload.bags_loose || null,
    invChlNo:      payload.inv_chl_no || null,
    code:          payload.material_code || payload.code || null,
    poNo:          payload.po_no || null,
    remarks:       [payload.remarks, payload.qc_status].filter(Boolean).join(" | ") || null,
    submittedByName: "Stores",
    submittedAt:   nowISO,
   });
   void notifyEvent({
    eventType: "stores_received",
    subject,
    html,
    factoryId: itemData.factory_id,
    sheetData: {
     type: "append", target: "stores", tab: "Received",
     values: [
      entry.date,
      payload.particular || null,
      payload.transport || null,
      payload.materials || null,
      payload.vehicle_no || null,
      payload.o_wt || null,
      payload.f_wt || null,
      payload.bags_loose || null,
      payload.inv_chl_no || null,
      payload.material_code || payload.code || null,
      payload.remarks || null,
      payload.po_no || null,
      payload.qc_status || null,
      "Stores",
      nowISO,
     ],
    },
   });

   showToast("Received entry saved -- " + entry.date + " " + (entry.particular || entry.materials));
   draft.clear();
   setEntry(blankReceivedEntry(entry.date));
   loadHistory();
  } catch (e: unknown) {
   showToast("Error: " + (e instanceof Error ? e.message : String(e)), true);
  } finally { setSubmitting(false); }
 };

 return (
  <>
   {/* ── Entry form ── */}
   <div className="card">
    <h3>{editId ? "Edit Received Entry" : "Received Entry Book"}</h3>

    {editId && (
     <div style={{
      background: "#fff8e1", border: "1px solid #f57f17", borderRadius: 8,
      padding: "8px 14px", marginBottom: 12, fontSize: 13, color: "#e65100",
      fontWeight: 600,
     }}>
      Editing existing record. Save to update, or Cancel to discard.
     </div>
    )}

    {/* Row 1 — Date | Material Type | Particular / Supplier Name */}
    <div className="row3">
     <div>
      <label>Date *</label>
      <DateField value={entry.date} onChange={v => setField("date", v)} />
     </div>
     <div>
      <label>Material Type</label>
      <select value={entry.material_type}
       onChange={e => {
        const t = e.target.value as "RM" | "PM" | "FG" | "Maintenance" | "Other" | "";
        setField("material_type", t);
        setField("materials", "");
       }}>
       <option value="">-- Select type --</option>
       <option value="RM">Raw Material (RM)</option>
       <option value="PM">Packing Material (PM)</option>
       <option value="FG">Finished Goods (FG)</option>
       <option value="Maintenance">Maintenance</option>
       <option value="Other">Others</option>
      </select>
      {entry.material_type === "Other" && (
       <input type="text"
        placeholder="Describe material type..."
        value={entry.material_type_other}
        onChange={e => setField("material_type_other", e.target.value)}
        style={{ marginTop: 6 }} />
      )}
     </div>
     <div>
      <label>Particular / Supplier Name</label>
      <AutocompleteInput
       value={entry.particular}
       onChange={v => setField("particular", v)}
       suggestions={PARTICULARS_NAMES}
       placeholder="Type to search suppliers or enter manually..." />
     </div>
    </div>

    {/* Row 2 — Transport | Materials | Vehicle No. */}
    <div className="row3">
     <div>
      <label>Transport</label>
      <AutocompleteInput
       value={entry.transport}
       onChange={v => setField("transport", v)}
       suggestions={TRANSPORT_NAMES}
       placeholder="Type to search or enter manually..." />
     </div>
     <div>
      <label>
       Materials{entry.material_type && MATERIALS_BY_TYPE[entry.material_type] ? ` (${entry.material_type})` : ""}
      </label>
      <AutocompleteInput
       value={entry.materials}
       onChange={v => setField("materials", v)}
       suggestions={getMaterialsList(entry.material_type)}
       placeholder={entry.material_type && MATERIALS_BY_TYPE[entry.material_type]
        ? "Type to search " + entry.material_type + " materials..."
        : "Select Material Type first, or type to search all..."} />
     </div>
     <div>
      <label>Vehicle No.</label>
      <input type="text" placeholder="e.g. MH05EL3625"
       value={entry.vehicle_no}
       onChange={e => setField("vehicle_no", e.target.value)} />
     </div>
    </div>

    {/* Row 3 — O/WT | F/WT | Bags / Loose */}
    <div className="row3">
     <div>
      <label>O/WT (Gross Weight)</label>
      <input type="text" placeholder="e.g. 25100.000 kg or 25.100 MT"
       value={entry.o_wt}
       onChange={e => setField("o_wt", e.target.value)} />
      <div className="field-hint">Outer / gross weight from the weighbridge slip.</div>
     </div>
     <div>
      <label>F/WT (Net Weight)</label>
      <input type="text" placeholder="e.g. 24900 kg | 2034 Nos | 500 MT"
       value={entry.f_wt}
       onChange={e => setField("f_wt", e.target.value)} />
      <div className="field-hint">Final net weight — used for stock ledger update.</div>
     </div>
     <div>
      <label>Bags / Loose</label>
      <input type="text" placeholder="e.g. 996 Bags | Loose | 20 Drums | 5 Sets"
       value={entry.bags_loose}
       onChange={e => setField("bags_loose", e.target.value)} />
      <div className="field-hint">
       Bag count, drum count, or &quot;Loose&quot; if not in bags.
       Units: kg, MT, bags, nos, sets, drums, packets.
      </div>
     </div>
    </div>

    {/* Row 4 — INV No. | Material Code / Old Code | Remarks */}
    <div className="row3">
     <div>
      <label>INV No. (Invoice / Challan)</label>
      <input type="text" placeholder="e.g. AP/0049/2026-27"
       value={entry.inv_chl_no}
       onChange={e => setField("inv_chl_no", e.target.value)} />
     </div>
     <div>
      <label>Material Code / Old Code</label>
      <AutocompleteInput
       value={entry.material_code}
       onChange={v => setField("material_code", v)}
       suggestions={MATERIAL_CODE_SUGGESTIONS}
       placeholder="e.g. CRUDE_SULPHUR | BAG_CEAT_108_EXPORT | C-108..." />
      <div className="field-hint">
       Internal item code or legacy Excel code for stock ledger matching.
      </div>
     </div>
     <div>
      <label>Remarks</label>
      <input type="text" placeholder="Enter remarks..."
       value={entry.remarks}
       onChange={e => setField("remarks", e.target.value)} />
     </div>
    </div>

    {/* Row 5 — PO No. | Additional Remarks / QC Status */}
    <div className="row3">
     <div>
      <label>PO No.</label>
      <input type="text" placeholder="e.g. 34/26-27"
       value={entry.po_no}
       onChange={e => setField("po_no", e.target.value)} />
     </div>
     <div style={{ gridColumn: "span 2" }}>
      <label>Additional Remarks / QC Status</label>
      <AutocompleteInput
       value={entry.qc_status}
       onChange={v => setField("qc_status", v)}
       suggestions={QC_STATUS_SUGGESTIONS}
       placeholder="e.g. COA Received | QC Approved | COA Pending..." />
      <div className="field-hint">
       COA and QC receiving information — select from common values or type freely.
      </div>
     </div>
    </div>
   </div>

   {/* ── Action buttons ── */}
   <button className="btn btn-primary" type="button"
    disabled={submitting}
    onClick={editId ? handleUpdate : handleSave}>
    {submitting ? "Saving..." : editId ? "Update Received Entry" : "Save Received Entry"}
   </button>
   {editId && (
    <button className="btn btn-ghost" type="button"
     style={{ marginLeft: 10 }}
     onClick={cancelEdit}
     disabled={submitting}>
     Cancel Edit
    </button>
   )}

   {/* ── History table ── */}
   <div className="card" style={{ marginTop: 16 }}>
    <div className="helper-row">
     <h3 style={{ margin: 0 }}>
      Received History
      {(filterCodes.length > 0 || filterDate) ? " (filtered)" : " (all)"}
     </h3>
     <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
      {/* Date filter */}
      <input
       type="date"
       value={filterDate}
       onChange={e => setFilterDate(e.target.value)}
       style={{
        padding: "5px 10px", border: "1px solid var(--line)", borderRadius: 6,
        fontSize: 12, fontWeight: 600, cursor: "pointer",
        background: filterDate ? "var(--clay)" : "#fff",
        color: filterDate ? "#fff" : "var(--ink-soft)",
       }}
       title="Filter by date"
      />
      {/* Code filter */}
      <div style={{ position: "relative" }}>
       <button type="button"
        onClick={() => setFilterDropOpen(p => !p)}
        style={{
         padding: "6px 14px", border: "1px solid var(--line)", borderRadius: 6,
         background: filterCodes.length > 0 ? "var(--clay)" : "#fff",
         color: filterCodes.length > 0 ? "#fff" : "var(--ink-soft)",
         fontSize: 12, fontWeight: 700, cursor: "pointer",
        }}>
        Filter Code {filterCodes.length > 0 ? "(" + filterCodes.length + ")" : ""}
       </button>
       {filterDropOpen && (
        <CodeFilterDropdown
         codes={RECEIVED_CODES}
         selected={filterCodes}
         onToggle={v => setFilterCodes(prev => prev.includes(v) ? prev.filter(x => x !== v) : [...prev, v])}
         onClear={() => setFilterCodes([])}
         onClose={() => setFilterDropOpen(false)}
        />
       )}
      </div>
      {/* Clear all filters */}
      {(filterCodes.length > 0 || filterDate) && (
       <button type="button"
        onClick={() => { setFilterCodes([]); setFilterDate(""); }}
        style={{
         padding: "6px 12px", border: "1px solid var(--line)", borderRadius: 6,
         background: "#fff", color: "var(--ink-soft)",
         fontSize: 12, cursor: "pointer",
        }}>
        Clear All
       </button>
      )}
     </div>
    </div>

    {histLoading
     ? <div className="empty">Loading...</div>
     : histFiltered.length === 0
      ? <div className="empty">No entries found.</div>
      : (
       <>
        <div style={{ overflowX: "auto" }}>
         <table className="dash" style={{ minWidth: 1400 }}>
          <thead>
           <tr>
            <th>Date</th>
            <th>Type</th>
            <th>Particular / Supplier</th>
            <th>Transport</th>
            <th>Materials</th>
            <th>Vehicle No.</th>
            <th style={{ textAlign: "right" }}>O/WT</th>
            <th style={{ textAlign: "right" }}>F/WT</th>
            <th>Bags / Loose</th>
            <th>INV No.</th>
            <th>Mat. Code</th>
            <th>Remarks</th>
            <th>PO No.</th>
            <th>QC Status</th>
            <th>Action</th>
           </tr>
          </thead>
          <tbody>
           {histVisible.map(row => (
            <tr key={row.id}
             style={{ background: editId === row.id ? "var(--clay-soft)" : undefined }}>
             {/* Date + Edited badge */}
             <td style={{ whiteSpace: "nowrap" }}>
              {fmtDate(row.date)}
              {row._edited && (
               <span style={{
                display: "inline-block", marginLeft: 5,
                fontSize: 10, fontWeight: 700, padding: "1px 5px", borderRadius: 6,
                background: "#e3f2fd", color: "#1565c0",
               }}>Edited</span>
              )}
             </td>
             {/* Material Type badge */}
             <td>
              {row.material_type ? (
               <span style={{
                fontSize: 11, fontWeight: 700, padding: "2px 7px", borderRadius: 8,
                background:
                 row.material_type === "RM" ? "var(--clay-soft)"
                 : row.material_type === "PM" ? "#e3f2fd"
                 : row.material_type === "FG" ? "var(--ok-soft)"
                 : row.material_type === "Maintenance" ? "#fff8e1"
                 : "#f3e5f5",
                color:
                 row.material_type === "RM" ? "var(--clay)"
                 : row.material_type === "PM" ? "#1565c0"
                 : row.material_type === "FG" ? "var(--ok)"
                 : row.material_type === "Maintenance" ? "#f57f17"
                 : "#6a1b9a",
               }}>
               {row.material_type === "RM" ? "RM"
                : row.material_type === "PM" ? "PM"
                : row.material_type === "FG" ? "FG"
                : row.material_type === "Maintenance" ? "Maint."
                : row.material_type_other || "Other"}
               </span>
              ) : <span style={{ color: "var(--line)", fontSize: 11 }}>—</span>}
             </td>
             <td style={{ fontSize: 12, maxWidth: 140, whiteSpace: "normal" }}>{nilText(row.particular)}</td>
             <td style={{ fontSize: 12 }}>{nilText(row.transport)}</td>
             <td style={{ fontSize: 12, maxWidth: 160, whiteSpace: "normal" }}>{nilText(row.materials)}</td>
             <td style={{ fontSize: 12 }}>{nilText(row.vehicle_no)}</td>
             <td style={{ textAlign: "right", fontSize: 12 }}>{nilText(row.o_wt)}</td>
             <td style={{ textAlign: "right", fontSize: 12, fontWeight: 600 }}>{nilText(row.f_wt)}</td>
             <td style={{ fontSize: 12 }}>{nilText(row.bags_loose)}</td>
             <td style={{ fontSize: 12 }}>{nilText(row.inv_chl_no)}</td>
             <td style={{ fontSize: 12, color: "var(--clay)", fontWeight: 600 }}>
              {nilText(row.material_code || row.code)}
             </td>
             <td style={{ fontSize: 12 }}>{nilText(row.remarks)}</td>
             <td style={{ fontSize: 12 }}>{nilText(row.po_no)}</td>
             <td style={{ fontSize: 11 }}>
              {row.qc_status ? (
               <span style={{
                padding: "2px 7px", borderRadius: 8, fontSize: 11, fontWeight: 700,
                background:
                 row.qc_status.toLowerCase().includes("approv") ? "var(--ok-soft)"
                 : row.qc_status.toLowerCase().includes("reject") ? "var(--warn-soft)"
                 : row.qc_status.toLowerCase().includes("pending") ? "#fff8e1"
                 : "#f3e5f5",
                color:
                 row.qc_status.toLowerCase().includes("approv") ? "var(--ok)"
                 : row.qc_status.toLowerCase().includes("reject") ? "var(--warn)"
                 : row.qc_status.toLowerCase().includes("pending") ? "#f57f17"
                 : "#6a1b9a",
               }}>
               {row.qc_status}
               </span>
              ) : <span style={{ color: "var(--line)", fontSize: 11 }}>—</span>}
             </td>
             <td>
              <button type="button"
               onClick={() => startEdit(row)}
               style={{
                padding: "4px 10px", fontSize: 11, fontWeight: 700,
                border: "1px solid var(--clay)", borderRadius: 6,
                background: editId === row.id ? "var(--clay)" : "#fff",
                color: editId === row.id ? "#fff" : "var(--clay)",
                cursor: "pointer", whiteSpace: "nowrap",
               }}>
               {editId === row.id ? "Editing..." : "Edit"}
              </button>
             </td>
            </tr>
           ))}
          </tbody>
         </table>
        </div>
        {histFiltered.length > 10 && (
         <div style={{ textAlign: "center", padding: "12px 0 4px" }}>
          {!showAll && !needsExpand ? (
           <button type="button" onClick={() => setShowAll(true)}
            style={{
             padding: "7px 20px", fontSize: 12, fontWeight: 700, cursor: "pointer",
             border: "1px solid var(--clay)", borderRadius: 8,
             background: "var(--clay-soft)", color: "var(--clay)",
            }}>
            View All History ({histFiltered.length} records)
           </button>
          ) : (
           <button type="button" onClick={() => setShowAll(false)}
            style={{
             padding: "7px 20px", fontSize: 12, fontWeight: 700, cursor: "pointer",
             border: "1px solid var(--line)", borderRadius: 8,
             background: "#fff", color: "var(--ink-soft)",
            }}>
            Show Less
           </button>
          )}
         </div>
        )}
       </>
      )
    }
   </div>
  </>
 );
}

// =============================================================================
// TAB 4 -- SUPPLIED
// Same structure as Received but for outgoing/supplied entries.
// Code dropdown has its own list (shorter, supply-focused codes).
// =============================================================================

const SUPPLIED_CODES = [
 "Ceat108 bag",
 "M2615 bag",
 "Lanxess bag",
 "R5299 bag",
 "Apollo bag",
 "W10 bag",
 "Rubber bag",
 "JKI bag",
 "Jumbo bag",
 "old bag",
 "Export Bag",
 "Wooden Pallet",
 "Chem Grind Oil",
 "Gear oil 320",
 "Power Oil M4150",
 "ELASTO 541 OIL",
 "Magnesium Carbonate",
 "Liquid Sulphur(Molten)",
] as const;

interface SuppliedEntry {
 date: string;
 particular: string;
 transport: string;
 materials: string;
 vehicle_no: string;
 o_wt: string;
 f_wt: string;
 bags_loose: string;
 inv_chl_no: string;
 code: string;
 remarks: string;
 po_no: string;
 material_type: "RM" | "PM" | "FG" | "Maintenance" | "Other" | "";
 material_type_other: string;
}
interface SavedSuppliedRow extends SuppliedEntry { id: string; _edited?: boolean; }

function blankSuppliedEntry(date?: string): SuppliedEntry {
 return {
  date: date ?? today(), particular: "", transport: "", materials: "",
  vehicle_no: "", o_wt: "", f_wt: "", bags_loose: "",
  inv_chl_no: "", code: "", remarks: "", po_no: "",
  material_type: "", material_type_other: "",
 };
}

function SuppliedSection() {
 const { user } = useAuth();
 const { showToast } = useToast();
 const supabase = createClient();
 const pathname = usePathname();
 const draft = useFormDraft<SuppliedEntry>(draftKey(pathname, "supplied", user?.id));

 const [entry, setEntry]      = useState<SuppliedEntry>(() => draft.restored ?? blankSuppliedEntry());
 const draftSave = draft.save;
 useEffect(() => { draftSave(entry); }, [entry, draftSave]);
 const [submitting, setSubmitting] = useState(false);
 const [history, setHistory]    = useState<SavedSuppliedRow[]>([]);
 const [histLoading, setHistLoading] = useState(true);
 const [filterCodes, setFilterCodes] = useState<string[]>([]);
 const [filterDropOpen, setFilterDropOpen] = useState(false);
 const [filterDate, setFilterDate] = useState("");
 // Edit state
 const [editId, setEditId] = useState<string | null>(null);

 const setField = (k: keyof SuppliedEntry, v: string) =>
  setEntry(prev => ({ ...prev, [k]: v }));

 const startEdit = (row: SavedSuppliedRow) => {
  setEditId(row.id);
  setEntry({
   date: row.date, particular: row.particular, transport: row.transport,
   materials: row.materials, vehicle_no: row.vehicle_no, o_wt: row.o_wt,
   f_wt: row.f_wt, bags_loose: row.bags_loose, inv_chl_no: row.inv_chl_no,
   code: row.code, remarks: row.remarks, po_no: row.po_no,
   material_type: row.material_type, material_type_other: row.material_type_other,
  });
  window.scrollTo({ top: 0, behavior: "smooth" });
 };

 const cancelEdit = () => {
  setEditId(null);
  setEntry(blankSuppliedEntry(entry.date));
  draft.clear();
 };

 const loadHistory = useCallback(async () => {
  setHistLoading(true);
  // Only fetch logbook rows (qty all zero) to avoid showing duplicate stock-update rows
  const { data, error } = await supabase
   .from("stores_stock_ledger")
   .select("id, transaction_date, remark, created_at")
   .eq("reference_type", "supplied_entry")
   .eq("qty_received", 0)
   .eq("qty_issued", 0)
   .eq("dispatch_qty", 0)
   .order("transaction_date", { ascending: false })
   .order("created_at", { ascending: false })
   .limit(500);
  if (error) { showToast("Could not load: " + error.message, true); setHistLoading(false); return; }
  const rows: SavedSuppliedRow[] = [];
  for (const row of (data ?? []) as { id: string; transaction_date: string; remark: string | null; created_at: string }[]) {
   try {
    const p = JSON.parse(row.remark ?? "{}") as Partial<SuppliedEntry> & { _edited?: boolean };
    rows.push({
     id: row.id, date: row.transaction_date,
     particular: p.particular ?? "", transport: p.transport ?? "",
     materials: p.materials ?? "", vehicle_no: p.vehicle_no ?? "",
     o_wt: p.o_wt ?? "", f_wt: p.f_wt ?? "",
     bags_loose: p.bags_loose ?? "", inv_chl_no: p.inv_chl_no ?? "",
     code: p.code ?? "", remarks: p.remarks ?? "", po_no: p.po_no ?? "",
     material_type: (p.material_type as "RM" | "PM" | "FG" | "Maintenance" | "Other" | "") ?? "",
     material_type_other: (p.material_type_other as string) ?? "",
     _edited: p._edited ?? false,
    });
   } catch { /* skip */ }
  }
  setHistory(rows); setHistLoading(false);
 }, [supabase, showToast]);

 useEffect(() => { loadHistory(); }, [loadHistory]);

 const [showAll, setShowAll] = useState(false);

 const histFiltered = history.filter(r => {
  if (filterCodes.length > 0 && !filterCodes.includes(r.code)) return false;
  if (filterDate && r.date !== filterDate) return false;
  return true;
 });

 // Default: show only the 10 most recent rows. Expand when showAll or when
 // the row being edited is outside the first 10 (so it stays visible).
 const editIdxInFiltered = editId ? histFiltered.findIndex(r => r.id === editId) : -1;
 const needsExpand = editIdxInFiltered >= 10;
 const histVisible = (showAll || needsExpand) ? histFiltered : histFiltered.slice(0, 10);

 const handleUpdate = async () => {
  if (!editId || submitting) return;
  if (!entry.date) { showToast("Enter a date.", true); return; }
  if (!entry.particular.trim() && !entry.materials.trim()) {
   showToast("Enter at least Particular or Materials.", true); return;
  }
  if (!user) return;
  setSubmitting(true);
  try {
   const payload: SuppliedEntry & { _edited: boolean } = {
    date: entry.date, particular: entry.particular.trim(),
    transport: entry.transport.trim(), materials: entry.materials.trim(),
    vehicle_no: entry.vehicle_no.trim(), o_wt: entry.o_wt.trim(),
    f_wt: entry.f_wt.trim(), bags_loose: entry.bags_loose.trim(),
    inv_chl_no: entry.inv_chl_no.trim(), code: entry.code,
    remarks: entry.remarks.trim(), po_no: entry.po_no.trim(),
    material_type: entry.material_type,
    material_type_other: entry.material_type_other.trim(),
    _edited: true,
   };
   const { error } = await supabase
    .from("stores_stock_ledger")
    .update({
     transaction_date: entry.date,
     remark: JSON.stringify(payload),
    })
    .eq("id", editId);
   if (error) { showToast("Update failed: " + error.message, true); return; }

   // ── Update the linked stock movement row (deduction) ─────────────────
   // Balance is summed over genuine movement rows, so changing this row's
   // issued qty in place recalculates the stock correctly.
   const suppliedQty   = parseQty(entry.f_wt);
   const materialsText = entry.materials.trim();
   const stockItem     = await resolveStockItem(supabase, "", materialsText, entry.code);
   const { data: logRow } = await supabase
    .from("stores_stock_ledger")
    .select("id, created_at")
    .eq("id", editId)
    .maybeSingle();
   let linked = logRow
    ? await findLinkedMovementRow(supabase, editId)
    : null;
   if (!linked && logRow) {
    linked = await findLegacyMovementRow(
     supabase, "supplied_entry", logRow.created_at,
     entry.inv_chl_no.trim() || entry.code,
    );
   }
   const oldIssued = linked ? (linked.qty_issued ?? 0) : 0;

   if (stockItem && suppliedQty != null && suppliedQty > 0) {
    const curBal   = await fetchCurrentStock(supabase, stockItem.id);
    const sameItem = linked ? linked.item_id === stockItem.id : true;
    const newBal   = curBal + (linked && sameItem ? oldIssued : 0) - suppliedQty;
    if (newBal < 0) {
     showToast(
      "Cannot update: issued qty " + suppliedQty + " exceeds available stock " +
      (curBal + (linked && sameItem ? oldIssued : 0)).toFixed(3) + " " +
      displayUnit(stockItem.unit, stockItem.category) + ".", true);
     return;
    }
    const remarkJson = JSON.stringify({
     source: "Supplied Entry Book (edited)",
     material: materialsText || null,
     code: entry.code || null,
     inv_chl_no: payload.inv_chl_no || null,
     vehicle_no: payload.vehicle_no || null,
     remark: payload.remarks || null,
    });
    if (linked) {
     const { error: updErr } = await supabase
      .from("stores_stock_ledger")
      .update({
       item_id: stockItem.id,
       qty_received: 0,
       qty_issued: suppliedQty,
       transaction_date: entry.date,
       closing_balance: newBal,
       reference_id: editId,
       remark: remarkJson,
      })
      .eq("id", linked.id);
     if (updErr) {
      // Update blocked -- apply the DIFFERENCE as a fresh movement row.
      const reduce = oldIssued - suppliedQty; // >0 stock back in, <0 extra issue
      if (reduce !== 0) {
       const { error: deltaErr } = await supabase.from("stores_stock_ledger").insert({
        item_id: stockItem.id, factory_id: stockItem.factory_id,
        transaction_date: entry.date, transaction_source: "manual",
        qty_received: reduce > 0 ? reduce : 0,
        qty_issued: reduce < 0 ? -reduce : 0,
        dispatch_qty: 0, closing_balance: newBal,
        reference_type: "supplied_entry", reference_id: editId,
        remark: remarkJson, entered_by: user.id,
       });
       if (deltaErr) showToast("Stock correction failed: " + deltaErr.message, true);
      }
     }
    } else {
     const { error: insErr } = await supabase.from("stores_stock_ledger").insert({
      item_id: stockItem.id, factory_id: stockItem.factory_id,
      transaction_date: entry.date, transaction_source: "manual",
      qty_received: 0, qty_issued: suppliedQty, dispatch_qty: 0,
      closing_balance: newBal,
      reference_type: "supplied_entry", reference_id: editId,
      remark: remarkJson, entered_by: user.id,
     });
     if (insErr) showToast("Stock update failed: " + insErr.message, true);
    }
   } else if (linked) {
    // Qty removed or material no longer matched -- neutralise the deduction.
    const curBal = await fetchCurrentStock(supabase, linked.item_id);
    const newBal = curBal + oldIssued;
    const { error: updErr } = await supabase
     .from("stores_stock_ledger")
     .update({ qty_issued: 0, closing_balance: newBal })
     .eq("id", linked.id);
    if (updErr && oldIssued > 0) {
     await supabase.from("stores_stock_ledger").insert({
      item_id: linked.item_id, factory_id: linked.factory_id,
      transaction_date: entry.date, transaction_source: "manual",
      qty_received: oldIssued, qty_issued: 0, dispatch_qty: 0,
      closing_balance: newBal,
      reference_type: "supplied_entry", reference_id: editId,
      remark: JSON.stringify({ source: "Supplied Entry Book (edit reversal)" }),
      entered_by: user.id,
     });
    }
   }

   showToast("Supplied entry updated.");
   setEditId(null);
   draft.clear();
   setEntry(blankSuppliedEntry(entry.date));
   loadHistory();
  } catch (e: unknown) {
   showToast("Error: " + (e instanceof Error ? e.message : String(e)), true);
  } finally { setSubmitting(false); }
 };

 const handleSave = async () => {
  if (submitting) return; // duplicate-submit guard
  if (!entry.date) { showToast("Enter a date.", true); return; }
  if (!entry.particular.trim() && !entry.materials.trim()) {
   showToast("Enter at least Particular or Materials.", true); return;
  }
  if (!user) return;
  setSubmitting(true);
  try {
   const { data: itemData } = await supabase
    .from("stores_stock_items").select("id, factory_id")
    .eq("is_active", true).limit(1).maybeSingle();
   if (!itemData) {
    showToast("No stock items found. Run migration 027 in Supabase first.", true);
    setSubmitting(false); return;
   }
   const payload: SuppliedEntry = {
    date: entry.date, particular: entry.particular.trim(),
    transport: entry.transport.trim(), materials: entry.materials.trim(),
    vehicle_no: entry.vehicle_no.trim(), o_wt: entry.o_wt.trim(),
    f_wt: entry.f_wt.trim(), bags_loose: entry.bags_loose.trim(),
    inv_chl_no: entry.inv_chl_no.trim(), code: entry.code,
    remarks: entry.remarks.trim(), po_no: entry.po_no.trim(),
    material_type: entry.material_type,
    material_type_other: entry.material_type_other.trim(),
   };
   // -- 1. Logbook row (audit record, qty all 0) --------------------------
   // Capture the logbook row id so the movement row can back-reference it.
   const { data: logRow, error } = await supabase.from("stores_stock_ledger").insert({
    item_id: itemData.id, factory_id: itemData.factory_id,
    transaction_date: entry.date, transaction_source: "manual",
    qty_received: 0, qty_issued: 0, dispatch_qty: 0, closing_balance: 0,
    reference_type: "supplied_entry", remark: JSON.stringify(payload),
    entered_by: user.id,
   }).select("id").single();
   if (error) { showToast("Save failed: " + error.message, true); return; }

   // -- 2. Stock ledger deduction -- New Stock = Previous Stock - Issued Qty
   // prevBal is the sum of all genuine movement rows (never a stale
   // snapshot), so concurrent supplies for the same material cannot
   // corrupt each other.
   const suppliedQty   = parseQty(entry.f_wt);
   const materialsText = entry.materials.trim();
   if (suppliedQty != null) {
    const stockItem = await resolveStockItem(supabase, "", materialsText, entry.code);
    if (stockItem) {
     const prevBal = await fetchCurrentStock(supabase, stockItem.id);
     const newBal  = prevBal - suppliedQty;
     if (newBal < 0) {
      showToast(
       "Warning: issued qty " + suppliedQty + " exceeds stock " + prevBal.toFixed(3) +
       " " + displayUnit(stockItem.unit, stockItem.category) + ". Transaction saved with negative balance.",
       true);
     }
     const { error: stockErr } = await supabase.from("stores_stock_ledger").insert({
      item_id:            stockItem.id,
      factory_id:         stockItem.factory_id,
      transaction_date:   entry.date,
      transaction_source: "manual",
      qty_received:       0,
      qty_issued:         suppliedQty,
      dispatch_qty:       0,
      closing_balance:    newBal,
      reference_type:     "supplied_entry",
      reference_id:       logRow.id,
      remark: JSON.stringify({
       source: "Supplied Entry Book",
       material: materialsText || null,
       code: entry.code || null,
       particular: payload.particular || null,
       inv_chl_no: payload.inv_chl_no || null,
       vehicle_no: payload.vehicle_no || null,
       remark: payload.remarks || null,
      }),
      entered_by: user.id,
     });
     if (stockErr) {
      showToast("Entry saved, but stock deduction failed: " + stockErr.message, true);
     }
    }
   }

   const nowISO = new Date().toISOString();
   const { subject, html } = buildSuppliedEmail({
    date: entry.date, particular: payload.particular || null,
    transport: payload.transport || null, materials: payload.materials || null,
    vehicleNo: payload.vehicle_no || null, oWt: payload.o_wt || null,
    fWt: payload.f_wt || null, bagsLoose: payload.bags_loose || null,
    invChlNo: payload.inv_chl_no || null, code: payload.code || null,
    poNo: payload.po_no || null, remarks: payload.remarks || null,
    submittedByName: "Stores", submittedAt: nowISO,
   });
   void notifyEvent({
    eventType: "stores_supplied", subject, html, factoryId: itemData.factory_id,
    sheetData: {
     type: "append", target: "stores", tab: "Supplied",
     values: [
      entry.date, payload.particular || null, payload.transport || null,
      payload.materials || null, payload.vehicle_no || null, payload.o_wt || null,
      payload.f_wt || null, payload.bags_loose || null, payload.inv_chl_no || null,
      payload.code || null, payload.po_no || null, payload.remarks || null,
      "Stores", nowISO,
     ],
    },
   });

   showToast("Supplied entry saved -- " + entry.date + " " + (entry.particular || entry.materials));
   draft.clear();
   setEntry(blankSuppliedEntry(entry.date)); loadHistory();
  } catch (e: unknown) {
   showToast("Error: " + (e instanceof Error ? e.message : String(e)), true);
  } finally { setSubmitting(false); }
 };

 return (
  <>
   <div className="card">
    <h3>{editId ? "Edit Supplied Entry" : "Supplied Entry Book"}</h3>
    {editId && (
     <div style={{
      background: "#fff8e1", border: "1px solid #f57f17", borderRadius: 8,
      padding: "8px 14px", marginBottom: 12, fontSize: 13, color: "#e65100",
      fontWeight: 600,
     }}>
      Editing existing record. Save to update, or cancel to discard changes.
     </div>
    )}
    <div className="row3">
     <div>
      <label>Date *</label>
      <DateField value={entry.date} onChange={v => setField("date", v)} />
     </div>
     <div>
      <label>Material Type *</label>
      <select value={entry.material_type}
       onChange={e => {
        const t = e.target.value as "RM" | "PM" | "FG" | "Maintenance" | "Other" | "";
        setField("material_type", t);
        setField("materials", "");
       }}>
       <option value="">-- Select type --</option>
       <option value="RM">Raw Material (RM)</option>
       <option value="PM">Packing Material (PM)</option>
       <option value="FG">Finished Goods (FG)</option>
       <option value="Maintenance">Maintenance</option>
       <option value="Other">Others</option>
      </select>
      {entry.material_type === "Other" && (
       <input type="text"
        placeholder="Enter material type..."
        value={entry.material_type_other}
        onChange={e => setField("material_type_other", e.target.value)}
        style={{ marginTop: 6 }} />
      )}
     </div>
     <div>
      <label>Particular</label>
      <AutocompleteInput
       value={entry.particular}
       onChange={v => setField("particular", v)}
       suggestions={PARTICULARS_NAMES}
       placeholder="Type to search or enter manually..." />
     </div>
    </div>
    <div className="row3">
     <div>
      <label>Transport</label>
      <AutocompleteInput
       value={entry.transport}
       onChange={v => setField("transport", v)}
       suggestions={TRANSPORT_NAMES}
       placeholder="Type to search or enter manually..." />
     </div>
     <div>
      <label>Materials{entry.material_type && MATERIALS_BY_TYPE[entry.material_type] ? ` (${entry.material_type})` : ""}</label>
      <AutocompleteInput
       value={entry.materials}
       onChange={v => setField("materials", v)}
       suggestions={getMaterialsList(entry.material_type)}
       placeholder={entry.material_type && MATERIALS_BY_TYPE[entry.material_type]
        ? "Type to search " + entry.material_type + " materials..."
        : "Select Material Type first, or type to search all..."} />
     </div>
     <div>
      <label>Vehicle No.</label>
      <input type="text" placeholder="e.g. MH05EL3625"
       value={entry.vehicle_no} onChange={e => setField("vehicle_no", e.target.value)} />
     </div>
    </div>
    <div className="row3">
     <div>
      <label>O/WT</label>
      <input type="text" placeholder="e.g. 2034.000"
       value={entry.o_wt} onChange={e => setField("o_wt", e.target.value)} />
     </div>
     <div>
      <label>F/Wt</label>
      <input type="text" placeholder="e.g. 2034 Nos"
       value={entry.f_wt} onChange={e => setField("f_wt", e.target.value)} />
     </div>
     <div>
      <label>Bags / Loose</label>
      <input type="text" placeholder="e.g. Size 20x32 Printed"
       value={entry.bags_loose} onChange={e => setField("bags_loose", e.target.value)} />
     </div>
    </div>
    <div className="row3">
     <div>
      <label>INV / CHL No.</label>
      <input type="text" placeholder="e.g. AP/0049/2026-27"
       value={entry.inv_chl_no} onChange={e => setField("inv_chl_no", e.target.value)} />
     </div>
     <div>
      <label>Code</label>
      <CodeDropdown codes={SUPPLIED_CODES} value={entry.code}
       onChange={v => setField("code", v)} placeholder="-- Select code --" />
     </div>
     <div>
      <label>Remarks (free text)</label>
      <input type="text" placeholder="Enter remark manually..."
       value={entry.remarks} onChange={e => setField("remarks", e.target.value)} />
     </div>
     <div>
      <label>PO No.</label>
      <input type="text" placeholder="e.g. 34/26-27"
       value={entry.po_no} onChange={e => setField("po_no", e.target.value)} />
     </div>
    </div>
   </div>

   <button className="btn btn-primary" type="button"
    disabled={submitting} onClick={editId ? handleUpdate : handleSave}>
    {submitting ? "Saving..." : editId ? "Update Supplied Entry" : "Save Supplied Entry"}
   </button>
   {editId && (
    <button className="btn btn-ghost" type="button"
     style={{ marginLeft: 10 }}
     onClick={cancelEdit} disabled={submitting}>
     Cancel Edit
    </button>
   )}

   <div className="card" style={{ marginTop: 16 }}>
    <div className="helper-row">
     <h3 style={{ margin: 0 }}>
      Supplied History
      {(filterCodes.length > 0 || filterDate)
       ? " (filtered)"
       : " (all)"}
     </h3>
     <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
      {/* Date filter */}
      <input
       type="date"
       value={filterDate}
       onChange={e => setFilterDate(e.target.value)}
       style={{
        padding: "5px 10px", border: "1px solid var(--line)", borderRadius: 6,
        fontSize: 12, fontWeight: 600, cursor: "pointer",
        background: filterDate ? "var(--clay)" : "#fff",
        color: filterDate ? "#fff" : "var(--ink-soft)",
       }}
       title="Filter by date"
      />
      {/* Code filter */}
      <div style={{ position: "relative" }}>
       <button type="button"
        onClick={() => setFilterDropOpen(p => !p)}
        style={{
         padding: "6px 14px", border: "1px solid var(--line)", borderRadius: 6,
         background: filterCodes.length > 0 ? "var(--clay)" : "#fff",
         color: filterCodes.length > 0 ? "#fff" : "var(--ink-soft)",
         fontSize: 12, fontWeight: 700, cursor: "pointer",
        }}>
        Filter Code {filterCodes.length > 0 ? "(" + filterCodes.length + ")" : ""}
       </button>
       {filterDropOpen && (
        <CodeFilterDropdown
         codes={SUPPLIED_CODES}
         selected={filterCodes}
         onToggle={v => setFilterCodes(prev => prev.includes(v) ? prev.filter(x => x !== v) : [...prev, v])}
         onClear={() => setFilterCodes([])}
         onClose={() => setFilterDropOpen(false)}
        />
       )}
      </div>
      {/* Clear all filters */}
      {(filterCodes.length > 0 || filterDate) && (
       <button type="button"
        onClick={() => { setFilterCodes([]); setFilterDate(""); }}
        style={{
         padding: "6px 12px", border: "1px solid var(--line)", borderRadius: 6,
         background: "#fff", color: "var(--ink-soft)",
         fontSize: 12, cursor: "pointer",
        }}>
        Clear All
       </button>
      )}
     </div>
    </div>
    {histLoading ? <div className="empty">Loading...</div>
     : histFiltered.length === 0 ? <div className="empty">No entries found.</div>
     : (
      <>
      <div style={{ overflowX: "auto" }}>
       <table className="dash" style={{ minWidth: 1200 }}>
        <thead>
         <tr>
          <th>Date</th><th>Type</th><th>Particular</th><th>Transport</th>
          <th>Materials</th><th>Vehicle No.</th>
          <th style={{ textAlign: "right" }}>O/WT</th>
          <th style={{ textAlign: "right" }}>F/Wt</th>
          <th>Bags/Loose</th><th>INV/CHL No.</th>
          <th>Code</th><th>Remarks</th><th>PO No.</th>
          <th>Action</th>
         </tr>
        </thead>
        <tbody>
         {histVisible.map(row => (
          <tr key={row.id} style={{ background: editId === row.id ? "var(--clay-soft)" : undefined }}>
           <td style={{ whiteSpace: "nowrap" }}>
            {fmtDate(row.date)}
            {row._edited && (
             <span style={{
              display: "inline-block", marginLeft: 5,
              fontSize: 10, fontWeight: 700, padding: "1px 5px", borderRadius: 6,
              background: "#e3f2fd", color: "#1565c0",
             }}>Edited</span>
            )}
           </td>
           <td>
            {row.material_type ? (
             <span style={{
              fontSize: 11, fontWeight: 700, padding: "2px 7px", borderRadius: 8,
              background:
               row.material_type === "RM" ? "var(--clay-soft)"
               : row.material_type === "PM" ? "#e3f2fd"
               : row.material_type === "FG" ? "var(--ok-soft)"
               : row.material_type === "Maintenance" ? "#fff8e1"
               : "#f3e5f5",
              color:
               row.material_type === "RM" ? "var(--clay)"
               : row.material_type === "PM" ? "#1565c0"
               : row.material_type === "FG" ? "var(--ok)"
               : row.material_type === "Maintenance" ? "#f57f17"
               : "#6a1b9a",
             }}>
              {row.material_type === "RM" ? "Raw Material"
               : row.material_type === "PM" ? "Packing Material"
               : row.material_type === "FG" ? "Finished Goods"
               : row.material_type === "Maintenance" ? "Maintenance"
               : row.material_type_other || "Others"}
             </span>
            ) : <span style={{ color: "var(--line)", fontSize: 11 }}>�</span>}
           </td>
           <td style={{ fontSize: 12 }}>{nilText(row.particular)}</td>
           <td style={{ fontSize: 12 }}>{nilText(row.transport)}</td>
           <td style={{ fontSize: 12, maxWidth: 160, whiteSpace: "normal" }}>{nilText(row.materials)}</td>
           <td style={{ fontSize: 12 }}>{nilText(row.vehicle_no)}</td>
           <td style={{ textAlign: "right", fontSize: 12 }}>{nilText(row.o_wt)}</td>
           <td style={{ textAlign: "right", fontSize: 12 }}>{nilText(row.f_wt)}</td>
           <td style={{ fontSize: 12 }}>{nilText(row.bags_loose)}</td>
           <td style={{ fontSize: 12 }}>{nilText(row.inv_chl_no)}</td>
           <td style={{ fontSize: 12, color: "var(--clay)", fontWeight: 600 }}>{nilText(row.code)}</td>
           <td style={{ fontSize: 12 }}>{nilText(row.remarks)}</td>
           <td style={{ fontSize: 12 }}>{nilText(row.po_no)}</td>
           <td>
            <button type="button"
             onClick={() => startEdit(row)}
             style={{
              padding: "4px 10px", fontSize: 11, fontWeight: 700,
              border: "1px solid var(--clay)", borderRadius: 6,
              background: editId === row.id ? "var(--clay)" : "#fff",
              color: editId === row.id ? "#fff" : "var(--clay)",
              cursor: "pointer", whiteSpace: "nowrap",
             }}>
             {editId === row.id ? "Editing..." : "Edit"}
            </button>
           </td>
          </tr>
        ))}
        </tbody>
       </table>
      </div>
      {histFiltered.length > 10 && (
       <div style={{ textAlign: "center", padding: "12px 0 4px" }}>
        {!showAll && !needsExpand ? (
         <button type="button" onClick={() => setShowAll(true)}
          style={{
           padding: "7px 20px", fontSize: 12, fontWeight: 700, cursor: "pointer",
           border: "1px solid var(--clay)", borderRadius: 8,
           background: "var(--clay-soft)", color: "var(--clay)",
          }}>
          View All History ({histFiltered.length} records)
         </button>
        ) : (
         <button type="button" onClick={() => setShowAll(false)}
          style={{
           padding: "7px 20px", fontSize: 12, fontWeight: 700, cursor: "pointer",
           border: "1px solid var(--line)", borderRadius: 8,
           background: "#fff", color: "var(--ink-soft)",
          }}>
          Show Less
         </button>
        )}
       </div>
      )}
      </>
    )}
   </div>
  </>
);
}
// =============================================================================
// =============================================================================
// TAB 5 -- DAILY PRODUCTION
//
// NEW FLOW (batch-number driven):
//  1. Store Incharge enters a Batch Number.
//  2. System looks up finalized pulveriser_job_cards where material_code or
//     job_number matches the batch number (status = 'finalized').
//  3. All production details are fetched automatically and shown read-only:
//     product (party_code), machine, shift, job date, planned MT, actual MT,
//     oil issued, sulphur supplier/lot, hourly readings (bags per batch).
//  4. Store can only enter: record date + stores note/remark.
//  5. Save stores a structured record in stores_stock_ledger
//     (reference_type = 'daily_prod') so history is preserved.
//  6. Edit mode lets Stores correct the date and remark only.
//     All production data re-fetched from the job card on edit.
//
// Legacy rows (saved before this change with manual bag counts) are shown in
// the history table with a "Legacy" tag and their original DAILY_PROD_COLS
// values displayed; they are not editable in the new form.
// =============================================================================

// -- Legacy DAILY_PROD_COLS kept ONLY for reading old history rows ---------
interface DailyProdCol {
 key: string;
 label: string;
 shortLabel: string;
 bagKg: number;
 colGroup: "25kg" | "50kg" | "250kg";
}
const DAILY_PROD_COLS: DailyProdCol[] = [
 { key: "ceat_108_export",  label: "CEAT 108 / EXPORT",                        shortLabel: "CEAT 108",  bagKg: 25,  colGroup: "25kg"  },
 { key: "m2615",            label: "M2615",                                     shortLabel: "M2615",     bagKg: 25,  colGroup: "25kg"  },
 { key: "plain_2615",       label: "PLAIN-2615",                                shortLabel: "PLAIN-2615",bagKg: 25,  colGroup: "25kg"  },
 { key: "apollo_160108",    label: "APOLLO 160108",                             shortLabel: "APOLLO",    bagKg: 25,  colGroup: "25kg"  },
 { key: "lanxess",          label: "LANXESS",                                   shortLabel: "LANXESS",   bagKg: 25,  colGroup: "25kg"  },
 { key: "ceat_r5299",       label: "CEAT R5299",                                shortLabel: "CEAT R5299",bagKg: 25,  colGroup: "25kg"  },
 { key: "plain_we10_sa",    label: "PLAIN / WE-10 / S.A. EXPORT / Plain Lanxess",shortLabel: "PLAIN/WE-10",bagKg: 25,colGroup: "25kg"},
 { key: "jki_108",          label: "JKI-108",                                   shortLabel: "JKI-108",   bagKg: 50,  colGroup: "50kg"  },
 { key: "old_bags_shakti",  label: "OLD BAGS (SHAKTI)",                         shortLabel: "OLD BAGS",  bagKg: 50,  colGroup: "50kg"  },
 { key: "rubber_maker_50kg",label: "RUBBER MAKER 50 KG",                        shortLabel: "RUBBER 50", bagKg: 50,  colGroup: "50kg"  },
 { key: "sulphur_gain",     label: "Sulphur Powder (Gain Formulation)",         shortLabel: "SUL GAIN",  bagKg: 50,  colGroup: "50kg"  },
 { key: "jumbo_bag",        label: "JUMBO BAG (500 KG)",                        shortLabel: "JUMBO",     bagKg: 250, colGroup: "250kg" },
 { key: "export_plan_25kg", label: "Export Plan Bag W/O 25 Kg",                 shortLabel: "EXP PLAN",  bagKg: 25,  colGroup: "25kg"  },
];

// -- New types for batch-driven entries ------------------------------------

/** Production data auto-fetched from a finalized job card + hourly readings */
interface FetchedBatchData {
 job_card_id: string;
 job_number: string | null;
 machine_number: string | null;
 shift: string | null;
 job_date: string | null;
 product: string | null;          // party_code (e.g. "Ceat 108")
 planned_mt: number | null;
 actual_mt: number | null;
 oil_issued_kg: number | null;
 sulphur_supplier: string | null;
 sulphur_lot: string | null;
 // From hourly readings
 total_bags: number;               // sum of bags across all readings
 readings: {
  batch_no: string | null;
  bags: number | null;
  reading_date: string | null;
  start_time: string | null;
  stop_time: string | null;
  total_hours: number | null;
 }[];
}

/** Saved ledger row � v2 (batch-driven). Stored as JSON in remark. */
interface SavedDailyProdRowV2 {
 id: string;
 version: 2;
 batch_no: string;
 record_date: string;
 job_card_id: string;
 job_number: string | null;
 product: string | null;
 machine_number: string | null;
 shift: string | null;
 job_date: string | null;
 planned_mt: number | null;
 actual_mt: number | null;
 oil_issued_kg: number | null;
 sulphur_supplier: string | null;
 sulphur_lot: string | null;
 total_bags: number;
 store_remark: string;
}

/** Legacy v1 row (manual bag counts) */
interface SavedDailyProdRow {
 id: string;
 date: string;
 values: Record<string, number>;
 total_mt: number;
}

/** Union � what we show in history */
type DailyProdHistoryRow =
 | (SavedDailyProdRowV2 & { legacy: false })
 | (SavedDailyProdRow   & { legacy: true  });

interface DailyProdDraft { batchNo: string; recordDate: string; storeRemark: string }

function DailyProductionSection() {
 const { user } = useAuth();
 const { showToast } = useToast();
 const supabase = createClient();
 const pathname = usePathname();
 const draft = useFormDraft<DailyProdDraft>(draftKey(pathname, "daily_prod", user?.id));

 // -- Batch number input --------------------------------------------------
 const [batchNo, setBatchNo]     = useState(() => draft.restored?.batchNo ?? "");
 const [fetching, setFetching]   = useState(false);
 const [fetchError, setFetchError] = useState<string | null>(null);
 const [fetched, setFetched]     = useState<FetchedBatchData | null>(null);

 // -- Store-editable fields -----------------------------------------------
 const [recordDate, setRecordDate]   = useState(() => draft.restored?.recordDate ?? today());
 const [storeRemark, setStoreRemark] = useState(() => draft.restored?.storeRemark ?? "");

 const draftSave = draft.save;
 useEffect(() => { draftSave({ batchNo, recordDate, storeRemark }); }, [batchNo, recordDate, storeRemark, draftSave]);

 // -- Save / edit state ---------------------------------------------------
 const [submitting, setSubmitting] = useState(false);
 const [editId, setEditId]         = useState<string | null>(null);

 // -- History -------------------------------------------------------------
 const [history, setHistory]       = useState<DailyProdHistoryRow[]>([]);
 const [histLoading, setHistLoading] = useState(true);

 // -- Fetch job card by batch number -------------------------------------
 const fetchBatch = async (bn: string) => {
  const trimmed = bn.trim();
  if (!trimmed) return;
  setFetching(true);
  setFetchError(null);
  setFetched(null);

  try {
   // Search finalized job cards: material_code or job_number matches the batch no
   const { data: cards, error: cardErr } = await supabase
    .from("pulveriser_job_cards")
    .select("*")
    .eq("status", "finalized")
    .or(`material_code.ilike.%${trimmed}%,job_number.eq.${trimmed}`)
    .order("created_at", { ascending: false })
    .limit(5);

   if (cardErr) { setFetchError("Search failed: " + cardErr.message); return; }
   if (!cards || cards.length === 0) {
    setFetchError("No finalized Job Card found for batch number \"" + trimmed + "\". QC must finalize the card first.");
    return;
   }

   // Use the most recent match
   const card = cards[0] as import("@/lib/types").PulveriserJobCard;

   // Fetch hourly readings for this card
   const { data: readings } = await supabase
    .from("pulveriser_hourly_readings")
    .select("batch_no, bags, reading_date, start_time, stop_time, total_hours")
    .eq("job_card_id", card.id)
    .order("reading_date", { ascending: true });

   const rList = (readings ?? []) as {
    batch_no: string | null; bags: number | null; reading_date: string | null;
    start_time: string | null; stop_time: string | null; total_hours: number | null;
   }[];

   const totalBags = rList.reduce((s, r) => s + (r.bags ?? 0), 0);

   setFetched({
    job_card_id:      card.id,
    job_number:       card.job_number,
    machine_number:   card.machine_number,
    shift:            card.shift,
    job_date:         card.job_date,
    product:          card.party_code ?? card.material_code,
    planned_mt:       card.planned_production_mt,
    actual_mt:        card.actual_production_mt,
    oil_issued_kg:    card.oil_issued_kg,
    sulphur_supplier: card.sulphur_supplier,
    sulphur_lot:      card.sulphur_lot_number,
    total_bags:       totalBags,
    readings:         rList,
   });
  } catch (e: unknown) {
   setFetchError("Error: " + (e instanceof Error ? e.message : String(e)));
  } finally {
   setFetching(false);
  }
 };

 const clearFetch = () => {
  setBatchNo("");
  setFetched(null);
  setFetchError(null);
  setStoreRemark("");
  setEditId(null);
 };

 // -- Load history --------------------------------------------------------
 const loadHistory = useCallback(async () => {
  setHistLoading(true);
  const { data, error } = await supabase
   .from("stores_stock_ledger")
   .select("id, transaction_date, remark")
   .eq("reference_type", "daily_prod")
   .order("transaction_date", { ascending: false })
   .order("created_at", { ascending: false })
   .limit(120);

  if (error) { showToast("Could not load history: " + error.message, true); setHistLoading(false); return; }

  const rows: DailyProdHistoryRow[] = [];
  for (const row of (data ?? []) as { id: string; transaction_date: string; remark: string | null }[]) {
   try {
    const p = JSON.parse(row.remark ?? "{}") as Record<string, unknown>;
    if (p.version === 2) {
     // New batch-driven row
     rows.push({
      legacy: false,
      id:               row.id,
      version:          2,
      batch_no:         String(p.batch_no ?? ""),
      record_date:      String(p.record_date ?? row.transaction_date),
      job_card_id:      String(p.job_card_id ?? ""),
      job_number:       (p.job_number as string | null) ?? null,
      product:          (p.product as string | null) ?? null,
      machine_number:   (p.machine_number as string | null) ?? null,
      shift:            (p.shift as string | null) ?? null,
      job_date:         (p.job_date as string | null) ?? null,
      planned_mt:       (p.planned_mt as number | null) ?? null,
      actual_mt:        (p.actual_mt as number | null) ?? null,
      oil_issued_kg:    (p.oil_issued_kg as number | null) ?? null,
      sulphur_supplier: (p.sulphur_supplier as string | null) ?? null,
      sulphur_lot:      (p.sulphur_lot as string | null) ?? null,
      total_bags:       Number(p.total_bags ?? 0),
      store_remark:     String(p.store_remark ?? ""),
     });
    } else {
     // Legacy manual row
     rows.push({
      legacy: true,
      id:       row.id,
      date:     row.transaction_date,
      values:   (p.values as Record<string, number>) ?? {},
      total_mt: Number(p.total_mt ?? 0),
     });
    }
   } catch { /* skip */ }
  }
  setHistory(rows);
  setHistLoading(false);
 }, [supabase, showToast]);

 useEffect(() => { loadHistory(); }, [loadHistory]);

 // -- Load a v2 row into edit mode ----------------------------------------
 const startEdit = async (row: SavedDailyProdRowV2 & { legacy: false }) => {
  setBatchNo(row.batch_no);
  setRecordDate(row.record_date);
  setStoreRemark(row.store_remark);
  setEditId(row.id);
  // Re-fetch production data so it reflects any QC updates
  await fetchBatch(row.batch_no);
  window.scrollTo({ top: 0, behavior: "smooth" });
 };

 const cancelEdit = () => {
  clearFetch();
  setRecordDate(today());
 };

 // -- Save ----------------------------------------------------------------
 const handleSave = async () => {
  if (!fetched) { showToast("Enter a Batch Number and load the production data first.", true); return; }
  if (!recordDate) { showToast("Select a record date.", true); return; }
  if (!user) return;

  setSubmitting(true);
  try {
   const payload: Omit<SavedDailyProdRowV2, "id"> = {
    version:          2,
    batch_no:         batchNo.trim(),
    record_date:      recordDate,
    job_card_id:      fetched.job_card_id,
    job_number:       fetched.job_number,
    product:          fetched.product,
    machine_number:   fetched.machine_number,
    shift:            fetched.shift,
    job_date:         fetched.job_date,
    planned_mt:       fetched.planned_mt,
    actual_mt:        fetched.actual_mt,
    oil_issued_kg:    fetched.oil_issued_kg,
    sulphur_supplier: fetched.sulphur_supplier,
    sulphur_lot:      fetched.sulphur_lot,
    total_bags:       fetched.total_bags,
    store_remark:     storeRemark.trim(),
   };

   // Need item_id FK anchor (used in both branches)
   const { data: itemData } = await supabase
    .from("stores_stock_items").select("id, factory_id")
    .eq("is_active", true).eq("category", "finished_good")
    .limit(1).maybeSingle();
   if (!itemData) { showToast("No stock items found. Run migrations 027 and 031 first.", true); return; }

   const ledgerRow = {
    item_id:            itemData.id,
    factory_id:         itemData.factory_id,
    transaction_date:   recordDate,
    transaction_source: "manual" as const,
    qty_received:       fetched.actual_mt != null ? fetched.actual_mt : 0,
    qty_issued:         0,
    dispatch_qty:       0,
    closing_balance:    0,
    reference_type:     "daily_prod",
    remark:             JSON.stringify(payload),
    entered_by:         user.id,
   };

   if (editId) {
    // Try UPDATE first (works if migration 047 is deployed).
    // Falls back to DELETE + INSERT if UPDATE is not permitted.
    const { error: updErr } = await supabase
     .from("stores_stock_ledger")
     .update({ transaction_date: recordDate, remark: JSON.stringify(payload) })
     .eq("id", editId);

    if (updErr) {
     // UPDATE blocked (migration 047 not yet deployed) � try delete + re-insert
     const { error: delErr } = await supabase
      .from("stores_stock_ledger")
      .delete()
      .eq("id", editId);

     if (delErr) {
      // Both UPDATE and DELETE blocked � guide user to run the migration
      showToast(
       "Edit requires a one-time DB setup. Visit /api/migrate-047 in your browser to apply it, then try again.",
       true
      );
      return;
     }
     const { error: insErr } = await supabase.from("stores_stock_ledger").insert(ledgerRow);
     if (insErr) { showToast("Update failed (re-insert): " + insErr.message, true); return; }
    }

    showToast("Updated -- Batch " + payload.batch_no + " (" + payload.product + ")");
    setEditId(null);
   } else {
    const { error } = await supabase.from("stores_stock_ledger").insert(ledgerRow);
    if (error) { showToast("Save failed: " + error.message, true); return; }
    showToast("Saved -- Batch " + payload.batch_no + " | " + payload.product + " | " + (payload.actual_mt != null ? (payload.actual_mt * 1000).toFixed(0) : "?") + " kg");
   }
   draft.clear();
   clearFetch();
   setRecordDate(today());
   loadHistory();
  } catch (e: unknown) {
   showToast("Error: " + (e instanceof Error ? e.message : String(e)), true);
  } finally { setSubmitting(false); }
 };

 // -- Render ---------------------------------------------------------------
 return (
  <>
   {/* -- Entry form -- */}
   <div className="card">
    <h3>{editId ? "Edit Daily Production Record" : "Daily Production � Batch Lookup"}</h3>

    {/* Edit mode banner */}
    {editId && (
     <div style={{
      background: "var(--warn-soft)", border: "1px solid var(--warn)",
      borderRadius: 8, padding: "10px 14px", marginBottom: 14,
      display: "flex", justifyContent: "space-between", alignItems: "center",
     }}>
      <span style={{ fontSize: 13, fontWeight: 700, color: "var(--warn)" }}>
       Editing existing record � only Record Date and Store Remark are editable.
      </span>
      <button type="button" className="btn btn-ghost"
       style={{ width: "auto", padding: "6px 14px", marginTop: 0, fontSize: 12 }}
       onClick={cancelEdit}>
       Cancel Edit
      </button>
     </div>
    )}

    {/* Step 1 � Batch Number input */}
    <div style={{ marginBottom: 14 }}>
     <label style={{ fontWeight: 700 }}>Batch Number *</label>
     <div style={{ display: "flex", gap: 8, alignItems: "flex-start", flexWrap: "wrap" }}>
      <input
       type="text"
       placeholder="Enter Batch Number (e.g. 164, Ex61, JB-045)..."
       value={batchNo}
       onChange={e => { setBatchNo(e.target.value); setFetched(null); setFetchError(null); }}
       onKeyDown={e => { if (e.key === "Enter") fetchBatch(batchNo); }}
       style={{ flex: 1, minWidth: 220 }}
      />
      <button type="button" className="btn btn-secondary"
       style={{ width: "auto", padding: "10px 18px", marginTop: 0 }}
       disabled={fetching || !batchNo.trim()}
       onClick={() => fetchBatch(batchNo)}>
       {fetching ? "Searching..." : "Load Details"}
      </button>
      {(fetched || fetchError) && (
       <button type="button" className="btn btn-ghost"
        style={{ width: "auto", padding: "10px 14px", marginTop: 0, fontSize: 12 }}
        onClick={clearFetch}>
        Clear
       </button>
      )}
     </div>
     <div className="field-hint" style={{ marginTop: 4 }}>
      Enter the Job Number or Batch/Material Code. All production details will be fetched automatically from the finalized QC Job Card.
     </div>
    </div>

    {/* Error state */}
    {fetchError && (
     <div style={{
      padding: "12px 14px", borderRadius: 8, marginBottom: 14,
      background: "var(--warn-soft)", color: "var(--warn)",
      fontSize: 13, fontWeight: 600, border: "1px solid var(--warn)",
     }}>
      {fetchError}
     </div>
    )}

    {/* Step 2 � Auto-fetched production details (read-only) */}
    {fetched && (
     <>
      <div style={{
       background: "var(--ok-soft)", border: "1px solid var(--ok)",
       borderRadius: 8, padding: "12px 14px", marginBottom: 14,
       fontSize: 12, color: "var(--ok)", fontWeight: 700,
      }}>
       ? Production data loaded from finalized QC Job Card � all fields are read-only.
      </div>

      {/* Production info grid */}
      <div style={{
       display: "grid", gridTemplateColumns: "1fr 1fr",
       gap: "6px 16px", fontSize: 13, lineHeight: 1.8,
       padding: "12px 14px", background: "var(--panel)",
       borderRadius: 8, marginBottom: 14, border: "1px solid var(--line)",
      }}>
       <div><b>Product:</b>{" "}
        <span style={{ fontWeight: 700, color: "var(--clay)" }}>
         {fetched.product ?? "N/A"}
        </span>
       </div>
       <div><b>Job Number:</b> {fetched.job_number ?? "N/A"}</div>
       <div><b>Machine:</b> {fetched.machine_number ?? "N/A"}</div>
       <div><b>Shift:</b> {fetched.shift ?? "N/A"}</div>
       <div><b>Job Date:</b> {fmtDate(fetched.job_date)}</div>
       <div><b>Total Bags:</b>{" "}
        <span style={{ fontWeight: 700, color: "var(--clay)" }}>
         {fetched.total_bags} bags
        </span>
       </div>
       <div><b>Planned Production:</b> {fetched.planned_mt != null ? (fetched.planned_mt * 1000) + " kg" : "N/A"}</div>
       <div><b>Actual Production:</b>{" "}
        <span style={{ fontWeight: 700, color: "var(--ok)" }}>
         {fetched.actual_mt != null ? (fetched.actual_mt * 1000) + " kg" : "N/A"}
        </span>
       </div>
       <div><b>Oil Issued:</b> {fetched.oil_issued_kg != null ? fetched.oil_issued_kg + " kg" : "N/A"}</div>
       <div><b>Sulphur Supplier:</b> {fetched.sulphur_supplier ?? "N/A"}</div>
       <div><b>Sulphur Lot:</b> {fetched.sulphur_lot ?? "N/A"}</div>
       <div style={{ gridColumn: "1 / -1", marginTop: 4, paddingTop: 6,
        borderTop: "1px solid var(--line)", fontSize: 11,
        color: "var(--ink-soft)", fontStyle: "italic" }}>
        QC Status: Finalized ? � Production data is locked and cannot be changed.
       </div>
      </div>

      {/* Hourly readings breakdown */}
      {fetched.readings.length > 0 && (
       <div style={{ marginBottom: 14 }}>
        <div style={{ fontSize: 12, fontWeight: 700, color: "var(--ink-soft)",
         textTransform: "uppercase", marginBottom: 6 }}>
         Hourly Readings ({fetched.readings.length} entries)
        </div>
        <div style={{ overflowX: "auto" }}>
         <table className="dash" style={{ minWidth: 480 }}>
          <thead>
           <tr>
            <th style={{ fontSize: 11 }}>Date</th>
            <th style={{ fontSize: 11 }}>Start</th>
            <th style={{ fontSize: 11 }}>Stop</th>
            <th style={{ fontSize: 11, textAlign: "right" }}>Hours</th>
            <th style={{ fontSize: 11 }}>Batch No</th>
            <th style={{ fontSize: 11, textAlign: "right" }}>Bags</th>
           </tr>
          </thead>
          <tbody>
           {fetched.readings.map((r, idx) => (
            <tr key={idx}>
             <td style={{ whiteSpace: "nowrap", fontSize: 12 }}>{fmtDate(r.reading_date)}</td>
             <td style={{ fontSize: 12 }}>{r.start_time ?? "�"}</td>
             <td style={{ fontSize: 12 }}>{r.stop_time ?? "�"}</td>
             <td style={{ textAlign: "right", fontSize: 12 }}>{r.total_hours ?? "�"}</td>
             <td style={{ fontSize: 12 }}>{r.batch_no ?? "�"}</td>
             <td style={{ textAlign: "right", fontWeight: 600, fontSize: 12 }}>{r.bags ?? 0}</td>
            </tr>
           ))}
           <tr style={{ background: "var(--clay-soft)", borderTop: "2px solid var(--line)" }}>
            <td colSpan={5} style={{ fontWeight: 700, fontSize: 12 }}>TOTAL BAGS</td>
            <td style={{ textAlign: "right", fontWeight: 700, fontSize: 13 }}>{fetched.total_bags}</td>
           </tr>
          </tbody>
         </table>
        </div>
       </div>
      )}

      {/* Step 3 � Store-editable fields */}
      <div style={{
       border: "2px solid var(--clay)", borderRadius: 8,
       padding: "14px 16px", marginBottom: 4,
      }}>
       <div style={{ fontSize: 11, fontWeight: 700, color: "var(--clay)",
        textTransform: "uppercase", marginBottom: 10 }}>
        Store Incharge Fields (editable)
       </div>
       <div className="row2">
        <div>
         <label>Record Date *</label>
         <DateField value={recordDate}
          onChange={setRecordDate}
          style={{ maxWidth: 200 }} />
         <div className="field-hint">Date this record is being logged for.</div>
        </div>
        <div>
         <label>Store Remark</label>
         <input type="text"
          placeholder="Optional note..."
          value={storeRemark}
          onChange={e => setStoreRemark(e.target.value)} />
        </div>
       </div>
      </div>
     </>
    )}
   </div>

   {fetched && (
    <button className="btn btn-primary" type="button"
     disabled={submitting || !fetched}
     onClick={handleSave}>
     {submitting ? "Saving..." : editId ? "Update Record" : "Save Production Record"}
    </button>
   )}

   {/* -- History table -- */}
   <div className="card" style={{ marginTop: 16 }}>
    <h3>Daily Production History</h3>
    {histLoading
     ? <div className="empty">Loading...</div>
     : history.length === 0
      ? <div className="empty">No records yet.</div>
      : (
       <div style={{ overflowX: "auto" }}>
        <table className="dash" style={{ minWidth: 760 }}>
         <thead>
          <tr>
           <th>Record Date</th>
           <th>Batch No</th>
           <th>Product</th>
           <th>Machine</th>
           <th>Shift</th>
           <th style={{ textAlign: "right" }}>Bags</th>
           <th style={{ textAlign: "right" }}>Actual kg</th>
           <th>Remark</th>
           <th></th>
          </tr>
         </thead>
         <tbody>
          {history.map(row => {
           if (row.legacy) {
            // Legacy manual row � display old data, no edit
            const legacyMt = row.total_mt;
            return (
             <tr key={row.id} style={{ background: "#f8f8f8" }}>
              <td style={{ whiteSpace: "nowrap", fontSize: 12 }}>{fmtDate(row.date)}</td>
              <td colSpan={6} style={{ fontSize: 11, color: "var(--ink-soft)", fontStyle: "italic" }}>
               Legacy entry � {DAILY_PROD_COLS.filter(c => (row.values[c.key] ?? 0) > 0)
                .map(c => c.shortLabel + ": " + row.values[c.key])
                .join(" | ")}
              </td>
              <td style={{ textAlign: "right", fontSize: 12, fontWeight: 600 }}>
               {(legacyMt * 1000).toFixed(0)} kg
              </td>
              <td>
               <span style={{
                fontSize: 10, padding: "2px 6px", borderRadius: 4,
                background: "var(--line)", color: "var(--ink-soft)",
               }}>Legacy</span>
              </td>
             </tr>
            );
           }
           // New v2 row
           return (
            <tr key={row.id} style={{ background: editId === row.id ? "var(--warn-soft)" : undefined }}>
             <td style={{ whiteSpace: "nowrap", fontWeight: 600 }}>{fmtDate(row.record_date)}</td>
             <td style={{ fontWeight: 700, color: "var(--clay)" }}>{row.batch_no}</td>
             <td style={{ fontSize: 12 }}>{row.product ?? "N/A"}</td>
             <td style={{ fontSize: 12 }}>{row.machine_number ?? "�"}</td>
             <td style={{ fontSize: 12 }}>{row.shift ?? "�"}</td>
             <td style={{ textAlign: "right", fontWeight: 600 }}>{row.total_bags}</td>
             <td style={{ textAlign: "right", fontWeight: 700, color: "var(--ok)" }}>
              {row.actual_mt != null ? (row.actual_mt * 1000).toFixed(0) : "�"}
             </td>
             <td style={{ fontSize: 11, color: "var(--ink-soft)" }}>{row.store_remark || "�"}</td>
             <td>
              <button type="button"
               onClick={() => startEdit(row)}
               style={{
                padding: "3px 10px", fontSize: 11, fontWeight: 700,
                border: "1px solid var(--clay)", borderRadius: 6,
                background: editId === row.id ? "var(--warn)" : "var(--clay-soft)",
                color: editId === row.id ? "#fff" : "var(--clay)",
                cursor: "pointer", whiteSpace: "nowrap",
               }}>
               {editId === row.id ? "Editing" : "Edit"}
              </button>
             </td>
            </tr>
           );
          })}
         </tbody>
        </table>
       </div>
      )
    }
   </div>
  </>
 );
}

// Mirrors the DAILY DISPATCH 2026-27 tab in the DPR Excel.
// Columns (B through O + TOTAL MT):
//  B CEAT 108/EXPORT   25 kg bags
//  C M2615        25 kg bags
//  D PLAIN-2615      25 kg bags
//  E APOLLO 160108    25 kg bags
//  F LANXESS       25 kg bags
//  G CEAT R5299      25 kg bags
//  H PLAIN/WE-10     25 kg bags
//  I Lanxess 2% Oil    25 kg bags
//  J JKI-108       50 kg bags
//  K OLD BAGS 50 KG    50 kg bags
//  L RUBBER MAKER 50 KG  50 kg bags
//  M Sulphur Powder for Pesticide Formulation 50 kg bags
//  N JUMBO BAG-500 KG   550 kg bags
//  O Export Plan Bag W/O 25 Kg 25 kg bags
//
// TOTAL MT formula (from Excel):
//  =(B*25+C*25+D*25+E*25+F*25+G*25+H*25+I*25+O*25)/1000
//  +(J*50+K*50+L*50+M*50)/1000
//  +(N*550)/1000
// =============================================================================

interface DailyDispatchCol {
 key: string;
 label: string;
 shortLabel: string;
 bagKg: number;
}

const DAILY_DISPATCH_COLS: DailyDispatchCol[] = [
 { key: "ceat_108_export", label: "CEAT 108/EXPORT",             shortLabel: "CEAT 108",  bagKg: 25 },
 { key: "m2615",      label: "M2615",                  shortLabel: "M2615",   bagKg: 25 },
 { key: "plain_2615",    label: "PLAIN-2615",                shortLabel: "PLAIN-2615", bagKg: 25 },
 { key: "apollo_160108",  label: "APOLLO 160108",              shortLabel: "APOLLO",   bagKg: 25 },
 { key: "lanxess",     label: "LANXESS",                 shortLabel: "LANXESS",  bagKg: 25 },
 { key: "ceat_r5299",    label: "CEAT R5299",                shortLabel: "CEAT R5299", bagKg: 25 },
 { key: "plain_we10",    label: "PLAIN / WE-10",              shortLabel: "PLAIN/WE-10",bagKg: 25 },
 { key: "lanxess_2pct_oil", label: "Lanxess 2% Oil",              shortLabel: "LANX 2%",  bagKg: 25 },
 { key: "jki_108",     label: "JKI-108",                 shortLabel: "JKI-108",  bagKg: 50 },
 { key: "old_bags_50kg",  label: "OLD BAGS 50 KG",              shortLabel: "OLD 50",   bagKg: 50 },
 { key: "rubber_maker_50kg",label: "RUBBER MAKER 50 KG",            shortLabel: "RUBBER 50", bagKg: 50 },
 { key: "sulphur_pesticide",label: "Sulphur Powder for Pesticide Formulation", shortLabel: "SUL PEST",  bagKg: 50 },
 { key: "jumbo_bag_500kg", label: "JUMBO BAG-500 KG",             shortLabel: "JUMBO 500", bagKg: 550 },
 { key: "export_plan_25kg", label: "Export Plan Bag W/O 25 Kg",        shortLabel: "EXP PLAN",  bagKg: 25 },
];

// Keys grouped by bag weight for the formula
const DISPATCH_25KG = ["ceat_108_export","m2615","plain_2615","apollo_160108",
             "lanxess","ceat_r5299","plain_we10","lanxess_2pct_oil","export_plan_25kg"];
const DISPATCH_50KG = ["jki_108","old_bags_50kg","rubber_maker_50kg","sulphur_pesticide"];
const DISPATCH_550KG = ["jumbo_bag_500kg"];

type DailyDispatchRow = Record<string, string> & { date: string };

interface SavedDailyDispatchRow {
 id: string;
 date: string;
 values: Record<string, number>;
 total_mt: number;
}

/** Excel formula:
 * =(B*25+C*25+D*25+E*25+F*25+G*25+H*25+I*25+O*25)/1000
 * +(J*50+K*50+L*50+M*50)/1000
 * +(N*550)/1000
 */
function calcDispatchTotalMt(vals: Record<string, string>): number {
 const n = (k: string) => Number(vals[k]) || 0;
 const sum25 = DISPATCH_25KG.reduce((s, k) => s + n(k), 0);
 const sum50 = DISPATCH_50KG.reduce((s, k) => s + n(k), 0);
 const sum550 = DISPATCH_550KG.reduce((s, k) => s + n(k), 0);
 return (sum25 * 25) / 1000 + (sum50 * 50) / 1000 + (sum550 * 550) / 1000;
}

function blankDispatchRow(): DailyDispatchRow {
 const row: DailyDispatchRow = { date: today() };
 DAILY_DISPATCH_COLS.forEach(c => { row[c.key] = ""; });
 return row;
}

function DailyDispatchSection() {
 const { user } = useAuth();
 const { showToast } = useToast();
 const supabase = createClient();
 const pathname = usePathname();
 const draft = useFormDraft<DailyDispatchRow>(draftKey(pathname, "daily_dispatch", user?.id));

 const [entry, setEntry]       = useState<DailyDispatchRow>(() => draft.restored ?? blankDispatchRow());
 const draftSave = draft.save;
 useEffect(() => { draftSave(entry); }, [entry, draftSave]);
 const [submitting, setSubmitting]  = useState(false);
 const [history, setHistory]     = useState<SavedDailyDispatchRow[]>([]);
 const [histLoading, setHistLoading] = useState(true);

 const totalMt = calcDispatchTotalMt(entry);

 const setField = (key: string, val: string) =>
  setEntry(prev => ({ ...prev, [key]: val }));

 const loadHistory = useCallback(async () => {
  setHistLoading(true);
  const { data, error } = await supabase
   .from("stores_stock_ledger")
   .select("id, transaction_date, remark")
   .eq("reference_type", "daily_dispatch")
   .order("transaction_date", { ascending: false })
   .order("created_at", { ascending: false })
   .limit(90);
  if (error) {
   showToast("Could not load history: " + error.message, true);
   setHistLoading(false); return;
  }
  const rows: SavedDailyDispatchRow[] = [];
  for (const row of (data ?? []) as { id: string; transaction_date: string; remark: string | null }[]) {
   try {
    const p = JSON.parse(row.remark ?? "{}") as { values?: Record<string, number>; total_mt?: number };
    rows.push({
     id: row.id, date: row.transaction_date,
     values: p.values ?? {}, total_mt: p.total_mt ?? 0,
    });
   } catch { /* skip */ }
  }
  setHistory(rows); setHistLoading(false);
 }, [supabase, showToast]);

 useEffect(() => { loadHistory(); }, [loadHistory]);

 const handleSave = async () => {
  if (!entry.date) { showToast("Enter a date.", true); return; }
  const hasAny = DAILY_DISPATCH_COLS.some(c => Number(entry[c.key]) > 0);
  if (!hasAny) { showToast("Enter at least one dispatch quantity.", true); return; }
  if (!user) return;
  setSubmitting(true);
  try {
   const { data: itemData } = await supabase
    .from("stores_stock_items").select("id, factory_id")
    .eq("is_active", true).limit(1).maybeSingle();
   if (!itemData) {
    showToast("No stock items found. Run migrations in Supabase first.", true);
    setSubmitting(false); return;
   }
   const numVals: Record<string, number> = {};
   DAILY_DISPATCH_COLS.forEach(c => { numVals[c.key] = Number(entry[c.key]) || 0; });
   const payload = { date: entry.date, values: numVals, total_mt: totalMt };
   const { error } = await supabase.from("stores_stock_ledger").insert({
    item_id:      itemData.id,
    factory_id:     itemData.factory_id,
    transaction_date:  entry.date,
    transaction_source: "manual",
    qty_received: 0, qty_issued: 0, dispatch_qty: 0,
    closing_balance: 0,
    reference_type: "daily_dispatch",
    remark: JSON.stringify(payload),
    entered_by: user.id,
   });
   if (error) { showToast("Save failed: " + error.message, true); return; }

   const nowISO = new Date().toISOString();
   const { subject, html } = buildDailyDispatchEmail({
    date: entry.date, totalMt, submittedByName: "Stores", submittedAt: nowISO,
   });
   void notifyEvent({
    eventType: "stores_daily_dispatch", subject, html, factoryId: itemData.factory_id,
    sheetData: {
     type: "append", target: "stores", tab: "Daily Dispatch",
     values: [
      entry.date,
      ...DAILY_DISPATCH_COLS.map(c => numVals[c.key]),
      totalMt, "Stores", nowISO,
     ],
    },
   });

   showToast("Daily dispatch saved -- " + entry.date + " Total MT: " + totalMt.toFixed(3));
   draft.clear();
   setEntry(blankDispatchRow()); loadHistory();
  } catch (e: unknown) {
   showToast("Error: " + (e instanceof Error ? e.message : String), true);
  } finally { setSubmitting(false); }
 };

 // Column totals for TOTAL row
 const colTotals: Record<string, number> = {};
 DAILY_DISPATCH_COLS.forEach(c => {
  colTotals[c.key] = history.reduce((s, r) => s + (r.values[c.key] ?? 0), 0);
 });
 const grandTotal = history.reduce((s, r) => s + r.total_mt, 0);

 return (
  <>
   <div className="card">
    <h3>Daily Dispatch Entry</h3>

    <div style={{ marginBottom: 12 }}>
     <label>Date *</label>
     <DateField value={entry.date}
      onChange={v => setField("date", v)}
      style={{ maxWidth: 200 }} />
    </div>

    {/* 25 kg columns */}
    <div style={{ fontSize: 11, fontWeight: 700, color: "var(--clay)",
     textTransform: "uppercase", marginBottom: 4, marginTop: 8 }}>
     25 kg Bags
    </div>
    <div className="row2">
     {DAILY_DISPATCH_COLS.filter(c => c.bagKg === 25).map(col => (
      <div key={col.key}>
       <label style={{ fontSize: 11 }}>{col.label}</label>
       <NumericInput allowDecimal={false} min="0" placeholder="0"
        value={entry[col.key]}
        onChange={e => setField(col.key, e.target.value)} />
      </div>
    ))}
    </div>

    {/* 50 kg columns */}
    <div style={{ fontSize: 11, fontWeight: 700, color: "var(--clay)",
     textTransform: "uppercase", marginBottom: 4, marginTop: 12 }}>
     50 kg Bags
    </div>
    <div className="row2">
     {DAILY_DISPATCH_COLS.filter(c => c.bagKg === 50).map(col => (
      <div key={col.key}>
       <label style={{ fontSize: 11 }}>{col.label}</label>
       <NumericInput allowDecimal={false} min="0" placeholder="0"
        value={entry[col.key]}
        onChange={e => setField(col.key, e.target.value)} />
      </div>
    ))}
    </div>

    {/* 550 kg (Jumbo) column */}
    <div style={{ fontSize: 11, fontWeight: 700, color: "var(--clay)",
     textTransform: "uppercase", marginBottom: 4, marginTop: 12 }}>
     550 kg Bags (Jumbo)
    </div>
    <div style={{ maxWidth: 220 }}>
     {DAILY_DISPATCH_COLS.filter(c => c.bagKg === 550).map(col => (
      <div key={col.key}>
       <label style={{ fontSize: 11 }}>{col.label}</label>
       <NumericInput allowDecimal={false} min="0" placeholder="0"
        value={entry[col.key]}
        onChange={e => setField(col.key, e.target.value)} />
      </div>
    ))}
    </div>

    {/* TOTAL MT */}
    <div style={{
     marginTop: 14, padding: "12px 16px",
     background: "var(--clay-soft)", borderRadius: 8,
     display: "flex", justifyContent: "space-between", alignItems: "center",
    }}>
     <div>
      <span style={{ fontWeight: 700, fontSize: 14 }}>TOTAL MT</span>
      <div className="field-hint" style={{ marginTop: 2 }}>
       (25kg cols x 25 + 50kg cols x 50 + JUMBO x 550) / 1000
      </div>
     </div>
     <span style={{ fontWeight: 700, fontSize: 20, color: "var(--clay)" }}>
      {totalMt.toFixed(3)} MT
     </span>
    </div>
   </div>

   <button className="btn btn-primary" type="button"
    disabled={submitting} onClick={handleSave}>
    {submitting ? "Saving..." : "Save Daily Dispatch"}
   </button>

   {/* History table */}
   <div className="card" style={{ marginTop: 16 }}>
    <h3>Daily Dispatch History</h3>
    {histLoading
     ? <div className="empty">Loading...</div>
     : history.length === 0
      ? <div className="empty">No entries yet.</div>
      : (
       <div style={{ overflowX: "auto" }}>
        <table className="dash" style={{ minWidth: 1100 }}>
         <thead>
          <tr>
           <th>Date</th>
           {DAILY_DISPATCH_COLS.map(c => (
            <th key={c.key} style={{ textAlign: "right", fontSize: 10 }}>
             {c.shortLabel}
             <div style={{ fontWeight: 400, color: "var(--ink-soft)" }}>
              {c.bagKg}kg
             </div>
           </th>
          ))}
           <th style={{ textAlign: "right", color: "var(--clay)" }}>
            TOTAL MT
          </th>
          </tr>
         </thead>
         <tbody>
          {history.map(row => (
           <tr key={row.id}>
            <td style={{ whiteSpace: "nowrap", fontWeight: 600 }}>
             {fmtDate(row.date)}
            </td>
            {DAILY_DISPATCH_COLS.map(c => (
             <td key={c.key} style={{ textAlign: "right" }}>
              {(row.values[c.key] ?? 0) > 0
               ? (row.values[c.key]).toFixed(0)
               : <span style={{ color: "var(--line)" }}>-</span>}
             </td>
           ))}
            <td style={{ textAlign: "right", fontWeight: 700,
             color: "var(--clay)" }}>
             {row.total_mt.toFixed(3)}
            </td>
           </tr>
         ))}
          {/* TOTAL row */}
          <tr style={{ borderTop: "2px solid var(--line)",
           background: "var(--clay-soft)" }}>
           <td style={{ fontWeight: 700 }}>TOTAL</td>
           {DAILY_DISPATCH_COLS.map(c => (
            <td key={c.key} style={{ textAlign: "right", fontWeight: 700 }}>
             {colTotals[c.key] > 0 ? colTotals[c.key].toFixed(0) : "-"}
            </td>
          ))}
           <td style={{ textAlign: "right", fontWeight: 700,
            color: "var(--clay)", fontSize: 14 }}>
            {grandTotal.toFixed(3)}
           </td>
          </tr>
         </tbody>
        </table>
       </div>
     )
    }
   </div>
  </>
);
}

// =============================================================================
// PACKING MATERIAL SECTION
//
// Mirrors the PACKING MATERIAL 2026-27 tab in the DPR Excel.
// Columns:
//  Date | Name of Product | Op. Bal | Qty.Rec | BY TRANSFER |
//  Qty. issued | TO TRANSFER | Cl. Bal | Status | Remark 
//
// Closing Balance formula: H = C + D + E - F - G
//
// Qty. Rec auto-fill: when a product + date are selected, the section
// automatically queries the Received Entry Book for that day and sums the
// O/WT values for the matching received code, filling Qty. Rec automatically.
// =============================================================================

// -- Received Code ? PM Product mapping --------------------------------------
// Maps each RECEIVED_CODES value to the corresponding PM_PRODUCTS string.
// Used to auto-fill Qty. Rec in the PM form from Received entries.
const RECEIVED_CODE_TO_PM_PRODUCT: Record<string, string> = {
 "Ceat108 bag":    "CEAT 108/EXPORT",
 "M2615 bag":      "MRF-M-2615",
 "Lanxess bag":    "LANXESS",
 "R5299 bag":      "CEAT R5299",
 "Apollo bag":     "APOLLO TYRE - 160108",
 "W10 bag":        "BRIDGESTONE WE-10",
 "Rubber bag":     "RUBBER MAKER 50 KG",
 "JKI bag":        "JKI-108 50 KG",
 "Jumbo bag":      "JUMBO BAGS 500 KG",
 "old bag":        "Old Bags",
 "Export Bag":     "Plain Bags EXPORT 25 kg for Export",
 "Wooden Pallet":  "WOODEN PALLETS",
};

// Reverse: PM Product ? Received Code (for lookup direction)
const PM_PRODUCT_TO_RECEIVED_CODE: Record<string, string> = Object.fromEntries(
 Object.entries(RECEIVED_CODE_TO_PM_PRODUCT).map(([rc, pm]) => [pm, rc])
);

const PM_PRODUCTS = [
 "CEAT 108/EXPORT",
 "MRF-M-2615",
 "LANXESS",
 "WOODEN PALLETS",
 "CEAT R5299",
 "APOLLO TYRE - 160108",
 "Plain Bags EXPORT 25 kg for Export",
 "THREAD CONE",
 "BRIDGESTONE WE-10",
 "RUBBER MAKER 50 KG",
 "JKI-108 50 KG",
 "JUMBO BAGS 500 KG",
 "Old Bags",
] as const;
type PmProduct = (typeof PM_PRODUCTS)[number];

/**
 * Fallback threshold map for Stock Ledger items, keyed by item_name fragment
 * (case-insensitive partial match). Used when stores_stock_items.min_threshold
 * has not been set yet in the DB (before migration 056/057 is run).
 * null = no threshold rule for that item.
 */
const STOCK_THRESHOLD_FALLBACK: { fragment: string; threshold: number | null; category: string }[] = [
 // Raw Materials (migration 056)
 { fragment: "chem grind oil",           threshold: 200,  category: "raw_material" },
 { fragment: "gear oil 320",             threshold: 200,  category: "raw_material" },
 { fragment: "magnesium carbonate",      threshold: 50,   category: "raw_material" },
 { fragment: "power oil citrine m 4150", threshold: 1000, category: "raw_material" },
 // Packing Materials (migration 057)
 { fragment: "ceat 108/export",          threshold: 2000, category: "packaging_material" },
 { fragment: "mrf-m-2615",               threshold: 4000, category: "packaging_material" },
 { fragment: "lanxess",                  threshold: 2000, category: "packaging_material" },
 { fragment: "wooden pallets",           threshold: null, category: "packaging_material" },
 { fragment: "ceat r5299",               threshold: 2000, category: "packaging_material" },
 { fragment: "apollo tyre",              threshold: 1000, category: "packaging_material" },
 { fragment: "plain bags export 25 kg",  threshold: 2000, category: "packaging_material" },
 { fragment: "thread cone",              threshold: 1000, category: "packaging_material" },
 { fragment: "bridgestone we-10",        threshold: 1000, category: "packaging_material" },
 { fragment: "rubber maker 50 kg",       threshold: 1000, category: "packaging_material" },
 { fragment: "jki-108 50 kg",            threshold: 2000, category: "packaging_material" },
 { fragment: "jumbo bags 500 kg",        threshold: 1000, category: "packaging_material" },
 { fragment: "old bags",                 threshold: 1000, category: "packaging_material" },
];

/** Get effective threshold for a stock item � DB value takes priority, fallback map second. */
function getEffectiveThreshold(item: StoresStockItem): number | null {
 if (item.min_threshold !== null && item.min_threshold !== undefined) return item.min_threshold;
 const nameLower = item.item_name.toLowerCase();
 const match = STOCK_THRESHOLD_FALLBACK.find(
  f => f.category === item.category && nameLower.includes(f.fragment)
 );
 return match ? match.threshold : null;
}

/** Threshold (bags) per product. null = no status rule (e.g. Wooden Pallets). */
const PM_THRESHOLDS: Record<string, number | null> = {
  "CEAT 108/EXPORT":                       2000,
  "MRF-M-2615":                            4000,
  "LANXESS":                               2000,
  "WOODEN PALLETS":                        null,
  "CEAT R5299":                            2000,
  "APOLLO TYRE - 160108":                  1000,
  "Plain Bags EXPORT 25 kg for Export":    2000,
  "THREAD CONE":                           1000,
  "BRIDGESTONE WE-10":                     1000,
  "RUBBER MAKER 50 KG":                    1000,
  "JKI-108 50 KG":                         2000,
  "JUMBO BAGS 500 KG":                     1000,
  "Old Bags":                              1000,
};

/**
 * Derive PM status from closing balance and product threshold.
 * Returns "GOOD", "LESS", or "" (no rule / not computable).
 */
function computePmStatus(product: string, clBal: number | null): string {
  if (clBal == null) return "";
  const threshold = PM_THRESHOLDS[product];
  if (threshold == null) return "";          // WOODEN PALLETS � no rule
  return clBal >= threshold ? "GOOD" : "LESS";
}

interface PmEntry {
 date: string;
 product: PmProduct | "";
 op_bal: string;
 qty_received: string;
 by_transfer: string;
 qty_issued: string;
 to_transfer: string;
 cl_bal: number | null;  // computed: C + D + E - F - G
 status: string;
 remark: string;
}

interface SavedPmRow {
 id: string;
 date: string;
 product: string;
 op_bal: number;
 qty_received: number;
 by_transfer: number;
 qty_issued: number;
 to_transfer: number;
 cl_bal: number;
 status: string;
 remark: string;
}

function computePmCl(e: PmEntry): number | null {
 const c = Number(e.op_bal);
 const d = Number(e.qty_received);
 const ee = Number(e.by_transfer);
 const f = Number(e.qty_issued);
 const g = Number(e.to_transfer);
 if ([c, d, ee, f, g].some(v => !Number.isFinite(v))) return null;
 return c + d + ee - f - g;
}

function blankPmEntry(): PmEntry {
 return {
  date: today(), product: "",
  op_bal: "", qty_received: "", by_transfer: "",
  qty_issued: "", to_transfer: "",
  cl_bal: null, status: "", remark: "",
 };
}

function PackingMaterialSection() {
 const { user } = useAuth();
 const { showToast } = useToast();
 const supabase = createClient();
 const pathname = usePathname();
 const draft = useFormDraft<PmEntry>(draftKey(pathname, "packing_material", user?.id));

 const [entry, setEntry]      = useState<PmEntry>(() => draft.restored ?? blankPmEntry());
 const draftSave = draft.save;
 useEffect(() => { draftSave(entry); }, [entry, draftSave]);
 const [submitting, setSubmitting] = useState(false);
 const [history, setHistory]    = useState<SavedPmRow[]>([]);
 const [histLoading, setHistLoading] = useState(true);
 const [filterProduct, setFilterProduct] = useState<PmProduct | "ALL">("ALL");
 const [editId, setEditId]      = useState<string | null>(null);

 // Auto-fill state: tracks if qty_received was auto-filled from Received entries
 const [autoFillQty, setAutoFillQty]       = useState<number | null>(null);
 const [autoFillSources, setAutoFillSources] = useState<{ date: string; particular: string; o_wt: string; qty: number }[]>([]);
 const [autoFillLoading, setAutoFillLoading] = useState(false);

 const clBal = computePmCl(entry);

 // Qty Required auto-calc: based on last issued qty as a reference baseline
 const lastIssued = entry.product
  ? [...history]
   .filter(r => r.product === entry.product)
   .sort((a, b) => b.date.localeCompare(a.date))[0]?.qty_issued ?? null
  : null;

 const setField = <K extends keyof PmEntry>(key: K, val: PmEntry[K]) => {
  setEntry(prev => {
   const next = { ...prev, [key]: val };
   const newCl = computePmCl(next);
   return {
    ...next,
    cl_bal: newCl,
    // Auto-derive status from closing balance + product threshold
    status: computePmStatus(next.product, newCl),
   };
  });
 };

 // Load a saved row into the form for editing
 const startEdit = (row: SavedPmRow) => {
  setEntry({
   date: row.date, product: row.product as PmProduct,
   op_bal: String(row.op_bal), qty_received: String(row.qty_received),
   by_transfer: String(row.by_transfer), qty_issued: String(row.qty_issued),
   to_transfer: String(row.to_transfer), cl_bal: row.cl_bal,
   status: computePmStatus(row.product, row.cl_bal),  // re-derive from rule
   remark: row.remark,
  });
  setEditId(row.id);
  window.scrollTo({ top: 0, behavior: "smooth" });
 };

 const cancelEdit = () => { setEntry(blankPmEntry()); setEditId(null); };

 const loadHistory = useCallback(async () => {
  setHistLoading(true);
  const { data, error } = await supabase
   .from("stores_stock_ledger")
   .select("id, transaction_date, remark")
   .eq("reference_type", "pm_entry")
   .order("transaction_date", { ascending: false })
   .order("created_at", { ascending: false })
   .limit(300);
  if (error) { showToast("Could not load: " + error.message, true); setHistLoading(false); return; }
  const rows: SavedPmRow[] = [];
  for (const row of (data ?? []) as { id: string; transaction_date: string; remark: string | null }[]) {
   try {
    const p = JSON.parse(row.remark ?? "{}") as Partial<SavedPmRow>;
    rows.push({
     id: row.id, date: row.transaction_date,
     product:   p.product   ?? "",
     op_bal:    p.op_bal    ?? 0,
     qty_received: p.qty_received ?? 0,
     by_transfer: p.by_transfer ?? 0,
     qty_issued:  p.qty_issued  ?? 0,
     to_transfer: p.to_transfer ?? 0,
     cl_bal:    p.cl_bal    ?? 0,
     status:    p.status    ?? "",
     remark:    p.remark    ?? "",
    });
   } catch { /* skip */ }
  }
  setHistory(rows); setHistLoading(false);
 }, [supabase, showToast]);

 useEffect(() => { loadHistory(); }, [loadHistory]);

 // Re-fetch from Received whenever product or date change (covers switching back to tab)
 useEffect(() => {
  if (entry.product && entry.date && !editId) {
   void fetchReceivedQty(entry.product as PmProduct, entry.date);
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
 }, [entry.product, entry.date]);

 // Auto-fill op_bal from most recent closing balance for this product (sorted by date)
 const handleProductChange = (product: PmProduct | "") => {
  const latest = [...history]
   .filter(r => r.product === product)
   .sort((a, b) => b.date.localeCompare(a.date))[0];
  const newCl = latest ? latest.cl_bal : null;
  setEntry(prev => ({
   ...blankPmEntry(),
   date: prev.date,
   product,
   op_bal: latest ? String(latest.cl_bal) : "",
   cl_bal: newCl,
   status: computePmStatus(product, newCl),
  }));
  setEditId(null);
  // Trigger auto-fill of qty_received for new product + existing date
  if (product && entry.date) {
   void fetchReceivedQty(product as PmProduct, entry.date);
  } else {
   setAutoFillQty(null);
   setAutoFillSources([]);
  }
 };

 // Fetch total O/WT from Received entries for a given product + date
 const fetchReceivedQty = async (product: PmProduct, date: string) => {
  const receivedCode = PM_PRODUCT_TO_RECEIVED_CODE[product];
  if (!receivedCode || !date) {
   setAutoFillQty(null);
   setAutoFillSources([]);
   return;
  }
  setAutoFillLoading(true);
  try {
   // Fetch all received entries for this code on this date, ordered newest first
   const { data } = await supabase
    .from("stores_stock_ledger")
    .select("remark, created_at")
    .eq("reference_type", "received_entry")
    .eq("transaction_date", date)
    .order("created_at", { ascending: false });

   // Find all entries matching the received code, keeping insertion order (newest first)
   const sources: { date: string; particular: string; o_wt: string; qty: number }[] = [];

   for (const row of (data ?? []) as { remark: string | null; created_at: string }[]) {
    try {
     const p = JSON.parse(row.remark ?? "{}") as Partial<ReceivedEntry>;
     if (p.code === receivedCode && p.o_wt) {
      const n = parseFloat(p.o_wt.replace(/[^\d.]/g, ""));
      if (!isNaN(n) && n > 0) {
       sources.push({
        date: p.date ?? date,
        particular: p.particular ?? p.materials ?? "�",
        o_wt: p.o_wt,
        qty: n,
       });
      }
     }
    } catch { /* skip */ }
   }

   if (sources.length > 0) {
    // Use the LATEST (most recently saved) entry's O/WT value
    const latestEntry = sources[0]; // already ordered newest first
    const latestQty   = latestEntry.qty;

    setAutoFillQty(latestQty);
    setAutoFillSources(sources); // keep all for display in banner
    // Auto-fill with latest entry's O/WT and recompute cl_bal + status
    setEntry(prev => {
     const next = { ...prev, qty_received: String(Math.round(latestQty)) };
     const newCl = computePmCl(next);
     return { ...next, cl_bal: newCl, status: computePmStatus(next.product, newCl) };
    });
   } else {
    setAutoFillQty(null);
    setAutoFillSources([]);
   }
  } finally {
   setAutoFillLoading(false);
  }
 };

 const handleSave = async () => {
  if (!entry.product) { showToast("Select a product.", true); return; }
  if (clBal == null) { showToast("Fill all numeric fields.", true); return; }
  if (!user) return;
  setSubmitting(true);
  try {
   // Look up item for FK -- use packing_material category
   const { data: itemData } = await supabase
    .from("stores_stock_items").select("id, factory_id")
    .eq("is_active", true)
    .eq("category", "packaging_material")
    .limit(1).maybeSingle();

   // Fallback to any item if no PM item found
   const { data: fallback } = itemData
    ? { data: itemData }
    : await supabase.from("stores_stock_items").select("id, factory_id")
      .eq("is_active", true).limit(1).maybeSingle();

   const anchor = (fallback ?? itemData) as { id: string; factory_id: string } | null;
   if (!anchor) {
    showToast("No stock items found. Run migration 027 in Supabase first.", true);
    setSubmitting(false); return;
   }

   const payload: SavedPmRow = {
    id: "",
    date:     entry.date,
    product:   entry.product,
    op_bal:    Number(entry.op_bal)    || 0,
    qty_received: Number(entry.qty_received) || 0,
    by_transfer: Number(entry.by_transfer) || 0,
    qty_issued:  Number(entry.qty_issued)  || 0,
    to_transfer: Number(entry.to_transfer) || 0,
    cl_bal:    clBal,
    status:    entry.status,
    remark:    entry.remark,
   };

   const { error: saveErr } = editId
    ? await supabase.from("stores_stock_ledger")
      .update({
       transaction_date: entry.date,
       qty_received:   payload.qty_received + payload.by_transfer,
       qty_issued:    payload.qty_issued + payload.to_transfer,
       closing_balance: clBal,
       remark:      JSON.stringify(payload),
      })
      .eq("id", editId)
    : await supabase.from("stores_stock_ledger").insert({
      item_id:      anchor.id,
      factory_id:     anchor.factory_id,
      transaction_date:  entry.date,
      transaction_source: "manual",
      qty_received:    payload.qty_received + payload.by_transfer,
      qty_issued:     payload.qty_issued + payload.to_transfer,
      dispatch_qty:    0,
      closing_balance:  clBal,
      reference_type:   "pm_entry",
      remark:       JSON.stringify(payload),
      entered_by:     user.id,
     });

   if (saveErr) { showToast((editId ? "Update" : "Save") + " failed: " + saveErr.message, true); return; }
   showToast((editId ? "Updated" : "Saved") + " -- " + entry.product + " Cl. Bal: " + clBal.toFixed(0));
   setEditId(null);
   draft.clear();
   setEntry(blankPmEntry()); loadHistory();
  } catch (e: unknown) {
   showToast("Error: " + (e instanceof Error ? e.message : String), true);
  } finally { setSubmitting(false); }
 };

 const filtered = filterProduct === "ALL"
  ? history
  : history.filter(r => r.product === filterProduct);

 return (
  <>
   <div className="card">
    <h3>{editId ? "Edit Packing Material Entry" : "Packing Material Entry"}</h3>

    {/* Edit mode banner */}
    {editId && (
     <div style={{
      background: "var(--warn-soft)", border: "1px solid var(--warn)",
      borderRadius: 8, padding: "10px 14px", marginBottom: 12,
      display: "flex", justifyContent: "space-between", alignItems: "center",
     }}>
      <span style={{ fontSize: 13, fontWeight: 700, color: "var(--warn)" }}>
       Editing existing entry � save to update, or cancel to discard.
      </span>
      <button type="button" className="btn btn-ghost"
       style={{ width: "auto", padding: "6px 14px", marginTop: 0, fontSize: 12 }}
       onClick={cancelEdit}>
       Cancel Edit
      </button>
     </div>
    )}

    {/* Row 1: Date | Name of Product */}
    <div className="row2">
     <div>
      <label>Date *</label>
      <DateField value={entry.date}
       onChange={newDate => {
        setField("date", newDate);
        // Re-fetch received qty for new date + current product
        if (entry.product && newDate) {
         void fetchReceivedQty(entry.product as PmProduct, newDate);
        } else {
         setAutoFillQty(null);
         setAutoFillSources([]);
        }
       }} />
     </div>
     <div>
      <label>Name of Product *</label>
      <select value={entry.product}
       onChange={e => handleProductChange(e.target.value as PmProduct | "")}>
       <option value="">-- Select product --</option>
       {PM_PRODUCTS.map(p => <option key={p} value={p}>{p}</option>)}
      </select>
     </div>
    </div>

    {/* Auto-fill banner � shown when Received entries were found */}
    {autoFillLoading && (
     <div className="field-hint" style={{ marginBottom: 8 }}>
      Checking Received entries for {entry.product}...
     </div>
    )}
    {!autoFillLoading && autoFillSources.length > 0 && (
     <div style={{
      background: "var(--ok-soft)", border: "1px solid var(--ok)",
      borderRadius: 8, padding: "10px 14px", marginBottom: 10, fontSize: 13,
     }}>
      <div style={{ fontWeight: 700, color: "var(--ok)", marginBottom: 4 }}>
       ? Qty. Rec auto-filled from latest Received entry ({entry.date})
      </div>
      <div style={{ fontSize: 12, marginBottom: 6 }}>
       {autoFillSources.map((s, i) => (
        <div key={i} style={{
         padding: "3px 8px", borderRadius: 4, marginBottom: 2,
         background: i === 0 ? "rgba(27,94,32,.08)" : undefined,
         fontWeight: i === 0 ? 700 : 400,
         color: i === 0 ? "var(--ok)" : "var(--ink-soft)",
        }}>
         {i === 0 && <span style={{ marginRight: 6 }}>? Latest:</span>}
         {s.particular} � O/WT: <b>{s.o_wt}</b>
         {i > 0 && <span style={{ marginLeft: 6, fontSize: 10, color: "var(--ink-soft)" }}>(earlier entry)</span>}
        </div>
       ))}
      </div>
      <div style={{ fontSize: 11, color: "var(--ink-soft)", marginBottom: 6 }}>
       Using latest entry: <b>{autoFillQty?.toFixed(0)}</b> bags
       {autoFillSources.length > 1 && <span> � {autoFillSources.length} entries found for this code today</span>}
      </div>
      <div style={{ display: "flex", gap: 12 }}>
       <button type="button" onClick={() => {
        setAutoFillQty(null); setAutoFillSources([]);
        setField("qty_received", "");
       }}
        style={{
         fontSize: 11, color: "var(--ink-soft)",
         background: "none", border: "none", cursor: "pointer", padding: 0,
         textDecoration: "underline",
        }}>
        Clear and enter manually
       </button>
       <button type="button"
        disabled={autoFillLoading}
        onClick={() => {
         if (entry.product && entry.date) {
          void fetchReceivedQty(entry.product as PmProduct, entry.date);
         }
        }}
        style={{
         fontSize: 11, color: "var(--ok)",
         background: "none", border: "none", cursor: "pointer", padding: 0,
         textDecoration: "underline",
        }}>
        {autoFillLoading ? "Refreshing..." : "? Refresh (new entry added?)"}
       </button>
      </div>
     </div>
    )}
    {!autoFillLoading && entry.product && entry.date
     && !autoFillSources.length
     && PM_PRODUCT_TO_RECEIVED_CODE[entry.product] && (
     <div className="field-hint" style={{ marginBottom: 8 }}>
      No Received entries found for{" "}
      <b>{PM_PRODUCT_TO_RECEIVED_CODE[entry.product]}</b> on {entry.date}. Enter Qty. Rec manually or{" "}
      <button type="button"
       onClick={() => void fetchReceivedQty(entry.product as PmProduct, entry.date)}
       style={{
        fontSize: 11, color: "var(--clay)", background: "none",
        border: "none", cursor: "pointer", padding: 0, textDecoration: "underline",
       }}>
       refresh to check again
      </button>.
     </div>
    )}

    {/* Row 2: Op. Bal | Qty.Rec | By Transfer */}
    <div className="row3">
     <div>
      <label>Op. Bal</label>
      <NumericInput allowDecimal={false} placeholder="0"
       value={entry.op_bal}
       onChange={e => setField("op_bal", e.target.value)} />
     </div>
     <div>
      <label>Qty. Rec{autoFillSources.length > 0 ? " (auto-filled)" : ""}</label>
      <NumericInput allowDecimal={false} min="0" placeholder="0"
       value={entry.qty_received}
       onChange={e => {
        setField("qty_received", e.target.value);
        // Clear auto-fill banner if user manually edits
        if (autoFillSources.length > 0) {
         setAutoFillQty(null);
         setAutoFillSources([]);
        }
       }}
       style={autoFillSources.length > 0 ? {
        border: "1.5px solid var(--ok)", background: "var(--ok-soft)",
       } : undefined} />
      {lastIssued !== null && (
       <div className="field-hint" style={{ marginTop: 4, color: "var(--clay)", fontWeight: 600 }}>
        Qty Required (based on last issue): {lastIssued.toFixed(0)} bags
       </div>
      )}
     </div>
     <div>
      <label>By Transfer</label>
      <NumericInput allowDecimal={false} min="0" placeholder="0"
       value={entry.by_transfer}
       onChange={e => setField("by_transfer", e.target.value)} />
     </div>
    </div>

    {/* Row 3: Qty. Issued | To Transfer | Cl. Bal computed */}
    <div className="row3">
     <div>
      <label>Qty. Issued</label>
      <NumericInput allowDecimal={false} min="0" placeholder="0"
       value={entry.qty_issued}
       onChange={e => setField("qty_issued", e.target.value)} />
     </div>
     <div>
      <label>To Transfer</label>
      <NumericInput allowDecimal={false} min="0" placeholder="0"
       value={entry.to_transfer}
       onChange={e => setField("to_transfer", e.target.value)} />
     </div>
     <div>
      <label>Cl. Bal (H = C+D+E-F-G)</label>
      <input type="text" disabled
       value={clBal != null ? clBal.toFixed(0) : "N/A"}
       style={{
        fontWeight: 700,
        color: clBal != null && clBal < 0 ? "var(--warn)" : "var(--ok)",
       }} />
     </div>
    </div>

    {/* Row 4: Status (auto-derived) | Remark */}
    <div className="row2">
     <div>
      <label>Status</label>
      {entry.product && PM_THRESHOLDS[entry.product] != null ? (
       // Auto-derived status badge
       <div style={{
        padding: "10px 14px", borderRadius: 8, fontWeight: 700, fontSize: 15,
        textAlign: "center",
        background: entry.status === "GOOD" ? "var(--ok-soft)"
         : entry.status === "LESS" ? "var(--warn-soft)"
         : "var(--line)",
        color: entry.status === "GOOD" ? "var(--ok)"
         : entry.status === "LESS" ? "var(--warn)"
         : "var(--ink-soft)",
        border: "1.5px solid " + (
         entry.status === "GOOD" ? "color-mix(in srgb, var(--ok) 30%, transparent)"
         : entry.status === "LESS" ? "color-mix(in srgb, var(--warn) 30%, transparent)"
         : "var(--line)"),
       }}>
        {entry.status || "�"}
        {entry.status && (
         <div style={{ fontSize: 11, fontWeight: 400, marginTop: 2, opacity: 0.8 }}>
          Threshold: {PM_THRESHOLDS[entry.product]?.toLocaleString()} bags
         </div>
        )}
       </div>
      ) : entry.product === "WOODEN PALLETS" ? (
       <div style={{
        padding: "10px 14px", borderRadius: 8, fontSize: 13,
        background: "var(--line)", color: "var(--ink-soft)", textAlign: "center",
       }}>
        No threshold rule
       </div>
      ) : (
       <div style={{
        padding: "10px 14px", borderRadius: 8, fontSize: 13,
        background: "var(--line)", color: "var(--ink-soft)", textAlign: "center",
       }}>
        Select a product first
       </div>
      )}
     </div>
     <div>
      <label>Remark</label>
      <input type="text" placeholder="Optional note..."
       value={entry.remark}
       onChange={e => setField("remark", e.target.value)} />
     </div>
    </div>
   </div>

   <button className="btn btn-primary" type="button"
    disabled={submitting || !entry.product || clBal == null}
    onClick={handleSave}>
    {submitting ? "Saving..." : editId ? "Update Entry" : "Save Packing Material Entry"}
   </button>

   {/* History table */}
   <div className="card" style={{ marginTop: 16 }}>
    <div className="helper-row">
     <h3 style={{ margin: 0 }}>Packing Material History</h3>
     <select value={filterProduct}
      onChange={e => setFilterProduct(e.target.value as PmProduct | "ALL")}
      style={{ width: "auto", padding: "6px 10px", fontSize: 12 }}>
      <option value="ALL">All Products</option>
      {PM_PRODUCTS.map(p => <option key={p} value={p}>{p}</option>)}
     </select>
    </div>

    {histLoading
     ? <div className="empty">Loading...</div>
     : filtered.length === 0
      ? <div className="empty">No entries yet.</div>
      : (
       <div style={{ overflowX: "auto" }}>
        <table className="dash" style={{ minWidth: 820 }}>
         <thead>
          <tr>
           <th>Date</th>
           <th>Name of Product</th>
           <th style={{ textAlign: "right" }}>Op. Bal</th>
           <th style={{ textAlign: "right" }}>Qty.Rec</th>
           <th style={{ textAlign: "right" }}>By Transfer</th>
           <th style={{ textAlign: "right" }}>Qty. Issued</th>
           <th style={{ textAlign: "right" }}>To Transfer</th>
           <th style={{ textAlign: "right" }}>Cl. Bal</th>
           <th>Status</th>
           <th>Remark</th>
           <th></th>
          </tr>
         </thead>
         <tbody>
          {filtered.map(row => (
           <tr key={row.id} style={{ background: editId === row.id ? "var(--warn-soft)" : undefined }}>
            <td style={{ whiteSpace: "nowrap" }}>{fmtDate(row.date)}</td>
            <td style={{ fontSize: 12, fontWeight: 600 }}>{row.product}</td>
            <td style={{ textAlign: "right" }}>{row.op_bal.toFixed(0)}</td>
            <td style={{ textAlign: "right",
             color: row.qty_received > 0 ? "var(--ok)" : undefined }}>
             {row.qty_received > 0 ? "+" + row.qty_received.toFixed(0) : "0"}
            </td>
            <td style={{ textAlign: "right",
             color: row.by_transfer > 0 ? "var(--ok)" : undefined }}>
             {row.by_transfer > 0 ? "+" + row.by_transfer.toFixed(0) : "0"}
            </td>
            <td style={{ textAlign: "right",
             color: row.qty_issued > 0 ? "var(--warn)" : undefined }}>
             {row.qty_issued > 0 ? row.qty_issued.toFixed(0) : "0"}
            </td>
            <td style={{ textAlign: "right",
             color: row.to_transfer > 0 ? "var(--clay)" : undefined }}>
             {row.to_transfer > 0 ? row.to_transfer.toFixed(0) : "0"}
            </td>
            <td style={{ textAlign: "right", fontWeight: 700,
             color: row.cl_bal < 0 ? "var(--warn)" : undefined }}>
             {row.cl_bal.toFixed(0)}
            </td>
            <td>
             {(() => {
              // Always re-derive status from cl_bal + threshold rule
              const derived = computePmStatus(row.product, row.cl_bal);
              const display = derived || row.status || "N/A";
              return (
               <span style={{
                fontSize: 11, fontWeight: 700,
                padding: "2px 6px", borderRadius: 6,
                background: display === "GOOD" ? "var(--ok-soft)"
                 : display === "LESS" ? "#fff3cd"
                 : display === "OUT OF STOCK" ? "var(--warn-soft)"
                 : "transparent",
                color: display === "GOOD" ? "var(--ok)"
                 : display === "LESS" ? "#7d6608"
                 : display === "OUT OF STOCK" ? "var(--warn)"
                 : "var(--ink-soft)",
               }}>
                {display}
               </span>
              );
             })()}
            </td>
            <td style={{ fontSize: 11, color: "var(--ink-soft)" }}>
             {nilText(row.remark)}
            </td>
            <td>
             <button type="button" onClick={() => startEdit(row)}
              style={{
               padding: "3px 10px", fontSize: 11, fontWeight: 700,
               border: "1px solid var(--clay)", borderRadius: 6,
               background: editId === row.id ? "var(--warn)" : "var(--clay-soft)",
               color: editId === row.id ? "#fff" : "var(--clay)",
               cursor: "pointer", whiteSpace: "nowrap",
              }}>
              {editId === row.id ? "Editing" : "Edit"}
             </button>
            </td>
           </tr>
         ))}
         </tbody>
        </table>
       </div>
     )
    }
   </div>
  </>
);
}

// =============================================================================
// FINISHED GOODS SECTION
//
// Mirrors the FINISHED GOODS (SULPHUR POWDER) 2026-27 tab in the DPR Excel.
// Columns:
//  B Sulphur Powder (product name)
//  C O/BAL in BAGS  (Opening Balance in bags)
//  D PROD      (Production in bags)
//  E Repacking material / BY TR
//  F Less packing Stock
//  G Transfer material / TO TR
//  H Dispatch
//  I C/BAL IN BAGS  Formula: I = C + D + E - F - G - H
//  J TOTAL MT    = C/BAL IN BAGS x bag_kg / 1000
//
// Bag sizes by product:
//  Standard (25 kg) : most products
//  50 kg      : RUBBER MAKER.50 KG, OLD BAGS (SHAKTI & OTHERS), J.K. INDUSTRIES
//  550 kg      : Sulphur Powder(Jumbo Bag-550 KG)
//  500 kg      : BRIDGESTONE WE-10(500 KG JUMBO)
// =============================================================================

const FG_PRODUCTS: { name: string; bagKg: number }[] = [
 { name: "CEAT-108/ EXPORT",             bagKg: 25 },
 { name: "MRF LIMITED (M-2615)",           bagKg: 25 },
 { name: "EXPORT Plain Bag 25 KG A2052",       bagKg: 25 },
 { name: "LANXESS INDIA PVT LTD",          bagKg: 25 },
 { name: "CEAT HALOL/NAGPUR-R5299(Halol/Nag)",    bagKg: 25 },
 { name: "APOLLO TYRE/CLASSIC AUTO 160108",      bagKg: 25 },
 { name: "CODE 2615 w/o Oil (MRF Grade)",       bagKg: 25 },
 { name: "Lanxess 2% Oil",              bagKg: 25 },
 { name: "MRF Ltd 2615 - Rejected",         bagKg: 25 },
 { name: "Lanxess R.M. 25 KG - Rejected",      bagKg: 25 },
 { name: "CEAT R5299 - Rejected",          bagKg: 25 },
 { name: "Apollo 160108 - Rejected",         bagKg: 25 },
 { name: "Jayam Chemical 0.5% Silica",        bagKg: 25 },
 { name: "EOC POLYMERS",               bagKg: 25 },
 { name: "BRIDGESTONE WE-10 FINISHED",        bagKg: 25 },
 { name: "BRIDGESTONE/Lanxess(Semifinish) PLA",   bagKg: 25 },
 { name: "RUBBER MAKER.50 KG",            bagKg: 50 },
 { name: "OLD BAGS (SHAKTI & OTHERS)",        bagKg: 50 },
 { name: "J.K. INDUSTRIES",             bagKg: 50 },
 { name: "FOR PESTICIDE FORMULATION (SC)",      bagKg: 25 },
 { name: "Sulphur Powder(Jumbo Bag-550 KG)",     bagKg: 550 },
 { name: "BRIDGESTONE WE-10(500 KG JUMBO)",     bagKg: 500 },
 { name: "RUBBER MAKER.50 KG - Rejected",      bagKg: 50 },
];

type FgProductName = (typeof FG_PRODUCTS)[number]["name"];

interface FgEntry {
 date: string;
 product: FgProductName | "";
 op_bal: string;
 production: string;
 repacking_by_tr: string;
 less_packing_stock: string;
 transfer_to_tr: string;
 dispatch: string;
 cl_bal: number | null;  // I = C+D+E-F-G-H
 total_mt: number | null; // I * bagKg / 1000
 remark: string;
}

interface SavedFgRow {
 id: string;
 date: string;
 product: string;
 bag_kg: number;
 op_bal: number;
 production: number;
 repacking_by_tr: number;
 less_packing_stock: number;
 transfer_to_tr: number;
 dispatch: number;
 cl_bal: number;
 total_mt: number;
 remark: string;
}

function computeFgClBal(e: FgEntry): number | null {
 const c = Number(e.op_bal);
 const d = Number(e.production);
 const ee = Number(e.repacking_by_tr);
 const f = Number(e.less_packing_stock);
 const g = Number(e.transfer_to_tr);
 const h = Number(e.dispatch);
 if ([c, d, ee, f, g, h].some(v => !Number.isFinite(v))) return null;
 return c + d + ee - f - g - h;
}

function blankFgEntry(): FgEntry {
 return {
  date: today(), product: "",
  op_bal: "", production: "", repacking_by_tr: "",
  less_packing_stock: "", transfer_to_tr: "", dispatch: "",
  cl_bal: null, total_mt: null, remark: "",
 };
}

function FinishedGoodsSection() {
 const { user } = useAuth();
 const { showToast } = useToast();
 const supabase = createClient();
 const pathname = usePathname();
 const draft = useFormDraft<FgEntry>(draftKey(pathname, "finished_goods", user?.id));

 const [entry, setEntry]      = useState<FgEntry>(() => draft.restored ?? blankFgEntry());
 const draftSave = draft.save;
 useEffect(() => { draftSave(entry); }, [entry, draftSave]);
 const [submitting, setSubmitting] = useState(false);
 const [history, setHistory]    = useState<SavedFgRow[]>([]);
 const [histLoading, setHistLoading] = useState(true);
 const [filterProduct, setFilterProduct] = useState<FgProductName | "ALL">("ALL");
 const [editId, setEditId]      = useState<string | null>(null);

 const selectedProd = FG_PRODUCTS.find(p => p.name === entry.product);
 const bagKg = selectedProd?.bagKg ?? 25;
 const clBal = computeFgClBal(entry);
 const totalMt = clBal != null ? (clBal * bagKg) / 1000 : null;

 const setField = <K extends keyof FgEntry>(key: K, val: FgEntry[K]) => {
  setEntry(prev => {
   const next = { ...prev, [key]: val };
   const cl = computeFgClBal(next);
   const bk = FG_PRODUCTS.find(p => p.name === next.product)?.bagKg ?? 25;
   return { ...next, cl_bal: cl, total_mt: cl != null ? (cl * bk) / 1000 : null };
  });
 };

 const loadHistory = useCallback(async () => {
  setHistLoading(true);
  const { data, error } = await supabase
   .from("stores_stock_ledger")
   .select("id, transaction_date, remark")
   .eq("reference_type", "fg_entry")
   .order("transaction_date", { ascending: false })
   .order("created_at", { ascending: false })
   .limit(300);
  if (error) { showToast("Could not load: " + error.message, true); setHistLoading(false); return; }
  const rows: SavedFgRow[] = [];
  for (const row of (data ?? []) as { id: string; transaction_date: string; remark: string | null }[]) {
   try {
    const p = JSON.parse(row.remark ?? "{}") as Partial<SavedFgRow>;
    rows.push({
     id: row.id, date: row.transaction_date,
     product:      p.product      ?? "",
     bag_kg:       p.bag_kg       ?? 25,
     op_bal:       p.op_bal       ?? 0,
     production:     p.production     ?? 0,
     repacking_by_tr:  p.repacking_by_tr  ?? 0,
     less_packing_stock: p.less_packing_stock ?? 0,
     transfer_to_tr:   p.transfer_to_tr   ?? 0,
     dispatch:      p.dispatch      ?? 0,
     cl_bal:       p.cl_bal       ?? 0,
     total_mt:      p.total_mt      ?? 0,
     remark:       p.remark       ?? "",
    });
   } catch { /* skip */ }
  }
  setHistory(rows); setHistLoading(false);
 }, [supabase, showToast]);

 useEffect(() => { loadHistory(); }, [loadHistory]);

 // Load a saved row back into the form for editing
 const startEdit = (row: SavedFgRow) => {
  setEntry({
   date: row.date, product: row.product as FgProductName,
   op_bal: String(row.op_bal), production: String(row.production),
   repacking_by_tr: String(row.repacking_by_tr),
   less_packing_stock: String(row.less_packing_stock),
   transfer_to_tr: String(row.transfer_to_tr), dispatch: String(row.dispatch),
   cl_bal: row.cl_bal, total_mt: row.total_mt, remark: row.remark,
  });
  setEditId(row.id);
  window.scrollTo({ top: 0, behavior: "smooth" });
 };

 const cancelEdit = () => { setEntry(blankFgEntry()); setEditId(null); };

 // Auto-fill op_bal from the most recent closing balance for this product (task 4)
 const handleProductChange = (product: FgProductName | "") => {
  // Sort by date descending to always get the latest entry
  const latest = [...history]
   .filter(r => r.product === product)
   .sort((a, b) => b.date.localeCompare(a.date))[0];
  const bk = FG_PRODUCTS.find(p => p.name === product)?.bagKg ?? 25;
  const cl = latest ? latest.cl_bal : null;
  setEntry({
   ...blankFgEntry(),
   date: entry.date, product,
   op_bal: latest ? String(latest.cl_bal) : "",
   cl_bal: cl,
   total_mt: cl != null ? (cl * bk) / 1000 : null,
  });
  setEditId(null);
 };

 const handleSave = async () => {
  if (!entry.product) { showToast("Select a product.", true); return; }
  if (clBal == null) { showToast("Fill all numeric fields.", true); return; }
  if (!user) return;
  setSubmitting(true);
  try {
   // Find FG item in stores_stock_items, fallback to any item
   const { data: fgItem } = await supabase
    .from("stores_stock_items").select("id, factory_id")
    .eq("is_active", true).eq("category", "finished_good")
    .limit(1).maybeSingle();
   const { data: anyItem } = fgItem
    ? { data: fgItem }
    : await supabase.from("stores_stock_items").select("id, factory_id")
      .eq("is_active", true).limit(1).maybeSingle();
   const anchor = (anyItem ?? fgItem) as { id: string; factory_id: string } | null;
   if (!anchor) {
    showToast("No stock items found. Run migration 027 first.", true);
    setSubmitting(false); return;
   }
   const payload: SavedFgRow = {
    id: "", date: entry.date, product: entry.product,
    bag_kg:       bagKg,
    op_bal:       Number(entry.op_bal)       || 0,
    production:     Number(entry.production)     || 0,
    repacking_by_tr:  Number(entry.repacking_by_tr)  || 0,
    less_packing_stock: Number(entry.less_packing_stock) || 0,
    transfer_to_tr:   Number(entry.transfer_to_tr)   || 0,
    dispatch:      Number(entry.dispatch)      || 0,
    cl_bal:       clBal,
    total_mt:      totalMt ?? 0,
    remark:       entry.remark,
   };
   if (editId) {
    // UPDATE existing row in edit mode
    const { error } = await supabase.from("stores_stock_ledger")
     .update({
      transaction_date: entry.date,
      qty_received:   payload.production + payload.repacking_by_tr,
      qty_issued:    payload.less_packing_stock + payload.transfer_to_tr,
      dispatch_qty:   payload.dispatch,
      closing_balance: clBal,
      remark:      JSON.stringify(payload),
     })
     .eq("id", editId);
    if (error) { showToast("Update failed: " + error.message, true); return; }
    showToast("Updated -- " + entry.product + " C/Bal: " + clBal.toFixed(0) + " bags | " + (totalMt ?? 0).toFixed(3) + " MT");
    setEditId(null);
   } else {
    const { error } = await supabase.from("stores_stock_ledger").insert({
     item_id:      anchor.id,
     factory_id:     anchor.factory_id,
     transaction_date:  entry.date,
     transaction_source: "manual",
     qty_received:    payload.production + payload.repacking_by_tr,
     qty_issued:     payload.less_packing_stock + payload.transfer_to_tr,
     dispatch_qty:    payload.dispatch,
     closing_balance:  clBal,
     reference_type:   "fg_entry",
     remark:       JSON.stringify(payload),
     entered_by:     user.id,
    });
    if (error) { showToast("Save failed: " + error.message, true); return; }
    showToast("Saved -- " + entry.product + " C/Bal: " + clBal.toFixed(0) + " bags | " + (totalMt ?? 0).toFixed(3) + " MT");
   }
   draft.clear();
   setEntry(blankFgEntry()); loadHistory();
  } catch (e: unknown) {
   showToast("Error: " + (e instanceof Error ? e.message : String), true);
  } finally { setSubmitting(false); }
 };

 // Totals for history table TOTAL row
 const filtered = filterProduct === "ALL" ? history : history.filter(r => r.product === filterProduct);
 const totals = {
  op_bal: filtered.reduce((s, r) => s + r.op_bal, 0),
  production: filtered.reduce((s, r) => s + r.production, 0),
  repacking_by_tr: filtered.reduce((s, r) => s + r.repacking_by_tr, 0),
  less_packing_stock: filtered.reduce((s, r) => s + r.less_packing_stock, 0),
  transfer_to_tr: filtered.reduce((s, r) => s + r.transfer_to_tr, 0),
  dispatch: filtered.reduce((s, r) => s + r.dispatch, 0),
  cl_bal: filtered.reduce((s, r) => s + r.cl_bal, 0),
  total_mt: filtered.reduce((s, r) => s + r.total_mt, 0),
 };

 return (
  <>
   <div className="card">
    <h3>{editId ? "Edit Finished Goods Entry" : "Finished Goods Entry (Sulphur Powder)"}</h3>

    {/* Edit mode banner */}
    {editId && (
     <div style={{
      background: "var(--warn-soft)", border: "1px solid var(--warn)",
      borderRadius: 8, padding: "10px 14px", marginBottom: 12,
      display: "flex", justifyContent: "space-between", alignItems: "center",
     }}>
      <span style={{ fontSize: 13, fontWeight: 700, color: "var(--warn)" }}>
       Editing existing entry � save to update, or cancel to discard.
      </span>
      <button type="button" className="btn btn-ghost"
       style={{ width: "auto", padding: "6px 14px", marginTop: 0, fontSize: 12 }}
       onClick={cancelEdit}>
       Cancel Edit
      </button>
     </div>
    )}

    {/* Row 1: Date | Product */}
    <div className="row2">
     <div>
      <label>Date *</label>
      <DateField value={entry.date}
       onChange={v => setField("date", v)} />
     </div>
     <div>
      <label>Sulphur Powder (Product) *</label>
      <select value={entry.product}
       onChange={e => handleProductChange(e.target.value as FgProductName | "")}>
       <option value="">-- Select product --</option>
       {FG_PRODUCTS.map(p => (
        <option key={p.name} value={p.name}>
         {p.name} ({p.bagKg} kg/bag)
        </option>
      ))}
      </select>
     </div>
    </div>

    {/* Bag size info */}
    {entry.product && (
     <div className="field-hint" style={{ marginBottom: 8 }}>
      Bag size: {bagKg} kg/bag | TOTAL MT = C/BAL x {bagKg} / 1000
     </div>
   )}

    {/* Row 2: O/BAL | PROD | Repacking BY TR */}
    <div className="row3">
     <div>
      <label>O/BAL in BAGS</label>
      <NumericInput allowDecimal={false} placeholder="0"
       value={entry.op_bal}
       onChange={e => setField("op_bal", e.target.value)} />
     </div>
     <div>
      <label>PROD</label>
      <NumericInput allowDecimal={false} min="0" placeholder="0"
       value={entry.production}
       onChange={e => setField("production", e.target.value)} />
     </div>
     <div>
      <label>Repacking material / BY TR</label>
      <NumericInput allowDecimal={false} min="0" placeholder="0"
       value={entry.repacking_by_tr}
       onChange={e => setField("repacking_by_tr", e.target.value)} />
     </div>
    </div>

    {/* Row 3: Less packing Stock | Transfer TO TR | Dispatch */}
    <div className="row3">
     <div>
      <label>Less packing Stock</label>
      <NumericInput allowDecimal={false} min="0" placeholder="0"
       value={entry.less_packing_stock}
       onChange={e => setField("less_packing_stock", e.target.value)} />
     </div>
     <div>
      <label>Transfer material / TO TR</label>
      <NumericInput allowDecimal={false} min="0" placeholder="0"
       value={entry.transfer_to_tr}
       onChange={e => setField("transfer_to_tr", e.target.value)} />
     </div>
     <div>
      <label>Dispatch</label>
      <NumericInput allowDecimal={false} min="0" placeholder="0"
       value={entry.dispatch}
       onChange={e => setField("dispatch", e.target.value)} />
     </div>
    </div>

    {/* Row 4: C/BAL computed | TOTAL MT computed | Remark */}
    <div className="row3">
     <div>
      <label>C/BAL IN BAGS (I = C+D+E-F-G-H)</label>
      <input type="text" disabled
       value={clBal != null ? clBal.toFixed(0) : "N/A"}
       style={{
        fontWeight: 700,
        color: clBal != null && clBal < 0 ? "var(--warn)" : "var(--ok)",
       }} />
     </div>
     <div>
      <label>TOTAL MT (J = I x {bagKg}/1000)</label>
      <input type="text" disabled
       value={totalMt != null ? totalMt.toFixed(3) : "N/A"}
       style={{ fontWeight: 700, color: "var(--clay)" }} />
     </div>
     <div>
      <label>Remark</label>
      <input type="text" placeholder="Optional note..."
       value={entry.remark}
       onChange={e => setField("remark", e.target.value)} />
     </div>
    </div>
   </div>

   <button className="btn btn-primary" type="button"
    disabled={submitting || !entry.product || clBal == null}
    onClick={handleSave}>
    {submitting ? "Saving..." : editId ? "Update Entry" : "Save Finished Goods Entry"}
   </button>

   {/* History table */}
   <div className="card" style={{ marginTop: 16 }}>
    <div className="helper-row">
     <h3 style={{ margin: 0 }}>Finished Goods History</h3>
     <select value={filterProduct}
      onChange={e => setFilterProduct(e.target.value as FgProductName | "ALL")}
      style={{ width: "auto", padding: "6px 10px", fontSize: 12 }}>
      <option value="ALL">All Products</option>
      {FG_PRODUCTS.map(p => <option key={p.name} value={p.name}>{p.name}</option>)}
     </select>
    </div>

    {histLoading
     ? <div className="empty">Loading...</div>
     : filtered.length === 0
      ? <div className="empty">No entries yet.</div>
      : (
       <div style={{ overflowX: "auto" }}>
        <table className="dash" style={{ minWidth: 950 }}>
         <thead>
          <tr>
           <th>Date</th>
           <th>Sulphur Powder</th>
           <th style={{ textAlign: "right" }}>O/BAL Bags</th>
           <th style={{ textAlign: "right" }}>PROD</th>
           <th style={{ textAlign: "right" }}>Repkg/BY TR</th>
           <th style={{ textAlign: "right" }}>Less Pkg</th>
           <th style={{ textAlign: "right" }}>Transfer/TO TR</th>
           <th style={{ textAlign: "right" }}>Dispatch</th>
           <th style={{ textAlign: "right" }}>C/BAL Bags</th>
           <th style={{ textAlign: "right", color: "var(--clay)" }}>TOTAL MT</th>
           <th>Remark</th>
           <th></th>
          </tr>
         </thead>
         <tbody>
          {filtered.map(row => (
           <tr key={row.id} style={{ background: editId === row.id ? "var(--warn-soft)" : undefined }}>
            <td style={{ whiteSpace: "nowrap" }}>{fmtDate(row.date)}</td>
            <td style={{ fontSize: 12, fontWeight: 600, maxWidth: 160, whiteSpace: "normal" }}>
             {row.product}
            </td>
            <td style={{ textAlign: "right" }}>{row.op_bal.toFixed(0)}</td>
            <td style={{ textAlign: "right",
             color: row.production > 0 ? "var(--ok)" : undefined }}>
             {row.production > 0 ? "+" + row.production.toFixed(0) : "0"}
            </td>
            <td style={{ textAlign: "right",
             color: row.repacking_by_tr > 0 ? "var(--ok)" : undefined }}>
             {row.repacking_by_tr > 0 ? "+" + row.repacking_by_tr.toFixed(0) : "0"}
            </td>
            <td style={{ textAlign: "right",
             color: row.less_packing_stock > 0 ? "var(--warn)" : undefined }}>
             {row.less_packing_stock > 0 ? row.less_packing_stock.toFixed(0) : "0"}
            </td>
            <td style={{ textAlign: "right",
             color: row.transfer_to_tr > 0 ? "var(--clay)" : undefined }}>
             {row.transfer_to_tr > 0 ? row.transfer_to_tr.toFixed(0) : "0"}
            </td>
            <td style={{ textAlign: "right",
             color: row.dispatch > 0 ? "var(--warn)" : undefined }}>
             {row.dispatch > 0 ? row.dispatch.toFixed(0) : "0"}
            </td>
            <td style={{ textAlign: "right", fontWeight: 700,
             color: row.cl_bal < 0 ? "var(--warn)" : undefined }}>
             {row.cl_bal.toFixed(0)}
            </td>
            <td style={{ textAlign: "right", fontWeight: 700,
             color: "var(--clay)" }}>
             {row.total_mt.toFixed(3)}
            </td>
            <td style={{ fontSize: 11, color: "var(--ink-soft)" }}>
             {nilText(row.remark)}
            </td>
            <td>
             <button type="button" onClick={() => startEdit(row)}
              style={{
               padding: "3px 10px", fontSize: 11, fontWeight: 700,
               border: "1px solid var(--clay)", borderRadius: 6,
               background: editId === row.id ? "var(--warn)" : "var(--clay-soft)",
               color: editId === row.id ? "#fff" : "var(--clay)",
               cursor: "pointer", whiteSpace: "nowrap",
              }}>
              {editId === row.id ? "Editing" : "Edit"}
             </button>
            </td>
           </tr>
         ))}
          {/* TOTAL row */}
          {filtered.length > 1 && (
           <tr style={{ borderTop: "2px solid var(--line)",
            background: "var(--clay-soft)" }}>
            <td colSpan={2} style={{ fontWeight: 700 }}>TOTAL</td>
            <td style={{ textAlign: "right", fontWeight: 700 }}>{totals.op_bal.toFixed(0)}</td>
            <td style={{ textAlign: "right", fontWeight: 700 }}>{totals.production.toFixed(0)}</td>
            <td style={{ textAlign: "right", fontWeight: 700 }}>{totals.repacking_by_tr.toFixed(0)}</td>
            <td style={{ textAlign: "right", fontWeight: 700 }}>{totals.less_packing_stock.toFixed(0)}</td>
            <td style={{ textAlign: "right", fontWeight: 700 }}>{totals.transfer_to_tr.toFixed(0)}</td>
            <td style={{ textAlign: "right", fontWeight: 700 }}>{totals.dispatch.toFixed(0)}</td>
            <td style={{ textAlign: "right", fontWeight: 700 }}>{totals.cl_bal.toFixed(0)}</td>
            <td style={{ textAlign: "right", fontWeight: 700,
             color: "var(--clay)", fontSize: 14 }}>{totals.total_mt.toFixed(3)}</td>
            <td></td>
            <td></td>
           </tr>
         )}
         </tbody>
        </table>
       </div>
     )
    }
   </div>
  </>
);
}

// =============================================================================
// BALL MILL PRODUCTION SECTION
//
// Mirrors the BALL MILL PRODUCTION 2026-27 tab in the DPR Excel.
//
// LEFT SIDE � Ball Mill Manufacturing Details:
//  A Date of Ball Milling
//  B SHIFT (1ST / 2ND)
//  C Party (Lanxess / W10)
//  D BATCH NO
//  E Qty. MFG. Ball Mill (bags)
//  F KG = E * 25
//  G Total weight MT = F / 1000
//
// RIGHT SIDE � Dispatch Details with Closing Stock:
//  H Dispatch Date
//  I LOCATION
//  J BATCH NO (dispatch)
//  K Dispatch Bags
//  L Balance Bags (Running Balance)
//   Formula: L = L_prev + E(1ST) + E(2ND) - K
//
// Formulas implemented:
//  F (KG)     = E * 25
//  G (Total MT)  = F / 1000 = E * 25 / 1000
//  L (Balance)   = prev_L + sum_of_E_for_date - K
// =============================================================================

const BALL_MILL_SHIFTS  = ["1ST", "2ND"] as const;
const BALL_MILL_PARTIES = ["Lanxess", "W10"] as const;

type BallMillShift = (typeof BALL_MILL_SHIFTS)[number];
type BallMillParty = (typeof BALL_MILL_PARTIES)[number];

/** One production row (left side) */
interface BmProdRow {
 date: string;
 shift: BallMillShift | "";
 party: BallMillParty | "";
 batch_no: string;
 qty_mfg: string;    // E � Qty. MFG. Ball Mill (bags)
 kg: number | null;   // F = E * 25
 total_mt: number | null; // G = F / 1000
}

/** One dispatch row (right side) � can be on the same or different date */
interface BmDispatchRow {
 dispatch_date: string;
 location: string;
 batch_no: string;
 dispatch_bags: string; // K
}

/** Saved combined entry per submit */
interface SavedBmEntry {
 id: string;
 date: string;
 prod_rows: BmProdRow[];
 dispatch_rows: BmDispatchRow[];
 balance_bags: number; // L � running balance stored
}

function blankProdRow(): BmProdRow {
 return { date: today(), shift: "", party: "", batch_no: "", qty_mfg: "", kg: null, total_mt: null };
}
function blankBmDispatchRow(): BmDispatchRow {
 return { dispatch_date: today(), location: "", batch_no: "", dispatch_bags: "" };
}

function computeBmRow(r: BmProdRow): BmProdRow {
 const e = Number(r.qty_mfg);
 const kg = Number.isFinite(e) && e >= 0 ? e * 25 : null;
 return { ...r, kg, total_mt: kg != null ? kg / 1000 : null };
}

interface BmDraft { prodRows: BmProdRow[]; dispatchRows: BmDispatchRow[]; prevBalance: string }

function BallMillSection() {
 const { user } = useAuth();
 const { showToast } = useToast();
 const supabase = createClient();
 const pathname = usePathname();
 const draft = useFormDraft<BmDraft>(draftKey(pathname, "ball_mill", user?.id));

 const [prodRows, setProdRows]     = useState<BmProdRow[]>(() => draft.restored?.prodRows ?? [blankProdRow()]);
 const [dispatchRows, setDispatchRows] = useState<BmDispatchRow[]>(() => draft.restored?.dispatchRows ?? [blankBmDispatchRow()]);
 const [prevBalance, setPrevBalance]  = useState<string>(() => draft.restored?.prevBalance ?? "");
 const draftSave = draft.save;
 useEffect(() => { draftSave({ prodRows, dispatchRows, prevBalance }); }, [prodRows, dispatchRows, prevBalance, draftSave]);
 const [submitting, setSubmitting]   = useState(false);
 const [history, setHistory]      = useState<SavedBmEntry[]>([]);
 const [histLoading, setHistLoading]  = useState(true);

 // Computed balance: prev_L + sum(E rows) - sum(K dispatches)
 const sumProd   = prodRows.reduce((s, r) => s + (Number(r.qty_mfg) || 0), 0);
 const sumDispatch = dispatchRows.reduce((s, r) => s + (Number(r.dispatch_bags) || 0), 0);
 const prevBal   = Number(prevBalance) || 0;
 const newBalance  = prevBal + sumProd - sumDispatch;

 // Prod row helpers
 const updateProdRow = (idx: number, patch: Partial<BmProdRow>) => {
  setProdRows(prev => prev.map((r, i) =>
   i === idx ? computeBmRow({ ...r, ...patch }) : r
 ));
 };
 const addProdRow  = () => setProdRows(prev => [...prev, blankProdRow()]);
 const removeProdRow = (idx: number) => {
  if (prodRows.length === 1) return;
  setProdRows(prev => prev.filter((_, i) => i !== idx));
 };

 // Dispatch row helpers
 const updateDispatch = (idx: number, patch: Partial<BmDispatchRow>) =>
  setDispatchRows(prev => prev.map((r, i) => i === idx ? { ...r, ...patch } : r));
 const addDispatch  = () => setDispatchRows(prev => [...prev, blankBmDispatchRow()]);
 const removeDispatch = (idx: number) => {
  if (dispatchRows.length === 1) return;
  setDispatchRows(prev => prev.filter((_, i) => i !== idx));
 };

 const loadHistory = useCallback(async () => {
  setHistLoading(true);
  const { data, error } = await supabase
   .from("stores_stock_ledger")
   .select("id, transaction_date, remark")
   .eq("reference_type", "ball_mill_entry")
   .order("transaction_date", { ascending: false })
   .order("created_at", { ascending: false })
   .limit(200);
  if (error) { showToast("Could not load: " + error.message, true); setHistLoading(false); return; }
  const rows: SavedBmEntry[] = [];
  for (const row of (data ?? []) as { id: string; transaction_date: string; remark: string | null }[]) {
   try {
    const p = JSON.parse(row.remark ?? "{}") as Partial<SavedBmEntry>;
    rows.push({
     id: row.id, date: row.transaction_date,
     prod_rows:   p.prod_rows   ?? [],
     dispatch_rows: p.dispatch_rows ?? [],
     balance_bags: p.balance_bags ?? 0,
    });
   } catch { /* skip */ }
  }
  setHistory(rows);
  // Auto-fill prev balance from most recent entry
  if (rows.length > 0) setPrevBalance(String(rows[0].balance_bags));
  setHistLoading(false);
 }, [supabase, showToast]);

 useEffect(() => { loadHistory(); }, [loadHistory]);

 const handleSave = async () => {
  if (!user) return;
  const hasAnyProd = prodRows.some(r => r.qty_mfg.trim() !== "" && r.date && r.shift && r.party);
  if (!hasAnyProd) { showToast("Fill at least one production row (date, shift, party, qty).", true); return; }
  setSubmitting(true);
  try {
   const { data: anchor } = await supabase
    .from("stores_stock_items").select("id, factory_id")
    .eq("is_active", true).limit(1).maybeSingle();
   if (!anchor) {
    showToast("No stock items found. Run migration 027 first.", true);
    setSubmitting(false); return;
   }
   const computedRows = prodRows.map(computeBmRow);
   const payload: Omit<SavedBmEntry, "id"> = {
    date:     computedRows[0]?.date ?? today(),
    prod_rows:   computedRows,
    dispatch_rows: dispatchRows,
    balance_bags: newBalance,
   };
   const { error } = await supabase.from("stores_stock_ledger").insert({
    item_id:      anchor.id,
    factory_id:     anchor.factory_id,
    transaction_date:  payload.date,
    transaction_source: "manual",
    qty_received:    sumProd * 25,
    qty_issued:     sumDispatch * 25,
    dispatch_qty:    0,
    closing_balance:  newBalance,
    reference_type:   "ball_mill_entry",
    remark:       JSON.stringify(payload),
    entered_by:     user.id,
   });
   if (error) { showToast("Save failed: " + error.message, true); return; }

   const nowISO = new Date().toISOString();
   const { subject, html } = buildBallMillEmail({
    date: payload.date, sumProdBags: sumProd, sumDispatchBags: sumDispatch,
    balanceBags: newBalance, submittedByName: "Stores", submittedAt: nowISO,
   });
   void notifyEvent({
    eventType: "stores_ball_mill", subject, html, factoryId: anchor.factory_id,
    sheetData: {
     type: "append", target: "stores", tab: "Ball Mill",
     // One summary row per save -- if multiple prod/dispatch rows were
     // entered in this submit, only the first of each is shown here; the
     // full per-row detail lives in Supabase (stores_stock_ledger.remark).
     values: [
      computedRows[0]?.date ?? payload.date,
      computedRows[0]?.shift ?? null,
      computedRows[0]?.party ?? null,
      computedRows[0]?.batch_no ?? null,
      computedRows[0]?.qty_mfg ?? null,
      computedRows[0]?.kg ?? null,
      computedRows[0]?.total_mt ?? null,
      dispatchRows[0]?.dispatch_date ?? null,
      dispatchRows[0]?.location ?? null,
      dispatchRows[0]?.dispatch_bags ?? null,
      newBalance, "Stores", nowISO,
     ],
    },
   });

   showToast("Ball Mill entry saved -- Balance: " + newBalance + " bags");
   draft.clear();
   setProdRows([blankProdRow()]);
   setDispatchRows([blankBmDispatchRow()]);
   loadHistory();
  } catch (e: unknown) {
   showToast("Error: " + (e instanceof Error ? e.message : String), true);
  } finally { setSubmitting(false); }
 };

 return (
  <>
   {/* -- Manufacturing Details -- */}
   <div className="card">
    <div className="helper-row" style={{ marginBottom: 8 }}>
     <h3 style={{ margin: 0 }}>Ball Mill Manufacturing Details</h3>
     <button type="button" className="btn btn-ghost"
      style={{ width: "auto", padding: "6px 14px", fontSize: 12, marginTop: 0 }}
      onClick={addProdRow}>+ Add Row</button>
    </div>
    <div style={{ overflowX: "auto" }}>
     <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
      <thead>
       <tr style={{ background: "var(--clay-soft)" }}>
        <th style={{ padding: "8px 6px", textAlign: "left", fontSize: 11 }}>Date</th>
        <th style={{ padding: "8px 6px", textAlign: "left", fontSize: 11 }}>Shift</th>
        <th style={{ padding: "8px 6px", textAlign: "left", fontSize: 11 }}>Party</th>
        <th style={{ padding: "8px 6px", textAlign: "left", fontSize: 11 }}>Batch No</th>
        <th style={{ padding: "8px 6px", textAlign: "right", fontSize: 11 }}>Qty MFG Bags</th>
        <th style={{ padding: "8px 6px", textAlign: "right", fontSize: 11 }}>KG (= Bags x 25)</th>
        <th style={{ padding: "8px 6px", textAlign: "right", fontSize: 11 }}>Total MT</th>
        <th style={{ padding: "8px 6px", width: 36 }}></th>
       </tr>
      </thead>
      <tbody>
       {prodRows.map((row, idx) => (
        <tr key={idx} style={{ borderBottom: "1px solid var(--line)" }}>
         <td style={{ padding: "6px 4px" }}>
          <DateField value={row.date}
           onChange={v => updateProdRow(idx, { date: v })}
           style={{ width: 130, padding: "4px 6px", fontSize: 12,
            border: "1px solid var(--line)", borderRadius: 6 }} />
         </td>
         <td style={{ padding: "6px 4px" }}>
          <select value={row.shift}
           onChange={e => updateProdRow(idx, { shift: e.target.value as BallMillShift | "" })}
           style={{ padding: "4px 6px", fontSize: 12,
            border: "1px solid var(--line)", borderRadius: 6 }}>
           <option value="">--</option>
           {BALL_MILL_SHIFTS.map(s => (
            <option key={s} value={s}>{s}</option>
          ))}
          </select>
         </td>
         <td style={{ padding: "6px 4px" }}>
          <select value={row.party}
           onChange={e => updateProdRow(idx, { party: e.target.value as BallMillParty | "" })}
           style={{ padding: "4px 6px", fontSize: 12,
            border: "1px solid var(--line)", borderRadius: 6 }}>
           <option value="">--</option>
           {BALL_MILL_PARTIES.map(p => (
            <option key={p} value={p}
             style={{ color: p === "Lanxess" ? "var(--clay)" : "var(--ok)" }}>
             {p}
            </option>
          ))}
          </select>
         </td>
         <td style={{ padding: "6px 4px" }}>
          <input type="text" value={row.batch_no}
           onChange={e => updateProdRow(idx, { batch_no: e.target.value })}
           placeholder="e.g. 215"
           style={{ width: 80, padding: "4px 6px", fontSize: 12,
            border: "1px solid var(--line)", borderRadius: 6 }} />
         </td>
         <td style={{ padding: "6px 4px", textAlign: "right" }}>
          <NumericInput allowDecimal={false} min="0" value={row.qty_mfg}
           onChange={e => updateProdRow(idx, { qty_mfg: e.target.value })}
           placeholder="0"
           style={{ width: 70, padding: "4px 6px", fontSize: 12,
            border: "1px solid var(--line)", borderRadius: 6,
            textAlign: "right" }} />
         </td>
         <td style={{ padding: "6px 4px", textAlign: "right", fontWeight: 600 }}>
          {row.kg != null ? row.kg.toFixed(0) : "0"}
         </td>
         <td style={{ padding: "6px 4px", textAlign: "right", fontWeight: 600,
          color: "var(--clay)" }}>
          {row.total_mt != null ? row.total_mt.toFixed(3) : "0.000"}
         </td>
         <td style={{ padding: "6px 4px", textAlign: "center" }}>
          {prodRows.length > 1 && (
           <button type="button" onClick={() => removeProdRow(idx)}
            style={{ background: "none", border: "none",
             color: "var(--warn)", cursor: "pointer", fontSize: 14 }}>
            x
           </button>
         )}
         </td>
        </tr>
      ))}
       {/* Summary row */}
       <tr style={{ background: "var(--clay-soft)", fontWeight: 700 }}>
        <td colSpan={4} style={{ padding: "8px 6px", fontSize: 12 }}>Total</td>
        <td style={{ padding: "8px 6px", textAlign: "right" }}>{sumProd}</td>
        <td style={{ padding: "8px 6px", textAlign: "right" }}>{(sumProd * 25).toFixed(0)}</td>
        <td style={{ padding: "8px 6px", textAlign: "right", color: "var(--clay)" }}>
         {(sumProd * 25 / 1000).toFixed(3)}
        </td>
        <td></td>
       </tr>
      </tbody>
     </table>
    </div>
   </div>

   {/* -- Dispatch Details -- */}
   <div className="card">
    <div className="helper-row" style={{ marginBottom: 8 }}>
     <h3 style={{ margin: 0 }}>Dispatch Details with Closing Stock</h3>
     <button type="button" className="btn btn-ghost"
      style={{ width: "auto", padding: "6px 14px", fontSize: 12, marginTop: 0 }}
      onClick={addDispatch}>+ Add Dispatch</button>
    </div>
    <div style={{ overflowX: "auto" }}>
     <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
      <thead>
       <tr style={{ background: "#e8f4e8" }}>
        <th style={{ padding: "8px 6px", textAlign: "left", fontSize: 11 }}>Dispatch Date</th>
        <th style={{ padding: "8px 6px", textAlign: "left", fontSize: 11 }}>Location</th>
        <th style={{ padding: "8px 6px", textAlign: "left", fontSize: 11 }}>Batch No</th>
        <th style={{ padding: "8px 6px", textAlign: "right", fontSize: 11 }}>Dispatch Bags</th>
        <th style={{ padding: "8px 6px", width: 36 }}></th>
       </tr>
      </thead>
      <tbody>
       {dispatchRows.map((row, idx) => (
        <tr key={idx} style={{ borderBottom: "1px solid var(--line)" }}>
         <td style={{ padding: "6px 4px" }}>
          <DateField value={row.dispatch_date}
           onChange={v => updateDispatch(idx, { dispatch_date: v })}
           style={{ width: 130, padding: "4px 6px", fontSize: 12,
            border: "1px solid var(--line)", borderRadius: 6 }} />
         </td>
         <td style={{ padding: "6px 4px" }}>
          <input type="text" value={row.location}
           onChange={e => updateDispatch(idx, { location: e.target.value })}
           placeholder="e.g. Pune, Lanxess"
           style={{ width: 100, padding: "4px 6px", fontSize: 12,
            border: "1px solid var(--line)", borderRadius: 6 }} />
         </td>
         <td style={{ padding: "6px 4px" }}>
          <input type="text" value={row.batch_no}
           onChange={e => updateDispatch(idx, { batch_no: e.target.value })}
           placeholder="e.g. 1,05,11,31"
           style={{ width: 120, padding: "4px 6px", fontSize: 12,
            border: "1px solid var(--line)", borderRadius: 6 }} />
         </td>
         <td style={{ padding: "6px 4px", textAlign: "right" }}>
          <NumericInput allowDecimal={false} min="0" value={row.dispatch_bags}
           onChange={e => updateDispatch(idx, { dispatch_bags: e.target.value })}
           placeholder="0"
           style={{ width: 70, padding: "4px 6px", fontSize: 12,
            border: "1px solid var(--line)", borderRadius: 6,
            textAlign: "right" }} />
         </td>
         <td style={{ padding: "6px 4px", textAlign: "center" }}>
          {dispatchRows.length > 1 && (
           <button type="button" onClick={() => removeDispatch(idx)}
            style={{ background: "none", border: "none",
             color: "var(--warn)", cursor: "pointer", fontSize: 14 }}>
            x
           </button>
         )}
         </td>
        </tr>
      ))}
      </tbody>
     </table>
    </div>
   </div>

   {/* -- Running Balance -- */}
   <div className="card">
    <h3>Running Balance (L = prev_L + sum_E - sum_K)</h3>
    <div className="row3">
     <div>
      <label>Previous Balance (L_prev)</label>
      <NumericInput allowDecimal={false} min="0" placeholder="0"
       value={prevBalance}
       onChange={e => setPrevBalance(e.target.value)} />
      <div className="field-hint">Auto-filled from last saved entry</div>
     </div>
     <div>
      <label>Total Produced (sum E)</label>
      <input type="text" disabled value={sumProd}
       style={{ fontWeight: 600, color: "var(--ok)" }} />
     </div>
     <div>
      <label>Total Dispatched (sum K)</label>
      <input type="text" disabled value={sumDispatch}
       style={{ fontWeight: 600, color: "var(--warn)" }} />
     </div>
    </div>
    <div style={{
     marginTop: 12, padding: "12px 16px",
     background: "var(--clay-soft)", borderRadius: 8,
     display: "flex", justifyContent: "space-between", alignItems: "center",
    }}>
     <span style={{ fontWeight: 700, fontSize: 14 }}>
      Balance Bags (L = {prevBal} + {sumProd} - {sumDispatch})
     </span>
     <span style={{ fontWeight: 700, fontSize: 20,
      color: newBalance < 0 ? "var(--warn)" : "var(--clay)" }}>
      {newBalance} bags
     </span>
    </div>
   </div>

   <button className="btn btn-primary" type="button"
    disabled={submitting} onClick={handleSave}>
    {submitting ? "Saving..." : "Save Ball Mill Entry"}
   </button>

   {/* -- History -- */}
   <div className="card" style={{ marginTop: 16 }}>
    <h3>Ball Mill History</h3>
    {histLoading ? <div className="empty">Loading...</div>
     : history.length === 0 ? <div className="empty">No entries yet.</div>
     : history.map(entry => (
      <div key={entry.id} style={{
       border: "1px solid var(--line)", borderRadius: 8,
       padding: 12, marginBottom: 12,
      }}>
       <div style={{ display: "flex", justifyContent: "space-between",
        marginBottom: 8, fontWeight: 700, fontSize: 13 }}>
        <span>{fmtDate(entry.date)}</span>
        <span style={{ color: "var(--clay)" }}>
         Balance: {entry.balance_bags} bags
        </span>
       </div>

       {/* Production rows */}
       {entry.prod_rows.length > 0 && (
        <div style={{ overflowX: "auto", marginBottom: 8 }}>
         <table className="dash" style={{ minWidth: 500, fontSize: 12 }}>
          <thead>
           <tr>
            <th>Date</th><th>Shift</th><th>Party</th>
            <th>Batch</th>
            <th style={{ textAlign: "right" }}>Bags</th>
            <th style={{ textAlign: "right" }}>KG</th>
            <th style={{ textAlign: "right" }}>MT</th>
           </tr>
          </thead>
          <tbody>
           {entry.prod_rows.map((r, i) => (
            <tr key={i}>
             <td>{fmtDate(r.date)}</td>
             <td style={{ fontWeight: 700,
              color: r.shift === "1ST" ? "var(--clay)" : "var(--ok)" }}>
              {r.shift}
             </td>
             <td style={{ color: r.party === "Lanxess" ? "var(--clay)" : "var(--ok)",
              fontWeight: 600 }}>{r.party}</td>
             <td>{nilText(r.batch_no)}</td>
             <td style={{ textAlign: "right" }}>{r.qty_mfg || "0"}</td>
             <td style={{ textAlign: "right" }}>{r.kg != null ? r.kg.toFixed(0) : "0"}</td>
             <td style={{ textAlign: "right" }}>
              {r.total_mt != null ? r.total_mt.toFixed(3) : "0.000"}
             </td>
            </tr>
          ))}
          </tbody>
         </table>
        </div>
      )}

       {/* Dispatch rows */}
       {entry.dispatch_rows.some(r => r.dispatch_bags.trim() !== "") && (
        <div style={{ overflowX: "auto" }}>
         <table className="dash" style={{ minWidth: 420, fontSize: 12 }}>
          <thead>
           <tr>
            <th>Dispatch Date</th>
            <th>Location</th>
            <th>Batch No</th>
            <th style={{ textAlign: "right" }}>Dispatch Bags</th>
           </tr>
          </thead>
          <tbody>
           {entry.dispatch_rows.filter(r => r.dispatch_bags.trim() !== "").map((r, i) => (
            <tr key={i}>
             <td>{fmtDate(r.dispatch_date)}</td>
             <td>{nilText(r.location)}</td>
             <td>{nilText(r.batch_no)}</td>
             <td style={{ textAlign: "right", fontWeight: 700,
              color: "var(--warn)" }}>
              {r.dispatch_bags}
             </td>
            </tr>
          ))}
          </tbody>
         </table>
        </div>
      )}
      </div>
    ))
    }
   </div>
  </>
);
}

// =============================================================================
// BATCH WISE SECTION
//
// Columns (from the Excel Batch Wise tab):
//  A Batch No.
//  B Qty in Bags
//  C Code
//  D Mfg Date
//  E Qty in MT    = IF(Code="Rubber" OR "JKI", B*50, B*25) / 1000
//  F 1st Dispatch Date
//  G 1st Inv No.
//  H 1st Qty in Bag
//  I 2nd Dispatch Date
//  J 2nd Inv No.
//  K 2nd Qty in Bag
//  (more dispatch slots can be added)
//  O Remaining Qty in Bags = B - H - K - N...
//  P Remaining Qty in MT  = IF(Code="Rubber" OR "JKI", O*50, O*25) / 1000
//
// Dispatch slots: starts with 2, user can add more (3rd, 4th, etc.)
// Column B also supports manual arithmetic expressions (e.g. "12+49+51").
// =============================================================================

const BATCH_CODES = [
 "JKI","MRF","P2615","w10","Ceat","Apollo","R5299","Rubber",
 "Export","Lanxess","160108","Shakti","2615","BKT",
] as const;
type BatchCode = (typeof BATCH_CODES)[number];

// Codes that use 50 kg bags
const HEAVY_CODES: string[] = ["Rubber", "JKI"];

function bagKgForCode(code: string): number {
 return HEAVY_CODES.includes(code) ? 50 : 25;
}

/** Evaluate a simple arithmetic expression like "12+49+51" safely */
function evalArith(s: string): number | null {
 const trimmed = s.trim();
 if (trimmed === "") return null;
 // Only allow digits, +, -, spaces, dots
 if (!/^[\d\s+\-.]+$/.test(trimmed)) return null;
 try {
  // Split on + and -, parse as sum
  const parts = trimmed.split("+").map(p => p.trim());
  const total = parts.reduce((sum, p) => {
   const n = Number(p);
   return Number.isFinite(n) ? sum + n : NaN;
  }, 0);
  return Number.isFinite(total) ? total : null;
 } catch { return null; }
}

interface DispatchSlot {
 date: string;
 inv_no: string;
 qty_bags: string;
}

interface BatchWiseEntry {
 batch_no: string;
 qty_bags: string;     // B � supports "12+49+51" arithmetic
 code: BatchCode | "";
 mfg_date: string;
 dispatches: DispatchSlot[];
}

interface SavedBatchRow {
 id: string;
 batch_no: string;
 qty_bags_expr: string;
 qty_bags: number;
 code: string;
 mfg_date: string;
 qty_mt: number;
 dispatches: DispatchSlot[];
 remaining_bags: number;
 remaining_mt: number;
}

function blankDispatchSlot(): DispatchSlot {
 return { date: "", inv_no: "", qty_bags: "" };
}

function blankBatchEntry(): BatchWiseEntry {
 return {
  batch_no: "", qty_bags: "", code: "", mfg_date: today(),
  dispatches: [blankDispatchSlot(), blankDispatchSlot()],
 };
}

function computeBatchDerived(e: BatchWiseEntry): {
 qtyBags: number | null;
 qtyMt: number | null;
 remainingBags: number | null;
 remainingMt: number | null;
} {
 const qtyBags = evalArith(e.qty_bags);
 const bkKg = bagKgForCode(e.code);
 const qtyMt = qtyBags != null ? (qtyBags * bkKg) / 1000 : null;

 const totalDispatched = e.dispatches.reduce((s, d) => {
  const n = evalArith(d.qty_bags);
  return s + (n ?? 0);
 }, 0);

 const remainingBags = qtyBags != null ? qtyBags - totalDispatched : null;
 const remainingMt  = remainingBags != null ? (remainingBags * bkKg) / 1000 : null;

 return { qtyBags, qtyMt, remainingBags, remainingMt };
}

function BatchWiseSection() {
 const { user } = useAuth();
 const { showToast } = useToast();
 const supabase = createClient();
 const pathname = usePathname();
 const draft = useFormDraft<BatchWiseEntry>(draftKey(pathname, "batch_wise", user?.id));

 const [entry, setEntry]      = useState<BatchWiseEntry>(() => draft.restored ?? blankBatchEntry());
 const draftSave = draft.save;
 useEffect(() => { draftSave(entry); }, [entry, draftSave]);
 const [submitting, setSubmitting] = useState(false);
 const [history, setHistory]    = useState<SavedBatchRow[]>([]);
 const [histLoading, setHistLoading] = useState(true);
 const [filterCode, setFilterCode] = useState<BatchCode | "ALL">("ALL");

 const derived = computeBatchDerived(entry);

 const setField = <K extends keyof BatchWiseEntry>(key: K, val: BatchWiseEntry[K]) =>
  setEntry(prev => ({ ...prev, [key]: val }));

 const updateDispatch = (idx: number, patch: Partial<DispatchSlot>) =>
  setEntry(prev => ({
   ...prev,
   dispatches: prev.dispatches.map((d, i) => i === idx ? { ...d, ...patch } : d),
  }));

 const addDispatch = () =>
  setEntry(prev => ({ ...prev, dispatches: [...prev.dispatches, blankDispatchSlot()] }));

 const removeDispatch = (idx: number) => {
  if (entry.dispatches.length <= 2) {
   showToast("Minimum 2 dispatch slots required.", true); return;
  }
  setEntry(prev => ({ ...prev, dispatches: prev.dispatches.filter((_, i) => i !== idx) }));
 };

 const loadHistory = useCallback(async () => {
  setHistLoading(true);
  const { data, error } = await supabase
   .from("stores_stock_ledger")
   .select("id, transaction_date, remark")
   .eq("reference_type", "batch_wise_entry")
   .order("transaction_date", { ascending: false })
   .order("created_at", { ascending: false })
   .limit(300);
  if (error) { showToast("Could not load: " + error.message, true); setHistLoading(false); return; }
  const rows: SavedBatchRow[] = [];
  for (const row of (data ?? []) as { id: string; transaction_date: string; remark: string | null }[]) {
   try {
    const p = JSON.parse(row.remark ?? "{}") as Partial<SavedBatchRow>;
    rows.push({
     id: row.id,
     batch_no:    p.batch_no    ?? "",
     qty_bags_expr: p.qty_bags_expr ?? "",
     qty_bags:    p.qty_bags    ?? 0,
     code:      p.code      ?? "",
     mfg_date:    p.mfg_date    ?? row.transaction_date,
     qty_mt:     p.qty_mt     ?? 0,
     dispatches:   p.dispatches   ?? [],
     remaining_bags: p.remaining_bags ?? 0,
     remaining_mt:  p.remaining_mt  ?? 0,
    });
   } catch { /* skip */ }
  }
  setHistory(rows); setHistLoading(false);
 }, [supabase, showToast]);

 useEffect(() => { loadHistory(); }, [loadHistory]);

 const handleSave = async () => {
  if (!entry.batch_no.trim()) { showToast("Enter a Batch No.", true); return; }
  if (!entry.code) { showToast("Select a Code.", true); return; }
  if (derived.qtyBags == null) { showToast("Enter a valid Qty in Bags (numbers or arithmetic like 12+49+51).", true); return; }
  if (!user) return;
  setSubmitting(true);
  try {
   const { data: anchor } = await supabase
    .from("stores_stock_items").select("id, factory_id")
    .eq("is_active", true).limit(1).maybeSingle();
   if (!anchor) {
    showToast("No stock items found. Run migration 027 first.", true);
    setSubmitting(false); return;
   }
   const totalDispatched = entry.dispatches.reduce((s, d) => s + (evalArith(d.qty_bags) ?? 0), 0);
   const payload: Omit<SavedBatchRow, "id"> = {
    batch_no:    entry.batch_no.trim(),
    qty_bags_expr: entry.qty_bags.trim(),
    qty_bags:    derived.qtyBags ?? 0,
    code:      entry.code,
    mfg_date:    entry.mfg_date,
    qty_mt:     derived.qtyMt ?? 0,
    dispatches:   entry.dispatches,
    remaining_bags: derived.remainingBags ?? 0,
    remaining_mt:  derived.remainingMt  ?? 0,
   };
   const { error } = await supabase.from("stores_stock_ledger").insert({
    item_id:      anchor.id,
    factory_id:     anchor.factory_id,
    transaction_date:  entry.mfg_date || today(),
    transaction_source: "manual",
    qty_received:    derived.qtyBags ?? 0,
    qty_issued:     totalDispatched,
    dispatch_qty:    0,
    closing_balance:  derived.remainingBags ?? 0,
    reference_type:   "batch_wise_entry",
    remark:       JSON.stringify(payload),
    entered_by:     user.id,
   });
   if (error) { showToast("Save failed: " + error.message, true); return; }

   const nowISO = new Date().toISOString();
   const { subject, html } = buildBatchWiseEmail({
    batchNo: entry.batch_no, code: entry.code, mfgDate: entry.mfg_date || null,
    qtyBags: derived.qtyBags ?? 0, qtyMt: derived.qtyMt ?? 0,
    remainingBags: derived.remainingBags ?? 0, remainingMt: derived.remainingMt ?? 0,
    submittedByName: "Stores", submittedAt: nowISO,
   });
   void notifyEvent({
    eventType: "stores_batch_wise", subject, html, factoryId: anchor.factory_id,
    sheetData: {
     type: "append", target: "stores", tab: "Batch Wise",
     values: [
      entry.batch_no, derived.qtyBags ?? 0, entry.code, entry.mfg_date || null,
      derived.qtyMt ?? 0, derived.remainingBags ?? 0, derived.remainingMt ?? 0,
      JSON.stringify(entry.dispatches), "Stores", nowISO,
     ],
    },
   });

   showToast("Batch saved -- " + entry.batch_no + " Remaining: " + (derived.remainingBags ?? 0) + " bags / " + (derived.remainingMt ?? 0).toFixed(3) + " MT");
   draft.clear();
   setEntry(blankBatchEntry()); loadHistory();
  } catch (e: unknown) {
   showToast("Error: " + (e instanceof Error ? e.message : String), true);
  } finally { setSubmitting(false); }
 };

 const filtered = filterCode === "ALL" ? history : history.filter(r => r.code === filterCode);

 return (
  <>
   <div className="card">
    <h3>Batch Wise Entry</h3>

    {/* Row 1: Batch No | Code | Mfg Date */}
    <div className="row3">
     <div>
      <label>Batch No. *</label>
      <input type="text" placeholder="e.g. 164, Ex61"
       value={entry.batch_no}
       onChange={e => setField("batch_no", e.target.value)} />
     </div>
     <div>
      <label>Code *</label>
      <select value={entry.code}
       onChange={e => setField("code", e.target.value as BatchCode | "")}>
       <option value="">-- Select code --</option>
       {BATCH_CODES.map(c => (
        <option key={c} value={c}>
         {c} {HEAVY_CODES.includes(c) ? "(50 kg/bag)" : "(25 kg/bag)"}
        </option>
      ))}
      </select>
     </div>
     <div>
      <label>Mfg Date</label>
      <DateField value={entry.mfg_date}
       onChange={v => setField("mfg_date", v)} />
     </div>
    </div>

    {/* Row 2: Qty in Bags (supports arithmetic) | Qty in MT (computed) */}
    <div className="row2">
     <div>
      <label>Qty in Bags -- supports arithmetic like 12+49+51</label>
      <input type="text" placeholder="e.g. 200 or 12+49+51"
       value={entry.qty_bags}
       onChange={e => setField("qty_bags", e.target.value)} />
      {derived.qtyBags != null && entry.qty_bags.includes("+") && (
       <div className="field-hint">= {derived.qtyBags} bags</div>
     )}
     </div>
     <div>
      <label>
       Qty in MT (E = B x {entry.code ? bagKgForCode(entry.code) : 25} / 1000)
     </label>
      <input type="text" disabled
       value={derived.qtyMt != null ? derived.qtyMt.toFixed(3) : "N/A"}
       style={{ fontWeight: 700, color: "var(--ok)" }} />
     </div>
    </div>

    {/* Dispatch Slots */}
    <div style={{ marginTop: 12 }}>
     <div style={{ display: "flex", justifyContent: "space-between",
      alignItems: "center", marginBottom: 8 }}>
      <label style={{ margin: 0, fontSize: 13, fontWeight: 700,
       color: "var(--clay)", textTransform: "uppercase" }}>
       Dispatch Details ({entry.dispatches.length} slots)
     </label>
      <button type="button" className="btn btn-ghost"
       style={{ width: "auto", padding: "5px 12px", fontSize: 12, marginTop: 0 }}
       onClick={addDispatch}>
       + Add Dispatch Slot
      </button>
     </div>

     {entry.dispatches.map((d, idx) => (
      <div key={idx} style={{
       border: "1px solid var(--line)", borderRadius: 8,
       padding: 10, marginBottom: 8, background: "var(--surface)",
      }}>
       <div style={{ display: "flex", justifyContent: "space-between",
        marginBottom: 8 }}>
        <span style={{ fontWeight: 700, fontSize: 12,
         color: "var(--ink-soft)" }}>
         {idx === 0 ? "1st" : idx === 1 ? "2nd" : idx === 2 ? "3rd" : (idx+1)+"th"} Dispatch
        </span>
        {entry.dispatches.length > 2 && (
         <button type="button"
          onClick={() => removeDispatch(idx)}
          style={{ background: "none", border: "none",
           color: "var(--warn)", cursor: "pointer",
           fontSize: 12, fontWeight: 700 }}>
          Remove
         </button>
       )}
       </div>
       <div className="row3">
        <div>
         <label style={{ fontSize: 11 }}>
          {idx === 0 ? "F" : idx === 1 ? "I" : idx === 2 ? "L" : String.fromCharCode(70 + idx*3)} � Dispatch Date
        </label>
         <DateField value={d.date}
          onChange={v => updateDispatch(idx, { date: v })} />
        </div>
        <div>
         <label style={{ fontSize: 11 }}>
          {idx === 0 ? "G" : idx === 1 ? "J" : idx === 2 ? "M" : "-"} � Inv No.
        </label>
         <input type="text" placeholder="e.g. C/119/26-27"
          value={d.inv_no}
          onChange={e => updateDispatch(idx, { inv_no: e.target.value })} />
        </div>
        <div>
         <label style={{ fontSize: 11 }}>
          {idx === 0 ? "H" : idx === 1 ? "K" : idx === 2 ? "N" : "-"} � Qty in Bags (arithmetic ok)
        </label>
         <input type="text" placeholder="e.g. 28 or 2+12+26"
          value={d.qty_bags}
          onChange={e => updateDispatch(idx, { qty_bags: e.target.value })} />
         {d.qty_bags.includes("+") && evalArith(d.qty_bags) != null && (
          <div className="field-hint">= {evalArith(d.qty_bags)} bags</div>
        )}
        </div>
       </div>
      </div>
    ))}
    </div>

    {/* Remaining summary */}
    <div style={{
     marginTop: 12, padding: "12px 16px",
     background: "var(--clay-soft)", borderRadius: 8,
    }}>
     <div style={{ display: "flex", justifyContent: "space-between",
      alignItems: "center" }}>
      <div>
       <div style={{ fontWeight: 700, fontSize: 13 }}>
        Remaining Qty in Bags (O = B - H - K - N...)
       </div>
       <div className="field-hint">
        {derived.qtyBags ?? 0}{" "}
        {entry.dispatches.map((d, i) => {
         const n = evalArith(d.qty_bags);
         return n != null && n > 0 ? " - " + n : "";
        }).join("")}
        {" "}= {derived.remainingBags ?? 0}
       </div>
      </div>
      <div style={{ textAlign: "right" }}>
       <div style={{ fontWeight: 700, fontSize: 18,
        color: (derived.remainingBags ?? 0) < 0 ? "var(--warn)" : "var(--clay)" }}>
        {derived.remainingBags ?? 0} bags
       </div>
       <div style={{ fontWeight: 700, fontSize: 14,
        color: "var(--ink-soft)" }}>
        {derived.remainingMt != null ? derived.remainingMt.toFixed(3) : "0.000"} MT
       </div>
      </div>
     </div>
    </div>
   </div>

   <button className="btn btn-primary" type="button"
    disabled={submitting || !entry.batch_no.trim() || !entry.code}
    onClick={handleSave}>
    {submitting ? "Saving..." : "Save Batch Entry"}
   </button>

   {/* History table */}
   <div className="card" style={{ marginTop: 16 }}>
    <div className="helper-row">
     <h3 style={{ margin: 0 }}>Batch Wise History</h3>
     <select value={filterCode}
      onChange={e => setFilterCode(e.target.value as BatchCode | "ALL")}
      style={{ width: "auto", padding: "6px 10px", fontSize: 12 }}>
      <option value="ALL">All Codes</option>
      {BATCH_CODES.map(c => <option key={c} value={c}>{c}</option>)}
     </select>
    </div>

    {histLoading ? <div className="empty">Loading...</div>
     : filtered.length === 0 ? <div className="empty">No entries yet.</div>
     : (
      <div style={{ overflowX: "auto" }}>
       <table className="dash" style={{ minWidth: 900 }}>
        <thead>
         <tr>
          <th>Batch No</th>
          <th>Code</th>
          <th>Mfg Date</th>
          <th style={{ textAlign: "right" }}>Qty Bags</th>
          <th style={{ textAlign: "right" }}>Qty MT</th>
          {[0, 1, 2].map(i => (
           <th key={i} style={{ textAlign: "center", fontSize: 10 }}>
            {i === 0 ? "1st" : i === 1 ? "2nd" : "3rd"} Dispatch
            <br />(Date / Inv / Bags)
          </th>
         ))}
          <th style={{ textAlign: "right" }}>Rem. Bags</th>
          <th style={{ textAlign: "right" }}>Rem. MT</th>
         </tr>
        </thead>
        <tbody>
         {filtered.map(row => (
          <tr key={row.id}>
           <td style={{ fontWeight: 700 }}>{row.batch_no}</td>
           <td style={{ fontSize: 12, fontWeight: 600,
            color: HEAVY_CODES.includes(row.code) ? "var(--clay)" : "var(--ok)" }}>
            {row.code}
           </td>
           <td style={{ whiteSpace: "nowrap" }}>{fmtDate(row.mfg_date)}</td>
           <td style={{ textAlign: "right" }}>
            {row.qty_bags_expr !== String(row.qty_bags)
             ? <span title={row.qty_bags_expr}>{row.qty_bags}</span>
             : row.qty_bags}
           </td>
           <td style={{ textAlign: "right", color: "var(--ok)" }}>
            {row.qty_mt.toFixed(3)}
           </td>
           {[0, 1, 2].map(i => {
            const d = row.dispatches[i];
            return (
             <td key={i} style={{ textAlign: "center", fontSize: 11,
              color: "var(--ink-soft)" }}>
              {d && (d.date || d.qty_bags) ? (
               <>
                {fmtDate(d.date)}<br />
                {nilText(d.inv_no)}<br />
                <b>{(evalArith(d.qty_bags) ?? d.qty_bags) || "0"}</b>
               </>
             ) : "-"}
             </td>
           );
           })}
           <td style={{ textAlign: "right", fontWeight: 700,
            color: row.remaining_bags < 0 ? "var(--warn)" : undefined }}>
            {row.remaining_bags}
           </td>
           <td style={{ textAlign: "right", fontWeight: 700,
            color: "var(--clay)" }}>
            {row.remaining_mt.toFixed(3)}
           </td>
          </tr>
        ))}
        </tbody>
       </table>
      </div>
    )
    }
   </div>
  </>
);
}

// =============================================================================
// OIL CONSUMPTION SECTION
//
// Mirrors the Power Oil Citrine M 4150 Consumption Report.
// Columns:
//   Date | Tank Qty | Taken From Tank | Add To Tank |
//   Tank Qty + Drum Qty | Drum No.1...N | Total Consumption
//
// Tank Qty + Drum Qty = Tank Qty + sum of all drum quantities
// Total Consumption   = Taken From Tank
// Drums start at 11 by default; user can add more dynamically.
// =============================================================================

const OIL_TYPES = [
  "ELASTO 541 OIL",
  "Chem Grind Oil",
  "Poweroil Sapphire L3060",
  "Poweroil Citrine L4070",
  "Gear Oil 320/PARTHAN",
  "Power Oil Citrine M 4150",
] as const;
type OilType = (typeof OIL_TYPES)[number];

interface OilConsumptionEntry {
  date: string;
  oil_type: OilType | "";
  tank_qty: string;
  taken_from_tank: string;
  add_to_tank: string;
  tank_plus_drum_qty: string;  // manual entry
  drums: string[];
}

interface SavedOilRow {
  id: string;
  date: string;
  oil_type: string;
  tank_qty: number;
  taken_from_tank: number;
  add_to_tank: number;
  tank_plus_drum_qty: number;
  drums: number[];
  total_consumption: number;
}

function blankOilEntry(numDrums: number): OilConsumptionEntry {
  return {
    date: today(),
    oil_type: "",
    tank_qty: "",
    taken_from_tank: "",
    add_to_tank: "",
    tank_plus_drum_qty: "",
    drums: Array(numDrums).fill(""),
  };
}

function OilConsumptionSection() {
  const { user } = useAuth();
  const { showToast } = useToast();
  const supabase = createClient();
  const pathname = usePathname();
  const draft = useFormDraft<OilConsumptionEntry>(draftKey(pathname, "oil_consumption", user?.id));

  const [entry, setEntry]           = useState<OilConsumptionEntry>(() => draft.restored ?? blankOilEntry(11));
  const draftSave = draft.save;
  useEffect(() => { draftSave(entry); }, [entry, draftSave]);
  const [submitting, setSubmitting] = useState(false);
  const [history, setHistory]       = useState<SavedOilRow[]>([]);
  const [histLoading, setHistLoading] = useState(true);

  // Computed values
  const tankQty      = Number(entry.tank_qty) || 0;
  const taken        = Number(entry.taken_from_tank) || 0;
  const addToTank    = Number(entry.add_to_tank) || 0;
  const drumValues   = entry.drums.map(d => Number(d) || 0);
  const sumDrums     = drumValues.reduce((s, v) => s + v, 0);
  // tankPlusDrum is manual -- user enters it directly
  const tankPlusDrum = Number(entry.tank_plus_drum_qty) || 0;
  const totalConsumption = taken;  // = Taken From Tank per the report

  const setField = (key: keyof Omit<OilConsumptionEntry, "drums">, val: string) =>
    setEntry(prev => ({ ...prev, [key]: val }));

  const setDrum = (idx: number, val: string) =>
    setEntry(prev => {
      const drums = [...prev.drums];
      drums[idx] = val;
      return { ...prev, drums };
    });

  const addDrum = () =>
    setEntry(prev => ({ ...prev, drums: [...prev.drums, ""] }));

  const removeDrum = (idx: number) => {
    if (entry.drums.length <= 1) return;
    setEntry(prev => ({ ...prev, drums: prev.drums.filter((_, i) => i !== idx) }));
  };

  const loadHistory = useCallback(async () => {
    setHistLoading(true);
    const { data, error } = await supabase
      .from("stores_stock_ledger")
      .select("id, transaction_date, remark")
      .eq("reference_type", "oil_consumption_entry")
      .order("transaction_date", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(60);
    if (error) { showToast("Could not load: " + error.message, true); setHistLoading(false); return; }
    const rows: SavedOilRow[] = [];
    for (const row of (data ?? []) as { id: string; transaction_date: string; remark: string | null }[]) {
      try {
        const p = JSON.parse(row.remark ?? "{}") as Partial<SavedOilRow>;
        rows.push({
          id: row.id,
          date: row.transaction_date,
          oil_type:           p.oil_type           ?? "",
          tank_qty:           p.tank_qty            ?? 0,
          taken_from_tank:    p.taken_from_tank     ?? 0,
          add_to_tank:        p.add_to_tank         ?? 0,
          tank_plus_drum_qty: p.tank_plus_drum_qty  ?? 0,
          drums:              p.drums               ?? [],
          total_consumption:  p.total_consumption   ?? 0,
        });
      } catch { /* skip */ }
    }
    setHistory(rows);
    // Auto-fill tank_qty from last entry's tank_qty
    if (rows.length > 0 && !entry.tank_qty) {
      setEntry(prev => ({ ...prev, tank_qty: String(rows[0].tank_qty) }));
    }
    setHistLoading(false);
  }, [supabase, showToast]);

  useEffect(() => { loadHistory(); }, [loadHistory]);

  const handleSave = async () => {
    if (!entry.date) { showToast("Enter a date.", true); return; }
    if (!entry.tank_qty.trim()) { showToast("Enter Tank Qty.", true); return; }
    if (!user) return;
    setSubmitting(true);
    try {
      const { data: anchor } = await supabase
        .from("stores_stock_items").select("id, factory_id")
        .eq("is_active", true).limit(1).maybeSingle();
      if (!anchor) {
        showToast("No stock items found. Run migration 027 first.", true);
        setSubmitting(false); return;
      }
      const payload: Omit<SavedOilRow, "id"> = {
        date:               entry.date,
        oil_type:           entry.oil_type,
        tank_qty:           tankQty,
        taken_from_tank:    taken,
        add_to_tank:        addToTank,
        tank_plus_drum_qty: tankPlusDrum,
        drums:              drumValues,
        total_consumption:  totalConsumption,
      };
      const { error } = await supabase.from("stores_stock_ledger").insert({
        item_id:            anchor.id,
        factory_id:         anchor.factory_id,
        transaction_date:   entry.date,
        transaction_source: "manual",
        qty_received:       addToTank,
        qty_issued:         taken,
        dispatch_qty:       0,
        closing_balance:    tankQty,
        reference_type:     "oil_consumption_entry",
        remark:             JSON.stringify(payload),
        entered_by:         user.id,
      });
      if (error) { showToast("Save failed: " + error.message, true); return; }

      const nowISO = new Date().toISOString();
      const { subject, html } = buildOilConsumptionEmail({
        date: entry.date, oilType: entry.oil_type,
        tankQty: tankQty, takenFromTank: taken, addToTank: addToTank,
        totalConsumption, submittedByName: "Stores", submittedAt: nowISO,
      });
      void notifyEvent({
        eventType: "stores_oil_consumption", subject, html, factoryId: anchor.factory_id,
        sheetData: {
          type: "append", target: "stores", tab: "Oil Consumption",
          values: [
            entry.date, entry.oil_type, tankQty, taken, addToTank, tankPlusDrum,
            JSON.stringify(drumValues), totalConsumption, "Stores", nowISO,
          ],
        },
      });

      showToast("Oil consumption saved -- " + entry.date + " Total: " + totalConsumption);
      draft.clear();
      setEntry(blankOilEntry(entry.drums.length));
      loadHistory();
    } catch (e: unknown) {
      showToast("Error: " + (e instanceof Error ? e.message : String(e)), true);
    } finally { setSubmitting(false); }
  };

  // Max drums across all history rows (for table headers)
  const maxDrums = Math.max(11, ...history.map(r => r.drums.length), entry.drums.length);

  return (
    <>
      <div className="card">

        {/* Row 1: Oil Type | Date */}
        <div className="row2">
          <div>
            <label>Oil Type *</label>
            <select value={entry.oil_type}
              onChange={e => setField("oil_type", e.target.value)}>
              <option value="">-- Select oil --</option>
              {OIL_TYPES.map(o => <option key={o} value={o}>{o}</option>)}
            </select>
          </div>
          <div>
            <label>Date *</label>
            <DateField value={entry.date}
              onChange={v => setField("date", v)} />
          </div>
        </div>

        {/* Row 2: Tank Qty | Taken From Tank | Add To Tank */}
        <div className="row3">
          <div>
            <label>Tank Qty</label>
            <NumericInput allowDecimal={true} min="0" placeholder="0"
              value={entry.tank_qty}
              onChange={e => setField("tank_qty", e.target.value)} />
          </div>
          <div>
            <label>Taken From Tank</label>
            <NumericInput allowDecimal={true} min="0" placeholder="0"
              value={entry.taken_from_tank}
              onChange={e => setField("taken_from_tank", e.target.value)} />
          </div>
          <div>
            <label>Add To Tank</label>
            <NumericInput allowDecimal={true} min="0" placeholder="0"
              value={entry.add_to_tank}
              onChange={e => setField("add_to_tank", e.target.value)} />
          </div>
        </div>

        {/* Row 3: Tank Qty + Drum Qty (manual) */}
        <div style={{ maxWidth: 280 }}>
          <label>Tank Qty + Drum Qty (enter manually)</label>
          <NumericInput allowDecimal={true} min="0" placeholder="0"
            value={entry.tank_plus_drum_qty}
            onChange={e => setField("tank_plus_drum_qty", e.target.value)} />
          <div className="field-hint" style={{ marginTop: 4 }}>
            Sum of drums for reference: {sumDrums.toFixed(2)}
          </div>
        </div>

        {/* Drum quantities */}
        <div style={{ marginTop: 14 }}>
          <div style={{ display: "flex", justifyContent: "space-between",
            alignItems: "center", marginBottom: 8 }}>
            <label style={{ margin: 0, fontWeight: 700, fontSize: 13,
              color: "var(--clay)", textTransform: "uppercase" }}>
              Drum Quantities ({entry.drums.length} drums)
            </label>
            <button type="button" className="btn btn-ghost"
              style={{ width: "auto", padding: "5px 12px", fontSize: 12, marginTop: 0 }}
              onClick={addDrum}>
              + Add Drum
            </button>
          </div>

          <div style={{ display: "grid",
            gridTemplateColumns: "repeat(auto-fill, minmax(90px, 1fr))", gap: 8 }}>
            {entry.drums.map((val, idx) => (
              <div key={idx} style={{ position: "relative" }}>
                <label style={{ fontSize: 11 }}>Drum {idx + 1}</label>
                <NumericInput allowDecimal={true} min="0" placeholder="0"
                  value={val}
                  onChange={e => setDrum(idx, e.target.value)}
                  style={{ paddingRight: entry.drums.length > 1 ? 24 : undefined }} />
                {entry.drums.length > 1 && (
                  <button type="button"
                    onClick={() => removeDrum(idx)}
                    style={{
                      position: "absolute", right: 4, top: 28,
                      background: "none", border: "none",
                      color: "var(--warn)", cursor: "pointer",
                      fontSize: 14, fontWeight: 700, lineHeight: 1,
                    }}>
                    x
                  </button>
                )}
              </div>
            ))}
          </div>

          {/* Drum sum */}
          <div style={{ marginTop: 8, fontSize: 12, color: "var(--ink-soft)" }}>
            Sum of all drums: <b style={{ color: "var(--ink)" }}>{sumDrums.toFixed(2)}</b>
          </div>
        </div>

        {/* Total Consumption summary */}
        <div style={{
          marginTop: 14, padding: "12px 16px",
          background: "var(--clay-soft)", borderRadius: 8,
          display: "flex", justifyContent: "space-between", alignItems: "center",
        }}>
          <span style={{ fontWeight: 700, fontSize: 14 }}>Total Consumption</span>
          <span style={{ fontWeight: 700, fontSize: 20, color: "var(--clay)" }}>
            {totalConsumption.toFixed(2)}
          </span>
        </div>
      </div>

      <button className="btn btn-primary" type="button"
        disabled={submitting} onClick={handleSave}>
        {submitting ? "Saving..." : "Save Oil Consumption Entry"}
      </button>

      {/* History table */}
      <div className="card" style={{ marginTop: 16 }}>
        <h3>Oil Consumption History</h3>
        {histLoading
          ? <div className="empty">Loading...</div>
          : history.length === 0
            ? <div className="empty">No entries yet.</div>
            : (
              <div style={{ overflowX: "auto" }}>
                <table className="dash" style={{ minWidth: 900 }}>
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Oil Type</th>
                      <th style={{ textAlign: "right" }}>Tank Qty</th>
                      <th style={{ textAlign: "right" }}>Taken From Tank</th>
                      <th style={{ textAlign: "right" }}>Add To Tank</th>
                      <th style={{ textAlign: "right" }}>Tank+Drum Qty</th>
                      {Array.from({ length: maxDrums }, (_, i) => (
                        <th key={i} style={{ textAlign: "right", fontSize: 10 }}>
                          Drum {i + 1}
                        </th>
                      ))}
                      <th style={{ textAlign: "right", color: "var(--clay)" }}>
                        Total Consumption
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {history.map(row => (
                      <tr key={row.id}>
                        <td style={{ whiteSpace: "nowrap" }}>{fmtDate(row.date)}</td>
                        <td style={{ fontSize: 12, fontWeight: 600,
                          color: "var(--clay)" }}>
                          {nilText(row.oil_type)}
                        </td>
                        <td style={{ textAlign: "right" }}>{row.tank_qty.toFixed(2)}</td>
                        <td style={{ textAlign: "right",
                          color: row.taken_from_tank > 0 ? "var(--warn)" : undefined }}>
                          {row.taken_from_tank > 0 ? row.taken_from_tank.toFixed(2) : "0"}
                        </td>
                        <td style={{ textAlign: "right",
                          color: row.add_to_tank > 0 ? "var(--ok)" : undefined }}>
                          {row.add_to_tank > 0 ? row.add_to_tank.toFixed(2) : "0"}
                        </td>
                        <td style={{ textAlign: "right", fontWeight: 600 }}>
                          {row.tank_plus_drum_qty.toFixed(2)}
                        </td>
                        {Array.from({ length: maxDrums }, (_, i) => (
                          <td key={i} style={{ textAlign: "right", fontSize: 12 }}>
                            {row.drums[i] != null && row.drums[i] > 0
                              ? row.drums[i]
                              : <span style={{ color: "var(--line)" }}>0</span>}
                          </td>
                        ))}
                        <td style={{ textAlign: "right", fontWeight: 700,
                          color: "var(--clay)" }}>
                          {row.total_consumption.toFixed(2)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
        }
      </div>
    </>
  );
}

// =============================================================================
// APPROVED / REJECTED SECTION
//
// Read-only view of ALL QC decisions made by chemists/lab � auto-populated
// from two sources:
//
//   1. pulveriser_job_card_reviews  (result = 'ok' | 'not_ok')
//      The chemist clicks OK or NOT OK on a submitted job card.
//      Stores sees this as Approved / Rejected with full batch context.
//
//   2. product_qc  (overall_result = 'pass' | 'fail')
//      Product QC results set by the DB trigger fn_evaluate_product_qc.
//
// Stores CANNOT edit anything here � this is purely a live feed of what
// the chemist decided. The manual entry form has been removed.
// =============================================================================

interface QcDecisionRow {
  id: string;
  decided_at: string;
  source: "Job Card QC" | "Product QC" | "RM QC";
  decision: "Approved" | "Rejected" | "Grade A" | "Grade B";
  product_batch: string;
  details: string;
  remark: string | null;
  grade?: "A" | "B" | null;   // populated for RM QC and Batch Analysis rows
  reviewed_by_name?: string;
}

function ApprovalSection() {
  const { showToast } = useToast();
  const supabase = createClient();

  const [rows, setRows]           = useState<QcDecisionRow[]>([]);
  const [loading, setLoading]     = useState(true);
  const [filter, setFilter]       = useState<"All" | "Approved" | "Rejected" | "Grade A" | "Grade B">("All");
  const [search, setSearch]       = useState("");
  const [days, setDays]           = useState<30 | 60 | 90>(30);

  const load = useCallback(async () => {
    setLoading(true);
    const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
    const collected: QcDecisionRow[] = [];

    // -- Source 1: pulveriser_job_card_reviews -------------------------------
    const { data: reviews, error: revErr } = await supabase
      .from("pulveriser_job_card_reviews")
      .select(`
        id, result, remark, reviewed_at,
        pulveriser_job_cards (
          job_number, material_code, party_code,
          actual_production_mt, planned_production_mt, job_date, machine_number
        )
      `)
      .gte("reviewed_at", since)
      .order("reviewed_at", { ascending: false })
      .limit(200);

    if (revErr) {
      showToast("Could not load job card reviews: " + revErr.message, true);
    } else {
      for (const r of (reviews ?? []) as Record<string, unknown>[]) {
        const jc = r.pulveriser_job_cards as Record<string, unknown> | null;
        collected.push({
          id:         r.id as string,
          decided_at: r.reviewed_at as string,
          source:     "Job Card QC",
          decision:   r.result === "ok" ? "Approved" : "Rejected",
          product_batch: [
            jc?.material_code ?? "N/A",
            jc?.party_code ? "(" + jc.party_code + ")" : "",
            jc?.job_number ? "Job: " + jc.job_number : "",
          ].filter(Boolean).join(" "),
          details: [
            jc?.machine_number ? "Machine: " + jc.machine_number : "",
            jc?.job_date ? "Date: " + fmtDate(jc.job_date as string) : "",
            jc?.actual_production_mt
              ? "Actual: " + jc.actual_production_mt + " MT"
              : jc?.planned_production_mt
                ? "Planned: " + jc.planned_production_mt + " MT"
                : "",
          ].filter(Boolean).join(" | "),
          remark: r.remark as string | null,
        });
      }
    }

    // -- Source 2: product_qc (overall_result) --------------------------------
    const { data: pqc, error: pqcErr } = await supabase
      .from("product_qc")
      .select(`
        id, overall_result, remarks, submitted_at, test_date, phase,
        batches ( batch_number, lot_number, production_date ),
        products ( name )
      `)
      .in("overall_result", ["pass", "fail"])
      .gte("submitted_at", since)
      .order("submitted_at", { ascending: false })
      .limit(200);

    if (pqcErr) {
      showToast("Could not load product QC: " + pqcErr.message, true);
    } else {
      for (const r of (pqc ?? []) as Record<string, unknown>[]) {
        const batch   = r.batches   as Record<string, unknown> | null;
        const product = r.products  as Record<string, unknown> | null;
        collected.push({
          id:         r.id as string + "_pqc",
          decided_at: r.submitted_at as string,
          source:     "Product QC",
          decision:   r.overall_result === "pass" ? "Approved" : "Rejected",
          product_batch: [
            product?.name ?? "Product",
            batch?.batch_number ? "Batch: " + batch.batch_number : "",
            batch?.lot_number   ? "Lot: "   + batch.lot_number   : "",
          ].filter(Boolean).join(" | "),
          details: [
            "Phase: " + (r.phase ?? "none"),
            "Test date: " + fmtDate(r.test_date as string),
            batch?.production_date ? "Prod: " + fmtDate(batch.production_date as string) : "",
          ].filter(Boolean).join(" | "),
          remark: r.remarks as string | null,
        });
      }
    }

    // -- Source 3: rm_qc � Grade A / Grade B from incoming_grade -------------
    const { data: rmqc, error: rmqcErr } = await supabase
      .from("rm_qc")
      .select(`
        id, submitted_at, test_date, test_results, remarks,
        batches ( batch_number, lot_number ),
        materials ( name, code )
      `)
      .gte("submitted_at", since)
      .order("submitted_at", { ascending: false })
      .limit(200);

    if (rmqcErr) {
      showToast("Could not load RM QC: " + rmqcErr.message, true);
    } else {
      for (const r of (rmqc ?? []) as Record<string, unknown>[]) {
        const tr      = (r.test_results as Record<string, unknown>) ?? {};
        const rawGrade = tr["incoming_grade"] as string | null | undefined;
        // Only show rows that have an explicit grade (A or B = Crude Sulphur rows)
        if (!rawGrade) continue;
        const grade: "A" | "B" = rawGrade === "A" ? "A" : "B";
        const batch    = r.batches    as Record<string, unknown> | null;
        const material = r.materials  as Record<string, unknown> | null;
        collected.push({
          id:         r.id as string + "_rmqc",
          decided_at: r.submitted_at as string,
          source:     "RM QC",
          decision:   grade === "A" ? "Grade A" : "Grade B",
          grade,
          product_batch: [
            material?.name ?? "Raw Material",
            batch?.batch_number ? "Batch: " + batch.batch_number : "",
            batch?.lot_number   ? "Lot: "   + batch.lot_number   : "",
          ].filter(Boolean).join(" | "),
          details: [
            "Test date: " + fmtDate(r.test_date as string),
            tr["purity_percent"] != null ? "Purity: " + tr["purity_percent"] + "%" : "",
            tr["acidity_percent"] != null ? "Acidity: " + tr["acidity_percent"] + "%" : "",
          ].filter(Boolean).join(" | "),
          remark: r.remarks as string | null,
        });
      }
    }

    // -- Source 4: batch_analysis � Grade A / Grade B from rework_action ------
    const { data: ba, error: baErr } = await supabase
      .from("batch_analysis")
      .select(`
        id, submitted_at, analysis_date, rework_action, appearance, remarks,
        batches ( batch_number, lot_number )
      `)
      .gte("submitted_at", since)
      .order("submitted_at", { ascending: false })
      .limit(200);

    if (baErr) {
      showToast("Could not load batch analysis: " + baErr.message, true);
    } else {
      for (const r of (ba ?? []) as Record<string, unknown>[]) {
        const batch = r.batches as Record<string, unknown> | null;
        const reworkAction = r.rework_action as string | null;
        // Grade B if chemist selected "Downgrade to Grade B"; Grade A otherwise
        const grade: "A" | "B" = reworkAction === "downgrade_grade_b" ? "B" : "A";
        collected.push({
          id:         r.id as string + "_ba",
          decided_at: r.submitted_at as string,
          source:     "Product QC",
          decision:   grade === "A" ? "Grade A" : "Grade B",
          grade,
          product_batch: [
            "Sulphur Powder",
            batch?.batch_number ? "Batch: " + batch.batch_number : "",
            batch?.lot_number   ? "Lot: "   + batch.lot_number   : "",
          ].filter(Boolean).join(" | "),
          details: [
            "Batch Analysis",
            "Date: " + fmtDate(r.analysis_date as string),
            r.appearance ? "Appearance: " + r.appearance : "",
            reworkAction === "downgrade_grade_b" ? "Downgraded to Grade B" : "Grade A (Pass)",
          ].filter(Boolean).join(" | "),
          remark: r.remarks as string | null,
        });
      }
    }

    // Sort combined list newest first
    collected.sort((a, b) => b.decided_at.localeCompare(a.decided_at));
    setRows(collected);
    setLoading(false);
  }, [supabase, showToast, days]);

  useEffect(() => { load(); }, [load]);

  const approvedCount  = rows.filter(r => r.decision === "Approved").length;
  const rejectedCount  = rows.filter(r => r.decision === "Rejected").length;
  const gradeACount    = rows.filter(r => r.decision === "Grade A").length;
  const gradeBCount    = rows.filter(r => r.decision === "Grade B").length;

  const filtered = rows.filter(r => {
    const matchDecision = filter === "All" || r.decision === filter;
    const matchSearch   = search.trim() === "" ||
      r.product_batch.toLowerCase().includes(search.toLowerCase()) ||
      r.details.toLowerCase().includes(search.toLowerCase());
    return matchDecision && matchSearch;
  });

  // Color / label helpers
  const decisionStyle = (d: QcDecisionRow["decision"]) => {
    switch (d) {
      case "Approved": return { bg: "var(--ok)",        label: "APPROVED",  cardBg: "var(--ok-soft)",   border: "color-mix(in srgb, var(--ok) 40%, transparent)" };
      case "Rejected": return { bg: "var(--warn)",      label: "REJECTED",  cardBg: "var(--warn-soft)", border: "color-mix(in srgb, var(--warn) 40%, transparent)" };
      case "Grade A":  return { bg: "#1565c0",          label: "GRADE A",   cardBg: "#e3f2fd",          border: "#90caf9" };
      case "Grade B":  return { bg: "#e65100",          label: "GRADE B",   cardBg: "#fff3e0",          border: "#ffcc80" };
    }
  };

  return (
    <>
      {/* Summary badges */}
      <div style={{ display: "flex", gap: 8, marginBottom: 14, flexWrap: "wrap" }}>
        <div style={{
          flex: 1, minWidth: 100, padding: "12px 14px", borderRadius: 8, textAlign: "center",
          background: "var(--ok-soft)",
          border: "1px solid color-mix(in srgb, var(--ok) 30%, transparent)",
        }}>
          <div style={{ fontSize: 22, fontWeight: 700, color: "var(--ok)" }}>{approvedCount}</div>
          <div style={{ fontSize: 12, color: "var(--ok)", fontWeight: 600 }}>Approved</div>
        </div>
        <div style={{
          flex: 1, minWidth: 100, padding: "12px 14px", borderRadius: 8, textAlign: "center",
          background: "var(--warn-soft)",
          border: "1px solid color-mix(in srgb, var(--warn) 30%, transparent)",
        }}>
          <div style={{ fontSize: 22, fontWeight: 700, color: "var(--warn)" }}>{rejectedCount}</div>
          <div style={{ fontSize: 12, color: "var(--warn)", fontWeight: 600 }}>Rejected</div>
        </div>
        <div style={{
          flex: 1, minWidth: 100, padding: "12px 14px", borderRadius: 8, textAlign: "center",
          background: "#e3f2fd", border: "1px solid #90caf9",
        }}>
          <div style={{ fontSize: 22, fontWeight: 700, color: "#1565c0" }}>{gradeACount}</div>
          <div style={{ fontSize: 12, color: "#1565c0", fontWeight: 600 }}>Grade A</div>
        </div>
        <div style={{
          flex: 1, minWidth: 100, padding: "12px 14px", borderRadius: 8, textAlign: "center",
          background: "#fff3e0", border: "1px solid #ffcc80",
        }}>
          <div style={{ fontSize: 22, fontWeight: 700, color: "#e65100" }}>{gradeBCount}</div>
          <div style={{ fontSize: 12, color: "#e65100", fontWeight: 600 }}>Grade B</div>
        </div>
      </div>

      {/* Info banner */}
      <div style={{
        padding: "10px 14px", borderRadius: 8, marginBottom: 14,
        background: "var(--clay-soft)", fontSize: 12, color: "var(--ink-soft)",
      }}>
        Automatically updated from chemist QC decisions.
        <b> Grade A / Grade B</b> come from RM QC (Crude Sulphur IS-6655) and Batch Analysis.
        <b> Approved / Rejected</b> come from Job Card QC and Product QC.
        You cannot edit these entries here.
      </div>

      {/* Filters */}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 12,
        alignItems: "center" }}>
        <input type="text" placeholder="Search batch / product..."
          value={search} onChange={e => setSearch(e.target.value)}
          style={{ padding: "7px 10px", fontSize: 12,
            border: "1px solid var(--line)", borderRadius: 6, width: 200 }} />

        <div className="chip-group" style={{ margin: 0 }}>
          {(["All", "Approved", "Rejected", "Grade A", "Grade B"] as const).map(f => (
            <button key={f} type="button"
              className={"chip" + (filter === f ? " selected" : "")}
              onClick={() => setFilter(f)}
              style={filter === f ? {
                background:
                  f === "Approved" ? "var(--ok)"
                  : f === "Rejected" ? "var(--warn)"
                  : f === "Grade A" ? "#1565c0"
                  : f === "Grade B" ? "#e65100"
                  : "var(--clay)",
                borderColor: "transparent", color: "#fff",
              } : {}}>
              {f}
            </button>
          ))}
        </div>

        <select value={days}
          onChange={e => setDays(Number(e.target.value) as 30 | 60 | 90)}
          style={{ padding: "7px 10px", fontSize: 12,
            border: "1px solid var(--line)", borderRadius: 6 }}>
          <option value={30}>Last 30 days</option>
          <option value={60}>Last 60 days</option>
          <option value={90}>Last 90 days</option>
        </select>

        <button type="button" className="btn btn-ghost"
          style={{ width: "auto", padding: "7px 14px", marginTop: 0, fontSize: 12 }}
          onClick={load}>
          Refresh
        </button>
      </div>

      {/* Results */}
      {loading ? <div className="empty">Loading QC decisions...</div>
        : filtered.length === 0
          ? <div className="empty">No {filter !== "All" ? filter.toLowerCase() + " " : ""}QC decisions in the last {days} days.</div>
          : filtered.map(row => {
            const ds = decisionStyle(row.decision);
            return (
              <div key={row.id} style={{
                border: "2px solid", borderColor: ds.border,
                borderRadius: 10, padding: "12px 14px", marginBottom: 10,
                background: ds.cardBg,
              }}>
                <div style={{ display: "flex", justifyContent: "space-between",
                  alignItems: "flex-start" }}>
                  <div>
                    <div style={{ display: "flex", alignItems: "center",
                      gap: 8, marginBottom: 4, flexWrap: "wrap" }}>
                      <span style={{
                        fontSize: 12, fontWeight: 700, padding: "2px 10px",
                        borderRadius: 12, background: ds.bg, color: "#fff",
                      }}>
                        {ds.label}
                      </span>
                      <span style={{ fontSize: 11, color: "var(--ink-soft)",
                        background: "#fff", padding: "2px 8px", borderRadius: 10,
                        border: "1px solid var(--line)" }}>
                        {row.source}
                      </span>
                      {/* Extra grade badge for RM QC rows */}
                      {row.grade && row.source === "RM QC" && (
                        <span style={{
                          fontSize: 11, fontWeight: 700, padding: "2px 8px",
                          borderRadius: 10,
                          background: row.grade === "A" ? "#e3f2fd" : "#fff3e0",
                          color: row.grade === "A" ? "#1565c0" : "#e65100",
                          border: "1px solid " + (row.grade === "A" ? "#90caf9" : "#ffcc80"),
                        }}>
                          IS-6655 Grade {row.grade}
                        </span>
                      )}
                    </div>
                    <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 2 }}>
                      {row.product_batch}
                    </div>
                    <div style={{ fontSize: 12, color: "var(--ink-soft)" }}>
                      {row.details}
                    </div>
                    {row.remark && (
                      <div style={{ marginTop: 6, fontSize: 12, padding: "4px 8px",
                        background: "#fff", borderRadius: 6, fontStyle: "italic",
                        color: row.decision === "Rejected" ? "var(--warn)"
                          : row.decision === "Grade B" ? "#e65100"
                          : "var(--ok)" }}>
                        &ldquo;{row.remark}&rdquo;
                      </div>
                    )}
                  </div>
                  <div style={{ textAlign: "right", fontSize: 11,
                    color: "var(--ink-soft)", whiteSpace: "nowrap", marginLeft: 12 }}>
                    {new Date(row.decided_at).toLocaleDateString("en-IN", {
                      day: "2-digit", month: "short", year: "numeric",
                    })}
                    <br />
                    {new Date(row.decided_at).toLocaleTimeString("en-IN", {
                      hour: "2-digit", minute: "2-digit",
                    })}
                  </div>
                </div>
              </div>
            );
          })
      }
    </>
  );
}

// =============================================================================
// TAB 4 -- STOCK LEDGER
//
// Read-only overview + stock update capability.
// Each item shows current balance. Clicking an item opens the detail view with:
//   - Current balance + threshold warning
//   - "Add Stock" form � for receiving new stock (adds to balance)
//   - "Deduct Stock" form � for manual adjustments or recording production use
//   - Full transaction history (last 100 rows) with color-coded movements
// =============================================================================
function StockLedgerSection() {
 const { user } = useAuth();
 const { showToast } = useToast();
 const supabase = createClient();

 const [items, setItems]          = useState<StoresStockItem[]>([]);
 const [loading, setLoading]       = useState(true);
 const [filterCat, setFilterCat]   = useState<StockItemCategory | "all">("all");
 const [activeItem, setActiveItem] = useState<StoresStockItem | null>(null);
 const [ledger, setLedger]         = useState<StoresStockLedger[]>([]);
 const [ledgerLoading, setLedgerLoading] = useState(false);
 // Job card metadata fetched once per opened item (reference_id -> card)
 const [jobCards, setJobCards]     = useState<Record<string, { job_number: string | null; party_code: string | null; material_code: string | null }>>({});
 // History filter / search state
 const [histSearch, setHistSearch]       = useState("");
 const [histTxType, setHistTxType]       = useState<"all" | "received" | "issued" | "returned" | "adjustment">("all");
 const [histDateFrom, setHistDateFrom]   = useState("");
 const [histDateTo, setHistDateTo]       = useState("");
 const [balances, setBalances]     = useState<Record<string, number>>({});

 // -- Stock update form state -----------------------------------------------
 const [mode, setMode]             = useState<"view" | "add" | "deduct">("view");
 const [updateQty, setUpdateQty]   = useState("");
 const [updateDate, setUpdateDate] = useState(today());
 const [updateSource, setUpdateSource] = useState("");
 const [updateRemark, setUpdateRemark] = useState("");
 const [submitting, setSubmitting] = useState(false);

 const ADD_SOURCES = [
  "New Stock Received", "Stock Transfer In", "Return from Production",
  "Opening Balance Entry", "Adjustment (surplus)", "Other",
 ] as const;
 const DEDUCT_SOURCES = [
  "Production Use", "Issued to Department", "Damage / Loss",
  "Stock Transfer Out", "Adjustment (shortage)", "Other",
 ] as const;

 const loadItems = useCallback(async () => {
  setLoading(true);
  const { data, error } = await supabase
   .from("stores_stock_items").select("*").eq("is_active", true)
   .order("category").order("item_name");
  if (error) { showToast("Items load failed: " + error.message, true); setLoading(false); return; }
  const itemList = (data ?? []) as StoresStockItem[];
  setItems(itemList);
  if (itemList.length > 0) {
   // Current balance per item = SUM of genuine movement rows (see
   // stock-balance.ts). Zero-qty logbook rows and sheet-anchored rows are
   // ignored, so the balance can never be replaced by an unrelated number.
   const bal: Record<string, number> = {};
   const ids = itemList.map(i => i.id);
   for (let i = 0; i < ids.length; i += 6) {
    const batch = ids.slice(i, i + 6);
    const results = await Promise.all(
     batch.map(id => fetchCurrentStock(supabase, id))
    );
    batch.forEach((id, idx) => { bal[id] = results[idx]; });
   }
   setBalances(bal);
  }
  setLoading(false);
 }, [supabase, showToast]);

 useEffect(() => { loadItems(); }, [loadItems]);

 const openItem = async (item: StoresStockItem) => {
  setActiveItem(item);
  setMode("view");
  setLedgerLoading(true);
  setUpdateQty(""); setUpdateDate(today()); setUpdateSource(""); setUpdateRemark("");
  setHistSearch(""); setHistTxType("all"); setHistDateFrom(""); setHistDateTo("");
  const { data, error } = await supabase
   .from("stores_stock_ledger").select("*").eq("item_id", item.id)
   .order("created_at", { ascending: false }).limit(200);
  if (error) { showToast("Ledger load failed: " + error.message, true); setLedgerLoading(false); return; }
  const rows = (data ?? []) as StoresStockLedger[];
  setLedger(rows);

  // Fetch job card metadata for auto-deduction and oil-issue rows
  // (reference_id = pulveriser_job_card id on those rows).
  // Slip rows use reference_id to link to other slip rows (group id), not job cards.
  const jcIds = [...new Set(
   rows
    .filter(r =>
     r.reference_id &&
     (r.transaction_source === "production_rm_oil" ||
      r.transaction_source === "production_rm_sul" ||
      r.reference_type    === "oil_issue")
    )
    .map(r => r.reference_id!)
  )];
  if (jcIds.length > 0) {
   const { data: cards } = await supabase
    .from("pulveriser_job_cards")
    .select("id, job_number, party_code, material_code")
    .in("id", jcIds.slice(0, 50));
   const map: Record<string, { job_number: string | null; party_code: string | null; material_code: string | null }> = {};
   for (const c of (cards ?? []) as { id: string; job_number: string | null; party_code: string | null; material_code: string | null }[]) {
    map[c.id] = { job_number: c.job_number, party_code: c.party_code, material_code: c.material_code };
   }
   setJobCards(map);
  } else {
   setJobCards({});
  }
  setLedgerLoading(false);
 };

 const closeItem = () => {
  setActiveItem(null); setLedger([]); setMode("view");
  setUpdateQty(""); setUpdateDate(today()); setUpdateSource(""); setUpdateRemark("");
  setJobCards({});
  setHistSearch(""); setHistTxType("all"); setHistDateFrom(""); setHistDateTo("");
 };

 const handleUpdate = async () => {
  if (!activeItem || !user || submitting) return;
  const qty = Number(updateQty);
  if (!Number.isFinite(qty) || qty <= 0) {
   showToast("Enter a valid quantity greater than 0.", true); return;
  }
  if (!updateSource) { showToast("Select a source / reason.", true); return; }
  if (!updateDate)   { showToast("Select a date.", true); return; }

  setSubmitting(true);
  try {
   // Previous stock = SUM of every genuine movement row (opening balance,
   // receipts, issues, slips, auto deductions). Never a single row that
   // may be a zero-qty logbook entry or a stale snapshot.
   const prevBal = await fetchCurrentStock(supabase, activeItem.id);
   const isAdd   = mode === "add";
   const newBal  = isAdd ? prevBal + qty : prevBal - qty;

   if (!isAdd && newBal < 0) {
    showToast(
     "Cannot deduct " + qty + " " + displayUnit(activeItem.unit, activeItem.category) +
     " -- available stock is only " + prevBal.toFixed(3) + ".", true);
    return;
   }

   const { error } = await supabase.from("stores_stock_ledger").insert({
    item_id:            activeItem.id,
    factory_id:         activeItem.factory_id,
    transaction_date:   updateDate,
    transaction_source: "manual",
    qty_received:       isAdd ? qty : 0,
    qty_issued:         isAdd ? 0 : qty,
    dispatch_qty:       0,
    closing_balance:    newBal,
    reference_type:     isAdd ? "stock_add" : "stock_deduct",
    remark:             JSON.stringify({
     source: updateSource, remark: updateRemark.trim() || null,
     qty, direction: isAdd ? "in" : "out",
    }),
    entered_by: user.id,
   });

   if (error) { showToast("Save failed: " + error.message, true); return; }

   setBalances(prev => ({ ...prev, [activeItem.id]: newBal }));
   showToast(
    (isAdd ? "Stock added" : "Stock deducted") +
    " � " + activeItem.item_name + " " +
    (isAdd ? "+" : "-") + qty.toFixed(3) + " " + displayUnit(activeItem.unit, activeItem.category) +
    " | New balance: " + newBal.toFixed(3)
   );
   setMode("view");
   setUpdateQty(""); setUpdateDate(today()); setUpdateSource(""); setUpdateRemark("");
   const { data: fresh } = await supabase
    .from("stores_stock_ledger").select("*").eq("item_id", activeItem.id)
    .order("created_at", { ascending: false }).limit(200);
   setLedger((fresh ?? []) as StoresStockLedger[]);
  } catch (e: unknown) {
   showToast("Error: " + (e instanceof Error ? e.message : String(e)), true);
  } finally { setSubmitting(false); }
 };

 // ---------------------------------------------------------------------------
 // Ledger row enrichment helpers
 // ---------------------------------------------------------------------------

 // Classify a ledger row into one of the four displayed transaction types.
 type TxType = "received" | "issued" | "returned" | "adjustment";
 const txType = (row: StoresStockLedger): TxType => {
  const rt = row.reference_type ?? "";
  if (rt === "stock_add" || rt === "opening" || rt === "received_entry") return "received";
  if (rt === "stock_deduct") return "adjustment";
  if (rt === "dispatch") return "issued";
  if (row.qty_received > 0 && row.qty_issued === 0) return "received";
  if (row.qty_issued > 0 && row.qty_received === 0) {
   // A reversal posted by an edit carries source="Issue Slip edit" with a note
   try {
    const p = JSON.parse(row.remark ?? "{}") as { note?: string };
    if (p.note && p.note.includes("return")) return "returned";
   } catch { /* ignore */ }
   return "issued";
  }
  if (row.qty_received > 0) return "returned"; // partial reversal
  return "adjustment";
 };

 // Extract all useful display fields from a ledger row's remark JSON.
 interface RowMeta {
  batchNo:    string;
  jobCard:    string;
  slipNo:     string;
  remarkText: string;
  source:     string;
  material:   string;
  invChlNo:   string;
  partyCode:  string;
 }
 const parseMeta = (row: StoresStockLedger): RowMeta => {
  const blank: RowMeta = {
   batchNo: "", jobCard: "", slipNo: "", remarkText: "",
   source: "", material: "", invChlNo: "", partyCode: "",
  };
  // Auto-deduction rows (production_rm_*) have a plain-text remark from the
  // DB trigger, and reference_id = pulveriser_job_cards.id.
  if (
   row.transaction_source === "production_rm_oil" ||
   row.transaction_source === "production_rm_sul"
  ) {
   const jc = row.reference_id ? jobCards[row.reference_id] : null;
   return {
    ...blank,
    batchNo:    jc?.material_code ?? "",
    jobCard:    jc ? (jc.job_number ?? jc.party_code ?? "") : "",
    partyCode:  jc?.party_code ?? "",
    source:     "Auto deduction",
    remarkText: (() => {
     const t = row.remark ?? "";
     // Trim the verbose trigger string to the meaningful suffix.
     const idx = t.indexOf("job card ");
     return idx >= 0 ? t.slice(idx) : t;
    })(),
   };
  }
  let p: Record<string, unknown> = {};
  try { p = JSON.parse(row.remark ?? "{}") as Record<string, unknown>; } catch { /* ignore */ }

  if (row.reference_type === "slip") {
   // v2 slip payload: used_for carries "Job JB-0451 / CEAT / Batch B-1024"
   // v1 slip payload: used_for is the same string.
   const usedFor = String(p.used_for ?? "");
   // Parse batch and job number out of used_for (format "Job X / ... / Batch Y").
   const batchMatch = usedFor.match(/Batch\s+([^\s/,]+)/i);
   const jobMatch   = usedFor.match(/Job\s+([^\s/,]+)/i);
   // Also try materials[0] for v2.
   const mats = Array.isArray(p.materials)
    ? (p.materials as { material_description?: string }[])
    : [];
   return {
    ...blank,
    batchNo:    batchMatch ? batchMatch[1] : "",
    jobCard:    jobMatch   ? jobMatch[1]   : "",
    slipNo:     String(p.slip_no ?? ""),
    remarkText: String(p.remark ?? ""),
    source:     "Issue Slip",
    material:   mats.length > 0 ? (mats[0].material_description ?? "") : String(p.material_description ?? ""),
   };
  }
  if (row.reference_type === "oil_issue") {
   const jc = row.reference_id ? jobCards[row.reference_id] : null;
   return {
    ...blank,
    batchNo:   jc?.material_code ?? "",
    jobCard:   jc ? (jc.job_number ?? jc.party_code ?? "") : String(p.job_number ?? ""),
    partyCode: jc?.party_code ?? String(p.party_code ?? ""),
    source:    "Oil Issue",
    remarkText: String(p.remark ?? ""),
   };
  }
  if (row.reference_type === "received_entry") {
   return {
    ...blank,
    source:     "Received",
    material:   String(p.material ?? ""),
    invChlNo:   String(p.inv_chl_no ?? ""),
    remarkText: String(p.remark ?? ""),
   };
  }
  if (row.reference_type === "supplied_entry") {
   return {
    ...blank,
    source:     "Supplied",
    material:   String(p.material ?? ""),
    invChlNo:   String(p.inv_chl_no ?? ""),
    remarkText: String(p.remark ?? ""),
   };
  }
  // stock_add / stock_deduct / opening / dispatch / other
  return {
   ...blank,
   source:     String(p.source ?? ""),
   remarkText: String(p.remark ?? ""),
  };
 };

 const sourceLabel = (row: StoresStockLedger): string => {
  if (row.reference_type === "stock_add" || row.reference_type === "stock_deduct") {
   try {
    const p = JSON.parse(row.remark ?? "{}") as { source?: string };
    return p.source ?? (row.reference_type === "stock_add" ? "Stock In" : "Stock Out");
   } catch { return row.reference_type === "stock_add" ? "Stock In" : "Stock Out"; }
  }
  // reference_type takes precedence for production rows inserted by the lab page
  // (which must use transaction_source='manual' due to RLS)
  if (row.reference_type === "production_fg")  return "QC OK � Production";
  if (row.reference_type === "received_entry") return "Received";
  if (row.reference_type === "supplied_entry") return "Supplied";
  if (row.reference_type === "slip")           return "Issue Slip";
  if (row.reference_type === "oil_issue")      return "Oil Issue";
  switch (row.transaction_source) {
   case "production_fg":      return "QC OK � Production";
   case "production_rm_oil":  return "Auto Oil Deduct";
   case "production_rm_sul":  return "Auto Sulphur Deduct";
   case "dispatch":           return "Dispatch";
   case "manual":             return "Manual Entry";
   default:                   return row.transaction_source;
  }
 };

 if (activeItem) {
  const bal       = balances[activeItem.id] ?? 0;
  const threshold = getEffectiveThreshold(activeItem);
  const below     = threshold != null && bal < threshold;
  const sources   = mode === "add" ? ADD_SOURCES : DEDUCT_SOURCES;

  // Running balance per ledger row. Rows are stored newest-first, so walk
  // them oldest -> newest and accumulate over GENUINE movement rows only
  // (zero-qty logbook rows and sheet-anchored rows carry the previous
  // balance forward instead of zeroing it).
  const rowBalances: Record<string, number> = {};
  {
   let running = 0;
   for (const row of [...ledger].reverse()) {
    if (isStockMovementRow(row)) running += rowNetMovement(row);
    rowBalances[row.id] = running;
   }
  }

  return (
   <>
    <button className="back-link" type="button" onClick={closeItem}>Back to Stock List</button>

    {/* Balance banner */}
    <div style={{
     padding: "14px 18px", borderRadius: 10, marginBottom: 16,
     background: below ? "var(--warn-soft)" : "var(--ok-soft)",
     border: "1.5px solid " + (below ? "var(--warn)" : "var(--ok)"),
     display: "flex", justifyContent: "space-between", alignItems: "center",
    }}>
     <div>
      <div style={{ fontWeight: 700, fontSize: 15 }}>
       {activeItem.item_name}
       <span style={{ fontSize: 12, fontWeight: 400, color: "var(--ink-soft)", marginLeft: 8 }}>
        ({activeItem.item_code}) � {CATEGORY_LABEL[activeItem.category]}
       </span>
      </div>
      {threshold != null && (
       <div style={{ fontSize: 12, marginTop: 2,
        color: below ? "var(--warn)" : "var(--ink-soft)" }}>
        {below ? "? Material Required" : "? Above minimum threshold"}
        {" � "}Min: {threshold} {displayUnit(activeItem.unit, activeItem.category)}
       </div>
      )}
     </div>
     <div style={{ textAlign: "right" }}>
      <div style={{ fontSize: 11, color: "var(--ink-soft)" }}>Current Balance</div>
      <div style={{ fontWeight: 700, fontSize: 22,
       color: below ? "var(--warn)" : "var(--ok)" }}>
       {bal.toFixed(3)} <span style={{ fontSize: 14 }}>{displayUnit(activeItem.unit, activeItem.category)}</span>
      </div>
     </div>
    </div>

    {/* Action buttons */}
    {mode === "view" && (
     <div style={{ display: "flex", gap: 10, marginBottom: 16 }}>
      <button type="button" className="btn btn-primary"
       style={{ width: "auto", padding: "10px 22px", marginTop: 0 }}
       onClick={() => { setMode("add"); setUpdateSource(""); }}>
       + Add Stock (Received)
      </button>
      <button type="button" className="btn btn-secondary"
       style={{ width: "auto", padding: "10px 22px", marginTop: 0 }}
       onClick={() => { setMode("deduct"); setUpdateSource(""); }}>
       - Deduct Stock
      </button>
     </div>
    )}

    {/* FG info banner � shown alongside the manual buttons */}
    {mode === "view" && activeItem.category === "finished_good" && (
     <div style={{
      padding: "10px 14px", borderRadius: 8, marginBottom: 16,
      background: "#e3f2fd", fontSize: 12, color: "#1565c0",
      border: "1px solid #90caf9",
     }}>
      Finished Goods stock is normally updated automatically when the chemist finalizes QC as <b>OK</b>.
      Use the buttons above only for manual corrections.
     </div>
    )}

    {/* Add / Deduct form */}
    {mode !== "view" && (
     <div className="card" style={{
      border: "2px solid " + (mode === "add" ? "var(--ok)" : "var(--warn)"),
      marginBottom: 16,
     }}>
      <h3 style={{ color: mode === "add" ? "var(--ok)" : "var(--warn)" }}>
       {mode === "add" ? "Add Stock � " : "Deduct Stock � "}{activeItem.item_name}
      </h3>
      <div className="field-hint" style={{ marginBottom: 12 }}>
       {mode === "add"
        ? "Record new stock received. This quantity will be added to the current balance."
        : "Record stock used or removed. This quantity will be subtracted from the current balance."}
       {" "}Current: <b>{bal.toFixed(3)} {displayUnit(activeItem.unit, activeItem.category)}</b>
      </div>

      <div className="row2">
       <div>
        <label>Quantity ({displayUnit(activeItem.unit, activeItem.category)}) *</label>
        <NumericInput allowDecimal={true} min="0.001" placeholder="0.000"
         value={updateQty} onChange={e => setUpdateQty(e.target.value)}
         style={{ fontSize: 16, fontWeight: 700 }} />
        {updateQty && Number.isFinite(Number(updateQty)) && Number(updateQty) > 0 && (
         <div style={{ marginTop: 6, fontSize: 13, fontWeight: 700,
          color: mode === "add" ? "var(--ok)" : "var(--warn)" }}>
          New balance: {mode === "add"
           ? (bal + Number(updateQty)).toFixed(3)
           : (bal - Number(updateQty)).toFixed(3)} {displayUnit(activeItem.unit, activeItem.category)}
          {mode === "deduct" && Number(updateQty) > bal && (
           <span style={{ color: "var(--warn)", marginLeft: 8 }}>? Will go negative</span>
          )}
         </div>
        )}
       </div>
       <div>
        <label>Date *</label>
        <DateField value={updateDate}
         onChange={setUpdateDate} />
       </div>
      </div>

      <div className="row2">
       <div>
        <label>{mode === "add" ? "Source" : "Reason"} *</label>
        <select value={updateSource} onChange={e => setUpdateSource(e.target.value)}>
         <option value="">-- Select --</option>
         {sources.map(s => <option key={s} value={s}>{s}</option>)}
        </select>
       </div>
       <div>
        <label>Remark (optional)</label>
        <input type="text"
         placeholder={mode === "add" ? "Invoice no, vehicle no..." : "Dept, batch no, reason..."}
         value={updateRemark} onChange={e => setUpdateRemark(e.target.value)} />
       </div>
      </div>

      <div style={{ display: "flex", gap: 10, marginTop: 8 }}>
       <button type="button" className="btn btn-primary"
        style={{
         width: "auto", padding: "10px 22px", marginTop: 0,
         background: mode === "deduct" ? "var(--warn)" : undefined,
        }}
        disabled={submitting || !updateQty || !updateSource}
        onClick={handleUpdate}>
        {submitting ? "Saving..."
         : mode === "add" ? "Confirm Stock Addition"
         : "Confirm Deduction"}
       </button>
       <button type="button" className="btn btn-ghost"
        style={{ width: "auto", padding: "10px 18px", marginTop: 0 }}
        onClick={() => {
         setMode("view");
         setUpdateQty(""); setUpdateDate(today()); setUpdateSource(""); setUpdateRemark("");
        }}>
        Cancel
       </button>
      </div>
     </div>
    )}

    {/* Ledger history */}
    <div className="card">
     <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
      <h3 style={{ margin: 0 }}>Stock Movement History</h3>
      {/* Filter chips */}
      <div style={{ display: "flex", gap: 8 }}>
       <button type="button"
        className={"chip" + (histTxType === "all" ? " selected" : "")}
        onClick={() => setHistTxType("all")}
        style={{ padding: "4px 10px", fontSize: 12 }}>
        All
       </button>
       <button type="button"
        className={"chip" + (histTxType === "received" ? " selected" : "")}
        onClick={() => setHistTxType("received")}
        style={{ padding: "4px 10px", fontSize: 12 }}>
        Received
       </button>
       <button type="button"
        className={"chip" + (histTxType === "issued" ? " selected" : "")}
        onClick={() => setHistTxType("issued")}
        style={{ padding: "4px 10px", fontSize: 12 }}>
        Issued
       </button>
       <button type="button"
        className={"chip" + (histTxType === "returned" ? " selected" : "")}
        onClick={() => setHistTxType("returned")}
        style={{ padding: "4px 10px", fontSize: 12 }}>
        Returned
       </button>
       <button type="button"
        className={"chip" + (histTxType === "adjustment" ? " selected" : "")}
        onClick={() => setHistTxType("adjustment")}
        style={{ padding: "4px 10px", fontSize: 12 }}>
        Adjustment
       </button>
      </div>
     </div>

     {/* Search and date filters */}
     <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 150px 150px", gap: 10, marginBottom: 14 }}>
      <input type="text"
       placeholder="Search batch number, job card, slip no..."
       value={histSearch}
       onChange={e => setHistSearch(e.target.value)}
       style={{ fontSize: 13 }} />
      <div />
      <div>
       <label style={{ fontSize: 11, color: "var(--ink-soft)", marginBottom: 2 }}>From Date</label>
       <DateField value={histDateFrom} onChange={setHistDateFrom} />
      </div>
      <div>
       <label style={{ fontSize: 11, color: "var(--ink-soft)", marginBottom: 2 }}>To Date</label>
       <DateField value={histDateTo} onChange={setHistDateTo} />
      </div>
     </div>

     {ledgerLoading
      ? <div className="empty">Loading...</div>
      : (() => {
         // Filter ledger rows: skip zero-qty logbook rows, apply filters
         const relevantRows = ledger.filter(row => {
          // Hide zero-qty logbook rows (no actual movement)
          if (row.qty_received === 0 && row.qty_issued === 0 && row.dispatch_qty === 0) return false;
          // Transaction type filter
          if (histTxType !== "all" && txType(row) !== histTxType) return false;
          // Date range filter
          if (histDateFrom && row.transaction_date < histDateFrom) return false;
          if (histDateTo && row.transaction_date > histDateTo) return false;
          // Search filter: batch number, job card, slip no
          if (histSearch.trim()) {
           const meta = parseMeta(row);
           const needle = histSearch.trim().toLowerCase();
           const haystack = [
            meta.batchNo, meta.jobCard, meta.slipNo, meta.remarkText,
            meta.material, meta.invChlNo, meta.partyCode,
           ].join(" ").toLowerCase();
           if (!haystack.includes(needle)) return false;
          }
          return true;
         });

         return relevantRows.length === 0
          ? <div className="empty">
            {histTxType !== "all" || histSearch || histDateFrom || histDateTo
             ? "No matching transactions found."
             : "No transactions yet."}
           </div>
          : (
           <div style={{ overflowX: "auto" }}>
            <table className="dash" style={{ minWidth: 900 }}>
             <thead>
              <tr>
               <th>Date</th>
               <th>Material Name</th>
               <th>Material Code</th>
               <th>Transaction Type</th>
               <th style={{ textAlign: "right" }}>Quantity</th>
               <th>Batch Number</th>
               <th>Job Card</th>
               <th>Issue Slip No.</th>
               <th>Remarks</th>
              </tr>
             </thead>
             <tbody>
              {relevantRows.map(row => {
               const meta = parseMeta(row);
               const type = txType(row);
               const qty = row.qty_received > 0 ? row.qty_received : (row.qty_issued > 0 ? row.qty_issued : row.dispatch_qty);
               const unit = displayUnit(activeItem.unit, activeItem.category);
               return (
                <tr key={row.id} style={{
                 background:
                  type === "received"   ? "rgba(27,94,32,.05)"
                  : type === "issued"   ? "rgba(211,47,47,.04)"
                  : type === "returned" ? "rgba(255,152,0,.06)"
                  : undefined,
                }}>
                 <td style={{ whiteSpace: "nowrap", fontSize: 13 }}>{fmtDate(row.transaction_date)}</td>
                 <td style={{ fontWeight: 600, fontSize: 13, maxWidth: 180 }}>
                  {activeItem.item_name}
                 </td>
                 <td style={{ fontSize: 12, color: "var(--ink-soft)" }}>
                  {activeItem.item_code}
                 </td>
                 <td>
                  <span style={{
                   display: "inline-block", padding: "2px 9px", borderRadius: 10,
                   fontSize: 11, fontWeight: 700, whiteSpace: "nowrap",
                   background:
                    type === "received"   ? "var(--ok-soft)"
                    : type === "issued"   ? "var(--warn-soft)"
                    : type === "returned" ? "rgba(255,152,0,.15)"
                    : "var(--line)",
                   color:
                    type === "received"   ? "var(--ok)"
                    : type === "issued"   ? "var(--warn)"
                    : type === "returned" ? "#e65100"
                    : "var(--ink-soft)",
                  }}>
                   {type === "received" ? "Received" : type === "issued" ? "Issued" : type === "returned" ? "Returned" : "Adjustment"}
                  </span>
                 </td>
                 <td style={{
                  textAlign: "right", fontSize: 14, fontWeight: 700,
                  color: type === "received" ? "var(--ok)" : type === "issued" ? "var(--warn)" : "var(--clay)",
                 }}>
                  {type === "received" ? "+" : type === "issued" ? "-" : ""}{fmt(qty, 3)} {unit}
                 </td>
                 <td style={{ fontSize: 12, fontWeight: 600, color: meta.batchNo ? "var(--clay)" : "var(--ink-soft)" }}>
                  {meta.batchNo || "—"}
                 </td>
                 <td style={{ fontSize: 12, fontWeight: 600, color: meta.jobCard ? "var(--clay)" : "var(--ink-soft)" }}>
                  {meta.jobCard || "—"}
                 </td>
                 <td style={{ fontSize: 12, color: meta.slipNo ? "var(--ink)" : "var(--ink-soft)" }}>
                  {meta.slipNo || "—"}
                 </td>
                 <td style={{ fontSize: 11, color: "var(--ink-soft)", maxWidth: 200, whiteSpace: "normal" }}>
                  {meta.remarkText || (meta.invChlNo ? `Inv/Chl: ${meta.invChlNo}` : (meta.material ? meta.material : "—"))}
                 </td>
                </tr>
               );
              })}
             </tbody>
            </table>

            {relevantRows.length < ledger.filter(r => r.qty_received > 0 || r.qty_issued > 0 || r.dispatch_qty > 0).length && (
             <div style={{ fontSize: 12, color: "var(--ink-soft)", marginTop: 10, fontStyle: "italic" }}>
              Showing {relevantRows.length} of {ledger.filter(r => r.qty_received > 0 || r.qty_issued > 0 || r.dispatch_qty > 0).length} total transactions (filtered by {
               [
                histTxType !== "all" ? "type" : null,
                histSearch ? "search" : null,
                histDateFrom || histDateTo ? "date range" : null,
               ].filter(Boolean).join(", ")
              })
             </div>
            )}
           </div>
          );
        })()
     }
    </div>
   </>
  );
 }

 // -- List view -------------------------------------------------------------
 const filtered = filterCat === "all" ? items : items.filter(i => i.category === filterCat);
 return (
  <>
   <div style={{ display: "flex", justifyContent: "space-between",
    alignItems: "center", marginBottom: 12 }}>
    <div className="chip-group" style={{ margin: 0 }}>
     {(["all", "raw_material", "finished_good", "packaging_material"] as const).map(cat => (
      <button key={cat} type="button"
       className={"chip" + (filterCat === cat ? " selected" : "")}
       onClick={() => setFilterCat(cat)}>
       {cat === "all" ? "All" : CATEGORY_LABEL[cat]}
      </button>
     ))}
    </div>
    <button type="button" className="btn btn-ghost"
     style={{ width: "auto", padding: "6px 14px", marginTop: 0, fontSize: 12 }}
     onClick={loadItems}>Refresh</button>
   </div>

   {/* Below-threshold warning banner */}
   {(() => {
    const itemsBelow = items.filter(i => {
     const t = getEffectiveThreshold(i);
     return t != null && (balances[i.id] ?? 0) < t;
    });
    return itemsBelow.length > 0 ? (
     <div style={{
      padding: "10px 14px", borderRadius: 8, marginBottom: 14,
      background: "var(--warn-soft)", fontSize: 13, color: "var(--warn)",
      fontWeight: 600, border: "1px solid var(--warn)",
     }}>
      ? {itemsBelow.length} item{itemsBelow.length > 1 ? "s" : ""} � Material Required:{" "}
      {itemsBelow.map(i => i.item_name).join(", ")}
     </div>
    ) : null;
   })()}

   {loading
    ? <div className="empty">Loading...</div>
    : filtered.length === 0
     ? <div className="empty">No items found.</div>
     : filtered.map(item => {
      const bal       = balances[item.id] ?? null;
      const threshold = getEffectiveThreshold(item);
      const below     = bal != null && threshold != null && bal < threshold;
      return (
       <div key={item.id} className="pending-item" onClick={() => openItem(item)}>
        <div className="pi-top">
         <span style={{ fontWeight: 700 }}>{item.item_name}</span>
         <span style={{ fontWeight: 700, fontSize: 15,
          color: below ? "var(--warn)" : bal != null ? "var(--ok)" : "var(--ink-soft)" }}>
          {bal != null ? fmt(bal, 3) + " " + displayUnit(item.unit, item.category) : "No data"}
         </span>
        </div>
        <div className="pi-sub">
         {CATEGORY_LABEL[item.category]}
         <span style={{ color: "var(--ink-soft)", margin: "0 6px" }}>�</span>
         Code: {item.item_code}
         {below && (
          <span style={{ color: "var(--warn)", fontWeight: 700, marginLeft: 8 }}>
           ? Material Required (min {threshold} {displayUnit(item.unit, item.category)})
          </span>
         )}
        </div>
        <div style={{ fontSize: 11, color: "var(--ink-soft)", marginTop: 3 }}>
         Tap to view history or update stock
        </div>
       </div>
      );
     })
   }
  </>
 );
}

// =============================================================================
// TAB 4 -- ISSUE SLIP (multi-material)
//
// Fields matching the physical JSCI/STORE/02 form, extended so ONE slip can
// carry MULTIPLE raw materials / oils for the same production / job card:
//   No. | Plant | Date | Material Description (x N) | Unit |
//   Quantity Required | Raw Material Issued | Used For | Remaining | Remark
//
// - Each material line selects an item from the existing material master
//   (stores_stock_items: item_id + item_code) with its own qty.
// - One Stock Ledger movement row is written per material, linked to the
//   slip's group id (reference_id) so edits update the SAME rows.
// - Editing a slip recalculates only the DIFFERENCE per material:
//     Stock Adjustment = Initially Issued - Final Actual
//     positive -> qty added back; negative -> additional qty deducted;
//     zero -> no ledger change. The full final qty is never deducted again.
// =============================================================================

// One saved material line inside a slip (v2 payload).
interface SlipMaterialSaved {
 material_description: string;
 item_id: string;
 item_code: string;
 unit: string;
 qty_required: number;
 qty_issued: number;
}

// Legacy (v1) payload -- a single material per slip. Kept so existing
// history rows and the Job Card "bags issued" view keep parsing.
interface SlipPayload {
 slip_no: string;
 plant: string;
 date: string;
 material_description: string;
 unit: string;
 qty_required: number;
 qty_issued: number;
 used_for: string;
 remaining: number;
 remark: string;
 item_id: string;
 planned_production: number | null;
}

// v2 payload -- multiple materials per slip. Stored on every movement row
// of the slip group.
interface SlipPayloadV2 {
 version: 2;
 slip_no: string;
 plant: string;
 date: string;
 used_for: string;
 remark: string;
 planned_production: number | null;
 materials: SlipMaterialSaved[];
}

// One editable material line in the form.
interface SlipMaterialLine {
 item_id: string;
 qty_required: string;
 qty_issued: string;
 row_id: string | null;   // existing ledger movement row when editing
}

// One history entry (a slip group).
interface SlipHistoryEntry {
 group_id: string;
 date: string;
 slip_no: string;
 plant: string;
 used_for: string;
 remark: string;
 planned_production: number | null;
 materials: SlipMaterialSaved[];
 row_count: number;
}

function blankSlipLine(): SlipMaterialLine {
 return { item_id: "", qty_required: "", qty_issued: "", row_id: null };
}

// Parse one ledger row's remark (v2 or legacy) into history materials.
function parseSlipRemark(row: { transaction_date: string; remark: string | null }): Omit<SlipHistoryEntry, "group_id" | "row_count"> | null {
 try {
  const p = JSON.parse(row.remark ?? "{}") as Partial<SlipPayload> & Partial<SlipPayloadV2>;
  const base = {
   date:     row.transaction_date,
   slip_no:  p.slip_no ?? "",
   plant:    p.plant ?? "",
   used_for: (p as Partial<SlipPayloadV2>).used_for ?? (p as Partial<SlipPayload>).used_for ?? "",
   remark:   p.remark ?? "",
   planned_production: p.planned_production ?? null,
  };
  const v2 = p as Partial<SlipPayloadV2>;
  if (Array.isArray(v2.materials) && v2.materials.length > 0) {
   return { ...base, materials: v2.materials };
  }
  const legacy = p as Partial<SlipPayload>;
  if (legacy.material_description) {
   return {
    ...base,
    materials: [{
     material_description: legacy.material_description,
     item_id: legacy.item_id ?? "",
     item_code: "",
     unit: legacy.unit ?? "kg",
     qty_required: legacy.qty_required ?? 0,
     qty_issued: legacy.qty_issued ?? 0,
    }],
   };
  }
  return null;
 } catch { return null; }
}

function IssueSlipSection({ prefill, onPrefillConsumed }: {
 prefill?: SlipPrefill | null;
 onPrefillConsumed?: () => void;
} = {}) {
 const { user } = useAuth();
 const { showToast } = useToast();
 const supabase = createClient();

 const [items, setItems]      = useState<StoresStockItem[]>([]);
 const [loading, setLoading]   = useState(true);

 // Header fields (shared by all material lines)
 const [slipNo, setSlipNo]   = useState("");
 const [plant, setPlant]    = useState("");
 const [slipDate, setSlipDate] = useState(today());
 const [usedFor, setUsedFor]  = useState("");
 const [remark, setRemark]   = useState("");
 const [plannedProduction, setPlannedProduction] = useState<number | null>(null);
 const [submitting, setSubmitting] = useState(false);

 // Material lines (at least one is always present)
 const [lines, setLines] = useState<SlipMaterialLine[]>([blankSlipLine()]);
 // Live stock per line index (null while loading)
 const [lineBals, setLineBals] = useState<Record<number, number | null>>({});

 // Edit state: group id of the slip being edited + per-item movement tracking
 const [editGroupId, setEditGroupId] = useState<string | null>(null);
 // item_id -> all movement row ids for that item in the group
 const [editItemRows, setEditItemRows] = useState<Record<string, string[]>>({});
 // item_id -> total issued qty across all group rows for that item
 const [editItemTotals, setEditItemTotals] = useState<Record<string, number>>({});

 // History
 const [recentSlips, setRecentSlips] = useState<SlipHistoryEntry[]>([]);
 const [histLoading, setHistLoading] = useState(true);

 const loadItems = useCallback(async () => {
  setLoading(true);
  const { data } = await supabase.from("stores_stock_items").select("*")
   .eq("is_active", true)
   .in("category", ["raw_material", "packaging_material"])
   .order("category").order("item_name");
  setItems((data ?? []) as StoresStockItem[]);
  setLoading(false);
 }, [supabase]);

 const loadSlips = useCallback(async () => {
  setHistLoading(true);
  const { data } = await supabase
   .from("stores_stock_ledger")
   .select("id, item_id, reference_id, transaction_date, remark, qty_issued, created_at")
   .eq("reference_type", "slip")
   .order("created_at", { ascending: false })
   .limit(200);
  const rows = (data ?? []) as {
   id: string; item_id: string; reference_id: string | null;
   transaction_date: string; remark: string | null; qty_issued: number;
  }[];
  // Group movement rows: rows of one slip share reference_id (= group id).
  // Legacy rows have no reference_id and stand alone.
  const counts = new Map<string, number>();
  const entries = new Map<string, Omit<SlipHistoryEntry, "group_id" | "row_count">>();
  const order: string[] = [];
  for (const row of rows) {
   const gid = row.reference_id ?? row.id;
   counts.set(gid, (counts.get(gid) ?? 0) + 1);
   if (!entries.has(gid)) {
    const entry = parseSlipRemark(row);
    if (entry) { entries.set(gid, entry); order.push(gid); }
   }
  }
  setRecentSlips(
   order.map(gid => ({
    group_id: gid,
    ...entries.get(gid)!,
    row_count: counts.get(gid) ?? 1,
   })).slice(0, 30)
  );
  setHistLoading(false);
 }, [supabase]);

 useEffect(() => { loadItems(); loadSlips(); }, [loadItems, loadSlips]);

 // Selecting a material on a line: remember the item and load its live stock.
 const handleLineItemChange = async (idx: number, itemId: string) => {
  setLines(prev => prev.map((ln, i) =>
   i === idx ? { ...ln, item_id: itemId, row_id: ln.row_id } : ln
  ));
  setLineBals(prev => ({ ...prev, [idx]: null }));
  if (!itemId) return;
  const bal = await fetchCurrentStock(supabase, itemId);
  setLineBals(prev => ({ ...prev, [idx]: bal }));
 };

 const addLine = () => setLines(prev => [...prev, blankSlipLine()]);
 const removeLine = (idx: number) => {
  if (lines.length <= 1) { setLines([blankSlipLine()]); setLineBals({}); return; }
  setLines(prev => prev.filter((_, i) => i !== idx));
  setLineBals(prev => {
   const next: Record<number, number | null> = {};
   Object.entries(prev).forEach(([k, v]) => {
    const i = Number(k);
    if (i < idx) next[i] = v;
    else if (i > idx) next[i - 1] = v;
   });
   return next;
  });
 };

 const setLineField = (idx: number, key: "qty_required" | "qty_issued", val: string) => {
  setLines(prev => prev.map((ln, i) => i === idx ? { ...ln, [key]: val } : ln));
 };

 // Apply a one-click prefill coming from a Job Card. Runs once items are
 // loaded so the first material line can be auto-selected by name.
 useEffect(() => {
  if (!prefill || loading) return;
  if (prefill.usedFor) setUsedFor(prefill.usedFor);
  if (prefill.remark)  setRemark(prefill.remark);
  setPlannedProduction(prefill.plannedProduction ?? null);
  if (prefill.qtyRequired != null) {
   setLines(prev => prev.map((ln, i) =>
    i === 0 ? { ...ln, qty_required: String(prefill.qtyRequired) } : ln
   ));
  }
  if (prefill.matchItemName) {
   const needle = prefill.matchItemName.trim().toLowerCase();
   const match = items.find(i =>
    i.item_name.toLowerCase().includes(needle) || needle.includes(i.item_name.toLowerCase())
   );
   if (match) void handleLineItemChange(0, match.id);
  }
  onPrefillConsumed?.();
  // eslint-disable-next-line react-hooks/exhaustive-deps
 }, [prefill, loading, items]);

 const reset = () => {
  setLines([blankSlipLine()]);
  setLineBals({});
  setSlipNo(""); setPlant(""); setSlipDate(today());
  setUsedFor(""); setRemark(""); setPlannedProduction(null);
  setEditGroupId(null); setEditItemRows({}); setEditItemTotals({});
 };

 // -- Edit an existing slip: load all its material lines back into the form
 const startEdit = async (entry: SlipHistoryEntry) => {
  const { data } = await supabase
   .from("stores_stock_ledger")
   .select("id, item_id, qty_issued")
   .eq("reference_type", "slip")
   .or(`id.eq.${entry.group_id},reference_id.eq.${entry.group_id}`);
  const rows = ((data ?? []) as { id: string; item_id: string; qty_issued: number }[])
   .filter(r => (r.qty_issued ?? 0) > 0);
  const fallbackItemId = rows[0]?.item_id ?? "";   // legacy slips store the
  // material's item_id on the ledger row even when the old remark lacks it.

  // Per-material roll-up of the group's active movement rows. A material can
  // have more than one live row when an earlier edit had to post a difference
  // row (RLS-blocked update), so we track them all.
  const itemRows: Record<string, string[]> = {};      // item_id -> row ids
  const itemTotals: Record<string, number> = {};      // item_id -> total issued
  for (const r of rows) {
   (itemRows[r.item_id] ??= []).push(r.id);
   itemTotals[r.item_id] = (itemTotals[r.item_id] ?? 0) + (r.qty_issued ?? 0);
  }

  const newLines: SlipMaterialLine[] = entry.materials.map(m => {
   const itemId = m.item_id || fallbackItemId;
   return {
    item_id: itemId,
    qty_required: m.qty_required > 0 ? String(m.qty_required) : "",
    qty_issued: String(m.qty_issued),
    row_id: itemRows[itemId]?.[0] ?? null,   // primary row of this material
   };
  });
  if (newLines.length === 0) newLines.push(blankSlipLine());

  setSlipNo(entry.slip_no ?? "");
  setPlant(entry.plant ?? "");
  setSlipDate(entry.date || today());
  setUsedFor(entry.used_for ?? "");
  setRemark(entry.remark ?? "");
  setPlannedProduction(entry.planned_production ?? null);
  setEditGroupId(entry.group_id);
  setEditItemRows(itemRows);
  setEditItemTotals(itemTotals);
  setLines(newLines);
  setLineBals({});
  // Live stock for every line's material
  const bals = await Promise.all(
   newLines.map(ln => ln.item_id ? fetchCurrentStock(supabase, ln.item_id) : Promise.resolve(null))
  );
  const balMap: Record<number, number | null> = {};
  bals.forEach((b, i) => { if (newLines[i].item_id) balMap[i] = b; });
  setLineBals(balMap);
  window.scrollTo({ top: 0, behavior: "smooth" });
 };

 const cancelEdit = () => { reset(); loadSlips(); };

 // -- Save / update the slip -----------------------------------------------
 const handleIssue = async () => {
  if (!user || submitting) return;

  // Validate: every filled line needs a material and a positive qty.
  for (let i = 0; i < lines.length; i++) {
   const ln = lines[i];
   if (!ln.item_id && !ln.row_id) continue;                 // blank line, ignore
   if (ln.item_id && !(Number(ln.qty_issued) > 0)) {
    const it = items.find(x => x.id === ln.item_id);
    showToast("Enter Raw Material Issued (greater than 0) for " + (it?.item_name ?? "material") + ".", true);
    return;
   }
  }
  const hasMaterial = lines.some(ln => ln.item_id && Number(ln.qty_issued) > 0);
  if (!hasMaterial) {
   showToast("Select at least one material and enter its Raw Material Issued quantity.", true);
   return;
  }

  setSubmitting(true);
  try {
   let groupId = editGroupId;
   const touchedRowIds: string[] = [];
   const finalMaterials: SlipMaterialSaved[] = [];

   // -- Pass 1: pre-validate every additional deduction against live stock --
   // Aggregate the FINAL target qty per item_id across all lines (multiple
   // lines for the same item are allowed and treated as one total).
   const targetQtyByItem: Record<string, number> = {};
   for (const ln of lines) {
    if (!ln.item_id || !(Number(ln.qty_issued) > 0)) continue;
    targetQtyByItem[ln.item_id] =
     (targetQtyByItem[ln.item_id] ?? 0) + Number(ln.qty_issued);
   }
   const liveBal: Record<string, number> = {};
   const runBal:  Record<string, number> = {};
   for (const [itemId, finalQty] of Object.entries(targetQtyByItem)) {
    const prevQty = editItemTotals[itemId] ?? 0;
    const need = finalQty - prevQty;
    if (need <= 0) continue;
    const live = await fetchCurrentStock(supabase, itemId);
    liveBal[itemId] = live;
    runBal[itemId]  = live;
    if (live < need) {
     const it   = items.find(x => x.id === itemId);
     const unit = it ? displayUnit(it.unit, it.category) : "kg";
     showToast(
      "Insufficient stock for " + (it?.item_name ?? "material") + ": available " +
      live.toFixed(3) + " " + unit + ", additional requirement " + need + ".", true);
     return;
    }
    runBal[itemId] -= need;
   }

   // Helper: get (or lazily fetch) the projected balance for an item.
   const getBal = async (itemId: string): Promise<number> => {
    if (runBal[itemId] != null) return runBal[itemId];
    const live = liveBal[itemId] ?? await fetchCurrentStock(supabase, itemId);
    liveBal[itemId] = live;
    runBal[itemId]  = live;
    return live;
   };

   // -- Pass 2: neutralise items that have been reduced or removed ----------
   // For each item that was previously issued in this group, if its final
   // target qty is less than the previous total, return the difference.
   for (const [origItemId, origTotal] of Object.entries(editItemTotals)) {
    const finalQty = targetQtyByItem[origItemId] ?? 0;
    if (finalQty >= origTotal) continue;           // unchanged or increased
    const reduction = origTotal - finalQty;
    const bal = await getBal(origItemId);
    const newBal = bal + reduction;
    runBal[origItemId] = newBal;
    const origRows = editItemRows[origItemId] ?? [];
    for (const rid of origRows) {
     const { error: updErr } = await supabase.from("stores_stock_ledger")
      .update({ qty_issued: finalQty > 0 ? finalQty : 0, closing_balance: newBal })
      .eq("id", rid);
     if (updErr) {
      const revFact = items.find(x => x.id === origItemId)?.factory_id
        ?? (items[0]?.factory_id ?? null);
      await supabase.from("stores_stock_ledger").insert({
       item_id: origItemId, factory_id: revFact,
       transaction_date: slipDate, transaction_source: "manual",
       qty_received: reduction, qty_issued: 0, dispatch_qty: 0,
       closing_balance: newBal,
       reference_type: "slip", reference_id: rid,
       remark: JSON.stringify({ source: "Issue Slip edit", note: "quantity reduced" }),
       entered_by: user.id,
      });
     }
     if (!touchedRowIds.includes(rid)) touchedRowIds.push(rid);
    }
   }

   // -- Pass 3: apply each line's final qty ---------------------------------
   for (let i = 0; i < lines.length; i++) {
    const ln     = lines[i];
    const item   = items.find(x => x.id === ln.item_id) ?? null;
    if (!item || !(Number(ln.qty_issued) > 0)) continue;
    const qty    = Number(ln.qty_issued);
    const unit   = displayUnit(item.unit, item.category);
    const qtyReq = Number(ln.qty_required) || 0;

    const prevQty    = editItemTotals[item.id] ?? 0;
    const existRows  = editItemRows[item.id] ?? [];
    const alreadyIn  = finalMaterials.some(m => m.item_id === item.id);
    if (alreadyIn) continue;   // aggregated below when multiple lines share one item

    if (editGroupId && prevQty > 0 && existRows.length > 0) {
     // Existing material: adjust the primary movement row's qty_issued.
     const delta = qty - prevQty;
     const newBal = (await getBal(item.id)) - (delta > 0 ? delta : 0)
       + (delta < 0 ? -delta : 0);
     runBal[item.id] = newBal;
     const primary = existRows[0];
     if (delta !== 0) {
      const { error: updErr } = await supabase.from("stores_stock_ledger")
       .update({ qty_issued: qty, closing_balance: newBal, transaction_date: slipDate })
       .eq("id", primary);
      if (updErr) {
       const { error: dErr } = await supabase.from("stores_stock_ledger").insert({
        item_id: item.id, factory_id: item.factory_id,
        transaction_date: slipDate, transaction_source: "manual",
        qty_received: delta < 0 ? -delta : 0,
        qty_issued:   delta > 0 ?  delta : 0,
        dispatch_qty: 0, closing_balance: newBal,
        reference_type: "slip", reference_id: groupId as string,
        remark: JSON.stringify({ source: "Issue Slip edit", item: item.item_name }),
        entered_by: user.id,
       });
       if (dErr) showToast("Adjustment failed for " + item.item_name + ": " + dErr.message, true);
      }
     }
     setLineBals(prev => ({ ...prev, [i]: newBal }));
     existRows.forEach(rid => { if (!touchedRowIds.includes(rid)) touchedRowIds.push(rid); });
    } else {
     // New material for this group (or brand-new slip): deduct full qty.
     const cur    = await getBal(item.id);
     const newBal = cur - qty;
     runBal[item.id] = newBal;
     if (!groupId) {
      const { data: firstRow, error: insErr } = await supabase.from("stores_stock_ledger").insert({
       item_id: item.id, factory_id: item.factory_id,
       transaction_date: slipDate, transaction_source: "manual",
       qty_received: 0, qty_issued: qty, dispatch_qty: 0,
       closing_balance: newBal,
       reference_type: "slip", remark: "{}",
       entered_by: user.id,
      }).select("id").single();
      if (insErr || !firstRow) {
       showToast("Save failed: " + (insErr?.message ?? "unknown"), true); return;
      }
      groupId = firstRow.id;
      await supabase.from("stores_stock_ledger")
       .update({ reference_id: firstRow.id }).eq("id", firstRow.id);
      touchedRowIds.push(firstRow.id);
     } else {
      const { error: insErr } = await supabase.from("stores_stock_ledger").insert({
       item_id: item.id, factory_id: item.factory_id,
       transaction_date: slipDate, transaction_source: "manual",
       qty_received: 0, qty_issued: qty, dispatch_qty: 0,
       closing_balance: newBal,
       reference_type: "slip", reference_id: groupId as string,
       remark: "{}", entered_by: user.id,
      });
      if (insErr) {
       showToast("Could not issue " + item.item_name + ": " + insErr.message, true); return;
      }
     }
     setLineBals(prev => ({ ...prev, [i]: newBal }));
    }
    finalMaterials.push({
     material_description: item.item_name,
     item_id: item.id, item_code: item.item_code, unit,
     qty_required: qtyReq, qty_issued: qty,
    });
   }

   // Handle case: multiple lines share the same item_id (combined qty).
   // Insert one row per unique item (already handled above by alreadyIn guard
   // which aggregates). But the form-level targetQtyByItem already sums them,
   // so we also need to record split-line materials by distinct name in the payload.
   // Collect any remaining lines not yet in finalMaterials (duplicates).
   for (let i = 0; i < lines.length; i++) {
    const ln   = lines[i];
    const item = items.find(x => x.id === ln.item_id) ?? null;
    if (!item || !(Number(ln.qty_issued) > 0)) continue;
    const alreadyIn = finalMaterials.some(m => m.item_id === item.id);
    if (alreadyIn) {
     // Update the finalMaterials entry to use the aggregated qty.
     const idx = finalMaterials.findIndex(m => m.item_id === item.id);
     if (idx >= 0) {
      finalMaterials[idx] = {
       ...finalMaterials[idx],
       qty_issued: targetQtyByItem[item.id] ?? finalMaterials[idx].qty_issued,
      };
     }
    }
   }

   // Ensure legacy group rows get self-linked.
   if (editGroupId && !touchedRowIds.includes(editGroupId)) {
    await supabase.from("stores_stock_ledger")
     .update({ reference_id: editGroupId }).eq("id", editGroupId);
    touchedRowIds.push(editGroupId);
   }

   if (finalMaterials.length === 0) {
    showToast("Nothing to issue: add a material with a Raw Material Issued quantity.", true);
    return;
   }

   // Write the full v2 payload onto every row of the group.
   const payload: SlipPayloadV2 = {
    version: 2,
    slip_no: slipNo.trim(),
    plant,
    date: slipDate,
    used_for: usedFor.trim(),
    remark: remark.trim(),
    planned_production: plannedProduction,
    materials: finalMaterials,
   };
   for (const rid of touchedRowIds) {
    await supabase.from("stores_stock_ledger")
     .update({ remark: JSON.stringify(payload), transaction_date: slipDate })
     .eq("id", rid);
   }

   // Send notification email + sheet row per material.
   const nowISO = new Date().toISOString();
   for (const m of finalMaterials) {
    const { subject, html } = buildIssueSlipEmail({
     slipNo: payload.slip_no || null, plant: payload.plant || null, date: payload.date,
     materialDescription: m.material_description + (m.item_code ? " [" + m.item_code + "]" : ""),
     unit: m.unit, qtyRequired: m.qty_required, qtyIssued: m.qty_issued,
     usedFor: payload.used_for || null, remaining: 0,
     remark: payload.remark || null, submittedByName: "Stores", submittedAt: nowISO,
    });
    const matItem = items.find(x => x.id === m.item_id);
    void notifyEvent({
     eventType: "stores_issue_slip", subject, html, factoryId: matItem?.factory_id ?? undefined,
     sheetData: {
      type: "append", target: "stores", tab: "Issue Slip",
      values: [
       payload.slip_no || null, payload.plant || null, payload.date,
       m.material_description, m.unit, m.qty_required, m.qty_issued,
       payload.used_for || null, null, payload.remark || null, "Stores", nowISO,
      ],
     },
    });
   }

   showToast(
    (editGroupId ? "Issue slip updated" : "Materials issued") + " -- " +
    finalMaterials.map(m => m.material_description + " " + m.qty_issued + " " + m.unit).join(", ")
   );
   reset();
   loadSlips();
  } catch (e: unknown) {
   showToast("Error: " + (e instanceof Error ? e.message : String(e)), true);
  } finally { setSubmitting(false); }
 };

 const canSubmit = lines.some(ln => ln.item_id && Number(ln.qty_issued) > 0);

 return (
  <>
   <div className="card">
    <h3>{editGroupId ? "Edit Material Issue Slip" : "Material Issue Slip"}</h3>

    {editGroupId && (
     <div style={{
      background: "var(--warn-soft)", border: "1px solid var(--warn)",
      borderRadius: 8, padding: "10px 14px", marginBottom: 12,
      display: "flex", justifyContent: "space-between", alignItems: "center",
     }}>
      <span style={{ fontSize: 13, fontWeight: 700, color: "var(--warn)" }}>
       Editing an existing slip. Changed quantities adjust the Stock Ledger by the
       difference only (extra issued qty is deducted, unused qty is returned).
      </span>
      <button type="button" className="btn btn-ghost"
       style={{ width: "auto", padding: "6px 14px", fontSize: 12, marginTop: 0 }}
       onClick={cancelEdit}>
       Cancel Edit
      </button>
     </div>
    )}

    {/* Row 1: Slip No. | Plant | Date */}
    <div className="row3">
     <div>
      <label>Slip No.</label>
      <input type="text" placeholder="e.g. IS-001"
       value={slipNo} onChange={e => setSlipNo(e.target.value)} />
     </div>
     <div>
      <label>Plant</label>
      <select value={plant} onChange={e => setPlant(e.target.value)}>
       <option value="">-- Select plant --</option>
       {PLANT_OPTIONS.map(p => (
        <option key={p} value={p}>{p}</option>
       ))}
      </select>
     </div>
     <div>
      <label>Date</label>
      <DateField value={slipDate} onChange={setSlipDate} />
     </div>
    </div>

    {/* Row 2: Used For | Planned Production */}
    <div className="row2">
     <div>
      <label>Used For (Batch No.)</label>
      <input type="text" placeholder="e.g. Batch 348, Job 301"
       value={usedFor} onChange={e => setUsedFor(e.target.value)} />
     </div>
     <div>
      <label>Planned Production (kg)</label>
      <input type="text" disabled
       value={plannedProduction != null ? plannedProduction.toFixed(0) + " kg" : "N/A"}
       style={{
        fontWeight: 700,
        color: plannedProduction != null ? "var(--clay)" : undefined,
       }} />
      <div className="field-hint">Auto-filled from Job Card</div>
     </div>
    </div>

    {/* Material lines */}
    {lines.map((ln, idx) => {
     const item = items.find(i => i.id === ln.item_id) ?? null;
     const unit = item ? displayUnit(item.unit, item.category) : "N/A";
     const bal  = lineBals[idx];
     const qtyNum = Number(ln.qty_issued) || 0;
     const remaining = bal != null ? bal - qtyNum : null;
     const bagWeight = item?.category === "packaging_material"
      ? parseBagWeight(item.item_name)
      : null;
     const bagsQtyRequired =
      bagWeight != null && plannedProduction != null
       ? Math.ceil(plannedProduction / bagWeight)
       : null;
     return (
      <div key={idx} style={{
       border: "1px solid var(--line)", borderRadius: 10,
       padding: "12px 14px", margin: "10px 0",
       background: "var(--panel)",
      }}>
       <div className="helper-row" style={{ marginBottom: 8, flexWrap: "wrap", gap: 8 }}>
        <strong style={{ fontSize: 13 }}>Material Description {idx + 1}</strong>
        {lines.length > 1 && (
         <button type="button" className="btn btn-ghost"
          style={{ width: "auto", padding: "4px 12px", marginTop: 0, fontSize: 12 }}
          onClick={() => removeLine(idx)}>
          Remove
         </button>
        )}
       </div>
       <div className="row2">
        <div>
         <label>Material Description *</label>
         {loading
          ? <div className="field-hint">Loading...</div>
          : (
           <select value={ln.item_id}
            onChange={e => handleLineItemChange(idx, e.target.value)}>
            <option value="">-- Select material --</option>
            {(["raw_material", "packaging_material"] as StockItemCategory[]).map(cat => (
             <optgroup key={cat} label={CATEGORY_LABEL[cat]}>
              {items.filter(i => i.category === cat).map(it => (
               <option key={it.id} value={it.id}>
                {it.item_name}{it.item_code ? " [" + it.item_code + "]" : ""}
               </option>
              ))}
             </optgroup>
            ))}
           </select>
          )
         }
         {item?.item_code && (
          <div className="field-hint">Material code: {item.item_code}</div>
         )}
        </div>
        <div>
         <label>Unit</label>
         <input type="text" disabled value={item ? unit : "N/A"}
          placeholder="kg / nos / L..." />
        </div>
       </div>
       <div className="row2">
        <div>
         <label>Quantity Required</label>
         {!ln.item_id ? (
          <input type="text" disabled value="" placeholder="Select a material first" />
         ) : bagsQtyRequired != null ? (
          <input type="text" disabled value={bagsQtyRequired + " nos"}
           style={{ fontWeight: 700, color: "var(--clay)" }} />
         ) : (
          <NumericInput allowDecimal={true} min="0" placeholder="0"
           value={ln.qty_required}
           onChange={e => setLineField(idx, "qty_required", e.target.value)} />
         )}
        </div>
        <div>
         <label>Raw Material Issued *</label>
         <NumericInput allowDecimal={true} min="0" placeholder="0"
          value={ln.qty_issued}
          onChange={e => setLineField(idx, "qty_issued", e.target.value)} />
        </div>
       </div>
       <div className="row2">
        <div>
         <label>Remaining</label>
         <input type="text" disabled
          value={remaining != null ? remaining.toFixed(3) : "N/A"}
          style={{
           fontWeight: 700,
           color: remaining != null && remaining < 0 ? "var(--warn)" : "var(--ok)",
          }} />
         <div className="field-hint">
          Current stock: {bal != null ? bal.toFixed(3) + " " + (item ? unit : "") : "select a material"}
         </div>
        </div>
        <div>
         <label>Material Remark</label>
         <input type="text" disabled
          value="Per slip remark below"
          style={{ color: "var(--ink-soft)", fontSize: 12 }} />
        </div>
       </div>
      </div>
     );
    })}

    {/* Add Material */}
    <button type="button" className="btn btn-secondary"
     style={{ width: "auto", padding: "8px 18px", marginTop: 0 }}
     onClick={addLine}>
     + Add Material
    </button>

    {/* Shared remark */}
    <div style={{ marginTop: 12 }}>
     <label>Remark</label>
     <input type="text" placeholder="Additional note..."
      value={remark} onChange={e => setRemark(e.target.value)} />
    </div>
   </div>

   <button className="btn btn-primary" type="button"
    disabled={submitting || !canSubmit}
    onClick={handleIssue}>
    {submitting ? "Saving..." : editGroupId ? "Update Issue Slip" : "Issue Material"}
   </button>

   {/* History table */}
   <div className="card" style={{ marginTop: 16 }}>
    <h3>Issue Slip History (Last 30)</h3>
    {histLoading
     ? <div className="empty">Loading...</div>
     : recentSlips.length === 0
      ? <div className="empty">No slips recorded yet.</div>
      : (
       <div style={{ overflowX: "auto" }}>
        <table className="dash" style={{ minWidth: 900 }}>
         <thead>
          <tr>
           <th>No.</th>
           <th>Plant</th>
           <th>Date</th>
           <th>Materials (Raw Material Issued)</th>
           <th>Used For</th>
           <th>Planned Prod. (kg)</th>
           <th style={{ textAlign: "right" }}>Remark</th>
           <th></th>
          </tr>
         </thead>
         <tbody>
          {recentSlips.map(row => (
           <tr key={row.group_id}>
            <td style={{ fontSize: 12 }}>{nilText(row.slip_no)}</td>
            <td style={{ fontSize: 12 }}>{nilText(row.plant)}</td>
            <td style={{ whiteSpace: "nowrap" }}>{fmtDate(row.date)}</td>
            <td style={{ fontSize: 12 }}>
             {row.materials.map((m, j) => (
              <div key={j} style={{ fontWeight: j === 0 ? 600 : 400 }}>
               {m.material_description}
               {m.item_code ? " [" + m.item_code + "]" : ""}
               {" -- "}
               <span style={{ color: "var(--warn)", fontWeight: 700 }}>
                {fmt(m.qty_issued)} {m.unit === "bags" ? "nos" : m.unit}
               </span>
              </div>
             ))}
            </td>
            <td style={{ fontSize: 12 }}>{nilText(row.used_for)}</td>
            <td style={{ textAlign: "right", fontWeight: 700, color: "var(--clay)" }}>
             {row.planned_production != null ? row.planned_production.toFixed(0) : "-"}
            </td>
            <td style={{ fontSize: 11, color: "var(--ink-soft)" }}>
             {nilText(row.remark)}
            </td>
            <td>
             <button type="button" className="btn btn-ghost"
              style={{ width: "auto", padding: "4px 12px", marginTop: 0, fontSize: 12 }}
              onClick={() => startEdit(row)}>
              Edit
             </button>
            </td>
           </tr>
          ))}
         </tbody>
        </table>
       </div>
      )
     }
   </div>
  </>
 );
}

// =============================================================================
// TAB 5 -- PRN
// Columns matching the DPR PRN Status sheet:
//   PRN Date | Item Description | Bifurcation | Requirements | Qty |
//   Current Stock | Plant | Remark | Supplier Name |
//   PO No. | PO Date | PO Qty | Nos./Kgs | Invoice No.
// =============================================================================

const BIFURCATION_OPTIONS = [
  "HDPE JAR", "HDPE Bottle", "HDPE Caps", "Label", "Leaflet",
  "Raw Material", "Packaging Material", "Finished Good", "Other",
] as const;

const PLANT_PRN_OPTIONS = ["A20", "A20/1", "A20 & A20/1"] as const;

interface PrnEntry {
  prn_date: string;
  item_description: string;
  bifurcation: string;
  requirements: string;
  qty: string;
  current_stock: string;
  plant: string;
  remark: string;
  supplier_name: string;
  po_no: string;
  po_date: string;
  po_qty: string;
  nos_kgs: string;
  invoice_no: string;
}

interface SavedPrnRow extends PrnEntry {
  id: string;
}

function blankPrnEntry(): PrnEntry {
  return {
    prn_date: today(),
    item_description: "",
    bifurcation: "",
    requirements: "",
    qty: "",
    current_stock: "",
    plant: "",
    remark: "",
    supplier_name: "",
    po_no: "",
    po_date: "",
    po_qty: "",
    nos_kgs: "",
    invoice_no: "",
  };
}

function PrnSection() {
  const { user } = useAuth();
  const { showToast } = useToast();
  const supabase = createClient();
  const pathname = usePathname();
  const draft = useFormDraft<PrnEntry>(draftKey(pathname, "prn", user?.id));

  const [entry, setEntry]           = useState<PrnEntry>(() => draft.restored ?? blankPrnEntry());
  const draftSave = draft.save;
  useEffect(() => { draftSave(entry); }, [entry, draftSave]);
  const [submitting, setSubmitting] = useState(false);
  const [history, setHistory]       = useState<SavedPrnRow[]>([]);
  const [histLoading, setHistLoading] = useState(true);
  const [filterBif, setFilterBif]   = useState<string>("ALL");
  const [search, setSearch]         = useState("");

  const setField = (k: keyof PrnEntry, v: string) =>
    setEntry(prev => ({ ...prev, [k]: v }));

  const loadHistory = useCallback(async () => {
    setHistLoading(true);
    const { data, error } = await supabase
      .from("stores_stock_ledger")
      .select("id, transaction_date, remark")
      .eq("reference_type", "prn_entry")
      .order("transaction_date", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(300);
    if (error) { showToast("Could not load: " + error.message, true); setHistLoading(false); return; }
    const rows: SavedPrnRow[] = [];
    for (const row of (data ?? []) as { id: string; transaction_date: string; remark: string | null }[]) {
      try {
        const p = JSON.parse(row.remark ?? "{}") as Partial<PrnEntry>;
        rows.push({
          id: row.id,
          prn_date:         p.prn_date         ?? row.transaction_date,
          item_description: p.item_description ?? "",
          bifurcation:      p.bifurcation      ?? "",
          requirements:     p.requirements     ?? "",
          qty:              p.qty              ?? "",
          current_stock:    p.current_stock    ?? "",
          plant:            p.plant            ?? "",
          remark:           p.remark           ?? "",
          supplier_name:    p.supplier_name    ?? "",
          po_no:            p.po_no            ?? "",
          po_date:          p.po_date          ?? "",
          po_qty:           p.po_qty           ?? "",
          nos_kgs:          p.nos_kgs          ?? "",
          invoice_no:       p.invoice_no       ?? "",
        });
      } catch { /* skip */ }
    }
    setHistory(rows); setHistLoading(false);
  }, [supabase, showToast]);

  useEffect(() => { loadHistory(); }, [loadHistory]);

  const handleSave = async () => {
    if (!entry.item_description.trim()) {
      showToast("Enter Item Description.", true); return;
    }
    if (!user) return;
    setSubmitting(true);
    try {
      const { data: anchor } = await supabase
        .from("stores_stock_items").select("id, factory_id")
        .eq("is_active", true).limit(1).maybeSingle();
      if (!anchor) {
        showToast("No stock items found. Run migration 027 first.", true);
        setSubmitting(false); return;
      }
      const payload: PrnEntry = { ...entry };
      const { error } = await supabase.from("stores_stock_ledger").insert({
        item_id:            anchor.id,
        factory_id:         anchor.factory_id,
        transaction_date:   entry.prn_date || today(),
        transaction_source: "manual",
        qty_received:       0,
        qty_issued:         0,
        dispatch_qty:       0,
        closing_balance:    0,
        reference_type:     "prn_entry",
        remark:             JSON.stringify(payload),
        entered_by:         user.id,
      });
      if (error) { showToast("Save failed: " + error.message, true); return; }

      const nowISO = new Date().toISOString();
      const { subject, html } = buildPrnEmail({
        prnDate: entry.prn_date, itemDescription: entry.item_description,
        bifurcation: entry.bifurcation || null, requirements: entry.requirements || null,
        qty: entry.qty || null, currentStock: entry.current_stock || null,
        plant: entry.plant || null, supplierName: entry.supplier_name || null,
        poNo: entry.po_no || null, poDate: entry.po_date || null,
        poQty: entry.po_qty || null, nosKgs: entry.nos_kgs || null,
        invoiceNo: entry.invoice_no || null, remark: entry.remark || null,
        submittedByName: "Stores", submittedAt: nowISO,
      });
      void notifyEvent({
        eventType: "stores_prn", subject, html, factoryId: anchor.factory_id,
        sheetData: {
          type: "append", target: "stores", tab: "PRN",
          values: [
            entry.prn_date, entry.item_description, entry.bifurcation || null,
            entry.requirements || null, entry.qty || null, entry.current_stock || null,
            entry.plant || null, entry.supplier_name || null, entry.po_no || null,
            entry.po_date || null, entry.po_qty || null, entry.nos_kgs || null,
            entry.invoice_no || null, entry.remark || null, "Stores", nowISO,
          ],
        },
      });

      showToast("PRN saved -- " + entry.item_description);
      draft.clear();
      setEntry(blankPrnEntry()); loadHistory();
    } catch (e: unknown) {
      showToast("Error: " + (e instanceof Error ? e.message : String(e)), true);
    } finally { setSubmitting(false); }
  };

  // Filter history
  const filtered = history.filter(r => {
    const matchBif  = filterBif === "ALL" || r.bifurcation === filterBif;
    const matchSearch = search.trim() === "" ||
      r.item_description.toLowerCase().includes(search.toLowerCase()) ||
      r.supplier_name.toLowerCase().includes(search.toLowerCase()) ||
      r.po_no.toLowerCase().includes(search.toLowerCase());
    return matchBif && matchSearch;
  });

  return (
    <>
      {/* -- Entry form -- */}
      <div className="card">
        <h3>New PRN Entry</h3>

        {/* Row 1: PRN Date | Item Description | Bifurcation */}
        <div className="row3">
          <div>
            <label>PRN Date *</label>
            <DateField value={entry.prn_date}
              onChange={v => setField("prn_date", v)} />
          </div>
          <div>
            <label>Item Description *</label>
            <input type="text" placeholder="e.g. HDPE Empty Jar for ziddi 1 kg"
              value={entry.item_description}
              onChange={e => setField("item_description", e.target.value)} />
          </div>
          <div>
            <label>Bifurcation</label>
            <select value={entry.bifurcation}
              onChange={e => setField("bifurcation", e.target.value)}>
              <option value="">-- Select --</option>
              {BIFURCATION_OPTIONS.map(b => <option key={b} value={b}>{b}</option>)}
            </select>
          </div>
        </div>

        {/* Row 2: Requirements | Qty | Current Stock | Plant */}
        <div className="row2">
          <div>
            <label>Requirements</label>
            <NumericInput allowDecimal={false} min="0" placeholder="0"
              value={entry.requirements}
              onChange={e => setField("requirements", e.target.value)} />
          </div>
          <div>
            <label>Qty</label>
            <NumericInput allowDecimal={false} min="0" placeholder="0"
              value={entry.qty}
              onChange={e => setField("qty", e.target.value)} />
          </div>
        </div>

        <div className="row2">
          <div>
            <label>Current Stock</label>
            <NumericInput allowDecimal={false} min="0" placeholder="0"
              value={entry.current_stock}
              onChange={e => setField("current_stock", e.target.value)} />
          </div>
          <div>
            <label>Plant</label>
            <select value={entry.plant}
              onChange={e => setField("plant", e.target.value)}>
              <option value="">-- Select --</option>
              {PLANT_PRN_OPTIONS.map(p => <option key={p} value={p}>{p}</option>)}
            </select>
          </div>
        </div>

        {/* Row 3: Remark */}
        <div>
          <label>Remark</label>
          <input type="text" placeholder="e.g. Arrange PO"
            value={entry.remark}
            onChange={e => setField("remark", e.target.value)} />
        </div>

        {/* Separator */}
        <div style={{ borderTop: "1px solid var(--line)", margin: "14px 0 10px",
          fontSize: 11, fontWeight: 700, color: "var(--clay)",
          textTransform: "uppercase", paddingTop: 10 }}>
          Supplier / PO Details (fill when PO is raised)
        </div>

        {/* Row 4: Supplier Name | PO No. | PO Date */}
        <div className="row3">
          <div>
            <label>Supplier Name</label>
            <input type="text" placeholder="e.g. Makers Plastopack Production Company"
              value={entry.supplier_name}
              onChange={e => setField("supplier_name", e.target.value)} />
          </div>
          <div>
            <label>PO No.</label>
            <input type="text" placeholder="e.g. 286/26-27"
              value={entry.po_no}
              onChange={e => setField("po_no", e.target.value)} />
          </div>
          <div>
            <label>PO Date</label>
            <DateField value={entry.po_date}
              onChange={v => setField("po_date", v)} />
          </div>
        </div>

        {/* Row 5: PO Qty | Nos./Kgs | Invoice No. */}
        <div className="row3">
          <div>
            <label>PO Qty</label>
            <NumericInput allowDecimal={false} min="0" placeholder="0"
              value={entry.po_qty}
              onChange={e => setField("po_qty", e.target.value)} />
          </div>
          <div>
            <label>Nos./Kgs</label>
            <input type="text" placeholder="e.g. nos / kgs"
              value={entry.nos_kgs}
              onChange={e => setField("nos_kgs", e.target.value)} />
          </div>
          <div>
            <label>Invoice No.</label>
            <input type="text" placeholder="e.g. INV-001"
              value={entry.invoice_no}
              onChange={e => setField("invoice_no", e.target.value)} />
          </div>
        </div>
      </div>

      <button className="btn btn-primary" type="button"
        disabled={submitting || !entry.item_description.trim()}
        onClick={handleSave}>
        {submitting ? "Saving..." : "Save PRN Entry"}
      </button>

      {/* -- History table -- */}
      <div className="card" style={{ marginTop: 16 }}>
        <div className="helper-row" style={{ marginBottom: 10, flexWrap: "wrap", gap: 8 }}>
          <h3 style={{ margin: 0 }}>PRN History</h3>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {/* Search */}
            <input type="text" placeholder="Search item / supplier / PO..."
              value={search}
              onChange={e => setSearch(e.target.value)}
              style={{ padding: "6px 10px", fontSize: 12,
                border: "1px solid var(--line)", borderRadius: 6, width: 220 }} />
            {/* Bifurcation filter */}
            <select value={filterBif}
              onChange={e => setFilterBif(e.target.value)}
              style={{ padding: "6px 10px", fontSize: 12,
                border: "1px solid var(--line)", borderRadius: 6 }}>
              <option value="ALL">All Bifurcations</option>
              {BIFURCATION_OPTIONS.map(b => <option key={b} value={b}>{b}</option>)}
            </select>
          </div>
        </div>

        {histLoading
          ? <div className="empty">Loading...</div>
          : filtered.length === 0
            ? <div className="empty">No PRN entries found.</div>
            : (
              <div style={{ overflowX: "auto" }}>
                <table className="dash" style={{ minWidth: 1200 }}>
                  <thead>
                    <tr>
                      <th style={{ whiteSpace: "nowrap" }}>PRN Date</th>
                      <th>Item Description</th>
                      <th>Bifurcation</th>
                      <th style={{ textAlign: "right" }}>Requirements</th>
                      <th style={{ textAlign: "right" }}>Qty</th>
                      <th style={{ textAlign: "right" }}>Current Stock</th>
                      <th>Plant</th>
                      <th>Remark</th>
                      <th>Supplier Name</th>
                      <th>PO No.</th>
                      <th style={{ whiteSpace: "nowrap" }}>PO Date</th>
                      <th style={{ textAlign: "right" }}>PO Qty</th>
                      <th>Nos./Kgs</th>
                      <th>Invoice No.</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.map(row => (
                      <tr key={row.id}>
                        <td style={{ whiteSpace: "nowrap" }}>{fmtDate(row.prn_date)}</td>
                        <td style={{ fontSize: 12, maxWidth: 180, whiteSpace: "normal",
                          fontWeight: 600 }}>
                          {nilText(row.item_description)}
                        </td>
                        <td style={{ fontSize: 12 }}>{nilText(row.bifurcation)}</td>
                        <td style={{ textAlign: "right", fontSize: 12 }}>
                          {row.requirements || "N/A"}
                        </td>
                        <td style={{ textAlign: "right", fontSize: 12 }}>
                          {row.qty || "N/A"}
                        </td>
                        <td style={{ textAlign: "right", fontSize: 12 }}>
                          {row.current_stock || "N/A"}
                        </td>
                        <td style={{ fontSize: 12 }}>{nilText(row.plant)}</td>
                        <td style={{ fontSize: 12, color: "var(--clay)" }}>
                          {nilText(row.remark)}
                        </td>
                        <td style={{ fontSize: 12, maxWidth: 140, whiteSpace: "normal" }}>
                          {nilText(row.supplier_name)}
                        </td>
                        <td style={{ fontSize: 12, fontWeight: 600 }}>
                          {nilText(row.po_no)}
                        </td>
                        <td style={{ whiteSpace: "nowrap", fontSize: 12 }}>
                          {row.po_date ? fmtDate(row.po_date) : "N/A"}
                        </td>
                        <td style={{ textAlign: "right", fontSize: 12 }}>
                          {row.po_qty || "N/A"}
                        </td>
                        <td style={{ fontSize: 12 }}>{nilText(row.nos_kgs)}</td>
                        <td style={{ fontSize: 12 }}>{nilText(row.invoice_no)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
        }
      </div>
    </>
  );
}

// =============================================================================
// TAB 6 -- DISPATCH
// =============================================================================
function DispatchSection() {
 const { user } = useAuth();
 const { showToast } = useToast();
 const supabase = createClient();

 const [items, setItems]          = useState<StoresStockItem[]>([]);
 const [loading, setLoading]        = useState(true);
 const [selectedItemId, setSelectedItemId] = useState("");
 const [bags, setBags]           = useState("");
 const [kgPerBag, setKgPerBag]       = useState("25");
 const [dispatchDate, setDispatchDate]   = useState(today());
 const [vehicleNo, setVehicleNo]      = useState("");
 const [partyName, setPartyName]      = useState("");
 const [remark, setRemark]         = useState("");
 const [submitting, setSubmitting]     = useState(false);
 const [recent, setRecent]         = useState<(StoresStockLedger & { item_name?: string })[]>([]);

 const loadItems = useCallback(async () => {
  setLoading(true);
  const { data } = await supabase.from("stores_stock_items").select("*")
   .eq("is_active", true).eq("category", "finished_good").order("item_name");
  setItems((data ?? []) as StoresStockItem[]);
  setLoading(false);
 }, [supabase]);

 const loadRecent = useCallback(async () => {
  const { data } = await supabase.from("stores_stock_ledger")
   .select("*, stores_stock_items(item_name)")
   .eq("transaction_source", "dispatch")
   .order("created_at", { ascending: false }).limit(20);
  if (data) setRecent(data.map((r: Record<string, unknown>) => ({
   ...r,
   item_name: (r.stores_stock_items as { item_name: string } | null)?.item_name,
  })) as (StoresStockLedger & { item_name?: string })[]);
 }, [supabase]);

 useEffect(() => { loadItems(); loadRecent(); }, [loadItems, loadRecent]);

 const selectedItem = items.find(i => i.id === selectedItemId);
 const bagsNum = Number(bags);
 const kgNum  = Number(kgPerBag);
 const totalKg = Number.isFinite(bagsNum) && Number.isFinite(kgNum) && bagsNum > 0 && kgNum > 0
  ? bagsNum * kgNum : null;

 const handleDispatch = async () => {
  if (!selectedItemId || !bags.trim() || !user || totalKg == null || submitting) {
   showToast("Select item, enter bags and kg per bag.", true); return;
  }
  setSubmitting(true);
  try {
   // Live stock = sum of all genuine movement rows for this FG item.
   const prevBal = await fetchCurrentStock(supabase, selectedItemId);
   const newBal = prevBal - totalKg;
   if (newBal < 0) {
    showToast(
     "Insufficient stock: available " + prevBal.toFixed(2) +
     " kg, dispatch is " + totalKg + " kg.", true);
    return;
   }
   const parts = [
    partyName.trim() ? "Party: " + partyName.trim() : "",
    vehicleNo.trim() ? "Vehicle: " + vehicleNo.trim() : "",
    bagsNum + " bags x " + kgNum + " kg",
    remark.trim(),
   ].filter(Boolean);
   const { error } = await supabase.from("stores_stock_ledger").insert({
    item_id: selectedItemId,
    factory_id: selectedItem?.factory_id ?? null,
    transaction_date: dispatchDate,
    transaction_source: "dispatch",
    qty_received: 0, qty_issued: 0,
    dispatch_qty: totalKg,
    closing_balance: newBal,
    reference_type: "dispatch",
    remark: parts.join(" | ") || null,
    entered_by: user.id,
   });
   if (error) { showToast("Save failed: " + error.message, true); return; }

   const nowISO = new Date().toISOString();
   const { subject, html } = buildDispatchEmail({
    transactionDate: dispatchDate, itemName: selectedItem?.item_name ?? "Item",
    bags: bagsNum, kgPerBag: kgNum, dispatchQtyKg: totalKg, closingBalance: newBal,
    vehicleNo: vehicleNo.trim() || null, partyName: partyName.trim() || null,
    remark: remark.trim() || null, submittedByName: "Stores", submittedAt: nowISO,
   });
   void notifyEvent({
    eventType: "stores_dispatch", subject, html, factoryId: selectedItem?.factory_id ?? undefined,
    sheetData: {
     type: "append", target: "stores", tab: "Dispatch",
     values: [
      dispatchDate, selectedItem?.item_name ?? "Item", bagsNum, kgNum, totalKg,
      newBal, vehicleNo.trim() || null, partyName.trim() || null,
      remark.trim() || null, "Stores", nowISO,
     ],
    },
   });

   showToast(
    "Dispatch recorded -- " + (selectedItem?.item_name ?? "") +
    " " + bagsNum + " bags (" + totalKg + " kg). Balance: " + newBal.toFixed(2) + " kg"
  );
   setSelectedItemId(""); setBags(""); setVehicleNo(""); setPartyName(""); setRemark("");
   loadRecent(); loadItems();
  } catch (e: unknown) {
   showToast("Error: " + (e instanceof Error ? e.message : String), true);
  } finally { setSubmitting(false); }
 };

 return (
  <>
   <div className="card">
    <h3>Record FG Dispatch</h3>
    <label>Finished Good Item *</label>
    {loading
     ? <div className="field-hint">Loading...</div>
     : (
      <select value={selectedItemId} onChange={e => setSelectedItemId(e.target.value)}>
       <option value="">-- Select item --</option>
       {items.map(item => (
        <option key={item.id} value={item.id}>
         {item.item_name} ({item.item_code})
        </option>
      ))}
      </select>
    )
    }
    <div className="row3">
     <div>
      <label>Bags *</label>
      <NumericInput allowDecimal={false} min="1" placeholder="0"
       value={bags} onChange={e => setBags(e.target.value)} />
     </div>
     <div>
      <label>Kg / Bag</label>
      <NumericInput allowDecimal={true} min="0.1" placeholder="25"
       value={kgPerBag} onChange={e => setKgPerBag(e.target.value)} />
     </div>
     <div>
      <label>Total Kg</label>
      <input type="text" disabled
       value={totalKg != null ? totalKg.toFixed(2) : "N/A"} />
     </div>
    </div>
    <div className="row2">
     <div>
      <label>Dispatch Date</label>
      <DateField value={dispatchDate}
       onChange={setDispatchDate} />
     </div>
     <div>
      <label>Vehicle No.</label>
      <input type="text" placeholder="MH04 AB 1234"
       value={vehicleNo} onChange={e => setVehicleNo(e.target.value)} />
     </div>
    </div>
    <label>Party Name</label>
    <input type="text" placeholder="Bridgestone India, MRF..."
     value={partyName} onChange={e => setPartyName(e.target.value)} />
    <label>Remark</label>
    <input type="text" placeholder="Additional note..."
     value={remark} onChange={e => setRemark(e.target.value)} />
   </div>
   <button className="btn btn-primary" type="button"
    disabled={submitting || !selectedItemId || totalKg == null}
    onClick={handleDispatch}>
    {submitting ? "Saving..." : "Record Dispatch"}
   </button>
   {recent.length > 0 && (
    <div className="card" style={{ marginTop: 14 }}>
     <h3>Recent Dispatches (Last 20)</h3>
     <div style={{ overflowX: "auto" }}>
      <table className="dash" style={{ minWidth: 420 }}>
       <thead>
        <tr>
         <th>Date</th>
         <th>Item</th>
         <th style={{ textAlign: "right" }}>Dispatch (kg)</th>
         <th style={{ textAlign: "right" }}>Balance</th>
        </tr>
       </thead>
       <tbody>
        {recent.map(row => (
         <tr key={row.id}>
          <td>{fmtDate(row.transaction_date)}</td>
          <td style={{ fontSize: 12 }}>
           {row.item_name ?? row.item_id.slice(0,8)}
          </td>
          <td style={{ textAlign: "right", color: "var(--clay)" }}>
           {fmt(row.dispatch_qty)}
          </td>
          <td style={{ textAlign: "right", fontWeight: 700 }}>
           {fmt(row.closing_balance)}
          </td>
         </tr>
       ))}
       </tbody>
      </table>
     </div>
    </div>
  )}
  </>
);
}

