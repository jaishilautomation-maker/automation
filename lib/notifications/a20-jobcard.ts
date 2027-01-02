// =============================================================================
// A-20 job card notifications: email + WhatsApp on every stage change.
//
// Called server-side after a job card save (from /api/job-card/notify, and
// directly from /api/job-card/phase-b after the chemist's calculation). It
// READS the persisted card, so what is sent always matches the database and
// the caller cannot spoof content. It never changes workflow state and never
// throws.
//
// Stage is derived from production_job_cards.status:
//
//   status                    who is told (WhatsApp)     email
//   ------------------------  -------------------------  ---------------------
//   phase_a_submitted /       chemist, lab_manager       operator -> chemist
//   phase_a_pending
//   phase_b_ready             operator (Hindi)           chemist calculated
//   rejected_limit_exceeded   operator (Hindi)           chemist calculated
//   phase_a_approved          operator (Hindi)           chemist approved A
//   phase_a_rejected          operator (Hindi)           chemist rejected A
//   submitted /               chemist, lab_manager       operator -> chemist
//   phase_b_pending
//   completed                 nobody                     chemist final approval
//   phase_b_rejected          operator (Hindi)           chemist rejected B
//   draft / phase_b_started   nobody                     none
//
// Email: automation@ + qcdombivli@ (+ the temporary CCs in send-email.ts). The
// lab_qc_ event prefix is what adds qcdombivli@ inside sendEmail.
// WhatsApp: the same Interakt templates A-20/1 uses (jobcard_action_required,
// jobcard_action_required_hi). Gated by WHATSAPP_NOTIFY_ENABLED and the
// optional allowlist, exactly like A-20/1.
// =============================================================================

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { sendEmail } from "@/lib/notifications/send-email";
import {
  handleRecipient, sanitizeVar, phoneKey, getAllowlist, getCcNumbers, isEnabled,
  type Recipient,
} from "@/lib/notifications/whatsapp-jobcard";

type NotifyRole = "chemist" | "lab_manager" | "operator";

interface Stage {
  label: string;          // email subject / heading
  chemistActed: boolean;  // true = the chemist made this change
  roles: NotifyRole[];    // WhatsApp recipients (empty = none)
  prevEn: string; thisEn: string;   // English template vars {{3}} {{4}}
  prevHi: string; thisHi: string;   // Hindi template vars   {{3}} {{4}}
  /** false = no email for this stage */
  email?: boolean;
}

const STAGES: Record<string, Stage> = {
  phase_a_submitted: {
    label: "Phase A submitted to chemist", chemistActed: false, roles: ["chemist", "lab_manager"],
    prevEn: "Operator Phase A", thisEn: "Chemist review", prevHi: "ऑपरेटर फेज़ A", thisHi: "केमिस्ट समीक्षा",
  },
  phase_a_pending: {
    label: "Phase A submitted to chemist", chemistActed: false, roles: ["chemist", "lab_manager"],
    prevEn: "Operator Phase A", thisEn: "Chemist review", prevHi: "ऑपरेटर फेज़ A", thisHi: "केमिस्ट समीक्षा",
  },
  phase_b_ready: {
    label: "Phase A reviewed, Phase B calculated", chemistActed: true, roles: ["operator"],
    prevEn: "Chemist review", thisEn: "Operator Phase B", prevHi: "केमिस्ट समीक्षा", thisHi: "ऑपरेटर फेज़ B",
  },
  rejected_limit_exceeded: {
    label: "Phase A reviewed, LIMIT EXCEEDED", chemistActed: true, roles: ["operator"],
    prevEn: "Chemist review", thisEn: "Operator remark", prevHi: "केमिस्ट समीक्षा", thisHi: "ऑपरेटर रिमार्क",
  },
  phase_a_approved: {
    label: "Phase A approved by chemist", chemistActed: true, roles: ["operator"],
    prevEn: "Chemist review", thisEn: "Operator Phase B", prevHi: "केमिस्ट समीक्षा", thisHi: "ऑपरेटर फेज़ B",
  },
  phase_a_rejected: {
    label: "Phase A rejected by chemist", chemistActed: true, roles: ["operator"],
    prevEn: "Chemist review", thisEn: "Operator Phase A correction", prevHi: "केमिस्ट समीक्षा", thisHi: "ऑपरेटर फेज़ A सुधार",
  },
  submitted: {
    label: "Phase B submitted to chemist", chemistActed: false, roles: ["chemist", "lab_manager"],
    prevEn: "Operator Phase B", thisEn: "Chemist final", prevHi: "ऑपरेटर फेज़ B", thisHi: "केमिस्ट अंतिम",
  },
  phase_b_pending: {
    label: "Phase B submitted to chemist", chemistActed: false, roles: ["chemist", "lab_manager"],
    prevEn: "Operator Phase B", thisEn: "Chemist final", prevHi: "ऑपरेटर फेज़ B", thisHi: "केमिस्ट अंतिम",
  },
  completed: {
    label: "Final approval by chemist", chemistActed: true, roles: [],
    prevEn: "Chemist final", thisEn: "Completed", prevHi: "केमिस्ट अंतिम", thisHi: "पूर्ण",
  },
  phase_b_rejected: {
    label: "Phase B rejected by chemist", chemistActed: true, roles: ["operator"],
    prevEn: "Chemist final", thisEn: "Operator Phase B correction", prevHi: "केमिस्ट अंतिम", thisHi: "ऑपरेटर फेज़ B सुधार",
  },
};

interface CardRow {
  id: string;
  factory_id: string;
  product_id: string;
  lot_no: string;
  job_date: string | null;
  batch_size_kg: number | null;
  status: string;
  updated_at: string | null;
  operator_name: string | null;
  collected_slurry_phase_a_kg: number | null;
  collected_slurry_phase_b_kg: number | null;
  qc_sulphur_content: string | null;
  chemist_remarks_phase_a: string | null;
  chemist_remarks_phase_b: string | null;
  limit_remark: string | null;
  phase_a_conc_pct: number | null;
  applied_target_pct: number | null;
  phase_b_calc: {
    outputs?: {
      ingredients?: { name: string; isWater: boolean; qty: number | null }[];
      producedWeightKg?: number | null;
    } | null;
    limit?: { case: number; message: string } | null;
  } | null;
}

function admin(): SupabaseClient {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } },
  );
}

function esc(s: string | number | null | undefined): string {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function row(label: string, value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === "") return "";
  return `<tr><td style="padding:4px 12px 4px 0;color:#666">${esc(label)}</td><td style="padding:4px 0"><b>${esc(value)}</b></td></tr>`;
}

function buildEmailHtml(card: CardRow, product: string, stage: Stage): string {
  const out = card.phase_b_calc?.outputs;
  const ingredients = out?.ingredients ?? [];
  const calc = ingredients.length
    ? `<p style="margin:14px 0 4px"><b>Phase B quantities (calculated by chemist)</b></p>
       <table style="border-collapse:collapse;font-size:13px">
       ${ingredients.map(i =>
         `<tr><td style="padding:3px 16px 3px 0">${esc(i.name)}${i.isWater ? " (balance)" : ""}</td>` +
         `<td style="padding:3px 0;text-align:right"><b>${i.qty == null ? "-" : i.qty.toFixed(3)} kg</b></td></tr>`).join("")}
       </table>`
    : "";
  const limit = card.phase_b_calc?.limit
    ? `<p style="color:#b71c1c"><b>LIMIT EXCEEDED:</b> ${esc(card.phase_b_calc.limit.message)}</p>` : "";
  return `
  <div style="font-family:Arial,sans-serif;font-size:14px;color:#222">
    <h3 style="margin:0 0 8px">${esc(product)} - Lot ${esc(card.lot_no)}</h3>
    <p style="margin:0 0 10px">${esc(stage.label)}</p>
    <table style="border-collapse:collapse;font-size:13px">
      ${row("Product", product)}
      ${row("Lot no", card.lot_no)}
      ${row("Job date", card.job_date)}
      ${row("Batch size (kg)", card.batch_size_kg)}
      ${row("Operator", card.operator_name)}
      ${row("Phase A slurry collected (kg)", card.collected_slurry_phase_a_kg)}
      ${row("Sulphur / active content in Phase A (%)", card.phase_a_conc_pct ?? card.qc_sulphur_content)}
      ${row("Target (%)", card.applied_target_pct)}
      ${row("Phase B slurry collected (kg)", card.collected_slurry_phase_b_kg)}
      ${row("Chemist remarks (Phase A)", card.chemist_remarks_phase_a)}
      ${row("Chemist remarks (Phase B)", card.chemist_remarks_phase_b)}
      ${row("Operator limit remark", card.limit_remark)}
    </table>
    ${limit}
    ${calc}
    <p style="color:#888;font-size:12px;margin-top:16px">JSCI Dombivli A-20 - automatic notification.</p>
  </div>`;
}

/**
 * Send the email + WhatsApp for the card's CURRENT status. Safe to call more
 * than once for the same save: email and WhatsApp are both de-duplicated on
 * card id + status + updated_at.
 */
export async function notifyA20JobCardStage(jobCardId: string): Promise<void> {
  try {
    if (!jobCardId) return;
    const db = admin();

    const { data, error } = await db
      .from("production_job_cards")
      .select(
        "id, factory_id, product_id, lot_no, job_date, batch_size_kg, status, updated_at, operator_name, " +
        "collected_slurry_phase_a_kg, collected_slurry_phase_b_kg, qc_sulphur_content, " +
        "chemist_remarks_phase_a, chemist_remarks_phase_b, limit_remark, phase_a_conc_pct, " +
        "applied_target_pct, phase_b_calc",
      )
      .eq("id", jobCardId)
      .single();
    if (error || !data) {
      console.error("[a20-jobcard] card lookup failed:", error?.message);
      return;
    }
    const card = data as unknown as CardRow;
    const stage = STAGES[card.status];
    if (!stage) return; // draft / phase_b_started: nothing to tell anyone

    const { data: prod } = await db.from("products").select("name").eq("id", card.product_id).maybeSingle();
    const productName = (prod as { name?: string } | null)?.name ?? "Product";

    const eventKey = `${card.id}:${card.status}:${card.updated_at ?? ""}`;

    // ---- Email ------------------------------------------------------------
    if (stage.email !== false) {
      const { data: already } = await db
        .from("notification_log").select("id")
        .eq("reference_id", eventKey).eq("success", true).limit(1);
      if (!already || already.length === 0) {
        await sendEmail({
          // lab_qc_ prefix => sendEmail also delivers to qcdombivli@.
          eventType:   "lab_qc_a20_job_card",
          subject:     `[JSCI A-20] ${productName} - Lot ${card.lot_no}: ${stage.label}`,
          html:        buildEmailHtml(card, productName, stage),
          factoryId:   card.factory_id,
          referenceId: eventKey,
        });
      }
    }

    // ---- WhatsApp ---------------------------------------------------------
    if (stage.roles.length === 0) return;

    const actionTemplate   = process.env.INTERAKT_TEMPLATE_JOBCARD_ACTION    ?? "jobcard_action_required";
    const actionTemplateHi = process.env.INTERAKT_TEMPLATE_JOBCARD_ACTION_HI ?? "jobcard_action_required_hi";

    const jobVar = sanitizeVar(`Lot ${card.lot_no}`, 60);
    const prodVar = sanitizeVar(productName, 60);
    const english = {
      template: actionTemplate, templateLang: "en",
      bodyValues: [jobVar, prodVar, sanitizeVar(stage.prevEn, 40), sanitizeVar(stage.thisEn, 40)],
    };
    const hindi = {
      template: actionTemplateHi, templateLang: "hi",
      bodyValues: [jobVar, prodVar, sanitizeVar(stage.prevHi, 40), sanitizeVar(stage.thisHi, 40)],
    };

    const seen = new Set<string>();
    const recipients: Recipient[] = [];
    for (const role of stage.roles) {
      const { data: rs, error: rErr } = await db.rpc("fn_jobcard_notify_recipients", {
        p_factory_id: card.factory_id, p_role: role,
      });
      if (rErr) { console.error(`[a20-jobcard] recipients lookup failed (${role}):`, rErr.message); continue; }
      for (const r of (rs ?? []) as Recipient[]) {
        if (!r.user_id || seen.has(r.user_id)) continue;
        seen.add(r.user_id);
        recipients.push(r);
      }
    }

    // Supervisor CC numbers (same env as A-20/1): English copy of every stage.
    const rolePhones = new Set(recipients.map(r => phoneKey(r.phone_number ?? "")).filter(Boolean));
    const cc: Recipient[] = [];
    for (const ccPhone of getCcNumbers()) {
      const key = phoneKey(ccPhone);
      if (!key || rolePhones.has(key)) continue;
      const { data: profs } = await db.from("profiles").select("id, full_name, phone_number")
        .in("phone_number", Array.from(new Set([ccPhone, `+${key}`, key, key.slice(-10)])));
      const p = ((profs ?? []) as { id: string; full_name: string | null; phone_number: string | null }[])
        .find(x => x.phone_number && phoneKey(x.phone_number).slice(-10) === key.slice(-10));
      if (!p || seen.has(p.id)) continue;
      seen.add(p.id);
      cc.push({ user_id: p.id, full_name: p.full_name, phone_number: p.phone_number });
    }

    const enabled = isEnabled();
    const allowlist = getAllowlist();
    const toOperator = stage.roles.includes("operator");
    const base = {
      admin: db, enabled, allowlist, event: `a20_jobcard_${card.status}`, eventKey,
      jobCardId: card.id, factoryId: card.factory_id,
    };
    for (const r of recipients) {
      await handleRecipient({ ...base, ...(toOperator ? hindi : english), recipient: r });
    }
    for (const r of cc) {
      await handleRecipient({ ...base, ...english, recipient: r });
    }
  } catch (err) {
    console.error("[a20-jobcard] unexpected error:", err);
  }
}
