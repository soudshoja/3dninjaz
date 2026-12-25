"use client";

/**
 * Product page for a square or round, letters-only keyboard clicker, built around a 3D
 * preview. It writes the same `values` as ConfiguratorForm and uses the same
 * summary, so the bag, checkout, orders and production are unchanged.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Check, RotateCcw, ShoppingBag, Shuffle, Volume2, VolumeX } from "lucide-react";
import { BRAND } from "@/lib/brand";
import { formatFromTier, formatMYR } from "@/lib/format";
import {
  ensureKeycapSequence,
  lookupTierPriceBySlotCount,
  type KeycapSeqConfig,
  type TextFieldConfig,
} from "@/lib/config-fields";
import { hashConfigurationData } from "@/lib/config-hash";
import type { PublicConfigField } from "@/lib/configurable-product-data";
import { useCartStore } from "@/stores/cart-store";
import { buildSummary } from "@/lib/config-summary";
import type { ConfigurableProductViewProps } from "@/components/store/configurable-product-view";
import { DescriptionDisplay } from "@/components/store/description-display";
import { KeychainPreview } from "@/components/store/keychain-preview";
import { PdpColourNote, PdpProductCare } from "@/components/store/pdp-info-blocks";
import { ProductGallery } from "@/components/store/product-gallery";
import { RatingBadge } from "@/components/store/rating-badge";
import { WishlistButton } from "@/components/store/wishlist-button";
import { contrast, nearest, shuffleColours, type Colour } from "./clicker-colours";
import { saveClickerShot } from "./clicker-shots";
import { ClickerStage, type ClickerStageHandle } from "./clicker-stage";

const SAMPLE = "NINJA";
/** Colours the builder opens with: base, keycap, letter. */
const START = [BRAND.purple, "#FFFFFF", "#EC008C"];

function isLight(hex: string) {
  return contrast(hex, "#000000") > 9;
}

export function ClickerBuilder({
  product,
  fields,
  maxUnitCount,
  priceTiers,
  isWishlistedInitial = false,
  ratingAvg = 0,
  ratingCount = 0,
}: ConfigurableProductViewProps) {
  const nameField = fields.find((f) => f.fieldType === "text" || f.fieldType === "keycapseq") as PublicConfigField;
  const parts = useMemo(() => fields.filter((f) => f.fieldType === "colour"), [fields]);
  const isSequence = nameField.fieldType === "keycapseq";
  const nameConfig = nameField.config as TextFieldConfig & KeycapSeqConfig;
  const maxKeys = maxUnitCount ?? (isSequence ? nameConfig.maxSlots : nameConfig.maxLength) ?? 8;

  const shape = product.keychainShape === "round" ? "round" : "square";

  const [values, setValues] = useState<Record<string, string>>(() => {
    const first = parts.map((f, i) => nearest(f.resolvedColours ?? [], START[i]) as Colour);
    // With few colours to pick from, the letter could match its key: take the clearest one.
    if (contrast(first[1].hex, first[2].hex) < 2) {
      first[2] = [...(parts[2].resolvedColours ?? [])].sort((a, b) => contrast(b.hex, first[1].hex) - contrast(a.hex, first[1].hex))[0];
    }
    return Object.fromEntries(parts.map((f, i) => [f.id, first[i].id]));
  });
  const [part, setPart] = useState(0);
  const [sound, setSound] = useState(true);
  const stage = useRef<ClickerStageHandle>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const addItem = useCartStore((s) => s.addItem);
  const setDrawerOpen = useCartStore((s) => s.setDrawerOpen);

  const raw = values[nameField.id] ?? "";
  const name = isSequence
    ? ensureKeycapSequence(raw).map((s) => (s.t === "L" ? s.ch : "")).join("")
    : raw;
  const chosen = parts.map((f) => f.resolvedColours?.find((c) => c.id === values[f.id]) as Colour);
  const [base, cap, letter] = chosen;
  const colours = { base: base.hex, cap: cap.hex, letter: letter.hex };
  const price = lookupTierPriceBySlotCount(priceTiers, name.length);
  const soldOut = product.soldOut === true;
  const canAdd = !soldOut && name.length > 0 && price !== null;
  const hardToRead = contrast(cap.hex, letter.hex) < 1.35;
  const label = soldOut ? "Sold out" : canAdd ? "Add to bag" : "Type a name";

  function changeName(input: string) {
    let v = nameConfig.uppercase ? input.toUpperCase() : input;
    if (nameConfig.allowedChars) v = v.replace(new RegExp(`[^${nameConfig.allowedChars}]`, "g"), "");
    v = v.slice(0, maxKeys);
    const stored = !v ? "" : isSequence ? JSON.stringify([...v].map((ch) => ({ t: "L", ch }))) : v;
    setValues((old) => ({ ...old, [nameField.id]: stored }));
  }

  // Keep a name typed before the page finished loading.
  useEffect(() => {
    const early = nameInput.current?.value;
    if (early) changeName(early);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function shuffle() {
    const next = shuffleColours(
      parts[0].resolvedColours ?? [],
      parts[1].resolvedColours ?? [],
      parts[2].resolvedColours ?? [],
    );
    if (!next) return;
    setValues((old) => ({ ...old, ...Object.fromEntries(parts.map((f, i) => [f.id, next[i].id])) }));
    stage.current?.separate();
  }

  function addToBag() {
    if (soldOut) return;
    if (!canAdd || price === null) {
      nameInput.current?.focus();
      return;
    }
    const configurationData = {
      values,
      computedPrice: price,
      computedSummary: buildSummary(fields, values, price),
    };
    const shot = stage.current?.snapshot();
    if (shot) saveClickerShot(`${product.id}::${hashConfigurationData(configurationData)}`, shot);
    addItem({ productId: product.id, configurationData });
    setDrawerOpen(true);
  }

  const tool =
    "inline-flex h-11 items-center justify-center gap-2 rounded-full bg-white px-3.5 text-sm font-semibold shadow-sm " +
    "ring-1 ring-black/10 transition active:scale-[0.97] hover:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-offset-2";

  const buyButton = (
    <button
      type="button"
      onClick={addToBag}
      disabled={soldOut}
      className="inline-flex min-h-14 flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-2xl px-3 text-base lg:px-5 font-extrabold transition active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2"
      style={
        soldOut
          ? { backgroundColor: "#e2e8f0", color: "#64748b" }
          : canAdd
          ? { backgroundColor: BRAND.green, color: BRAND.ink, boxShadow: `0 4px 0 ${BRAND.greenDark}` }
          : { backgroundColor: "#fff", color: BRAND.ink, boxShadow: `inset 0 0 0 2px ${BRAND.ink}` }
      }
    >
      <ShoppingBag size={20} strokeWidth={2.5} aria-hidden="true" />
      {label}
    </button>
  );
  const priceText = price !== null ? formatMYR(price) : formatFromTier(priceTiers) ?? "";

  return (
    <div style={{ backgroundColor: BRAND.cream, color: BRAND.ink }}>
      <div className="mx-auto max-w-7xl lg:grid lg:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)] lg:gap-8 lg:px-6 lg:py-8">
        {/* The clicker. Stays in view on phones while the options scroll; its hint line slides under the menu to save room. */}
        <div className="sticky top-7 z-20 lg:top-24 lg:self-start">
          <div
            className="relative h-[34svh] max-h-80 min-h-60 overflow-hidden lg:max-h-none lg:h-[min(640px,calc(100svh-8.5rem))] lg:rounded-3xl"
            style={{ background: "linear-gradient(#eef0fb, #dfe3f6)" }}
            data-clicker-stage
          >
            <div className="absolute inset-x-0 bottom-1 top-9 lg:inset-0">
              <ClickerStage
                ref={stage}
                shape={shape}
                text={name || SAMPLE}
                colours={colours}
                sound={sound}
                fallback={
                  <KeychainPreview
                    text={name}
                    shape={shape}
                    baseHex={base.hex}
                    clickerHex={cap.hex}
                    letterHex={letter.hex}
                    maxLength={maxKeys}
                    placeholder={SAMPLE}
                  />
                }
              />
            </div>
            <p className="pointer-events-none absolute left-4 top-2 text-sm font-semibold text-slate-600">
              {name ? "Drag to turn, tap a key to click it" : "Sample name. Type yours to see it here."}
            </p>
            <div className="absolute bottom-2 right-2 flex items-center justify-between gap-2 lg:inset-x-3 lg:bottom-3">
              <button type="button" className={`${tool} max-lg:hidden`} onClick={shuffle}>
                <Shuffle size={18} aria-hidden="true" /> Surprise me
              </button>
              <div className="flex gap-2">
                <button
                  type="button"
                  className={`${tool} w-11 px-0`}
                  onClick={() => setSound((s) => !s)}
                  aria-pressed={sound}
                  aria-label="Click sound"
                >
                  {sound ? <Volume2 size={18} aria-hidden="true" /> : <VolumeX size={18} aria-hidden="true" />}
                </button>
                <button
                  type="button"
                  className={`${tool} w-11 px-0`}
                  onClick={() => stage.current?.resetView()}
                  aria-label="Turn back to the front"
                >
                  <RotateCcw size={18} aria-hidden="true" />
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Options */}
        <div className="flex min-w-0 flex-col gap-5 px-4 py-4 lg:gap-6 lg:px-0 lg:py-0">
          <header>
            {product.category ? (
              <a
                href={`/shop?category=${encodeURIComponent(product.category.slug)}`}
                className="text-sm font-semibold hover:underline"
                style={{ color: BRAND.purpleDark }}
              >
                {product.category.name}
              </a>
            ) : null}
            <h1 className="mt-1 font-[var(--font-heading)] text-2xl leading-tight lg:text-4xl">{product.name}</h1>
            {ratingCount > 0 ? (
              <div className="mt-2">
                <RatingBadge avg={ratingAvg} count={ratingCount} size="md" />
              </div>
            ) : null}
          </header>

          <div>
            <label htmlFor="clicker-name" className="mb-2 flex items-baseline justify-between text-base font-bold">
              Name
              <span className="text-sm font-medium tabular-nums text-slate-600">
                {name.length} of {maxKeys} keys
              </span>
            </label>
            <input
              id="clicker-name"
              ref={nameInput}
              value={name}
              onChange={(e) => changeName(e.currentTarget.value)}
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              enterKeyHint="done"
              onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
              aria-describedby="clicker-name-help"
              className="h-14 w-full rounded-2xl border-2 border-slate-300 bg-white px-4 text-xl font-bold tracking-[0.12em] outline-none scroll-mt-[calc(34svh+4rem)] transition focus:border-[#7360F2] focus:ring-4 focus:ring-[#7360F2]/20"
            />
            <p id="clicker-name-help" className="mt-2 text-sm text-slate-600">
              {nameConfig.allowedChars === "A-Z" ? "Letters only, one per key." : "One character per key."}
            </p>
          </div>

          <div>
            {/* On phones the parts stay right under the clicker while the colours scroll. */}
            <div
              className="sticky top-[calc(1.75rem+clamp(15rem,34svh,20rem))] z-10 -mx-4 px-4 py-2 lg:static lg:mx-0 lg:p-0"
              style={{ backgroundColor: BRAND.cream }}
            >
              <div role="tablist" aria-label="Part to colour" className="grid grid-cols-3 gap-1 rounded-2xl bg-slate-200 p-1">
                {parts.map((f, i) => (
                  <button
                    key={f.id}
                    type="button"
                    role="tab"
                    id={`clicker-tab-${i}`}
                    aria-selected={part === i}
                    aria-controls="clicker-colours"
                    onClick={() => {
                      setPart(i);
                      stage.current?.separate();
                    }}
                    className={`flex h-12 items-center justify-center gap-2 rounded-xl text-sm font-bold transition focus-visible:outline-2 ${
                      part === i ? "bg-white shadow-sm" : "text-slate-700 hover:bg-white/50"
                    }`}
                  >
                    <span
                      className="h-4 w-4 shrink-0 rounded-full ring-1 ring-black/20"
                      style={{ backgroundColor: chosen[i].hex }}
                      aria-hidden="true"
                    />
                    {f.label}
                  </button>
                ))}
              </div>
            </div>
            <div id="clicker-colours" role="tabpanel" aria-labelledby={`clicker-tab-${part}`} className="mt-2 lg:mt-4">
              <div className="mb-3 flex items-center justify-between gap-3">
                <p className="text-sm" aria-live="polite">
                  <span className="text-slate-600">{parts[part].label} colour: </span>
                  <span className="font-bold">{chosen[part].name}</span>
                </p>
                <button type="button" className={`${tool} shrink-0 lg:hidden`} onClick={shuffle}>
                  <Shuffle size={18} aria-hidden="true" /> Surprise me
                </button>
              </div>
              <div className="grid grid-cols-[repeat(auto-fill,minmax(44px,1fr))] gap-2">
                {(parts[part].resolvedColours ?? []).map((c) => {
                  const on = c.id === chosen[part].id;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      title={c.name}
                      aria-label={c.name}
                      aria-pressed={on}
                      onClick={() => setValues((old) => ({ ...old, [parts[part].id]: c.id }))}
                      className="flex aspect-square w-full max-w-12 items-center justify-center rounded-xl ring-1 ring-black/15 transition active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2"
                      style={{
                        backgroundColor: c.hex,
                        boxShadow: on ? `0 0 0 2px ${BRAND.cream}, 0 0 0 5px ${BRAND.ink}` : undefined,
                      }}
                    >
                      {on ? (
                        <Check size={20} strokeWidth={3} color={isLight(c.hex) ? BRAND.ink : "#fff"} aria-hidden="true" />
                      ) : null}
                    </button>
                  );
                })}
              </div>
              {hardToRead ? (
                <p role="status" className="mt-3 text-sm font-semibold text-amber-800">
                  The letter and keycap colours are very close, so the name may be hard to read.
                </p>
              ) : null}
            </div>
          </div>

          <div className="hidden items-center gap-4 lg:flex">
            <p className="min-w-28 text-3xl font-extrabold tabular-nums" aria-live="polite">{priceText}</p>
            {buyButton}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-slate-700">
            <span>Made to order in Kuala Lumpur. Ships in {product.estimatedProductionDays ?? 7} business days.</span>
            <WishlistButton productId={product.id} initialState={isWishlistedInitial} variant="pill" />
          </div>
        </div>
      </div>

      {/* Photos and details */}
      <div className="relative z-30 mx-auto grid max-w-7xl gap-8 px-4 pb-32 pt-4 lg:grid-cols-2 lg:px-6 lg:pb-12" style={{ backgroundColor: BRAND.cream }}>
        {product.images.length > 0 ? (
          <div className="min-w-0">
            <ProductGallery belowFold images={product.images} pictures={product.pictures} alt={product.name} />
          </div>
        ) : null}
        <div className="min-w-0">
          {product.descriptionHtml ? (
            <DescriptionDisplay html={product.descriptionHtml} />
          ) : (
            <p className="leading-relaxed">{product.description}</p>
          )}
          <p className="mt-5 text-sm">
            <span className="font-bold">Material:</span> {product.materialType ?? "PLA"}
          </p>
          <PdpProductCare />
          <PdpColourNote />
        </div>
      </div>

      {/* Phone buy bar */}
      <div
        className="fixed inset-x-0 bottom-0 z-40 flex items-center gap-4 border-t border-black/10 bg-white px-4 pt-3 lg:hidden"
        style={{ paddingBottom: "calc(14px + env(safe-area-inset-bottom, 0px))" }}
      >
        <p className="whitespace-nowrap text-xl font-extrabold tabular-nums min-[390px]:text-2xl">{priceText}</p>
        {buyButton}
      </div>
    </div>
  );
}
