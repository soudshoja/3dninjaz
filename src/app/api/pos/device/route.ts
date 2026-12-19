import { NextResponse, type NextRequest } from "next/server";
import { NO_STORE } from "../guard";
import { deviceCookieValue, isDeviceKey, POS_DEVICE_COOKIE, POS_DEVICE_MAX_AGE } from "@/lib/pos-device";

export const dynamic = "force-dynamic";

/**
 * Register this device as a till. The body carries the key from the owner's
 * private link (/pos?k=...). A right key sets the device cookie; a wrong one
 * gets a plain 401 after a short wait, so guessing is slow.
 */
export async function POST(req: NextRequest) {
  let key: unknown;
  try {
    key = ((await req.json()) as { key?: unknown })?.key;
  } catch {
    key = null;
  }
  const value = deviceCookieValue();
  if (!value || !isDeviceKey(key)) {
    await new Promise((r) => setTimeout(r, 400));
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401, headers: NO_STORE });
  }
  const res = NextResponse.json({ ok: true }, { headers: NO_STORE });
  res.cookies.set(POS_DEVICE_COOKIE, value, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: POS_DEVICE_MAX_AGE,
  });
  return res;
}
