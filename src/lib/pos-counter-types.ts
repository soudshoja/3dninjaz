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
