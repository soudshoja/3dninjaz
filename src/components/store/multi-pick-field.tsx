"use client";

/**
 * Multi-pick Select (2026-12-05): one row per option with - / + quantity, and
 * a running total against the minimum. Rendered by ConfiguratorForm instead of
 * the single-choice VariantOptionPicker when the field has `multiple: true`.
 * Value in/out is the encoded picks string (src/lib/multi-pick.ts).
 */
import { useState } from "react";
import { Minus, Plus } from "lucide-react";
import { BRAND } from "@/lib/brand";
import { formatMYR } from "@/lib/format";
import type { SelectFieldConfig } from "@/lib/config-fields";
import {
  MAX_QTY_PER_PICK,
  encodePicks,
  minPicksFor,
  parsePicks,
  pickTotal,
} from "@/lib/multi-pick";

function thumbSrc(imageUrl: string | undefined): string | null {
  if (!imageUrl) return null;
  return imageUrl.endsWith("/") ? `${imageUrl}400w.jpg` : `${imageUrl}/400w.jpg`;
}

function Thumb({ imageUrl, active }: { imageUrl?: string; active: boolean }) {
  const [broken, setBroken] = useState(false);
  const src = thumbSrc(imageUrl);
  if (!src || broken) return <span aria-hidden="true" className="block shrink-0" style={{ width: 48, height: 48 }} />;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt=""
      aria-hidden="true"
      width={48}
      height={48}
      className="shrink-0 object-cover"
      style={{
        width: 48,
        height: 48,
        borderRadius: 12,
        border: active ? `2px solid ${BRAND.blue}` : "2px solid transparent",
      }}
      onError={() => setBroken(true)}
    />
  );
}

export function MultiPickField({
  fieldId,
  label,
  required,
  cfg,
  value,
  onChange,
  onTouch,
}: {
  fieldId: string;
  label: string;
  required: boolean;
  cfg: SelectFieldConfig;
  value: string;
  onChange: (next: string) => void;
  onTouch: () => void;
}) {
  const picks = parsePicks(value);
  const qtyOf = (v: string) => picks.find((p) => p.v === v)?.q ?? 0;
  const total = pickTotal(picks);
  const min = minPicksFor(cfg, required);
  const short = min > 0 && total < min;
  const showThumbs = cfg.options.some((o) => !!o.imageUrl);

  function setQty(v: string, q: number) {
    const clamped = Math.max(0, Math.min(MAX_QTY_PER_PICK, q));
    const next = cfg.options
      .map((o) => ({ v: o.value, q: o.value === v ? clamped : qtyOf(o.value) }))
      .filter((p) => p.q > 0);
    onChange(encodePicks(next));
    onTouch();
  }

  return (
    <div className="flex flex-col gap-2" role="group" aria-label={label}>
      <ul className="flex flex-col gap-1.5">
        {cfg.options.map((o) => {
          const q = qtyOf(o.value);
          const active = q > 0;
          return (
            <li
              key={o.value}
              className="flex items-center gap-3"
              style={{
                minHeight: 60,
                padding: "8px 10px 8px 12px",
                borderRadius: 16,
                border: active ? `2px solid ${BRAND.blue}` : "2px solid #e5e7eb",
                backgroundColor: active ? `${BRAND.blue}0d` : "#ffffff",
              }}
            >
              {showThumbs ? <Thumb imageUrl={o.imageUrl} active={active} /> : null}
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="font-bold leading-tight" style={{ fontSize: 15, color: BRAND.ink }}>
                  {o.label}
                </span>
                {typeof o.price === "number" ? (
                  <span className="text-xs tabular-nums" style={{ color: "#6b7280" }}>
                    {formatMYR(o.price)} each
                  </span>
                ) : null}
              </span>
              <span className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={() => setQty(o.value, q - 1)}
                  disabled={q === 0}
                  aria-label={`Remove one ${o.label.trim()}`}
                  className="flex h-11 w-11 cursor-pointer items-center justify-center rounded-full transition-transform active:scale-95 disabled:cursor-not-allowed disabled:opacity-30"
                  style={{ border: `2px solid ${BRAND.ink}`, color: BRAND.ink }}
                >
                  <Minus size={16} aria-hidden="true" />
                </button>
                <span
                  className="w-7 text-center font-bold tabular-nums"
                  style={{ fontSize: 16, color: BRAND.ink }}
                  aria-live="polite"
                  aria-label={`${o.label.trim()}: ${q}`}
                >
                  {q}
                </span>
                <button
                  type="button"
                  onClick={() => setQty(o.value, q + 1)}
                  disabled={q >= MAX_QTY_PER_PICK}
                  aria-label={`Add one ${o.label.trim()}`}
                  className="flex h-11 w-11 cursor-pointer items-center justify-center rounded-full text-white transition-transform active:scale-95 disabled:cursor-not-allowed disabled:opacity-30"
                  style={{ backgroundColor: BRAND.ink }}
                >
                  <Plus size={16} aria-hidden="true" />
                </button>
              </span>
            </li>
          );
        })}
      </ul>
      <p
        id={`${fieldId}-picks-status`}
        className="px-1 text-sm font-semibold tabular-nums"
        style={{ color: short ? "#b45309" : BRAND.ink }}
        aria-live="polite"
      >
        {total} picked
        {short && min > 1 ? `, pick at least ${min}` : ""}
      </p>
    </div>
  );
}
