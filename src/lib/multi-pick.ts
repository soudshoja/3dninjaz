/**
 * Multi-pick Select fields (2026-12-05).
 *
 * A Select field with `multiple: true` lets the customer pick several options,
 * each with a quantity (- / +), e.g. 2 x "Golden Snitch" + 1 x "Hedwig". An
 * optional `minPicks` sets the least total quantity before Add to bag unlocks.
 * Works on any product type; a Select field without `multiple` behaves exactly
 * as before (one value from the list).
 *
 * STORAGE: configurationData.values[fieldId] stays a string (like keycapseq):
 *   '[{"v":"golden-snitch","q":2},{"v":"hedwig","q":1}]'
 * Every reader that does `options.find(o => o.value === values[id])` simply
 * finds no match for this JSON, so single-select code paths ignore it.
 *
 * PRICE (owner rule, same building blocks as the clicker pricing):
 *   - Picks of options WITH their own price cost that price each.
 *   - All other picks are counted together and priced from the product's
 *     price table (priceTiers) for that count; if the table has no price for
 *     that count, the product's set price (its lowest tier) is used.
 *   - The line price is the sum of the two parts.
 * Plain module (no "use server", no server-only): shared by the product page
 * and the server checks in paypal.ts / whatsapp-order.ts / admin-pos.ts.
 */
import type { SelectFieldConfig } from "@/lib/config-fields";

export type MultiPick = { v: string; q: number };

/** Upper bound per option, so a hostile client cannot send a huge count. */
export const MAX_QTY_PER_PICK = 99;

export function isMultiPick(cfg: Pick<SelectFieldConfig, "multiple"> | null | undefined): boolean {
  return cfg?.multiple === true;
}

/** Least total quantity the customer must pick (0 when optional and unset). */
export function minPicksFor(cfg: Pick<SelectFieldConfig, "minPicks">, required: boolean): number {
  const m = Number.isInteger(cfg.minPicks) && (cfg.minPicks as number) > 0 ? (cfg.minPicks as number) : 0;
  return Math.max(required ? 1 : 0, m);
}

/** Parse a stored value; tolerant of garbage (returns []). Merges duplicates. */
export function parsePicks(raw: string | null | undefined): MultiPick[] {
  if (!raw) return [];
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(data)) return [];
  const merged = new Map<string, number>();
  for (const item of data) {
    if (!item || typeof item !== "object") continue;
    const v = (item as { v?: unknown }).v;
    const q = Number((item as { q?: unknown }).q);
    if (typeof v !== "string" || !v || !Number.isInteger(q) || q <= 0) continue;
    merged.set(v, Math.min(MAX_QTY_PER_PICK, (merged.get(v) ?? 0) + q));
  }
  return [...merged].map(([v, q]) => ({ v, q }));
}

export function encodePicks(picks: MultiPick[]): string {
  const clean = picks.filter((p) => p.q > 0);
  return clean.length ? JSON.stringify(clean) : "";
}

/** Keep only picks of options that exist in the field config. */
export function sanitizePicks(picks: MultiPick[], cfg: SelectFieldConfig): MultiPick[] {
  const allowed = new Set(cfg.options.map((o) => o.value));
  return picks.filter((p) => allowed.has(p.v)).map((p) => ({ v: p.v, q: Math.min(MAX_QTY_PER_PICK, p.q) }));
}

export function pickTotal(picks: MultiPick[]): number {
  return picks.reduce((n, p) => n + p.q, 0);
}

/** "Golden Snitch x2, Hedwig the Owl" (label order follows the option list). */
export function describePicks(picks: MultiPick[], cfg: SelectFieldConfig): string {
  const byValue = new Map(picks.map((p) => [p.v, p.q]));
  return cfg.options
    .filter((o) => byValue.has(o.value))
    .map((o) => {
      const q = byValue.get(o.value) ?? 0;
      return q > 1 ? `${o.label.trim()} x${q}` : o.label.trim();
    })
    .join(", ");
}

/** The product's set price: its lowest price-table entry. */
export function setPriceOf(tiers: Record<string, number>): number | null {
  const keys = Object.keys(tiers)
    .map(Number)
    .filter((k) => Number.isFinite(k))
    .sort((a, b) => a - b);
  for (const k of keys) {
    const v = tiers[String(k)];
    if (typeof v === "number") return v;
  }
  return null;
}

/**
 * Line price for all multi-pick fields of a product, or null when nothing is
 * picked or the product has no price at all (Add to bag stays disabled).
 */
export function priceMultiPicks(
  fields: Array<{ cfg: SelectFieldConfig; picks: MultiPick[] }>,
  tiers: Record<string, number>,
): number | null {
  let own = 0;
  let pooled = 0;
  let any = false;
  for (const { cfg, picks } of fields) {
    for (const p of picks) {
      const opt = cfg.options.find((o) => o.value === p.v);
      if (!opt || p.q <= 0) continue;
      any = true;
      if (typeof opt.price === "number" && opt.price >= 0) own += opt.price * p.q;
      else pooled += p.q;
    }
  }
  if (!any) return null;
  let pooledPrice = 0;
  if (pooled > 0) {
    const tier = tiers[String(pooled)];
    const v = typeof tier === "number" ? tier : setPriceOf(tiers);
    if (v === null) return null;
    pooledPrice = v;
  }
  return Math.round((own + pooledPrice) * 100) / 100;
}

/**
 * Server re-derive for checkout (paypal.ts, whatsapp-order.ts, admin-pos.ts).
 * The client's computedPrice is never trusted for multi-pick lines: picks are
 * cleaned (unknown options dropped, quantities capped), the minimum enforced,
 * the clean picks written back into `values`, and the price recomputed.
 * Returns null when the product has no multi-pick fields (nothing to do).
 */
export function rederiveMultiPicks(
  values: Record<string, string>,
  fields: Array<{ id: string; label: string; required: boolean; cfg: SelectFieldConfig }>,
  tiers: Record<string, number>,
): { ok: true; price: number; total: number; summaryParts: Array<{ label: string; text: string }> } | { ok: false; error: string } | null {
  const multi = fields.filter((f) => isMultiPick(f.cfg));
  if (!multi.length) return null;
  const priced: Array<{ cfg: SelectFieldConfig; picks: MultiPick[] }> = [];
  const summaryParts: Array<{ label: string; text: string }> = [];
  let total = 0;
  for (const f of multi) {
    const picks = sanitizePicks(parsePicks(values[f.id]), f.cfg);
    const n = pickTotal(picks);
    const min = minPicksFor(f.cfg, f.required);
    if (n < min) {
      return { ok: false, error: `Please pick at least ${min} for "${f.label}".` };
    }
    values[f.id] = encodePicks(picks);
    total += n;
    priced.push({ cfg: f.cfg, picks });
    const text = describePicks(picks, f.cfg);
    if (text) summaryParts.push({ label: f.label, text });
  }
  if (total === 0) {
    // Optional multi-pick fields left empty: the line is priced normally.
    return { ok: true, price: Number.NaN, total: 0, summaryParts };
  }
  const price = priceMultiPicks(priced, tiers);
  if (price === null) return { ok: false, error: "This product has no price set. Please contact us." };
  return { ok: true, price, total, summaryParts };
}
