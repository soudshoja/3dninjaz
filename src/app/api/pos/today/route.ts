import { NextResponse } from "next/server";
import { adminOr401, NO_STORE } from "../guard";
import { getCounterToday } from "@/lib/pos-counter";

export const dynamic = "force-dynamic";

export async function GET() {
  const denied = await adminOr401();
  if (denied) return denied;
  try {
    return NextResponse.json({ ok: true, sales: await getCounterToday() }, { headers: NO_STORE });
  } catch (e) {
    console.error("[pos] today failed", e);
    return NextResponse.json({ ok: false, error: "Could not load today." }, { status: 500, headers: NO_STORE });
  }
}
