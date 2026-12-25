import type { PublicConfigField } from "@/lib/configurable-product-data";
import type { SelectFieldConfig } from "@/lib/config-fields";
import { isMultiPick, parsePicks } from "@/lib/multi-pick";

export type ToyName = "dumpling" | "tart" | "sixSeven" | "candy" | "strawberryFrog" | "wizardHat" | "nameCord";

/** What the customer has picked so far, in the order of the product's options. */
export type ToyChoice = {
  /** Null until a colour is picked. */
  colours: (string | null)[];
  /** One entry for each item picked, so two of the same are two entries. */
  picks: string[];
  /** The customer can pick several items. */
  many: boolean;
  text: string;
};

/** Products by id: names and links can be changed in the admin, ids cannot. */
const TOY_BY_PRODUCT: Record<string, ToyName> = {
  "36111159-a104-4c5b-9dd8-43b480527558": "wizardHat",
  "a640b8bf-e4ca-4972-baf7-27ea7cdbef04": "nameCord",
  "cdf30c61-9d06-47a4-98be-220a78112ba7": "sixSeven",
  "2f8c3b21-3b80-455f-8442-84e3b898a23e": "candy",
  "426a4933-0804-4e61-9a59-87de334dff8e": "tart",
  "9298e4c9-5439-4307-a60a-c93ed36fa098": "dumpling",
  "afb30133-cefd-4ab3-afa5-fb4c5e76ab70": "strawberryFrog",
};

export function toyFor(productId: string): ToyName | null {
  return TOY_BY_PRODUCT[productId] ?? null;
}

export function toyChoice(fields: PublicConfigField[], values: Record<string, string>): ToyChoice {
  const choice: ToyChoice = { colours: [], picks: [], many: false, text: "" };
  for (const f of fields) {
    const v = values[f.id] ?? "";
    if (f.fieldType === "colour") choice.colours.push(f.resolvedColours?.find((c) => c.id === v)?.hex ?? null);
    else if (f.fieldType === "text") choice.text ||= v;
    else if (f.fieldType === "select") {
      const many = isMultiPick(f.config as SelectFieldConfig);
      choice.many ||= many;
      if (many) for (const p of parsePicks(v)) choice.picks.push(...Array<string>(p.q).fill(p.v));
      else if (v) choice.picks.push(v);
    }
  }
  return choice;
}
