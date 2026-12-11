import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";
/** Liveness: the process answers. No database call, no configuration details. */
export function GET() { return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } }); }
