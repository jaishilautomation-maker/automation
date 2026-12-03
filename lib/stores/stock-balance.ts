// =============================================================================
// Stores stock balance helpers -- A-20/1 Stores section
//
// WHY THIS EXISTS:
//   The stores_stock_ledger table stores TWO kinds of rows:
//
//   1. Genuine per-item stock movements (received qty, issued qty, dispatch
//      qty) that must update the item's running balance.
//
//   2. "Sheet logbook" rows -- audit records for the DPR sheets (Received
//      book, Supplied book, Daily Production, Daily Dispatch, Packing
//      Material, Finished Goods, Ball Mill, Batch Wise, Oil Consumption,
//      PRN). These rows are anchored to an arbitrary stock item (the first
//      active row), carry sheet-specific numbers, and previously carried
//      closing_balance values that had NOTHING to do with the anchor item
//      (0, tank quantities, bag counts...).
//
//   The old logic read "previous balance" from the single latest row of the
//   item ordered by created_at. Whenever that latest row was a logbook /
//   sheet row (very common, because every Received / Supplied save inserts
//   its logbook row BEFORE its stock row), the previous balance was read as
//   0 or as an unrelated number, so the new closing balance REPLACED the
//   previous stock instead of adding to it.
//
//   Fix: compute the current stock of an item as the SUM of net quantities
//   over genuine movement rows only. The sum is order-independent, always
//   reflects every earlier transaction, and cannot be poisoned by logbook
//   rows. Stored per-row closing_balance remains as a display value; the
//   authoritative balance is the sum.
// =============================================================================

import type { SupabaseClient } from "@supabase/supabase-js";

export interface LedgerMovementRow {
  reference_type: string | null;
  transaction_source: string | null;
  qty_received: number | null;
  qty_issued: number | null;
  dispatch_qty: number | null;
}

/**
 * Reference types whose rows are ALWAYS genuine per-item stock movements:
 *  - opening:            seeded opening balance (qty_received = opening qty)
 *  - stock_add /         Stock Ledger tab manual add / deduct
 *    stock_deduct
 *  - slip:               Material Issue Slip (issue)
 *  - oil_issue:          oil issued from a pulveriser job card
 *  - production_fg:      QC-approved FG production receipt (lab page)
 *  - job_card:           trigger-inserted auto rows (production_fg /
 *                        production_rm_oil / production_rm_sul)
 *  - dispatch:           FG dispatch
 */
export const STOCK_MOVEMENT_REFERENCE_TYPES: readonly string[] = [
  "opening",
  "stock_add",
  "stock_deduct",
  "slip",
  "oil_issue",
  "production_fg",
  "job_card",
  "dispatch",
];

/** Sheet logbook types -- never count towards an item's stock balance. */
const SHEET_LOGBOOK_REFERENCE_TYPES = new Set([
  "daily_prod",
  "daily_dispatch",
  "pm_entry",
  "fg_entry",
  "ball_mill_entry",
  "batch_wise_entry",
  "oil_consumption_entry",
  "prn_entry",
  // received_entry / supplied_entry rows with all-zero qtys are logbook
  // audit copies; the same reference type is also used for the real
  // movement rows (qty > 0), so they are handled by isStockMovementRow().
]);

function num(v: number | null | undefined): number {
  return typeof v === "number" && Number.isFinite(v) ? v : 0;
}

/**
 * True when the ledger row is a genuine stock movement for the item it is
 * attached to (i.e. its qty columns actually change that item's balance).
 */
export function isStockMovementRow(row: LedgerMovementRow): boolean {
  const rt = row.reference_type ?? "";
  if (STOCK_MOVEMENT_REFERENCE_TYPES.includes(rt)) return true;
  if (SHEET_LOGBOOK_REFERENCE_TYPES.has(rt)) return false;
  if (rt === "received_entry" || rt === "supplied_entry") {
    return (
      num(row.qty_received) > 0 ||
      num(row.qty_issued) > 0 ||
      num(row.dispatch_qty) > 0
    );
  }
  // Unknown reference type: only trust it when it carries a quantity.
  return (
    num(row.qty_received) > 0 ||
    num(row.qty_issued) > 0 ||
    num(row.dispatch_qty) > 0
  );
}

/** Net effect of a movement row on the item's balance. */
export function rowNetMovement(row: LedgerMovementRow): number {
  return (
    num(row.qty_received) - num(row.qty_issued) - num(row.dispatch_qty)
  );
}

/** Current stock = opening + sum of all genuine movements. */
export function stockBalanceFromRows(rows: LedgerMovementRow[]): number {
  let total = 0;
  for (const row of rows) {
    if (isStockMovementRow(row)) total += rowNetMovement(row);
  }
  return total;
}

/**
 * Fetch an item's current available stock straight from the ledger.
 *
 * Runs two targeted queries so the (potentially thousands of) zero-qty
 * logbook rows are never fetched, and the result is immune to stale or
 * poisoned stored closing_balance values.
 */
export async function fetchCurrentStock(
  supabase: SupabaseClient,
  itemId: string
): Promise<number> {
  const [movements, entryRows] = await Promise.all([
    supabase
      .from("stores_stock_ledger")
      .select(
        "reference_type, transaction_source, qty_received, qty_issued, dispatch_qty"
      )
      .eq("item_id", itemId)
      .in("reference_type", [...STOCK_MOVEMENT_REFERENCE_TYPES])
      .limit(2000),
    supabase
      .from("stores_stock_ledger")
      .select("reference_type, transaction_source, qty_received, qty_issued, dispatch_qty")
      .eq("item_id", itemId)
      .in("reference_type", ["received_entry", "supplied_entry"])
      .or("qty_received.gt.0,qty_issued.gt.0,dispatch_qty.gt.0")
      .limit(2000),
  ]);
  const rows: LedgerMovementRow[] = [
    ...((movements.data ?? []) as LedgerMovementRow[]),
    ...((entryRows.data ?? []) as LedgerMovementRow[]),
  ];
  return stockBalanceFromRows(rows);
}

/**
 * Running balance per row for chronological display.
 * `rows` must be sorted ascending (oldest first) by created_at.
 * Returns a map row id -> balance AFTER that row. Non-movement rows
 * carry the previous movement's balance forward.
 */
export function computeRunningBalances(
  rows: (LedgerMovementRow & { id: string })[]
): Map<string, number> {
  const out = new Map<string, number>();
  let running = 0;
  for (const row of rows) {
    if (isStockMovementRow(row)) running += rowNetMovement(row);
    out.set(row.id, running);
  }
  return out;
}
