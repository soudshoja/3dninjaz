"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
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
    if (!d) { d = { day: key, total: 0, sales: 0 }; r.days.push(d); }
    add(d);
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

/** One sale as a line. Tapping it opens what was sold right under it. */
function SaleRow({ s, withDate, waiting, open, onToggle }: { s: CounterReport["sales"][number]; withDate: boolean; waiting: boolean; open: boolean; onToggle: () => void }) {
  const lines = s.lines ?? [];
  return (
    <li className={open ? "open" : undefined}>
      <button type="button" className="rs-b" aria-expanded={open} aria-controls={`rs-${s.id}`} onClick={onToggle}>
        <span className="rs-t"><b>{withDate ? `${dateMY(s.at)}, ` : ""}{timeMY(s.at)}</b><small>{s.method ? MNAME[s.method] ?? s.method : "?"} · {s.items} {s.items === 1 ? "item" : "items"}</small></span>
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
    if (!base.days.some((d) => d.day === today)) base.days.push({ day: today, total: 0, sales: 0 });
    if (day !== "all" && !base.days.some((d) => d.day === day)) base.days.push({ day, total: 0, sales: 0 });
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
    <button key={id} type="button" className={`rp-ev${cls}`} aria-pressed={event === id} onClick={() => setEvent(id)}>
      <b>{name}</b><strong>{money(t.total)}</strong><small>{note}</small><small>{loading ? "" : `${t.sales} ${t.sales === 1 ? "sale" : "sales"}`}</small>
    </button>
  );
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
          <button type="button" className="daychip" aria-pressed={day === "all"} onClick={() => setDay("all")}><b>All days</b><small>{money(allDays)}</small></button>
          {chips.map((d) => <button key={d.day} type="button" className="daychip" aria-pressed={day === d.day} onClick={() => setDay(d.day)}><b>{dayLabel(d.day, today)}</b><small>{money(d.total)}</small></button>)}
        </div>
        <label className="daypick"><span>Pick a date</span><input type="date" value={day === "all" ? "" : day} max={today} min={dayKeyMY(Date.now() - 89 * DAY)} onChange={(e) => setDay(e.target.value || "all")} /></label>
      </div>
      {state === "offline" && <p className="daynote" role="status">No connection. This shows only the sales made on this device.</p>}
      {state === "error" && <p className="daynote" role="alert">{msg}</p>}
      <div className="rp-g" aria-busy={loading}>
        <div className="rp-c">
          <section className="rp-box o1">
            <h2>Sales by event</h2>
            {row("all", "All events", "Every event together", r.all, " all")}
            {evRows.map((e) => row(e.id, e.name, e.closedAt ? dateMY(e.startedAt) : `Open since ${dateMY(e.startedAt)}`, e))}
            {row("shop", "Shop counter", "Sold with no event open", r.shop)}
          </section>
          <section className="rp-box o4">
            <h2>Sales</h2>
            {r.sales.length === 0 ? <p>{loading ? "Loading..." : "No sales here yet."}</p> : (
              <ul className="rs">
                {r.sales.map((s) => <SaleRow key={s.id} s={s} withDate={day === "all"} waiting={waiting.has(s.id)} open={openSale === s.id} onToggle={() => setOpenSale((o) => (o === s.id ? null : s.id))} />)}
              </ul>
            )}
            {r.count > r.sales.length && <p>Showing the latest {r.sales.length} of {r.count} sales. The totals count all of them.</p>}
          </section>
        </div>
        <div className="rp-c">
          <section className="rp-box o2">
            <div className="rp-h"><h2>{title}<small>{day === "all" ? "All days" : dayLabel(day, today)}</small></h2><strong>{money(r.total)}</strong></div>
            {day === "all" && <div className="rp-today"><span>Today</span><b>{money(r.days.find((d) => d.day === today)?.total ?? 0)}</b></div>}
            <div className="rp-pay">
              {(["tng", "cash", "bank_transfer"] as const).map((m) => <div key={m}><small>{MNAME[m]}</small><b>{money(r.pay[m] ?? 0)}</b></div>)}
            </div>
          </section>
          <section className="rp-box o3">
            <h2>Items sold</h2>
            {r.items.length === 0 ? <p>{loading ? "Loading..." : "Nothing sold here yet."}</p> : (
              <ul className="rp-it">{r.items.map((i) => <li key={i.name}><b>{i.qty}</b><span>{i.name}</span><b>{rmBig(i.amount)}</b></li>)}
                {r.discount > 0 && <li><b /><span>Discounts given</span><b>−{rmBig(r.discount)}</b></li>}
              </ul>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
