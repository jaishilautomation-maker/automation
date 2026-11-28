"use client";

// =============================================================================
// NewProductModal
//
// Opened by the "+ Add new product" option at the end of a product / raw
// material dropdown. The user names the item and lists the tests they do on it
// with their limits (their own specification). It can be reopened later with
// "Edit specs" to add or change parameters.
//
// Saves through /api/custom-product (login + role checked on the server).
// =============================================================================

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import NumericInput from "@/components/NumericInput";
import { createClient } from "@/lib/supabase-browser";
import {
  MAX_PARAMS, validateCustom,
  type CustomKind, type CustomParam, type ParamType,
} from "@/lib/lab-qc/custom-product";

export interface CustomItem {
  id: string;
  code: string;
  name: string;
}

interface Props {
  kind: CustomKind;
  /** Set to edit the specs of a custom item; omit to create a new one. */
  item?: CustomItem | null;
  onClose: () => void;
  onSaved: (item: CustomItem) => void;
}

interface Row {
  uid: number;
  key?: string;
  label: string;
  unit: string;
  type: ParamType;
  min: string;
  max: string;
  specText: string;
}

let uidSeq = 1;
const blankRow = (label = ""): Row => ({ uid: uidSeq++, label, unit: "", type: "number", min: "", max: "", specText: "" });

const toNum = (s: string): number | null => {
  const t = s.trim();
  if (t === "") return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : NaN;
};

function toParam(r: Row): CustomParam {
  return {
    key: r.key, label: r.label, unit: r.unit, type: r.type,
    min: r.type === "number" ? toNum(r.min) : null,
    max: r.type === "number" ? toNum(r.max) : null,
    specText: r.type === "text" ? r.specText : "",
  };
}

export default function NewProductModal({ kind, item, onClose, onSaved }: Props) {
  const isEdit = !!item;
  const noun = kind === "material" ? "raw material" : "product";

  const [name, setName] = useState(item?.name ?? "");
  const [rows, setRows] = useState<Row[]>(isEdit ? [] : [blankRow("Appearance")]);
  const [loading, setLoading] = useState(isEdit);
  const [saving, setSaving] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [showErrors, setShowErrors] = useState(false);
  const nameRef = useRef<HTMLInputElement | null>(null);

  // Edit: load the item's current custom parameters and their limits.
  useEffect(() => {
    if (!item) return;
    let cancelled = false;
    (async () => {
      const sb = createClient();
      const fk = kind === "material" ? "material_id" : "product_id";
      const defs = await sb.from("qc_test_definitions")
        .select("test_key, label, unit, input_type, sort_order")
        .eq(fk, item.id).eq("phase", "none").eq("is_active", true)
        .like("test_key", "custom\\_%").order("sort_order");
      const specs = kind === "material"
        ? await sb.from("rm_qc_specs").select("test_key, min_value, max_value, spec_text").eq("material_id", item.id).eq("is_active", true)
        : await sb.from("product_qc_specs").select("test_key, min_value, max_value, spec_text").eq("product_code", item.code).eq("phase", "none").eq("is_active", true);
      if (cancelled) return;
      const byKey = new Map<string, { min_value: number | null; max_value: number | null; spec_text: string | null }>();
      (specs.data ?? []).forEach(s => byKey.set(String(s.test_key), s as never));
      setRows((defs.data ?? []).map(d => {
        const sp = byKey.get(String(d.test_key));
        const type: ParamType = d.input_type === "text" ? "text" : "number";
        return {
          uid: uidSeq++, key: String(d.test_key), label: String(d.label), unit: d.unit ? String(d.unit) : "",
          type,
          min: type === "number" && sp?.min_value != null ? String(sp.min_value) : "",
          max: type === "number" && sp?.max_value != null ? String(sp.max_value) : "",
          specText: type === "text" && sp?.spec_text && sp.spec_text !== "Report" ? sp.spec_text : "",
        };
      }));
      setLoading(false);
    })();
    return () => { cancelled = true; };
  }, [item, kind]);

  useEffect(() => { nameRef.current?.focus(); }, []);

  // Esc closes (unless a save is running).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !saving) onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, saving]);

  const errors = useMemo(
    () => validateCustom({ name, params: rows.map(toParam) }),
    [name, rows],
  );

  const update = useCallback((uid: number, patch: Partial<Row>) => {
    setRows(rs => rs.map(r => (r.uid === uid ? { ...r, ...patch } : r)));
  }, []);

  async function save() {
    setShowErrors(true);
    setServerError(null);
    if (errors.length) return;
    setSaving(true);
    try {
      const res = await fetch("/api/custom-product", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: isEdit ? "update" : "create", kind, id: item?.id, name, params: rows.map(toParam),
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) { setServerError(json.error ?? "Could not save."); return; }
      onSaved(json.item as CustomItem);
    } catch {
      setServerError("Network error. Try again.");
    } finally {
      setSaving(false);
    }
  }

  const small: React.CSSProperties = { fontSize: 12, fontWeight: 600, color: "var(--ink-soft)", display: "block", marginBottom: 2 };

  return (
    <div
      style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.45)", zIndex: 1000,
        display: "flex", alignItems: "flex-start", justifyContent: "center", overflowY: "auto", padding: "24px 12px" }}
    >
      <div role="dialog" aria-modal="true" aria-labelledby="newprod-title"
        style={{ background: "#fff", borderRadius: 12, width: "100%", maxWidth: 760, padding: "20px 22px",
          boxShadow: "0 10px 40px rgba(0,0,0,0.25)" }}>
        <h3 id="newprod-title" style={{ marginTop: 0 }}>
          {isEdit ? `Edit specs: ${item!.name}` : `Add new ${noun}`}
        </h3>
        <div className="field-hint" style={{ marginBottom: 12 }}>
          Add the tests you do on this {noun} and the limit for each. They appear on its QC form with a pass or fail check.
          You can add or change them later with &quot;Edit specs&quot;.
        </div>

        <label htmlFor="newprod-name">{kind === "material" ? "Raw material name" : "Product name"} *</label>
        <input id="newprod-name" ref={nameRef} type="text" value={name} maxLength={80}
          onChange={e => setName(e.target.value)} placeholder={kind === "material" ? "e.g. Sodium Lignosulphonate" : "e.g. Zinc EDTA 12%"} />

        <div style={{ fontWeight: 700, margin: "16px 0 6px" }}>Specification parameters</div>

        {loading ? (
          <div className="field-hint">Loading...</div>
        ) : rows.length === 0 ? (
          <div className="field-hint" style={{ marginBottom: 8 }}>No parameters yet. Add the first one below.</div>
        ) : (
          rows.map((r, i) => (
            <div key={r.uid} style={{ border: "1px solid var(--line)", borderRadius: 10, padding: "10px 12px", marginBottom: 8 }}>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 10, alignItems: "end" }}>
                <div style={{ gridColumn: "span 2" }}>
                  <label htmlFor={`p-label-${r.uid}`} style={small}>Parameter {i + 1}</label>
                  <input id={`p-label-${r.uid}`} type="text" value={r.label} maxLength={80}
                    onChange={e => update(r.uid, { label: e.target.value })} placeholder="e.g. Zinc content" />
                </div>
                <div>
                  <label htmlFor={`p-unit-${r.uid}`} style={small}>Unit</label>
                  <input id={`p-unit-${r.uid}`} type="text" value={r.unit} maxLength={20}
                    onChange={e => update(r.uid, { unit: e.target.value })} placeholder="%" />
                </div>
                <div>
                  <label htmlFor={`p-type-${r.uid}`} style={small}>Result is</label>
                  <select id={`p-type-${r.uid}`} value={r.type}
                    onChange={e => update(r.uid, { type: e.target.value as ParamType })}>
                    <option value="number">A number</option>
                    <option value="text">Text</option>
                  </select>
                </div>
                {r.type === "number" ? (
                  <>
                    <div>
                      <label htmlFor={`p-min-${r.uid}`} style={small}>Minimum (optional)</label>
                      <NumericInput id={`p-min-${r.uid}`} allowDecimal allowNegative value={r.min}
                        onChange={e => update(r.uid, { min: e.target.value })} placeholder="no limit" />
                    </div>
                    <div>
                      <label htmlFor={`p-max-${r.uid}`} style={small}>Maximum (optional)</label>
                      <NumericInput id={`p-max-${r.uid}`} allowDecimal allowNegative value={r.max}
                        onChange={e => update(r.uid, { max: e.target.value })} placeholder="no limit" />
                    </div>
                  </>
                ) : (
                  <div style={{ gridColumn: "span 2" }}>
                    <label htmlFor={`p-text-${r.uid}`} style={small}>Required specification (optional)</label>
                    <input id={`p-text-${r.uid}`} type="text" value={r.specText} maxLength={200}
                      onChange={e => update(r.uid, { specText: e.target.value })} placeholder="e.g. White to off-white powder" />
                  </div>
                )}
                <div>
                  <button type="button" className="btn btn-ghost" aria-label={`Remove parameter ${i + 1}`}
                    onClick={() => setRows(rs => rs.filter(x => x.uid !== r.uid))}>
                    Remove
                  </button>
                </div>
              </div>
            </div>
          ))
        )}

        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
          <button type="button" className="btn btn-secondary" disabled={loading || rows.length >= MAX_PARAMS}
            style={{ width: "auto" }} onClick={() => setRows(rs => [...rs, blankRow()])}>
            + Add parameter
          </button>
          {!rows.some(r => r.label.trim().toLowerCase() === "appearance") && (
            <button type="button" className="btn btn-ghost" disabled={loading} style={{ width: "auto" }}
              onClick={() => setRows(rs => [...rs, { ...blankRow("Appearance"), type: "text" }])}>
              + Appearance
            </button>
          )}
        </div>

        {showErrors && errors.length > 0 && (
          <ul role="alert" style={{ color: "#c0392b", fontSize: 13, paddingLeft: 18, margin: "0 0 10px" }}>
            {errors.map(e => <li key={e}>{e}</li>)}
          </ul>
        )}
        {serverError && <div role="alert" style={{ color: "#c0392b", fontSize: 13, marginBottom: 10 }}>{serverError}</div>}

        <div style={{ display: "flex", gap: 10, justifyContent: "flex-end", flexWrap: "wrap" }}>
          <button type="button" className="btn btn-ghost" style={{ width: "auto" }} disabled={saving} onClick={onClose}>Cancel</button>
          <button type="button" className="btn btn-primary" style={{ width: "auto" }} disabled={saving || loading} onClick={save}>
            {saving ? "Saving..." : isEdit ? "Save specs" : `Add ${noun}`}
          </button>
        </div>
      </div>
    </div>
  );
}
