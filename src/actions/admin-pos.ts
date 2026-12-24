"use server";

import { db } from "@/lib/db";
import { discountAmount, type SaleDiscount } from "@/lib/pos-counter-types";
import {
  orders,
  orderItems,
  products,
  productVariants,
  productConfigFields,
  coupons,
  user,
  account,
} from "@/lib/db/schema";
import { and, asc, desc, eq, inArray, like, ne, or, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { inTillContext } from "@/lib/pos-device";
import { requireAdmin, requireAdminOrTill } from "@/lib/auth-helpers";
import { revalidatePath } from "next/cache";
import { formatOrderNumber } from "@/lib/orders";
import { assertValidTransition } from "@/lib/orders";
import { autoQuoteShipping } from "@/lib/shipping-auto";
import { HAND_DELIVERY_NAME } from "@/lib/hand-delivery";
import { PAYMENT_METHODS, type PaymentMethod } from "@/lib/accounting-types";
import { applyCouponToSubtotal, type CouponSnapshot } from "@/lib/pricing";
import { redeemCoupon } from "@/actions/coupons";
import { pickImage } from "@/lib/image-manifest";
import { hydrateProductVariants } from "@/lib/variants";
import { resolveUnitCosts, costColumns } from "@/lib/product-cost";
import { deriveUnitCount } from "@/lib/product-cost-math";
import { getConfigurableProductData } from "@/lib/configurable-product-data";
import { renderDescription } from "@/lib/render-description";
import {
  ensureImagesV2,
  ensureConfigJson,
  ensureTiers,
  ensureKeycapSequence,
  lookupTierPriceBySlotCount,
  buildKeycapSequenceSummary,
} from "@/lib/config-fields";
import type { KeycapSeqConfig } from "@/lib/config-fields";
import { KEYCAP_ICON_BY_ID } from "@/lib/keycap-icons";
import { sanitizeCustomText, customKey, buildConfigSummaryServer } from "@/lib/custom-text";
import { isMultiPick, rederiveMultiPicks } from "@/lib/multi-pick";
import type { SelectFieldConfig } from "@/lib/config-fields";
import type { PictureData } from "@/lib/image-manifest";
import type { PublicConfigField } from "@/lib/configurable-product-data";

/**
 * Phase 20 (20-05 / 20-09b) — Admin POS multi-line order builder server actions.
 *
 * Provides:
 *   - getPosProductSearch      : type-ahead search across active products
 *   - getPosProductHydration   : full PDP hydration for mounting <ProductDetail> in POS
 *   - createPosOrder           : write one orders row + N order_items in a transaction
 *   - setOrderAwaitingCustomer : transition pending → awaiting_customer
 *
 * Every export awaits `requireAdmin()` first (CVE-2025-29927 mitigation).
 * MariaDB 10.11 no-LATERAL rule: every read uses manual multi-query hydration.
 * D-06 sentinel: free-text lines write productId='manual' + variantId='manual'.
 *
 * 20-09b rework: getPosConfigFields + getStockedVariantsForPos removed —
 * the POS now mounts the customer <ProductDetail> directly (onAddToOrder callback)
 * so separate config-field and variant queries are no longer needed.
 */

// ============================================================================
// Types
// ============================================================================

export type PosProductResult = {
  id: string;
  name: string;
  productType: string;
  thumbnailUrl: string | null;
  variantCount: number;
  /** Minimum variant price (MYR). Null for configurable/keychain products
   *  that use priceTiers instead of a flat variant price. */
  minPrice: number | null;
};

/** Discriminated union for POS order lines. */
export type PosLineStocked = {
  kind: "stocked";
  productId: string;
  variantId: string;
  quantity: number;
  unitPriceOverride?: number;
};

export type PosLineConfigurable = {
  kind: "configurable";
  productId: string;
  variantId?: string;
  quantity: number;
  configurationData: string; // JSON string
  computedUnitPrice: number;
  unitPriceOverride?: number;
};

export type PosLineFreeText = {
  kind: "free_text";
  name: string;
  quantity: number;
  unitPrice: number;
  description?: string;
};

/**
 * Counter-sale line for a tier-priced product (e.g. keyboard clicker by
 * keycap count). The price is read from the product's priceTiers on the
 * server; the client never supplies one. Keeps the real productId and the
 * count so the accounting cost tiers apply.
 */
export type PosLineCounterTier = {
  kind: "counter_tier";
  productId: string;
  quantity: number;
  unitCount: number;
};

export type PosLine =
  | PosLineStocked
  | PosLineConfigurable
  | PosLineFreeText
  | PosLineCounterTier;

export type PosOrderCustomer = {
  name: string;
  email?: string;
  phone: string;
  addressLine1: string;
  addressLine2?: string;
  city: string;
  state: string;
  postcode: string;
  country?: string;
};

export type PosOrderInput = {
  lines: PosLine[];
  customer: PosOrderCustomer;
  shippingOverride?: number;
  couponCode?: string;
  shippingCourier?: { serviceCode: string; serviceName: string } | null;
  /** Admin hands the order over in person: no courier, no shipping charge. */
  handDelivery?: boolean;
  /** Where the money goes (bank, Touch 'n Go, cash...). Null = not decided yet. */
  paymentMethod?: PaymentMethod | null;
  /** Client-generated UUID so an offline sale can be retried without duplicating. */
  orderId?: string;
  /** Counter (walk-in) sale: attribute to the shared "Counter sale" customer. */
  counterSale?: boolean;
  /** Counter sale only: a discount on the whole sale, set at the till. */
  counterDiscount?: SaleDiscount | null;
};

export type CreatePosOrderResult =
  | { ok: true; orderId: string; orderNumber: string }
  | { ok: false; error: string };

/**
 * Hydration payload returned by getPosProductHydration.
 * Mirrors what src/app/(store)/products/[slug]/page.tsx fetches for ProductDetail.
 */
export type PosProductHydration = {
  product: {
    id: string;
    name: string;
    slug: string;
    description: string;
    descriptionHtml: string;
    images: string[];
    imageCaptions: (string | null | undefined)[];
    materialType: string | null;
    estimatedProductionDays: number | null;
    category: { name: string; slug: string } | null;
    options: Awaited<ReturnType<typeof hydrateProductVariants>>["options"];
    hydratedVariants: Awaited<ReturnType<typeof hydrateProductVariants>>["variants"];
    productType: "stocked" | "configurable" | "keychain" | "vending" | "simple";
    hideBasePrice: boolean;
  };
  pictures: PictureData[];
  variantPictures: Record<string, PictureData | null>;
  configurableData:
    | { fields: PublicConfigField[]; maxUnitCount: number | null; priceTiers: Record<string, number>; unitField: string | null }
    | undefined;
};

// Sentinel for /admin/orders email domain (mirrors admin-manual-orders.ts pattern)
const SENTINEL_EMAIL_DOMAIN = "@3dninjaz.local";

// ============================================================================
// resolvePosCustomerId — find-or-create customer user row inside a transaction
// ============================================================================

/**
 * Resolve (find or create) a customer `user` row inside the createPosOrder
 * transaction so the order is attributed to a real customer, not the admin.
 *
 * Resolution ladder (runs inside the caller's tx so it rolls back with the order):
 *  1. find-by-email: if customerEmail is a real address (not a sentinel), SELECT
 *     WHERE email = trimmedEmail AND id != adminUserId. The admin guard means that
 *     even if the operator typed the admin's own email the admin row is skipped and
 *     a new customer row is created instead (REQ-4).
 *  2. find-by-phone-via-orders (only when customerEmail is a sentinel): SELECT
 *     orders.userId WHERE shippingPhone = phone ORDER BY createdAt DESC LIMIT 1;
 *     skip any userId equal to adminUserId (legacy admin-attributed rows).
 *  3. create-new: INSERT user with randomUUID, role="customer", emailVerified=false.
 *     No `account` row — customer cannot log in until they do a password reset.
 *
 * Race handling: on ER_DUP_ENTRY (email UNIQUE collision from a concurrent create)
 * re-SELECT with the same admin guard. If that still returns nothing (the collision
 * was against the admin's own email row), throw a descriptive error.
 */
/** One shared customer row for every walk-in counter sale (no junk user per sale). */
const COUNTER_CUSTOMER_EMAIL = `counter-sales${SENTINEL_EMAIL_DOMAIN}`;
async function resolveCounterCustomerId(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
): Promise<string> {
  const [found] = await tx
    .select({ id: user.id })
    .from(user)
    .where(eq(user.email, COUNTER_CUSTOMER_EMAIL))
    .limit(1);
  if (found) {
    // Fail closed: this row must be a system row. If anyone ever registered a login for it,
    // refuse rather than attribute counter sales to a customer who can sign in and see them.
    const [login] = await tx.select({ id: account.id }).from(account).where(eq(account.userId, found.id)).limit(1);
    if (login) throw new Error("Counter sale customer has a login. Remove it before taking counter sales.");
    return found.id;
  }
  const id = randomUUID();
  const now = new Date();
  try {
    await tx.insert(user).values({
      id, name: "Counter sale", email: COUNTER_CUSTOMER_EMAIL, emailVerified: false,
      role: "customer", createdAt: now, updatedAt: now,
    });
    return id;
  } catch (err) {
    if ((err as { code?: string }).code === "ER_DUP_ENTRY") {
      const [again] = await tx.select({ id: user.id }).from(user).where(eq(user.email, COUNTER_CUSTOMER_EMAIL)).limit(1);
      if (again) return again.id;
    }
    throw err;
  }
}

async function resolvePosCustomerId(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  args: {
    customerEmail: string;
    name: string;
    phone: string;
    adminUserId: string;
  },
): Promise<string> {
  const { customerEmail, name, phone, adminUserId } = args;

  const isSentinel = customerEmail.endsWith(SENTINEL_EMAIL_DOMAIN);

  // ── Step 1: find-by-email (skip sentinel emails — they are not real addresses) ──
  if (!isSentinel) {
    const [found] = await tx
      .select({ id: user.id })
      .from(user)
      .where(and(eq(user.email, customerEmail), ne(user.id, adminUserId)))
      .limit(1);
    if (found) return found.id;
  }

  // ── Step 2: find-by-phone via prior orders (only when no real email given) ──
  if (isSentinel && phone) {
    const [phoneOrder] = await tx
      .select({ userId: orders.userId })
      .from(orders)
      .where(eq(orders.shippingPhone, phone))
      .orderBy(desc(orders.createdAt))
      .limit(1);
    // phoneOrder.userId may be null for guest orders — skip those (no account to re-use).
    if (phoneOrder && phoneOrder.userId !== null && phoneOrder.userId !== adminUserId) {
      return phoneOrder.userId;
    }
  }

  // ── Step 3: create-new customer row ─────────────────────────────────────────
  const newId = randomUUID();
  const now = new Date();
  try {
    await tx.insert(user).values({
      id: newId,
      name,
      email: customerEmail,
      emailVerified: false,
      role: "customer",
      createdAt: now,
      updatedAt: now,
    });
    return newId;
  } catch (err: unknown) {
    // ER_DUP_ENTRY: concurrent create for the same email — re-select and reuse
    const isdup =
      (err as { code?: string; errno?: number }).code === "ER_DUP_ENTRY" ||
      (err as { errno?: number }).errno === 1062;
    if (isdup) {
      const [raceFound] = await tx
        .select({ id: user.id })
        .from(user)
        .where(and(eq(user.email, customerEmail), ne(user.id, adminUserId)))
        .limit(1);
      if (raceFound) return raceFound.id;
      // The collision was against the admin's own email row — operator data-entry error
      throw new Error(
        "The email entered belongs to the admin account. Please enter the customer's own email or leave it blank.",
      );
    }
    throw err;
  }
}

// ============================================================================
// Task 1: Read helpers
// ============================================================================

/**
 * Type-ahead product search for the POS product picker.
 * Returns up to 25 active products matching name or SKU.
 * Excludes archived/inactive products. No LATERAL joins (MariaDB 10.11).
 */
export async function getPosProductSearch(
  query: string,
): Promise<PosProductResult[]> {
  const session = await requireAdmin();
  void session;

  const trimmed = (query ?? "").trim();
  if (!trimmed) return [];

  // Search active products by name. MariaDB LIKE is case-insensitive by default
  // on utf8mb4_general_ci collation — no need for LOWER().
  const productRows = await db
    .select({
      id: products.id,
      name: products.name,
      productType: products.productType,
      images: products.images,
      thumbnailIndex: products.thumbnailIndex,
    })
    .from(products)
    .where(
      and(
        eq(products.isActive, true),
        like(products.name, `%${trimmed}%`),
      ),
    )
    .limit(25);

  if (productRows.length === 0) return [];

  // Batch fetch variant counts + min prices per product (no LATERAL)
  const productIds = productRows.map((p) => p.id);
  const variantAggRows = await db
    .select({
      productId: productVariants.productId,
      cnt: sql<number>`COUNT(*)`,
      minPrice: sql<string>`MIN(CAST(price AS DECIMAL(10,2)))`,
    })
    .from(productVariants)
    .where(inArray(productVariants.productId, productIds))
    .groupBy(productVariants.productId);

  const countByProduct = new Map<string, number>(
    variantAggRows.map((r) => [r.productId, Number(r.cnt)]),
  );
  const minPriceByProduct = new Map<string, number | null>(
    variantAggRows.map((r) => [
      r.productId,
      r.minPrice !== null ? Number(r.minPrice) : null,
    ]),
  );

  return productRows.map((p) => {
    // Pick thumbnail URL from images array (JSON LONGTEXT — parse safely)
    let thumbnailUrl: string | null = null;
    try {
      const rawImages = typeof p.images === "string"
        ? JSON.parse(p.images as string)
        : p.images;
      const arr = Array.isArray(rawImages) ? rawImages : [];
      const idx = typeof p.thumbnailIndex === "number" ? p.thumbnailIndex : 0;
      const entry = arr[idx] ?? arr[0];
      if (typeof entry === "string") thumbnailUrl = entry;
      else if (entry && typeof entry === "object" && "url" in entry)
        thumbnailUrl = entry.url as string;
    } catch {
      thumbnailUrl = null;
    }

    return {
      id: p.id,
      name: p.name,
      productType: p.productType,
      thumbnailUrl,
      variantCount: countByProduct.get(p.id) ?? 0,
      minPrice: minPriceByProduct.get(p.id) ?? null,
    };
  });
}

// ============================================================================
// Task 1a: getPosRecentProducts — initial product grid (no search query)
// ============================================================================

/**
 * Returns up to 40 active products sorted by most recently updated — used to
 * populate the POS product-tile grid before the admin types a search query.
 * MariaDB-safe: manual multi-query hydration (no LATERAL).
 */
export async function getPosRecentProducts(): Promise<PosProductResult[]> {
  await requireAdmin();

  const productRows = await db
    .select({
      id: products.id,
      name: products.name,
      productType: products.productType,
      images: products.images,
      thumbnailIndex: products.thumbnailIndex,
    })
    .from(products)
    .where(eq(products.isActive, true))
    .orderBy(desc(products.updatedAt))
    .limit(40);

  if (productRows.length === 0) return [];

  const productIds = productRows.map((p) => p.id);
  const variantAggRows = await db
    .select({
      productId: productVariants.productId,
      cnt: sql<number>`COUNT(*)`,
      minPrice: sql<string>`MIN(CAST(price AS DECIMAL(10,2)))`,
    })
    .from(productVariants)
    .where(inArray(productVariants.productId, productIds))
    .groupBy(productVariants.productId);

  const countByProduct = new Map<string, number>(
    variantAggRows.map((r) => [r.productId, Number(r.cnt)]),
  );
  const minPriceByProduct = new Map<string, number | null>(
    variantAggRows.map((r) => [
      r.productId,
      r.minPrice !== null ? Number(r.minPrice) : null,
    ]),
  );

  return productRows.map((p) => {
    let thumbnailUrl: string | null = null;
    try {
      const rawImages = typeof p.images === "string"
        ? JSON.parse(p.images as string)
        : p.images;
      const arr = Array.isArray(rawImages) ? rawImages : [];
      const idx = typeof p.thumbnailIndex === "number" ? p.thumbnailIndex : 0;
      const entry = arr[idx] ?? arr[0];
      if (typeof entry === "string") thumbnailUrl = entry;
      else if (entry && typeof entry === "object" && "url" in entry)
        thumbnailUrl = entry.url as string;
    } catch {
      thumbnailUrl = null;
    }

    return {
      id: p.id,
      name: p.name,
      productType: p.productType,
      thumbnailUrl,
      variantCount: countByProduct.get(p.id) ?? 0,
      minPrice: minPriceByProduct.get(p.id) ?? null,
    };
  });
}

// ============================================================================
// Task 1b: getPosProductHydration
// ============================================================================

/**
 * Fetch the full PDP hydration payload for a given product id.
 * Mirrors the server-side data fetching in src/app/(store)/products/[slug]/page.tsx
 * so the POS can mount <ProductDetail> with identical props.
 *
 * Does NOT include isWishlistedInitial / ratingAvg / ratingCount — POS passes
 * false / 0 for those (not needed in the admin context).
 *
 * Uses manual multi-query hydration (no LATERAL — MariaDB 10.11).
 */
export async function getPosProductHydration(
  productId: string,
): Promise<PosProductHydration | null> {
  const session = await requireAdmin();
  void session;

  // Fetch the base product row (active OR inactive — admin sees all)
  const [row] = await db
    .select()
    .from(products)
    .where(eq(products.id, productId))
    .limit(1);

  if (!row) return null;

  // Resolve images array (MariaDB JSON LONGTEXT)
  const { ensureImagesArray: _ensureImages } = await (async () => {
    // Inline the same logic as catalog.ts ensureImagesArray
    function ensureImagesArray(raw: unknown): string[] {
      return ensureImagesV2(raw).map((e) => e.url);
    }
    return { ensureImagesArray };
  })();

  const images = _ensureImages(row.images);
  const imagesV2 = ensureImagesV2(row.images);
  const imageCaptions = imagesV2.map((e) => e.caption ?? null);

  // Category name/slug
  let category: { name: string; slug: string } | null = null;
  if (row.categoryId) {
    const { categories } = await import("@/lib/db/schema");
    const [catRow] = await db
      .select({ name: categories.name, slug: categories.slug })
      .from(categories)
      .where(eq(categories.id, row.categoryId))
      .limit(1);
    if (catRow) category = catRow;
  }

  // Hydrate options + variants (same helper the PDP page uses)
  const { options, variants: hydratedVariants } = await hydrateProductVariants(productId);

  // Configurable data — matches page.tsx condition verbatim
  const needsConfigData =
    row.productType === "configurable" ||
    row.productType === "keychain" ||
    row.productType === "vending" ||
    row.productType === "simple";
  const configurableData = needsConfigData
    ? await getConfigurableProductData(productId)
    : undefined;

  // Pre-resolve <picture> sources for all product images
  const pictures = await Promise.all(images.map((u) => pickImage(u)));

  // Per-variant PictureData for variants that have an imageUrl
  const variantPictureEntries = await Promise.all(
    hydratedVariants
      .filter((v) => v.imageUrl)
      .map(async (v) => [v.id, await pickImage(v.imageUrl!)] as const),
  );
  const variantPictures = Object.fromEntries(variantPictureEntries);

  const productType = (row.productType ?? "stocked") as
    | "stocked"
    | "configurable"
    | "keychain"
    | "vending"
    | "simple";

  return {
    product: {
      id: row.id,
      name: row.name,
      slug: row.slug,
      description: row.description ?? "",
      descriptionHtml: renderDescription(row.description ?? ""),
      images,
      imageCaptions,
      materialType: row.materialType ?? null,
      estimatedProductionDays: row.estimatedProductionDays ?? null,
      category,
      options,
      hydratedVariants,
      productType,
      hideBasePrice: row.hideBasePrice ?? false,
    },
    pictures,
    variantPictures,
    configurableData,
  };
}

// ============================================================================
// Task 2: createPosOrder (write path)
// ============================================================================

/**
 * Pull the `values` map out of a stored configurationData snapshot so the
 * shipping quote can resolve per-option and per-tier weights. Returns
 * undefined for free-text lines and unparseable snapshots — the weight ladder
 * then falls back to product weight / defaultWeightKg.
 */
function parseConfigValues(
  raw: string | null | undefined,
): Record<string, string> | undefined {
  if (!raw) return undefined;
  try {
    const parsed = JSON.parse(raw) as { values?: Record<string, string> };
    if (parsed?.values && typeof parsed.values === "object") return parsed.values;
  } catch {
    // Corrupt snapshot — quote on product/default weight instead.
  }
  return undefined;
}

/**
 * Create a POS order with N order_items rows in a single transaction.
 * Handles stocked + configurable + free-text lines.
 * Atomic coupon redemption inside the transaction.
 * D-06: free-text lines use productId='manual' + variantId='manual' sentinels.
 * D-21: paymentMethod is null (set later when customer chooses).
 */
export async function createPosOrder(
  input: PosOrderInput,
): Promise<CreatePosOrderResult> {
  const session = await requireAdminOrTill();
  // The till device link may ring up counter sales and nothing else.
  if (inTillContext() && !input.counterSale) return { ok: false, error: "Forbidden" };

  const { lines, customer, shippingOverride, couponCode, shippingCourier, handDelivery } = input;
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (input.orderId !== undefined && !UUID_RE.test(input.orderId)) {
    return { ok: false, error: "Invalid order id." };
  }
  if (input.orderId) {
    // Retry of a sale that already landed: report success, create nothing.
    const [dup] = await db
      .select({ id: orders.id })
      .from(orders)
      .where(eq(orders.id, input.orderId))
      .limit(1);
    if (dup) {
      return { ok: true, orderId: dup.id, orderNumber: formatOrderNumber(dup.id) };
    }
  }
  const paymentMethod: PaymentMethod | null =
    input.paymentMethod && (PAYMENT_METHODS as readonly string[]).includes(input.paymentMethod)
      ? input.paymentMethod
      : null;

  if (!lines || lines.length === 0) {
    return { ok: false, error: "At least one line is required." };
  }

  // ── Step 1: Validate lines and resolve unit prices ──────────────────────

  type ResolvedLine = {
    productId: string;
    variantId: string;
    productName: string;
    productSlug: string | null;
    productImage: string | null;
    variantLabel: string | null;
    unitPrice: number;
    quantity: number;
    configurationData: string | null;
    /** Accounting v2: server-validated keycap/character count (cost tiers). */
    unitCount: number | null;
  };

  const resolvedLines: ResolvedLine[] = [];

  for (const line of lines) {
    if (line.kind === "free_text") {
      if (!line.name || line.name.trim().length === 0) {
        return { ok: false, error: "Free-text line must have a name." };
      }
      if (typeof line.unitPrice !== "number" || line.unitPrice < 0) {
        return { ok: false, error: `Invalid price for free-text line "${line.name}".` };
      }
      if (typeof line.quantity !== "number" || line.quantity < 1) {
        return { ok: false, error: `Invalid quantity for free-text line "${line.name}".` };
      }
      resolvedLines.push({
        productId: "manual",
        variantId: "manual",
        productName: line.name.trim(),
        productSlug: null,
        productImage: null,
        variantLabel: null,
        unitPrice: line.unitPrice,
        quantity: line.quantity,
        configurationData: null,
        unitCount: null,
      });
      continue;
    }

    if (line.kind === "counter_tier") {
      if (!Number.isInteger(line.quantity) || line.quantity < 1 || line.quantity > 99) {
        return { ok: false, error: "Invalid quantity." };
      }
      if (!Number.isInteger(line.unitCount) || line.unitCount < 1) {
        return { ok: false, error: "Invalid option." };
      }
      const [tp] = await db
        .select({
          name: products.name,
          slug: products.slug,
          images: products.images,
          thumbnailIndex: products.thumbnailIndex,
          priceTiers: products.priceTiers,
          unitField: products.unitField,
        })
        .from(products)
        .where(eq(products.id, line.productId))
        .limit(1);
      if (!tp) return { ok: false, error: `Product ${line.productId} not found.` };
      const tierPrice = ensureTiers(tp.priceTiers)[String(line.unitCount)];
      if (typeof tierPrice !== "number") {
        return { ok: false, error: `"${tp.name}" has no price for ${line.unitCount}.` };
      }
      let tImage: string | null = null;
      try {
        const raw = typeof tp.images === "string" ? JSON.parse(tp.images as string) : tp.images;
        const arr = Array.isArray(raw) ? raw : [];
        const entry = arr[typeof tp.thumbnailIndex === "number" ? tp.thumbnailIndex : 0] ?? arr[0];
        if (typeof entry === "string") tImage = entry;
        else if (entry && typeof entry === "object" && "url" in entry) tImage = (entry as { url: string }).url;
      } catch {
        tImage = null;
      }
      const noun = tp.unitField === "name" ? "letter" : "keycap";
      resolvedLines.push({
        productId: line.productId,
        variantId: "manual",
        productName: tp.name,
        productSlug: tp.slug,
        productImage: tImage,
        variantLabel:
          Object.keys(ensureTiers(tp.priceTiers)).length > 1
            ? `${line.unitCount} ${noun}${line.unitCount === 1 ? "" : "s"}`
            : null,
        unitPrice: tierPrice,
        quantity: line.quantity,
        configurationData: null,
        unitCount: line.unitCount,
      });
      continue;
    }

    if (line.kind === "stocked") {
      // Validate variantId belongs to productId
      const [variantRow] = await db
        .select({
          id: productVariants.id,
          price: productVariants.price,
          salePrice: productVariants.salePrice,
          saleFrom: productVariants.saleFrom,
          saleTo: productVariants.saleTo,
          inStock: productVariants.inStock,
          labelCache: productVariants.labelCache,
        })
        .from(productVariants)
        .where(
          and(
            eq(productVariants.id, line.variantId),
            eq(productVariants.productId, line.productId),
          ),
        )
        .limit(1);

      if (!variantRow) {
        return {
          ok: false,
          error: `Variant ${line.variantId} not found for product ${line.productId}.`,
        };
      }

      const [productRow] = await db
        .select({
          name: products.name,
          slug: products.slug,
          images: products.images,
          thumbnailIndex: products.thumbnailIndex,
        })
        .from(products)
        .where(eq(products.id, line.productId))
        .limit(1);

      if (!productRow) {
        return { ok: false, error: `Product ${line.productId} not found.` };
      }

      // Resolve effective price
      const now = new Date();
      const hasSalePrice = variantRow.salePrice !== null;
      const afterFrom = !variantRow.saleFrom || variantRow.saleFrom <= now;
      const beforeTo = !variantRow.saleTo || variantRow.saleTo >= now;
      const isOnSale = hasSalePrice && afterFrom && beforeTo;
      const basePrice = isOnSale
        ? parseFloat(variantRow.salePrice!)
        : parseFloat(variantRow.price);
      const unitPrice =
        typeof line.unitPriceOverride === "number"
          ? line.unitPriceOverride
          : basePrice;

      // Pick thumbnail image
      let productImage: string | null = null;
      try {
        const rawImages =
          typeof productRow.images === "string"
            ? JSON.parse(productRow.images as string)
            : productRow.images;
        const arr = Array.isArray(rawImages) ? rawImages : [];
        const idx =
          typeof productRow.thumbnailIndex === "number"
            ? productRow.thumbnailIndex
            : 0;
        const entry = arr[idx] ?? arr[0];
        if (typeof entry === "string") productImage = entry;
        else if (entry && typeof entry === "object" && "url" in entry)
          productImage = (entry as { url: string }).url;
      } catch {
        productImage = null;
      }

      resolvedLines.push({
        productId: line.productId,
        variantId: line.variantId,
        productName: productRow.name,
        productSlug: productRow.slug,
        productImage,
        variantLabel: variantRow.labelCache ?? null,
        unitPrice,
        quantity: line.quantity,
        configurationData: null,
        unitCount: null,
      });
      continue;
    }

    if (line.kind === "configurable") {
      const [productRow] = await db
        .select({
          name: products.name,
          slug: products.slug,
          images: products.images,
          thumbnailIndex: products.thumbnailIndex,
          priceTiers: products.priceTiers,
          unitField: products.unitField,
        })
        .from(products)
        .where(eq(products.id, line.productId))
        .limit(1);

      if (!productRow) {
        return { ok: false, error: `Product ${line.productId} not found.` };
      }

      // Accounting v2: validated keycap/character count for cost tiers.
      let validatedUnitCount: number | null = null;

      // Base unit price. For keycapseq lines the client-computed price is NOT
      // trusted — it is replaced below by a server re-derive from slot count
      // (an explicit admin unitPriceOverride still wins, per POS design).
      let unitPrice =
        typeof line.unitPriceOverride === "number"
          ? line.unitPriceOverride
          : line.computedUnitPrice;

      // Pick thumbnail image
      let productImage: string | null = null;
      try {
        const rawImages =
          typeof productRow.images === "string"
            ? JSON.parse(productRow.images as string)
            : productRow.images;
        const arr = Array.isArray(rawImages) ? rawImages : [];
        const idx =
          typeof productRow.thumbnailIndex === "number"
            ? productRow.thumbnailIndex
            : 0;
        const entry = arr[idx] ?? arr[0];
        if (typeof entry === "string") productImage = entry;
        else if (entry && typeof entry === "object" && "url" in entry)
          productImage = (entry as { url: string }).url;
      } catch {
        productImage = null;
      }

      // variantId: use the provided one or fall back to 'manual' sentinel for
      // configurable products with no variant axis (D-06)
      const variantId = line.variantId ?? "manual";

      // quick task 260610-kh3 — T-kh3-01: server re-validation of customInput options.
      // Admin-entered configValues are still re-validated (defense-in-depth).
      let sanitizedConfigData = line.configurationData ?? null;
      if (sanitizedConfigData) {
        let parsedCfg: { values: Record<string, string>; computedPrice: number; computedSummary: string } | null = null;
        try {
          parsedCfg = typeof sanitizedConfigData === "string"
            ? JSON.parse(sanitizedConfigData)
            : sanitizedConfigData as typeof parsedCfg;
        } catch {
          // Unparseable configurationData — let it through as-is.
        }

        if (parsedCfg && parsedCfg.values) {
          // Fetch select fields for this product.
          const configFieldRows = await db
            .select({
              id: productConfigFields.id,
              productId: productConfigFields.productId,
              fieldType: productConfigFields.fieldType,
              label: productConfigFields.label,
              required: productConfigFields.required,
              configJson: productConfigFields.configJson,
            })
            .from(productConfigFields)
            .where(
              and(
                eq(productConfigFields.productId, line.productId),
              ),
            );

          type SelectFieldMeta = {
            id: string;
            label: string;
            options: Array<{ label: string; value: string; customInput?: boolean; customMaxLength?: number }>;
            /** 2026-12-05 multi-pick: full config + required flag for server re-derive. */
            cfg: SelectFieldConfig;
            required: boolean;
            multiple: boolean;
          };
          const selectFields: SelectFieldMeta[] = [];
          for (const row of configFieldRows) {
            if (row.fieldType !== "select") continue;
            try {
              const cfg = ensureConfigJson("select", row.configJson) as SelectFieldConfig;
              selectFields.push({
                id: row.id,
                label: row.label,
                options: cfg.options,
                cfg,
                required: Boolean(row.required),
                multiple: isMultiPick(cfg),
              });
            } catch {
              // skip corrupt rows
            }
          }

          // Phase 25 (25-08) — keycapseq re-derive metadata (POS path).
          type KeycapseqFieldMeta = { id: string; label: string; cfg: KeycapSeqConfig };
          const keycapseqFields: KeycapseqFieldMeta[] = [];
          for (const row of configFieldRows) {
            if (row.fieldType !== "keycapseq") continue;
            try {
              const cfg = ensureConfigJson("keycapseq", row.configJson) as KeycapSeqConfig;
              keycapseqFields.push({ id: row.id, label: row.label, cfg });
            } catch {
              // skip corrupt rows
            }
          }
          const iconLabelById: Record<string, string> = Object.fromEntries(
            Object.entries(KEYCAP_ICON_BY_ID).map(([id, i]) => [id, i.label]),
          );

          const values = parsedCfg.values;
          for (const sf of selectFields) {
            const chosenValue = values[sf.id];
            if (!chosenValue) continue;
            const opt = sf.options.find((o) => o.value === chosenValue);
            if (!opt) continue;

            if (opt.customInput) {
              const raw = values[customKey(sf.id)] ?? "";
              const sanitized = sanitizeCustomText(raw, opt.customMaxLength ?? 30);
              if (sanitized.length === 0) {
                return {
                  ok: false,
                  error: `Please enter the required text for "${opt.label}".`,
                };
              }
              values[customKey(sf.id)] = sanitized;
            } else {
              delete values[customKey(sf.id)];
            }
          }

          // 2026-12-05 multi-pick Select re-derive (POS): clean picks, enforce
          // the minimum, server price. An admin unitPriceOverride still wins.
          {
            const mp = rederiveMultiPicks(values, selectFields, ensureTiers(productRow.priceTiers));
            if (mp && !mp.ok) return { ok: false, error: mp.error };
            if (mp && mp.ok && mp.total > 0) {
              parsedCfg.computedPrice = mp.price;
              validatedUnitCount = mp.total;
              if (typeof line.unitPriceOverride !== "number") unitPrice = mp.price;
            }
          }

          if (selectFields.length > 0) {
            const existingParts = (parsedCfg.computedSummary ?? "")
              .split(" · ")
              .filter((p) =>
                !selectFields.some((sf) =>
                  p.startsWith(sf.label + ": ") || p.startsWith(sf.label + ":"),
                ),
              );
            parsedCfg.computedSummary = buildConfigSummaryServer(
              selectFields,
              values,
              existingParts,
            );
          }

          // Phase 25 (25-08) — keycapseq server re-derive (POS). Even admin POS
          // re-derives price from the validated slot count, filters icon ids to
          // allowedIconIds, caps at maxSlots, and rebuilds the summary. An explicit
          // admin unitPriceOverride still wins; the client computedPrice never does.
          for (const kf of keycapseqFields) {
            const cfg = kf.cfg;
            const slots = ensureKeycapSequence(values[kf.id])
              .filter((s) => s.t === "L" || cfg.allowedIconIds.includes(s.id)) // drop forged icon ids
              .slice(0, cfg.maxSlots); // cap oversized sequences
            const slotCount = slots.length;
            validatedUnitCount = slotCount;

            const tiers = ensureTiers(productRow.priceTiers);
            const serverPrice = lookupTierPriceBySlotCount(tiers, slotCount);
            if (serverPrice === null) {
              return {
                ok: false,
                error: `Invalid keychain configuration for "${kf.label}". Please adjust the number of keycaps and try again.`,
              };
            }
            parsedCfg.computedPrice = serverPrice;
            // Admin override wins; otherwise the order item uses the server price.
            if (typeof line.unitPriceOverride !== "number") {
              unitPrice = serverPrice;
            }

            values[kf.id] = slotCount > 0 ? JSON.stringify(slots) : "";

            const seqSummary = buildKeycapSequenceSummary(slots, iconLabelById);
            const parts = (parsedCfg.computedSummary ?? "").split(" · ");
            parts[0] = seqSummary;
            parsedCfg.computedSummary = parts.filter((p) => p.length > 0).join(" · ");
          }

          // Name-based tiers: length of the unit field value (keycapseq lines
          // already set validatedUnitCount from the validated slot count).
          if (validatedUnitCount === null) {
            validatedUnitCount = deriveUnitCount(productRow.unitField ?? null, values);
          }

          sanitizedConfigData = JSON.stringify(parsedCfg);
        }
      }

      resolvedLines.push({
        productId: line.productId,
        variantId,
        productName: productRow.name,
        productSlug: productRow.slug,
        productImage,
        variantLabel: null,
        unitPrice,
        quantity: line.quantity,
        configurationData: sanitizedConfigData,
        unitCount: validatedUnitCount,
      });
      continue;
    }
  }

  // ── Step 2: Compute subtotal ─────────────────────────────────────────────

  const subtotal = resolvedLines.reduce(
    (sum, l) => sum + l.unitPrice * l.quantity,
    0,
  );

  // ── Step 3: Coupon validation (read-only; redemption happens in tx) ──────

  let couponOff = 0;
  let validatedCouponId: string | null = null;
  let couponSnapshot: CouponSnapshot | null = null;

  if (couponCode && couponCode.trim().length > 0) {
    const upper = couponCode.trim().toUpperCase();

    // Fetch coupon row directly (admin is authenticated; skip the session check
    // in the customer-facing validateCoupon which gates on getSessionUser)
    const [couponRow] = await db
      .select()
      .from(coupons)
      .where(eq(coupons.code, upper))
      .limit(1);

    if (!couponRow) {
      return { ok: false, error: "Invalid coupon code." };
    }
    if (!couponRow.active) {
      return { ok: false, error: "Coupon is not active." };
    }
    const now = new Date();
    if (couponRow.startsAt && couponRow.startsAt > now) {
      return { ok: false, error: "Coupon is not yet valid." };
    }
    if (couponRow.endsAt && couponRow.endsAt < now) {
      return { ok: false, error: "Coupon has expired." };
    }

    couponSnapshot = {
      id: couponRow.id,
      code: couponRow.code,
      type: couponRow.type,
      amount: couponRow.amount,
      minSpend: couponRow.minSpend ?? null,
      startsAt: couponRow.startsAt ?? null,
      endsAt: couponRow.endsAt ?? null,
      usageCap: couponRow.usageCap ?? null,
      usageCount: couponRow.usageCount,
      active: !!couponRow.active,
    };

    try {
      const result = applyCouponToSubtotal(subtotal, couponSnapshot);
      couponOff = result.discount;
      validatedCouponId = couponRow.id;
    } catch (e) {
      return {
        ok: false,
        error:
          e instanceof Error ? e.message : "Coupon could not be applied.",
      };
    }
  }

  // A till discount is kept on the order, so invoices and accounting show it.
  const counterOff = input.counterSale ? discountAmount(subtotal, input.counterDiscount) : 0;

  // ── Step 4: Compute shipping ─────────────────────────────────────────────

  // 260906: an explicit admin override still wins, and a courier the admin
  // already picked in the POS shipping step is honoured by service code.
  // Otherwise quote Delyva live from the customer's address. This used to be
  // a flat shipping_rates lookup wrapped in `catch { shippingCost = 0 }` —
  // and since flat_rate was 0.00 for all 16 states, a POS order with no
  // courier selected shipped free with no error and no log line.
  let shippingCost: number;
  let quotedServiceCode = shippingCourier?.serviceCode ?? null;
  let quotedServiceName = shippingCourier?.serviceName ?? null;

  if (handDelivery) {
    // Hand delivery: nothing to quote, nothing to book.
    shippingCost = 0;
    quotedServiceCode = null;
    quotedServiceName = HAND_DELIVERY_NAME;
  } else if (typeof shippingOverride === "number") {
    shippingCost = shippingOverride;
  } else {
    const auto = await autoQuoteShipping(
      resolvedLines.map((l) => ({
        productId: l.productId,
        // Free-text POS lines carry the 'manual' sentinel, not a real variant;
        // the quote core falls back to product/default weight for those.
        variantId: l.variantId === "manual" ? null : l.variantId,
        quantity: l.quantity,
        unitPrice: l.unitPrice,
        configValues: parseConfigValues(l.configurationData),
      })),
      {
        address1: customer.addressLine1,
        address2: customer.addressLine2 ?? null,
        city: customer.city,
        state: customer.state,
        postcode: customer.postcode,
        country: "MY",
      },
      quotedServiceCode,
    );

    if (!auto.ok) {
      return {
        ok: false,
        error: `Could not price shipping (${auto.error}). Enter a shipping amount manually, or set a fallback rate in /admin/shipping.`,
      };
    }
    shippingCost = auto.quote.cost;
    if (auto.quote.serviceCode) {
      quotedServiceCode = auto.quote.serviceCode;
      quotedServiceName = auto.quote.serviceName;
    }
  }

  // ── Step 5: Compute totals ───────────────────────────────────────────────

  const total = subtotal - couponOff - counterOff + shippingCost;

  // ── Step 6: Generate IDs ─────────────────────────────────────────────────

  const orderId = input.orderId ?? randomUUID();
  const orderNumber = formatOrderNumber(orderId);

  // Sentinel email when admin doesn't supply one
  const customerEmail =
    customer.email && customer.email.trim().length > 0
      ? customer.email.trim()
      : `manual+${orderId}${SENTINEL_EMAIL_DOMAIN}`;

  // ── Steps 7–9: Transaction — insert orders + order_items + redeem coupon ─

  try {
    await db.transaction(async (tx) => {
      // Resolve (find-or-create) a customer user row so the order is attributed
      // to the real customer, not the admin (REQ-1, REQ-4).
      const customerUserId = input.counterSale
        ? await resolveCounterCustomerId(tx)
        : await resolvePosCustomerId(tx, {
            customerEmail,
            name: customer.name,
            phone: customer.phone,
            adminUserId: session.user.id,
          });

      // Insert orders row. paymentMethod comes from the POS picker (where the
      // money goes); null when the admin has not decided yet (old D-21 default).
      await tx.insert(orders).values({
        id: orderId,
        userId: customerUserId,
        status: "pending",
        paymentMethod,
        subtotal: subtotal.toFixed(2),
        shippingCost: shippingCost.toFixed(2),
        ...(counterOff > 0
          ? { discountAmount: counterOff.toFixed(2), discountCode: input.counterDiscount?.kind === "pct" ? `${Math.min(100, input.counterDiscount.value)}%` : null }
          : {}),
        totalAmount: total.toFixed(2),
        currency: "MYR",
        customerEmail,
        shippingName: customer.name,
        shippingPhone: customer.phone,
        shippingLine1: customer.addressLine1,
        shippingLine2: customer.addressLine2 ?? null,
        shippingCity: customer.city,
        shippingState: customer.state,
        shippingPostcode: customer.postcode,
        shippingCountry: customer.country ?? "Malaysia",
        shippingServiceCode: quotedServiceCode,
        shippingServiceName: quotedServiceName,
        shippingQuotedPrice: quotedServiceCode ? shippingCost.toFixed(2) : null,
        sourceType: "manual",
        // customItem* columns stay null for new POS orders (D-06 / REQ-20-2)
        customItemName: null,
        customItemDescription: null,
        customImages: null,
      });

      // Accounting v2 - snapshot per-unit cost (free-text lines resolve to NULL).
      const resolvedCosts = await resolveUnitCosts(
        resolvedLines.map((l) => ({
          productId: l.productId,
          variantId: l.variantId,
          unitCount: l.unitCount,
          configValues: parseConfigValues(l.configurationData),
        })),
        tx,
      );

      // Insert one order_items row per POS line
      for (const [lineIdx, line] of resolvedLines.entries()) {
        const lineTotal = (line.unitPrice * line.quantity).toFixed(2);
        await tx.insert(orderItems).values({
          id: randomUUID(),
          orderId,
          productId: line.productId,
          variantId: line.variantId,
          productName: line.productName,
          productSlug: line.productSlug ?? "",
          productImage: line.productImage ?? null,
          variantLabel: line.variantLabel ?? null,
          unitPrice: line.unitPrice.toFixed(2),
          ...costColumns(resolvedCosts[lineIdx]),
          quantity: line.quantity,
          lineTotal,
          configurationData: line.configurationData ?? null,
        });
      }

      // Step 9: Atomic coupon redemption (inside tx so it rolls back with order).
      // Attribute to customerUserId (not session.user.id) so per-customer coupon
      // usage limits track the customer, not the admin (locked decision).
      if (validatedCouponId) {
        const redemption = await redeemCoupon(
          validatedCouponId,
          orderId,
          customerUserId,
          subtotal,
        );
        if (!redemption.ok) {
          throw new Error(redemption.error ?? "Coupon already exhausted.");
        }
      }
    });
  } catch (err) {
    console.error("[admin-pos] createPosOrder transaction failed:", err);
    const msg =
      err instanceof Error ? err.message : "Could not save the order. Please retry.";
    return { ok: false, error: msg };
  }

  revalidatePath("/admin/orders");
  revalidatePath("/admin/pos");
  return { ok: true, orderId, orderNumber };
}

// ============================================================================
// Task 0b: getPosCustomerSearch — returning-customer lookup for the customer step
// ============================================================================

export type PosCustomerResult = {
  userId: string;
  name: string;
  email: string;
  orderCount: number;
  phone?: string;
  addressLine1?: string;
  addressLine2?: string;
  city?: string;
  state?: string;
  postcode?: string;
};

/**
 * Search customers (non-admin users) by name, email, or phone for the POS
 * customer step. Returns up to 15 results with autofill data from their most
 * recent order.
 *
 * No LATERAL joins (MariaDB 10.11) — fetches matching users/phone-derived ids,
 * then fetches all their orders ordered by createdAt desc, and picks the most
 * recent per user in memory to populate address fields.
 *
 * Phone matching resolves via orders.shippingPhone (user table has no phone
 * column). The phone-candidate query always runs regardless of the name/email
 * match count so that phone-only walk-in searches are never short-circuited.
 */
export async function getPosCustomerSearch(
  query: string,
): Promise<PosCustomerResult[]> {
  await requireAdmin();

  const trimmed = (query ?? "").trim();
  if (!trimmed) return [];

  // ── Candidate source 1: name/email user match ────────────────────────────
  // Search non-admin users by name OR email (LIKE, case-insensitive on MariaDB utf8mb4_general_ci)
  const nameEmailRows = await db
    .select({
      id: user.id,
      name: user.name,
      email: user.email,
    })
    .from(user)
    .where(
      and(
        ne(user.role, "admin"),
        or(
          like(user.name, `%${trimmed}%`),
          like(user.email, `%${trimmed}%`),
        ),
      ),
    )
    .limit(15);

  // ── Candidate source 2: phone match via prior orders ─────────────────────
  // `user` has no phone column — resolve phone matches via orders.shippingPhone.
  // This query ALWAYS runs (not gated on nameEmailRows.length) so that a
  // phone-only search (no name/email user match) is never short-circuited.
  // No LATERAL — plain WHERE + DISTINCT, group in memory.
  const phoneOrderRows = await db
    .select({ userId: orders.userId })
    .from(orders)
    .where(like(orders.shippingPhone, `%${trimmed}%`));

  // Collect phone-derived userIds (unique, exclude duplicates).
  // Filter out null userIds (guest orders have no account to look up).
  const phoneUserIdSet = new Set<string>(
    phoneOrderRows.map((r) => r.userId).filter((id): id is string => id !== null),
  );

  // ── Build union of candidate ids ─────────────────────────────────────────
  const nameEmailIdSet = new Set<string>(nameEmailRows.map((r) => r.id));
  // Phone-only ids: ids found via phone that aren't already in the name/email set
  const phoneOnlyIds = [...phoneUserIdSet].filter((id) => !nameEmailIdSet.has(id));

  // Fetch full user rows for phone-only ids, excluding admin
  let phoneOnlyRows: Array<{ id: string; name: string; email: string }> = [];
  if (phoneOnlyIds.length > 0) {
    phoneOnlyRows = await db
      .select({ id: user.id, name: user.name, email: user.email })
      .from(user)
      .where(
        and(
          ne(user.role, "admin"),
          inArray(user.id, phoneOnlyIds),
        ),
      );
  }

  // Union: name/email matches first (more specific), then phone-only matches
  const allUserRows = [...nameEmailRows, ...phoneOnlyRows].slice(0, 15);

  // If both candidate sources produced nothing, bail
  if (allUserRows.length === 0) return [];

  const userIds = allUserRows.map((u) => u.id);

  // ── Fetch orders for matched users ────────────────────────────────────────
  // No LATERAL — fetch all then group in memory.
  const orderRows = await db
    .select({
      userId: orders.userId,
      shippingName: orders.shippingName,
      shippingPhone: orders.shippingPhone,
      shippingLine1: orders.shippingLine1,
      shippingLine2: orders.shippingLine2,
      shippingCity: orders.shippingCity,
      shippingState: orders.shippingState,
      shippingPostcode: orders.shippingPostcode,
      createdAt: orders.createdAt,
    })
    .from(orders)
    .where(inArray(orders.userId, userIds))
    .orderBy(desc(orders.createdAt));

  // Group orders in memory — pick most recent per user + count.
  // orderRows are filtered by inArray(orders.userId, userIds) so userId is
  // always non-null here; cast is safe.
  const latestOrder = new Map<string, typeof orderRows[number]>();
  const orderCount = new Map<string, number>();

  for (const row of orderRows) {
    const uid = row.userId as string; // non-null: WHERE userId IN (userIds)
    orderCount.set(uid, (orderCount.get(uid) ?? 0) + 1);
    if (!latestOrder.has(uid)) {
      latestOrder.set(uid, row); // Already sorted desc, so first seen = most recent
    }
  }

  return allUserRows.map((u) => {
    const latest = latestOrder.get(u.id);
    return {
      userId: u.id,
      name: u.name,
      email: u.email,
      orderCount: orderCount.get(u.id) ?? 0,
      phone: latest?.shippingPhone ?? undefined,
      addressLine1: latest?.shippingLine1 ?? undefined,
      addressLine2: latest?.shippingLine2 ?? undefined,
      city: latest?.shippingCity ?? undefined,
      state: latest?.shippingState ?? undefined,
      postcode: latest?.shippingPostcode ?? undefined,
    };
  });
}

// ============================================================================
// Task 3.5: getDraftLinkTemplate (thin read for send-draft modal)
// ============================================================================

/**
 * Return the draft_link_template from store_settings.
 * Thin wrapper so the client-side PosSendDraftModal can call it without
 * importing server-only store-settings.ts directly.
 */
export async function getDraftLinkTemplate(): Promise<string | null> {
  const session = await requireAdmin();
  void session;

  const { getStoreSettingsCached } = await import("@/lib/store-settings");
  const settings = await getStoreSettingsCached();
  return settings.draftLinkTemplate ?? null;
}

// ============================================================================
// Task 3: setOrderAwaitingCustomer (W-1 patch)
// ============================================================================

/**
 * Transition an order from pending → awaiting_customer.
 * Called by Plan 20-09 Task 4 (send-draft modal) after generatePaymentLink returns ok.
 * D-23: does NOT touch paymentLinks.usedAt — that is set only in confirmPaymentProof (20-07).
 */
export async function setOrderAwaitingCustomer(
  orderId: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const session = await requireAdmin();
  void session;

  const order = await db.query.orders.findFirst({
    where: eq(orders.id, orderId),
    columns: { id: true, status: true },
  });

  if (!order) {
    return { ok: false, error: "Order not found." };
  }

  try {
    assertValidTransition(order.status, "awaiting_customer");
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? e.message : "Invalid status transition.",
    };
  }

  await db
    .update(orders)
    .set({ status: "awaiting_customer" })
    .where(eq(orders.id, orderId));

  revalidatePath("/admin/orders/" + orderId);
  revalidatePath("/admin/orders");
  return { ok: true };
}
