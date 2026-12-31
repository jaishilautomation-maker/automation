// =============================================================================
// POST /api/parties/create
//
// Adds a new customer (party) with its COA specification from the Batch
// Analysis form ("Add Party"). Writes to Supabase, so the party, its ship-to
// and its specs are shared by every user and every deployment of this project.
// The COA, mail report, dashboard and Generate COA all read these tables, so the
// new party works everywhere without any code change.
//
// Auth: chemist / lab_manager / factory_admin / company_admin (see
// lib/parties/server.ts). Never overwrites: an existing party code is refused.
// If the specs cannot be saved the new party is removed again.
// =============================================================================
import { NextResponse, type NextRequest } from "next/server";
import { authorize, parseSpecs, saveMainShipTo, serviceDb, str, CODE_RE } from "@/lib/parties/server";
export async function POST(req: NextRequest) {
  const auth = await authorize();
  if (!auth.ok) return NextResponse.json({ ok: false, error: auth.error }, { status: auth.status });
  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return NextResponse.json({ ok: false, error: "Invalid request." }, { status: 400 }); }
  const partyCode = str(body.partyCode, 40);
  const customerName = str(body.customerName, 150);
  const codeNumber = str(body.codeNumber, 40);
  const shipTo = str(body.shipTo, 600);
  if (!partyCode || !CODE_RE.test(partyCode)) {
    return NextResponse.json({ ok: false, error: "Party code must be 1-40 letters, digits, space . _ - /" }, { status: 400 });
  }
  if (!customerName) return NextResponse.json({ ok: false, error: "Customer name is required." }, { status: 400 });
  const parsed = parseSpecs(body.specs, partyCode, customerName, auth.userId);
  if (!parsed.ok) return NextResponse.json({ ok: false, error: parsed.error }, { status: 400 });
  const db = serviceDb();
  // Refuse a code that already exists (case-insensitive) so nothing is overwritten.
  const { data: all } = await db.from("parties").select("party_code, is_active");
  const clash = (all ?? []).find((p) => String(p.party_code).toLowerCase() === partyCode.toLowerCase());
  if (clash) {
    return NextResponse.json({
      ok: false,
      error: clash.is_active === false
        ? `Party "${partyCode}" was deleted earlier. Use a different code.`
        : `Party "${partyCode}" already exists.`,
    }, { status: 409 });
  }
  const base = { party_code: partyCode, customer_name: customerName, code_number: codeNumber, default_ship_to: shipTo, is_active: true };
  let needsMigration = false;
  let { error: pErr } = await db.from("parties").insert({ ...base, is_custom: true });
  if (pErr && /is_custom/i.test(pErr.message)) {
    // Migration 133 not applied yet: save the party anyway; it cannot be edited/deleted from the form until then.
    needsMigration = true;
    ({ error: pErr } = await db.from("parties").insert(base));
  }
  if (pErr) return NextResponse.json({ ok: false, error: `Could not save party: ${pErr.message}` }, { status: 500 });
  const { error: sErr } = await db.from("coa_customer_specs").insert(parsed.rows);
  if (sErr) {
    await db.from("parties").delete().eq("party_code", partyCode);
    return NextResponse.json({ ok: false, error: `Could not save specifications: ${sErr.message}` }, { status: 500 });
  }
  if (shipTo) await saveMainShipTo(db, partyCode, customerName, shipTo, auth.userId);
  return NextResponse.json({ ok: true, partyCode, needsMigration });
}
