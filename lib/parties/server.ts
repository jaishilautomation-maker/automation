// =============================================================================
// Server helpers for the "Add Party" feature (/api/parties/*).
//
// - authorize(): signed-in user holding a lab role.
// - parseSpecs(): validates the spec rows sent by the browser.
// - serviceDb(): service-role client used after validation.
//
// Only parties created through this feature are flagged is_custom = true. The
// edit and delete routes touch ONLY those, so the built-in customers (whose
// layouts are set up in code and by migrations) can never be changed or removed
// from the form.
// =============================================================================
import { createServerClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { BATCH_ANALYSIS_KEYS } from "@/lib/coa/catalog";
export const ALLOWED_ROLES = ["chemist", "lab_manager", "factory_admin", "company_admin"];
export const MAX_SPECS = 40;
export const CODE_RE = /^[A-Za-z0-9][A-Za-z0-9 ._\-/]{0,39}$/;
export const str = (v: unknown, max = 300): string | null => {
  if (v == null) return null;
  const s = String(v).trim();
  return s ? s.slice(0, max) : null;
};
const numOrNull = (v: unknown): number | null | "bad" => {
  if (v == null || v === "") return null;
  const n = typeof v === "number" ? v : Number(String(v).trim());
  return Number.isFinite(n) ? n : "bad";
};
export type AuthResult =
  | { ok: true; userId: string }
  | { ok: false; status: number; error: string };
export async function authorize(): Promise<AuthResult> {
  const cookieStore = await cookies();
  const userDb = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { cookies: { getAll: () => cookieStore.getAll() } },
  );
  const { data: { user } } = await userDb.auth.getUser();
  if (!user) return { ok: false, status: 401, error: "Not signed in." };
  const { data: roleRows } = await userDb.from("user_roles").select("role").eq("user_id", user.id);
  const roles = (roleRows ?? []).map((r) => r.role as string);
  if (!roles.some((r) => ALLOWED_ROLES.includes(r))) {
    return { ok: false, status: 403, error: "Your role cannot change parties." };
  }
  return { ok: true, userId: user.id };
}
export function serviceDb() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } },
  );
}
interface SpecIn {
  parameter?: unknown; parameter_label?: unknown; unit?: unknown;
  min_value?: unknown; max_value?: unknown; target_value?: unknown;
  test_method?: unknown; remarks?: unknown; fixed_pass_text?: unknown;
  display_as_passing?: unknown; result_mode?: unknown; mesh_basis?: unknown;
  container_type?: unknown; heat_loss_temp?: unknown; is_hidden_row?: unknown;
  editable_at_coa?: unknown; is_calculation_input?: unknown;
}
export type ParsedSpecs = { ok: true; rows: Record<string, unknown>[] } | { ok: false; error: string };
export function parseSpecs(input: unknown, partyCode: string, customerName: string, userId: string): ParsedSpecs {
  const specsIn = Array.isArray(input) ? (input as SpecIn[]) : [];
  if (specsIn.length === 0) return { ok: false, error: "Add at least one specification row." };
  if (specsIn.length > MAX_SPECS) return { ok: false, error: `At most ${MAX_SPECS} specification rows.` };
  const seen = new Set<string>();
  const rows: Record<string, unknown>[] = [];
  for (let i = 0; i < specsIn.length; i++) {
    const s = specsIn[i] ?? {};
    const n = i + 1;
    const parameter = str(s.parameter, 80);
    if (!parameter || !BATCH_ANALYSIS_KEYS.has(parameter)) return { ok: false, error: `Row ${n}: unknown parameter.` };
    if (seen.has(parameter)) return { ok: false, error: `Row ${n}: ${parameter} is listed twice.` };
    seen.add(parameter);
    const label = str(s.parameter_label, 200);
    if (!label) return { ok: false, error: `Row ${n}: label is required.` };
    const min = numOrNull(s.min_value), max = numOrNull(s.max_value), target = numOrNull(s.target_value);
    if (min === "bad" || max === "bad" || target === "bad") return { ok: false, error: `Row ${n}: Min / Max / Target must be numbers.` };
    if (min != null && max != null && min > max) return { ok: false, error: `Row ${n}: Min is greater than Max.` };
    const htt = numOrNull(s.heat_loss_temp);
    rows.push({
      party_code: partyCode,
      customer_name: customerName,
      parameter,
      parameter_label: label,
      unit: str(s.unit, 20),
      min_value: min,
      max_value: max,
      target_value: target,
      test_method: str(s.test_method, 200),
      remarks: str(s.remarks, 300),
      fixed_pass_text: str(s.fixed_pass_text, 300),
      display_as_passing: s.display_as_passing === true,
      result_mode: str(s.result_mode, 40) ?? "numeric",
      mesh_basis: str(s.mesh_basis, 20),
      container_type: str(s.container_type, 40),
      heat_loss_temp: htt === "bad" ? null : htt,
      is_hidden_row: s.is_hidden_row === true,
      editable_at_coa: s.editable_at_coa === true,
      is_calculation_input: s.is_calculation_input === true,
      sort_order: n,
      needs_verification: false,
      is_active: true,
      created_by: userId,
    });
  }
  return { ok: true, rows };
}
/** Insert/update the party's main ship-to (sort_order 1). Never throws. */
export async function saveMainShipTo(
  db: ReturnType<typeof serviceDb>, partyCode: string, customerName: string, shipTo: string, userId: string,
): Promise<void> {
  try {
    const address = shipTo.split("\n").map((l) => l.trim()).filter(Boolean).join("\n");
    if (!address) return;
    const label = address.split("\n")[0].slice(0, 60) || customerName;
    const { data: cur } = await db.from("party_ship_to_addresses").select("id")
      .eq("party_code", partyCode).eq("sort_order", 1).maybeSingle();
    if (cur?.id) {
      await db.from("party_ship_to_addresses").update({ label, address, is_active: true }).eq("id", cur.id);
    } else {
      await db.from("party_ship_to_addresses").insert({ party_code: partyCode, label, address, sort_order: 1, is_active: true, created_by: userId });
    }
  } catch (e) {
    console.error("[parties] ship-to not saved:", e instanceof Error ? e.message : e);
  }
}
