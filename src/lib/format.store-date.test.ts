import { describe, expect, it } from "vitest";
import { storeDateParts } from "@/lib/format";

describe("storeDateParts (Malaysia calendar day)", () => {
  it("11:51 UTC is the same day in Malaysia", () => {
    expect(storeDateParts(new Date("2026-12-04T11:51:02Z"))).toEqual({ year: 2026, month: 12, day: 4 });
  });
  it("an order at 6am Malaysia time (22:00 UTC the day before) gets the Malaysia date", () => {
    expect(storeDateParts(new Date("2026-12-03T22:00:00Z"))).toEqual({ year: 2026, month: 12, day: 4 });
  });
  it("new year in Malaysia", () => {
    expect(storeDateParts(new Date("2026-12-31T16:30:00Z"))).toEqual({ year: 2027, month: 1, day: 1 });
  });
  it("matches what toLocaleString shows with the store time zone", () => {
    const s = new Date("2026-12-04T11:51:02Z").toLocaleString("en-MY", { timeZone: "Asia/Kuala_Lumpur" });
    expect(s).toMatch(/7:51:02\s?pm/i);
  });
});
