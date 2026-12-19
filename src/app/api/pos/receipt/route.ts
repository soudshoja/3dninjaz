import { NextResponse, type NextRequest } from "next/server";
import { guarded, NO_STORE } from "../guard";
import { saveCounterPhone, sendCounterReceipt } from "@/lib/pos-counter";
import { inTillContext, tillReceiptAllowed } from "@/lib/pos-device";

export const dynamic = "force-dynamic";

export function POST(req: NextRequest) {
  return guarded(async () => {
    let body: { orderId?: string; phone?: string; send?: boolean };
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ ok: false, error: "Bad request." }, { status: 400, headers: NO_STORE });
    }
    if (!body?.orderId || !body?.phone) return NextResponse.json({ ok: false, error: "Missing phone." }, { status: 422, headers: NO_STORE });
    try {
      if (body.send !== false && inTillContext() && !tillReceiptAllowed()) {
        return NextResponse.json({ ok: false, error: "Too many receipts this hour. Try again later." }, { status: 422, headers: NO_STORE });
      }
      // send: false keeps the number with the sale and sends nothing.
      const r = body.send === false
        ? await saveCounterPhone(String(body.orderId), String(body.phone))
        : await sendCounterReceipt(String(body.orderId), String(body.phone));
      return NextResponse.json(r, { status: r.ok ? 200 : 422, headers: NO_STORE });
    } catch (e) {
      console.error("[pos] receipt failed", e);
      return NextResponse.json({ ok: false, error: "Server error, will retry." }, { status: 500, headers: NO_STORE });
    }
  });
}
