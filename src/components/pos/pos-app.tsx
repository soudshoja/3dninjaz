"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Banknote, Check, Delete, FileText, Landmark, LayoutGrid, MousePointerClick,
  Pause, Plus, QrCode, Send, Tag, Keyboard, X, History,
} from "lucide-react";
import { authClient } from "@/lib/auth-client";
import type { CounterProduct } from "@/lib/pos-counter-types";
import { allSales, deleteSale, getMeta, putSale, setMeta, type SaleLine, type StoredSale } from "./queue";

type Method = StoredSale["method"];
type CartLine = SaleLine & { k: string };
type TodayRow = { id: string; no: string; total: number; method: string | null; items: number; at: string };

const METHODS: { id: Method; label: string; sub: string; Icon: typeof QrCode }[] = [
  { id: "tng", label: "Touch 'n Go", sub: "Business QR", Icon: QrCode },
  { id: "cash", label: "Cash", sub: "Keypad and change", Icon: Banknote },
  { id: "bank_transfer", label: "Bank transfer", sub: "Maybank", Icon: Landmark },
];
const MNAME: Record<string, string> = { tng: "Touch 'n Go", cash: "Cash", bank_transfer: "Bank transfer" };
const CC = ["+60", "+65", "+673", "+62", "+61", "+44"];

const rm = (n: number) => "RM " + (Math.round(n * 100) / 100).toFixed(2);
const orderNo = (id: string) => "PN-" + id.replace(/-/g, "").slice(-8).toUpperCase();
const lineTotal = (l: SaleLine) => l.qty * l.unit;
const buzz = () => { try { navigator.vibrate?.(8); } catch { /* not supported */ } };
const timeMY = (ms: number | string) =>
  new Date(ms).toLocaleTimeString("en-MY", { timeZone: "Asia/Kuala_Lumpur", hour: "numeric", minute: "2-digit" });
const dayKeyMY = (ms: number | string) =>
  new Date(ms).toLocaleDateString("en-CA", { timeZone: "Asia/Kuala_Lumpur" });

function cartKey(l: SaleLine): string {
  if (l.kind === "tier") return `t|${l.productId}|${l.count}`;
  if (l.kind === "variant") return `v|${l.productId}|${l.variantId}`;
  return `c|${l.name}|${l.price}`;
}

export function PosApp() {
  const [auth, setAuth] = useState<"checking" | "login" | "ready">("checking");
  const [products, setProducts] = useState<CounterProduct[]>([]);
  const [online, setOnline] = useState(true);
  const [sales, setSales] = useState<StoredSale[]>([]);
  const [screen, setScreen] = useState<"counter" | "today">("counter");
  const [cat, setCat] = useState("All");
  const [query, setQuery] = useState("");
  const [cart, setCart] = useState<CartLine[]>([]);
  const [held, setHeld] = useState<CartLine[][]>([]);
  const [armed, setArmed] = useState(false);
  const [flash, setFlash] = useState<string | null>(null);
  const [sheet, setSheet] = useState<null | { kind: "ticket" } | { kind: "custom" } | { kind: "pay"; method: Method; cash: string } | { kind: "done"; id: string; phone: string; cc: string }>(null);
  const [today, setToday] = useState<TodayRow[]>([]);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [needsInstall, setNeedsInstall] = useState(false);
  const [tngQr, setTngQr] = useState<string | null>(null);
  const syncing = useRef(false);
  const salesRef = useRef<StoredSale[]>([]);
  salesRef.current = sales;

  const refreshSales = useCallback(async () => setSales(await allSales()), []);

  /* ---------- service worker + install hint ---------- */
  useEffect(() => {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/pos-sw.js", { scope: "/pos" }).catch(() => { /* works online without it */ });
    }
    const ua = navigator.userAgent;
    const ios = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    const standalone = (navigator as unknown as { standalone?: boolean }).standalone === true || matchMedia("(display-mode: standalone)").matches;
    let dismissed = false;
    try { dismissed = localStorage.getItem("pos-install-dismissed") === "1"; } catch { /* storage blocked */ }
    setNeedsInstall(ios && !standalone && !dismissed);
  }, []);

  /* ---------- catalog + auth ---------- */
  const loadCatalog = useCallback(async () => {
    try {
      const res = await fetch("/api/pos/catalog", { cache: "no-store", credentials: "same-origin" });
      if (res.status === 401) { setAuth("login"); return; }
      const j = (await res.json()) as { ok: boolean; products?: CounterProduct[]; error?: string };
      if (!j.ok || !j.products) throw new Error(j.error ?? "Could not load products.");
      setProducts(j.products);
      setLoadErr(null);
      setAuth("ready");
      void setMeta("catalog", j.products);
    } catch {
      const cached = await getMeta<CounterProduct[]>("catalog");
      if (cached && cached.length) { setProducts(cached); setAuth("ready"); }
      else { setLoadErr("Connect to the internet once to load the products."); setAuth("ready"); }
    }
  }, []);

  useEffect(() => {
    setOnline(navigator.onLine);
    void refreshSales();
    void loadCatalog();
    void getMeta<string>("tngQr").then((q) => { if (q) setTngQr(q); });
  }, [loadCatalog, refreshSales]);

  /* ---------- sync queue ---------- */
  const sync = useCallback(async () => {
    if (syncing.current || !navigator.onLine) return;
    syncing.current = true;
    try {
      for (const s of await allSales()) {
        let cur = s;
        if (cur.status === "queued") {
          let res: Response;
          try {
            res = await fetch("/api/pos/sale", {
              method: "POST", headers: { "Content-Type": "application/json" }, credentials: "same-origin",
              body: JSON.stringify({
                id: cur.id, method: cur.method,
                lines: cur.lines.map((l) => (l.kind === "tier" ? { kind: "tier", productId: l.productId, count: l.count, qty: l.qty }
                  : l.kind === "variant" ? { kind: "variant", productId: l.productId, variantId: l.variantId, qty: l.qty }
                  : { kind: "custom", name: l.name, price: l.price, qty: l.qty })),
              }),
            });
          } catch { break; } // no signal: keep everything queued
          if (res.status === 401) { setAuth("login"); break; }
          if (res.status >= 500) break; // server trouble: retry later
          const j = (await res.json().catch(() => ({ ok: false, error: "Bad reply" }))) as { ok: boolean; orderNumber?: string; error?: string };
          cur = j.ok ? { ...cur, status: "synced", orderNumber: j.orderNumber, error: undefined } : { ...cur, status: "failed", error: j.error ?? "Rejected" };
          await putSale(cur);
        }
        if (cur.status === "synced" && cur.receipt === "queued" && cur.phone) {
          try {
            const r = await fetch("/api/pos/receipt", {
              method: "POST", headers: { "Content-Type": "application/json" }, credentials: "same-origin",
              body: JSON.stringify({ orderId: cur.id, phone: cur.phone }),
            });
            if (r.status === 401) { setAuth("login"); break; }
            if (r.status >= 500) continue;
            const j = (await r.json().catch(() => ({ ok: false, error: "Bad reply" }))) as { ok: boolean; error?: string };
            cur = j.ok ? { ...cur, receipt: "sent", receiptError: undefined } : { ...cur, receipt: "failed", receiptError: j.error ?? "Could not send" };
            await putSale(cur);
          } catch { /* retry next round */ }
        }
      }
    } finally {
      syncing.current = false;
      await refreshSales();
    }
  }, [refreshSales]);

  useEffect(() => {
    if (auth !== "ready") return;
    const up = () => { setOnline(true); void sync(); void loadCatalog(); };
    const down = () => setOnline(false);
    window.addEventListener("online", up);
    window.addEventListener("offline", down);
    const vis = () => { if (document.visibilityState === "visible") void sync(); };
    document.addEventListener("visibilitychange", vis);
    const t = window.setInterval(() => void sync(), 20000);
    void sync();
    return () => { window.removeEventListener("online", up); window.removeEventListener("offline", down); document.removeEventListener("visibilitychange", vis); window.clearInterval(t); };
  }, [auth, sync, loadCatalog]);

  /* ---------- today ---------- */
  const loadToday = useCallback(async () => {
    try {
      const r = await fetch("/api/pos/today", { cache: "no-store", credentials: "same-origin" });
      if (r.status === 401) { setAuth("login"); return; }
      const j = (await r.json()) as { ok: boolean; sales?: TodayRow[] };
      if (j.ok && j.sales) setToday(j.sales);
    } catch { /* offline: local sales only */ }
  }, []);
  useEffect(() => { if (screen === "today" && auth === "ready") void loadToday(); }, [screen, auth, loadToday, sales]);

  const todayRows = useMemo(() => {
    const seen = new Set(today.map((t) => t.id));
    const dayNow = dayKeyMY(Date.now());
    const local: TodayRow[] = sales
      .filter((s) => !seen.has(s.id) && dayKeyMY(s.at) === dayNow && s.status !== "failed")
      .map((s) => ({ id: s.id, no: orderNo(s.id), total: s.total, method: s.method, items: s.lines.reduce((n, l) => n + l.qty, 0), at: new Date(s.at).toISOString() }));
    return [...today, ...local].sort((a, b) => b.at.localeCompare(a.at));
  }, [today, sales]);

  /* ---------- cart ---------- */
  const total = cart.reduce((n, l) => n + lineTotal(l), 0);
  const count = cart.reduce((n, l) => n + l.qty, 0);
  const qtyFor = (pid: string, key?: string) =>
    cart.filter((l) => ("productId" in l && l.productId === pid) && (key === undefined || (l.kind === "tier" ? String(l.count) === key : l.kind === "variant" ? l.variantId === key : false)))
      .reduce((n, l) => n + l.qty, 0);

  function addLine(line: SaleLine) {
    const k = cartKey(line);
    setCart((c) => {
      const hit = c.find((x) => x.k === k);
      return hit ? c.map((x) => (x.k === k ? { ...x, qty: Math.min(99, x.qty + 1) } : x)) : [...c, { ...line, k, qty: 1 }];
    });
    setFlash("productId" in line ? line.productId : "custom");
    window.setTimeout(() => setFlash(null), 350);
    buzz();
  }
  function addOption(p: CounterProduct, optKey: string) {
    const o = p.options.find((x) => x.key === optKey);
    if (!o) return;
    if (p.mode === "tier" || p.tierBased) addLine({ kind: "tier", productId: p.id, count: Number(o.key), qty: 1, name: p.name, label: o.label, unit: o.price });
    else addLine({ kind: "variant", productId: p.id, variantId: o.key, qty: 1, name: p.name, label: p.mode === "single" ? "" : o.label, unit: o.price });
  }
  function step(k: string, d: number) {
    setCart((c) => c.flatMap((l) => (l.k !== k ? [l] : l.qty + d <= 0 ? [] : [{ ...l, qty: Math.min(99, l.qty + d) }])));
    buzz();
  }

  /* ---------- create sale (written locally first) ---------- */
  async function completeSale(method: Method) {
    if (!cart.length) return;
    const sale: StoredSale = {
      id: crypto.randomUUID(), at: Date.now(), method,
      lines: cart.map(({ k: _k, ...l }) => l as SaleLine),
      total, status: "queued", receipt: "none",
    };
    await putSale(sale);
    setCart([]);
    await refreshSales();
    setSheet({ kind: "done", id: sale.id, phone: "", cc: "+60" });
    void sync();
  }

  async function sendReceipt(id: string, phone: string, cc: string) {
    const digits = phone.replace(/\D/g, "").replace(/^0/, "");
    const s = salesRef.current.find((x) => x.id === id);
    if (!s || digits.length < 8) return;
    await putSale({ ...s, phone: cc.replace("+", "") + digits, receipt: "queued", receiptError: undefined });
    await refreshSales();
    void sync();
  }

  /* ---------- derived ---------- */
  const cats = useMemo(() => ["All", ...Array.from(new Set(products.map((p) => p.category)))], [products]);
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return products.filter((p) => (cat === "All" || p.category === cat) && (!q || p.name.toLowerCase().includes(q)));
  }, [products, cat, query]);
  // A short till (the lunchbox + keyboard clickers) gets big cards instead of a catalog grid.
  const focus = products.length > 0 && products.length <= 4;
  const waiting = sales.filter((s) => s.status === "queued" || (s.status === "synced" && s.receipt === "queued")).length;
  const failed = sales.filter((s) => s.status === "failed").length;

  /* ---------- screens ---------- */
  if (auth === "checking") return <div className="pos-root"><div className="center"><p>Opening the till...</p></div></div>;
  if (auth === "login") return <div className="pos-root"><Login onDone={() => { setAuth("checking"); void loadCatalog(); }} queued={waiting} /></div>;

  const catIcon = (c: string) => (c === "All" ? LayoutGrid : /keyboard/i.test(c) ? Keyboard : /click/i.test(c) ? MousePointerClick : Tag);

  return (
    <div className="pos-root">
      <div className={`app${screen !== "counter" ? " other" : focus ? " focus" : ""}`}>
        <header className="top">
          <div className="brand">3D <b>Ninjaz</b><span> POS</span></div>
          <nav className="nav" aria-label="Screens">
            <button type="button" aria-selected={screen === "counter"} onClick={() => setScreen("counter")}>Counter</button>
            <a href="/admin/pos" target="_blank" rel="noreferrer">Delivery</a>
            <button type="button" aria-selected={screen === "today"} onClick={() => setScreen("today")}>Today</button>
          </nav>
          <div className="conn">
            {waiting || failed ? (
              <button type="button" className={`syncpill${failed ? " warn" : ""}`} onClick={() => void sync()}>
                {failed ? `${failed} need attention` : `${waiting} waiting to sync`}
              </button>
            ) : null}
            <i style={{ background: online ? undefined : "var(--amber)" }} /><span>{online ? "Connected to store" : "Offline: sales are saved"}</span>
            <button type="button" className="signout" onClick={async () => { await authClient.signOut(); setAuth("login"); }}>Sign out</button>
          </div>
        </header>

        {screen === "counter" && !focus && (
          <nav className="rail" aria-label="Categories">
            {cats.map((c) => {
              const I = catIcon(c);
              return (
                <button key={c} type="button" aria-pressed={cat === c} onClick={() => setCat(c)}><I aria-hidden />{c}</button>
              );
            })}
            <span className="sp" />
            <button type="button" onClick={() => setSheet({ kind: "custom" })}><Plus aria-hidden /><span>Custom item</span></button>
          </nav>
        )}

        <main className="main">
          {needsInstall && screen === "counter" && (
            <div className="banner">
              <span>Install it: tap the Share button in Safari, then Add to Home Screen.</span>
              <button type="button" onClick={() => { setNeedsInstall(false); try { localStorage.setItem("pos-install-dismissed", "1"); } catch { /* ignore */ } }}>Got it</button>
            </div>
          )}
          {loadErr && <div className="banner warn"><span>{loadErr}</span><button type="button" onClick={() => void loadCatalog()}>Try again</button></div>}
          {screen === "counter" && focus ? (
            <FocusView products={products} qtyFor={qtyFor} flash={flash} cart={cart} onAdd={addOption} onStep={step} onCustom={() => setSheet({ kind: "custom" })} />
          ) : screen === "counter" ? (
            <>
              <div className="tools"><input type="search" placeholder="Search products" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search products" autoComplete="off" /></div>
              <div className="tiles">
                {shown.map((p) => (
                  <Tile key={p.id} p={p} qty={qtyFor(p.id)} flash={flash === p.id} qtyOf={(k) => qtyFor(p.id, k)} onAdd={(k) => addOption(p, k)} />
                ))}
                {!shown.length && !loadErr && <div className="none">No product matches.</div>}
              </div>
            </>
          ) : (
            <TodayView rows={todayRows} sales={sales} onRetry={async (s) => { await putSale({ ...s, status: "queued", error: undefined }); await refreshSales(); void sync(); }} onDiscard={async (s) => { await deleteSale(s.id); await refreshSales(); }} />
          )}
        </main>

        {screen === "counter" && (
          <aside className="ticket" aria-label="Current sale">
            <Ticket cart={cart} total={total} count={count} held={held.length} armed={armed}
              onStep={step} onCharge={() => setSheet({ kind: "pay", method: "tng", cash: "" })}
              onHold={() => { setHeld((h) => [...h, cart]); setCart([]); }}
              onRecall={() => { const last = held[held.length - 1]; if (last) { setCart(last); setHeld((h) => h.slice(0, -1)); } }}
              onClear={() => { if (!armed) { setArmed(true); window.setTimeout(() => setArmed(false), 3000); } else { setArmed(false); setCart([]); } }} />
          </aside>
        )}
      </div>

      {screen === "counter" && (
        <div className="bbar">
          <div className="m"><small>{count} {count === 1 ? "item" : "items"}</small><strong>{rm(total)}</strong></div>
          <button type="button" className="charge" onClick={() => setSheet(count ? { kind: "pay", method: "tng", cash: "" } : { kind: "ticket" })}>{count ? "Charge" : "Review sale"}</button>
        </div>
      )}

      {sheet && (
        <div className="scrim" onClick={(e) => { if (e.target === e.currentTarget && sheet.kind !== "done") setSheet(null); }}>
          {sheet.kind === "custom" && <CustomSheet onClose={() => setSheet(null)} onAdd={(name, price) => { addLine({ kind: "custom", name, price, qty: 1, label: "", unit: price }); setSheet(null); }} />}
          {sheet.kind === "ticket" && (
            <div className="sheet" role="dialog" aria-modal="true" aria-label="Current sale" style={{ padding: 0, gap: 0, overflow: "hidden" }}>
              <div className="ticket" style={{ border: 0, maxHeight: "100%", display: "flex" }}>
                <Ticket cart={cart} total={total} count={count} held={held.length} armed={armed} onStep={step}
                  onCharge={() => setSheet({ kind: "pay", method: "tng", cash: "" })}
                  onHold={() => { setHeld((h) => [...h, cart]); setCart([]); }}
                  onRecall={() => { const last = held[held.length - 1]; if (last) { setCart(last); setHeld((h) => h.slice(0, -1)); } }}
                  onClear={() => { if (!armed) { setArmed(true); window.setTimeout(() => setArmed(false), 3000); } else { setArmed(false); setCart([]); } }} />
              </div>
            </div>
          )}
          {sheet.kind === "pay" && (
            <PaySheet total={total} method={sheet.method} cash={sheet.cash} qr={tngQr}
              onQr={(dataUrl) => { setTngQr(dataUrl); void setMeta("tngQr", dataUrl); }}
              setMethod={(m) => setSheet({ kind: "pay", method: m, cash: "" })}
              setCash={(c) => setSheet({ kind: "pay", method: "cash", cash: c })}
              onClose={() => setSheet(null)} onPaid={() => void completeSale(sheet.method)} />
          )}
          {sheet.kind === "done" && (() => {
            const s = sales.find((x) => x.id === sheet.id);
            if (!s) return null;
            return <DoneSheet sale={s} phone={sheet.phone} cc={sheet.cc}
              setPhone={(p) => setSheet({ ...sheet, phone: p })} setCc={(c) => setSheet({ ...sheet, cc: c })}
              onSend={() => void sendReceipt(sheet.id, sheet.phone, sheet.cc)} onNext={() => setSheet(null)} />;
          })()}
        </div>
      )}
    </div>
  );
}

/* ============================ pieces ============================ */

function FocusView({ products, qtyFor, flash, cart, onAdd, onStep, onCustom }: { products: CounterProduct[]; qtyFor: (pid: string, key?: string) => number; flash: string | null; cart: CartLine[]; onAdd: (p: CounterProduct, key: string) => void; onStep: (k: string, d: number) => void; onCustom: () => void }) {
  // Keyboard clickers first (the ones with a count to pick), then the single-price ones.
  const sorted = [...products].sort((a, b) => Number(a.mode === "single") - Number(b.mode === "single") || a.name.localeCompare(b.name));
  return (
    <div className="focus-list">
      {sorted.map((p) => {
        const n = qtyFor(p.id);
        const shape = /round/i.test(p.name) ? "Round" : /square/i.test(p.name) ? "Square" : null;
        const photo = p.image ? <img src={p.image} alt="" width={160} height={160} /> : <div className="ph" />;
        if (p.mode === "tier") {
          return (
            <section key={p.id} className={`fcard${n ? " has" : ""}${flash === p.id ? " flash" : ""}`}>
              {photo}
              <div className="fbody">
                <header><h2>{p.name}</h2>{shape && <span className="shape">{shape}</span>}{n ? <span className="fq">{n} in sale</span> : null}</header>
                <p className="fh">Tap how many keycaps. Tap again to add another.</p>
                <div className="fchips" role="group" aria-label={`${p.name}: keycap count`}>
                  {p.options.map((o) => {
                    const q = qtyFor(p.id, o.key);
                    return (
                      <button key={o.key} type="button" className={`fchip${q ? " on" : ""}`} onClick={() => onAdd(p, o.key)} aria-label={`${o.label}, ${rm(o.price)}`}>
                        {q ? <span className="d">{q}</span> : null}
                        <b>{o.key}</b><small>RM {Number.isInteger(o.price) ? o.price : o.price.toFixed(2)}</small>
                      </button>
                    );
                  })}
                </div>
              </div>
            </section>
          );
        }
        const o = p.options[0];
        const key = (p.tierBased ? "t" : "v") + "|" + p.id + "|" + o.key;
        const line = cart.find((l) => l.k === key);
        return (
          <section key={p.id} className={`fcard single${n ? " has" : ""}${flash === p.id ? " flash" : ""}`}>
            {photo}
            <div className="fbody">
              <header><h2>{p.name}</h2></header>
              <p className="fprice">{rm(o.price)}</p>
            </div>
            <div className="fadd">
              {line ? (
                <div className="fstep">
                  <button type="button" onClick={() => onStep(key, -1)} aria-label={`Remove one ${p.name}`}><span aria-hidden>−</span></button>
                  <output>{line.qty}</output>
                  <button type="button" className="pl" onClick={() => onAdd(p, o.key)} aria-label={`Add one ${p.name}`}><Plus aria-hidden /></button>
                </div>
              ) : (
                <button type="button" className="fbig" onClick={() => onAdd(p, o.key)}><Plus aria-hidden /> Add</button>
              )}
            </div>
          </section>
        );
      })}
      <button type="button" className="fcustom" onClick={onCustom}><Plus aria-hidden /> Custom item</button>
    </div>
  );
}

function Tile({ p, qty, qtyOf, flash, onAdd }: { p: CounterProduct; qty: number; qtyOf: (key: string) => number; flash: boolean; onAdd: (key: string) => void }) {
  const img = p.image ? <img src={p.image} alt="" width={p.mode === "single" ? 240 : 124} height={p.mode === "single" ? 240 : 124} loading="lazy" /> : <div style={{ aspectRatio: "1", background: "var(--chip)", borderRadius: 14 }} />;
  if (p.mode === "single") {
    return (
      <button type="button" className={`tile${qty ? " has" : ""}${flash ? " flash" : ""}`} onClick={() => onAdd(p.options[0].key)} aria-label={`${p.name}, ${rm(p.options[0].price)}`}>
        {qty ? <span className="q">{qty}</span> : null}
        {img}<span className="nm">{p.name}</span><span className="pr">{rm(p.options[0].price)}</span>
      </button>
    );
  }
  const isTier = p.mode === "tier";
  return (
    <div className={`tile wide${qty ? " has" : ""}${flash ? " flash" : ""}`}>
      {qty ? <span className="q">{qty}</span> : null}
      {img}
      <div className="nm">{p.name}</div>
      <p className="hint">{isTier ? "Tap how many (price in RM)." : "Tap an option to add it."}</p>
      <div className={`chips${isTier ? "" : " v"}`}>
        {p.options.map((o) => {
          const q = qtyOf(o.key);
          return (
            <button key={o.key} type="button" className={`chip${q ? " on" : ""}`} onClick={() => onAdd(o.key)} aria-label={`${o.label}, ${rm(o.price)}`}>
              {q ? <span className="d">{q}</span> : null}
              <b>{isTier ? o.key : o.label}</b><small>{Number.isInteger(o.price) ? o.price : o.price.toFixed(2)}</small>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function Ticket(props: { cart: CartLine[]; total: number; count: number; held: number; armed: boolean; onStep: (k: string, d: number) => void; onCharge: () => void; onHold: () => void; onRecall: () => void; onClear: () => void }) {
  const { cart, total, count, held, armed } = props;
  return (
    <>
      <div className="tk-h">
        <h2>Current sale<span>{count} {count === 1 ? "item" : "items"}</span></h2>
        <button type="button" className="sm" onClick={props.onHold} disabled={!cart.length}><Pause aria-hidden /> Hold</button>
        <button type="button" className={`sm${armed ? " arm" : ""}`} onClick={props.onClear} disabled={!cart.length}>{armed ? "Tap again" : "Clear"}</button>
      </div>
      <ul className="tk-lines">
        {cart.map((l) => (
          <li className="ln" key={l.k}>
            <div><div className="t">{l.name}</div><div className="o">{l.label ? l.label + " · " : ""}{l.qty} x {rm(l.unit)}</div></div>
            <div className="a">{rm(lineTotal(l))}</div>
            <div className="stp">
              <button type="button" onClick={() => props.onStep(l.k, -1)} aria-label={`Remove one ${l.name}`}><span aria-hidden>−</span></button>
              <output>{l.qty}</output>
              <button type="button" className="pl" onClick={() => props.onStep(l.k, 1)} aria-label={`Add one ${l.name}`}><Plus aria-hidden /></button>
            </div>
          </li>
        ))}
        {!cart.length && (
          <li className="tk-empty">
            Tap a product to start a sale.
            {held ? <div style={{ marginTop: 12 }}><button type="button" className="sm" onClick={props.onRecall}><History aria-hidden /> Recall held sale ({held})</button></div> : null}
          </li>
        )}
      </ul>
      <div className="tk-f">
        <div className="sum"><span>Subtotal</span><span>{rm(total)}</span></div>
        <div className="tot"><span>Total</span><strong>{rm(total)}</strong></div>
        <button type="button" className="charge" onClick={props.onCharge} disabled={!cart.length}>Charge {rm(total)}</button>
      </div>
    </>
  );
}

function Pad({ onKey, money }: { onKey: (k: string) => void; money?: boolean }) {
  const keys = ["1", "2", "3", "4", "5", "6", "7", "8", "9", money ? "." : "", "0", "back"];
  return (
    <div className="pad" role="group" aria-label="Keypad">
      {keys.map((k, i) => k === "" ? <span key={i} /> : (
        <button key={k} type="button" onClick={() => onKey(k)} aria-label={k === "back" ? "Delete" : k === "." ? "Decimal point" : k}>{k === "back" ? <Delete aria-hidden /> : k}</button>
      ))}
    </div>
  );
}

function PaySheet({ total, method, cash, qr, onQr, setMethod, setCash, onClose, onPaid }: { total: number; method: Method; cash: string; qr: string | null; onQr: (dataUrl: string) => void; setMethod: (m: Method) => void; setCash: (c: string) => void; onClose: () => void; onPaid: () => void }) {
  const got = cash ? Number.parseFloat(cash) : null;
  const change = got == null || Number.isNaN(got) ? null : got - total;
  const quick = [total, Math.ceil(total / 10) * 10, Math.ceil(total / 50) * 50, Math.ceil(total / 100) * 100].filter((v, i, a) => a.indexOf(v) === i).slice(0, 4);
  function key(k: string) {
    let v = cash;
    if (k === "back") v = v.slice(0, -1);
    else if (k === ".") { if (!v.includes(".")) v = (v || "0") + "."; }
    else { if (/\.\d\d$/.test(v) || v.length >= 7) return; v = v === "0" ? k : v + k; }
    setCash(v);
  }
  return (
    <div className="sheet big" role="dialog" aria-modal="true" aria-label="Take payment">
      <div className="sh-h"><h2>Take payment</h2><button type="button" className="x" onClick={onClose} aria-label="Close"><X aria-hidden /></button></div>
      <div className="tender">
        <div className="tl">
          <div className="due"><small>Amount due</small><strong>{rm(total)}</strong></div>
          <div className="methods" role="group" aria-label="How is the customer paying">
            {METHODS.map(({ id, label, sub, Icon }) => (
              <button key={id} type="button" className="method" aria-pressed={method === id} onClick={() => setMethod(id)}><Icon aria-hidden /><span>{label}<small>{sub}</small></span></button>
            ))}
          </div>
        </div>
        <div className="tr">
          {method === "tng" && (
            <>
              <div className="qrbox">
                <QrBox qr={qr} onQr={onQr} />
                <ol className="steps"><li>Customer scans the QR and pays {rm(total)}.</li><li>Check the Touch 'n Go business app shows {rm(total)} received.</li><li>Tap Payment received.</li></ol>
              </div>
              <p className="later">You confirm the payment yourself. It will confirm automatically once Touch 'n Go online payment is switched on for the account.</p>
              <button type="button" className="confirm" onClick={onPaid}>Payment received</button>
            </>
          )}
          {method === "cash" && (
            <>
              <div className="disp"><span>Cash received</span><strong>{cash ? "RM " + cash : "RM 0.00"}</strong></div>
              <div className="quick" role="group" aria-label="Quick amounts">
                {quick.map((v) => <button key={v} type="button" onClick={() => setCash(String(v))}>{v === total ? "Exact " : ""}{rm(v)}</button>)}
                <button type="button" onClick={() => setCash("")}>Clear</button>
              </div>
              <Pad money onKey={key} />
              <div className={`change${change != null && change < 0 ? " short" : ""}`}><span>{change != null && change < 0 ? "Still to collect" : "Change to give"}</span><strong>{change == null ? "RM 0.00" : rm(Math.abs(change))}</strong></div>
              <button type="button" className="confirm" onClick={onPaid} disabled={!(change != null && change >= 0)}>Cash received</button>
            </>
          )}
          {method === "bank_transfer" && (
            <>
              <div className="bank"><strong>Maybank</strong><span>Account details are in your store settings.</span></div>
              <ol className="steps"><li>Customer transfers {rm(total)} to the account.</li><li>Check your bank app shows it.</li><li>Tap Payment received.</li></ol>
              <button type="button" className="confirm" onClick={onPaid}>Payment received</button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/** The Touch 'n Go business QR lives on this device: pick the photo once, it works offline. */
function QrBox({ qr, onQr }: { qr: string | null; onQr: (dataUrl: string) => void }) {
  async function pick(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    try {
      const bmp = await createImageBitmap(f);
      const scale = Math.min(1, 720 / Math.max(bmp.width, bmp.height));
      const cv = document.createElement("canvas");
      cv.width = Math.round(bmp.width * scale); cv.height = Math.round(bmp.height * scale);
      cv.getContext("2d")?.drawImage(bmp, 0, 0, cv.width, cv.height);
      onQr(cv.toDataURL("image/jpeg", 0.92));
    } catch { /* unreadable image: keep the old one */ }
  }
  return (
    <div style={{ display: "grid", gap: 8, justifyItems: "center" }}>
      {qr ? <img src={qr} alt="Touch 'n Go business QR" style={{ width: "100%", maxWidth: 220, aspectRatio: "1", objectFit: "contain", borderRadius: 16, background: "#fff", border: "2px solid var(--line)" }} />
        : <div className="qrph"><QrCode aria-hidden />No QR on this device yet</div>}
      <label className="sm" style={{ cursor: "pointer" }}>
        {qr ? "Change QR" : "Add your Touch 'n Go QR"}
        <input type="file" accept="image/*" onChange={pick} style={{ display: "none" }} />
      </label>
    </div>
  );
}

function DoneSheet({ sale, phone, cc, setPhone, setCc, onSend, onNext }: { sale: StoredSale; phone: string; cc: string; setPhone: (p: string) => void; setCc: (c: string) => void; onSend: () => void; onNext: () => void }) {
  const digits = phone.replace(/\D/g, "");
  const valid = digits.replace(/^0/, "").length >= 8;
  const sent = sale.receipt === "sent";
  const queuedReceipt = sale.receipt === "queued";
  const fmt = (d: string) => (d.length <= 2 ? d : d.length <= 5 ? d.slice(0, 2) + "-" + d.slice(2) : d.slice(0, 2) + "-" + d.slice(2, 5) + " " + d.slice(5));
  function key(k: string) {
    if (sent || queuedReceipt) return;
    if (k === "back") setPhone(phone.slice(0, -1));
    else if (phone.length < 12) setPhone(phone + k);
  }
  return (
    <div className="sheet big" role="dialog" aria-modal="true" aria-label="Sale complete">
      <div className="done">
        <div className="dl">
          <div className="done-top">
            <div className="tick"><Check aria-hidden /></div>
            <div>
              <h2>{rm(sale.total)} paid</h2>
              <p>{orderNo(sale.id)} · {MNAME[sale.method]} · {sale.status === "synced" ? "recorded in Accounting" : sale.status === "failed" ? "not saved" : "saved on this device, syncing"}</p>
            </div>
          </div>
          {sale.status === "failed" && <p className="err">The store rejected this sale: {sale.error}. Find it under Today.</p>}
          {!sent && !queuedReceipt && (
            <>
              <div className="phone">
                <select aria-label="Country code" value={cc} onChange={(e) => setCc(e.target.value)}>{CC.map((c) => <option key={c}>{c}</option>)}</select>
                <div className={`show${digits ? "" : " ph"}`} aria-label="Customer WhatsApp number">{digits ? fmt(digits.replace(/^0/, "")) : "Customer's WhatsApp number"}</div>
              </div>
              <Pad onKey={key} />
            </>
          )}
          <button type="button" className="newsale" onClick={onNext}>{sent || queuedReceipt ? "Start next sale" : "No receipt, start next sale"}</button>
        </div>
        <div className="dr">
          <div className="sh-h"><h2 style={{ fontSize: 18 }}>Receipt</h2></div>
          <div className="rcpt">
            {sale.lines.map((l, i) => <div className="row" key={i}><span>{l.name}{l.label ? ` (${l.label})` : ""} x{l.qty}</span><span>{rm(lineTotal(l))}</span></div>)}
            <div className="row" style={{ fontWeight: 700 }}><span>Total</span><span>{rm(sale.total)}</span></div>
            <div><span className="pdf"><FileText aria-hidden /> PDF invoice, marked paid</span></div>
          </div>
          <button type="button" className={`sendwa${sent ? " sent" : ""}`} onClick={onSend} disabled={sent || queuedReceipt || !valid}>
            {sent ? <Check aria-hidden /> : <Send aria-hidden />}
            {sent ? "Sent on WhatsApp" : queuedReceipt ? "Sending when online..." : "Send receipt on WhatsApp"}
          </button>
          {sale.receipt === "failed" && <p className="err">{sale.receiptError ?? "Could not send"}. Check the number and try again from Today.</p>}
          <p className="sim">{queuedReceipt ? "The receipt is queued and goes out as soon as the sale reaches the store." : "The customer gets the invoice PDF from the store WhatsApp number."}</p>
        </div>
      </div>
    </div>
  );
}

function CustomSheet({ onClose, onAdd }: { onClose: () => void; onAdd: (name: string, price: number) => void }) {
  const [name, setName] = useState("");
  const [price, setPrice] = useState("");
  const p = Number.parseFloat(price);
  return (
    <div className="sheet" role="dialog" aria-modal="true" aria-label="Custom item" style={{ width: "min(100%, 460px)" }}>
      <div className="sh-h"><h2>Custom item</h2><button type="button" className="x" onClick={onClose} aria-label="Close"><X aria-hidden /></button></div>
      <div className="field"><label htmlFor="cn">What is it?</label><input id="cn" type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Special request" autoComplete="off" /></div>
      <div className="field"><label htmlFor="cp">Price (RM)</label><input id="cp" type="number" inputMode="decimal" min="0" step="0.5" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="0.00" /></div>
      <button type="button" className="charge" disabled={!Number.isFinite(p) || p < 0} onClick={() => onAdd(name.trim() || "Custom item", p)}>Add to sale</button>
    </div>
  );
}

function TodayView({ rows, sales, onRetry, onDiscard }: { rows: TodayRow[]; sales: StoredSale[]; onRetry: (s: StoredSale) => void; onDiscard: (s: StoredSale) => void }) {
  const by = (m: string) => rows.filter((r) => r.method === m).reduce((n, r) => n + r.total, 0);
  const sum = rows.reduce((n, r) => n + r.total, 0);
  const max = Math.max(1, by("tng"), by("cash"), by("bank_transfer"));
  const bad = sales.filter((s) => s.status === "failed");
  const pendingIds = new Set(sales.filter((s) => s.status === "queued").map((s) => s.id));
  const bar = (m: string, cls: string) => (
    <div className="bar" key={m}><span>{MNAME[m]}</span><span className="track"><span className={`fill ${cls}`} style={{ width: `${(by(m) / max) * 100}%` }} /></span><span>{rm(by(m))}</span></div>
  );
  return (
    <div className="pagewrap">
      {bad.length > 0 && (
        <div className="card">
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
      <div className="kpis">
        <div className="kpi"><small>Sales today</small><strong>{rm(sum)}</strong></div>
        <div className="kpi"><small>Number of sales</small><strong>{rows.length}</strong></div>
        <div className="kpi"><small>Cash to count in the drawer</small><strong>{rm(by("cash"))}</strong></div>
      </div>
      <div className="card"><h2>By how they paid</h2><div className="bars">{bar("tng", "")}{bar("cash", "cash")}{bar("bank_transfer", "bank")}</div></div>
      <div className="card">
        <h2>Sales</h2>
        {rows.length === 0 ? <p>No sales yet today.</p> : (
          <ul className="slist">
            {rows.map((r) => (
              <li key={r.id}>
                <div><strong>{r.no}</strong>{pendingIds.has(r.id) && <span className="tag q" style={{ marginLeft: 8 }}>waiting to sync</span>}</div>
                <div className="a">{rm(r.total)}</div>
                <div className="m">{r.items} {r.items === 1 ? "item" : "items"} · {r.method ? MNAME[r.method] ?? r.method : "?"}</div>
                <div className="m" style={{ justifySelf: "end" }}>{timeMY(r.at)}</div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function Login({ onDone, queued }: { onDone: () => void; queued: number }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr(null); setBusy(true);
    try {
      const r = await authClient.signIn.email({ email, password });
      if (r.error) { setErr(r.error.message ?? "Wrong email or password."); return; }
      const s = await authClient.getSession();
      const role = s.data?.user && "role" in s.data.user ? (s.data.user as { role?: string }).role : undefined;
      if (role !== "admin") { await authClient.signOut(); setErr("This account is not an admin."); return; }
      onDone();
    } catch {
      setErr("No connection. Try again when you are online.");
    } finally { setBusy(false); }
  }
  return (
    <div className="center">
      <form className="login" onSubmit={submit}>
        <h1>3D Ninjaz POS</h1>
        <p style={{ margin: 0, color: "var(--muted)" }}>Sign in with your admin login.{queued ? ` ${queued} sale${queued === 1 ? "" : "s"} saved on this device will sync after you sign in.` : ""}</p>
        <div className="field"><label htmlFor="em">Email</label><input id="em" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required /></div>
        <div className="field"><label htmlFor="pw">Password</label><input id="pw" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required /></div>
        {err && <p className="err" role="alert">{err}</p>}
        <button type="submit" className="charge" disabled={busy}>{busy ? "Signing in..." : "Sign in"}</button>
      </form>
    </div>
  );
}

