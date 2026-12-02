"use client";

// =============================================================================
// AnalysisBySelect
//
// Drop-in replacement for the raw <select> on every Analysis By field.
// Shows built-in chemists + factory-scoped names from the lab_chemists table
// (migration 082), then an "+ Add new chemist" section at the bottom.
//
// Props mirror a plain <select> so callers keep their existing
//   value / onChange / onBlur
// wiring unchanged. The only extra required prop is factoryId so the component
// can scope its DB query and save.
// =============================================================================

import { useCallback, useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase-browser";
import {
  BUILT_IN_CHEMISTS,
  fetchDbChemists,
  saveChemistToDb,
  mergeChemists,
} from "@/lib/lab-qc/analysis-by";

const ADD_NEW_VALUE = "__add_new_chemist__";

interface Props {
  value: string;
  onChange: (value: string) => void;
  onBlur?: (value: string) => void;
  /** Required to scope the DB list and save. Pass activeFactory.id. */
  factoryId: string | null | undefined;
  /** Placeholder shown for the empty option. Defaults to "— Select —". */
  placeholder?: string;
  id?: string;
}

export default function AnalysisBySelect({
  value,
  onChange,
  onBlur,
  factoryId,
  placeholder = "— Select —",
  id,
}: Props) {
  const supabase = createClient();

  // All names merged: built-in first, then DB extras.
  const [chemists, setChemists] = useState<string[]>([...BUILT_IN_CHEMISTS]);
  const [loading, setLoading] = useState(false);

  // Add-new section state.
  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  // Fetch the factory's custom names from the DB.
  useEffect(() => {
    if (!factoryId) return;
    setLoading(true);
    fetchDbChemists(supabase, factoryId).then(names => {
      setChemists(mergeChemists(names));
      setLoading(false);
    });
  // supabase client is stable; factoryId is the real dep.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [factoryId]);

  // Focus the input when the add-section opens.
  useEffect(() => {
    if (adding) inputRef.current?.focus();
  }, [adding]);

  const handleSelectChange = useCallback((e: React.ChangeEvent<HTMLSelectElement>) => {
    if (e.target.value === ADD_NEW_VALUE) {
      setAdding(true);
      setNewName("");
      setError(null);
      return;
    }
    setAdding(false);
    onChange(e.target.value);
  }, [onChange]);

  const handleSave = useCallback(async () => {
    if (!factoryId) { setError("No factory selected."); return; }
    const trimmed = newName.trim();
    if (!trimmed) { setError("Enter a name before saving."); return; }

    // Optimistic duplicate check against current list.
    if (chemists.some(n => n.toLowerCase() === trimmed.toLowerCase())) {
      setError("That name already exists in the list.");
      return;
    }

    setSaving(true);
    setError(null);
    const result = await saveChemistToDb(trimmed, factoryId);
    setSaving(false);

    if (!result.ok) {
      setError(result.error);
      return;
    }

    // Refresh list from DB so sort order and dedup are consistent.
    const names = await fetchDbChemists(supabase, factoryId);
    setChemists(mergeChemists(names));
    setAdding(false);
    setNewName("");
    onChange(result.name);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [factoryId, newName, chemists, onChange]);

  const handleCancel = useCallback(() => {
    setAdding(false);
    setNewName("");
    setError(null);
  }, []);

  const handleKeyDown = useCallback((e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter")  { e.preventDefault(); void handleSave(); }
    if (e.key === "Escape") handleCancel();
  }, [handleSave, handleCancel]);

  const isBuiltIn = (name: string) =>
    (BUILT_IN_CHEMISTS as readonly string[]).includes(name);

  const customChemists = chemists.filter(n => !isBuiltIn(n));

  return (
    <>
      <select
        id={id}
        value={adding ? ADD_NEW_VALUE : value}
        onChange={handleSelectChange}
        onBlur={e => {
          if (e.target.value !== ADD_NEW_VALUE) onBlur?.(e.target.value);
        }}
        disabled={loading}
      >
        <option value="">{loading ? "Loading…" : placeholder}</option>

        {/* Built-in chemists */}
        <optgroup label="Lab chemists">
          {chemists.filter(isBuiltIn).map(n => (
            <option key={n} value={n}>{n}</option>
          ))}
        </optgroup>

        {/* User-added chemists (shown only when at least one exists) */}
        {customChemists.length > 0 && (
          <optgroup label="Added by team">
            {customChemists.map(n => (
              <option key={n} value={n}>{n}</option>
            ))}
          </optgroup>
        )}

        {/* Sentinel that opens the add section */}
        <option value={ADD_NEW_VALUE}>+ Add new chemist…</option>
      </select>

      {/* Inline add-chemist section */}
      {adding && (
        <div
          style={{
            marginTop: 6,
            padding: "10px 12px",
            border: "1px solid var(--line)",
            borderRadius: 8,
            background: "var(--surface)",
          }}
        >
          <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 6 }}>
            Add new chemist
          </div>
          <div style={{ display: "flex", gap: 8, alignItems: "flex-start", flexWrap: "wrap" }}>
            <div style={{ flex: "1 1 180px", minWidth: 0 }}>
              <input
                ref={inputRef}
                type="text"
                placeholder="e.g. Mr. Rahul Sharma"
                maxLength={80}
                value={newName}
                onChange={e => { setNewName(e.target.value); setError(null); }}
                onKeyDown={handleKeyDown}
                style={{ marginBottom: 0 }}
                disabled={saving}
              />
              {error && (
                <div style={{ color: "#c0392b", fontSize: 12, marginTop: 4 }}>
                  {error}
                </div>
              )}
            </div>
            <button
              type="button"
              className="btn btn-primary"
              style={{ width: "auto", whiteSpace: "nowrap" }}
              onClick={() => void handleSave()}
              disabled={saving}
            >
              {saving ? "Saving…" : "Save"}
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              style={{ width: "auto" }}
              onClick={handleCancel}
              disabled={saving}
            >
              Cancel
            </button>
          </div>
          <div className="field-hint" style={{ marginTop: 6 }}>
            The name is saved to the database and will appear for all team members.
          </div>
        </div>
      )}
    </>
  );
}
