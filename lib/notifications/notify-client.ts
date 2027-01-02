// =============================================================================
// Client-side notification helper
//
// Call this from any "use client" page after a successful DB write.
// Fire-and-forget — never throws, never blocks the UI.
//
// Usage:
//   void notifyEvent({
//     eventType:   "pulveriser_production",
//     subject:     "[JSCI A-20/1] Job Card #JB-0451 — Production stage complete",
//     html:        buildProductionEmail({ ... }),
//     factoryId:   activeFactory.id,
//     referenceId: cardId,
//     sheetData:   { type: "job_card", row: { job_number: "JB-0451", ... } },
//   });
// =============================================================================

import type { JobCardSheetRow, ChangeOverSheetRow, SheetTarget } from "@/lib/notifications/sheets-sync";

/** Payload sent to /api/notify for the Google Sheets sync side-channel. */
export type SheetSyncPayload =
  | { type: "job_card"; row: JobCardSheetRow }
  | { type: "change_over"; row: ChangeOverSheetRow }
  | { type: "append"; target: SheetTarget; tab: string; values: (string | number | boolean | null)[] };

export interface NotifyEventArgs {
  eventType:    string;
  /** Omit subject+html for a sheet-only call (no email sent). */
  subject?:     string;
  html?:        string;
  factoryId?:   string;
  referenceId?: string;
  recipients?:  string[];
  /** Optional — push a row to the master Google Sheet at the same time. */
  sheetData?:   SheetSyncPayload;
}

/**
 * POST to /api/notify (fire-and-forget).
 * Safe to `void`. Never throws.
 */
export async function notifyEvent(args: NotifyEventArgs): Promise<void> {
  try {
    await fetch("/api/notify", {
      method:    "POST",
      headers:   { "Content-Type": "application/json" },
      body:      JSON.stringify(args),
      keepalive: true,   // survives page navigation
    });
  } catch (err) {
    // Network failure — swallow. The notification_log won't have an entry for
    // this but the UI and DB write are unaffected.
    console.error("[notify-client] fetch failed:", err);
  }
}

/**
 * Tell the server an A-20 job card just changed stage (fire-and-forget).
 * The server reads the saved card and sends the email + WhatsApp for its
 * current status; drafts and in-progress saves are ignored there.
 */
export async function notifyJobCardStage(jobCardId: string | null | undefined): Promise<void> {
  if (!jobCardId) return;
  try {
    await fetch("/api/job-card/notify", {
      method:    "POST",
      headers:   { "Content-Type": "application/json" },
      body:      JSON.stringify({ jobCardId }),
      keepalive: true,
    });
  } catch (err) {
    console.error("[notify-client] job card notify failed:", err);
  }
}
