import { NextResponse, type NextRequest } from "next/server";
import { guarded, NO_STORE } from "../guard";
import { listPosEvents, upsertPosEvent, type PosEventInput } from "@/lib/pos-events";

export const dynamic = "force-dynamic";

/** Recent events with what each has taken, for the till's event picker. */
export function GET() {
  return guarded(async () => {
    try {
      return NextResponse.json({ ok: true, events: await listPosEvents() }, { headers: NO_STORE });
    } catch (e) {
      console.error("[pos] events failed", e);
      return NextResponse.json({ ok: false, error: "Could not load events." }, { status: 500, headers: NO_STORE });
    }
  });
}

/** Start, end or reopen an event. Idempotent: the till retries until it gets through. */
export function POST(req: NextRequest) {
  return guarded(async () => {
    let body: PosEventInput;
    try {
      body = (await req.json()) as PosEventInput;
      if (!body || typeof body !== "object") throw new Error("not an object");
      // Only Accounting may rename an event the store already has.
      delete (body as { rename?: unknown }).rename;
      // The till may end an event. Only Accounting may reopen one.
      if (body.closedAt == null) delete (body as { closedAt?: unknown }).closedAt;
    } catch {
      return NextResponse.json({ ok: false, error: "Bad request." }, { status: 400, headers: NO_STORE });
    }
    try {
      const r = await upsertPosEvent(body);
      return NextResponse.json(r, { status: r.ok ? 200 : 422, headers: NO_STORE });
    } catch (e) {
      console.error("[pos] event save failed", e);
      return NextResponse.json({ ok: false, error: "Server error, will retry." }, { status: 500, headers: NO_STORE });
    }
  });
}
