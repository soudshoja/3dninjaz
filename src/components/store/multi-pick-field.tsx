"use client";

/**
 * Multi-pick Select (2026-12-05), dropdown version.
 *
 * Same trigger, desktop dropdown and phone bottom sheet as the single-choice
 * VariantOptionPicker (same sizes, borders, shadows, thumbnails, price pill),
 * but each option row has a - / + quantity stepper and the list stays open
 * while the customer adjusts it. A footer shows the running total against the
 * minimum with a Done button. Rendered by ConfiguratorForm when the Select
 * field has `multiple: true`. Value in/out is the encoded picks string
 * (src/lib/multi-pick.ts).
 */
import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { ChevronDown, Minus, Plus, X } from "lucide-react";
import { Drawer as DrawerPrimitive } from "vaul";
import { BRAND } from "@/lib/brand";
import type { SelectFieldConfig } from "@/lib/config-fields";
import { OptionThumb } from "@/components/store/variant-option-picker";
import { formatMYR } from "@/lib/format";
import {
  MAX_QTY_PER_PICK,
  describePicks,
  encodePicks,
  minPicksFor,
  parsePicks,
  pickTotal,
} from "@/lib/multi-pick";

type Opt = SelectFieldConfig["options"][number];

/** - / + stepper. `size` 44 on phones (touch), 36 in the desktop dropdown. */
function Stepper({
  label,
  qty,
  size,
  onChange,
}: {
  label: string;
  qty: number;
  size: number;
  onChange: (q: number) => void;
}) {
  const name = label.trim();
  return (
    <span className="ml-auto flex shrink-0 items-center gap-1.5">
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onChange(qty - 1);
        }}
        disabled={qty === 0}
        aria-label={`Remove one ${name}`}
        className="flex cursor-pointer items-center justify-center rounded-full transition-transform duration-100 active:scale-90 disabled:cursor-not-allowed disabled:opacity-30 focus-visible:outline-2 focus-visible:outline-offset-2"
        style={{ width: size, height: size, border: `2px solid ${BRAND.ink}`, color: BRAND.ink, background: "#ffffff", outlineColor: BRAND.blue }}
      >
        <Minus size={size > 40 ? 18 : 15} strokeWidth={2.5} aria-hidden="true" />
      </button>
      <span
        className="text-center font-bold tabular-nums"
        style={{ minWidth: 22, fontSize: 15, color: qty > 0 ? BRAND.ink : "#9ca3af" }}
        aria-live="polite"
        aria-label={`${name}: ${qty}`}
      >
        {qty}
      </span>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onChange(qty + 1);
        }}
        disabled={qty >= MAX_QTY_PER_PICK}
        aria-label={`Add one ${name}`}
        className="flex cursor-pointer items-center justify-center rounded-full text-white transition-transform duration-100 active:scale-90 disabled:cursor-not-allowed disabled:opacity-30 focus-visible:outline-2 focus-visible:outline-offset-2"
        style={{ width: size, height: size, backgroundColor: BRAND.blue, boxShadow: `0 2px 0 ${BRAND.blueDark}`, outlineColor: BRAND.ink }}
      >
        <Plus size={size > 40 ? 18 : 15} strokeWidth={2.5} aria-hidden="true" />
      </button>
    </span>
  );
}

/** One option row: same look as the single-choice OptionRow, stepper on the right. */
function PickRow({
  opt,
  qty,
  showThumb,
  stepSize,
  onQty,
}: {
  opt: Opt;
  qty: number;
  showThumb: boolean;
  stepSize: number;
  onQty: (q: number) => void;
}) {
  const active = qty > 0;
  return (
    <li
      className="flex items-center gap-3"
      style={{
        minHeight: 56,
        padding: "8px 10px 8px 14px",
        borderRadius: 16,
        border: active ? `2px solid ${BRAND.blue}` : "2px solid transparent",
        backgroundColor: active ? `${BRAND.blue}0d` : "transparent",
        boxShadow: active ? `0 0 0 3px ${BRAND.blue}18` : "none",
        transition: "border-color 0.15s ease, background-color 0.15s ease",
      }}
    >
      {showThumb && <OptionThumb imageUrl={opt.imageUrl} isSelected={active} />}
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="font-bold leading-tight" style={{ fontSize: 15, color: BRAND.ink }}>
          {opt.label}
        </span>
        {typeof opt.price === "number" && opt.price > 0 ? (
          <span
            className="self-start rounded-full px-2.5 py-1 text-xs font-bold tabular-nums"
            style={{ backgroundColor: BRAND.green, color: BRAND.ink, boxShadow: `0 2px 0 ${BRAND.greenDark}` }}
          >
            {`+${formatMYR(opt.price)}`}
          </span>
        ) : null}
      </span>
      <Stepper label={opt.label} qty={qty} size={stepSize} onChange={onQty} />
    </li>
  );
}

/** Running total + Done, at the bottom of the dropdown / sheet. */
function Footer({ total, min, onDone }: { total: number; min: number; onDone: () => void }) {
  const short = min > 0 && total < min;
  return (
    <div
      className="flex shrink-0 items-center justify-between gap-3 px-4 py-3"
      style={{ borderTop: `1.5px solid ${BRAND.ink}10`, background: "#ffffff" }}
    >
      <span className="text-sm font-bold tabular-nums" style={{ color: short ? "#b45309" : BRAND.ink }}>
        {total} picked
        {short && min > 1 ? (
          <span className="font-semibold" style={{ color: "#b45309" }}>{` · pick at least ${min}`}</span>
        ) : null}
      </span>
      <button
        type="button"
        onClick={onDone}
        className="cursor-pointer rounded-full px-5 font-bold text-white transition-transform duration-100 active:translate-y-px focus-visible:outline-2 focus-visible:outline-offset-2"
        style={{ minHeight: 44, fontSize: 15, backgroundColor: BRAND.ink, boxShadow: `0 3px 0 ${BRAND.blue}`, outlineColor: BRAND.blue }}
      >
        Done
      </button>
    </div>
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
  const uid = useId();
  const panelId = `mpf-${uid}`;
  const [open, setOpen] = useState(false);
  const [isMobile, setIsMobile] = useState(false);
  const anchorRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const picks = parsePicks(value);
  const qtyOf = (v: string) => picks.find((p) => p.v === v)?.q ?? 0;
  const total = pickTotal(picks);
  const min = minPicksFor(cfg, required);
  const short = min > 0 && total < min;
  const showThumb = cfg.options.some((o) => !!o.imageUrl);
  const summary = describePicks(picks, cfg);
  const firstPicked = cfg.options.find((o) => qtyOf(o.value) > 0);

  // Same breakpoint as VariantOptionPicker.
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 767px)");
    const check = () => setIsMobile(mq.matches);
    check();
    mq.addEventListener("change", check);
    return () => mq.removeEventListener("change", check);
  }, []);

  const close = useCallback(() => {
    setOpen(false);
    if (!isMobile) requestAnimationFrame(() => triggerRef.current?.focus());
  }, [isMobile]);

  // Desktop: close on outside click.
  useEffect(() => {
    if (!open || isMobile) return;
    function onDown(e: MouseEvent) {
      if (anchorRef.current && !anchorRef.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open, isMobile]);

  function setQty(v: string, q: number) {
    const clamped = Math.max(0, Math.min(MAX_QTY_PER_PICK, q));
    const next = cfg.options
      .map((o) => ({ v: o.value, q: o.value === v ? clamped : qtyOf(o.value) }))
      .filter((p) => p.q > 0);
    onChange(encodePicks(next));
    onTouch();
  }

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === "Escape" && open) {
      e.preventDefault();
      close();
    }
  }

  const rows = (stepSize: number) =>
    cfg.options.map((o) => (
      <PickRow
        key={o.value}
        opt={o}
        qty={qtyOf(o.value)}
        showThumb={showThumb}
        stepSize={stepSize}
        onQty={(q) => setQty(o.value, q)}
      />
    ));

  return (
    <div className="flex flex-col gap-1.5">
      <div ref={anchorRef} className="relative" onKeyDown={onKeyDown}>
        {/* Trigger: identical box to the single-choice picker */}
        <button
          ref={triggerRef}
          type="button"
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-controls={isMobile ? undefined : panelId}
          aria-describedby={`${fieldId}-picks-status`}
          onClick={() => (open ? close() : setOpen(true))}
          className="flex w-full cursor-pointer items-center gap-3 transition-all duration-150 focus-visible:outline-none"
          style={{
            minHeight: 56,
            padding: "10px 14px",
            borderRadius: 16,
            background: "#ffffff",
            border: open || total > 0 ? `2.5px solid ${BRAND.blue}` : "2.5px solid #d1d5db",
            boxShadow: open
              ? `0 0 0 3px ${BRAND.blue}22, 0 4px 0 ${BRAND.blueDark}30`
              : total > 0
                ? `0 0 0 3px ${BRAND.blue}12, 0 4px 0 ${BRAND.blueDark}20`
                : "0 2px 0 #d1d5db40",
            transition: "border-color 0.15s ease, box-shadow 0.15s ease",
          }}
        >
          {total > 0 ? (
            <>
              {showThumb && firstPicked ? <OptionThumb imageUrl={firstPicked.imageUrl} isSelected={false} /> : null}
              <span className="flex min-w-0 flex-1 flex-col text-left">
                <span className="truncate font-bold leading-tight" style={{ fontSize: 15, color: BRAND.ink }}>
                  {summary}
                </span>
              </span>
              <span
                className="ml-auto shrink-0 rounded-full px-2.5 py-1 text-xs font-bold tabular-nums"
                style={{ backgroundColor: BRAND.blue, color: "#ffffff", boxShadow: `0 2px 0 ${BRAND.blueDark}` }}
              >
                {total}
              </span>
            </>
          ) : (
            <span className="flex-1 text-left" style={{ fontSize: 15, color: "#9ca3af" }}>
              {`Select ${label.toLowerCase()}…`}
            </span>
          )}
          <ChevronDown
            size={18}
            strokeWidth={2.5}
            className="shrink-0 transition-transform duration-150"
            style={{ color: "#6b7280", transform: open ? "rotate(180deg)" : "rotate(0deg)" }}
            aria-hidden="true"
          />
        </button>

        {/* Desktop: dropdown under the trigger (same shell as the single picker) */}
        {open && !isMobile && (
          <div
            id={panelId}
            role="dialog"
            aria-label={`Choose ${label}`}
            className="flex flex-col"
            style={{
              position: "absolute",
              top: "calc(100% + 6px)",
              left: 0,
              right: 0,
              zIndex: 9999,
              borderRadius: 20,
              background: "#ffffff",
              border: `2px solid ${BRAND.ink}12`,
              boxShadow: `0 8px 0 ${BRAND.ink}10, 0 20px 48px ${BRAND.ink}18`,
              overflow: "hidden",
              animation: "vop-open 0.15s ease both",
            }}
          >
            <style>{`
              @keyframes vop-open {
                from { opacity: 0; transform: translateY(-6px) scale(0.98); }
                to   { opacity: 1; transform: translateY(0)    scale(1);    }
              }
              @media (prefers-reduced-motion: reduce) { [id="${panelId}"] { animation: none !important; } }
            `}</style>
            <ul className="flex max-h-[320px] flex-col gap-1 overflow-y-auto px-2 py-2">{rows(36)}</ul>
            <Footer total={total} min={min} onDone={close} />
          </div>
        )}

        {/* Phone: bottom sheet (same shell as the single picker) */}
        {isMobile && (
          <DrawerPrimitive.Root
            open={open}
            onOpenChange={(o) => {
              if (!o) close();
            }}
            direction="bottom"
            shouldScaleBackground={false}
          >
            <DrawerPrimitive.Portal>
              <DrawerPrimitive.Overlay className="fixed inset-0 z-[9998] bg-black/40" style={{ backdropFilter: "blur(2px)" }} />
              <DrawerPrimitive.Content
                className="fixed bottom-0 left-0 right-0 z-[9999] flex flex-col"
                style={{
                  backgroundColor: BRAND.cream,
                  borderTopLeftRadius: 24,
                  borderTopRightRadius: 24,
                  boxShadow: `0 -8px 40px ${BRAND.ink}20`,
                  maxHeight: "85vh",
                }}
              >
                <div className="mx-auto mb-1 mt-3 h-1.5 w-12 shrink-0 rounded-full bg-black/20" />
                <div className="flex shrink-0 items-center justify-between px-5 py-3" style={{ borderBottom: `1.5px solid ${BRAND.ink}10` }}>
                  <DrawerPrimitive.Title
                    className="font-bold uppercase tracking-wide"
                    style={{ fontFamily: "var(--font-heading)", fontSize: 16, color: BRAND.ink }}
                  >
                    {`Choose ${label}`}
                  </DrawerPrimitive.Title>
                  <DrawerPrimitive.Close asChild>
                    <button
                      type="button"
                      onClick={close}
                      className="flex cursor-pointer items-center justify-center transition-opacity hover:opacity-70"
                      style={{ width: 32, height: 32, borderRadius: "50%", background: `${BRAND.ink}10`, border: "none", color: BRAND.ink }}
                      aria-label="Close"
                    >
                      <X size={16} strokeWidth={2.5} aria-hidden="true" />
                    </button>
                  </DrawerPrimitive.Close>
                </div>
                <DrawerPrimitive.Description className="sr-only">
                  Use plus and minus to choose how many of each.
                </DrawerPrimitive.Description>
                <ul className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto px-3 py-2">{rows(44)}</ul>
                <div style={{ paddingBottom: "env(safe-area-inset-bottom, 0px)", background: "#ffffff" }}>
                  <Footer total={total} min={min} onDone={close} />
                </div>
              </DrawerPrimitive.Content>
            </DrawerPrimitive.Portal>
          </DrawerPrimitive.Root>
        )}
      </div>

      {/* Status under the box, like the field's help text */}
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
