import "server-only";
import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth-helpers";

/** Admin session or a 401 the till can react to (show the login screen). */
export async function adminOr401(): Promise<NextResponse | null> {
  try {
    await requireAdmin();
    return null;
  } catch {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401, headers: { "Cache-Control": "no-store" } });
  }
}
export const NO_STORE = { "Cache-Control": "no-store" } as const;
