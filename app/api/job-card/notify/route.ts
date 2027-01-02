import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { notifyA20JobCardStage } from "@/lib/notifications/a20-jobcard";

// =============================================================================
// POST /api/job-card/notify   { jobCardId }
//
// Called by the A-20 job card screens right after a save. Sends the email and
// WhatsApp for the card's current stage (see lib/notifications/a20-jobcard.ts).
// The caller must be logged in and able to read the card (RLS); the message is
// built from the database, never from the request body.
// Always answers 200 for a valid request: notification problems are logged
// server-side and must never affect the save the user just made.
// =============================================================================

export async function POST(req: NextRequest) {
  try {
    const cookieStore = await cookies();
    const supabase = createServerClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      { cookies: { getAll: () => cookieStore.getAll() } },
    );
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const body = (await req.json()) as { jobCardId?: string };
    if (!body.jobCardId) return NextResponse.json({ error: "jobCardId required" }, { status: 400 });

    // RLS check: the user must be able to see this card.
    const { data: visible } = await supabase
      .from("production_job_cards").select("id").eq("id", body.jobCardId).maybeSingle();
    if (!visible) return NextResponse.json({ error: "Not found" }, { status: 404 });

    await notifyA20JobCardStage(body.jobCardId);
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("[api/job-card/notify]", err);
    return NextResponse.json({ ok: false });
  }
}
