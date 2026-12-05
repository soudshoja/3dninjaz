import { describe, expect, it } from "vitest";
import {
  describePicks, encodePicks, minPicksFor, parsePicks, pickTotal, priceMultiPicks, rederiveMultiPicks, sanitizePicks,
} from "@/lib/multi-pick";
import type { SelectFieldConfig } from "@/lib/config-fields";

const cfg: SelectFieldConfig = {
  multiple: true,
  minPicks: 3,
  options: [
    { label: "Sorting Hat ", value: "hat" },
    { label: "Hedwig the Owl", value: "owl" },
    { label: "Golden Snitch", value: "snitch", price: 12 },
  ],
};

describe("multi-pick", () => {
  it("round-trips and merges duplicates", () => {
    const raw = encodePicks([{ v: "owl", q: 2 }, { v: "hat", q: 1 }]);
    expect(parsePicks(raw)).toEqual([{ v: "owl", q: 2 }, { v: "hat", q: 1 }]);
    expect(parsePicks('[{"v":"owl","q":1},{"v":"owl","q":2}]')).toEqual([{ v: "owl", q: 3 }]);
  });
  it("tolerates garbage and single-select values", () => {
    expect(parsePicks("owl")).toEqual([]);
    expect(parsePicks('{"v":"owl"}')).toEqual([]);
    expect(parsePicks('[{"v":"owl","q":-1},{"v":"","q":1},{"v":"hat","q":1.5}]')).toEqual([]);
    expect(parsePicks('[{"v":"owl","q":5000}]')).toEqual([{ v: "owl", q: 99 }]);
  });
  it("drops options that do not exist", () => {
    expect(sanitizePicks([{ v: "owl", q: 1 }, { v: "dragon", q: 4 }], cfg)).toEqual([{ v: "owl", q: 1 }]);
  });
  it("minimum: admin min, or 1 when required", () => {
    expect(minPicksFor(cfg, true)).toBe(3);
    expect(minPicksFor({}, true)).toBe(1);
    expect(minPicksFor({}, false)).toBe(0);
  });
  it("describes picks in option order", () => {
    expect(describePicks([{ v: "owl", q: 2 }, { v: "hat", q: 1 }], cfg)).toBe("Sorting Hat, Hedwig the Owl x2");
    expect(pickTotal([{ v: "owl", q: 2 }, { v: "hat", q: 1 }])).toBe(3);
  });

  describe("price", () => {
    const flat = { "1": 35 };
    const table = { "1": 35, "3": 90, "4": 115 };
    it("no price for that count: uses the product's set price", () => {
      expect(priceMultiPicks([{ cfg, picks: [{ v: "hat", q: 1 }, { v: "owl", q: 2 }] }], flat)).toBe(35);
    });
    it("uses the price table entry for the count", () => {
      expect(priceMultiPicks([{ cfg, picks: [{ v: "hat", q: 1 }, { v: "owl", q: 2 }] }], table)).toBe(90);
      expect(priceMultiPicks([{ cfg, picks: [{ v: "owl", q: 4 }] }], table)).toBe(115);
    });
    it("an option's Price RM is an extra added for each pick of it", () => {
      // 4 picks -> table "4" = 115; plus 2 snitches x RM 12 extra
      expect(priceMultiPicks([{ cfg, picks: [{ v: "owl", q: 2 }, { v: "snitch", q: 2 }] }], table)).toBe(139);
      // 3 picks -> table "3" = 90; plus 3 x 12
      expect(priceMultiPicks([{ cfg, picks: [{ v: "snitch", q: 3 }] }], table)).toBe(126);
      // no table entry for 2 -> set price 35; plus 1 x 12
      expect(priceMultiPicks([{ cfg, picks: [{ v: "owl", q: 1 }, { v: "snitch", q: 1 }] }], flat)).toBe(47);
    });
    it("nothing picked or no product price: null", () => {
      expect(priceMultiPicks([{ cfg, picks: [] }], table)).toBeNull();
      expect(priceMultiPicks([{ cfg, picks: [{ v: "owl", q: 1 }] }], {})).toBeNull();
    });
  });

  describe("server re-derive", () => {
    const fields = [{ id: "f1", label: "Keycaps", required: true, cfg }];
    const tiers = { "1": 35, "3": 90 };
    it("ignores the client price and recomputes; drops forged options", () => {
      const values = { f1: '[{"v":"owl","q":2},{"v":"hat","q":1},{"v":"dragon","q":9}]' };
      const r = rederiveMultiPicks(values, fields, tiers);
      expect(r).toMatchObject({ ok: true, price: 90, total: 3 });
      expect(values.f1).toBe('[{"v":"owl","q":2},{"v":"hat","q":1}]');
    });
    it("rejects below the minimum", () => {
      const r = rederiveMultiPicks({ f1: '[{"v":"owl","q":2}]' }, fields, tiers);
      expect(r).toEqual({ ok: false, error: 'Please pick at least 3 for "Keycaps".' });
    });
    it("does nothing for products without multi-pick fields", () => {
      const single = [{ id: "f1", label: "Size", required: true, cfg: { options: [{ label: "S", value: "s" }] } }];
      expect(rederiveMultiPicks({ f1: "s" }, single, tiers)).toBeNull();
    });
  });
});
