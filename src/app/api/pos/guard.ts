import "server-only";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth-helpers";
import { isDeviceCookie, POS_DEVICE_COOKIE, runAsTill } from "@/lib/pos-device";

export const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * Run a till request for an admin session or for a registered till device.
 * Anyone else gets a 401 the till can react to (register the device again, or
 * show the login screen).
 */
export async function guarded(fn: () => Promise<NextResponse>): Promise<NextResponse> {
  let admin = false;
  try {
    await requireAdmin();
    admin = true;
  } catch {
    /* not an admin session: try the device link */
  }
  if (admin) return fn();
  const jar = await cookies();
  if (isDeviceCookie(jar.get(POS_DEVICE_COOKIE)?.value)) return runAsTill(fn);
  return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401, headers: NO_STORE });
}
