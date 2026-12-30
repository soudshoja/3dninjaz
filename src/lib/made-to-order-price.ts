/**
 * The one price rule for made-to-order (configurable / simple / keychain) lines.
 * Checkout calls this with the product and its fields as stored in the database,
 * so nothing the browser sends about money or wording is trusted: only the
 * customer's choices (`values`) are read, and they are checked here.
 *
 * Mirrors what the product pages show (configurable-product-view and
 * simple-product-view). Change pricing in both places.
 */
import {
  buildKeycapSequenceSummary,
  ensureKeycapSequence,
  lookupTierPrice,
  lookupTierPriceBySlotCount,
  type KeycapSeqConfig,
  type SelectFieldConfig,
} from "@/lib/config-fields";
import { customKey, sanitizeCustomText } from "@/lib/custom-text";
import { describePicks, isMultiPick, parsePicks, rederiveMultiPicks } from "@/lib/multi-pick";
import { KEYCAP_ICON_BY_ID } from "@/lib/keycap-icons";

export type PriceProduct = {
  name: string;
  productType: string;
  priceTiers: Record<string, number>;
  unitField: string | null;
  maxUnitCount?: number | null;
};

export type PriceField = {
  id: string;
  fieldType: string;
  label: string;
  required: boolean;
  /** Parsed configJson. */
  cfg: unknown;
};

export type PricedLine =
  | { ok: true; price: number; values: Record<string, string>; summary: string; unitCount: number | null }
  | { ok: false; error: string };

export function priceMadeToOrderLine(
  product: PriceProduct,
  fields: PriceField[], // in position order
  raw: unknown,
  colourNames: Map<string, string>,
): PricedLine {
  const again = `Please remove ${product.name} from your bag and add it again.`;
  const fail = { ok: false as const, error: again };
  if (product.productType === "stocked") return fail;

  const input = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  // Keep only the answers to this product's own fields.
  const values: Record<string, string> = {};
  for (const f of fields) {
    for (const key of [f.id, customKey(f.id)]) {
      const v = input[key];
      if (typeof v === "string" && v.length > 0) values[key] = v;
    }
  }

  // No typed text longer than the pages allow (the field's limit, or the
  // product's when that is higher).
  for (const f of fields) {
    const max = (f.cfg as { maxLength?: number } | null)?.maxLength;
    if (f.fieldType === "text" && max && (values[f.id]?.length ?? 0) > Math.max(max, product.maxUnitCount ?? 0)) return fail;
  }

  const tiers = product.priceTiers;
  const selects = fields
    .filter((f) => f.fieldType === "select")
    .map((f) => ({ ...f, cfg: f.cfg as SelectFieldConfig }));

  let override: number | null = null;
  for (const f of selects) {
    if (isMultiPick(f.cfg)) continue;
    const chosen = values[f.id];
    if (!chosen) {
      delete values[customKey(f.id)];
      continue;
    }
    const opt = f.cfg.options.find((o) => o.value === chosen);
    if (!opt) return fail;
    if (opt.price !== undefined && opt.price >= 0) override = opt.price;
    if (opt.customInput) {
      const text = sanitizeCustomText(values[customKey(f.id)] ?? "", opt.customMaxLength ?? 30);
      if (!text) return { ok: false, error: `Please enter the required text for "${opt.label}".` };
      values[customKey(f.id)] = text;
    } else {
      delete values[customKey(f.id)];
    }
  }

  const multi = rederiveMultiPicks(values, selects, tiers);
  if (multi && !multi.ok) return multi;

  let slotCount: number | null = null;
  for (const f of fields) {
    if (f.fieldType === "keycapseq") {
      const cfg = f.cfg as KeycapSeqConfig;
      const slots = ensureKeycapSequence(values[f.id])
        .filter((s) => s.t === "L" || cfg.allowedIconIds.includes(s.id))
        .slice(0, cfg.maxSlots);
      slotCount = slots.length;
      if (slotCount > 0) values[f.id] = JSON.stringify(slots);
      else delete values[f.id];
    }
    if (f.fieldType === "colour" && values[f.id]) {
      const allowed = (f.cfg as { allowedColorIds?: string[] }).allowedColorIds ?? [];
      if (!allowed.includes(values[f.id]) || !colourNames.has(values[f.id])) return fail;
    }
    if (f.required && !(multi && isMultiPick(f.cfg as SelectFieldConfig)) && !values[f.id]) return fail;
  }

  // Simple products have one flat price; the others price by what is typed.
  const simple = product.productType === "simple";
  const smallest = Object.keys(tiers).map(Number).sort((a, b) => a - b)[0];
  const flat = tiers[String(smallest)] ?? null;
  const unitField = fields.find(
    (f) => f.id === product.unitField && (f.fieldType === "text" || f.fieldType === "number"),
  );
  let base: number | null;
  if (simple) base = tiers["1"] ?? flat;
  else if (slotCount !== null) base = lookupTierPriceBySlotCount(tiers, slotCount);
  else if (unitField) base = lookupTierPrice(tiers, values[unitField.id] ?? "");
  else base = flat;

  // A length that has no price is never sold, whatever an option says.
  if (!simple && (slotCount !== null || unitField) && base === null) return fail;

  const price = multi && multi.total > 0 ? multi.price : (override ?? base);
  if (price === null || !Number.isFinite(price) || price < 0) return fail;

  return {
    ok: true,
    price,
    values,
    summary: summarise(fields, values, colourNames, simple),
    unitCount:
      multi && multi.total > 0
        ? multi.total
        : (slotCount ?? (unitField ? (values[unitField.id]?.length ?? null) : null)),
  };
}

/** Same wording as the product pages write. */
function summarise(
  fields: PriceField[],
  values: Record<string, string>,
  colourNames: Map<string, string>,
  simple: boolean,
): string {
  const icons = Object.fromEntries(Object.entries(KEYCAP_ICON_BY_ID).map(([id, i]) => [id, i.label]));
  const parts: string[] = [];
  for (const f of fields) {
    const v = values[f.id];
    if (!v || f.fieldType === "textarea") continue;
    if (f.fieldType === "text") {
      parts.push(simple ? `"${v}"` : `"${v}" (${v.length} ${f.label.toLowerCase()})`);
    } else if (f.fieldType === "keycapseq") {
      parts.push(buildKeycapSequenceSummary(ensureKeycapSequence(v), icons));
    } else if (f.fieldType === "colour") {
      parts.push(`${colourNames.get(v)} ${f.label.toLowerCase()}`);
    } else if (f.fieldType === "number") {
      parts.push(`${f.label}: ${v}`);
    } else if (f.fieldType === "select") {
      const cfg = f.cfg as SelectFieldConfig;
      const opt = cfg.options.find((o) => o.value === v);
      if (isMultiPick(cfg)) {
        const d = describePicks(parsePicks(v), cfg);
        if (d) parts.push(`${f.label}: ${d}`);
      } else if (opt?.customInput) {
        const typed = values[customKey(f.id)];
        parts.push(typed ? `${f.label}: "${typed}"` : `${f.label}: ${opt.label}`);
      } else {
        parts.push(`${f.label}: ${opt?.label ?? v}`);
      }
    }
  }
  return parts.join(" · ");
}
