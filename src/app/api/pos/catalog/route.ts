import { NextResponse } from "next/server";
import { guarded, NO_STORE } from "../guard";
import { getCounterCatalog } from "@/lib/pos-counter";

export const dynamic = "force-dynamic";

export function GET() {
  return guarded(async () => {
    try {
      return NextResponse.json({ ok: true, products: await getCounterCatalog() }, { headers: NO_STORE });
    } catch (e) {
      console.error("[pos] catalog failed", e);
      return NextResponse.json({ ok: false, error: "Could not load products." }, { status: 500, headers: NO_STORE });
    }
  });
}
