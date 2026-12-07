// =============================================================================
// GET /api/warmup
//
// Keepalive endpoint hit by Vercel Cron every 10 minutes.
// Prevents the serverless runtime from going cold so that the SMS hook
// (which Supabase calls with a 5-second timeout) responds in time.
// =============================================================================
import { NextResponse } from "next/server";

export async function GET(): Promise<NextResponse> {
  return NextResponse.json({ ok: true, ts: new Date().toISOString() });
}
