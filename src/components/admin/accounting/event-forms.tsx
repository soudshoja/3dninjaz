"use client";

// Forms for POS events in Accounting: set one up, rename it, end or reopen it,
// enter a cost, remove a cost, and save product costs onto its sales.

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { BRAND } from "@/lib/brand";
import {
  ACCOUNT_KEYS,
  ACCOUNT_LABELS,
  EXPENSE_CATEGORIES,
  EXPENSE_CATEGORY_LABELS,
} from "@/lib/accounting-types";
import {
  createPosEvent,
  createPosEventCost,
  deletePosEventCost,
  savePosEventProductCosts,
  setPosEventClosed,
  updatePosEvent,
} from "@/actions/admin-pos-events";
import { ErrorBanner, Field, border, inputCls, selectCls } from "./form-bits";

const primaryBtn = "rounded-full px-6 py-3 font-bold text-white min-h-[48px] disabled:opacity-50";
const ghostBtn = "rounded-full px-5 py-2 text-sm font-semibold border-2 min-h-[44px] disabled:opacity-50";

export function NewEventForm({ today }: { today: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      className="grid gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,2fr)_minmax(0,1fr)_auto] sm:items-end"
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        setError(null);
        start(async () => {
          const r = await createPosEvent(fd);
          if (r.ok && r.id) router.push(`/admin/accounting/events/${r.id}`);
          else if (!r.ok) setError(r.error);
        });
      }}
    >
      <Field id="ev-name" label="Event name">
        <input id="ev-name" name="name" required maxLength={80} autoComplete="off" className={inputCls} style={border} />
      </Field>
      <Field id="ev-place" label="Place (optional)">
        <input id="ev-place" name="place" maxLength={120} autoComplete="off" className={inputCls} style={border} />
      </Field>
      <Field id="ev-date" label="Start date">
        <input id="ev-date" name="date" type="date" defaultValue={today} className={inputCls} style={border} />
      </Field>
      <button type="submit" disabled={pending} className={primaryBtn} style={{ backgroundColor: BRAND.ink }}>
        {pending ? "Adding..." : "Add event"}
      </button>
      <div className="sm:col-span-4">
        <ErrorBanner error={error} />
      </div>
    </form>
  );
}

export function EventDetailsForm({ id, name, place, closed }: { id: string; name: string; place: string | null; closed: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  return (
    <div className="grid gap-3">
      <form
        className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-end"
        onSubmit={(e) => {
          e.preventDefault();
          const fd = new FormData(e.currentTarget);
          setError(null);
          setSaved(false);
          start(async () => {
            const r = await updatePosEvent(id, fd);
            if (r.ok) {
              setSaved(true);
              router.refresh();
            } else setError(r.error);
          });
        }}
      >
        <Field id="ed-name" label="Event name">
          <input id="ed-name" name="name" required maxLength={80} defaultValue={name} autoComplete="off" className={inputCls} style={border} />
        </Field>
        <Field id="ed-place" label="Place (optional)">
          <input id="ed-place" name="place" maxLength={120} defaultValue={place ?? ""} autoComplete="off" className={inputCls} style={border} />
        </Field>
        <button type="submit" disabled={pending} className={ghostBtn} style={{ borderColor: `${BRAND.ink}33`, color: BRAND.ink }}>
          {pending ? "Saving..." : "Save name"}
        </button>
      </form>
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          disabled={pending}
          className={ghostBtn}
          style={{ borderColor: `${BRAND.ink}33`, color: BRAND.ink }}
          onClick={() => {
            setError(null);
            start(async () => {
              const r = await setPosEventClosed(id, !closed);
              if (r.ok) router.refresh();
              else setError(r.error);
            });
          }}
        >
          {closed ? "Open the event again" : "End the event"}
        </button>
        <span className="text-sm text-slate-600" aria-live="polite">
          {saved ? "Saved." : closed ? "Ended. The till no longer offers it." : "Open. The till can sell under it."}
        </span>
      </div>
      <ErrorBanner error={error} />
    </div>
  );
}

export function EventCostForm({ eventId, today }: { eventId: string; today: string }) {
  const router = useRouter();
  const ref = useRef<HTMLFormElement>(null);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      ref={ref}
      className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto] lg:items-end"
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        setError(null);
        start(async () => {
          const r = await createPosEventCost(eventId, fd);
          if (r.ok) {
            ref.current?.reset();
            router.refresh();
          } else setError(r.error);
        });
      }}
    >
      <Field id="ec-note" label="What was it for?">
        <input id="ec-note" name="note" required maxLength={500} autoComplete="off" className={inputCls} style={border} />
      </Field>
      <Field id="ec-amount" label="Amount (RM)">
        <input id="ec-amount" name="amount" required inputMode="decimal" pattern="\d{1,7}(\.\d{1,2})?" autoComplete="off" className={inputCls} style={border} />
      </Field>
      <Field id="ec-date" label="Date">
        <input id="ec-date" name="date" type="date" required defaultValue={today} className={inputCls} style={border} />
      </Field>
      <Field id="ec-category" label="Category">
        <select id="ec-category" name="category" defaultValue="other" className={selectCls} style={border}>
          {EXPENSE_CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {EXPENSE_CATEGORY_LABELS[c]}
            </option>
          ))}
        </select>
      </Field>
      <Field id="ec-paid" label="Paid from">
        <select id="ec-paid" name="paidFrom" defaultValue="cash" className={selectCls} style={border}>
          {ACCOUNT_KEYS.map((a) => (
            <option key={a} value={a}>
              {ACCOUNT_LABELS[a]}
            </option>
          ))}
        </select>
      </Field>
      <button type="submit" disabled={pending} className={primaryBtn} style={{ backgroundColor: BRAND.ink }}>
        {pending ? "Adding..." : "Add cost"}
      </button>
      <div className="sm:col-span-2 lg:col-span-6">
        <ErrorBanner error={error} />
      </div>
    </form>
  );
}

export function RemoveCostButton({ id, label }: { id: string; label: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <span className="inline-flex flex-col items-end gap-1">
      <button
        type="button"
        disabled={pending}
        aria-label={`Remove cost: ${label}`}
        className={ghostBtn}
        style={{ borderColor: "#dc262633", color: "#dc2626" }}
        onClick={() => {
          if (!window.confirm(`Remove "${label}" from this event? It is also removed from Expenses.`)) return;
          setError(null);
          start(async () => {
            const r = await deletePosEventCost(id);
            if (r.ok) router.refresh();
            else setError(r.error);
          });
        }}
      >
        {pending ? "Removing..." : "Remove"}
      </button>
      {error ? <span className="text-xs" style={{ color: "#dc2626" }}>{error}</span> : null}
    </span>
  );
}

export function SaveProductCostsButton({ id, lines }: { id: string; lines: number }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <span className="inline-flex flex-wrap items-center gap-3">
      <button
        type="button"
        disabled={pending}
        className={ghostBtn}
        style={{ borderColor: `${BRAND.ink}33`, color: BRAND.ink }}
        onClick={() => {
          setMsg(null);
          start(async () => {
            const r = await savePosEventProductCosts(id);
            setMsg(r.ok ? `Saved the cost on ${r.filled} ${r.filled === 1 ? "line" : "lines"}.` : r.error);
            if (r.ok) router.refresh();
          });
        }}
      >
        {pending ? "Saving..." : `Save product cost on ${lines} sale ${lines === 1 ? "line" : "lines"}`}
      </button>
      {msg ? <span className="text-sm text-slate-600" role="status">{msg}</span> : null}
    </span>
  );
}

/** Copy every collected number, one per line, ready to paste into a broadcast list. */
export function CopyNumbersButton({ numbers }: { numbers: string[] }) {
  const [state, setState] = useState<"idle" | "done" | "failed">("idle");
  return (
    <button
      type="button"
      className="min-h-[44px] rounded-xl border px-4 text-sm font-bold"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(numbers.join("\n"));
          setState("done");
        } catch {
          setState("failed");
        }
      }}
    >
      {state === "done" ? `Copied ${numbers.length}` : state === "failed" ? "Could not copy" : `Copy all ${numbers.length}`}
    </button>
  );
}
