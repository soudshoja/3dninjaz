import { NextResponse, type NextRequest } from "next/server";
import { guarded, NO_STORE } from "../guard";
import { getCounterToday } from "@/lib/pos-counter";

export const dynamic = "force-dynamic";

export function GET(req: NextRequest) {
  return guarded(async () => {
    try {
      return NextResponse.json({ ok: true, sales: await getCounterToday(req.nextUrl.searchParams.get("event")) }, { headers: NO_STORE });
    } catch (e) {
      console.error("[pos] today failed", e);
      return NextResponse.json({ ok: false, error: "Could not load today." }, { status: 500, headers: NO_STORE });
    }
  });
}
