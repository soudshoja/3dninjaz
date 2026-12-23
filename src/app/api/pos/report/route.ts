import { NextResponse, type NextRequest } from "next/server";
import { guarded, NO_STORE } from "../guard";
import { getCounterReport } from "@/lib/pos-counter";

export const dynamic = "force-dynamic";

/** Counter sales for the till: /api/pos/report?event=all|shop|<id>&day=all|YYYY-MM-DD (Malaysia time). */
export function GET(req: NextRequest) {
  return guarded(async () => {
    try {
      const q = req.nextUrl.searchParams;
      const report = await getCounterReport(q.get("event") ?? "any", q.get("day") ?? "all");
      if (!report) return NextResponse.json({ ok: false, error: "The till shows the last 90 days. Older sales are in Accounting." }, { status: 400, headers: NO_STORE });
      return NextResponse.json({ ok: true, report }, { headers: NO_STORE });
    } catch (e) {
      console.error("[pos] report failed", e);
      return NextResponse.json({ ok: false, error: "Could not load the report." }, { status: 500, headers: NO_STORE });
    }
  });
}
