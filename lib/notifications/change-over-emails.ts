// =============================================================================
// Email formatters - Pulveriser change-over register (migration 117).
// Pure functions: { subject, html } for notifyEvent(). Sent to automation@ by
// the existing /api/notify -> sendEmail path.
// =============================================================================

import { emailWrap, table, fmtDate, fmtTs } from "@/lib/notifications/pulveriser-emails";
import type { ChangeOver } from "@/lib/pulveriser/change-over";

export type ChangeOverEmailEvent =
  | "change_over_submitted"
  | "change_over_approved"
  | "change_over_rejected";

export interface ChangeOverEmailArgs {
  co:           ChangeOver;
  jobNumber:    string | null;
  operatorName: string | null;
  verifiedName: string | null;
}

function esc(s: string | null | undefined): string {
  return (s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function buildChangeOverEmail(
  event: ChangeOverEmailEvent,
  d: ChangeOverEmailArgs,
): { subject: string; html: string } {
  const co = d.co;
  const route = `${esc(co.previous_code) || "-"} -> ${esc(co.next_code) || "-"}`;
  const title =
    event === "change_over_submitted" ? (co.not_required ? "Change over not required" : "Change over submitted")
    : event === "change_over_approved" ? "Change over approved"
    : "Change over rejected";
  const subject = `[JSCI A-20/1] ${title} - ${co.machine_number} ${route} (Job ${d.jobNumber ?? "-"})`;

  const rows: [string, string][] = [
    ["Sr. No.",       `${co.seq_no} (${esc(co.shift) || "-"} shift)`],
    ["Date",          fmtDate(co.change_date)],
    ["Machine",       co.machine_number],
    ["Job Number",    esc(d.jobNumber) || "-"],
    ["Change over",   route],
  ];
  if (co.not_required) {
    rows.push(["Not required - reason", esc(co.not_required_reason) || "-"]);
  } else {
    rows.push(
      ["Time",          co.changeover_time ? co.changeover_time.slice(0, 5) : "-"],
      ["Test bags",     `${co.bags_count} x ${co.bag_weight_kg} kg = ${co.total_kg} kg`],
      ["Bag numbers",   esc(co.bag_numbers) || "-"],
    );
  }
  rows.push(["Operator", esc(d.operatorName) || "-"]);
  if (event !== "change_over_submitted") {
    rows.push(
      ["Stores counted", co.stores_counted != null ? `${co.stores_counted} bags` : "-"],
      ["Stores remark",  esc(co.stores_remark) || "-"],
      ["Verified by",    esc(d.verifiedName) || "-"],
      ["Verified at",    fmtTs(co.verified_at)],
    );
  }

  const intro =
    event === "change_over_submitted"
      ? (co.not_required
          ? "The operator marked this job card as not needing a change over."
          : "The operator submitted a change over. Stores must count the test bags and approve or reject.")
      : event === "change_over_approved"
        ? "Stores verified the test bags and approved this change over."
        : "Stores rejected this change over. The operator must correct and resubmit.";

  const html = emailWrap(
    title,
    `<p style="margin:0 0 16px;color:#555;font-size:14px">${intro}</p>${table(rows)}`,
  );
  return { subject, html };
}
