import { NextResponse, type NextRequest } from "next/server";
import { guarded, NO_STORE } from "../guard";
import { getCounterDayReport } from "@/lib/pos-counter";

export const dynamic = "force-dynamic";

/** One day of counter sales for the till: /api/pos/report?day=YYYY-MM-DD (Malaysia time). */
export function GET(req: NextRequest) {
  return guarded(async () => {
    try {
      const report = await getCounterDayReport(req.nextUrl.searchParams.get("day") ?? "");
      if (!report) return NextResponse.json({ ok: false, error: "The till shows the last 90 days. Older sales are in Accounting." }, { status: 400, headers: NO_STORE });
      return NextResponse.json({ ok: true, report }, { headers: NO_STORE });
    } catch (e) {
      console.error("[pos] report failed", e);
      return NextResponse.json({ ok: false, error: "Could not load this day." }, { status: 500, headers: NO_STORE });
    }
  });
}
