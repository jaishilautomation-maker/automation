"use client";

// =============================================================================
// AnalysisBySelect
//
// Drop-in replacement for the raw <select> on every Analysis By field.
// Shows built-in chemists + any user-added names, then an "+ Add new chemist"
// section at the bottom that expands an inline input.
//
// Props mirror a plain <select> so callers keep their existing
//   value / onChange / onBlur
// wiring unchanged.
// =============================================================================

import { useCallback, useEffect, useRef, useState } from "react";
import {
  getAllChemists,
  addCustomChemist,
  BUILT_IN_CHEMISTS,
} from "@/lib/lab-qc/analysis-by";

const ADD_NEW_VALUE = "__add_new_chemist__";

interface Props {
  value: string;
  onChange: (value: string) => void;
  onBlur?: (value: string) => void;
  /** Placeholder shown for the empty option. Defaults to "— Select —". */
  placeholder?: string;
  id?: string;
}

export default function AnalysisBySelect({
  value,
  onChange,
  onBlur,
  placeholder = "— Select —",
  id,
}: Props) {
  const [chemists, setChemists] = useState<string[]>(() => getAllChemists());
  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  // Refresh list when the component mounts (SSR-safe: localStorage is empty on server).
  useEffect(() => { setChemists(getAllChemists()); }, []);

  // Focus the input as soon as the add-section opens.
  useEffect(() => {
    if (adding) inputRef.current?.focus();
  }, [adding]);

  const handleSelectChange = useCallback((e: React.ChangeEvent<HTMLSelectElement>) => {
    if (e.target.value === ADD_NEW_VALUE) {
      setAdding(true);
      setNewName("");
      setError(null);
      // Keep the previous selection while the user types.
      return;
    }
    setAdding(false);
    onChange(e.target.value);
  }, [onChange]);

  const handleSave = useCallback(() => {
    const saved = addCustomChemist(newName);
    if (!saved) {
      setError(
        newName.trim()
          ? "That name already exists in the list."
          : "Enter a name before saving.",
      );
      return;
    }
    const updated = getAllChemists();
    setChemists(updated);
    setAdding(false);
    setNewName("");
    setError(null);
    onChange(saved);
  }, [newName, onChange]);

  const handleCancel = useCallback(() => {
    setAdding(false);
    setNewName("");
    setError(null);
  }, []);

  const handleKeyDown = useCallback((e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") { e.preventDefault(); handleSave(); }
    if (e.key === "Escape") handleCancel();
  }, [handleSave, handleCancel]);

  const isBuiltIn = (name: string) =>
    (BUILT_IN_CHEMISTS as readonly string[]).includes(name);

  return (
    <>
      <select
        id={id}
        value={adding ? ADD_NEW_VALUE : value}
        onChange={handleSelectChange}
        onBlur={e => {
          if (e.target.value !== ADD_NEW_VALUE) onBlur?.(e.target.value);
        }}
      >
        <option value="">{placeholder}</option>

        {/* Built-in chemists */}
        <optgroup label="Lab chemists">
          {chemists.filter(isBuiltIn).map(n => (
            <option key={n} value={n}>{n}</option>
          ))}
        </optgroup>

        {/* User-added chemists (shown only when at least one exists) */}
        {chemists.some(n => !isBuiltIn(n)) && (
          <optgroup label="Added by team">
            {chemists.filter(n => !isBuiltIn(n)).map(n => (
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
              onClick={handleSave}
            >
              Save
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              style={{ width: "auto" }}
              onClick={handleCancel}
            >
              Cancel
            </button>
          </div>
          <div className="field-hint" style={{ marginTop: 6 }}>
            The name is saved on this device and will appear in the list from now on.
          </div>
        </div>
      )}
    </>
  );
}
