"use client";

import dynamic from "next/dynamic";
import Image from "next/image";
import { useMemo, useState, useCallback } from "react";
import { ShoppingBag } from "lucide-react";
import { BRAND } from "@/lib/brand";
import { formatMYR, priceRangeMYR } from "@/lib/format";
import { ProductGallery } from "@/components/store/product-gallery";
import { VariantSelector } from "@/components/store/variant-selector";
import { AddToBagButton } from "@/components/store/add-to-bag-button";
import { WishlistButton } from "@/components/store/wishlist-button";
import { RatingBadge } from "@/components/store/rating-badge";
import type { HydratedOption, HydratedVariant } from "@/lib/variants";
import type { PictureData } from "@/lib/image-manifest";
import { canBuildIn3D } from "@/components/store/clicker-3d/can-build";
import { DescriptionDisplay } from "@/components/store/description-display";
import { PdpProductCare, PdpColourNote } from "@/components/store/pdp-info-blocks";
import type { PublicConfigField } from "@/lib/configurable-product-data";
import { useCartStore } from "@/stores/cart-store";

// A product uses one of these pages, so its visitors download only that one.
const ConfigurableProductView = dynamic(() =>
  import("@/components/store/configurable-product-view").then((m) => m.ConfigurableProductView),
);
const ClickerBuilder = dynamic(() =>
  import("@/components/store/clicker-3d/clicker-builder").then((m) => m.ClickerBuilder),
);
const SimpleProductView = dynamic(() =>
  import("@/components/store/simple-product-view").then((m) => m.SimpleProductView),
);

/**
 * Line shape passed to onAddToOrder when admin clicks "Add to order" in POS.
 * Mirrors the cart-store addItem inputs but as a plain serialisable object.
 */
export type PosAddToOrderLine = {
  productId: string;
  variantId: string | null;
  qty: number;
  unitPrice: number;
  productName: string;
  productImageUrl: string | null;
  variantLabel?: string | null;
  configurationData?: {
    values: Record<string, string>;
    computedPrice: number;
    computedSummary: string;
  } | null;
};

type ProductDetailProps = {
  product: {
    id: string;
    name: string;
    slug: string;
    description: string;
    /** Quick task 260430-kmr — pre-rendered (sanitised) HTML for description. Empty string when absent. */
    descriptionHtml?: string;
    images: string[];
    /** Phase 19 (19-10) — optional captions parallel to images[]; for configurable PDP figcaption */
    imageCaptions?: (string | null | undefined)[];
    materialType: string | null;
    estimatedProductionDays: number | null;
    category: { name: string; slug: string } | null;
    options: HydratedOption[];
    hydratedVariants: HydratedVariant[];
    productType?: "stocked" | "configurable" | "keychain" | "vending" | "simple";
    /** Admin's manual product-level sold-out override; blocks purchase regardless of stock. */
    soldOut?: boolean;
    /** Bug 3 — when true, hide the flat-rate base-price pill on simple/configurable PDPs. */
    hideBasePrice?: boolean;
    /** Quick task 260705-azw — keychain preview body shape (default "square"). */
    keychainShape?: "square" | "round";
  };
  isWishlistedInitial?: boolean;
  ratingAvg?: number;
  ratingCount?: number;
  /** Pre-resolved PictureData for each product image (indexed parallel to images[]) */
  pictures?: PictureData[];
  /** Pre-resolved PictureData keyed by variantId for variants that have imageUrl set */
  variantPictures?: Record<string, PictureData | null>;
  configurableData?: { fields: PublicConfigField[]; maxUnitCount: number | null; priceTiers: Record<string, number>; unitField: string | null };
  /**
   * POS-only: when set, "Add to bag" becomes "Add to order" and calls this
   * callback instead of the Zustand cart store. Customer PDP is unaffected
   * (prop is undefined by default).
   */
  onAddToOrder?: (line: PosAddToOrderLine) => void;
};

/**
 * Stateful PDP container.
 *
 * Phase 17: renders sale price + ON SALE badge, pre-selects the admin-marked
 * default variant, swaps the gallery to the variant's image when selected.
 * Legacy SizeSelector / SizeGuide / AddToBagButtonV2 paths removed (17-04).
 */
export function ProductDetail({
  product,
  isWishlistedInitial = false,
  ratingAvg = 0,
  ratingCount = 0,
  pictures,
  variantPictures = {},
  configurableData,
  onAddToOrder,
}: ProductDetailProps) {
  // Quick task 260430-icx — `simple` PDP renders <SimpleProductView>, NOT
  // ConfigurableProductView, because textarea fields render as read-only
  // HTML blocks instead of input widgets.
  // Quick task 260501-spv — simple may now hold an optional single-axis
  // variant set. Forward options + hydratedVariants + variantPictures so
  // SimpleProductView can render the shared <VariantSelector> when present.
  if (product.productType === "simple" && configurableData) {
    return (
      <SimpleProductView
        product={{ ...product, pictures }}
        {...configurableData}
        options={product.options}
        hydratedVariants={product.hydratedVariants}
        variantPictures={variantPictures}
        isWishlistedInitial={isWishlistedInitial}
        ratingAvg={ratingAvg}
        ratingCount={ratingCount}
        hideBasePrice={product.hideBasePrice}
        onAddToOrder={onAddToOrder}
      />
    );
  }
  if ((product.productType === "configurable" || product.productType === "keychain" || product.productType === "vending") && configurableData) {
    const viewProps = {
      product: { ...product, pictures },
      ...configurableData,
      isWishlistedInitial,
      ratingAvg,
      ratingCount,
      hideBasePrice: product.hideBasePrice,
      onAddToOrder,
    };
    // Square, letters-only clickers get the 3D builder. The admin POS, round
    // clickers and clickers with icon keycaps keep the standard page.
    return canBuildIn3D(viewProps) ? <ClickerBuilder {...viewProps} /> : <ConfigurableProductView {...viewProps} />;
  }
  const [selectedHydrated, setSelectedHydrated] = useState<HydratedVariant | null>(null);
  // Bug fix: track first missing option name for the Add-to-bag button label.
  const [firstMissingOptionName, setFirstMissingOptionName] = useState<string | null>(null);
  // Fix 3 — hovered variant (hover preview). Takes priority over selectedHydrated
  // for IMAGE/PRICE/BADGE display. Cleared on mouseleave.
  const [hoveredHydrated, setHoveredHydrated] = useState<HydratedVariant | null>(null);

  const handleVariantChange = useCallback((v: HydratedVariant | null) => {
    setSelectedHydrated(v);
  }, []);
  const handlePreviewChange = useCallback((v: HydratedVariant | null) => {
    setHoveredHydrated(v);
  }, []);
  const handleFirstMissingOptionChange = useCallback((name: string | null) => {
    setFirstMissingOptionName(name);
  }, []);

  // POS onAddToOrder wiring — cart store used only when onAddToOrder is absent
  const addItem = useCartStore((s) => s.addItem);
  const setDrawerOpen = useCartStore((s) => s.setDrawerOpen);

  function handleAddToOrderOrBag() {
    if (!selectedHydrated || soldOut) return;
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
      addItem({ variantId: selectedHydrated.id, quantity: 1 });
      setDrawerOpen(true);
    }
  }

  // What the user sees: hover wins over click for display.
  const displayedHydrated = hoveredHydrated ?? selectedHydrated;

  // Gallery: when the displayed variant has a pre-resolved PictureData, prepend it.
  const galleryImages = useMemo(() => {
    const variantPic = displayedHydrated ? variantPictures[displayedHydrated.id] ?? null : null;
    if (variantPic) {
      // Prepend variant picture using its fallbackSrc as the image URL key
      return [variantPic.fallbackSrc, ...product.images.filter((i) => i !== variantPic.fallbackSrc)];
    }
    return product.images;
  }, [displayedHydrated, variantPictures, product.images]);

  const galleryPictures = useMemo<PictureData[] | undefined>(() => {
    const variantPic = displayedHydrated ? variantPictures[displayedHydrated.id] ?? null : null;
    if (variantPic && pictures) {
      return [variantPic, ...pictures];
    }
    return pictures;
  }, [displayedHydrated, variantPictures, pictures]);

  const material = product.materialType ?? "PLA";
  const leadDays = product.estimatedProductionDays ?? 7;

  // Fix 2 — compute visible variants so PDP can show "sold out" when all
  // variants are hidden (either admin-disabled or tracked+stock=0, without preorder).
  const visibleVariants = useMemo(
    () =>
      product.hydratedVariants.filter((v) => {
        const oos = !v.inStock || (v.trackStock === true && (v.stock ?? 0) <= 0);
        return !(oos && v.allowPreorder !== true);
      }),
    [product.hydratedVariants],
  );
  const soldOut =
    product.soldOut === true ||
    (product.hydratedVariants.length > 0 && visibleVariants.length === 0);

  // Effective price display — hover-aware
  const effectivePriceDisplay = displayedHydrated
    ? formatMYR(displayedHydrated.effectivePrice)
    : priceRangeMYR(product.hydratedVariants);

  // Pre-order badge — driven by the DISPLAYED variant (hover-aware) so the
  // preview shows its pre-order status. Admin-disabled (inStock=false) OR
  // tracked+stock=0, with allow_preorder=true, counts as pre-order.
  const isPreorder =
    !!displayedHydrated &&
    (!displayedHydrated.inStock ||
      (displayedHydrated.trackStock === true && (displayedHydrated.stock ?? 0) <= 0)) &&
    displayedHydrated.allowPreorder === true;

  // Add-to-bag stays wired to the SELECTED (clicked) variant — we never add
  // the hovered variant to the cart.
  const isPreorderSelected =
    !!selectedHydrated &&
    (!selectedHydrated.inStock ||
      (selectedHydrated.trackStock === true && (selectedHydrated.stock ?? 0) <= 0)) &&
    selectedHydrated.allowPreorder === true;

  return (
    <div
      className="min-h-screen"
      style={{ backgroundColor: BRAND.cream }}
    >
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 md:py-10">
        {/* Breadcrumb */}
        {product.category ? (
          <a
            href={`/shop?category=${encodeURIComponent(product.category.slug)}`}
            className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-[0.18em] mb-5 transition-opacity hover:opacity-70 cursor-pointer"
            style={{ color: BRAND.purple }}
          >
            <span aria-hidden="true">←</span>
            {product.category.name}
          </a>
        ) : null}

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 lg:gap-12 items-start">
          {/* ── LEFT: Gallery card (sticky on desktop) ── */}
          <div className="min-w-0 lg:sticky lg:top-24">
            <div
              className="rounded-3xl overflow-hidden"
              style={{
                background: "#ffffff",
                border: `2.5px solid ${BRAND.ink}18`,
                boxShadow: `0 8px 0 ${BRAND.ink}12, 0 20px 40px ${BRAND.ink}10`,
              }}
            >
              <div className="p-4">
                <ProductGallery
                  images={galleryImages}
                  pictures={galleryPictures}
                  alt={product.name}
                />
              </div>
            </div>

            {/* Desktop trust signal */}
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

          {/* ── RIGHT: Product info + form ── */}
          <div className="flex flex-col gap-5 min-w-0">

            {/* Product header card */}
            <div
              className="rounded-3xl p-5 sm:p-6"
              style={{
                background: "#ffffff",
                border: `2.5px solid ${BRAND.ink}12`,
                boxShadow: `0 6px 0 ${BRAND.ink}0e, 0 16px 32px ${BRAND.ink}0a`,
              }}
            >
              <h1
                className="font-[var(--font-heading)] text-2xl sm:text-3xl md:text-4xl leading-tight mb-3"
                style={{ color: BRAND.ink }}
              >
                {product.name}
              </h1>

              {ratingCount > 0 ? (
                <div className="mb-3">
                  <RatingBadge avg={ratingAvg} count={ratingCount} size="md" />
                </div>
              ) : null}

              {/* Pre-order badge */}
              {isPreorder && (
                <div className="mb-3">
                  <span
                    className="inline-flex rounded-full px-3 py-1 text-xs font-bold uppercase tracking-wider"
                    style={{ backgroundColor: BRAND.purple, color: "white" }}
                  >
                    Pre-order
                  </span>
                </div>
              )}

              {/* Price */}
              {displayedHydrated?.isOnSale ? (
                <div className="flex items-center gap-3 mb-4 flex-wrap">
                  <span
                    className="inline-flex rounded-full px-3 py-1 text-xs font-bold uppercase tracking-wider"
                    style={{ backgroundColor: BRAND.purple, color: "white" }}
                  >
                    On Sale
                  </span>
                  <span className="text-base font-semibold text-zinc-400 line-through">
                    {formatMYR(displayedHydrated.price)}
                  </span>
                  <span
                    className="inline-flex self-start items-center rounded-full px-5 py-2 text-2xl font-extrabold tracking-tight"
                    style={{
                      backgroundColor: BRAND.green,
                      color: BRAND.ink,
                      boxShadow: `0 4px 0 ${BRAND.greenDark}`,
                    }}
                  >
                    {formatMYR(displayedHydrated.effectivePrice)}
                  </span>
                </div>
              ) : (
                <div className="mb-4">
                  <span
                    className="inline-flex self-start items-center rounded-full px-5 py-2 text-2xl font-extrabold tracking-tight"
                    style={{
                      backgroundColor: BRAND.green,
                      color: BRAND.ink,
                      boxShadow: `0 4px 0 ${BRAND.greenDark}`,
                    }}
                  >
                    {effectivePriceDisplay}
                  </span>
                </div>
              )}

              {product.descriptionHtml ? (
                <DescriptionDisplay html={product.descriptionHtml} />
              ) : (
                <p className="text-base leading-relaxed" style={{ color: "#374151" }}>
                  {product.description}
                </p>
              )}
            </div>

            {/* Variant selector card */}
            <div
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
                  Choose Your Size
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
                  options={product.options}
                  variants={product.hydratedVariants}
                  onVariantChange={handleVariantChange}
                  onPreviewChange={handlePreviewChange}
                  onFirstMissingOptionChange={handleFirstMissingOptionChange}
                />
              )}
            </div>

            {/* Add to bag / Add to order card */}
            <div
              className="rounded-3xl p-5 sm:p-6"
              style={{
                background: "#f8fafc",
                border: `2.5px solid ${BRAND.ink}10`,
                boxShadow: `0 6px 0 ${BRAND.ink}0a, 0 16px 32px ${BRAND.ink}06`,
              }}
            >
              <div className="flex items-center gap-3 flex-wrap">
                <div className="flex-1 min-w-0">
                  {onAddToOrder ? (
                    /* POS mode: custom button so we intercept the click */
                    <button
                      type="button"
                      disabled={!selectedHydrated || soldOut}
                      onClick={handleAddToOrderOrBag}
                      className="mt-6 w-full rounded-full py-4 px-6 font-bold text-lg text-white shadow-[0_6px_0_rgba(0,0,0,0.35)] hover:translate-y-[2px] hover:shadow-[0_4px_0_rgba(0,0,0,0.35)] disabled:opacity-60 disabled:cursor-not-allowed disabled:hover:translate-y-0 transition min-h-[60px] flex items-center justify-center gap-2"
                      style={{ backgroundColor: !selectedHydrated || soldOut ? "#6b7280" : BRAND.ink }}
                    >
                      <ShoppingBag size={20} strokeWidth={2.5} aria-hidden="true" />
                      {soldOut
                        ? "Out of stock"
                        : !selectedHydrated
                          ? firstMissingOptionName ? `Pick a ${firstMissingOptionName}` : "Pick a variant"
                          : `Add to order · ${formatMYR(selectedHydrated.effectivePrice ?? selectedHydrated.price)}`}
                    </button>
                  ) : (
                    /* Customer mode: original AddToBagButton — zero regression */
                    <AddToBagButton
                      selectedVariant={
                        !soldOut && selectedHydrated
                          ? { ...selectedHydrated, isPreorder: isPreorderSelected }
                          : null
                      }
                      productId={product.id}
                      productSlug={product.slug}
                      productName={product.name}
                      productImage={product.images[0] ?? null}
                      firstMissingOptionName={firstMissingOptionName}
                    />
                  )}
                </div>
                <WishlistButton
                  productId={product.id}
                  initialState={isWishlistedInitial}
                  variant="pill"
                />
              </div>
            </div>

            {/* Trust + shipping row */}
            <div className="flex flex-col sm:flex-row gap-3">
              <div
                className="flex-1 flex items-center gap-3 rounded-2xl px-4 py-3.5"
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
                  <span className="font-bold block">Ships in {leadDays} days</span>
                  From Kuala Lumpur
                </p>
              </div>
              <div
                className="flex-1 flex items-center gap-3 rounded-2xl px-4 py-3.5 lg:hidden"
                style={{
                  backgroundColor: `${BRAND.green}0f`,
                  border: `1.5px solid ${BRAND.green}25`,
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
                  <span className="font-bold block">Secure checkout</span>
                  Protected by PayPal
                </p>
              </div>
            </div>

            {/* Sticky mobile CTA — customer mode only, stocked PDP */}
            {!onAddToOrder && (
              <>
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
                  <AddToBagButton
                    selectedVariant={
                      !soldOut && selectedHydrated
                        ? { ...selectedHydrated, isPreorder: isPreorderSelected }
                        : null
                    }
                    productId={product.id}
                    productSlug={product.slug}
                    productName={product.name}
                    productImage={product.images[0] ?? null}
                    firstMissingOptionName={firstMissingOptionName}
                  />
                </div>
                <div className="lg:hidden h-24" aria-hidden="true" />
              </>
            )}

            {/* Material & craft card */}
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
                Material: <span className="font-normal text-zinc-600">{material}</span>
              </p>
              <p className="text-sm leading-relaxed" style={{ color: "#374151" }}>
                Every product is made to order in our Kuala Lumpur Ninja Hideout! We inspect every item before we ship each product straight to your door!
              </p>
              <PdpProductCare />
              <PdpColourNote />
            </div>

          </div>
        </div>
      </div>
    </div>
  );
}
