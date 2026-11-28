import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import {
  CUSTOM_PRODUCT_ROLES, newCode, normaliseName, paramKey, specTextFor, validateCustom,
  type CustomKind, type CustomParam,
} from "@/lib/lab-qc/custom-product";

// =============================================================================
// POST /api/custom-product
//
// "Add new product" from any product / raw material dropdown. A signed-in user
// with a working role can add a customised product (or raw material) and its
// own specification parameters, and edit the specs of a product that was added
// this way. Built-in products are never touched here.
//
//   { action: "create", kind: "material" | "product", name, params[] }
//   { action: "update", kind, id, name?, params[] }      (custom items only)
//
// The tables are admin-write under RLS, so the writes use the service role AFTER
// the caller's session and role have been checked here.
// =============================================================================

export const runtime = "nodejs";

interface Body {
  action?: "create" | "update";
  kind?: CustomKind;
  id?: string;
  name?: string;
  params?: CustomParam[];
}

function service() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } },
  );
}

async function sessionUser() {
  const cookieStore = await cookies();
  const sb = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { cookies: { getAll: () => cookieStore.getAll(), setAll: () => {} } },
  );
  const { data: { user } } = await sb.auth.getUser();
  return user;
}

function fail(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status });
}

const MIGRATION_HINT =
  "Custom products are not set up yet: run migration 043 on the A-20 Supabase project.";

/** Escape LIKE wildcards so a name is matched literally (case-insensitive via ilike). */
function likeLiteral(s: string): string {
  return s.replace(/[\\%_]/g, "\\$&");
}

export async function POST(req: NextRequest) {
  try {
    const user = await sessionUser();
    if (!user) return fail("Unauthorized", 401);

    let body: Body;
    try { body = (await req.json()) as Body; } catch { return fail("Invalid request."); }

    const kind = body.kind;
    if (kind !== "material" && kind !== "product") return fail("Unknown kind.");
    if (body.action !== "create" && body.action !== "update") return fail("Unknown action.");

    const sb = service();

    // ---- role check -------------------------------------------------------
    const { data: roleRows } = await sb.from("user_roles").select("role").eq("user_id", user.id);
    if (!(roleRows ?? []).some(r => CUSTOM_PRODUCT_ROLES.includes(String(r.role)))) {
      return fail("Your role cannot add products.", 403);
    }

    const params = Array.isArray(body.params) ? body.params : [];
    if (!params.every(p => p && typeof p === "object" && typeof p.label === "string" && typeof p.specText === "string")) {
      return fail("Invalid parameter list.");
    }
    const table = kind === "material" ? "materials" : "products";
    const fk    = kind === "material" ? "material_id" : "product_id";

    // ------------------------------------------------------------------
    // CREATE
    // ------------------------------------------------------------------
    if (body.action === "create") {
      const name = normaliseName(body.name ?? "");
      const errors = validateCustom({ name, params });
      if (errors.length) return fail(errors[0]);

      // Name must be new (any product / material, case-insensitive).
      const dup = await sb.from(table).select("id").ilike("name", likeLiteral(name)).limit(1);
      if (dup.error) return fail(dup.error.message.includes("is_custom") ? MIGRATION_HINT : dup.error.message, 500);
      if ((dup.data ?? []).length > 0) return fail(`"${name}" already exists. Select it from the list instead.`, 409);

      // Insert the item (retry on the rare code collision).
      let item: { id: string; code: string; name: string } | null = null;
      for (let attempt = 0; attempt < 3 && !item; attempt++) {
        const code = newCode(name);
        const row: Record<string, unknown> = kind === "material"
          ? { code, name, is_active: true, is_a20_rm: true, is_custom: true, created_by: user.id, spec_no: "Custom" }
          : { code, name, is_active: true, is_trial_only: false, is_custom: true, created_by: user.id };
        const ins = await sb.from(table).insert(row).select("id, code, name").single();
        if (!ins.error && ins.data) { item = ins.data as { id: string; code: string; name: string }; break; }
        const msg = ins.error?.message ?? "";
        if (/is_custom|is_a20_rm|created_by/.test(msg)) return fail(MIGRATION_HINT, 503);
        if (!/duplicate|unique/i.test(msg)) return fail("Could not save: " + msg, 500);
      }
      if (!item) return fail("Could not generate a unique code. Try again.", 500);

      const err = await writeParams(sb, kind, fk, item, params, new Set(), user.id);
      if (err) return fail(err, 500);
      return NextResponse.json({ ok: true, item: { ...item, kind } });
    }

    // ------------------------------------------------------------------
    // UPDATE (custom items only)
    // ------------------------------------------------------------------
    const id = body.id;
    if (!id) return fail("Missing id.");
    const cur = await sb.from(table).select("id, code, name, is_custom").eq("id", id).maybeSingle();
    if (cur.error) return fail(cur.error.message.includes("is_custom") ? MIGRATION_HINT : cur.error.message, 500);
    if (!cur.data) return fail("Not found.", 404);
    if (!cur.data.is_custom) return fail("Only products added with \"Add new product\" can be edited here.", 403);

    let name = cur.data.name as string;
    if (body.name !== undefined) {
      name = normaliseName(body.name);
      if (name.toLowerCase() !== (cur.data.name as string).toLowerCase()) {
        const dup = await sb.from(table).select("id").ilike("name", likeLiteral(name)).neq("id", id).limit(1);
        if ((dup.data ?? []).length > 0) return fail(`"${name}" already exists.`, 409);
      }
    }
    const errors = validateCustom({ name, params });
    if (errors.length) return fail(errors[0]);

    if (name !== cur.data.name) {
      const up = await sb.from(table).update({ name }).eq("id", id);
      if (up.error) return fail("Could not rename: " + up.error.message, 500);
    }

    const existing = await sb.from("qc_test_definitions").select("test_key")
      .eq(fk, id).eq("phase", "none").like("test_key", "custom\\_%");
    const taken = new Set((existing.data ?? []).map(r => String(r.test_key)));

    const err = await writeParams(sb, kind, fk, { id, code: cur.data.code as string, name }, params, taken, user.id);
    if (err) return fail(err, 500);
    return NextResponse.json({ ok: true, item: { id, code: cur.data.code, name, kind } });
  } catch (e) {
    return fail(e instanceof Error ? e.message : "Server error", 500);
  }
}

/**
 * Create / update the QC fields and specification rows of a custom item.
 * Parameters that existed before and are no longer listed are switched off
 * (is_active = false), never deleted, so saved results keep their meaning.
 */
async function writeParams(
  sb: ReturnType<typeof service>,
  kind: CustomKind,
  fk: "material_id" | "product_id",
  item: { id: string; code: string; name: string },
  params: CustomParam[],
  existingKeys: Set<string>,
  userId: string,
): Promise<string | null> {
  void userId;
  const taken = new Set(existingKeys);
  const keep = new Set<string>();

  for (let i = 0; i < params.length; i++) {
    const p = params[i];
    const label = p.label.trim();
    const unit = (p.unit ?? "").trim() || null;
    const key = p.key && existingKeys.has(p.key) ? p.key : paramKey(label, taken);
    taken.add(key);
    keep.add(key);
    const sort = (i + 1) * 10;

    // --- field definition ---
    const found = await sb.from("qc_test_definitions").select("id")
      .eq(fk, item.id).eq("phase", "none").eq("test_key", key).maybeSingle();
    if (found.data) {
      const u = await sb.from("qc_test_definitions").update({
        label, unit, input_type: p.type, sort_order: sort, is_active: true, section_label: "Custom",
      }).eq("id", found.data.id);
      if (u.error) return "Could not save a parameter: " + u.error.message;
    } else {
      const ins = await sb.from("qc_test_definitions").insert({
        [fk]: item.id, phase: "none", test_key: key, label, unit, input_type: p.type,
        sort_order: sort, is_calculated: false, is_active: true, section_label: "Custom",
      });
      if (ins.error) return "Could not save a parameter: " + ins.error.message;
    }

    // --- specification limit (only when there is something to check or show) ---
    const hasLimit = p.type === "number" ? (p.min != null || p.max != null) : p.specText.trim() !== "";
    const min = p.type === "number" ? p.min : null;
    const max = p.type === "number" ? p.max : null;
    const text = specTextFor(p);

    if (kind === "material") {
      if (hasLimit) {
        const s = await sb.from("rm_qc_specs").upsert({
          material_id: item.id, test_key: key, parameter_label: label, unit,
          min_value: min, max_value: max, spec_text: text, expected_value: null,
          sort_order: sort, is_active: true, needs_verification: false,
        }, { onConflict: "material_id,test_key" });
        if (s.error) return "Could not save a specification: " + s.error.message;
      } else {
        await sb.from("rm_qc_specs").update({ is_active: false }).eq("material_id", item.id).eq("test_key", key);
      }
    } else {
      if (hasLimit) {
        const s = await sb.from("product_qc_specs").upsert({
          product_code: item.code, phase: "none", test_key: key, parameter_label: label, unit,
          min_value: min, max_value: max, spec_text: p.type === "text" ? text : null,
          needs_verification: false, is_active: true, coa_source: "custom",
        }, { onConflict: "product_code,phase,test_key" });
        if (s.error) return "Could not save a specification: " + s.error.message;
      } else {
        await sb.from("product_qc_specs").update({ is_active: false })
          .eq("product_code", item.code).eq("phase", "none").eq("test_key", key);
      }
    }
  }

  // Parameters removed by the user: switch off (history stays).
  for (const key of existingKeys) {
    if (keep.has(key)) continue;
    await sb.from("qc_test_definitions").update({ is_active: false })
      .eq(fk, item.id).eq("phase", "none").eq("test_key", key);
    if (kind === "material") {
      await sb.from("rm_qc_specs").update({ is_active: false }).eq("material_id", item.id).eq("test_key", key);
    } else {
      await sb.from("product_qc_specs").update({ is_active: false })
        .eq("product_code", item.code).eq("phase", "none").eq("test_key", key);
    }
  }
  return null;
}
