/** Shapes shared by the till (client) and /api/pos (server). No server imports here. */
export type CounterOption = { key: string; label: string; price: number };
export type CounterProduct = {
  id: string;
  name: string;
  image: string | null;
  /** "tier": pick a count (keycaps/letters). "variant": pick a variant. "single": one tap adds. */
  mode: "tier" | "variant" | "single";
  options: CounterOption[];
  /** True when the price comes from priceTiers (sold as a counter_tier line, count 1). */
  tierBased?: boolean;
  /** Product-level price for mode "single". */
  price: number | null;
  category: string;
};
