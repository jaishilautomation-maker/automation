// =============================================================================
// "Analysis By" — the fixed list of lab chemists who physically ran the test.
//
// Captured on Batch Analysis, Hourly Reading, RM QC, and Product QC forms
// IN ADDITION to the auto-recorded login user (chemist_id / recorded_by),
// which stays the authoritative identity. The selected name is stored in
// test_results.analysis_by and in the field audit log.
//
// BUILT_IN names are always shown first. Users may add custom names through
// the "+ Add new chemist" section on any Analysis By dropdown; those names
// are stored in localStorage under CUSTOM_CHEMISTS_KEY and merged in at
// runtime (they persist on the same device/browser).
// =============================================================================

export const BUILT_IN_CHEMISTS = [
  "Mr. Narendra Mahajan",
  "Mr. Ganesh Rathod",
  "Mr. Sachin Kochre",
  "Mr. Sagar Pawse",
] as const;

/** @deprecated Use BUILT_IN_CHEMISTS — kept for the few callers that still use this name. */
export const ANALYSIS_BY_OPTIONS = BUILT_IN_CHEMISTS;

export type BuiltInChemistName = (typeof BUILT_IN_CHEMISTS)[number];

/** JSONB key the forms write the selected name into (within test_results). */
export const ANALYSIS_BY_KEY = "analysis_by";

/** localStorage key for user-added chemist names. */
const CUSTOM_CHEMISTS_KEY = "jsci_custom_chemists";

/** Read the user-added names from localStorage. Safe in SSR (returns []). */
export function getCustomChemists(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(CUSTOM_CHEMISTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as unknown[]).filter(x => typeof x === "string") as string[] : [];
  } catch {
    return [];
  }
}

/**
 * Add a name to the custom list. Trims and de-duplicates (case-insensitive).
 * Returns the saved name on success, or null if the name is blank / already exists.
 */
export function addCustomChemist(name: string): string | null {
  if (typeof window === "undefined") return null;
  const trimmed = name.trim();
  if (!trimmed) return null;
  const existing = [...BUILT_IN_CHEMISTS as readonly string[], ...getCustomChemists()];
  if (existing.some(n => n.toLowerCase() === trimmed.toLowerCase())) return null;
  const updated = [...getCustomChemists(), trimmed];
  try {
    window.localStorage.setItem(CUSTOM_CHEMISTS_KEY, JSON.stringify(updated));
    return trimmed;
  } catch {
    return null;
  }
}

/** Full list of chemists: built-in first, then user-added. */
export function getAllChemists(): string[] {
  return [...BUILT_IN_CHEMISTS, ...getCustomChemists()];
}
