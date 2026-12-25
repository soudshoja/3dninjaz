import { NextResponse, type NextRequest } from "next/server";
import { guarded, NO_STORE } from "../guard";
import { getCounterToDate, getCounterToday } from "@/lib/pos-counter";

export const dynamic = "force-dynamic";

export function GET(req: NextRequest) {
  return guarded(async () => {
    try {
      const event = req.nextUrl.searchParams.get("event");
      // An event's list already holds all its days. The shop counter's holds today only, so it needs the total to date.
      const [sales, toDate] = await Promise.all([getCounterToday(event), event ? null : getCounterToDate()]);
      return NextResponse.json({ ok: true, sales, toDate }, { headers: NO_STORE });
    } catch (e) {
      console.error("[pos] today failed", e);
      return NextResponse.json({ ok: false, error: "Could not load today." }, { status: 500, headers: NO_STORE });
    }
  });
}
