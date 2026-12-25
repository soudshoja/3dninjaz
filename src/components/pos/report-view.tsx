"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Banknote, ChevronDown, Landmark, QrCode } from "lucide-react";
import { phoneEnd, type CounterReport } from "@/lib/pos-counter-types";
import type { EventRow, StoredSale } from "./queue";
import { dateMY, dayKeyMY, lineTotal, MNAME, orderNo, rm, rmBig, timeMY, weekdayMY } from "./shared";

const DAY = 86400000;
const noon = (day: string) => Date.parse(`${day}T04:00:00Z`);
function dayLabel(day: string, today: string): string {
  if (day === today) return "Today";
  if (dayKeyMY(noon(day) + DAY) === today) return "Yesterday";
  return weekdayMY(noon(day));
}

/** Count a sale that only this device knows about into a report. */
function addSale(r: CounterReport, s: StoredSale) {
  const key = dayKeyMY(s.at);
  const ev = s.eventId ?? null;
  const dayHit = r.day === "all" || r.day === key;
  const eventHit = r.event === "all" ? ev !== null : r.event === "shop" ? ev === null : r.event === ev;
  const add = (t: { total: number; sales: number }) => { t.total += s.total; t.sales += 1; };
  if (dayHit) {
    if (ev) {
      add(r.all);
      let row = r.events.find((e) => e.id === ev);
      if (!row) { row = { id: ev, name: s.eventName ?? "Event", startedAt: new Date(s.eventStartedAt ?? s.at).toISOString(), closedAt: null, total: 0, sales: 0 }; r.events.unshift(row); }
      add(row);
    } else add(r.shop);
  }
  if (eventHit) {
    let d = r.days.find((x) => x.day === key);
    if (!d) { d = { day: key, total: 0, sales: 0, pay: {} }; r.days.push(d); }
    add(d); add((d.pay[s.method] ??= { total: 0, sales: 0 }));
  }
  if (!dayHit || !eventHit) return;
  r.total += s.total; r.count += 1; r.discount += s.discount?.off ?? 0;
  r.pay[s.method] = (r.pay[s.method] ?? 0) + s.total;
  for (const l of s.lines) {
    const name = l.label ? `${l.name} (${l.label})` : l.name;
    let it = r.items.find((x) => x.name === name);
    if (!it) { it = { name, qty: 0, amount: 0 }; r.items.push(it); }
    it.qty += l.qty; it.amount += lineTotal(l);
  }
  r.sales.push({ id: s.id, no: orderNo(s.id), total: s.total, method: s.method, items: s.lines.reduce((n, l) => n + l.qty, 0), at: new Date(s.at).toISOString(), event: s.eventName ?? null,
    lines: s.lines.map((l) => ({ name: l.label ? `${l.name} (${l.label})` : l.name, qty: l.qty, amount: lineTotal(l) })).sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name)),
    discount: s.discount?.off ?? 0, discountLabel: s.discount?.kind === "pct" ? `${s.discount.value}%` : null, phoneEnd: phoneEnd(s.phone) });
}

const plural = (n: number) => `${n} ${n === 1 ? "sale" : "sales"}`;
const methodName = (m: string) => MNAME[m] ?? "Other";
const PAY_ICON: Record<string, typeof Banknote> = { cash: Banknote, tng: QrCode };
/** Rows shown before "Show more", so a busy day never fills the page. A phone lists half as many sales. */
const FIRST = 10;

/** A phone-width till: events move into a tab. */
const NARROW = "(max-width: 719px)";
function useNarrow(): boolean {
  return useSyncExternalStore((cb) => { const m = window.matchMedia(NARROW); m.addEventListener("change", cb); return () => m.removeEventListener("change", cb); }, () => window.matchMedia(NARROW).matches, () => false);
}

/** One sale as a line. Tapping it opens what was sold right under it. */
function SaleRow({ s, waiting, open, onToggle }: { s: CounterReport["sales"][number]; waiting: boolean; open: boolean; onToggle: () => void }) {
  const lines = s.lines ?? [];
  return (
    <li className={open ? "open" : undefined}>
      <button type="button" className="rs-b" aria-expanded={open} aria-controls={`rs-${s.id}`} onClick={onToggle}>
        <b>{timeMY(s.at)}</b><small>{methodName(s.method ?? "other")} · {s.items} {s.items === 1 ? "item" : "items"}</small>
        <strong>{rm(s.total)}</strong>
        <ChevronDown aria-hidden />
      </button>
      {waiting && <span className="tag q">waiting to sync</span>}
      {open && (
        <div className="rs-d" id={`rs-${s.id}`}>
          <ul>
            {lines.map((l, i) => <li key={i}><b>{l.qty}</b><span>{l.name}</span><b>{l.amount.toFixed(2)}</b></li>)}
            {s.discount > 0 && <li className="off"><b /><span>Discount{s.discountLabel ? ` ${s.discountLabel}` : ""}</span><b>−{s.discount.toFixed(2)}</b></li>}
          </ul>
          <p>{s.no}{` · ${s.event ?? "Shop counter"}`}{s.phoneEnd ? ` · Phone ending ${s.phoneEnd}` : ""}</p>
        </div>
      )}
    </li>
  );
}

/** Sales by event and by day on one page: tap an event, a day, or both. */
export function ReportView({ sales, events, eventId, online, syncedCount, onLogin, onRetry, onDiscard }: { sales: StoredSale[]; events: EventRow[]; eventId: string | null; online: boolean; syncedCount: number; onLogin: () => void; onRetry: (s: StoredSale) => void; onDiscard: (s: StoredSale) => void }) {
  const today = dayKeyMY(Date.now());
  const [event, setEvent] = useState<string>(eventId ?? "all");
  const [day, setDay] = useState<string>("all");
  const [store, setStore] = useState<CounterReport | null>(null);
  const [state, setState] = useState<"loading" | "ok" | "offline" | "error">("loading");
  const [msg, setMsg] = useState("");
  const [openSale, setOpenSale] = useState<string | null>(null);
  const [method, setMethod] = useState<string | null>(null);
  const [tabPick, setTab] = useState<"sales" | "items" | "events">("sales");
  // Which day is unfolded under "All days". undefined: the newest one with sales.
  const [openDay, setOpenDay] = useState<string | null | undefined>(undefined);
  const [more, setMore] = useState(false);
  const narrow = useNarrow();
  const tab = tabPick === "events" && !narrow ? "sales" : tabPick;
  // A new choice starts from a short list again.
  const fresh = () => { setOpenDay(undefined); setMore(false); setOpenSale(null); };
  const pickDay = (d: string) => { setDay(d); fresh(); };
  const pickEvent = (id: string) => { setEvent(id); fresh(); if (narrow) setTab("sales"); };
  const loginRef = useRef(onLogin);
  loginRef.current = onLogin;
  useEffect(() => {
    let dead = false;
    setState("loading");
    void (async () => {
      try {
        const r = await fetch(`/api/pos/report?event=${event}&day=${day}`, { cache: "no-store", credentials: "same-origin" });
        if (dead) return;
        if (r.status === 401) { loginRef.current(); return; }
        const j = (await r.json()) as { ok: boolean; report?: CounterReport; error?: string };
        if (dead) return;
        if (j.ok && j.report) { setStore(j.report); setState("ok"); } else { setMsg(j.error ?? "Could not load the report."); setState("error"); }
      } catch { if (!dead) setState("offline"); }
    })();
    return () => { dead = true; };
  }, [event, day, syncedCount, online]);

  const hit = store && store.event === event && store.day === day ? store : null;
  const r = useMemo(() => {
    // The store's answer plus sales still waiting here. With no answer: everything this device has.
    const base: CounterReport = hit ? structuredClone(hit) : {
      event, day, all: { total: 0, sales: 0 }, shop: { total: 0, sales: 0 }, days: [], total: 0, count: 0, pay: {}, items: [], discount: 0, sales: [],
      events: events.map((e) => ({ id: e.id, name: e.name, startedAt: e.startedAt, closedAt: e.closedAt, total: 0, sales: 0 })),
    };
    const seen = new Set(base.sales.map((x) => x.id));
    for (const s of sales) if (!seen.has(s.id) && (hit ? s.status === "queued" : s.status !== "failed")) addSale(base, s);
    if (!base.days.some((d) => d.day === today)) base.days.push({ day: today, total: 0, sales: 0, pay: {} });
    if (day !== "all" && !base.days.some((d) => d.day === day)) base.days.push({ day, total: 0, sales: 0, pay: {} });
    base.days.sort((a, b) => b.day.localeCompare(a.day));
    base.items.sort((a, b) => b.amount - a.amount);
    base.sales.sort((a, b) => b.at.localeCompare(a.at));
    return base;
  }, [hit, sales, events, event, day, today]);

  const loading = !hit && state === "loading";
  const money = (n: number) => (loading ? "..." : rmBig(n));
  const allDays = r.days.reduce((n, d) => n + d.total, 0);
  const chips = r.days.filter((d, i) => i < 10 || d.day === day);
  const evRows = r.events.filter((e) => e.sales > 0 || !e.closedAt || e.id === event);
  const bad = sales.filter((s) => s.status === "failed");
  const waiting = new Set(sales.filter((s) => s.status === "queued").map((s) => s.id));
  const title = event === "all" ? "All events" : event === "shop" ? "Shop counter" : r.events.find((e) => e.id === event)?.name ?? "Event";
  const row = (id: string, name: string, note: string, t: { total: number; sales: number }, cls = "") => (
    <button key={id} type="button" className={`rp-ev${cls}`} aria-pressed={event === id} onClick={() => pickEvent(id)}>
      <b>{name}</b><strong>{money(t.total)}</strong><small>{note}</small><small>{loading ? "" : plural(t.sales)}</small>
    </button>
  );
  // Takings by payment type for what is on screen. Cash and Touch 'n Go always show, even at zero.
  const pay = new Map<string, { total: number; sales: number }>([["cash", { total: 0, sales: 0 }], ["tng", { total: 0, sales: 0 }]]);
  for (const d of r.days) {
    if (day !== "all" && d.day !== day) continue;
    for (const [m, t] of Object.entries(d.pay)) { const p = pay.get(m) ?? { total: 0, sales: 0 }; pay.set(m, { total: p.total + t.total, sales: p.sales + t.sales }); }
  }
  // Sales by day, each with its own total. The store lists the latest sales only, so an old day can have fewer rows than sales.
  const groups = r.days.filter((d) => day === "all" || d.day === day)
    .map((d) => ({ day: d.day, pay: d.pay, sum: method ? d.pay[method] ?? { total: 0, sales: 0 } : d, rows: r.sales.filter((s) => dayKeyMY(s.at) === d.day && (!method || (s.method ?? "other") === method)) }))
    .filter((g) => g.sum.sales > 0);
  const opened = day !== "all" ? day : openDay === undefined ? groups[0]?.day ?? null : openDay;
  const first = narrow ? FIRST / 2 : FIRST;
  const showMore = (n: number, shown: number) => n > shown && !more && <button type="button" className="rp-more" onClick={() => setMore(true)}>Show {n - shown} more</button>;
  const saleRows = (g: (typeof groups)[number]) => (
    <>
      <ul className="rs">
        {(more ? g.rows : g.rows.slice(0, first)).map((s) => <SaleRow key={s.id} s={s} waiting={waiting.has(s.id)} open={openSale === s.id} onToggle={() => setOpenSale((o) => (o === s.id ? null : s.id))} />)}
      </ul>
      {showMore(g.rows.length, first)}
      {g.rows.length < g.sum.sales && (more || g.rows.length <= first) && (day === "all"
        ? <button type="button" className="rp-more" onClick={() => pickDay(g.day)}>Open {dayLabel(g.day, today)} to see all {g.sum.sales}</button>
        : <p>Showing the latest {g.rows.length} of {plural(g.sum.sales)}. The totals count all of them.</p>)}
    </>
  );
  const eventList = (
    <>
      {row("all", "All events", "Every event together", r.all, " all")}
      {evRows.map((e) => row(e.id, e.name, e.closedAt ? dateMY(e.startedAt) : `Open since ${dateMY(e.startedAt)}`, e))}
      {row("shop", "Shop counter", "Sold with no event open", r.shop)}
    </>
  );
  const TABS = [["sales", "Sales"], ["items", "Items sold"], ...(narrow ? [["events", "Events"]] : [])] as Array<["sales" | "items" | "events", string]>;
  return (
    <div className="rp">
      {bad.length > 0 && (
        <div className="card rp-bad">
          <h2>Needs attention</h2>
          <ul className="slist">
            {bad.map((s) => (
              <li key={s.id}>
                <div><strong>{orderNo(s.id)}</strong> <span className="tag bad">not saved</span></div><div className="a">{rm(s.total)}</div>
                <div className="m">{s.error}</div>
                <div style={{ justifySelf: "end", display: "flex", gap: 8 }}>
                  <button type="button" className="sm" onClick={() => onRetry(s)}>Try again</button>
                  <button type="button" className="sm" onClick={() => onDiscard(s)}>Discard</button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="days rp-days">
        <div className="daychips" role="group" aria-label="Choose a day">
          <button type="button" className="daychip" aria-pressed={day === "all"} onClick={() => pickDay("all")}><b>All days</b><small>{money(allDays)}</small></button>
          {chips.map((d) => <button key={d.day} type="button" className="daychip" aria-pressed={day === d.day} onClick={() => pickDay(d.day)}><b>{dayLabel(d.day, today)}</b><small>{money(d.total)}</small></button>)}
        </div>
        <label className="daypick"><span>Pick a date</span><input type="date" value={day === "all" ? "" : day} max={today} min={dayKeyMY(Date.now() - 89 * DAY)} onChange={(e) => pickDay(e.target.value || "all")} /></label>
      </div>
      {state === "offline" && <p className="daynote" role="status">No connection. This shows only the sales made on this device.</p>}
      {state === "error" && <p className="daynote" role="alert">{msg}</p>}
      <div className="rp-g" aria-busy={loading}>
        <div className="rp-l">
          <section className="rp-box">
            <div className="rp-h"><h2>{title}<small>{day === "all" ? "All days" : dayLabel(day, today)}{loading ? "" : ` · ${plural(r.count)}`}</small></h2><strong>{money(r.total)}</strong></div>
            {day === "all" && <div className="rp-today"><span>Today</span><b>{money(r.days.find((d) => d.day === today)?.total ?? 0)}</b></div>}
            <div className="rp-pay" role="group" aria-label="Show sales by payment type">
              {[...pay].map(([m, t]) => {
                const Icon = PAY_ICON[m] ?? Landmark;
                return (
                  <button key={m} type="button" aria-pressed={method === m} onClick={() => { setMethod((x) => (x === m ? null : m)); setTab("sales"); fresh(); }}>
                    <small><Icon aria-hidden />{methodName(m)}</small><b>{money(t.total)}</b><small>{loading ? "" : plural(t.sales)}</small>
                  </button>
                );
              })}
            </div>
          </section>
          {!narrow && <section className="rp-box"><h2>Sales by event</h2>{eventList}</section>}
        </div>
        <section className="rp-box rp-p">
          <div className="rp-tabs" role="group" aria-label="Choose what to list">
            {TABS.map(([id, label]) => <button key={id} type="button" aria-pressed={tab === id} onClick={() => { setTab(id); setMethod(null); setMore(false); }}>{label}</button>)}
          </div>
          <div className="rp-list">
            {tab === "sales" && method && <div className="rp-only"><span>{methodName(method)} only</span><button type="button" onClick={() => { setMethod(null); fresh(); }}>Show all</button></div>}
            {tab === "events" && eventList}
            {tab === "items" && (r.items.length === 0 ? <p>{loading ? "Loading..." : "Nothing sold here yet."}</p> : (
              <>
                <ul className="rp-it">{(more ? r.items : r.items.slice(0, FIRST)).map((i) => <li key={i.name}><b>{i.qty}</b><span>{i.name}</span><b>{rmBig(i.amount)}</b></li>)}</ul>
                {showMore(r.items.length, FIRST)}
                {r.discount > 0 && <ul className="rp-it"><li><b /><span>Discounts given</span><b>−{rmBig(r.discount)}</b></li></ul>}
              </>
            ))}
            {tab === "sales" && (groups.length === 0 ? <p>{loading ? "Loading..." : method ? `No ${methodName(method)} sales here.` : "No sales here yet."}</p>
              : day !== "all" ? saleRows(groups[0])
              : groups.map((g) => (
                <div key={g.day} className={`rp-day${opened === g.day ? " open" : ""}`}>
                  <button type="button" aria-expanded={opened === g.day} onClick={() => { setOpenDay(opened === g.day ? null : g.day); setMore(false); setOpenSale(null); }}>
                    <b>{dayLabel(g.day, today)}</b><strong>{rmBig(g.sum.total)}</strong><ChevronDown aria-hidden />
                    <small>{plural(g.sum.sales)}{method ? "" : Object.entries(g.pay).sort(([a], [b]) => a.localeCompare(b)).map(([m, t]) => ` · ${methodName(m)} ${t.total.toFixed(2)}`).join("")}</small>
                  </button>
                  {opened === g.day && saleRows(g)}
                </div>
              )))}
          </div>
        </section>
      </div>
    </div>
  );
}
