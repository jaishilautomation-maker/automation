"use client";
// =============================================================================
// AddPartyModal
//
// Opened by "+ Add Party" at the end of the Batch Analysis party dropdown.
// The chemist enters the customer, picks the parameters from the customer's
// spec sheet and types the limits. Optionally the specs of an existing party can
// be copied first and then edited, which is the quickest way for a customer who
// is similar to one already set up.
//
// Saves through /api/parties/create (login + role checked on the server). The
// party, ship-to and specs go to Supabase, so every user sees them straight away
// in Batch Analysis, the mail report and the COA.
// =============================================================================
import { useEffect, useMemo, useState } from "react";
import NumericInput from "@/components/NumericInput";
import { createClient } from "@/lib/supabase-browser";
import { COA_CATALOG, BATCH_ANALYSIS_KEYS } from "@/lib/coa/catalog";
export interface PartyOption { party_code: string; customer_name: string | null }
interface Props {
  parties: PartyOption[];
  /** Set to edit an added party; omit to add a new one. */
  editCode?: string | null;
  onClose: () => void;
  onCreated: (partyCode: string) => void;
  onDeleted?: (partyCode: string) => void;
}
interface ParamOption { key: string; label: string }
// Names for the alternate source fields (a party specs these instead of the main slot).
const ALT_LABELS: Record<string, string> = {
  insolubility_toluene: "% Insoluble in Toluene",
  free_acid_percent: "Free Acid (as H2SO4) (%)",
  insoluble_pct_bridgestone: "Insoluble Content in Carbon Disulphide (%)",
  bd_value: "Bulk Density (g/l)",
};
// Parameters that can be certified: the COA catalog slots plus their alternates.
const PARAM_OPTIONS: ParamOption[] = (() => {
  const out: ParamOption[] = [];
  const seen = new Set<string>();
  const add = (key: string, label: string) => {
    if (seen.has(key) || !BATCH_ANALYSIS_KEYS.has(key)) return;
    seen.add(key); out.push({ key, label });
  };
  for (const s of COA_CATALOG) {
    if (s.qcSourceField) add(s.qcSourceField, s.defaultLabel);
    for (const a of s.altSourceFields ?? []) add(a.field, ALT_LABELS[a.field] ?? a.field.replace(/_/g, " "));
  }
  return out;
})();
const LABEL_BY_KEY = new Map(PARAM_OPTIONS.map((o) => [o.key, o.label]));
// Results that are words rather than numbers: they take a required-text spec.
const TEXT_PARAMS = new Set(["colour_appearance", "oil_type"]);
const isMesh = (k: string) => /^mesh\d+_pct$/.test(k);
const COPY_COLS =
  "parameter, parameter_label, unit, min_value, max_value, target_value, test_method, remarks, fixed_pass_text, " +
  "display_as_passing, result_mode, mesh_basis, container_type, heat_loss_temp, is_hidden_row, editable_at_coa, is_calculation_input, sort_order";
interface Row {
  uid: number;
  parameter: string;
  label: string;
  unit: string;
  min: string;
  max: string;
  specText: string;
  passing: boolean;
  /** Columns carried over unchanged when the row was copied from another party. */
  extra: Record<string, unknown>;
}
let uidSeq = 1;
const blankRow = (parameter = ""): Row => ({
  uid: uidSeq++, parameter, label: parameter ? LABEL_BY_KEY.get(parameter) ?? "" : "",
  unit: "", min: "", max: "", specText: "", passing: false, extra: {},
});
const toNum = (s: string): number | null | "bad" => {
  const t = s.trim();
  if (t === "") return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : "bad";
};
const CODE_RE = /^[A-Za-z0-9][A-Za-z0-9 ._\-/]{0,39}$/;
export default function AddPartyModal({ parties, editCode, onClose, onCreated, onDeleted }: Props) {
  const isEdit = !!editCode;
  const [code, setCode] = useState(editCode ?? "");
  const [name, setName] = useState("");
  const [codeNumber, setCodeNumber] = useState("");
  const [shipTo, setShipTo] = useState("");
  const [rows, setRows] = useState<Row[]>(() => [blankRow("purity_percent")]);
  const [copyFrom, setCopyFrom] = useState("");
  const [copying, setCopying] = useState(false);
  const [loading, setLoading] = useState(isEdit);
  const [saving, setSaving] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [showErrors, setShowErrors] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !saving) onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, saving]);
  const update = (uid: number, patch: Partial<Row>) =>
    setRows((rs) => rs.map((r) => (r.uid === uid ? { ...r, ...patch } : r)));
  // Read a party's active specs as editable rows.
  const loadSpecRows = async (from: string): Promise<{ rows?: Row[]; error?: string }> => {
    const { data, error } = await createClient()
      .from("coa_customer_specs").select(COPY_COLS)
      .eq("party_code", from).eq("is_active", true).order("sort_order");
    if (error || !data || data.length === 0) {
      return { error: error ? `Could not load specs: ${error.message}` : `No specs found for ${from}.` };
    }
    const rows: Row[] = (data as unknown as Record<string, unknown>[])
      .filter((d) => BATCH_ANALYSIS_KEYS.has(String(d.parameter)))
      .map((d) => ({
        uid: uidSeq++,
        parameter: String(d.parameter),
        label: String(d.parameter_label ?? LABEL_BY_KEY.get(String(d.parameter)) ?? ""),
        unit: d.unit == null ? "" : String(d.unit),
        min: d.min_value == null ? "" : String(Number(d.min_value)),
        max: d.max_value == null ? "" : String(Number(d.max_value)),
        specText: d.fixed_pass_text == null ? "" : String(d.fixed_pass_text),
        passing: d.display_as_passing === true,
        extra: {
          target_value: d.target_value, test_method: d.test_method, remarks: d.remarks,
          result_mode: d.result_mode, mesh_basis: d.mesh_basis, container_type: d.container_type,
          heat_loss_temp: d.heat_loss_temp, is_hidden_row: d.is_hidden_row,
          editable_at_coa: d.editable_at_coa, is_calculation_input: d.is_calculation_input,
        },
      }));
    return { rows };
  };
  // Copy another party's specs into the table (then edit what differs).
  const doCopy = async (from: string) => {
    setCopyFrom(from);
    if (!from) return;
    setCopying(true); setServerError(null);
    const r = await loadSpecRows(from);
    setCopying(false);
    if (r.error || !r.rows) { setServerError(r.error ?? "No specs found."); return; }
    setRows(r.rows);
  };
  // Edit mode: load the party's current details and specs.
  useEffect(() => {
    if (!editCode) return;
    let cancelled = false;
    (async () => {
      const sb = createClient();
      const [p, a, r] = await Promise.all([
        sb.from("parties").select("customer_name, code_number, default_ship_to").eq("party_code", editCode).maybeSingle(),
        sb.from("party_ship_to_addresses").select("address").eq("party_code", editCode).eq("is_active", true).order("sort_order").limit(1),
        loadSpecRows(editCode),
      ]);
      if (cancelled) return;
      setName(String(p.data?.customer_name ?? ""));
      setCodeNumber(String(p.data?.code_number ?? ""));
      setShipTo(String(a.data?.[0]?.address ?? p.data?.default_ship_to ?? ""));
      if (r.rows) setRows(r.rows); else setServerError(r.error ?? null);
      setLoading(false);
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editCode]);
  const doDelete = async () => {
    if (!editCode) return;
    if (!window.confirm(`Delete party "${editCode}"?\n\nIt disappears from all dropdowns. Past batches, COAs and reports are kept.`)) return;
    setSaving(true); setServerError(null);
    try {
      const res = await fetch("/api/parties/delete", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ partyCode: editCode }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok || !j.ok) { setServerError(j.error ?? "Could not delete the party."); setSaving(false); return; }
      onDeleted?.(editCode);
    } catch (err) {
      setServerError(err instanceof Error ? err.message : "Could not delete the party.");
      setSaving(false);
    }
  };  const errors = useMemo(() => {
    const e: string[] = [];
    if (!CODE_RE.test(code.trim())) e.push("Party code is required: letters, digits, space . _ - / (up to 40).");
    else if (!isEdit && parties.some((p) => p.party_code.toLowerCase() === code.trim().toLowerCase())) e.push(`Party "${code.trim()}" already exists.`);
    if (!name.trim()) e.push("Customer name is required.");
    if (rows.length === 0) e.push("Add at least one parameter.");
    const seen = new Set<string>();
    rows.forEach((r, i) => {
      const n = i + 1;
      if (!r.parameter) { e.push(`Row ${n}: choose a parameter.`); return; }
      if (seen.has(r.parameter)) e.push(`Row ${n}: this parameter is already listed.`);
      seen.add(r.parameter);
      if (!r.label.trim()) e.push(`Row ${n}: label is required.`);
      const mn = toNum(r.min), mx = toNum(r.max);
      if (mn === "bad" || mx === "bad") e.push(`Row ${n}: Minimum and Maximum must be numbers.`);
      else if (mn != null && mx != null && mn > mx) e.push(`Row ${n}: Minimum is greater than Maximum.`);
    });
    return e;
  }, [code, name, rows, parties, isEdit]);
  const save = async () => {
    setShowErrors(true); setServerError(null);
    if (errors.length > 0) return;
    setSaving(true);
    try {
      const res = await fetch(isEdit ? "/api/parties/update" : "/api/parties/create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          partyCode: code.trim(), customerName: name.trim(), codeNumber: codeNumber.trim() || null,
          shipTo: shipTo.trim() || null,
          specs: rows.map((r) => ({
            ...r.extra,
            parameter: r.parameter, parameter_label: r.label.trim(), unit: r.unit.trim() || null,
            min_value: toNum(r.min), max_value: toNum(r.max),
            fixed_pass_text: r.specText.trim() || null, display_as_passing: r.passing,
          })),
        }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok || !j.ok) { setServerError(j.error ?? "Could not save the party."); setSaving(false); return; }
      onCreated(j.partyCode as string);
    } catch (err) {
      setServerError(err instanceof Error ? err.message : "Could not save the party.");
      setSaving(false);
    }
  };
  const small: React.CSSProperties = { fontSize: 12, fontWeight: 600, color: "var(--ink-soft)", display: "block", marginBottom: 2 };
  const used = new Set(rows.map((r) => r.parameter));
  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.45)", zIndex: 1000,
      display: "flex", alignItems: "flex-start", justifyContent: "center", overflowY: "auto", padding: "24px 12px" }}>
      <div role="dialog" aria-modal="true" aria-labelledby="addparty-title"
        style={{ background: "#fff", borderRadius: 12, width: "100%", maxWidth: 820, padding: "20px 22px",
          boxShadow: "0 10px 40px rgba(0,0,0,0.25)" }}>
        <h3 id="addparty-title" style={{ marginTop: 0 }}>{isEdit ? `Edit party: ${editCode}` : "Add Party"}</h3>
        <div className="field-hint" style={{ marginBottom: 12 }}>
          Enter the customer and the limits from their specification sheet. The party is saved for all users and
          appears at once in Batch Analysis, the mail report and the COA.
        </div>
        <div className="row2">
          <div>
            <label htmlFor="ap-code">Party code *</label>
            <input id="ap-code" type="text" value={code} maxLength={40} disabled={isEdit} onChange={(e) => setCode(e.target.value)} placeholder="e.g. Hindustan Rubber" />
          </div>
          <div>
            <label htmlFor="ap-name">Customer name *</label>
            <input id="ap-name" type="text" value={name} maxLength={150} onChange={(e) => setName(e.target.value)} placeholder="Full name as on the COA" />
          </div>
        </div>
        <div className="row2">
          <div>
            <label htmlFor="ap-codeno">Code No. (optional)</label>
            <input id="ap-codeno" type="text" value={codeNumber} maxLength={40} onChange={(e) => setCodeNumber(e.target.value)} placeholder="Printed above the COA table" />
          </div>
        </div>
        <label htmlFor="ap-ship">Ship-to address (optional)</label>
        <textarea id="ap-ship" rows={3} value={shipTo} maxLength={600} onChange={(e) => setShipTo(e.target.value)}
          placeholder={"Company name\nStreet, area\nCity - PIN"} />
        <div style={{ fontWeight: 700, margin: "16px 0 6px" }}>Specification parameters</div>
        <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", marginBottom: 10 }}>
          <label htmlFor="ap-copy" style={{ margin: 0 }}>Start from an existing party</label>
          <select id="ap-copy" value={copyFrom} disabled={copying || saving || loading} style={{ maxWidth: 260 }}
            onChange={(e) => { void doCopy(e.target.value); }}>
            <option value="">— none, start blank —</option>
            {parties.map((p) => <option key={p.party_code} value={p.party_code}>{p.party_code}</option>)}
          </select>
          {copying && <span className="field-hint">Loading...</span>}
        </div>
        {rows.map((r, i) => (
          <div key={r.uid} style={{ border: "1px solid var(--line)", borderRadius: 10, padding: "10px 12px", marginBottom: 8 }}>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 10, alignItems: "end" }}>
              <div style={{ gridColumn: "span 2" }}>
                <label htmlFor={`ap-par-${r.uid}`} style={small}>Parameter {i + 1}</label>
                <select id={`ap-par-${r.uid}`} value={r.parameter}
                  onChange={(e) => update(r.uid, { parameter: e.target.value, label: LABEL_BY_KEY.get(e.target.value) ?? r.label, passing: false, extra: {} })}>
                  <option value="">— choose —</option>
                  {PARAM_OPTIONS.map((o) => (
                    <option key={o.key} value={o.key} disabled={used.has(o.key) && o.key !== r.parameter}>{o.label}</option>
                  ))}
                </select>
              </div>
              <div style={{ gridColumn: "span 2" }}>
                <label htmlFor={`ap-lab-${r.uid}`} style={small}>Label printed on the COA</label>
                <input id={`ap-lab-${r.uid}`} type="text" value={r.label} maxLength={200} onChange={(e) => update(r.uid, { label: e.target.value })} />
              </div>
              {TEXT_PARAMS.has(r.parameter) ? (
                <div style={{ gridColumn: "span 2" }}>
                  <label htmlFor={`ap-txt-${r.uid}`} style={small}>Required specification (optional)</label>
                  <input id={`ap-txt-${r.uid}`} type="text" value={r.specText} maxLength={300}
                    onChange={(e) => update(r.uid, { specText: e.target.value })} placeholder="e.g. Yellow Powder" />
                </div>
              ) : (
                <>
                  <div>
                    <label htmlFor={`ap-min-${r.uid}`} style={small}>Minimum (optional)</label>
                    <NumericInput id={`ap-min-${r.uid}`} allowDecimal allowNegative value={r.min}
                      onChange={(e) => update(r.uid, { min: e.target.value })} placeholder="no limit" />
                  </div>
                  <div>
                    <label htmlFor={`ap-max-${r.uid}`} style={small}>Maximum (optional)</label>
                    <NumericInput id={`ap-max-${r.uid}`} allowDecimal allowNegative value={r.max}
                      onChange={(e) => update(r.uid, { max: e.target.value })} placeholder="no limit" />
                  </div>
                </>
              )}
              {isMesh(r.parameter) && (
                <div style={{ gridColumn: "span 2" }}>
                  <label style={{ ...small, display: "flex", gap: 6, alignItems: "center", fontWeight: 500 }}>
                    <input type="checkbox" checked={r.passing} style={{ width: "auto" }}
                      onChange={(e) => update(r.uid, { passing: e.target.checked })} />
                    Limits and result are % passing (not % retained)
                  </label>
                </div>
              )}
              <div style={{ display: "flex", gap: 6 }}>
                <button type="button" className="btn btn-ghost" style={{ width: "auto" }} aria-label={`Remove parameter ${i + 1}`}
                  onClick={() => setRows((rs) => rs.filter((x) => x.uid !== r.uid))}>Remove</button>
              </div>
            </div>
          </div>
        ))}
        <div style={{ marginBottom: 12 }}>
          <button type="button" className="btn btn-secondary" style={{ width: "auto" }}
            disabled={rows.length >= 40} onClick={() => setRows((rs) => [...rs, blankRow()])}>
            + Add parameter
          </button>
        </div>
        <div className="field-hint" style={{ marginBottom: 10 }}>
          Leave Minimum or Maximum empty when the customer gives no limit on that side. The COA prints the rows in the
          standard JSCI order.
        </div>
        {showErrors && errors.length > 0 && (
          <ul role="alert" style={{ color: "#c0392b", fontSize: 13, paddingLeft: 18, margin: "0 0 10px" }}>
            {errors.map((e) => <li key={e}>{e}</li>)}
          </ul>
        )}
        {serverError && <div role="alert" style={{ color: "#c0392b", fontSize: 13, marginBottom: 10 }}>{serverError}</div>}
        <div style={{ display: "flex", gap: 10, justifyContent: "flex-end", flexWrap: "wrap" }}>
          {isEdit && (
            <button type="button" className="btn btn-ghost" style={{ width: "auto", color: "#c0392b", marginRight: "auto" }}
              disabled={saving || loading} onClick={doDelete}>Delete party</button>
          )}
          <button type="button" className="btn btn-ghost" style={{ width: "auto" }} disabled={saving} onClick={onClose}>Cancel</button>
          <button type="button" className="btn btn-primary" style={{ width: "auto" }} disabled={saving || copying || loading} onClick={save}>
            {saving ? "Saving..." : isEdit ? "Save changes" : "Add party"}
          </button>
        </div>
      </div>
    </div>
  );
}
