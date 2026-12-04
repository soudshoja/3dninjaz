import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const tick = vi.fn(async () => ({ claimed: 0, sent: 0, failed: 0, skipped: 0 }));
vi.mock("@/lib/whatsapp/dispatcher", () => ({ runOutboxTick: () => tick() }));

import { kickOutboxSoon } from "@/lib/whatsapp/kick";

type G = typeof globalThis & Record<string, unknown>;

describe("kickOutboxSoon", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    tick.mockClear();
    const g = globalThis as G;
    g.__waKickTimer = null;
    g.__waKickRunning = false;
    g.__waKickAgain = false;
    g.__waOutboxTickRunning = false;
    delete process.env.WHATSAPP_OUTBOX_INSTANT;
  });
  afterEach(() => vi.useRealTimers());

  it("sends right away instead of waiting for the cron", async () => {
    kickOutboxSoon();
    await vi.advanceTimersByTimeAsync(500);
    expect(tick).toHaveBeenCalledTimes(1);
  });

  it("batches messages queued together into one tick", async () => {
    kickOutboxSoon(); // e.g. "order approved"
    kickOutboxSoon(); // e.g. invoice PDF
    await vi.advanceTimersByTimeAsync(500);
    expect(tick).toHaveBeenCalledTimes(1);
  });

  it("runs again if a message is queued while a tick is running", async () => {
    let release!: () => void;
    tick.mockImplementationOnce(
      () => new Promise((r) => { release = () => r({ claimed: 1, sent: 1, failed: 0, skipped: 0 }); }),
    );
    kickOutboxSoon();
    await vi.advanceTimersByTimeAsync(500);
    kickOutboxSoon(); // arrives mid-tick
    release();
    await vi.advanceTimersByTimeAsync(10);
    expect(tick).toHaveBeenCalledTimes(2);
  });

  it("waits for a cron tick already running in the process", async () => {
    (globalThis as G).__waOutboxTickRunning = true;
    kickOutboxSoon();
    await vi.advanceTimersByTimeAsync(1500);
    expect(tick).not.toHaveBeenCalled();
    (globalThis as G).__waOutboxTickRunning = false;
    await vi.advanceTimersByTimeAsync(600);
    expect(tick).toHaveBeenCalledTimes(1);
  });

  it("can be switched off with WHATSAPP_OUTBOX_INSTANT=0", async () => {
    process.env.WHATSAPP_OUTBOX_INSTANT = "0";
    kickOutboxSoon();
    await vi.advanceTimersByTimeAsync(1000);
    expect(tick).not.toHaveBeenCalled();
  });
});
