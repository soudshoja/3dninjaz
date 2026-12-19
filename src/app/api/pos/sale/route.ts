import { NextResponse, type NextRequest } from "next/server";
import { guarded, NO_STORE } from "../guard";
import { createCounterSale, type CounterSaleInput } from "@/lib/pos-counter";

export const dynamic = "force-dynamic";

export function POST(req: NextRequest) {
  return guarded(async () => {
    let body: CounterSaleInput;
    try {
      body = (await req.json()) as CounterSaleInput;
      if (!body || typeof body !== "object") throw new Error("not an object");
    } catch {
      return NextResponse.json({ ok: false, error: "Bad request." }, { status: 400, headers: NO_STORE });
    }
    try {
      const r = await createCounterSale(body);
      // 422 = the sale itself is invalid (do not retry); 5xx = try again later.
      return NextResponse.json(r, { status: r.ok ? 200 : 422, headers: NO_STORE });
    } catch (e) {
      console.error("[pos] sale failed", e);
      return NextResponse.json({ ok: false, error: "Server error, will retry." }, { status: 500, headers: NO_STORE });
    }
  });
}
