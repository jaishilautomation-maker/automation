"use client";

// =============================================================================
// ChangeOverSection - Operator job card, "Change Over" (migration 117).
//
// Digitises the paper "Change Over for Sulphur Powder (M1 and M2)" register.
// Prefilled + read-only: date, shift, machine, next code, operator.
// Prefilled + editable: previous code (last change-over on the same machine in
// the same date+shift, else STOP).
// Operator enters: time, bags count, bag weight, optional bag numbers.
// Or ticks "No change over needed" + reason.
//
// Tells the parent whether the QC-submit gate is satisfied (>= 1 row exists).
// Stores verification never blocks the operator.
// =============================================================================

import { useCallback, useEffect, useState } from "react";
import { createClient } from "@/lib/supabase-browser";
import { useAuth } from "@/lib/auth-context";
import { useToast } from "@/lib/toast-context";
import { useFieldAudit } from "@/lib/use-field-audit";
import NumericInput from "@/components/NumericInput";
import TimeField from "@/components/TimeField";
import type { PulveriserJobCard } from "@/lib/types";
import {
  CHANGE_OVER_STOP,
  CHANGE_OVER_OTHER,
  CHANGE_OVER_DEFAULT_BAGS,
  CHANGE_OVER_DEFAULT_WEIGHT_KG,
  changeOverTotalKg,
  nowHHMM,
  timeToInput,
  notifyChangeOver,
  type ChangeOver,
} from "@/lib/pulveriser/change-over";

interface Props {
  card: PulveriserJobCard;
  /** Party code of the earlier entry of the same job on this machine (the product that ran just before). */
  previousEntryCode?: string | null;
  /** Party codes for the "previous code" dropdown. */
  partyCodes: string[];
  /** true once at least one change-over (or a "not needed") exists for this card. */
  onGateChange: (satisfied: boolean) => void;
}

function fmtDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const [y, m, d] = iso.split("-");
  return y && m && d ? `${d}/${m}/${y}` : iso;
}

const STATUS_STYLE = {
  pending_verification: { label: "Pending (Stores check)", color: "var(--warn)", bg: "var(--warn-soft)" },
  approved:             { label: "Approved ✓",             color: "var(--ok)",   bg: "var(--ok-soft)" },
  rejected:             { label: "Rejected ✗",             color: "#b3261e",     bg: "#fdecea" },
} as const;

export default function ChangeOverSection({ card, partyCodes, previousEntryCode, onGateChange }: Props) {
  const { user, profile } = useAuth();
  const { showToast } = useToast();
  const supabase = createClient();
  const audit = useFieldAudit();

  const [rows, setRows]             = useState<ChangeOver[]>([]);
  const [loading, setLoading]       = useState(true);
  const [formOpen, setFormOpen]     = useState(false);
  const [editId, setEditId]         = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [prevSel, setPrevSel]       = useState(CHANGE_OVER_STOP);
  const [prevOther, setPrevOther]   = useState("");
  const [time, setTime]             = useState("");
  const [bags, setBags]             = useState(String(CHANGE_OVER_DEFAULT_BAGS));
  const [weight, setWeight]         = useState(String(CHANGE_OVER_DEFAULT_WEIGHT_KG));
  const [bagNumbers, setBagNumbers] = useState("");
  const [notReq, setNotReq]         = useState(false);
  const [reason, setReason]         = useState("");

  const changeDate = card.job_date ?? new Date().toISOString().slice(0, 10);
  const total = changeOverTotalKg(bags, weight);

  const applyPrev = useCallback((code: string) => {
    if (code === CHANGE_OVER_STOP || partyCodes.includes(code)) {
      setPrevSel(code); setPrevOther("");
    } else {
      setPrevSel(CHANGE_OVER_OTHER); setPrevOther(code);
    }
  }, [partyCodes]);

  /** Previous code = next_code of the latest change-over on this machine, same date + shift. */
  const derivePrevious = useCallback(async (): Promise<string> => {
    // The product that ran just before on this machine in the same job.
    if (previousEntryCode && previousEntryCode.trim()) return previousEntryCode.trim();
    let q = supabase
      .from("pulveriser_change_overs")
      .select("next_code")
      .eq("factory_id", card.factory_id)
      .eq("machine_number", card.machine_number ?? "")
      .eq("change_date", changeDate)
      .neq("job_card_id", card.id)
      .order("operator_at", { ascending: false })
      .limit(1);
    q = card.shift ? q.eq("shift", card.shift) : q.is("shift", null);
    const { data } = await q;
    const code = (data as { next_code: string | null }[] | null)?.[0]?.next_code;
    return code && code.trim() ? code : CHANGE_OVER_STOP;
  }, [supabase, card.factory_id, card.machine_number, card.id, card.shift, changeDate, previousEntryCode]);

  const resetFormToDefaults = useCallback(async () => {
    setEditId(null);
    setTime(nowHHMM());
    setBags(String(CHANGE_OVER_DEFAULT_BAGS));
    setWeight(String(CHANGE_OVER_DEFAULT_WEIGHT_KG));
    setBagNumbers(""); setNotReq(false); setReason("");
    audit.reset();
    applyPrev(await derivePrevious());
  }, [applyPrev, derivePrevious, audit]);

  const load = useCallback(async () => {
    setLoading(true);
    const { data, error } = await supabase
      .from("pulveriser_change_overs")
      .select("*")
      .eq("job_card_id", card.id)
      .order("created_at");
    if (error) { showToast("Change over लोड नहीं हो सका: " + error.message, true); setLoading(false); return; }
    const list = (data ?? []) as ChangeOver[];
    setRows(list);
    onGateChange(list.length > 0);
    if (list.length === 0) { setFormOpen(true); await resetFormToDefaults(); }
    else setFormOpen(false);
    setLoading(false);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [supabase, card.id]);

  useEffect(() => { load(); }, [load]);

  const openEdit = (r: ChangeOver) => {
    audit.reset();
    setEditId(r.id);
    applyPrev(r.previous_code ?? CHANGE_OVER_STOP);
    setTime(timeToInput(r.changeover_time) || nowHHMM());
    setBags(String(r.bags_count));
    setWeight(String(r.bag_weight_kg));
    setBagNumbers(r.bag_numbers ?? "");
    setNotReq(r.not_required);
    setReason(r.not_required_reason ?? "");
    setFormOpen(true);
  };

  const openNew = async () => { await resetFormToDefaults(); setFormOpen(true); };

  const previousCode = prevSel === CHANGE_OVER_OTHER ? prevOther.trim() : prevSel;
  const canSubmit = notReq
    ? reason.trim() !== ""
    : time !== "" && previousCode !== "" && Number(bags) > 0 && Number(weight) > 0;

  const handleSubmit = async () => {
    if (submitting || !user || !canSubmit) return;
    setSubmitting(true);
    try {
      const body = {
        change_date:         changeDate,
        shift:               card.shift,
        machine_number:      card.machine_number,
        previous_code:       notReq ? (card.party_code ?? previousCode) : previousCode,
        next_code:           card.party_code,
        changeover_time:     notReq ? null : time,
        bags_count:          notReq ? CHANGE_OVER_DEFAULT_BAGS : Number(bags),
        bag_weight_kg:       notReq ? CHANGE_OVER_DEFAULT_WEIGHT_KG : Number(weight),
        bag_numbers:         notReq ? null : (bagNumbers.trim() || null),
        not_required:        notReq,
        not_required_reason: notReq ? reason.trim() : null,
        status:              "pending_verification",
      };
      let id = editId;
      if (editId) {
        const { data, error } = await supabase
          .from("pulveriser_change_overs").update(body).eq("id", editId).select("id");
        if (error) { showToast("सहेजा नहीं जा सका: " + error.message, true); return; }
        if (!data || data.length === 0) { showToast("सहेजना रोका गया — स्थिति जाँचें।", true); return; }
      } else {
        const { data, error } = await supabase
          .from("pulveriser_change_overs")
          .insert({ ...body, factory_id: card.factory_id, job_card_id: card.id, operator_by: user.id })
          .select("id")
          .single();
        if (error) { showToast("सहेजा नहीं जा सका: " + error.message, true); return; }
        id = (data as { id: string }).id;
      }
      if (!id) return;

      // Field-level audit (one batched insert), then the once-per-event notifications.
      audit.record("previous_code", body.previous_code);
      audit.record("changeover_time", body.changeover_time);
      audit.record("bags_count", String(body.bags_count));
      audit.record("bag_weight_kg", String(body.bag_weight_kg));
      audit.record("bag_numbers", body.bag_numbers);
      audit.record("not_required", String(body.not_required));
      audit.record("not_required_reason", body.not_required_reason);
      await audit.flush(supabase, user.id, "change_over", id);
      void notifyChangeOver(supabase, "change_over_submitted", id);

      showToast(notReq ? "Change over ज़रूरी नहीं — दर्ज ✓" : "Change over भेजा गया ✓");
      await load();
    } catch (e: unknown) {
      showToast("सहेजा नहीं जा सका: " + (e instanceof Error ? e.message : String(e)), true);
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) return <div className="card"><h3>Change Over</h3><div className="empty">लोड हो रहा है…</div></div>;

  return (
    <div className="card" style={{ border: "2px solid var(--clay)" }}>
      <h3 style={{ marginTop: 0 }}>Change Over (चेंज ओवर)</h3>

      {/* Existing change-overs with Stores outcome */}
      {rows.map(r => {
        const st = STATUS_STYLE[r.status];
        return (
          <div key={r.id} style={{
            padding: "10px 12px", borderRadius: 8, marginBottom: 10,
            background: r.not_required ? "var(--panel)" : st.bg,
            border: `1px solid ${r.not_required ? "var(--line)" : st.color}`,
          }}>
            <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 700 }}>
              <span>Sr. {r.seq_no} · {r.previous_code ?? "—"} → {r.next_code ?? "—"}</span>
              <span style={{ color: r.not_required ? "var(--ink-soft)" : st.color }}>
                {r.not_required ? "ज़रूरी नहीं" : st.label}
              </span>
            </div>
            {r.not_required ? (
              <div style={{ fontSize: 12, marginTop: 4 }}>कारण: {r.not_required_reason}</div>
            ) : (
              <div style={{ fontSize: 12, marginTop: 4 }}>
                {timeToInput(r.changeover_time)} · {r.bags_count} × {r.bag_weight_kg} kg = {r.total_kg} kg
                {r.bag_numbers ? ` · बैग नं: ${r.bag_numbers}` : ""}
              </div>
            )}
            {r.status !== "pending_verification" && !r.not_required && (
              <div style={{ fontSize: 12, marginTop: 4 }}>
                Stores ने गिने: <b>{r.stores_counted ?? "—"}</b> बैग
                {r.stores_remark && <> · टिप्पणी: <b>{r.stores_remark}</b></>}
              </div>
            )}
            {r.status === "rejected" && !r.not_required && (
              <button type="button" className="btn btn-primary" style={{ marginTop: 8 }}
                onClick={() => openEdit(r)}>
                सुधारें और दोबारा भेजें (Correct &amp; resubmit)
              </button>
            )}
            {r.status === "pending_verification" && (
              <button type="button" className="btn btn-ghost" style={{ marginTop: 8 }}
                onClick={() => openEdit(r)}>
                बदलें (Edit)
              </button>
            )}
          </div>
        );
      })}

      {!formOpen && (
        <button type="button" className="btn btn-ghost" onClick={openNew}>
          + एक और Change Over जोड़ें
        </button>
      )}

      {formOpen && (
        <>
          {/* Prefilled, read-only */}
          <div className="readonly-block">
            <b>तारीख:</b> {fmtDate(changeDate)} · <b>शिफ्ट:</b> {card.shift ?? "—"} ·{" "}
            <b>मशीन:</b> {card.machine_number ?? "—"}<br />
            <b>अगला कोड (Next):</b> {card.party_code ?? "—"} · <b>ऑपरेटर:</b> {profile?.full_name ?? "—"}
          </div>

          <label style={{ display: "flex", alignItems: "center", gap: 8, margin: "10px 0" }}>
            <input type="checkbox" checked={notReq} onChange={e => setNotReq(e.target.checked)} />
            Change over की ज़रूरत नहीं (वही पार्टी जारी है)
          </label>

          {notReq ? (
            <>
              <label>कारण *</label>
              <input type="text" value={reason} onChange={e => setReason(e.target.value)}
                onBlur={() => audit.record("not_required_reason", reason)}
                placeholder="जैसे: वही पार्टी चलती रही" />
            </>
          ) : (
            <>
              <label>पिछला कोड (Previous)</label>
              <select value={prevSel} onChange={e => setPrevSel(e.target.value)}
                onBlur={() => audit.record("previous_code", previousCode)}>
                <option value={CHANGE_OVER_STOP}>STOP</option>
                {partyCodes.map(c => <option key={c} value={c}>{c}</option>)}
                <option value={CHANGE_OVER_OTHER}>Other</option>
              </select>
              {prevSel === CHANGE_OVER_OTHER && (
                <input type="text" style={{ marginTop: 6 }} value={prevOther}
                  onChange={e => setPrevOther(e.target.value)} placeholder="कोड लिखें" />
              )}

              <label style={{ marginTop: 10 }}>समय (Time) *</label>
              <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <TimeField value={time} onChange={setTime} />
                <button type="button" className="btn btn-secondary"
                  onClick={() => setTime(nowHHMM())}>अभी (Now)</button>
              </div>

              <div style={{ display: "flex", gap: 10, marginTop: 10 }}>
                <div style={{ flex: 1 }}>
                  <label>बैग की संख्या *</label>
                  <NumericInput allowDecimal={false} min="1" value={bags}
                    onChange={e => setBags(e.target.value)}
                    onBlur={() => audit.record("bags_count", bags)} />
                </div>
                <div style={{ flex: 1 }}>
                  <label>प्रति बैग वज़न (kg) *</label>
                  <NumericInput allowDecimal={true} min="0" value={weight}
                    onChange={e => setWeight(e.target.value)}
                    onBlur={() => audit.record("bag_weight_kg", weight)} />
                </div>
              </div>
              <div style={{ fontWeight: 700, margin: "8px 0" }}>
                कुल: {total != null ? `${total} kg` : "—"}
              </div>

              <label>बैग नंबर (वैकल्पिक)</label>
              <input type="text" value={bagNumbers}
                onChange={e => setBagNumbers(e.target.value)}
                onBlur={() => audit.record("bag_numbers", bagNumbers)}
                placeholder="जैसे: 101, 102, 103, 104" />
            </>
          )}

          <button type="button" className="btn btn-primary"
            style={{ width: "100%", marginTop: 14, padding: "16px 0", fontSize: 18 }}
            disabled={submitting || !canSubmit} onClick={handleSubmit}>
            {submitting
              ? "भेजा जा रहा है…"
              : notReq ? "दर्ज करें (Change over नहीं चाहिए)"
              : editId ? "दोबारा भेजें (Submit Change Over)" : "Submit Change Over"}
          </button>
          {rows.length > 0 && (
            <button type="button" className="btn btn-ghost" style={{ marginTop: 8 }}
              disabled={submitting} onClick={() => setFormOpen(false)}>रद्द करें</button>
          )}
        </>
      )}

      {rows.length === 0 && (
        <div className="field-hint" style={{ marginTop: 8 }}>
          QC के लिए भेजने से पहले Change Over भेजना या &quot;ज़रूरत नहीं&quot; दर्ज करना ज़रूरी है।
        </div>
      )}
    </div>
  );
}
