// =============================================================================
// Pulveriser change-over register (migration 117) - shared types + helpers.
// Client-safe. Used by the Operator page, the Stores tab and the report.
// =============================================================================

import { notifyEvent } from "@/lib/notifications/notify-client";
import {
  buildChangeOverEmail,
  type ChangeOverEmailEvent,
} from "@/lib/notifications/change-over-emails";

export type ChangeOverStatus = "pending_verification" | "approved" | "rejected";

export interface ChangeOver {
  id: string;
  factory_id: string;
  job_card_id: string;
  seq_no: number;
  change_date: string;            // ISO date
  shift: string | null;
  machine_number: "M1" | "M2";
  previous_code: string | null;   // 'STOP' or a party code
  next_code: string | null;
  changeover_time: string | null; // HH:MM:SS
  bags_count: number;
  bag_weight_kg: number;
  total_kg: number;
  bag_numbers: string | null;
  operator_by: string | null;
  operator_at: string;
  status: ChangeOverStatus;
  verified_by: string | null;
  verified_at: string | null;
  stores_counted: number | null;
  stores_remark: string | null;
  not_required: boolean;
  not_required_reason: string | null;
  created_at: string;
  updated_at: string;
}

export const CHANGE_OVER_STOP = "STOP";
export const CHANGE_OVER_OTHER = "__other__";
export const CHANGE_OVER_DEFAULT_BAGS = 4;
export const CHANGE_OVER_DEFAULT_WEIGHT_KG = 25;

/** "HH:MM" for a time input from a Postgres time ("HH:MM:SS"). */
export function timeToInput(t: string | null | undefined): string {
  return t ? t.slice(0, 5) : "";
}

/** Current local time as "HH:MM". */
export function nowHHMM(): string {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

export function changeOverTotalKg(bags: string | number, weight: string | number): number | null {
  const b = Number(bags);
  const w = Number(weight);
  if (!Number.isFinite(b) || !Number.isFinite(w) || b < 0 || w < 0) return null;
  return Math.round(b * w * 100) / 100;
}

/**
 * Fire the email + Sheets row (+ WhatsApp to Stores when submitted) for one
 * change-over event. Re-reads the persisted row so the email / sheet always
 * show what the database holds (server-side total_kg, seq_no, verified_*).
 * Call exactly once per event, after the DB write succeeded.
 */
export async function notifyChangeOver(
  supabase: import("@supabase/supabase-js").SupabaseClient,
  event: ChangeOverEmailEvent,
  changeOverId: string,
): Promise<void> {
  const { data } = await supabase
    .from("pulveriser_change_overs")
    .select("*")
    .eq("id", changeOverId)
    .single();
  if (!data) return;
  const co = data as ChangeOver;

  const [{ data: card }, { data: people }] = await Promise.all([
    supabase.from("pulveriser_job_cards").select("job_number").eq("id", co.job_card_id).maybeSingle(),
    supabase.from("profiles").select("id, full_name").in(
      "id", [co.operator_by, co.verified_by].filter((x): x is string => !!x),
    ),
  ]);
  const jobNumber = (card as { job_number: string | null } | null)?.job_number ?? null;
  const nameOf = (id: string | null) =>
    id ? ((people ?? []) as { id: string; full_name: string | null }[]).find(p => p.id === id)?.full_name ?? null : null;
  const operatorName = nameOf(co.operator_by);
  const verifiedName = nameOf(co.verified_by);

  const { subject, html } = buildChangeOverEmail(event, { co, jobNumber, operatorName, verifiedName });
  void notifyEvent({
    eventType:   event,
    subject,
    html,
    factoryId:   co.factory_id,
    referenceId: co.id,
    sheetData: {
      type: "change_over",
      row: {
        id:                  co.id,
        seq_no:              co.seq_no,
        change_date:         co.change_date,
        shift:               co.shift,
        machine_number:      co.machine_number,
        job_number:          jobNumber,
        previous_code:       co.previous_code,
        next_code:           co.next_code,
        changeover_time:     timeToInput(co.changeover_time) || null,
        bags_count:          co.bags_count,
        bag_weight_kg:       co.bag_weight_kg,
        total_kg:            co.total_kg,
        bag_numbers:         co.bag_numbers,
        not_required:        co.not_required,
        not_required_reason: co.not_required_reason,
        operator_name:       operatorName,
        operator_at:         co.operator_at,
        status:              co.not_required ? "not_required" : co.status,
        stores_counted:      co.stores_counted,
        stores_remark:       co.stores_remark,
        verified_name:       verifiedName,
        verified_at:         co.verified_at,
        factory_id:          co.factory_id,
      },
    },
  });
}
