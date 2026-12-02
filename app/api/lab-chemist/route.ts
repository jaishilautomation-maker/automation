import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { BUILT_IN_CHEMISTS } from "@/lib/lab-qc/analysis-by";

// =============================================================================
// POST /api/lab-chemist
//
// Adds a user-entered chemist name to the lab_chemists table (migration 082).
// The name is scoped to the caller's active factory.
//
//   Body: { name: string; factoryId: string }
//
// Role check: chemist, lab_manager, factory_admin, company_admin.
// Writes are done with the service role after the session and role are verified.
// =============================================================================

export const runtime = "nodejs";

const ALLOWED_ROLES = ["chemist", "lab_manager", "factory_admin", "company_admin"];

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

export async function POST(req: NextRequest) {
  try {
    const user = await sessionUser();
    if (!user) return fail("Unauthorized", 401);

    let body: { name?: string; factoryId?: string };
    try { body = await req.json() as { name?: string; factoryId?: string }; }
    catch { return fail("Invalid request."); }

    const name = (body.name ?? "").trim();
    if (!name || name.length < 2)   return fail("Name must be at least 2 characters.");
    if (name.length > 80)           return fail("Name is too long (max 80 characters).");
    const factoryId = body.factoryId;
    if (!factoryId)                 return fail("factoryId is required.");

    // Reject built-in names (case-insensitive).
    if ((BUILT_IN_CHEMISTS as readonly string[]).some(n => n.toLowerCase() === name.toLowerCase())) {
      return fail("That name is already in the built-in list.", 409);
    }

    const sb = service();

    // Role check.
    const { data: roles } = await sb.from("user_roles").select("role, factory_id")
      .eq("user_id", user.id);
    const hasRole = (roles ?? []).some(r =>
      ALLOWED_ROLES.includes(String(r.role)) &&
      (r.factory_id === factoryId || r.factory_id === null)
    );
    if (!hasRole) return fail("Your role cannot add chemist names.", 403);

    // Insert — the unique constraint on (factory_id, lower(name)) handles duplicates.
    const { data, error } = await sb
      .from("lab_chemists")
      .insert({ factory_id: factoryId, name, created_by: user.id })
      .select("id, name")
      .single();

    if (error) {
      if (error.code === "23505") return fail("That name already exists.", 409);
      return fail("Could not save: " + error.message, 500);
    }

    return NextResponse.json({ ok: true, chemist: data });
  } catch (e) {
    return fail(e instanceof Error ? e.message : "Server error", 500);
  }
}
