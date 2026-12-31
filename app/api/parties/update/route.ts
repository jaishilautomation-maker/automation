// =============================================================================
// POST /api/parties/update
//
// Edits a party that was added through "Add Party" (parties.is_custom = true):
// customer name, Code No., main ship-to and the full list of specs. Built-in
// parties are refused. The old spec rows are replaced; if the new rows cannot
// be saved the old ones are put back.
// =============================================================================
import { NextResponse, type NextRequest } from "next/server";
import { authorize, parseSpecs, saveMainShipTo, serviceDb, str } from "@/lib/parties/server";
export async function POST(req: NextRequest) {
  const auth = await authorize();
  if (!auth.ok) return NextResponse.json({ ok: false, error: auth.error }, { status: auth.status });
  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return NextResponse.json({ ok: false, error: "Invalid request." }, { status: 400 }); }
  const partyCode = str(body.partyCode, 40);
  const customerName = str(body.customerName, 150);
  if (!partyCode) return NextResponse.json({ ok: false, error: "Party code is required." }, { status: 400 });
  if (!customerName) return NextResponse.json({ ok: false, error: "Customer name is required." }, { status: 400 });
  const db = serviceDb();
  const { data: party, error: gErr } = await db.from("parties").select("party_code, is_custom").eq("party_code", partyCode).maybeSingle();
  if (gErr) return NextResponse.json({ ok: false, error: "Party editing needs migration 133 (parties.is_custom)." }, { status: 409 });
  if (!party) return NextResponse.json({ ok: false, error: "Party not found." }, { status: 404 });
  if (party.is_custom !== true) return NextResponse.json({ ok: false, error: "Only parties added with Add Party can be edited here." }, { status: 403 });
  const parsed = parseSpecs(body.specs, partyCode, customerName, auth.userId);
  if (!parsed.ok) return NextResponse.json({ ok: false, error: parsed.error }, { status: 400 });
  const { data: old, error: oErr } = await db.from("coa_customer_specs").select("*").eq("party_code", partyCode);
  if (oErr) return NextResponse.json({ ok: false, error: `Could not read current specs: ${oErr.message}` }, { status: 500 });
  const { error: dErr } = await db.from("coa_customer_specs").delete().eq("party_code", partyCode);
  if (dErr) return NextResponse.json({ ok: false, error: `Could not replace specs: ${dErr.message}` }, { status: 500 });
  const { error: iErr } = await db.from("coa_customer_specs").insert(parsed.rows);
  if (iErr) {
    if (old && old.length > 0) await db.from("coa_customer_specs").insert(old);
    return NextResponse.json({ ok: false, error: `Could not save specifications: ${iErr.message}` }, { status: 500 });
  }
  await db.from("parties").update({
    customer_name: customerName,
    code_number: str(body.codeNumber, 40),
    default_ship_to: str(body.shipTo, 600),
  }).eq("party_code", partyCode);
  const shipTo = str(body.shipTo, 600);
  if (shipTo) await saveMainShipTo(db, partyCode, customerName, shipTo, auth.userId);
  return NextResponse.json({ ok: true, partyCode });
}
