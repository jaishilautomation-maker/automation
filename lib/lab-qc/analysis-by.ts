// =============================================================================
// "Analysis By" — the fixed list of lab chemists who physically ran the test.
//
// Captured on Batch Analysis, Hourly Reading, RM QC, and Product QC forms
// IN ADDITION to the auto-recorded login user (chemist_id / recorded_by),
// which stays the authoritative identity. The selected name is stored in
// test_results.analysis_by and in the field audit log.
//
// BUILT_IN names are always shown first. Users may add extra names through
// the "+ Add new chemist" section; those names are saved to the lab_chemists
// table (migration 082) so they are shared across devices and both factories.
// localStorage is used only as a fast-load cache.
// =============================================================================

import type { SupabaseClient } from "@supabase/supabase-js";

export const BUILT_IN_CHEMISTS = [
  "Mr. Narendra Mahajan",
  "Mr. Ganesh Rathod",
  "Mr. Sachin Kochre",
  "Mr. Sagar Pawse",
] as const;

/** @deprecated Use BUILT_IN_CHEMISTS — kept for backwards compatibility. */
export const ANALYSIS_BY_OPTIONS = BUILT_IN_CHEMISTS;

export type BuiltInChemistName = (typeof BUILT_IN_CHEMISTS)[number];

/** JSONB key the forms write the selected name into (within test_results). */
export const ANALYSIS_BY_KEY = "analysis_by";

/** localStorage cache key (factory-scoped). */
function cacheKey(factoryId: string) {
  return `jsci_chemists_${factoryId}`;
}

// ── Cache helpers (browser-only, safe in SSR) ────────────────────────────────

function readCache(factoryId: string): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(cacheKey(factoryId));
    if (!raw) return [];
    const p = JSON.parse(raw);
    return Array.isArray(p) ? (p as unknown[]).filter(x => typeof x === "string") as string[] : [];
  } catch { return []; }
}

function writeCache(factoryId: string, names: string[]): void {
  if (typeof window === "undefined") return;
  try { window.localStorage.setItem(cacheKey(factoryId), JSON.stringify(names)); }
  catch { /* storage full or private mode */ }
}

// ── Database helpers ─────────────────────────────────────────────────────────

/**
 * Fetch user-added chemist names from the database for a given factory.
 * Updates the localStorage cache on success.
 * Returns an empty array on error so the form still renders.
 */
export async function fetchDbChemists(
  supabase: SupabaseClient,
  factoryId: string,
): Promise<string[]> {
  try {
    const { data, error } = await supabase
      .from("lab_chemists")
      .select("name")
      .eq("factory_id", factoryId)
      .order("created_at", { ascending: true });
    if (error) return readCache(factoryId); // fall back to cache on error
    const names = (data ?? []).map(r => String(r.name));
    writeCache(factoryId, names);
    return names;
  } catch {
    return readCache(factoryId);
  }
}

/**
 * Save a new chemist name via the API route.
 * Returns the saved name on success, or an error string on failure.
 */
export async function saveChemistToDb(
  name: string,
  factoryId: string,
): Promise<{ ok: true; name: string } | { ok: false; error: string }> {
  try {
    const res = await fetch("/api/lab-chemist", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: name.trim(), factoryId }),
    });
    const json = await res.json().catch(() => ({})) as Record<string, unknown>;
    if (!res.ok) return { ok: false, error: (json.error as string) ?? "Could not save." };
    const saved = (json.chemist as { name: string }).name;
    // Update cache.
    const existing = readCache(factoryId);
    if (!existing.includes(saved)) writeCache(factoryId, [...existing, saved]);
    return { ok: true, name: saved };
  } catch {
    return { ok: false, error: "Network error. Try again." };
  }
}

/** Full list: built-in names first, then DB-sourced names. */
export function mergeChemists(dbNames: string[]): string[] {
  const builtIn = BUILT_IN_CHEMISTS as readonly string[];
  // Filter out any db name that duplicates a built-in (shouldn't happen, but defensive).
  const extra = dbNames.filter(n => !builtIn.some(b => b.toLowerCase() === n.toLowerCase()));
  return [...builtIn, ...extra];
}

// ── Legacy localStorage helpers (kept for existing code that may still call them) ──

/** @deprecated Use fetchDbChemists + mergeChemists. */
export function getCustomChemists(): string[] { return []; }
/** @deprecated Use saveChemistToDb. */
export function addCustomChemist(_name: string): string | null { return null; }
/** @deprecated Use mergeChemists([]). */
export function getAllChemists(): string[] { return [...BUILT_IN_CHEMISTS]; }
