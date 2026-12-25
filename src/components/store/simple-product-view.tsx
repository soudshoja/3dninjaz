"use client";

/**
 * Quick task 260430-icx — PDP root component for `simple` productType.
 *
 * Lighter cousin of <ConfigurableProductView>:
 *   - Flat price (always priceTiers["1"]). No tier table, no unitField, no
 *     out-of-table state. Customer-filled fields do NOT affect price.
 *   - No live preview (keychain/vending-only). Standard image gallery.
 *   - Iterates fields:
 *       text/number/colour/select  -> existing <ConfiguratorForm> input renderers
 *       textarea                   -> <TextareaDisplay> read-only HTML block
 *   - Add-to-bag: configurationData.values contains ONLY customer-filled
 *     inputs. textarea fields are admin content — excluded entirely.
 *
 * Quick task 260501-spv — simple products may now ALSO carry an optional
 * single-axis variant set (e.g. Size OR Colour). When `hydratedVariants`
 * is non-empty, the view renders the shared <VariantSelector>, switches the
 * displayed price to the selected variant's effectivePrice, and routes the
 * cart through the stocked path ({ variantId, quantity }). When variants
 * are absent the view falls back to the original flat-price flow byte-for-
 * byte. Customer-input fields are hidden in the variant branch — admins
 * choosing variants surrender the free-form configurator side of simple.
 * Admin-content textarea fields still render in both branches.
 */

import { isMultiPick, parsePicks, priceMultiPicks, pickTotal, minPicksFor, describePicks } from "@/lib/multi-pick";
import { useState, useMemo, useCallback, useRef } from "react";
import Image from "next/image";
import { ShoppingBag } from "lucide-react";
import { BRAND } from "@/lib/brand";
import { formatMYR } from "@/lib/format";
import { useCartStore } from "@/stores/cart-store";
import { ConfiguratorForm } from "@/components/store/configurator-form";
import { TextareaDisplay } from "@/components/store/textarea-display";
import { ProductGallery } from "@/components/store/product-gallery";
import { VariantSelector } from "@/components/store/variant-selector";
import { WishlistButton } from "@/components/store/wishlist-button";
import { RatingBadge } from "@/components/store/rating-badge";
import { DescriptionDisplay } from "@/components/store/description-display";
import { PdpProductCare, PdpColourNote } from "@/components/store/pdp-info-blocks";
import type { PublicConfigField } from "@/lib/configurable-product-data";
import type { HydratedOption, HydratedVariant } from "@/lib/variants";
import type { PictureData } from "@/lib/image-manifest";
import type { TextareaFieldConfig, SelectFieldConfig } from "@/lib/config-fields";
import { customKey, CUSTOM_TEXT_SUFFIX } from "@/lib/custom-text";
import { scrollToFirstEmpty } from "@/lib/scroll-to-first-empty";
import { hashConfigurationData } from "@/lib/config-hash";
import { saveClickerShot } from "@/components/store/clicker-3d/clicker-shots";
import { toyChoice, toyFor } from "@/components/store/clicker-3d/toy-for";
import { ToyStage, type ToyStageHandle } from "@/components/store/clicker-3d/toy-stage";
import type { PosAddToOrderLine } from "@/components/store/product-detail";

// ============================================================================
// Types
// ============================================================================

type Props = {
  product: {
    id: string;
    name: string;
    slug: string;
    description: string;
    /** Quick task 260430-kmr — pre-rendered (sanitised) HTML for description. */
    descriptionHtml?: string;
    images: string[];
    imageCaptions?: (string | null | undefined)[];
    materialType: string | null;
    estimatedProductionDays: number | null;
    category: { name: string; slug: string } | null;
    pictures?: PictureData[];
    productType?: "stocked" | "configurable" | "keychain" | "vending" | "simple";
    /** Admin's manual product-level sold-out override; blocks purchase regardless of stock. */
    soldOut?: boolean;
  };
  fields: PublicConfigField[];
  /** Always 1 for simple products — kept for prop-shape parity with ConfigurableProductView. */
  maxUnitCount: number | null;
  /** Always {"1": flatPrice} for simple products. */
  priceTiers: Record<string, number>;
  /** Always null for simple products (no unit-driven pricing). */
  unitField: string | null;
  isWishlistedInitial?: boolean;
  ratingAvg?: number;
  ratingCount?: number;
  /**
   * Quick task 260501-spv — optional single-axis variant set. When non-empty
   * the SimpleProductView swaps its flat-price flow for a variant-driven
   * one (selector + variantId-keyed cart). When empty / undefined the
   * original flat-price flow is preserved byte-for-byte.
   */
  options?: HydratedOption[];
  hydratedVariants?: HydratedVariant[];
  /** Pre-resolved <picture> sources keyed by variantId — mirrors stocked PDP. */
  variantPictures?: Record<string, PictureData | null>;
  /** Bug 3 — when true, hide the flat-rate base-price pill until a select option resolves the price. */
  hideBasePrice?: boolean;
  /**
   * POS-only: when set, "Add to bag" becomes "Add to order" and calls this
   * callback instead of the Zustand cart store.
   */
  onAddToOrder?: (line: PosAddToOrderLine) => void;
};

// ============================================================================
// Summary builder (textarea fields excluded — admin content, not customer data)
// ============================================================================

function buildSimpleSummary(
  fields: PublicConfigField[],
  values: Record<string, string>,
): string {
  const parts: string[] = [];
  for (const f of fields) {
    if (f.fieldType === "textarea") continue;
    const v = values[f.id] ?? "";
    if (!v) continue;
    if (f.fieldType === "text") {
      parts.push(`"${v}"`);
    } else if (f.fieldType === "colour") {
      const c = f.resolvedColours?.find((x) => x.id === v);
      if (c) parts.push(`${c.name} ${f.label.toLowerCase()}`);
    } else if (f.fieldType === "select") {
      // quick task 260610-kh3 — if the chosen option has customInput, emit the
      // typed text as `Label: "TEXT"` so it flows to bag/admin/production/invoice.
      // (Was missed here when configurable-product-view got the same branch.)
      const cfg = f.config as SelectFieldConfig;
      const opt = cfg.options?.find((o) => o.value === v);
      if (isMultiPick(cfg)) {
        const d = describePicks(parsePicks(v), cfg);
        if (d) parts.push(`${f.label}: ${d}`);
      } else if (opt?.customInput) {
        const typed = values[customKey(f.id)] ?? "";
        parts.push(typed ? `${f.label}: "${typed}"` : `${f.label}: ${opt.label}`);
      } else {
        parts.push(`${f.label}: ${v}`);
      }
    } else if (f.fieldType === "number") {
      parts.push(`${f.label}: ${v}`);
    }
  }
  return parts.join(" · ");
}

// ============================================================================
// SimpleProductView
// ============================================================================

export function SimpleProductView({
  product,
  fields,
  priceTiers,
  isWishlistedInitial = false,
  ratingAvg = 0,
  ratingCount = 0,
  options = [],
  hydratedVariants = [],
  variantPictures = {},
  hideBasePrice = false,
  onAddToOrder,
}: Props) {
  const [values, setValues] = useState<Record<string, string>>({});

  // Task 17 (Finding B1) — scroll target for the sticky CTA when the form
  // isn't ready yet. Whichever of "Products" (variants) / "Customise"
  // (input fields) is rendered gets this ref — the two are mutually
  // exclusive per product, so there's never a duplicate id="personalise".
  const personaliseRef = useRef<HTMLDivElement>(null);

  // Quick task 260501-spv — variant branch toggle. Single source of truth.
  const hasVariants = hydratedVariants.length > 0;

  // Variant branch state — selected + hovered variant.
  const [selectedHydrated, setSelectedHydrated] = useState<HydratedVariant | null>(null);
  const [hoveredHydrated, setHoveredHydrated] = useState<HydratedVariant | null>(null);
  const [firstMissingOptionName, setFirstMissingOptionName] = useState<string | null>(null);

  const handleVariantChange = useCallback((v: HydratedVariant | null) => {
    setSelectedHydrated(v);
  }, []);
  const handlePreviewChange = useCallback((v: HydratedVariant | null) => {
    setHoveredHydrated(v);
  }, []);
  const handleFirstMissingOptionChange = useCallback((name: string | null) => {
    setFirstMissingOptionName(name);
  }, []);

  // Some toys have a 3D model that follows the options. Not in the admin POS.
  const toy = hasVariants || onAddToOrder ? null : toyFor(product.id);
  const toyStage = useRef<ToyStageHandle>(null);
  const choice = useMemo(() => toyChoice(fields, values), [fields, values]);

  // Hover wins over click for display (same rule as stocked PDP).
  const displayedHydrated = hoveredHydrated ?? selectedHydrated;

  // Visible variants — strip OOS-without-preorder rows so we can detect
  // "all sold out" without leaking hidden rows into the selector.
  const visibleVariants = useMemo(
    () =>
      hydratedVariants.filter((v) => {
        const oos = !v.inStock || (v.trackStock === true && (v.stock ?? 0) <= 0);
        return !(oos && v.allowPreorder !== true);
      }),
    [hydratedVariants],
  );
  const productSoldOut = product.soldOut === true;
  const soldOut = productSoldOut || (hasVariants && visibleVariants.length === 0);

  // 2026-12-05 multi-pick Select fields: picks priced from the product's price
  // table by count (own-priced options on top), see src/lib/multi-pick.ts.
  const multiPickFields = useMemo(
    () =>
      fields
        .filter((f) => f.fieldType === "select" && isMultiPick(f.config as SelectFieldConfig))
        .map((f) => ({ f, cfg: f.config as SelectFieldConfig, picks: parsePicks(values[f.id]) })),
    [fields, values],
  );
  const multiPickPrice: number | null = useMemo(
    () => (multiPickFields.length ? priceMultiPicks(multiPickFields, priceTiers) : null),
    [multiPickFields, priceTiers],
  );
  const multiPicksSatisfied = multiPickFields.every(
    ({ f, cfg, picks }) => pickTotal(picks) >= minPicksFor(cfg, f.required),
  );

  // If any select field has a selected option with a `price` override, use it
  // as the effective price (last one wins if multiple selects have overrides).
  const selectPriceOverride: number | null = useMemo(() => {
    if (hasVariants) return null; // variant branch uses variant pricing
    const selectFields = fields.filter((f) => f.fieldType === "select");
    let override: number | null = null;
    for (const f of selectFields) {
      const selectedValue = values[f.id];
      if (!selectedValue) continue;
      const cfg = f.config as SelectFieldConfig;
      const opt = cfg.options.find((o) => o.value === selectedValue);
      if (opt?.price !== undefined && opt.price >= 0) {
        override = opt.price;
      }
    }
    return override;
  }, [fields, values, hasVariants]);

  // Base flat price before any per-option select override — used as the
  // reference price for VariantOptionPicker's diff pill.
  const baseFlatPrice: number | null = useMemo(() => {
    if (typeof priceTiers["1"] === "number") return priceTiers["1"];
    const minKey = Object.keys(priceTiers).map(Number).sort((a, b) => a - b)[0];
    if (minKey !== undefined && typeof priceTiers[String(minKey)] === "number") {
      return priceTiers[String(minKey)];
    }
    return null;
  }, [priceTiers]);

  // Flat price: always priceTiers["1"]. Falls back to the smallest key if
  // an admin somehow saved a different shape (defensive).
  // Per-option price override from a select field takes precedence.
  const flatPrice: number | null = useMemo(() => {
    // Multi-pick fields price the whole line (null until something is picked).
    if (!hasVariants && multiPickFields.length) return multiPickPrice ?? baseFlatPrice;
    if (selectPriceOverride !== null) return selectPriceOverride;
    return baseFlatPrice;
  }, [baseFlatPrice, selectPriceOverride, hasVariants, multiPickFields.length, multiPickPrice]);

  // Customer-input fields (everything except admin-content textareas).
  // Hidden when variants are in play — variant-with-fields is a hybrid we
  // don't ship; the cart shape can't carry both. Admins choosing variants
  // give up the configurator-style customer inputs (textareas still render).
  const inputFields = useMemo(
    () => (hasVariants ? [] : fields.filter((f) => f.fieldType !== "textarea")),
    [fields, hasVariants],
  );

  // Required customer-input fields filled (flat-price branch only).
  const requiredFilled = useMemo(
    () =>
      inputFields
        .filter((f) => f.required)
        .every((f) => (values[f.id] ?? "").length > 0),
    [inputFields, values],
  );

  // quick task 260610-kh3 — every select whose CHOSEN option has customInput
  // must also have non-empty typed text before the CTA unlocks. Mirrors the
  // identical gate in configurable-product-view (was missed here).
  const customInputsSatisfied = useMemo(
    () =>
      inputFields
        .filter((f) => f.fieldType === "select")
        .every((f) => {
          const v = values[f.id] ?? "";
          if (!v) return true; // unselected handled by requiredFilled
          const cfg = f.config as SelectFieldConfig;
          const opt = cfg.options?.find((o) => o.value === v);
          if (!opt?.customInput) return true;
          return (values[customKey(f.id)] ?? "").trim().length > 0;
        }),
    [inputFields, values],
  );

  // Pre-order detection mirrors stocked PDP. Only applies in variant branch.
  const isPreorderSelected =
    hasVariants &&
    !!selectedHydrated &&
    (!selectedHydrated.inStock ||
      (selectedHydrated.trackStock === true && (selectedHydrated.stock ?? 0) <= 0)) &&
    selectedHydrated.allowPreorder === true;

  const isPreorderDisplayed =
    hasVariants &&
    !!displayedHydrated &&
    (!displayedHydrated.inStock ||
      (displayedHydrated.trackStock === true && (displayedHydrated.stock ?? 0) <= 0)) &&
    displayedHydrated.allowPreorder === true;

  // Effective price: variant branch prefers the displayed variant's
  // effectivePrice (sale-aware); flat branch keeps flatPrice.
  const effectivePriceNumber: number | null = hasVariants
    ? (displayedHydrated ? Number.parseFloat(displayedHydrated.effectivePrice) : null)
    : flatPrice;

  const canAdd = productSoldOut
    ? false
    : hasVariants
      ? !soldOut && !!selectedHydrated
      : flatPrice !== null && requiredFilled && customInputsSatisfied && multiPicksSatisfied;

  const addItem = useCartStore((s) => s.addItem);
  const setDrawerOpen = useCartStore((s) => s.setDrawerOpen);

  function handleAddToBag() {
    if (!canAdd) return;

    if (hasVariants) {
      if (!selectedHydrated) return;
      const unitPrice = parseFloat(selectedHydrated.effectivePrice ?? selectedHydrated.price);
      if (onAddToOrder) {
        onAddToOrder({
          productId: product.id,
          variantId: selectedHydrated.id,
          qty: 1,
          unitPrice,
          productName: product.name,
          productImageUrl: product.images[0] ?? null,
          variantLabel: selectedHydrated.label ?? null,
          configurationData: null,
        });
      } else {
        // Stocked-style cart entry — variantId is the sole key. Cart hydration
        // resolves price + label + image server-side from the variant row.
        addItem({ variantId: selectedHydrated.id, quantity: 1 });
        setDrawerOpen(true);
      }
      return;
    }

    if (flatPrice === null) return;

    // Strip textarea field IDs from values — admin content, not customer data.
    // quick task 260610-kh3 — ALSO keep `${fieldId}__custom` sibling keys
    // (customer-typed text for flagged select options). The previous exact-id
    // filter silently dropped them, so the typed name never reached the
    // summary/snapshot and server validation rejected checkout.
    const inputIds = new Set(inputFields.map((f) => f.id));
    const customerValues: Record<string, string> = {};
    for (const [k, v] of Object.entries(values)) {
      if (
        inputIds.has(k) ||
        (k.endsWith(CUSTOM_TEXT_SUFFIX) &&
          inputIds.has(k.slice(0, -CUSTOM_TEXT_SUFFIX.length)))
      ) {
        customerValues[k] = v;
      }
    }

    const summary = buildSimpleSummary(fields, customerValues);
    const configData = {
      values: customerValues,
      computedPrice: flatPrice,
      computedSummary: summary,
    };

    if (onAddToOrder) {
      onAddToOrder({
        productId: product.id,
        variantId: null,
        qty: 1,
        unitPrice: flatPrice,
        productName: product.name,
        productImageUrl: product.images[0] ?? null,
        variantLabel: null,
        configurationData: configData,
      });
    } else {
      const shot = toyStage.current?.snapshot();
      if (shot) saveClickerShot(`${product.id}::${hashConfigurationData(configData)}`, shot);
      addItem({ productId: product.id, configurationData: configData });
      setDrawerOpen(true);
    }
  }

  const material = product.materialType ?? "PLA";
  const leadDays = product.estimatedProductionDays ?? 7;

  // CTA label — three branches: variant / flat-with-fields / flat-no-fields.
  const addLabel = onAddToOrder ? "Add to order" : "Add to Bag";
  const ctaLabel = (() => {
    if (productSoldOut) return "Sold out";
    if (hasVariants) {
      if (soldOut) return "Out of stock";
      if (!selectedHydrated) {
        return "Pick a product";
      }
      const priceLabel = formatMYR(effectivePriceNumber ?? 0);
      return isPreorderSelected ? `Pre-order · ${priceLabel}` : `${addLabel} · ${priceLabel}`;
    }
    if (canAdd) return `${addLabel} · ${formatMYR(flatPrice!)}`;
    if (!requiredFilled || !customInputsSatisfied) return "Fill in all fields first";
    return "Enter your details";
  })();

  // Gallery: variant branch swaps in the selected variant's PictureData.
  const galleryImages = useMemo(() => {
    if (!hasVariants) return product.images;
    const variantPic = displayedHydrated ? variantPictures[displayedHydrated.id] ?? null : null;
    if (variantPic) {
      return [variantPic.fallbackSrc, ...product.images.filter((i) => i !== variantPic.fallbackSrc)];
    }
    return product.images;
  }, [hasVariants, displayedHydrated, variantPictures, product.images]);

  const galleryPictures = useMemo<PictureData[] | undefined>(() => {
    if (!hasVariants) return product.pictures;
    const variantPic = displayedHydrated ? variantPictures[displayedHydrated.id] ?? null : null;
    if (variantPic && product.pictures) {
      return [variantPic, ...product.pictures];
    }
    return product.pictures;
  }, [hasVariants, displayedHydrated, variantPictures, product.pictures]);

  const description = product.descriptionHtml ? (
    <DescriptionDisplay html={product.descriptionHtml} />
  ) : (
    <p className="text-base leading-relaxed" style={{ color: "#374151" }}>
      {product.description}
    </p>
  );

  const materialCard = (
    <div
      className="rounded-3xl p-5 sm:p-6"
      style={{
        background: "#ffffff",
        border: `2.5px solid ${BRAND.ink}10`,
        boxShadow: `0 4px 0 ${BRAND.ink}0a, 0 12px 24px ${BRAND.ink}06`,
      }}
    >
      <div className="flex items-center gap-2 mb-4">
        <span
          className="w-1.5 h-6 rounded-full shrink-0"
          style={{ backgroundColor: BRAND.purple }}
          aria-hidden="true"
        />
        <h2
          className="font-[var(--font-heading)] text-lg font-bold uppercase tracking-wide"
          style={{ color: BRAND.ink }}
        >
          Material &amp; Craft
        </h2>
      </div>
      <p className="text-sm font-semibold mb-1.5" style={{ color: BRAND.ink }}>
        Material:{" "}
        <span className="font-normal text-zinc-600">{material}</span>
      </p>
      <p className="text-sm leading-relaxed" style={{ color: "#374151" }}>
        Every product is made to order in our Kuala Lumpur Ninja Hideout! We inspect every item before we ship each product straight to your door!
      </p>
      <PdpProductCare />
      <PdpColourNote />
    </div>
  );

  return (
    <div className="min-h-screen" style={{ backgroundColor: BRAND.cream }}>
      <div className={`max-w-6xl mx-auto px-4 sm:px-6 ${toy ? "pb-6 pt-3" : "py-6"} md:py-10`}>
        {product.category ? (
          <a
            href={`/shop?category=${encodeURIComponent(product.category.slug)}`}
            className={`inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-[0.18em] transition-opacity hover:opacity-70 cursor-pointer ${toy ? "mb-3 lg:mb-5" : "mb-5"}`}
            style={{ color: BRAND.purple }}
          >
            <span aria-hidden="true">←</span>
            {product.category.name}
          </a>
        ) : null}

        {/* With a 3D model this is one column on phones, so the model can stay in view while the options scroll. */}
        <div className={toy ? "flex flex-col gap-5 lg:grid lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] lg:items-start lg:gap-10" : "grid grid-cols-1 lg:grid-cols-2 gap-6 lg:gap-12 items-start"}>
          {/* LEFT: 3D model or gallery */}
          {toy ? (
            <div className="sticky top-7 z-20 -mx-4 sm:-mx-6 lg:top-24 lg:mx-0">
              <ToyStage
                ref={toyStage}
                toy={toy}
                name={product.name}
                choice={choice}
                fallback={
                  product.images[0] ? (
                    // eslint-disable-next-line @next/next/no-img-element -- small stand-in while the 3D loads
                    <img src={product.pictures?.[0]?.fallbackSrc ?? product.images[0]} alt="" className="h-full max-w-full rounded-xl object-contain" />
                  ) : null
                }
              />
            </div>
          ) : (
          <div className="min-w-0 lg:sticky lg:top-24">
            <div
              className="rounded-3xl overflow-hidden p-4"
              style={{
                background: "#ffffff",
                border: `2.5px solid ${BRAND.ink}18`,
                boxShadow: `0 8px 0 ${BRAND.ink}12, 0 20px 40px ${BRAND.ink}10`,
              }}
            >
              <ProductGallery
                images={galleryImages}
                pictures={galleryPictures}
                alt={product.name}
              />
            </div>
            <div
              className="hidden lg:flex items-center gap-2 mt-4 px-4 py-3 rounded-2xl text-sm font-medium"
              style={{
                backgroundColor: `${BRAND.green}15`,
                color: BRAND.ink,
                border: `1.5px solid ${BRAND.green}30`,
              }}
            >
              <Image
                src="/icons/ninja/emoji/secure@128.png"
                alt=""
                width={28}
                height={28}
                className="h-7 w-7 object-contain shrink-0"
              />
              <span>Secure checkout via PayPal. Made in Kuala Lumpur.</span>
            </div>
          </div>
          )}

          {/* RIGHT: Info + form */}
          <div className="flex flex-col gap-5 min-w-0">
            <div
              className={toy ? "flex items-center justify-between gap-4 rounded-3xl p-4 [&>div]:mb-0 [&>div]:shrink-0 [&>div]:whitespace-nowrap lg:block lg:p-6" : "rounded-3xl p-5 sm:p-6"}
              style={{
                background: "#ffffff",
                border: `2.5px solid ${BRAND.ink}12`,
                boxShadow: `0 6px 0 ${BRAND.ink}0e, 0 16px 32px ${BRAND.ink}0a`,
              }}
            >
              <h1
                className={`font-[var(--font-heading)] leading-tight ${toy ? "text-xl lg:mb-3 lg:text-4xl" : "text-2xl sm:text-3xl md:text-4xl mb-3"}`}
                style={{ color: BRAND.ink }}
              >
                {product.name}
              </h1>

              {ratingCount > 0 ? (
                <div className="mb-3">
                  <RatingBadge avg={ratingAvg} count={ratingCount} size="md" />
                </div>
              ) : null}

              {/* Quick task 260501-spv — Pre-order badge for variant branch.
                  Mirrors stocked PDP: shows whenever the displayed variant is
                  OOS but allows preorder. Hidden in flat-price branch. */}
              {isPreorderDisplayed && (
                <div className="mb-3">
                  <span
                    className="inline-flex rounded-full px-3 py-1 text-xs font-bold uppercase tracking-wider"
                    style={{ backgroundColor: BRAND.purple, color: "white" }}
                  >
                    Pre-order
                  </span>
                </div>
              )}

              {/* Price block — variant branch shows sale strike-through when
                  the displayed variant is on sale; flat branch is unchanged.
                  Bug 3: when hideBasePrice=true and no select override is active,
                  show "Select an option to see price" instead of the flat price. */}
              {hasVariants && displayedHydrated?.isOnSale ? (
                <div className="flex items-center gap-3 mb-4 flex-wrap">
                  <span
                    className="inline-flex rounded-full px-3 py-1 text-xs font-bold uppercase tracking-wider"
                    style={{ backgroundColor: BRAND.purple, color: "white" }}
                  >
                    On Sale
                  </span>
                  <span className="text-base font-semibold text-zinc-400 line-through">
                    {formatMYR(Number.parseFloat(displayedHydrated.price))}
                  </span>
                  <span
                    className="inline-flex self-start items-center rounded-full px-5 py-2 text-2xl font-extrabold tracking-tight"
                    style={{
                      backgroundColor: BRAND.green,
                      color: BRAND.ink,
                      boxShadow: `0 4px 0 ${BRAND.greenDark}`,
                    }}
                  >
                    {formatMYR(Number.parseFloat(displayedHydrated.effectivePrice))}
                  </span>
                </div>
              ) : (
                <div className="mb-4">
                  {/* When hideBasePrice is active and no per-option override has resolved yet,
                      hide the flat price and prompt customer to pick an option. */}
                  {!hasVariants && hideBasePrice && selectPriceOverride === null ? (
                    <span
                      className="inline-flex self-start items-center rounded-full px-5 py-2 text-base font-semibold"
                      style={{
                        backgroundColor: "#f1f5f9",
                        color: "#64748b",
                        border: "2px solid #e2e8f0",
                      }}
                    >
                      Select an option to see price
                    </span>
                  ) : effectivePriceNumber !== null ? (
                    <span
                      className="inline-flex self-start items-center rounded-full px-5 py-2 text-2xl font-extrabold tracking-tight"
                      style={{
                        backgroundColor: BRAND.green,
                        color: BRAND.ink,
                        boxShadow: `0 4px 0 ${BRAND.greenDark}`,
                      }}
                    >
                      {formatMYR(effectivePriceNumber)}
                    </span>
                  ) : (
                    <span
                      className="inline-flex self-start items-center rounded-full px-5 py-2 text-base font-semibold"
                      style={{
                        backgroundColor: "#f1f5f9",
                        color: "#64748b",
                        border: "2px solid #e2e8f0",
                      }}
                    >
                      Price unavailable
                    </span>
                  )}
                </div>
              )}

              {toy ? null : description}
            </div>

            {/* Admin-content blocks (textarea fields) — rendered above inputs so
                care/usage/safety info is visible before the customer commits. */}
            {fields
              .filter((f) => f.fieldType === "textarea")
              .map((f) => {
                const cfg = f.config as TextareaFieldConfig;
                return (
                  <div
                    key={f.id}
                    className="rounded-3xl p-5 sm:p-6"
                    style={{
                      background: "#ffffff",
                      border: `2.5px solid ${BRAND.ink}12`,
                      boxShadow: `0 6px 0 ${BRAND.ink}0e, 0 16px 32px ${BRAND.ink}0a`,
                    }}
                  >
                    <TextareaDisplay
                      label={f.label}
                      helpText={f.helpText}
                      html={cfg.html ?? ""}
                    />
                  </div>
                );
              })}

            {/* Quick task 260501-spv — variant selector card. Single-axis
                cap is enforced upstream in the admin editor; the selector
                itself is the same component stocked PDP uses, so the UX
                stays identical when admins promote a Simple product to
                "with variants". */}
            {hasVariants && (
              <div
                id="personalise"
                ref={personaliseRef}
                className="rounded-3xl p-5 sm:p-6"
                style={{
                  background: "#ffffff",
                  border: `2.5px solid ${BRAND.ink}12`,
                  boxShadow: `0 6px 0 ${BRAND.ink}0e, 0 16px 32px ${BRAND.ink}0a`,
                }}
              >
                <div className="flex items-center gap-2 mb-5">
                  <span
                    className="w-1.5 h-6 rounded-full shrink-0"
                    style={{ backgroundColor: BRAND.blue }}
                    aria-hidden="true"
                  />
                  <h2
                    className="font-[var(--font-heading)] text-lg font-bold uppercase tracking-wide"
                    style={{ color: BRAND.ink }}
                  >
                    Products
                  </h2>
                </div>

                {soldOut ? (
                  <div
                    className="rounded-2xl border-2 px-4 py-3 text-sm font-semibold"
                    style={{ borderColor: "#cbd5e1", backgroundColor: "#f1f5f9", color: BRAND.ink }}
                    role="status"
                  >
                    Currently sold out. Check back soon!
                  </div>
                ) : (
                  <VariantSelector
                    options={options}
                    variants={hydratedVariants}
                    onVariantChange={handleVariantChange}
                    onPreviewChange={handlePreviewChange}
                    onFirstMissingOptionChange={handleFirstMissingOptionChange}
                  />
                )}
              </div>
            )}

            {/* Customer input fields — only render if any non-textarea fields exist
                AND no variants are present (variants + customer fields is a
                hybrid we don't ship; the cart can't carry both shapes). */}
            {inputFields.length > 0 && (
              <div
                id="personalise"
                ref={personaliseRef}
                className="rounded-3xl p-5 sm:p-6"
                style={{
                  background: "#ffffff",
                  border: `2.5px solid ${BRAND.ink}12`,
                  boxShadow: `0 6px 0 ${BRAND.ink}0e, 0 16px 32px ${BRAND.ink}0a`,
                }}
              >
                <div className="flex items-center gap-2 mb-5">
                  <span
                    className="w-1.5 h-6 rounded-full shrink-0"
                    style={{ backgroundColor: BRAND.blue }}
                    aria-hidden="true"
                  />
                  <h2
                    className="font-[var(--font-heading)] text-lg font-bold uppercase tracking-wide"
                    style={{ color: BRAND.ink }}
                  >
                    Customise
                  </h2>
                </div>
                <ConfiguratorForm
                  fields={inputFields}
                  values={values}
                  onChange={setValues}
                  onTouch={() => {
                    /* simple products have no live preview — no-op */
                  }}
                  basePrice={baseFlatPrice ?? undefined}
                />
              </div>
            )}

            {/* Add to bag */}
            <div
              className="rounded-3xl p-5 sm:p-6"
              style={{
                background: canAdd ? `${BRAND.green}08` : "#f8fafc",
                border: `2.5px solid ${canAdd ? BRAND.green : BRAND.ink + "10"}`,
                boxShadow: `0 6px 0 ${
                  canAdd ? BRAND.greenDark + "30" : BRAND.ink + "0a"
                }, 0 16px 32px ${BRAND.ink}06`,
                transition:
                  "background 0.2s ease, border-color 0.2s ease, box-shadow 0.2s ease",
              }}
            >
              <div className="flex items-center gap-3 flex-wrap">
                <button
                  type="button"
                  disabled={!canAdd}
                  onClick={handleAddToBag}
                  className="flex-1 min-w-0 flex items-center justify-center gap-2 rounded-2xl px-6 py-4 text-base font-extrabold uppercase tracking-wide transition-all duration-200"
                  style={{
                    backgroundColor: canAdd ? BRAND.green : "#e2e8f0",
                    color: canAdd ? BRAND.ink : "#94a3b8",
                    cursor: canAdd ? "pointer" : "not-allowed",
                    minHeight: 56,
                    boxShadow: canAdd
                      ? `0 4px 0 ${BRAND.greenDark}, 0 8px 24px ${BRAND.green}40`
                      : "none",
                  }}
                  aria-disabled={!canAdd}
                >
                  <ShoppingBag size={20} strokeWidth={2.5} aria-hidden="true" />
                  {ctaLabel}
                </button>
                <WishlistButton
                  productId={product.id}
                  initialState={isWishlistedInitial}
                  variant="pill"
                />
              </div>
            </div>

            {/* Delivery duration — production lead time, shown to the customer */}
            <div
              className="flex items-center gap-3 rounded-2xl px-4 py-3.5"
              style={{
                backgroundColor: `${BRAND.blue}0f`,
                border: `1.5px solid ${BRAND.blue}25`,
              }}
            >
              <Image
                src="/icons/ninja/emoji/secure@128.png"
                alt=""
                width={28}
                height={28}
                className="h-7 w-7 object-contain shrink-0"
              />
              <p className="text-sm font-medium leading-snug" style={{ color: BRAND.ink }}>
                <span className="font-bold block">Made to order</span>
                Ships in {leadDays} business days from Kuala Lumpur
              </p>
            </div>

            {toy ? null : materialCard}
          </div>
        </div>
      </div>

      {/* With a 3D model the photos and the story come after the options, and slide over the model on phones. */}
      {toy ? (
        <div className="relative z-30 mx-auto grid max-w-6xl gap-6 px-4 pb-10 sm:px-6 lg:grid-cols-2 lg:gap-12" style={{ backgroundColor: BRAND.cream }}>
          <div className="min-w-0">
            <ProductGallery belowFold images={galleryImages} pictures={galleryPictures} alt={product.name} />
          </div>
          <div className="flex min-w-0 flex-col gap-5">
            {description}
            {materialCard}
          </div>
        </div>
      ) : null}

      {/* Sticky mobile CTA */}
      <div
        className="lg:hidden fixed bottom-0 left-0 right-0 z-40 px-4"
        style={{
          backgroundColor: "rgba(247,250,244,0.96)",
          backdropFilter: "blur(12px)",
          borderTop: `2px solid ${BRAND.ink}10`,
          paddingTop: 12,
          paddingBottom: "calc(16px + env(safe-area-inset-bottom, 0px))",
        }}
      >
        <button
          type="button"
          onClick={
            canAdd
              ? handleAddToBag
              : () => scrollToFirstEmpty(personaliseRef.current)
          }
          className="w-full flex items-center justify-center gap-2 rounded-2xl border-2 px-6 py-4 text-base font-extrabold uppercase tracking-wide transition-all duration-200"
          style={
            canAdd
              ? {
                  backgroundColor: BRAND.green,
                  borderColor: BRAND.green,
                  color: BRAND.ink,
                  cursor: "pointer",
                  minHeight: 54,
                  boxShadow: `0 4px 0 ${BRAND.greenDark}`,
                }
              : {
                  // Task 17 (Finding B1) — no longer inert: taps scroll to
                  // the first unfilled field / the variant picker section.
                  backgroundColor: "transparent",
                  borderColor: BRAND.ink,
                  color: BRAND.ink,
                  cursor: "pointer",
                  minHeight: 54,
                  boxShadow: "none",
                }
          }
          aria-label={ctaLabel}
        >
          <ShoppingBag size={20} strokeWidth={2.5} aria-hidden="true" />
          {ctaLabel}
        </button>
      </div>

      <div className="lg:hidden h-24" aria-hidden="true" />
    </div>
  );
}
