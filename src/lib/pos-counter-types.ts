/** Shapes shared by the till (client) and /api/pos (server). No server imports here. */
export type CounterOption = {
  key: string;
  label: string;
  price: number;
  /** Mode "deal" only: the name this option is sold and receipted under. */
  lineName?: string;
};
export type CounterProduct = {
  id: string;
  name: string;
  image: string | null;
  /**
   * "tier": pick a count (keycaps/letters). "variant": pick a variant. "single": one tap adds.
   * "deal": a till-only price-list item that is not a store product; each option
   * is a fixed price (for example "2 for RM 70") sold as a named custom line.
   */
  mode: "tier" | "variant" | "single" | "deal";
  options: CounterOption[];
  /** True when the price comes from priceTiers (sold as a counter_tier line, count 1). */
  tierBased?: boolean;
  /** Product-level price for mode "single". */
  price: number | null;
  category: string;
};

/** A discount on a whole counter sale: a fixed RM amount or a percentage. */
export type SaleDiscount = { kind: "rm" | "pct"; value: number };
/**
 * What a discount takes off, in RM, rounded to the sen and never more than the sale.
 * The till and the store both use this, so they always agree on the total.
 */
export function discountAmount(subtotal: number, d: SaleDiscount | null | undefined): number {
  if (!d || !Number.isFinite(d.value) || d.value <= 0) return 0;
  const sub = Math.round(subtotal * 100);
  const off = d.kind === "pct" ? Math.round((sub * Math.min(d.value, 100)) / 100) : Math.round(d.value * 100);
  return Math.min(sub, off) / 100;
}

type Tally = { total: number; sales: number };
/** What the till's Report screen shows for one event filter and one day filter. */
export type CounterReport = {
  event: string;
  day: string;
  /** Every event together, for the chosen day. Shop counter sales are not in it. */
  all: Tally;
  shop: Tally;
  /** Each event's takings for the chosen day. */
  events: Array<{ id: string; name: string; startedAt: string; closedAt: string | null } & Tally>;
  /** Days with sales for the chosen event, newest first. */
  days: Array<{ day: string; pay: Record<string, Tally> } & Tally>;
  total: number;
  count: number;
  /** Takings by payment method. */
  pay: Record<string, number>;
  items: Array<{ name: string; qty: number; amount: number }>;
  /** Discounts given. Items are listed before discount: items - discount = total. */
  discount: number;
  sales: Array<{
    id: string; no: string; total: number; method: string | null; items: number; at: string; event: string | null;
    /** What was sold, before any discount. */
    lines: Array<{ name: string; qty: number; amount: number }>;
    discount: number;
    /** "10%" when the discount was a percentage. */
    discountLabel: string | null;
    /** Only the end of the customer's number: the till has no login. */
    phoneEnd: string | null;
  }>;
};
/** The last four digits of a phone number, enough to recognise a customer by. */
export function phoneEnd(phone: string | null | undefined): string | null {
  const d = (phone ?? "").replace(/\D/g, "");
  return d.length >= 8 ? d.slice(-4) : null;
}
