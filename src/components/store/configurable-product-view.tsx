"use client";

/**
 * Phase 19 (19-06) — PDP root component for made-to-order (configurable) products.
 *
 * Redesigned (ui-ux-pro-max / Claymorphism treatment):
 *   - Mobile-first: single column stack, preview card at top on mobile.
 *   - Desktop: sticky preview card (left) + scrollable form column (right).
 *   - Claymorphism: chunky rounded cards, layered shadows, ink border accents.
 *   - CTA: full-width green button, disabled state matches brand.
 *   - Sticky "Add to Bag" bar on mobile for thumb-reachable CTA.
 *
 * Functional behaviour is UNCHANGED:
 *   - handleTouch first-touch-only (single hero swap, no scroll hijack on repeat).
 *   - canAdd / requiredFilled / outOfTable logic identical.
 *   - addItem / setDrawerOpen cart wiring identical.
 *   - KeychainPreview SVG is untouched.
 */

import { isMultiPick, parsePicks, priceMultiPicks, pickTotal, minPicksFor, describePicks } from "@/lib/multi-pick";
import { useState, useMemo, useRef } from "react";
import Image from "next/image";
import { ShoppingBag, Heart } from "lucide-react";
import { BRAND } from "@/lib/brand";
import { formatMYR, formatFromTier } from "@/lib/format";
import { scrollToFirstEmpty } from "@/lib/scroll-to-first-empty";
import {
  lookupTierPrice,
  lookupTierPriceBySlotCount,
  ensureKeycapSequence,
  buildKeycapSequenceSummary,
  type SelectFieldConfig,
  type KeycapSeqConfig,
} from "@/lib/config-fields";
import { KEYCAP_ICON_BY_ID } from "@/lib/keycap-icons";
import { customKey, CUSTOM_TEXT_SUFFIX } from "@/lib/custom-text";
import { useCartStore } from "@/stores/cart-store";
import { ConfiguratorForm } from "@/components/store/configurator-form";
import { ConfigurableImageGallery } from "@/components/store/configurable-image-gallery";
import { KeychainPreview } from "@/components/store/keychain-preview";
import { VendingPreview } from "@/components/store/vending-preview";
import { WishlistButton } from "@/components/store/wishlist-button";
import { RatingBadge } from "@/components/store/rating-badge";
import { DescriptionDisplay } from "@/components/store/description-display";
import { PdpProductCare, PdpColourNote } from "@/components/store/pdp-info-blocks";
import type { PublicConfigField } from "@/lib/configurable-product-data";
import type { PictureData } from "@/lib/image-manifest";
import type { PosAddToOrderLine } from "@/components/store/product-detail";

// ============================================================================
// Types
// ============================================================================

export type ConfigurableProductViewProps = {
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
    /** Quick task 260705-azw — keychain preview body shape (default "square"). */
    keychainShape?: "square" | "round";
    /** Admin's manual product-level sold-out override; blocks purchase regardless of stock. */
    soldOut?: boolean;
  };
  fields: PublicConfigField[];
  maxUnitCount: number | null;
  priceTiers: Record<string, number>;
  unitField: string | null;
  isWishlistedInitial?: boolean;
  ratingAvg?: number;
  ratingCount?: number;
  /** Bug 3 — when true, hide the base-price pill until a select option resolves the price. */
  hideBasePrice?: boolean;
  /**
   * POS-only: when set, "Add to bag" becomes "Add to order" and calls this
   * callback instead of the Zustand cart store.
   */
  onAddToOrder?: (line: PosAddToOrderLine) => void;
};

// ============================================================================
// Summary builder
// ============================================================================

/** id → human label for keycap icons; injected into buildKeycapSequenceSummary. */
const ICON_LABEL_BY_ID: Record<string, string> = Object.fromEntries(
  Object.entries(KEYCAP_ICON_BY_ID).map(([id, i]) => [id, i.label]),
);

export function buildSummary(
  fields: PublicConfigField[],
  values: Record<string, string>,
  price: number,
): string {
  const parts: string[] = [];

  for (const f of fields) {
    // Quick task 260430-icx — textarea is admin-authored content, never customer
    // data. Skip in summary even if a stale row somehow ends up on a non-simple PDP.
    if (f.fieldType === "textarea") continue;
    const v = values[f.id] ?? "";
    if (!v) continue;
    if (f.fieldType === "text") {
      parts.push(`"${v}" (${v.length} ${f.label.toLowerCase()})`);
    } else if (f.fieldType === "keycapseq") {
      // Phase 25 (25-07) — mixed letter/icon sequence. Emit the mixed format
      // (e.g. '"SOUD" + [Alien] + [Skull] (6 keycaps: 4 letters, 2 icons)').
      // The Base/Clicker/Letter colour tail is appended automatically by the
      // colour-field branches below (they follow this field by position).
      const slots = ensureKeycapSequence(v);
      if (slots.length > 0) {
        parts.push(buildKeycapSequenceSummary(slots, ICON_LABEL_BY_ID));
      }
    } else if (f.fieldType === "colour") {
      const c = f.resolvedColours?.find((x) => x.id === v);
      if (c) {
        parts.push(`${c.name} ${f.label.toLowerCase()}`);
      }
    } else if (f.fieldType === "number") {
      parts.push(`${f.label}: ${v}`);
    } else if (f.fieldType === "select") {
      // quick task 260610-kh3 — if the chosen option has customInput, emit
      // the typed text as `Label: "TEXT"` so it flows to admin/production/invoice.
      const cfg = f.config as SelectFieldConfig;
      const opt = cfg.options.find((o) => o.value === v);
      if (isMultiPick(cfg)) {
        const d = describePicks(parsePicks(v), cfg);
        if (d) parts.push(`${f.label}: ${d}`);
      } else if (opt?.customInput) {
        const typed = values[customKey(f.id)] ?? "";
        parts.push(typed ? `${f.label}: "${typed}"` : `${f.label}: ${opt.label}`);
      } else {
        parts.push(`${f.label}: ${v}`);
      }
    }
  }
  void price;
  return parts.join(" · ");
}

// ============================================================================
// Price pill
// ============================================================================

function PricePill({
  outOfTable,
  maxUnitCount,
  currentPrice,
  hideBasePrice = false,
  selectPriceOverride,
  isKeycapseq = false,
  fromLabel = null,
}: {
  outOfTable: boolean;
  maxUnitCount: number | null;
  currentPrice: number | null;
  /** Bug 3 — suppress base price until a select option resolves it. */
  hideBasePrice?: boolean;
  selectPriceOverride: number | null;
  /** Phase 25 — over-cap label becomes "Too many keycaps" for keycapseq fields. */
  isKeycapseq?: boolean;
  /** Task 16 (Finding A) — "From RM 7.00" shown before the tier lookup has
   * anything to key on (e.g. a text-keyed unit field with no input yet). */
  fromLabel?: string | null;
}) {
  if (outOfTable) {
    return (
      <span
        className="inline-flex self-start items-center rounded-full px-4 py-1.5 text-sm font-bold"
        style={{ backgroundColor: "#fff1f2", color: "#be123c", border: "2px solid #fecdd3" }}
      >
        {isKeycapseq ? "Too many keycaps" : `Max ${maxUnitCount} characters`}
      </span>
    );
  }
  // Bug 3: hide flat base price pill when admin toggled hideBasePrice and no
  // per-option select override has resolved yet.
  if (hideBasePrice && selectPriceOverride === null) {
    return (
      <span
        className="inline-flex self-start items-center rounded-full px-5 py-2 text-base font-semibold"
        style={{ backgroundColor: "#f1f5f9", color: "#64748b", border: "2px solid #e2e8f0" }}
      >
        Select an option to see price
      </span>
    );
  }
  // Task 16 (Finding A) — the tier lookup has nothing to key on yet (e.g. a
  // text-keyed unit field before the customer types anything), but the
  // product still has a real cheapest tier. Show "From RM X.00" instead of
  // the flat "Enter your details to see price" dead end.
  if (currentPrice === null && fromLabel) {
    return (
      <div className="flex flex-col gap-1">
        <span
          className="inline-flex self-start items-center rounded-full px-5 py-2 text-base font-semibold"
          style={{ backgroundColor: "#f1f5f9", color: "#64748b", border: "2px solid #e2e8f0" }}
        >
          {fromLabel}
        </span>
        <span className="text-xs text-slate-500">
          Final price depends on length — type your text below.
        </span>
      </div>
    );
  }
  if (currentPrice !== null) {
    return (
      <span
        className="inline-flex self-start items-center rounded-full px-5 py-2 text-2xl font-extrabold tracking-tight"
        style={{
          backgroundColor: BRAND.green,
          color: BRAND.ink,
          boxShadow: `0 4px 0 ${BRAND.greenDark}`,
        }}
      >
        {formatMYR(currentPrice)}
      </span>
    );
  }
  return (
    <span
      className="inline-flex self-start items-center rounded-full px-5 py-2 text-base font-semibold"
      style={{ backgroundColor: "#f1f5f9", color: "#64748b", border: "2px solid #e2e8f0" }}
    >
      Enter your details to see price
    </span>
  );
}

// ============================================================================
// ConfigurableProductView
// ============================================================================

export function ConfigurableProductView({
  product,
  fields,
  maxUnitCount,
  priceTiers,
  unitField,
  isWishlistedInitial = false,
  ratingAvg = 0,
  ratingCount = 0,
  hideBasePrice = false,
  onAddToOrder,
}: ConfigurableProductViewProps) {
  const [values, setValues] = useState<Record<string, string>>({});
  const [touched, setTouched] = useState(false);
  // Mobile sticky preview strip is dismissed after Add-to-Bag; re-enabled the
  // moment the customer edits anything again.
  const [addedToBag, setAddedToBag] = useState(false);
  // Default to preview mode for keychain + vending products so the live preview
  // is the first thing the customer sees — not the admin's product photos.
  const [showPreview, setShowPreview] = useState(
    product.productType === "keychain" || product.productType === "vending",
  );
  const previewRef = useRef<HTMLDivElement>(null);
  // Task 17 (Finding B1) — scroll target for the sticky CTA when the form
  // isn't ready yet.
  const personaliseRef = useRef<HTMLDivElement>(null);

  // ── Derived state ──────────────────────────────────────────────────────────

  const unitFieldId = useMemo(() => {
    if (!unitField) return null;
    // unitField stores the config-field UUID (set by admin via tier-table-editor).
    // Match by ID — label matching was wrong and always missed, causing fallback to
    // min-tier price regardless of what the customer typed.
    const match = fields.find(
      (f) => (f.fieldType === "text" || f.fieldType === "number") && f.id === unitField,
    );
    return match?.id ?? null;
  }, [fields, unitField]);

  const unitFieldValue = unitFieldId ? (values[unitFieldId] ?? "") : "";

  // ── Phase 25 — keycapseq (mixed letter+icon) unit field ──────────────────
  // The square-keychain keycapseq field is the position-0 field with fieldType
  // "keycapseq". It replaces the text unit field: price / over-cap / summary /
  // preview all key off the TOTAL slot count (letters + icons combined, D-12),
  // never the JSON blob's string length. Round keychains keep the text field
  // and this stays null (legacy path untouched).
  const keycapseqField = useMemo(
    () => fields.find((f) => f.fieldType === "keycapseq") ?? null,
    [fields],
  );
  const keycapseqFieldId = keycapseqField?.id ?? null;
  const keycapSlots = useMemo(
    () => (keycapseqFieldId ? ensureKeycapSequence(values[keycapseqFieldId]) : []),
    [keycapseqFieldId, values],
  );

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
  }, [fields, values]);

  // Base price before any per-option select override — used as the reference
  // price for VariantOptionPicker's diff pill (so customers see "+RM X / -RM X").
  const basePriceBeforeOverride: number | null = useMemo(() => {
    // Phase 25 (D-12) — keycapseq square keychains price by TOTAL slot count
    // (letters + icons combined), NOT the JSON blob's string length.
    if (keycapseqFieldId) {
      const slots = keycapSlots;
      return lookupTierPriceBySlotCount(priceTiers, slots.length);
    }
    if (unitField && unitFieldId) {
      return lookupTierPrice(priceTiers, unitFieldValue);
    }
    const minKey = Object.keys(priceTiers).map(Number).sort((a, b) => a - b)[0];
    if (minKey !== undefined && priceTiers[String(minKey)] !== undefined) {
      return priceTiers[String(minKey)];
    }
    return null;
  }, [priceTiers, unitField, unitFieldId, unitFieldValue, keycapseqFieldId, keycapSlots]);

  const currentPrice: number | null = useMemo(() => {
    // Multi-pick fields price the whole line (null until something is picked).
    if (multiPickFields.length) return multiPickPrice ?? basePriceBeforeOverride;
    // Per-option price override takes precedence over tier pricing.
    if (selectPriceOverride !== null) return selectPriceOverride;
    return basePriceBeforeOverride;
  }, [basePriceBeforeOverride, selectPriceOverride, multiPickFields.length, multiPickPrice]);

  // Task 16 (Finding A) — "From RM 7.00", reusing the same tested helper the
  // shop card already uses. Computed once from priceTiers (not per-keystroke
  // state), so it stays stable while currentPrice resolves.
  const fromLabel = useMemo(() => formatFromTier(priceTiers), [priceTiers]);

  // Phase 25 — keycapseq over-cap keys off TOTAL slot count vs maxUnitCount.
  const keycapOverCap =
    keycapseqFieldId !== null &&
    currentPrice === null &&
    keycapSlots.length > 0 &&
    keycapSlots.length > (maxUnitCount ?? 0);

  const outOfTable =
    keycapOverCap ||
    (unitField !== null &&
      unitFieldId !== null &&
      currentPrice === null &&
      unitFieldValue.length > 0 &&
      unitFieldValue.length > (maxUnitCount ?? 0));

  const requiredFilled = useMemo(
    () => fields.filter((f) => f.required).every((f) => (values[f.id] ?? "").length > 0),
    [fields, values],
  );

  // quick task 260610-kh3 — a select field whose selected option has customInput
  // must ALSO have a non-empty __custom value before the CTA unlocks.
  // This is independent of requiredFilled (which checks whether an option is chosen).
  const customInputsSatisfied = useMemo(() => {
    return fields
      .filter((f) => f.fieldType === "select")
      .every((f) => {
        const chosenValue = values[f.id];
        if (!chosenValue) return true; // no option chosen yet — gated by requiredFilled
        const cfg = f.config as SelectFieldConfig;
        const opt = cfg.options.find((o) => o.value === chosenValue);
        if (!opt?.customInput) return true; // non-flagged option — no text needed
        return (values[customKey(f.id)] ?? "").trim().length > 0;
      });
  }, [fields, values]);

  // Suppress __custom keys leaking into any chip surfaces: these keys are never
  // iterated by production/order rendering (all surfaces render computedSummary
  // as a string). The CUSTOM_TEXT_SUFFIX import is available for defensive
  // filtering if such a surface is ever added.
  void CUSTOM_TEXT_SUFFIX;

  const productSoldOut = product.soldOut === true;
  const canAdd =
    !productSoldOut && currentPrice !== null && requiredFilled && customInputsSatisfied && multiPicksSatisfied && !outOfTable;

  // ── Colour values for KeychainPreview ────────────────────────────────────
  const colourFields = useMemo(() => fields.filter((f) => f.fieldType === "colour"), [fields]);

  function resolveHex(fieldIndex: number, fallback: string): string {
    const cf = colourFields[fieldIndex];
    if (!cf) return fallback;
    const selectedId = values[cf.id];
    if (!selectedId) return fallback;
    return cf.resolvedColours?.find((c) => c.id === selectedId)?.hex ?? fallback;
  }

  const baseHex = resolveHex(0, "#71717a");
  const clickerHex = resolveHex(1, "#71717a");
  const letterHex = resolveHex(2, "#ffffff");

  // ── Text value for preview ────────────────────────────────────────────────
  const textFields = useMemo(() => fields.filter((f) => f.fieldType === "text"), [fields]);
  const textValue = textFields.length > 0 ? (values[textFields[0].id] ?? "") : "";
  // The tier table's maxUnitCount is the source of truth for how many
  // characters the customer may type (the "number defined" by the admin). It
  // takes precedence over the field's stored config.maxLength so the name
  // length always matches the configured tier range. Falls back to the field
  // config (then 8) for configurables that have no tier table.
  // Phase 25 — for keycapseq, maxUnitCount stays authoritative (RESEARCH Open
  // Q2), falling back to config.maxSlots (not config.maxLength) for the cube-
  // sizing denominator + the builder's shared cap.
  const maxLength = keycapseqField
    ? (maxUnitCount ?? (keycapseqField.config as KeycapSeqConfig).maxSlots ?? 8)
    : textFields.length > 0
    ? (maxUnitCount ?? (textFields[0].config as { maxLength?: number }).maxLength ?? 8)
    : (maxUnitCount ?? 8);

  // ── Mobile sticky preview strip visibility ────────────────────────────────
  // Rules (mobile only): show ONLY once the customer has actually started
  // typing; hide again when they clear the text; hide after Add-to-Bag.
  // Text-less configurables (no text field) fall back to "any interaction".
  const hasTextField = textFields.length > 0;
  const showStickyPreview =
    product.productType !== "vending" &&
    !addedToBag &&
    (hasTextField ? textValue.trim().length > 0 : touched);

  // Wrap value changes so editing after an Add-to-Bag re-enables the strip.
  function handleValuesChange(next: Record<string, string>) {
    setValues(next);
    if (addedToBag) setAddedToBag(false);
  }

  // ── Handlers (first-touch-only — DO NOT change) ───────────────────────────
  function handleTouch() {
    if (!touched) {
      setTouched(true);
      setShowPreview(true);
      previewRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }

  const addItem = useCartStore((s) => s.addItem);
  const setDrawerOpen = useCartStore((s) => s.setDrawerOpen);

  function handleAddToBag() {
    if (!canAdd || currentPrice === null) return;

    const summary = buildSummary(fields, values, currentPrice);
    const configData = {
      values,
      computedPrice: currentPrice,
      computedSummary: summary,
    };

    if (onAddToOrder) {
      onAddToOrder({
        productId: product.id,
        variantId: null,
        qty: 1,
        unitPrice: currentPrice,
        productName: product.name,
        productImageUrl: product.images[0] ?? null,
        variantLabel: null,
        configurationData: configData,
      });
    } else {
      addItem({ productId: product.id, configurationData: configData });
      setDrawerOpen(true);
    }

    // Dismiss the mobile sticky preview strip once the item is in the bag.
    setAddedToBag(true);
  }

  const material = product.materialType ?? "PLA";
  const leadDays = product.estimatedProductionDays ?? 7;

  // ── Preview node (passed to gallery) ─────────────────────────────────────
  // Container sized so the keychain preview is large enough to read on phones.
  // The KeychainPreview SVG itself uses width:100% and scales to its container.
  // previewNode is rendered inside the hero square (which has containerType set
  // on it in ConfigurableImageGallery). Keep this wrapper minimal — no extra
  // padding or nested container queries that would interfere with cube sizing.
  const previewNode = (
    <div
      ref={previewRef}
      className="w-full flex items-center justify-center"
    >
      {product.productType === "vending" ? (
        <VendingPreview
          primaryHex={baseHex}
          secondaryHex={clickerHex}
        />
      ) : (
        <KeychainPreview
          text={textValue}
          baseHex={baseHex}
          clickerHex={clickerHex}
          letterHex={letterHex}
          maxLength={maxLength}
          placeholder={
            product.productType === "keychain" || textFields.length > 0
              ? "YOURTEXT"
              : ""
          }
          shape={product.keychainShape ?? "square"}
          slots={keycapseqFieldId ? keycapSlots : undefined}
        />
      )}
    </div>
  );

  // ── CTA button label ──────────────────────────────────────────────────────
  const addLabel = onAddToOrder ? "Add to order" : "Add to Bag";
  const ctaLabel = productSoldOut
    ? "Sold out"
    : canAdd
    ? `${addLabel} · ${formatMYR(currentPrice!)}`
    : outOfTable
    ? (keycapseqFieldId ? "Too many keycaps" : "Too many characters")
    : !requiredFilled || !customInputsSatisfied
    ? (fromLabel ? `Personalise · ${fromLabel}` : "Fill in all fields first")
    : (fromLabel ? `Personalise · ${fromLabel}` : "Enter your details");

  // ============================================================================
  // Render
  // ============================================================================

  return (
    <div
      className="min-h-screen"
      style={{ backgroundColor: BRAND.cream }}
    >
      {/* ── Page width container ─────────────────────────────────────────── */}
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 md:py-10">

        {/* ── Breadcrumb / category link ─────────────────────────────────── */}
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

        {/* ── Two-column layout ─────────────────────────────────────────── */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 lg:gap-12 items-start">

          {/* ── LEFT: Gallery card (sticky on desktop) ─────────────────── */}
          <div className="min-w-0 lg:sticky lg:top-24">
            {/* Hero gallery card — Claymorphism: white bg + chunky shadow + thick border */}
            <div
              className="rounded-3xl overflow-hidden"
              style={{
                background: "#ffffff",
                border: `2.5px solid ${BRAND.ink}18`,
                boxShadow: `0 8px 0 ${BRAND.ink}12, 0 20px 40px ${BRAND.ink}10`,
              }}
            >
              {/* Inner padding for the gallery */}
              <div className="p-4 pb-0">
                <ConfigurableImageGallery
                  displayImages={product.images}
                  imageCaptions={product.imageCaptions}
                  pictures={product.pictures}
                  showPreview={showPreview}
                  onTogglePreview={setShowPreview}
                  previewSlot={previewNode}
                />
              </div>

              {/* Preview hint strip at bottom of gallery card */}
              {!showPreview && (
                <div
                  className="px-4 py-3 mt-3 text-center text-xs font-semibold"
                  style={{ color: BRAND.blue, backgroundColor: `${BRAND.blue}08` }}
                >
                  Type your name below to see your live preview
                </div>
              )}
              {showPreview && (
                <div
                  className="px-4 py-3 mt-3 text-center text-xs font-semibold"
                  style={{ color: BRAND.green, backgroundColor: `${BRAND.green}08` }}
                >
                  This is your personalised keychain
                </div>
              )}
            </div>

            {/* Trust signal — visible on desktop below gallery, above fold */}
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

          {/* ── RIGHT: Product info + form column ─────────────────────── */}
          <div className="flex flex-col gap-5 min-w-0">

            {/* ── Mobile-only sticky live-preview strip ─────────────────
                Pins a shrunk keychain preview just below the site-nav once the
                customer starts editing, so the live result stays visible while
                they fill the form below — no scroll up/down. Hidden on desktop
                (the sticky side gallery already covers it) and for vending,
                whose preview is a tall illustration that can't compress into a
                strip. Reuses the SAME live colour/text state as the hero
                preview, so both update together. */}
            {showStickyPreview && (
              <div className="lg:hidden sticky top-16 z-30 preview-strip-in">
                <div
                  className="relative flex items-center justify-center rounded-2xl px-2 py-2 overflow-hidden"
                  style={{
                    background: "rgba(255,255,255,0.92)",
                    backdropFilter: "blur(10px)",
                    WebkitBackdropFilter: "blur(10px)",
                    border: `2px solid ${BRAND.green}55`,
                    boxShadow: `0 8px 22px ${BRAND.ink}1a, 0 2px 0 ${BRAND.green}40`,
                  }}
                >
                  {/* "Live" tag is overlaid (absolute) so it doesn't steal width
                      from the preview — the preview is sized to the SAME ~306px
                      container width as the hero so its cubes match (32px). */}
                  <span
                    className="absolute top-1.5 left-2 z-10 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[9px] font-extrabold uppercase tracking-wider"
                    style={{
                      backgroundColor: BRAND.green,
                      color: BRAND.ink,
                      boxShadow: `0 2px 0 ${BRAND.greenDark}`,
                    }}
                  >
                    <span aria-hidden="true">✦</span> Live
                  </span>
                  <div className="w-full max-w-[306px] mx-auto">
                    <KeychainPreview
                      text={textValue}
                      baseHex={baseHex}
                      clickerHex={clickerHex}
                      letterHex={letterHex}
                      maxLength={maxLength}
                      placeholder={
                        product.productType === "keychain" || textFields.length > 0
                          ? "YOURTEXT"
                          : ""
                      }
                      shape={product.keychainShape ?? "square"}
                      slots={keycapseqFieldId ? keycapSlots : undefined}
                    />
                  </div>
                </div>
              </div>
            )}

            {/* ── Product header card ─────────────────────────────────── */}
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

              {/* Price pill */}
              <div className="mb-4">
                <PricePill
                  outOfTable={outOfTable}
                  maxUnitCount={maxUnitCount}
                  currentPrice={currentPrice}
                  hideBasePrice={hideBasePrice}
                  selectPriceOverride={selectPriceOverride}
                  isKeycapseq={keycapseqFieldId !== null}
                  fromLabel={fromLabel}
                />
              </div>

              {product.descriptionHtml ? (
                <DescriptionDisplay html={product.descriptionHtml} />
              ) : (
                <p className="text-base leading-relaxed" style={{ color: "#374151" }}>
                  {product.description}
                </p>
              )}
            </div>

            {/* ── Personalise section card ────────────────────────────── */}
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
              {/* Section header */}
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
                  Personalise Your Keychain
                </h2>
              </div>

              <ConfiguratorForm
                fields={fields}
                values={values}
                onChange={handleValuesChange}
                onTouch={handleTouch}
                basePrice={basePriceBeforeOverride ?? undefined}
                textMaxLength={maxLength}
              />
            </div>

            {/* ── Add to bag card ─────────────────────────────────────── */}
            <div
              className="rounded-3xl p-5 sm:p-6"
              style={{
                background: canAdd ? `${BRAND.green}08` : "#f8fafc",
                border: `2.5px solid ${canAdd ? BRAND.green : BRAND.ink + "10"}`,
                boxShadow: `0 6px 0 ${canAdd ? BRAND.greenDark + "30" : BRAND.ink + "0a"}, 0 16px 32px ${BRAND.ink}06`,
                transition: "background 0.2s ease, border-color 0.2s ease, box-shadow 0.2s ease",
              }}
            >
              {/* Wishlist + Add to bag row */}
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
                    transform: "translateY(0)",
                  }}
                  onMouseDown={(e) => {
                    if (canAdd) {
                      (e.currentTarget as HTMLButtonElement).style.transform = "translateY(2px)";
                      (e.currentTarget as HTMLButtonElement).style.boxShadow = `0 2px 0 ${BRAND.greenDark}, 0 4px 12px ${BRAND.green}30`;
                    }
                  }}
                  onMouseUp={(e) => {
                    if (canAdd) {
                      (e.currentTarget as HTMLButtonElement).style.transform = "translateY(0)";
                      (e.currentTarget as HTMLButtonElement).style.boxShadow = `0 4px 0 ${BRAND.greenDark}, 0 8px 24px ${BRAND.green}40`;
                    }
                  }}
                  onMouseLeave={(e) => {
                    if (canAdd) {
                      (e.currentTarget as HTMLButtonElement).style.transform = "translateY(0)";
                      (e.currentTarget as HTMLButtonElement).style.boxShadow = `0 4px 0 ${BRAND.greenDark}, 0 8px 24px ${BRAND.green}40`;
                    }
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

              {/* Contextual hint below CTA */}
              {productSoldOut ? (
                <p className="mt-3 text-xs text-center font-medium" style={{ color: "#64748b" }} role="status">
                  Currently sold out. Check back soon!
                </p>
              ) : (
                !canAdd && !outOfTable && (
                  <p className="mt-3 text-xs text-center font-medium" style={{ color: "#64748b" }}>
                    {requiredFilled
                      ? "Enter your name to unlock the price"
                      : "Fill in all required fields above to continue"}
                  </p>
                )
              )}
            </div>

            {/* ── Trust + shipping row ─────────────────────────────────── */}
            <div className="flex flex-col sm:flex-row gap-3">
              {/* Shipping info */}
              <div
                className="flex-1 flex items-center gap-3 rounded-2xl px-4 py-3.5"
                style={{
                  backgroundColor: `${BRAND.blue}0f`,
                  border: `1.5px solid ${BRAND.blue}25`,
                }}
              >
                <span className="text-xl shrink-0" aria-hidden="true">
                  <Image
                    src="/icons/ninja/emoji/secure@128.png"
                    alt=""
                    width={28}
                    height={28}
                    className="h-7 w-7 object-contain"
                  />
                </span>
                <p className="text-sm font-medium leading-snug" style={{ color: BRAND.ink }}>
                  <span className="font-bold block">Made to order</span>
                  Ships in {leadDays} business days from KL
                </p>
              </div>

              {/* PayPal secure */}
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

            {/* ── Material & craft card ────────────────────────────────── */}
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
          {/* end right column */}
        </div>
        {/* end grid */}
      </div>

      {/* ── Sticky mobile CTA bar ────────────────────────────────────────── */}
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
              : outOfTable
              ? {
                  backgroundColor: "#e2e8f0",
                  borderColor: "#e2e8f0",
                  color: "#94a3b8",
                  cursor: "not-allowed",
                  minHeight: 54,
                  boxShadow: "none",
                }
              : {
                  // Task 17 (Finding B1) — no longer inert: taps scroll to
                  // the first unfilled field. Ink outline (no fill) signals
                  // "not ready yet" without the old dead-grey disabled look.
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

      {/* Spacer so sticky bar doesn't cover last card on mobile */}
      <div className="lg:hidden h-24" aria-hidden="true" />
    </div>
  );
}
