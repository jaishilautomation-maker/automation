// =============================================================================
// POST /api/parties/delete
//
// Removes a party that was added through "Add Party" (parties.is_custom = true)
// from every dropdown. It is a soft delete: the party and its specs are marked
// inactive, so past batches, COAs and reports that refer to it stay intact.
// Built-in parties are refused.
// =============================================================================
import { NextResponse, type NextRequest } from "next/server";
import { authorize, serviceDb, str } from "@/lib/parties/server";
export async function POST(req: NextRequest) {
  const auth = await authorize();
  if (!auth.ok) return NextResponse.json({ ok: false, error: auth.error }, { status: auth.status });
  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return NextResponse.json({ ok: false, error: "Invalid request." }, { status: 400 }); }
  const partyCode = str(body.partyCode, 40);
  if (!partyCode) return NextResponse.json({ ok: false, error: "Party code is required." }, { status: 400 });
  const db = serviceDb();
  const { data: party, error: gErr } = await db.from("parties").select("party_code, is_custom").eq("party_code", partyCode).maybeSingle();
  if (gErr) return NextResponse.json({ ok: false, error: "Party deleting needs migration 133 (parties.is_custom)." }, { status: 409 });
  if (!party) return NextResponse.json({ ok: false, error: "Party not found." }, { status: 404 });
  if (party.is_custom !== true) return NextResponse.json({ ok: false, error: "Only parties added with Add Party can be deleted here." }, { status: 403 });
  const { error: sErr } = await db.from("coa_customer_specs").update({ is_active: false }).eq("party_code", partyCode);
  if (sErr) return NextResponse.json({ ok: false, error: `Could not remove specs: ${sErr.message}` }, { status: 500 });
  await db.from("party_ship_to_addresses").update({ is_active: false }).eq("party_code", partyCode);
  const { error: pErr } = await db.from("parties").update({ is_active: false }).eq("party_code", partyCode);
  if (pErr) return NextResponse.json({ ok: false, error: `Could not remove party: ${pErr.message}` }, { status: 500 });
  return NextResponse.json({ ok: true, partyCode });
}
