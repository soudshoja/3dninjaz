"use server";

import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import {
  products,
  productVariants,
  productConfigFields,
  productOptions,
  productOptionValues,
  categories,
  subcategories,
} from "@/lib/db/schema";
import { eq, desc, inArray, count, like } from "drizzle-orm";
import { revalidatePath, revalidateTag } from "next/cache";
import { CATEGORY_TREE_TAG } from "@/lib/catalog";
import { productSchema, type ProductInput } from "@/lib/validators";
import { requireAdmin } from "@/lib/auth-helpers";
import { computeVariantCost } from "@/lib/cost-breakdown";
import { getStoreSettingsCached } from "@/lib/store-settings";
import { ensureImagesV2, ensureConfigJson, type SelectFieldConfig } from "@/lib/config-fields";
import { seedKeychainFields } from "@/lib/keychain-fields";
import { seedVendingFields } from "@/lib/vending-fields";
// Quick task 260430-kmr — sanitise description HTML on every save (defence-in-depth).
import { sanitizeRichText } from "@/lib/rich-text-sanitizer";
import {
  addConfigField,
  updateConfigField,
  deleteConfigField,
  reorderConfigFields,
} from "@/actions/configurator";
import { migrateNewImages, copyProductImages } from "@/lib/storage";
import { generateVariantSku } from "@/lib/sku";
import type { FieldType, AnyFieldConfig } from "@/lib/config-fields";

export type ProductActionResult =
  | { success: true; productId?: string }
  | { error: Record<string, string[] | undefined> | string };

function slugify(name: string): string {
  return name
    .toLowerCase()
    .trim()
    .replace(/\s+/g, "-")
    .replace(/[^a-z0-9-]/g, "")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

/**
 * Quick task 260705-dw2 — guarantee a unique slug for a duplicated product.
 * Reuses the existing slugify() base logic, then appends the documented
 * "-2/-3 on clash" suffix (matching the product-slug-from-title convention)
 * until a free slug is found. products.slug UNIQUE constraint is the
 * backstop (T-dw2-04).
 */
async function generateUniqueProductSlug(name: string): Promise<string> {
  const base = slugify(name) || "product";
  const existing = await db
    .select({ slug: products.slug })
    .from(products)
    .where(like(products.slug, `${base}%`));
  const taken = new Set(existing.map((r) => r.slug));
  if (!taken.has(base)) return base;
  let n = 2;
  let candidate = `${base}-${n}`;
  while (taken.has(candidate)) {
    n += 1;
    candidate = `${base}-${n}`;
  }
  return candidate;
}

/** "12.5" -> "12.50"; "" / null / undefined -> null. Input is regex-validated. */
function costToDecimal(v: string | null | undefined): string | null {
  if (v === null || v === undefined) return null;
  const t = v.trim();
  if (t === "") return null;
  const n = Number(t);
  return Number.isFinite(n) ? n.toFixed(2) : null;
}

function costFieldsForInsert(
  costPrice: string | null | undefined,
  costPerExtraUnit: string | null | undefined,
) {
  const cost = costToDecimal(costPrice);
  const extra = costToDecimal(costPerExtraUnit);
  return {
    costPrice: cost,
    costPerExtraUnit: extra,
    costUpdatedAt: cost !== null || extra !== null ? new Date() : null,
  };
}

async function costFieldsForUpdate(
  productId: string,
  costPrice: string | null | undefined,
  costPerExtraUnit: string | null | undefined,
) {
  if (costPrice === undefined && costPerExtraUnit === undefined) return {};
  const [cur] = await db
    .select({
      costPrice: products.costPrice,
      costPerExtraUnit: products.costPerExtraUnit,
    })
    .from(products)
    .where(eq(products.id, productId))
    .limit(1);
  const next: {
    costPrice?: string | null;
    costPerExtraUnit?: string | null;
    costUpdatedAt?: Date;
  } = {};
  let changed = false;
  if (costPrice !== undefined) {
    const v = costToDecimal(costPrice);
    next.costPrice = v;
    if ((cur?.costPrice ?? null) !== v) changed = true;
  }
  if (costPerExtraUnit !== undefined) {
    const v = costToDecimal(costPerExtraUnit);
    next.costPerExtraUnit = v;
    if ((cur?.costPerExtraUnit ?? null) !== v) changed = true;
  }
  if (changed) next.costUpdatedAt = new Date();
  return next;
}

function toDecimalOrNull(v: string | undefined | null): string | null {
  if (!v) return null;
  const trimmed = v.toString().trim();
  if (trimmed === "") return null;
  return trimmed;
}

/**
 * MariaDB stores JSON as LONGTEXT internally, so mysql2 returns the raw string
 * instead of auto-parsing like it does for MySQL 8's native JSON type. Normalise
 * the images column back to a string array at the data-access layer so callers
 * never have to care about the dialect difference.
 */
/**
 * Force a thumbnail index back into a valid slot. Defends against:
 *   - undefined/NaN coming from the form
 *   - integer that points past the current images.length (image was deleted
 *     after the picker was last saved)
 *   - negative integers (form error)
 */
function clampThumbnailIndex(
  raw: number | undefined,
  imagesLength: number,
): number {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return 0;
  if (raw < 0) return 0;
  if (imagesLength === 0) return 0;
  if (raw >= imagesLength) return 0;
  return Math.floor(raw);
}

/**
 * Given a subcategoryId, return the parent categoryId so we can keep the
 * legacy products.category_id pointer in sync while the transition rolls
 * out. Returns null when the subcategory isn't found (shouldn't happen
 * from the UI but defends against stale form data).
 */
async function resolveParentCategoryId(
  subcategoryId: string,
): Promise<string | null> {
  const [row] = await db
    .select({ categoryId: subcategories.categoryId })
    .from(subcategories)
    .where(eq(subcategories.id, subcategoryId))
    .limit(1);
  return row?.categoryId ?? null;
}

function ensureImagesArray(raw: unknown): string[] {
  // Delegates to ensureImagesV2 so both the legacy string[] shape AND the
  // Phase-19 {url, caption, alt} object shape are handled correctly.
  return ensureImagesV2(raw).map((e) => e.url);
}

/**
 * Quick task 260430-kmr — Single-call fan-out that reconciles the inline
 * fields[] payload from the unified edit form against the DB. Only invoked
 * for productType in (simple, configurable). Wraps each helper in a try/catch
 * so partial failures surface as a single error string but do NOT roll back
 * the product row update — the diff is idempotent on retry.
 *
 * Threat T-260430-kmr-06 (repudiation, accept): no transaction across the
 * existing helpers. Each helper checks requireAdmin() — caller is also gated
 * (defence-in-depth).
 */
type IncomingField = {
  id?: string;
  fieldType: FieldType;
  label: string;
  helpText?: string | null;
  required: boolean;
  config: unknown;
};

async function reconcileInlineFields(
  productId: string,
  incoming: IncomingField[],
): Promise<{ ok: true } | { ok: false; error: string }> {
  // Fetch existing field IDs once.
  const existingRows = await db
    .select({ id: productConfigFields.id })
    .from(productConfigFields)
    .where(eq(productConfigFields.productId, productId));
  const existingIds = new Set(existingRows.map((r) => r.id));

  // Compute diff sets.
  const incomingIds = new Set(
    incoming.filter((f) => f.id && existingIds.has(f.id)).map((f) => f.id as string),
  );
  const toDelete = [...existingIds].filter((id) => !incomingIds.has(id));
  const toUpdate = incoming.filter((f) => f.id && existingIds.has(f.id));
  const toAddIndices = new Set(
    incoming
      .map((f, i) => (f.id && existingIds.has(f.id) ? -1 : i))
      .filter((i) => i >= 0),
  );

  // Final ordered id list (with newly-created uuids substituted).
  const finalIdByIndex: (string | null)[] = incoming.map(() => null);

  try {
    // 1. Deletions
    for (const id of toDelete) {
      const result = await deleteConfigField(id);
      if (!result.ok) return { ok: false, error: `Delete failed: ${result.error}` };
    }

    // 2. Updates (re-validate config inside helper)
    for (const f of toUpdate) {
      const result = await updateConfigField(f.id as string, {
        label: f.label,
        helpText: f.helpText ?? null,
        required: f.required,
        config: f.config as AnyFieldConfig,
      });
      if (!result.ok) return { ok: false, error: `Update failed: ${result.error}` };
    }

    // 3. Adds — capture new ids for the reorder pass.
    for (let i = 0; i < incoming.length; i++) {
      const f = incoming[i];
      if (toAddIndices.has(i)) {
        const result = await addConfigField(productId, {
          fieldType: f.fieldType,
          label: f.label,
          helpText: f.helpText ?? undefined,
          required: f.required,
          config: f.config as AnyFieldConfig,
        });
        if (!result.ok) return { ok: false, error: `Add failed: ${result.error}` };
        finalIdByIndex[i] = result.field.id;
      } else if (f.id) {
        finalIdByIndex[i] = f.id;
      }
    }

    // 4. Final reorder pass — only when there are fields to order.
    const orderedIds = finalIdByIndex.filter((id): id is string => !!id);
    if (orderedIds.length > 0) {
      const result = await reorderConfigFields(productId, orderedIds);
      if (!result.ok) return { ok: false, error: `Reorder failed: ${result.error}` };
    }

    return { ok: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, error: `Failed to save fields: ${msg}` };
  }
}

export async function createProduct(
  data: ProductInput,
  /**
   * Optional pre-generated product UUID from the client form.
   *
   * When provided (the standard admin-form path), images were uploaded
   * directly to /uploads/products/<preGeneratedId>/<imageUuid>/ and no
   * /new/ migration is needed. When omitted (seed scripts, bulk importers,
   * tests) a fresh UUID is generated server-side.
   *
   * Security: the value is sanitised to alphanum+dash before use; the upload
   * route handler already wrote the files using this same ID so the DB URL
   * and filesystem path are guaranteed to match.
   */
  preGeneratedId?: string,
): Promise<ProductActionResult> {
  await requireAdmin();

  const parsed = productSchema.safeParse(data);
  if (!parsed.success) {
    return { error: parsed.error.flatten().fieldErrors };
  }

  const { variants, ...productData } = parsed.data;

  // Quick task 260430-kmr — sanitise description HTML at the server boundary.
  // Idempotent: re-running on already-sanitised text is a no-op. Defence-in-depth
  // even if a malformed payload bypassed the Quill editor in product-form.tsx.
  productData.description = sanitizeRichText(productData.description);

  // Use the client-supplied pre-generated UUID when available (admin-form path).
  // Fall back to a fresh server-generated UUID for programmatic callers.
  // Sanitise to alphanum+dash to prevent path traversal regardless of origin.
  const rawId = preGeneratedId?.trim() ?? "";
  const id = rawId.length > 0
    ? rawId.replace(/[^a-zA-Z0-9-]/g, "")
    : randomUUID();

  const baseSlug = slugify(productData.name);
  const slug = `${baseSlug || "product"}-${Date.now().toString(36)}`;

  // When a pre-generated ID was supplied the images were already uploaded
  // directly to /uploads/products/<id>/<imageUuid>/ — no migration needed.
  // Only run migrateNewImages as a defensive pass for the legacy /new/ case
  // (programmatic callers that haven't adopted pre-generation yet).
  const hasNewUrls = [
    ...(productData.images ?? []),
    ...(productData.imagesV2?.map((e) => e.url) ?? []),
  ].some((u) => u.includes("/uploads/products/new/"));

  if (hasNewUrls) {
    if (productData.images && productData.images.length > 0) {
      productData.images = await migrateNewImages(id, productData.images);
    }
    if (productData.imagesV2 && productData.imagesV2.length > 0) {
      const migratedUrls = await migrateNewImages(
        id,
        productData.imagesV2.map((e) => e.url),
      );
      productData.imagesV2 = productData.imagesV2.map((e, i) => ({
        ...e,
        url: migratedUrls[i] ?? e.url,
      }));
    }
  }

  // Defensive check: warn if any URL still references /new/ after migration.
  const allUrls = (productData.imagesV2 ?? productData.images).map((e) =>
    typeof e === "string" ? e : (e as { url: string }).url,
  );
  const unmigrated = allUrls.filter((u) => u.includes("/uploads/products/new/"));
  if (unmigrated.length > 0) {
    console.warn(
      `[createProduct] ${unmigrated.length} image(s) still reference /new/ after migration for product ${id}:`,
      unmigrated,
    );
  }

  // Phase 19 (19-10) — if imagesV2 is provided (new shape with captions),
  // persist it directly. Otherwise fall back to the legacy string[].
  // Mirrors the same logic in updateProduct so both paths stay in sync.
  const imagesToPersist =
    productData.imagesV2 && productData.imagesV2.length > 0
      ? productData.imagesV2
      : productData.images;

  // Clamp the requested thumbnail index to a valid slot in the images array.
  // The form validator already bounds it to 0-9, but if images.length is
  // smaller (uploads removed before save) we coerce back to 0 so storefront
  // grids never index past the array.
  const safeThumb = clampThumbnailIndex(
    productData.thumbnailIndex,
    productData.images.length,
  );

  // Phase 8 — when the form supplies a subcategoryId, resolve its parent
  // category so the legacy products.category_id stays consistent (nav and
  // shop filters still read from both columns during transition).
  const resolvedCategoryId = productData.subcategoryId
    ? await resolveParentCategoryId(productData.subcategoryId)
    : productData.categoryId || null;

  await db.insert(products).values({
    id,
    name: productData.name,
    slug,
    description: productData.description,
    images: imagesToPersist,
    thumbnailIndex: safeThumb,
    materialType: productData.materialType?.trim() || null,
    estimatedProductionDays: productData.estimatedProductionDays ?? null,
    // Quick task 260911-mpw — mandatory shipping weight. productSchema
    // guarantees an integer 1-30000g here, so no re-validation — derived
    // from the parsed productData, never the raw `data` argument.
    shippingWeightKg: (productData.shippingWeightG / 1000).toFixed(3),
    isActive: productData.isActive,
    isFeatured: productData.isFeatured,
    soldOut: productData.soldOut ?? false,
    categoryId: resolvedCategoryId,
    subcategoryId: productData.subcategoryId || null,
    // Phase 19 (19-03) — persist product type chosen at creation
    productType: productData.productType ?? "stocked",
    // Bug 3 — hide flat-rate price pill on storefront PDP.
    hideBasePrice: productData.hideBasePrice ?? false,
    // Quick task 260705-azw — keychain preview body shape.
    keychainShape: productData.keychainShape ?? "square",
    // Accounting v2 - flat product cost (admin-only).
    ...costFieldsForInsert(productData.costPrice, productData.costPerExtraUnit),
  });

  if (variants.length > 0) {
    // Phase 14 — fetch store rates once for cost computation.
    const storeSettings = await getStoreSettingsCached();
    const storeRates = {
      filamentCostPerKg: storeSettings.defaultFilamentCostPerKg,
      electricityCostPerKwh: storeSettings.defaultElectricityCostPerKwh,
      electricityKwhPerHour: storeSettings.defaultElectricityKwhPerHour,
      laborRatePerHour: storeSettings.defaultLaborRatePerHour,
      overheadPercent: storeSettings.defaultOverheadPercent,
    };

    await db.insert(productVariants).values(
      variants.map((v) => {
        // Phase 14 — compute cost_price from breakdown (or keep manual value).
        const breakdown = computeVariantCost(
          {
            costPriceManual: v.costPriceManual,
            costPrice: v.costPrice,
            filamentGrams: v.filamentGrams,
            printTimeHours: v.printTimeHours,
            laborMinutes: v.laborMinutes,
            otherCost: v.otherCostBreakdown,
            filamentRateOverride: v.filamentRateOverride,
            laborRateOverride: v.laborRateOverride,
          },
          storeRates,
        );
        const computedCostPrice =
          breakdown.total > 0 ? String(breakdown.total.toFixed(2)) : toDecimalOrNull(v.costPrice);
        return {
          productId: id,
          price: v.price,
          costPrice: computedCostPrice,
          trackStock: v.trackStock,
          stock: v.stock,
          // Phase 14 breakdown columns
          filamentGrams: toDecimalOrNull(v.filamentGrams),
          printTimeHours: toDecimalOrNull(v.printTimeHours),
          laborMinutes: toDecimalOrNull(v.laborMinutes),
          otherCost: toDecimalOrNull(v.otherCostBreakdown),
          filamentRateOverride: toDecimalOrNull(v.filamentRateOverride),
          laborRateOverride: toDecimalOrNull(v.laborRateOverride),
          costPriceManual: v.costPriceManual ?? false,
        };
      })
    );
  }

  // Phase 19 — auto-seed the 4 locked config fields for keychain products,
  // then wire up unitField/maxUnitCount/priceTiers so new keychains are
  // immediately ready for name personalisation + tier pricing.
  // Wrapped in try/catch so a seeding failure rolls back cleanly: delete the
  // just-inserted product row and return a form-level error.
  if (productData.productType === "keychain") {
    try {
      const keychainShape = productData.keychainShape ?? "square";
      await seedKeychainFields(id, keychainShape, { silent: true });
      // Locate the position-0 locked personalisation field from the seeded
      // fields (avoids AND on a boolean column which can be dialect-sensitive
      // in MariaDB). Square keychains seed a `keycapseq` field; round keeps the
      // legacy `text` field (Phase 25 25-03).
      const allFields = await db
        .select({ id: productConfigFields.id, fieldType: productConfigFields.fieldType, locked: productConfigFields.locked })
        .from(productConfigFields)
        .where(eq(productConfigFields.productId, id));
      const unitFieldType = keychainShape === "square" ? "keycapseq" : "text";
      const nameField = allFields.find((f) => f.fieldType === unitFieldType && f.locked);
      if (nameField) {
        await db
          .update(products)
          .set({
            unitField: nameField.id,
            maxUnitCount: 8,
            priceTiers: JSON.stringify({ 1: 7, 2: 9, 3: 12, 4: 15, 5: 18, 6: 22, 7: 26, 8: 30 }),
          })
          .where(eq(products.id, id));
      }
    } catch (err) {
      console.error("[createProduct] seedKeychainFields failed:", err);
      try {
        await db.delete(products).where(eq(products.id, id));
      } catch {
        // best-effort rollback — ignore secondary error
      }
      return { error: { _form: ["Failed to seed keychain fields"] } };
    }
  }

  // Auto-seed 2 locked colour fields for vending products + flat-price tier.
  if (productData.productType === "vending") {
    try {
      await seedVendingFields(id, { silent: true });
      await db
        .update(products)
        .set({
          unitField: null,
          maxUnitCount: 1,
          priceTiers: JSON.stringify({ 1: 25 }),
        })
        .where(eq(products.id, id));
    } catch (err) {
      console.error("[createProduct] seedVendingFields failed:", err);
      try {
        await db.delete(products).where(eq(products.id, id));
      } catch {
        /* best-effort rollback */
      }
      return { error: { _form: ["Failed to seed vending fields"] } };
    }
  }

  // Quick task 260430-icx — `simple` shares vending's flat-price model
  // (priceTiers={"1":<amount>}, maxUnitCount=1, unitField=null) but does NOT
  // auto-seed any config fields. Admin curates fields freely from the
  // /admin/products/<id>/fields editor. simplePrice required for create.
  if (productData.productType === "simple") {
    const priceStr = (productData.simplePrice ?? "").trim();
    if (!priceStr) {
      try {
        await db.delete(products).where(eq(products.id, id));
      } catch {
        /* best-effort rollback */
      }
      return { error: { simplePrice: ["Price is required for simple products"] } };
    }
    const priceNum = Number(priceStr);
    await db
      .update(products)
      .set({
        unitField: null,
        maxUnitCount: 1,
        priceTiers: JSON.stringify({ 1: priceNum }),
      })
      .where(eq(products.id, id));
  }

  // Quick task 260430-kmr — fan out inline fields[] for simple + configurable.
  // Out-of-scope for keychain/vending/stocked; their seeders/configurator own it.
  if (
    productData.fields &&
    (productData.productType === "simple" || productData.productType === "configurable")
  ) {
    const result = await reconcileInlineFields(id, productData.fields as IncomingField[]);
    if (!result.ok) {
      // Product row already inserted; client will see an error and can retry.
      return { error: { _form: [result.error] } };
    }
  }

  revalidatePath("/admin/products");
  revalidatePath("/admin");
  revalidatePath("/", "layout");
  revalidateTag(CATEGORY_TREE_TAG);
  return { success: true, productId: id };
}

export async function updateProduct(
  id: string,
  data: ProductInput
): Promise<ProductActionResult> {
  await requireAdmin();

  const parsed = productSchema.safeParse(data);
  if (!parsed.success) {
    return { error: parsed.error.flatten().fieldErrors };
  }

  const { variants, ...productData } = parsed.data;

  // Quick task 260430-kmr — sanitise description HTML at the server boundary
  // on the update path too (mirrors createProduct).
  productData.description = sanitizeRichText(productData.description);

  const safeThumb = clampThumbnailIndex(
    productData.thumbnailIndex,
    productData.images.length,
  );

  const resolvedCategoryId = productData.subcategoryId
    ? await resolveParentCategoryId(productData.subcategoryId)
    : productData.categoryId || null;

  // Phase 19 (19-10) — if imagesV2 is provided (new shape with captions),
  // persist it directly (Drizzle's json() column handles serialization).
  // Otherwise fall back to the legacy string[].
  const imagesToPersist = productData.imagesV2 && productData.imagesV2.length > 0
    ? productData.imagesV2
    : productData.images;

  await db
    .update(products)
    .set({
      name: productData.name,
      description: productData.description,
      images: imagesToPersist,
      thumbnailIndex: safeThumb,
      materialType: productData.materialType?.trim() || null,
      estimatedProductionDays: productData.estimatedProductionDays ?? null,
      // Quick task 260911-mpw — mandatory shipping weight. productSchema
      // guarantees an integer 1-30000g here, so no re-validation — derived
      // from the parsed productData, never the raw `data` argument.
      shippingWeightKg: (productData.shippingWeightG / 1000).toFixed(3),
      isActive: productData.isActive,
      isFeatured: productData.isFeatured,
      ...(productData.soldOut !== undefined ? { soldOut: productData.soldOut } : {}),
      categoryId: resolvedCategoryId,
      subcategoryId: productData.subcategoryId || null,
      // Phase 19 (19-03) — persist product type (additive, no variant logic change)
      productType: productData.productType ?? "stocked",
      // Bug 3 — hide flat-rate price pill on storefront PDP.
      hideBasePrice: productData.hideBasePrice ?? false,
      // Quick task 260705-azw — keychain preview body shape.
      keychainShape: productData.keychainShape ?? "square",
      // Accounting v2 - flat product cost; cost_updated_at only moves when a
      // cost value actually changed.
      ...(await costFieldsForUpdate(
        id,
        productData.costPrice,
        productData.costPerExtraUnit,
      )),
    })
    .where(eq(products.id, id));

  // Only replace variants if variants are actually provided in the payload.
  // The edit form passes variants: [] which should NOT delete existing variants.
  if (variants.length > 0) {
    // Delete old variants before inserting new ones.
    await db.delete(productVariants).where(eq(productVariants.productId, id));

    // Phase 14 — fetch store rates once for cost computation.
    const storeSettings = await getStoreSettingsCached();
    const storeRates = {
      filamentCostPerKg: storeSettings.defaultFilamentCostPerKg,
      electricityCostPerKwh: storeSettings.defaultElectricityCostPerKwh,
      electricityKwhPerHour: storeSettings.defaultElectricityKwhPerHour,
      laborRatePerHour: storeSettings.defaultLaborRatePerHour,
      overheadPercent: storeSettings.defaultOverheadPercent,
    };

    await db.insert(productVariants).values(
      variants.map((v) => {
        const breakdown = computeVariantCost(
          {
            costPriceManual: v.costPriceManual,
            costPrice: v.costPrice,
            filamentGrams: v.filamentGrams,
            printTimeHours: v.printTimeHours,
            laborMinutes: v.laborMinutes,
            otherCost: v.otherCostBreakdown,
            filamentRateOverride: v.filamentRateOverride,
            laborRateOverride: v.laborRateOverride,
          },
          storeRates,
        );
        const computedCostPrice =
          breakdown.total > 0 ? String(breakdown.total.toFixed(2)) : toDecimalOrNull(v.costPrice);
        return {
          productId: id,
          price: v.price,
          costPrice: computedCostPrice,
          trackStock: v.trackStock,
          stock: v.stock,
          // Phase 14 breakdown columns
          filamentGrams: toDecimalOrNull(v.filamentGrams),
          printTimeHours: toDecimalOrNull(v.printTimeHours),
          laborMinutes: toDecimalOrNull(v.laborMinutes),
          otherCost: toDecimalOrNull(v.otherCostBreakdown),
          filamentRateOverride: toDecimalOrNull(v.filamentRateOverride),
          laborRateOverride: toDecimalOrNull(v.laborRateOverride),
          costPriceManual: v.costPriceManual ?? false,
        };
      })
    );
  }

  // Phase 19 — if the admin switches an existing product TO keychain type,
  // auto-seed the 4 locked fields if none exist yet (idempotent: if fields
  // already exist we leave them alone). Also wire up unitField/maxUnitCount/
  // priceTiers so the product is immediately ready without manual setup.
  if (productData.productType === "keychain") {
    const [{ value: fieldCount }] = await db
      .select({ value: count() })
      .from(productConfigFields)
      .where(eq(productConfigFields.productId, id));
    if (fieldCount === 0) {
      try {
        const keychainShape = productData.keychainShape ?? "square";
        await seedKeychainFields(id, keychainShape, { silent: true });
        // Find the locked position-0 personalisation field that was just
        // inserted. Square keychains seed a `keycapseq` field; round keeps the
        // legacy `text` field (Phase 25 25-03).
        const allFields = await db
          .select({ id: productConfigFields.id, fieldType: productConfigFields.fieldType, locked: productConfigFields.locked })
          .from(productConfigFields)
          .where(eq(productConfigFields.productId, id));
        const unitFieldType = keychainShape === "square" ? "keycapseq" : "text";
        const nameField = allFields.find((f) => f.fieldType === unitFieldType && f.locked);
        if (nameField) {
          await db
            .update(products)
            .set({
              unitField: nameField.id,
              maxUnitCount: 8,
              priceTiers: JSON.stringify({ 1: 7, 2: 9, 3: 12, 4: 15, 5: 18, 6: 22, 7: 26, 8: 30 }),
            })
            .where(eq(products.id, id));
        }
      } catch (err) {
        console.error("[updateProduct] seedKeychainFields failed:", err);
        // Non-fatal for update — product row is already saved. Log and continue.
      }
    }
  }

  // If the admin switches an existing product TO vending type, auto-seed the
  // 2 locked colour fields if none exist yet. Wire flat-price tier.
  if (productData.productType === "vending") {
    const [{ value: fieldCount }] = await db
      .select({ value: count() })
      .from(productConfigFields)
      .where(eq(productConfigFields.productId, id));
    if (fieldCount === 0) {
      try {
        await seedVendingFields(id, { silent: true });
        await db
          .update(products)
          .set({
            unitField: null,
            maxUnitCount: 1,
            priceTiers: JSON.stringify({ 1: 25 }),
          })
          .where(eq(products.id, id));
      } catch (err) {
        console.error("[updateProduct] seedVendingFields failed:", err);
      }
    }
  }

  // Quick task 260430-icx — `simple` re-writes the tier-pricing trio on every
  // update so admin price edits propagate. NO auto-seed (unlike vending).
  // simplePrice empty -> leave existing tier untouched (form may omit field
  // when user hasn't changed it).
  if (productData.productType === "simple") {
    const priceStr = (productData.simplePrice ?? "").trim();
    if (priceStr) {
      const priceNum = Number(priceStr);
      await db
        .update(products)
        .set({
          unitField: null,
          maxUnitCount: 1,
          priceTiers: JSON.stringify({ 1: priceNum }),
        })
        .where(eq(products.id, id));
    }
  }

  // Quick task 260430-kmr — fan out inline fields[] for simple + configurable.
  // Skips the path entirely for keychain/vending/stocked so their dedicated
  // surfaces (configurator, variants editor) stay authoritative.
  if (
    productData.fields &&
    (productData.productType === "simple" || productData.productType === "configurable")
  ) {
    const result = await reconcileInlineFields(id, productData.fields as IncomingField[]);
    if (!result.ok) {
      return { error: { _form: [result.error] } };
    }
  }

  revalidatePath("/admin/products");
  revalidatePath(`/admin/products/${id}/edit`);
  revalidatePath("/admin");
  revalidatePath("/", "layout");
  revalidateTag(CATEGORY_TREE_TAG);
  return { success: true };
}

export async function deleteProduct(id: string): Promise<ProductActionResult> {
  await requireAdmin();
  // productVariants are cascade-deleted via FK ON DELETE CASCADE on the schema.
  await db.delete(products).where(eq(products.id, id));
  revalidatePath("/admin/products");
  revalidatePath("/admin");
  revalidatePath("/", "layout");
  revalidateTag(CATEGORY_TREE_TAG);
  return { success: true };
}

export async function toggleProductActive(
  id: string,
  isActive: boolean
): Promise<ProductActionResult> {
  await requireAdmin();
  await db.update(products).set({ isActive }).where(eq(products.id, id));
  revalidatePath("/admin/products");
  revalidatePath("/admin");
  revalidatePath("/", "layout");
  revalidateTag(CATEGORY_TREE_TAG);
  return { success: true };
}

export async function toggleProductFeatured(
  id: string,
  isFeatured: boolean
): Promise<ProductActionResult> {
  await requireAdmin();
  await db.update(products).set({ isFeatured }).where(eq(products.id, id));
  revalidatePath("/admin/products");
  revalidatePath("/admin");
  revalidatePath("/", "layout");
  revalidateTag(CATEGORY_TREE_TAG);
  return { success: true };
}

// MariaDB 10.11 does not support LATERAL joins, which Drizzle's relational
// `with: { variants, category }` query builder emits. Manually hydrate the
// relations via extra SELECTs instead — small N, so no N+1 concern.

export async function getProduct(id: string) {
  // Accounting v2: the row now carries admin-only cost columns.
  await requireAdmin();
  const [row] = await db
    .select()
    .from(products)
    .where(eq(products.id, id))
    .limit(1);

  if (!row) return null;

  const variants = await db
    .select()
    .from(productVariants)
    .where(eq(productVariants.productId, id));

  let category: typeof categories.$inferSelect | null = null;
  if (row.categoryId) {
    const [catRow] = await db
      .select()
      .from(categories)
      .where(eq(categories.id, row.categoryId))
      .limit(1);
    if (catRow) category = catRow;
  }

  let subcategory: typeof subcategories.$inferSelect | null = null;
  if (row.subcategoryId) {
    const [subRow] = await db
      .select()
      .from(subcategories)
      .where(eq(subcategories.id, row.subcategoryId))
      .limit(1);
    if (subRow) subcategory = subRow;
  }

  return {
    ...row,
    images: ensureImagesArray(row.images),
    // Phase 19 (19-10) — expose the V2 shape so the admin edit form can
    // populate captions without re-uploading. ensureImagesV2 handles both the
    // legacy string[] and the new {url, caption, alt} object shape.
    imagesV2: ensureImagesV2(row.images),
    variants,
    category,
    subcategory,
  };
}

export async function getProducts() {
  // Accounting v2: rows carry admin-only cost columns.
  await requireAdmin();
  const list = await db
    .select()
    .from(products)
    .orderBy(desc(products.createdAt));

  if (list.length === 0) return [];

  const ids = list.map((p) => p.id);
  const variantRows = await db
    .select()
    .from(productVariants)
    .where(inArray(productVariants.productId, ids));

  const categoryIds = Array.from(
    new Set(list.map((p) => p.categoryId).filter((v): v is string => !!v))
  );
  const categoryRows =
    categoryIds.length > 0
      ? await db
          .select()
          .from(categories)
          .where(inArray(categories.id, categoryIds))
      : [];

  const subcategoryIds = Array.from(
    new Set(list.map((p) => p.subcategoryId).filter((v): v is string => !!v)),
  );
  const subcategoryRows =
    subcategoryIds.length > 0
      ? await db
          .select()
          .from(subcategories)
          .where(inArray(subcategories.id, subcategoryIds))
      : [];

  const variantByProduct = new Map<string, typeof variantRows>();
  for (const v of variantRows) {
    const bucket = variantByProduct.get(v.productId) ?? [];
    bucket.push(v);
    variantByProduct.set(v.productId, bucket);
  }

  const categoryById = new Map(categoryRows.map((c) => [c.id, c]));
  const subcategoryById = new Map(subcategoryRows.map((s) => [s.id, s]));

  return list.map((p) => ({
    ...p,
    images: ensureImagesArray(p.images),
    variants: variantByProduct.get(p.id) ?? [],
    category: p.categoryId ? categoryById.get(p.categoryId) ?? null : null,
    subcategory: p.subcategoryId
      ? subcategoryById.get(p.subcategoryId) ?? null
      : null,
  }));
}

// ============================================================================
// Quick task 260705-dw2 — Duplicate product
// ============================================================================

/**
 * Clone every product_config_fields row from sourceId to destId with fresh
 * ids. Select-field per-option images are physically copied + rewritten too.
 * Returns a Map<oldFieldId, newFieldId> so callers can remap pointers
 * (e.g. products.unitField) after the clone.
 *
 * Does NOT call seedKeychainFields/seedVendingFields — those would create
 * duplicate rows. Keychain/vending/simple/configurable config fields are all
 * plain productConfigFields rows and are covered by this single clone path.
 */
async function cloneConfigFields(
  sourceId: string,
  destId: string,
): Promise<Map<string, string>> {
  const rows = await db
    .select()
    .from(productConfigFields)
    .where(eq(productConfigFields.productId, sourceId));

  const map = new Map<string, string>();

  for (const row of rows) {
    const newFieldId = randomUUID();

    let configJsonToPersist: string | null = row.configJson;
    if (row.fieldType === "select") {
      try {
        const parsed = ensureConfigJson(row.fieldType, row.configJson) as SelectFieldConfig;
        const rewrittenOptions = await Promise.all(
          parsed.options.map(async (opt) => {
            if (!opt.imageUrl) return opt;
            const [copiedUrl] = await copyProductImages(sourceId, destId, [opt.imageUrl]);
            return { ...opt, imageUrl: copiedUrl ?? opt.imageUrl };
          }),
        );
        configJsonToPersist = JSON.stringify({ ...parsed, options: rewrittenOptions });
      } catch (err) {
        console.error(
          `[cloneConfigFields] failed to parse/rewrite select configJson for field ${row.id}:`,
          err,
        );
        // Fall back to copying configJson verbatim rather than dropping it.
        configJsonToPersist = row.configJson;
      }
    }

    await db.insert(productConfigFields).values({
      id: newFieldId,
      productId: destId,
      position: row.position,
      fieldType: row.fieldType,
      label: row.label,
      helpText: row.helpText,
      required: row.required,
      locked: row.locked,
      configJson: configJsonToPersist,
    });

    map.set(row.id, newFieldId);
  }

  return map;
}

/**
 * Clone the options -> values -> variants tree from sourceId to destId.
 * Only meaningfully populated for stocked products, but safe to run for any
 * productType — it no-ops when there are no options/variants.
 *
 * Every cloned variant gets a FRESH, batch-unique SKU (never the source's
 * SKU string) derived from the remapped option-value labels + destSlug.
 * Variant-level imageUrl is physically copied via copyProductImages.
 */
async function cloneVariantTree(
  sourceId: string,
  destId: string,
  destSlug: string,
): Promise<void> {
  // 1. Options
  const opts = await db
    .select()
    .from(productOptions)
    .where(eq(productOptions.productId, sourceId));

  const optionIdMap = new Map<string, string>();
  for (const opt of opts) {
    const newOptionId = randomUUID();
    await db.insert(productOptions).values({
      id: newOptionId,
      productId: destId,
      name: opt.name,
      position: opt.position,
    });
    optionIdMap.set(opt.id, newOptionId);
  }

  if (opts.length === 0) return;

  // 2. Values
  const values = await db
    .select()
    .from(productOptionValues)
    .where(inArray(productOptionValues.optionId, opts.map((o) => o.id)));

  const valueIdMap = new Map<string, string>();
  // Keep the original value row around for cloned-variant SKU/label lookups.
  const clonedValueById = new Map<string, typeof values[number]>();

  for (const val of values) {
    const newValueId = randomUUID();
    const newOptionId = optionIdMap.get(val.optionId);
    if (!newOptionId) continue; // defensive — shouldn't happen
    await db.insert(productOptionValues).values({
      id: newValueId,
      optionId: newOptionId,
      value: val.value,
      position: val.position,
      swatchHex: val.swatchHex,
      colorId: val.colorId,
    });
    valueIdMap.set(val.id, newValueId);
    clonedValueById.set(val.id, val);
  }

  // 3. Variants
  const vars = await db
    .select()
    .from(productVariants)
    .where(eq(productVariants.productId, sourceId));

  const usedSkus = new Set<string>();

  for (const v of vars) {
    const oldValueIds = [
      v.option1ValueId,
      v.option2ValueId,
      v.option3ValueId,
      v.option4ValueId,
      v.option5ValueId,
      v.option6ValueId,
    ];
    const newValueIds = oldValueIds.map((id) => (id ? valueIdMap.get(id) ?? null : null));
    const labelParts = oldValueIds.map((id) => (id ? clonedValueById.get(id)?.value ?? null : null));

    let newImageUrl: string | null = v.imageUrl;
    if (v.imageUrl) {
      const [copied] = await copyProductImages(sourceId, destId, [v.imageUrl]);
      newImageUrl = copied ?? v.imageUrl;
    }

    const base = generateVariantSku(destSlug, labelParts);
    let sku = base;
    let n = 2;
    while (usedSkus.has(sku)) {
      sku = `${base}-${n}`;
      n += 1;
    }
    usedSkus.add(sku);

    await db.insert(productVariants).values({
      id: randomUUID(),
      productId: destId,
      price: v.price,
      costPrice: v.costPrice,
      inStock: v.inStock,
      lowStockThreshold: v.lowStockThreshold,
      stock: v.stock,
      trackStock: v.trackStock,
      filamentGrams: v.filamentGrams,
      printTimeHours: v.printTimeHours,
      laborMinutes: v.laborMinutes,
      otherCost: v.otherCost,
      filamentRateOverride: v.filamentRateOverride,
      laborRateOverride: v.laborRateOverride,
      costPriceManual: v.costPriceManual,
      option1ValueId: newValueIds[0],
      option2ValueId: newValueIds[1],
      option3ValueId: newValueIds[2],
      option4ValueId: newValueIds[3],
      option5ValueId: newValueIds[4],
      option6ValueId: newValueIds[5],
      sku,
      imageUrl: newImageUrl,
      labelCache: v.labelCache,
      position: v.position,
      salePrice: v.salePrice,
      saleFrom: v.saleFrom,
      saleTo: v.saleTo,
      isDefault: v.isDefault,
      weightG: v.weightG,
      allowPreorder: v.allowPreorder,
    });
  }
}

/**
 * Deep-clones a product (any productType) into a new draft. Handler-level
 * requireAdmin() is the FIRST await (T-dw2-01, CVE-2025-29927 convention).
 *
 * The duplicate is ALWAYS isActive=false regardless of the source's active
 * state. Order history, reviews, and wishlists are never touched — the
 * clone is restricted to product-owned tables (T-dw2-05, accepted).
 */
export async function duplicateProduct(productId: string): Promise<ProductActionResult> {
  await requireAdmin();

  const [src] = await db
    .select()
    .from(products)
    .where(eq(products.id, productId))
    .limit(1);
  if (!src) {
    return { error: "Product not found" };
  }

  const newId = randomUUID();

  // Product-level images: parse (preserves caption/alt), physically copy,
  // then rebuild the V2 objects with rewritten URLs.
  const sourceEntries = ensureImagesV2(src.images);
  const rewrittenUrls = await copyProductImages(
    productId,
    newId,
    sourceEntries.map((e) => e.url),
  );
  const rewrittenEntries = sourceEntries.map((e, i) => ({
    ...e,
    url: rewrittenUrls[i] ?? e.url,
  }));

  const newName = `${src.name} (Copy)`;
  const newSlug = await generateUniqueProductSlug(newName);

  await db.insert(products).values({
    id: newId,
    name: newName,
    slug: newSlug,
    description: src.description,
    images: rewrittenEntries,
    thumbnailIndex: src.thumbnailIndex,
    materialType: src.materialType,
    productType: src.productType,
    maxUnitCount: src.maxUnitCount,
    priceTiers: src.priceTiers,
    weightTiers: src.weightTiers,
    unitField: null, // remapped below once cloneConfigFields returns the id map
    estimatedProductionDays: src.estimatedProductionDays,
    isActive: false, // ALWAYS draft, regardless of src.isActive
    isFeatured: src.isFeatured,
    categoryId: src.categoryId,
    subcategoryId: src.subcategoryId,
    shippingWeightKg: src.shippingWeightKg,
    shippingLengthCm: src.shippingLengthCm,
    shippingWidthCm: src.shippingWidthCm,
    shippingHeightCm: src.shippingHeightCm,
    hideBasePrice: src.hideBasePrice,
    keychainShape: src.keychainShape,
    // Accounting v2 - a copy starts with the same cost.
    costPrice: src.costPrice,
    costPerExtraUnit: src.costPerExtraUnit,
    costUpdatedAt: src.costPrice !== null || src.costPerExtraUnit !== null ? new Date() : null,
  });

  const fieldIdMap = await cloneConfigFields(productId, newId);

  if (src.unitField) {
    const newUnitFieldId = fieldIdMap.get(src.unitField);
    if (newUnitFieldId) {
      await db
        .update(products)
        .set({ unitField: newUnitFieldId })
        .where(eq(products.id, newId));
    }
  }

  await cloneVariantTree(productId, newId, newSlug);

  revalidatePath("/admin/products");
  revalidatePath("/admin");
  revalidatePath("/", "layout");
  revalidateTag(CATEGORY_TREE_TAG);

  return { success: true, productId: newId };
}
