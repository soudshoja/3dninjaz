import { describe, expect, it } from "vitest";
import { priceMadeToOrderLine, type PriceField, type PriceProduct } from "@/lib/made-to-order-price";
import { encodePicks } from "@/lib/multi-pick";

const colours = new Map([["c1", "Black"]]);
const simple = (priceTiers: Record<string, number>): PriceProduct => ({ name: "Hat", productType: "simple", priceTiers, unitField: null });
const select: PriceField = {
  id: "s", fieldType: "select", label: "Style", required: true,
  cfg: { options: [{ label: "Plain", value: "plain" }, { label: "Gold", value: "gold", price: 50 }] },
};
const picks: PriceField = {
  id: "m", fieldType: "select", label: "Keycaps", required: true,
  cfg: { multiple: true, minPicks: 3, options: [{ label: "Owl", value: "owl" }, { label: "Snitch", value: "snitch", price: 5 }] },
};
const name: PriceField = { id: "t", fieldType: "text", label: "Name", required: true, cfg: { maxLength: 9 } };
const colour: PriceField = { id: "c", fieldType: "colour", label: "Base", required: true, cfg: { allowedColorIds: ["c1"] } };
const keychain: PriceProduct = { name: "Clicker", productType: "keychain", priceTiers: { "1": 8, "5": 16 }, unitField: "t" };

describe("priceMadeToOrderLine", () => {
  it("uses the option's price, not anything the browser sends", () => {
    const r = priceMadeToOrderLine(simple({ "1": 30 }), [select], { s: "gold", computedPrice: "0.01" }, colours);
    expect(r).toMatchObject({ ok: true, price: 50, summary: "Style: Gold", values: { s: "gold" } });
  });
  it("refuses an unknown option or a missing required one", () => {
    expect(priceMadeToOrderLine(simple({ "1": 30 }), [select], { s: "free" }, colours).ok).toBe(false);
    expect(priceMadeToOrderLine(simple({ "1": 30 }), [select], {}, colours).ok).toBe(false);
  });
  it("enforces the minimum picks and adds pick prices", () => {
    const two = { m: encodePicks([{ v: "owl", q: 2 }]) };
    expect(priceMadeToOrderLine(simple({ "1": 35 }), [picks], two, colours).ok).toBe(false);
    const three = { m: encodePicks([{ v: "owl", q: 2 }, { v: "snitch", q: 1 }]) };
    expect(priceMadeToOrderLine(simple({ "1": 35 }), [picks], three, colours)).toMatchObject({ ok: true, price: 40, unitCount: 3 });
  });
  it("prices a keychain by the name actually typed and rewrites the summary", () => {
    const r = priceMadeToOrderLine(keychain, [name, colour], { t: "ALICE", c: "c1" }, colours);
    expect(r).toMatchObject({ ok: true, price: 16, summary: '"ALICE" (5 name) · Black base', unitCount: 5 });
  });
  it("refuses text longer than the field allows", () => {
    expect(priceMadeToOrderLine(simple({ "1": 10 }), [name], { t: "A".repeat(10) }, colours).ok).toBe(false);
  });
  it("refuses a length with no price, a foreign colour, stocked products and no price table", () => {
    expect(priceMadeToOrderLine(keychain, [name], { t: "ABC" }, colours).ok).toBe(false);
    expect(priceMadeToOrderLine(keychain, [name, colour], { t: "A", c: "zz" }, colours).ok).toBe(false);
    expect(priceMadeToOrderLine({ ...simple({ "1": 1 }), productType: "stocked" }, [], {}, colours).ok).toBe(false);
    expect(priceMadeToOrderLine(simple({}), [], {}, colours).ok).toBe(false);
  });
});
