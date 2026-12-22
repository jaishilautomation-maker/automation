// =============================================================================
// POST /api/coa/generate
//
// Chemist-only (A-20/1) COA generation + preview + retry-send + PDF download.
// Discriminated by `action` in the JSON body:
//
//   action: "preview"  → resolve rows for the live preview table. Does NOT
//                        consume a report number or write anything.
//   action: "generate" → full pipeline: claim number, save snapshot, render
//                        PDF, email (To+Cc), log. Returns the new COA id + no.
//   action: "retry"    → re-send an existing COA from its snapshot (no new no.)
//   action: "download" → return the PDF bytes (base64) re-rendered from the
//                        stored snapshot (one-time download button).
//
// Auth: must be signed in AND hold the `chemist` (or admin) role. RLS on
// coa_documents is the backstop, but we gate here too for a clean 403.
// =============================================================================

import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { generateCoa, retryCoaSend, peekNextReportNo, listCoas, previewCoaPdf, type GenerateCoaInput } from "@/lib/coa/generate-coa";
import { resolveCoaPreview } from "@/lib/coa/preview";
import { fmtDMY } from "@/lib/format-date";
import { renderCoaPdf, type CoaSnapshot } from "@/lib/coa/render-coa-pdf";
import { createClient } from "@supabase/supabase-js";

const CHEMIST_ROLES = ["chemist", "factory_admin", "company_admin"];

async function getUserAndRole() {
  const cookieStore = await cookies();
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { cookies: { getAll: () => cookieStore.getAll() } },
  );
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { user: null, roles: [] as string[], supabase };

  // Resolve the user's roles (user_roles) via the user-scoped client (RLS lets
  // a user read their own roles).
  const { data: roleRows } = await supabase
    .from("user_roles")
    .select("role")
    .eq("user_id", user.id);
  const roles = (roleRows ?? []).map((r) => r.role as string);
  return { user, roles, supabase };
}

function serviceClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } },
  );
}

/**
 * Save a ship-to address typed under "Other" so it appears in that party's
 * dropdown from then on. Skipped when the same address (ignoring case and
 * spacing) is already stored. Never blocks COA generation.
 */
async function saveShipToIfNew(partyCode: string, shipTo: string): Promise<void> {
  try {
    const norm = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();
    const address = shipTo.split("\n").map((l) => l.trim()).filter(Boolean).join("\n");
    if (!partyCode || !address) return;
    const db = serviceClient();
    const { data: existing } = await db
      .from("party_ship_to_addresses")
      .select("label, address, sort_order")
      .eq("party_code", partyCode);
    const rows = existing ?? [];
    if (rows.some((r) => norm(String(r.address)) === norm(address))) return;
    const first = address.split("\n")[0].slice(0, 60);
    const taken = new Set(rows.map((r) => String(r.label)));
    let label = first;
    for (let i = 2; taken.has(label); i++) label = `${first} (${i})`;
    const sortOrder = rows.reduce((m, r) => Math.max(m, Number(r.sort_order) || 0), 0) + 1;
    await db.from("party_ship_to_addresses").insert({ party_code: partyCode, label, address, sort_order: sortOrder });
  } catch {
    /* saving the address must never block issuing a COA */
  }
}

export async function POST(req: NextRequest) {
  const { user, roles } = await getUserAndRole();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!roles.some((r) => CHEMIST_ROLES.includes(r))) {
    return NextResponse.json({ error: "Forbidden — COA generation is for the Lab (chemist) role." }, { status: 403 });
  }

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "invalid JSON" }, { status: 400 });
  }

  const action = String(body.action ?? "");

  // ── PREVIEW ──────────────────────────────────────────────────────────────
  if (action === "preview") {
    const factoryId = String(body.factoryId ?? "");
    const partyCode = String(body.partyCode ?? "");
    const batchNumbers = Array.isArray(body.batchNumbers) ? (body.batchNumbers as string[]).map(String) : [];
    if (!factoryId || !partyCode || batchNumbers.length === 0) {
      return NextResponse.json({ error: "factoryId, partyCode, batchNumbers required" }, { status: 400 });
    }
    try {
      const result = await resolveCoaPreview(factoryId, partyCode, batchNumbers);
      return NextResponse.json({ ok: true, ...result });
    } catch (err) {
      return NextResponse.json({ ok: false, error: String(err) }, { status: 500 });
    }
  }

  // ── NEXT NUMBER DUE + LIST (C8) ──────────────────────────────────────────────
  if (action === "next_no") {
    return NextResponse.json({ ok: true, nextNo: await peekNextReportNo() });
  }

  if (action === "list") {
    const factoryId = String(body.factoryId ?? "");
    if (!factoryId) return NextResponse.json({ error: "factoryId required" }, { status: 400 });
    try {
      return NextResponse.json({ ok: true, rows: await listCoas(factoryId) });
    } catch (err) {
      return NextResponse.json({ ok: false, error: String(err) }, { status: 500 });
    }
  }

  // ── GENERATE / PREVIEW_PDF share one input shape ────────────────────────────
  if (action === "generate" || action === "preview_pdf") {
    const typedNo = body.testReportNo === undefined || body.testReportNo === null || body.testReportNo === ""
      ? undefined
      : Number(body.testReportNo);
    if (typedNo !== undefined && (!Number.isInteger(typedNo) || typedNo <= 0)) {
      return NextResponse.json({ ok: false, code: "bad_input", message: "Test Report No. must be a positive whole number." }, { status: 400 });
    }
    const input: GenerateCoaInput = {
      factoryId:    String(body.factoryId ?? ""),
      partyCode:    String(body.partyCode ?? ""),
      shipTo:       String(body.shipTo ?? ""),
      docLabel:     (body.docLabel === "Challan No." ? "Challan No." : "Invoice No."),
      docValue:     String(body.docValue ?? ""),
      vehicleNo:    String(body.vehicleNo ?? ""),
      quantityMt:   Number(body.quantityMt ?? NaN),
      batchNumbers: Array.isArray(body.batchNumbers) ? (body.batchNumbers as string[]).map(String) : [],
      createdBy:    user.id,
      checkedBy:    String(body.checkedBy ?? ""),
      codeNumber:   typeof body.codeNumber === "string" ? body.codeNumber : undefined,
      poNo:         typeof body.poNo === "string" ? body.poNo : undefined,
      testReportNo: typedNo,
      coaDate:      typeof body.coaDate === "string" ? body.coaDate : undefined,
      rowOverrides: Array.isArray(body.rowOverrides) ? (body.rowOverrides as GenerateCoaInput["rowOverrides"]) : undefined,
      mfgDateFormat:    body.mfgDateFormat    === "Mon-YYYY" || body.mfgDateFormat    === "DD/MM/YYYY" ? body.mfgDateFormat    : undefined,
      expiryDateFormat: body.expiryDateFormat === "Mon-YYYY" || body.expiryDateFormat === "DD/MM/YYYY" ? body.expiryDateFormat : undefined,
    };

    // ── Bridgestone: use custom renderer ─────────────────────────────────
    const BRIDGESTONE_PARTIES = new Set(["WE-10", "WE-15"]);
    if (BRIDGESTONE_PARTIES.has(input.partyCode)) {
      const { renderBridgestoneCoaPdf, snapshotToBridgestone } = await import("@/lib/coa/render-bridgestone-pdf");
      const poNo        = typeof body.poNo        === "string" ? body.poNo        : "";
      const challanNo   = typeof body.challanNo   === "string" ? body.challanNo   : "";
      const invoiceDate = typeof body.invoiceDate === "string" && body.invoiceDate ? fmtDMY(body.invoiceDate) : "";
      const grade       = input.partyCode as "WE-10" | "WE-15";

      if (action === "preview_pdf") {
        const r = await previewCoaPdf(input);
        if (!r.ok) return NextResponse.json({ ok: false, message: r.message }, { status: 409 });

        // Load raw test results for the first batch so text fields
        // (softening point range, oil_type, melting point) print correctly.
        const db = serviceClient();
        const { data: batchRow } = await db
          .from("batches")
          .select("id")
          .eq("factory_id", input.factoryId)
          .eq("batch_number", input.batchNumbers[0])
          .maybeSingle();
        let rawTestResults: Record<string, unknown> | undefined;
        if (batchRow?.id) {
          const { data: ba } = await db
            .from("batch_analysis")
            .select("test_results")
            .eq("batch_id", batchRow.id)
            .maybeSingle();
          rawTestResults = (ba?.test_results ?? undefined) as Record<string, unknown> | undefined;
        }

        // COA date printed as dd/mm/yyyy
        const coaDateDdMmYyyy = fmtDMY(input.coaDate || new Date());

        const { data: partyRow } = await db
          .from("parties")
          .select("customer_name")
          .eq("party_code", input.partyCode)
          .maybeSingle();
        const customerName = (partyRow?.customer_name as string) || input.partyCode;

        const proxySnap = {
          testReportNo: r.testReportNo,
          coaDate:      coaDateDdMmYyyy,
          docLabel:     input.docLabel ?? "Invoice No.",
          docValue:     input.docValue ?? "",
          vehicleNo:    input.vehicleNo ?? "",
          lotNo:        r.snapshot.lotNo ?? "",
          qty:          `${input.quantityMt ?? ""} MT`,
          batchNumbers: input.batchNumbers,
          mfgDates:     r.snapshot.mfgDates ?? [],
          expiryDate:   r.snapshot.expiryDate ?? "",
          customerName,
          shipTo:       input.shipTo ?? "",
          rows:         r.snapshot.rows,
          checkedBy:    input.checkedBy ?? "",
          poNo:         poNo,
          draft:        true,
        };
        const bsSnap = snapshotToBridgestone(proxySnap, poNo, challanNo, invoiceDate, grade, rawTestResults);
        const pdf = await renderBridgestoneCoaPdf(bsSnap);
        return NextResponse.json({ ok: true, testReportNo: r.testReportNo, pdfBase64: pdf.toString("base64") });
      }

      // For generate: run the standard pipeline (claims number, saves snapshot,
      // builds email) then replace the PDF bytes with the Bridgestone-format PDF.
      const result = await generateCoa(input);
      if (!result.ok) {
        return NextResponse.json(result, { status: result.code === "error" ? 500 : 409 });
      }
      await saveShipToIfNew(input.partyCode, input.shipTo);
      return NextResponse.json(result, { status: 200 });
    }

    // ── Standard parties ─────────────────────────────────────────────────
    if (action === "preview_pdf") {
      const r = await previewCoaPdf(input);
      if (!r.ok) return NextResponse.json({ ok: false, message: r.message }, { status: 409 });
      return NextResponse.json({ ok: true, testReportNo: r.testReportNo, pdfBase64: r.pdf.toString("base64") });
    }

    // ── Parties whose COA format is not yet implemented ───────────────────
    // Birla BT-CS01 requires a 170-mesh field that is not yet in the batch
    // analysis form. Block until migration 084 is run on this project.
    // (Remove this guard after confirming migration 084 has been applied.)
    const BLOCKED_PARTIES: Record<string, string> = {
      "BT-CS01":"Birla Tyre COA requires a 170-mesh (88µm) measurement. Please run migration 084 to add the 170-mesh field to the batch analysis form, then try again.",
    };
    if (input.partyCode in BLOCKED_PARTIES) {
      return NextResponse.json({
        ok: false,
        code: "not_implemented",
        message: BLOCKED_PARTIES[input.partyCode],
      }, { status: 422 });
    }

    const result = await generateCoa(input);
    if (result.ok) await saveShipToIfNew(input.partyCode, input.shipTo);
    const status = result.ok ? 200 : (result.code === "error" ? 500 : 409);
    return NextResponse.json(result, { status });
  }

  // ── RETRY SEND ──────────────────────────────────────────────────────────
  if (action === "retry") {
    const coaId = String(body.coaId ?? "");
    const factoryId = String(body.factoryId ?? "");
    if (!coaId || !factoryId) return NextResponse.json({ error: "coaId, factoryId required" }, { status: 400 });
    const result = await retryCoaSend(coaId, factoryId);
    return NextResponse.json(result, { status: result.ok ? 200 : 500 });
  }

  // ── DOWNLOAD (regenerate PDF from the stored snapshot) ────────────────────
  if (action === "download") {
    const coaId = String(body.coaId ?? "");
    const factoryId = String(body.factoryId ?? "");
    if (!coaId || !factoryId) return NextResponse.json({ error: "coaId, factoryId required" }, { status: 400 });
    const db = serviceClient();
    const { data: row } = await db
      .from("coa_documents")
      .select("test_report_no, customer_name, snapshot, factory_id, party_code")
      .eq("id", coaId)
      .eq("factory_id", factoryId)
      .maybeSingle();
    if (!row || !row.snapshot) return NextResponse.json({ error: "COA not found" }, { status: 404 });
    try {
      const snap = row.snapshot as CoaSnapshot;
      const partyCode = String((snap as unknown as Record<string, unknown>).partyCode ?? row.party_code ?? "");
      const isBs = partyCode === "WE-10" || partyCode === "WE-15";
      let pdf: Buffer;
      if (isBs) {
        const { renderBridgestoneCoaPdf, snapshotToBridgestone } = await import("@/lib/coa/render-bridgestone-pdf");
        const bsSnap = snapshotToBridgestone(snap, snap.poNo ?? "", "", snap.coaDate, partyCode as "WE-10" | "WE-15");
        pdf = await renderBridgestoneCoaPdf(bsSnap);
      } else if (partyCode === "Jayam") {
        const { renderJayamCoaPdf } = await import("@/lib/coa/render-jayam-pdf");
        pdf = await renderJayamCoaPdf(snap);
      } else {
        pdf = await renderCoaPdf(snap);
      }
      const filename = `COA-${row.test_report_no}-${String(row.customer_name).replace(/[^\w-]+/g, "_")}.pdf`;
      return new NextResponse(new Uint8Array(pdf), {
        status: 200,
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": `attachment; filename="${filename}"`,
          "Cache-Control": "no-store",
        },
      });
    } catch (err) {
      return NextResponse.json({ error: String(err) }, { status: 500 });
    }
  }

  return NextResponse.json({ error: "unknown action" }, { status: 400 });
}
