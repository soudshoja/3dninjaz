import { NextResponse, type NextRequest } from "next/server";
import { adminOr401, NO_STORE } from "../guard";
import { sendCounterReceipt } from "@/lib/pos-counter";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const denied = await adminOr401();
  if (denied) return denied;
  let body: { orderId?: string; phone?: string };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Bad request." }, { status: 400, headers: NO_STORE });
  }
  if (!body.orderId || !body.phone) return NextResponse.json({ ok: false, error: "Missing phone." }, { status: 422, headers: NO_STORE });
  try {
    const r = await sendCounterReceipt(String(body.orderId), String(body.phone));
    return NextResponse.json(r, { status: r.ok ? 200 : 422, headers: NO_STORE });
  } catch (e) {
    console.error("[pos] receipt failed", e);
    return NextResponse.json({ ok: false, error: "Server error, will retry." }, { status: 500, headers: NO_STORE });
  }
}
