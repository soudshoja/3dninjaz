/**
 * Instant WhatsApp sending (2026-12-04).
 *
 * Messages are written to the outbox and, until now, only went out when the
 * 5-minute cron hit /api/internal/whatsapp/drain (the in-process interval in
 * dispatcher.ts never starts: instrumentation.ts had to become a no-op). So a
 * customer waited up to 5 minutes after an order was marked paid.
 *
 * kickOutboxSoon() runs one dispatcher tick in this process right after a
 * message is queued. It is fire-and-forget, so the admin action is not slowed
 * down. Claims in runOutboxTick are atomic, so this and the cron can never
 * send the same row twice; the cron stays as the safety net for anything this
 * misses (process restart, gateway blip). WHATSAPP_OUTBOX_INSTANT=0 turns it
 * off and falls back to cron-only.
 */
import "server-only";
import { runOutboxTick } from "@/lib/whatsapp/dispatcher";

type G = typeof globalThis & {
  __waOutboxTickRunning?: boolean;
  __waKickTimer?: ReturnType<typeof setTimeout> | null;
  __waKickRunning?: boolean;
  __waKickAgain?: boolean;
};

/** Short delay so messages queued together (e.g. "approved" + invoice) go out
 *  in one tick, in the order they were queued. */
const BATCH_DELAY_MS = 400;

export function kickOutboxSoon(): void {
  if (process.env.WHATSAPP_OUTBOX_INSTANT === "0") return;
  const g = globalThis as G;
  if (g.__waKickRunning) {
    g.__waKickAgain = true; // picked up by the running loop
    return;
  }
  if (g.__waKickTimer) return; // already scheduled
  g.__waKickTimer = setTimeout(() => {
    g.__waKickTimer = null;
    void drainNow();
  }, BATCH_DELAY_MS);
}

async function drainNow(): Promise<void> {
  const g = globalThis as G;
  g.__waKickRunning = true;
  try {
    for (let round = 0; round < 5; round++) {
      g.__waKickAgain = false;
      // A cron tick may be mid-run in this process; runOutboxTick would then
      // return without doing anything, so wait for it (up to ~10s) first.
      for (let w = 0; w < 20 && g.__waOutboxTickRunning; w++) {
        await new Promise((r) => setTimeout(r, 500));
      }
      await runOutboxTick();
      if (!g.__waKickAgain) break;
    }
  } catch (err) {
    console.error("[whatsapp-outbox] instant send failed (the 5-minute cron will retry)", err);
  } finally {
    g.__waKickRunning = false;
  }
}
