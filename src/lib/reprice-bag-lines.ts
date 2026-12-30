import "server-only";
import { asc, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { colors, productConfigFields, products, productVariants } from "@/lib/db/schema";
import { ensureConfigJson, ensureTiers, type ConfigurationData, type FieldType } from "@/lib/config-fields";
import { priceMadeToOrderLine, type PriceField } from "@/lib/made-to-order-price";

/**
 * Re-price every made-to-order bag line from the database, in place. After this
 * returns ok, each line's price, choices and summary are the server's own.
 */
export async function repriceBagLines(
  lines: Array<{ productId?: string; configurationData?: ConfigurationData | null }>,
): Promise<{ ok: true; unitCounts: Map<object, number> } | { ok: false; error: string }> {
  const unitCounts = new Map<object, number>();
  if (!lines.length) return { ok: true, unitCounts };
  const gone = { ok: false as const, error: "An item in your bag is no longer available. Please remove it and add it again." };
  const ids = [...new Set(lines.map((l) => l.productId).filter((id): id is string => typeof id === "string" && !!id))];
  if (!ids.length) return gone;

  const [productRows, fieldRows, variantRows, colourRows] = await Promise.all([
    db
      .select({
        id: products.id,
        name: products.name,
        productType: products.productType,
        priceTiers: products.priceTiers,
        unitField: products.unitField,
        maxUnitCount: products.maxUnitCount,
        isActive: products.isActive,
        soldOut: products.soldOut,
      })
      .from(products)
      .where(inArray(products.id, ids)),
    db
      .select()
      .from(productConfigFields)
      .where(inArray(productConfigFields.productId, ids))
      .orderBy(asc(productConfigFields.position)),
    db.select({ productId: productVariants.productId }).from(productVariants).where(inArray(productVariants.productId, ids)),
    db.select({ id: colors.id, name: colors.name }).from(colors),
  ]);
  const byId = new Map(productRows.map((p) => [p.id, p]));
  const hasVariants = new Set(variantRows.map((v) => v.productId));
  const colourNames = new Map(colourRows.map((c) => [c.id, c.name]));

  for (const line of lines) {
    const data = line.configurationData;
    const product = byId.get(line.productId ?? "");
    // A simple product with variants is sold by variant, never as made-to-order.
    if (!data || !product || !product.isActive || (product.productType === "simple" && hasVariants.has(product.id))) {
      return gone;
    }
    if (product.soldOut) {
      return { ok: false, error: `${product.name} is sold out. Please remove it from your bag.` };
    }
    let fields: PriceField[];
    try {
      fields = fieldRows
        .filter((f) => f.productId === product.id)
        .map((f) => ({
          id: f.id,
          fieldType: f.fieldType,
          label: f.label,
          required: Boolean(f.required),
          cfg: ensureConfigJson(f.fieldType as FieldType, f.configJson),
        }));
    } catch {
      // A broken setting must stop the sale, not fall back to the browser's price.
      return { ok: false, error: `${product.name} cannot be ordered right now. Please contact us.` };
    }
    const priced = priceMadeToOrderLine(
      { ...product, priceTiers: ensureTiers(product.priceTiers) },
      fields,
      data.values,
      colourNames,
    );
    if (!priced.ok) return priced;
    // Never charge more than the bag showed without the customer seeing it.
    if (priced.price > Number(data.computedPrice) + 0.005) {
      return { ok: false, error: `The price of ${product.name} has changed. Please remove it from your bag and add it again.` };
    }
    // A new object per line, never a write into the browser's one: a crafted
    // request can point two lines at the same object, and writing into it would
    // give a dear item the price of a cheap one.
    line.configurationData = {
      values: priced.values,
      computedPrice: priced.price,
      computedSummary: priced.summary,
      // Display-only swatch for the order pages.
      ...(typeof data.baseClickerColor === "string" ? { baseClickerColor: data.baseClickerColor.slice(0, 16) } : {}),
      ...(typeof data.baseClickerColorName === "string" ? { baseClickerColorName: data.baseClickerColorName.slice(0, 64) } : {}),
    };
    if (priced.unitCount !== null) unitCounts.set(line, priced.unitCount);
  }
  return { ok: true, unitCounts };
}
