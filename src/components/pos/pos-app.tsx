"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Banknote, Check, Delete, FileText, Landmark, LayoutGrid, MousePointerClick,
  Pause, Plus, QrCode, Send, Tag, Keyboard, X, History, CalendarDays, ChevronRight, Store, Download, Share, SquarePlus,
} from "lucide-react";
import { authClient } from "@/lib/auth-client";
import type { CounterProduct } from "@/lib/pos-counter-types";
import { allSales, deleteSale, getMeta, putSale, setMeta, type EventOp, type EventRow, type SaleLine, type StoredSale, type TillSession } from "./queue";

type Method = StoredSale["method"];
type CartLine = SaleLine & { k: string };
type TodayRow = { id: string; no: string; total: number; method: string | null; items: number; at: string; event?: string | null };
type SoldItem = { name: string; qty: number; amount: number };
type DayReport = { day: string; days: Array<{ day: string; total: number; sales: number }>; sales: TodayRow[]; items: SoldItem[] };

const METHODS: { id: Method; label: string; sub: string; Icon: typeof QrCode }[] = [
  { id: "tng", label: "Touch 'n Go", sub: "Business QR", Icon: QrCode },
  { id: "cash", label: "Cash", sub: "Keypad and change", Icon: Banknote },
  { id: "bank_transfer", label: "Bank transfer", sub: "Maybank", Icon: Landmark },
];
const MNAME: Record<string, string> = { tng: "Touch 'n Go", cash: "Cash", bank_transfer: "Bank transfer" };

const rm = (n: number) => "RM " + (Math.round(n * 100) / 100).toFixed(2);
const orderNo = (id: string) => "PN-" + id.replace(/-/g, "").slice(-8).toUpperCase();
const lineTotal = (l: SaleLine) => l.qty * l.unit;
const buzz = () => { try { navigator.vibrate?.(8); } catch { /* not supported */ } };
const timeMY = (ms: number | string) =>
  new Date(ms).toLocaleTimeString("en-MY", { timeZone: "Asia/Kuala_Lumpur", hour: "numeric", minute: "2-digit" });
const dayKeyMY = (ms: number | string) =>
  new Date(ms).toLocaleDateString("en-CA", { timeZone: "Asia/Kuala_Lumpur" });
const dateMY = (ms: number | string) =>
  new Date(ms).toLocaleDateString("en-MY", { timeZone: "Asia/Kuala_Lumpur", day: "numeric", month: "short" });
const newId = () => crypto.randomUUID();

/**
 * The owner's private link (/pos?k=<key>) registers this device once. The store
 * answers with a device token; the till keeps that and never the key. The address
 * is swapped to carry the token, because an app added to the iPad home screen
 * starts with empty storage and no cookies and has only its start address.
 */
function swapAddress(token: string) {
  try {
    history.replaceState(null, "", `/pos?d=${encodeURIComponent(token)}`);
    let link = document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
    if (!link) { link = document.createElement("link"); link.rel = "manifest"; document.head.appendChild(link); }
    link.href = `/pos/manifest.webmanifest?d=${encodeURIComponent(token)}`;
  } catch { /* no DOM */ }
}
async function deviceToken(): Promise<string | null> {
  try {
    const d = new URLSearchParams(window.location.search).get("d");
    if (d) { void setMeta("deviceToken", d); return d; }
  } catch { /* no URL access */ }
  return (await getMeta<string>("deviceToken")) ?? null;
}
/** Register this device with the store. False when there is no link, it is wrong, or there is no signal. */
async function registerDevice(): Promise<boolean> {
  let key: string | null = null;
  try { key = new URLSearchParams(window.location.search).get("k"); } catch { /* no URL access */ }
  const token = key ? null : await deviceToken();
  if (!key && !token) return false;
  try {
    const r = await fetch("/api/pos/device", { method: "POST", headers: { "Content-Type": "application/json" }, credentials: "same-origin", body: JSON.stringify(key ? { key } : { token }) });
    if (!r.ok) return false;
    const j = (await r.json().catch(() => null)) as { token?: string } | null;
    if (j?.token) { await setMeta("deviceToken", j.token); swapAddress(j.token); }
    return true;
  } catch { return false; }
}
/**
 * Hand the service worker everything this page has loaded (build files, product
 * photos) so the app can start with no signal from the very first install.
 */
async function saveForOffline(extra: (string | null)[] = []) {
  try {
    if (!("serviceWorker" in navigator)) return;
    const reg = await navigator.serviceWorker.ready;
    const loaded = performance.getEntriesByType("resource").map((r) => r.name);
    const urls = [...new Set([...loaded, ...extra.filter((u): u is string => !!u)])];
    reg.active?.postMessage({ type: "precache", urls });
  } catch { /* the till still works online */ }
}
type InstallPrompt = Event & { prompt: () => Promise<void> };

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
  // undefined = still reading the device, null = nothing chosen yet (show the opening screen).
  const [session, setSession] = useState<TillSession | null | undefined>(undefined);
  const [events, setEvents] = useState<EventRow[]>([]);
  const [sheet, setSheet] = useState<null | { kind: "ticket" } | { kind: "custom" } | { kind: "event" } | { kind: "install" } | { kind: "pay"; method: Method; cash: string } | { kind: "done"; id: string; phone: string; cc: string }>(null);
  const [today, setToday] = useState<TodayRow[]>([]);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [needsInstall, setNeedsInstall] = useState(false);
  const [canInstall, setCanInstall] = useState(false); // not running as an installed app yet
  const [isIos, setIsIos] = useState(false);
  const installEvt = useRef<InstallPrompt | null>(null);
  const triedDevice = useRef(false);
  const [tngQr, setTngQr] = useState<string | null>(null);
  const syncing = useRef(false);
  const charging = useRef(false);
  // Every read-then-write of the queued event changes goes through this chain,
  // so a change made while a sync is finishing is never overwritten.
  const opsChain = useRef<Promise<unknown>>(Promise.resolve());
  const withOps = useCallback(<T,>(fn: (ops: EventOp[]) => Promise<T> | T): Promise<T> => {
    const run = opsChain.current.then(async () => fn((await getMeta<EventOp[]>("eventOps")) ?? []));
    opsChain.current = run.catch(() => undefined);
    return run;
  }, []);
  const salesRef = useRef<StoredSale[]>([]);
  salesRef.current = sales;

  const refreshSales = useCallback(async () => setSales(await allSales()), []);

  /* ---------- service worker + install hint ---------- */
  useEffect(() => {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/pos-sw.js", { scope: "/pos" }).then(() => saveForOffline()).catch(() => { /* works online without it */ });
    }
    const ua = navigator.userAgent;
    const ios = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    const standalone = (navigator as unknown as { standalone?: boolean }).standalone === true || matchMedia("(display-mode: standalone)").matches;
    let dismissed = false;
    try { dismissed = localStorage.getItem("pos-install-dismissed") === "1"; } catch { /* storage blocked */ }
    setNeedsInstall(!standalone && !dismissed);
    setCanInstall(!standalone);
    setIsIos(ios);
    // Chrome, Edge and Android offer a real install prompt: keep it for the Install button.
    const onPrompt = (e: Event) => { e.preventDefault(); installEvt.current = e as InstallPrompt; };
    const onInstalled = () => { setCanInstall(false); setNeedsInstall(false); };
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    // The installed app must start from this device's own link (it starts with no cookies).
    void deviceToken().then((t) => {
      if (t) { swapAddress(t); return; }
      if (document.querySelector('link[rel="manifest"]')) return;
      const link = document.createElement("link"); link.rel = "manifest"; link.href = "/pos/manifest.webmanifest"; document.head.appendChild(link);
    });
    return () => { window.removeEventListener("beforeinstallprompt", onPrompt); window.removeEventListener("appinstalled", onInstalled); };
  }, []);

  /** True when the browser installed it by itself; false means show the steps. */
  const promptInstall = useCallback(async (): Promise<boolean> => {
    const e = installEvt.current;
    if (!e) return false;
    try { await e.prompt(); installEvt.current = null; return true; } catch { return false; }
  }, []);

  /* ---------- catalog + auth ---------- */
  const loadCatalog = useCallback(async () => {
    try {
      let res = await fetch("/api/pos/catalog", { cache: "no-store", credentials: "same-origin" });
      // Not signed in: a device opened from the owner's till link registers itself, no login needed.
      if (res.status === 401 && (await registerDevice())) res = await fetch("/api/pos/catalog", { cache: "no-store", credentials: "same-origin" });
      if (res.status === 401) { setAuth("login"); return; }
      triedDevice.current = false;
      const j = (await res.json()) as { ok: boolean; products?: CounterProduct[]; error?: string };
      if (!j.ok || !j.products) throw new Error(j.error ?? "Could not load products.");
      setProducts(j.products);
      setLoadErr(null);
      setAuth("ready");
      void setMeta("catalog", j.products);
      void saveForOffline(j.products.map((x) => x.image));
    } catch {
      const cached = await getMeta<CounterProduct[]>("catalog");
      if (cached && cached.length) { setProducts(cached); setAuth("ready"); }
      else { setLoadErr("Connect to the internet once to load the products."); setAuth("ready"); }
    }
  }, [withOps]);

  useEffect(() => {
    setOnline(navigator.onLine);
    void refreshSales();
    void loadCatalog();
    void getMeta<string>("tngQr").then((q) => { if (q) setTngQr(q); });
    void getMeta<TillSession>("session").then((v) => setSession(v ?? null));
    void getMeta<EventRow[]>("events").then((v) => { if (v) setEvents((cur) => (cur.length ? cur : v)); });
  }, [loadCatalog, refreshSales]);

  // Signed out in the middle of the day (a sync got a 401): a linked device signs itself back in once.
  useEffect(() => {
    if (auth !== "login" || triedDevice.current) return;
    triedDevice.current = true;
    void registerDevice().then((ok) => { if (ok) { setAuth("checking"); void loadCatalog(); } });
  }, [auth, loadCatalog]);

  /* ---------- events ---------- */
  const loadEvents = useCallback(async () => {
    try {
      const r = await fetch("/api/pos/events", { cache: "no-store", credentials: "same-origin" });
      if (!r.ok) return;
      const j = (await r.json()) as { ok: boolean; events?: EventRow[] };
      if (!j.ok || !j.events) return;
      // Events started on this device that the store has not heard about yet stay listed.
      const ops = await withOps((o) => o);
      const known = new Set(j.events.map((e) => e.id));
      const local: EventRow[] = ops.filter((o) => !known.has(o.id)).map((o) => ({
        id: o.id, name: o.name, place: o.place ?? null, startedAt: new Date(o.startedAt ?? Date.now()).toISOString(),
        closedAt: o.closedAt ? new Date(o.closedAt).toISOString() : null, sales: 0, saleCount: 0,
      }));
      // An event ended on this device stays ended here until the store has heard.
      const pending = new Map(ops.filter((o) => o.closedAt !== undefined).map((o) => [o.id, o.closedAt]));
      const server = j.events.map((e) => (pending.has(e.id) ? { ...e, closedAt: pending.get(e.id) ? new Date(pending.get(e.id) as number).toISOString() : null } : e));
      const merged = [...local, ...server];
      setEvents(merged);
      void setMeta("events", merged);
    } catch { /* offline: keep the saved list */ }
  }, []);

  /* ---------- sync queue ---------- */
  const sync = useCallback(async () => {
    if (syncing.current || !navigator.onLine) return;
    syncing.current = true;
    try {
      // Event changes first, so the store knows an event before its sales arrive.
      const ops = await withOps((o) => o);
      const sent = new Set<string>();
      for (const op of ops) {
        let res: Response;
        try {
          res = await fetch("/api/pos/events", { method: "POST", headers: { "Content-Type": "application/json" }, credentials: "same-origin", body: JSON.stringify(op) });
        } catch { break; } // no signal
        if (res.status === 401) { setAuth("login"); break; }
        // Saved (200) or refused for good (422). Anything else is kept and tried again.
        if (res.status === 200 || res.status === 422) sent.add(JSON.stringify(op));
      }
      if (sent.size) {
        // An op changed while it was on its way no longer matches, so it stays queued.
        await withOps((now) => setMeta("eventOps", now.filter((o) => !sent.has(JSON.stringify(o)))));
      }
      for (const s of await allSales()) {
        let cur = s;
        if (cur.status === "queued") {
          let res: Response;
          try {
            res = await fetch("/api/pos/sale", {
              method: "POST", headers: { "Content-Type": "application/json" }, credentials: "same-origin",
              body: JSON.stringify({
                id: cur.id, method: cur.method, at: cur.at,
                event: cur.eventId ? { id: cur.eventId, name: cur.eventName ?? "Event", startedAt: cur.eventStartedAt } : null,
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
        if (cur.status === "synced" && cur.contact === "queued" && cur.phone && cur.receipt !== "queued") {
          try {
            const r = await fetch("/api/pos/receipt", {
              method: "POST", headers: { "Content-Type": "application/json" }, credentials: "same-origin",
              body: JSON.stringify({ orderId: cur.id, phone: cur.phone, send: false }),
            });
            if (r.status === 401) { setAuth("login"); break; }
            // Kept (200) or refused for good (422): either way stop retrying.
            if (r.status === 200 || r.status === 422) { cur = { ...cur, contact: "saved" }; await putSale(cur); }
          } catch { /* retry next round */ }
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
            cur = j.ok ? { ...cur, receipt: "sent", contact: "saved", receiptError: undefined } : { ...cur, receipt: "failed", receiptError: j.error ?? "Could not send" };
            await putSale(cur);
          } catch { /* retry next round */ }
        }
      }
    } finally {
      syncing.current = false;
      await refreshSales();
    }
  }, [refreshSales, withOps]);

  useEffect(() => {
    if (auth !== "ready") return;
    const up = () => { setOnline(true); void sync().then(loadEvents); void loadCatalog(); };
    const down = () => setOnline(false);
    window.addEventListener("online", up);
    window.addEventListener("offline", down);
    const vis = () => { if (document.visibilityState === "visible") void sync(); };
    document.addEventListener("visibilitychange", vis);
    const t = window.setInterval(() => void sync(), 20000);
    void sync().then(loadEvents);
    return () => { window.removeEventListener("online", up); window.removeEventListener("offline", down); document.removeEventListener("visibilitychange", vis); window.clearInterval(t); };
  }, [auth, sync, loadCatalog, loadEvents]);

  /* ---------- today, or the whole event when the till is open for one ---------- */
  const eventId = session?.mode === "event" ? session.id : null;
  const todayFor = useRef<string | null>(null);
  todayFor.current = eventId;
  const loadToday = useCallback(async () => {
    try {
      const r = await fetch("/api/pos/today" + (eventId ? `?event=${eventId}` : ""), { cache: "no-store", credentials: "same-origin" });
      if (r.status === 401) { setAuth("login"); return; }
      const j = (await r.json()) as { ok: boolean; sales?: TodayRow[] };
      // The till may have switched event while this was on its way: drop the old answer.
      if (j.ok && j.sales && todayFor.current === eventId) setToday(j.sales);
    } catch { /* offline: local sales only */ }
  }, [eventId]);
  useEffect(() => { setToday([]); }, [eventId]);
  // An event shows its running total on the counter too, so it loads on every screen.
  const syncedCount = sales.filter((s) => s.status === "synced").length;
  useEffect(() => { if (auth === "ready" && (screen === "today" || eventId)) void loadToday(); }, [screen, auth, loadToday, eventId, syncedCount]);

  const todayRows = useMemo(() => {
    const seen = new Set(today.map((t) => t.id));
    const dayNow = dayKeyMY(Date.now());
    const local: TodayRow[] = sales
      .filter((s) => !seen.has(s.id) && s.status !== "failed" && (eventId ? s.eventId === eventId : dayKeyMY(s.at) === dayNow))
      .map((s) => ({ id: s.id, no: orderNo(s.id), total: s.total, method: s.method, items: s.lines.reduce((n, l) => n + l.qty, 0), at: new Date(s.at).toISOString() }));
    return [...today, ...local].sort((a, b) => b.at.localeCompare(a.at));
  }, [today, sales, eventId]);
  const takings = todayRows.reduce((n, r) => n + r.total, 0);

  /* ---------- open, switch and end an event ---------- */
  async function queueEventOp(op: EventOp) {
    await withOps((ops) => {
      const i = ops.findIndex((o) => o.id === op.id);
      if (i >= 0) ops[i] = { ...ops[i], ...op }; else ops.push(op);
      return setMeta("eventOps", ops);
    });
    void sync().then(loadEvents);
  }
  function openSession(next: TillSession | null) {
    setSession(next);
    void setMeta("session", next);
    setSheet(null);
    setScreen("counter");
  }
  function startEvent(name: string, place: string) {
    const clean = name.replace(/\s+/g, " ").trim().slice(0, 80);
    if (!clean) return;
    // Same name as an event that is still open: carry on with it instead of making a twin.
    const twin = events.find((e) => !e.closedAt && e.name.toLowerCase() === clean.toLowerCase());
    if (twin) { openSession({ mode: "event", id: twin.id, name: twin.name, place: twin.place, startedAt: Date.parse(twin.startedAt) }); return; }
    const ev = { id: newId(), name: clean, place: place.replace(/\s+/g, " ").trim().slice(0, 120) || null, startedAt: Date.now() };
    setEvents((cur) => {
      const next = [{ ...ev, startedAt: new Date(ev.startedAt).toISOString(), closedAt: null, sales: 0, saleCount: 0 }, ...cur];
      void setMeta("events", next);
      return next;
    });
    void queueEventOp(ev);
    openSession({ mode: "event", ...ev });
  }
  function endEvent() {
    if (session?.mode !== "event") return;
    const closedAt = Date.now();
    setEvents((cur) => {
      const next = cur.map((e) => (e.id === session.id ? { ...e, closedAt: new Date(closedAt).toISOString() } : e));
      void setMeta("events", next);
      return next;
    });
    void queueEventOp({ id: session.id, name: session.name, closedAt });
    setCart([]); setHeld([]);
    openSession(null);
  }

  /* ---------- cart ---------- */
  const total = cart.reduce((n, l) => n + lineTotal(l), 0);
  const count = cart.reduce((n, l) => n + l.qty, 0);
  const dealKey = (o: { lineName?: string; label: string; price: number }) => `c|${o.lineName ?? o.label}|${o.price}`;
  const qtyFor = (pid: string, key?: string) => {
    // Price-list items are sold as named custom lines, so they are counted by that name.
    const deal = products.find((x) => x.id === pid && x.mode === "deal");
    if (deal) {
      const keys = new Set(deal.options.filter((o) => key === undefined || o.key === key).map(dealKey));
      return cart.filter((l) => keys.has(l.k)).reduce((n, l) => n + l.qty, 0);
    }
    return cart.filter((l) => ("productId" in l && l.productId === pid) && (key === undefined || (l.kind === "tier" ? String(l.count) === key : l.kind === "variant" ? l.variantId === key : false)))
      .reduce((n, l) => n + l.qty, 0);
  };

  function addLine(line: SaleLine, flashId?: string) {
    const k = cartKey(line);
    setCart((c) => {
      const hit = c.find((x) => x.k === k);
      return hit ? c.map((x) => (x.k === k ? { ...x, qty: Math.min(99, x.qty + 1) } : x)) : [...c, { ...line, k, qty: 1 }];
    });
    setFlash(flashId ?? ("productId" in line ? line.productId : "custom"));
    window.setTimeout(() => setFlash(null), 350);
    buzz();
  }
  function addOption(p: CounterProduct, optKey: string) {
    const o = p.options.find((x) => x.key === optKey);
    if (!o) return;
    if (p.mode === "deal") addLine({ kind: "custom", name: o.lineName ?? `${p.name} (${o.label})`, price: o.price, qty: 1, label: "", unit: o.price }, p.id);
    else if (p.mode === "tier" || p.tierBased) addLine({ kind: "tier", productId: p.id, count: Number(o.key), qty: 1, name: p.name, label: o.label, unit: o.price });
    else addLine({ kind: "variant", productId: p.id, variantId: o.key, qty: 1, name: p.name, label: p.mode === "single" ? "" : o.label, unit: o.price });
  }
  function step(k: string, d: number) {
    setCart((c) => c.flatMap((l) => (l.k !== k ? [l] : l.qty + d <= 0 ? [] : [{ ...l, qty: Math.min(99, l.qty + d) }])));
    buzz();
  }

  /* ---------- create sale (written locally first) ---------- */
  async function completeSale(method: Method) {
    // A second tap while the first is being saved must not ring up a second sale.
    if (!cart.length || charging.current) return;
    charging.current = true;
    try { await saveSale(method); } finally { charging.current = false; }
  }
  async function saveSale(method: Method) {
    const sale: StoredSale = {
      id: newId(), at: Date.now(), method,
      lines: cart.map(({ k: _k, ...l }) => l as SaleLine),
      total, status: "queued", receipt: "none",
      ...(session?.mode === "event" ? { eventId: session.id, eventName: session.name, eventStartedAt: session.startedAt } : {}),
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
  /** Keep the customer's number with the sale, no receipt. */
  async function saveContact(id: string, phone: string, cc: string) {
    const digits = phone.replace(/\D/g, "").replace(/^0/, "");
    const s = salesRef.current.find((x) => x.id === id);
    if (!s || digits.length < 8 || s.receipt === "queued" || s.receipt === "sent") return;
    await putSale({ ...s, phone: cc.replace("+", "") + digits, contact: "queued" });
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
  const focus = products.length > 0 && products.length <= 8;
  const waiting = sales.filter((s) => s.status === "queued" || (s.status === "synced" && (s.receipt === "queued" || s.contact === "queued"))).length;
  const failed = sales.filter((s) => s.status === "failed").length;

  /* ---------- screens ---------- */
  if (auth === "checking") return <div className="pos-root"><div className="center"><p>Opening the till...</p></div></div>;
  if (auth === "login") return <div className="pos-root"><Login onDone={() => { setAuth("checking"); void loadCatalog(); }} queued={waiting} /></div>;

  if (session === undefined) return <div className="pos-root"><div className="center"><p>Opening the till...</p></div></div>;
  if (session === null) {
    return (
      <div className="pos-root">
        <OpenTill events={events} online={online} waiting={waiting} canInstall={canInstall} isIos={isIos} promptInstall={promptInstall}
          onStart={startEvent}
          onResume={(e) => openSession({ mode: "event", id: e.id, name: e.name, place: e.place, startedAt: Date.parse(e.startedAt) })}
          onShop={() => openSession({ mode: "shop" })}
          onSignOut={async () => { await authClient.signOut(); setAuth("login"); }} />
      </div>
    );
  }

  const catIcon = (c: string) => (c === "All" ? LayoutGrid : /keyboard/i.test(c) ? Keyboard : /click/i.test(c) ? MousePointerClick : Tag);

  return (
    <div className="pos-root">
      <div className={`app${screen !== "counter" ? " other" : focus ? " focus" : ""}`}>
        <header className="top">
          <div className="brand">3D <b>Ninjaz</b><span> POS</span></div>
          <nav className="nav" aria-label="Screens">
            <button type="button" aria-selected={screen === "counter"} onClick={() => setScreen("counter")}>Counter</button>
            <a href="/admin/pos" target="_blank" rel="noreferrer">Delivery</a>
            <button type="button" aria-selected={screen === "today"} onClick={() => setScreen("today")}>Totals</button>
          </nav>
          <div className="conn">
            {waiting || failed ? (
              <button type="button" className={`syncpill${failed ? " warn" : ""}`} onClick={() => void sync()}>
                {failed ? `${failed} need attention` : <>{waiting} waiting<span> to sync</span></>}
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
              <span>Use the till as an app on this device. It opens full screen and works with no signal.</span>
              <span className="bbtns">
                <button type="button" className="solid" onClick={async () => { if (!(await promptInstall())) setSheet({ kind: "install" }); }}><Download aria-hidden /> Install app</button>
                <button type="button" onClick={() => { setNeedsInstall(false); try { localStorage.setItem("pos-install-dismissed", "1"); } catch { /* ignore */ } }}>Not now</button>
              </span>
            </div>
          )}
          {screen === "counter" && (
            <button type="button" className={`evbar${eventId ? " on" : ""}`} onClick={() => setSheet({ kind: "event" })} aria-label={eventId ? `Event: ${session.mode === "event" ? session.name : ""}. Open event details` : "Shop counter. Open or switch event"}>
              {eventId ? <CalendarDays aria-hidden /> : <Store aria-hidden />}
              <span className="evn">
                <b>{session.mode === "event" ? session.name : "Shop counter"}</b>
                <small>{session.mode === "event" ? (session.place ? session.place + " · " : "") + "since " + dateMY(session.startedAt) : "Not counted under an event"}</small>
              </span>
              {eventId ? <span className="evt"><small>{todayRows.length} {todayRows.length === 1 ? "sale" : "sales"}</small><strong>{rm(takings)}</strong></span> : <span className="evt"><small>Tap to open one</small></span>}
              <ChevronRight aria-hidden className="evc" />
            </button>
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
            <TotalsView eventRows={todayRows} sales={sales} eventName={session.mode === "event" ? session.name : null} online={online} syncedCount={syncedCount} onLogin={() => setAuth("login")}
              onRetry={async (s) => { await putSale({ ...s, status: "queued", error: undefined }); await refreshSales(); void sync(); }} onDiscard={async (s) => { await deleteSale(s.id); await refreshSales(); }} />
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
          {sheet.kind === "install" && <InstallSheet isIos={isIos} onClose={() => setSheet(null)} />}
          {sheet.kind === "event" && (
            <EventSheet session={session} rows={todayRows} takings={takings} waiting={waiting} online={online}
              onSignOut={async () => { setSheet(null); await authClient.signOut(); setAuth("login"); }}
              onInstall={canInstall ? async () => { if (!(await promptInstall())) setSheet({ kind: "install" }); } : null}
              onClose={() => setSheet(null)} onSwitch={() => openSession(null)} onEnd={endEvent} onTotals={() => { setSheet(null); setScreen("today"); }} />
          )}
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
            return <DoneSheet sale={s} phone={sheet.phone}
              setPhone={(p) => setSheet({ ...sheet, phone: p })}
              onSend={() => void sendReceipt(sheet.id, sheet.phone, sheet.cc)} onNext={() => { void saveContact(sheet.id, sheet.phone, sheet.cc); setSheet(null); }} />;
          })()}
        </div>
      )}
    </div>
  );
}

/* ============================ pieces ============================ */

function FocusView({ products, qtyFor, flash, cart, onAdd, onStep, onCustom }: { products: CounterProduct[]; qtyFor: (pid: string, key?: string) => number; flash: string | null; cart: CartLine[]; onAdd: (p: CounterProduct, key: string) => void; onStep: (k: string, d: number) => void; onCustom: () => void }) {
  // Keyboard clickers first (the ones with a count to pick), then the single-price ones.
  // Store products first, then the till-only price list.
  // The clicker is what sells most: it goes first, with its add-on keycaps and the special ones right after.
  const first = ["till:clicker", "till:keycaps", "till:special-clickers"];
  const rank = (p: CounterProduct) => (first.includes(p.id) ? first.indexOf(p.id) - first.length : p.mode === "deal" ? 2 : p.mode === "single" ? 1 : 0);
  const sorted = [...products].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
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
        if (p.mode === "deal") {
          return (
            <section key={p.id} className={`fcard${p.image ? "" : " nophoto"}${n ? " has" : ""}${flash === p.id ? " flash" : ""}`}>
              {p.image ? photo : null}
              <div className="fbody">
                <header><h2>{p.name}</h2>{n ? <span className="fq">{n} in sale</span> : null}</header>
                <div className="fchips deal" role="group" aria-label={`${p.name}: price list`}>
                  {p.options.map((o) => {
                    const q = qtyFor(p.id, o.key);
                    return (
                      <button key={o.key} type="button" className={`fchip${q ? " on" : ""}`} onClick={() => onAdd(p, o.key)} aria-label={`${o.lineName ?? o.label}, ${rm(o.price)}`}>
                        {q ? <span className="d">{q}</span> : null}
                        <b>{o.label}</b><small>RM {Number.isInteger(o.price) ? o.price : o.price.toFixed(2)}</small>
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
      {keys.map((k) => k === "" ? <span key="gap" /> : (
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

function DoneSheet({ sale, phone, setPhone, onSend, onNext }: { sale: StoredSale; phone: string; setPhone: (p: string) => void; onSend: () => void; onNext: () => void }) {
  const digits = phone.replace(/\D/g, "");
  const valid = digits.replace(/^0/, "").length >= 8;
  const sent = sale.receipt === "sent";
  const queuedReceipt = sale.receipt === "queued";
  // Shown the way it is said in Malaysia: 012-345 6789. The store adds the 60 itself.
  const fmt = (d: string) => (d.length <= 3 ? d : d.length <= 6 ? d.slice(0, 3) + "-" + d.slice(3) : d.slice(0, 3) + "-" + d.slice(3, 6) + " " + d.slice(6));
  function key(k: string) {
    if (sent || queuedReceipt) return;
    if (k === "back") setPhone(phone.slice(0, -1));
    else if (phone.length < 11) setPhone(phone + k);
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
          {sale.status === "failed" && <p className="err">The store rejected this sale: {sale.error}. Find it under Totals.</p>}
          {!sent && !queuedReceipt && (
            <>
              <div className="phone">
                <div className={`show${digits ? "" : " ph"}`} aria-label="Customer phone number">{digits ? fmt(digits.startsWith("0") ? digits : "0" + digits) : "Customer's number, e.g. 012-345 6789"}</div>
              </div>
              <Pad onKey={key} />
              <p className="ph-note">Ask first. The number is kept with the sale for offers and news.</p>
            </>
          )}
          <button type="button" className="newsale" onClick={onNext}>{sent || queuedReceipt ? "Start next sale" : valid ? "Save number, start next sale" : "No number, start next sale"}</button>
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
          {sale.receipt === "failed" && <p className="err">{sale.receiptError ?? "Could not send"}. Check the number and try again from Totals.</p>}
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

const dayLabel = (day: string, today: string) => {
  if (day === today) return "Today";
  const noon = Date.parse(`${day}T04:00:00Z`);
  if (dayKeyMY(noon + 86400000) === today) return "Yesterday";
  return new Date(noon).toLocaleDateString("en-MY", { timeZone: "Asia/Kuala_Lumpur", weekday: "short", day: "numeric", month: "short" });
};

/** Totals: pick any day (or the open event) and see what was sold and how it was paid. */
function TotalsView({ eventRows, sales, eventName, online, syncedCount, onLogin, onRetry, onDiscard }: { eventRows: TodayRow[]; sales: StoredSale[]; eventName: string | null; online: boolean; syncedCount: number; onLogin: () => void; onRetry: (s: StoredSale) => void; onDiscard: (s: StoredSale) => void }) {
  const today = dayKeyMY(Date.now());
  // null = the open event. Without an event the till starts on today.
  const [day, setDay] = useState<string | null>(eventName ? null : today);
  const [report, setReport] = useState<DayReport | null>(null);
  const [state, setState] = useState<"loading" | "ok" | "offline" | "error">("loading");
  const [msg, setMsg] = useState("");
  const loginRef = useRef(onLogin);
  loginRef.current = onLogin;
  const ask = day ?? today; // the event view still needs the list of days
  useEffect(() => {
    let dead = false;
    setState("loading");
    void (async () => {
      try {
        const r = await fetch(`/api/pos/report?day=${ask}`, { cache: "no-store", credentials: "same-origin" });
        if (dead) return;
        if (r.status === 401) { loginRef.current(); return; }
        const j = (await r.json()) as { ok: boolean; report?: DayReport; error?: string };
        if (dead) return;
        if (j.ok && j.report) { setReport(j.report); setState("ok"); } else { setMsg(j.error ?? "Could not load this day."); setState("error"); }
      } catch { if (!dead) setState("offline"); }
    })();
    return () => { dead = true; };
  }, [ask, syncedCount, online]);

  // The store's answer, plus sales still waiting on this device. With no answer: everything this device has.
  const store = day && report?.day === day ? report : null;
  const seen = new Set(store?.sales.map((r) => r.id));
  const local = day ? sales.filter((s) => dayKeyMY(s.at) === day && !seen.has(s.id) && (store ? s.status === "queued" : s.status !== "failed")) : [];
  const rows: TodayRow[] = day
    ? [...(store?.sales ?? []), ...local.map((s) => ({ id: s.id, no: orderNo(s.id), total: s.total, method: s.method, items: s.lines.reduce((n, l) => n + l.qty, 0), at: new Date(s.at).toISOString(), event: s.eventName ?? null }))].sort((a, b) => b.at.localeCompare(a.at))
    : eventRows;
  const sold = new Map<string, SoldItem>((store?.items ?? []).map((i) => [i.name, { ...i }]));
  for (const s of local) for (const l of s.lines) {
    const name = l.label ? `${l.name} (${l.label})` : l.name;
    const it = sold.get(name) ?? { name, qty: 0, amount: 0 };
    sold.set(name, { name, qty: it.qty + l.qty, amount: it.amount + lineTotal(l) });
  }
  const items = [...sold.values()].sort((a, b) => b.amount - a.amount);
  const days = [...(report?.days ?? [])];
  for (const d of [today, ...(day ? [day] : [])]) if (!days.some((x) => x.day === d)) days.push({ day: d, total: 0, sales: 0 });
  days.sort((a, b) => b.day.localeCompare(a.day));
  const chips = days.filter((d, i) => i < 14 || d.day === day);

  const by = (m: string) => rows.filter((r) => r.method === m).reduce((n, r) => n + r.total, 0);
  const sum = rows.reduce((n, r) => n + r.total, 0);
  const max = Math.max(1, by("tng"), by("cash"), by("bank_transfer"));
  const bad = sales.filter((s) => s.status === "failed");
  const pendingIds = new Set(sales.filter((s) => s.status === "queued").map((s) => s.id));
  const title = day ? dayLabel(day, today) : eventName;
  const loading = !!day && !store && state === "loading" && !local.length;
  const bar = (m: string, cls: string) => (
    <div className="bar" key={m}><span>{MNAME[m]}</span><span className="track">{by(m) > 0 ? <span className={`fill ${cls}`} style={{ width: `${(by(m) / max) * 100}%` }} /> : null}</span><span>{rm(by(m))}</span></div>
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
      <div className="days">
        <div className="daychips" role="group" aria-label="Choose a day">
          {eventName && <button type="button" className="daychip" aria-pressed={day === null} onClick={() => setDay(null)}><b>This event</b><small>{rm(eventRows.reduce((n, r) => n + r.total, 0))}</small></button>}
          {chips.map((d) => (
            <button key={d.day} type="button" className="daychip" aria-pressed={day === d.day} onClick={() => setDay(d.day)}>
              <b>{dayLabel(d.day, today)}</b><small>{d.day === day && !loading ? rm(sum) : report ? rm(d.total) : "..."}</small>
            </button>
          ))}
        </div>
        <label className="daypick"><span>Other date</span><input type="date" value={day ?? ""} max={today} min={dayKeyMY(Date.now() - 89 * 86400000)} onChange={(e) => { if (e.target.value) setDay(e.target.value); }} /></label>
      </div>
      {day && state === "offline" && <p className="daynote" role="status">No connection. This shows only the sales made on this device.</p>}
      {day && state === "error" && <p className="daynote" role="alert">{msg}</p>}
      <div className="kpis" aria-busy={loading}>
        <div className="kpi"><small>{day ? `Sales, ${title}` : `Taken at ${title}`}</small><strong>{loading ? "..." : rm(sum)}</strong></div>
        <div className="kpi"><small>Number of sales</small><strong>{loading ? "..." : rows.length}</strong></div>
        <div className="kpi"><small>{day && day !== today ? "Cash taken" : "Cash to count in the drawer"}</small><strong>{loading ? "..." : rm(by("cash"))}</strong></div>
      </div>
      <div className="card"><h2>By how they paid</h2><div className="bars">{bar("tng", "")}{bar("cash", "cash")}{bar("bank_transfer", "bank")}</div></div>
      {day && items.length > 0 && (
        <div className="card">
          <h2>Items sold</h2>
          <ul className="slist sold">
            {items.map((i) => (
              <li key={i.name}><div><strong>{i.qty} ×</strong> {i.name}</div><div className="a">{rm(i.amount)}</div></li>
            ))}
          </ul>
        </div>
      )}
      <div className="card">
        <h2>Sales</h2>
        {rows.length === 0 ? <p>{loading ? "Loading..." : day ? (day === today ? "No sales yet today." : "No sales on this day.") : "No sales at this event yet."}</p> : (
          <ul className="slist">
            {rows.map((r) => (
              <li key={r.id}>
                <div><strong>{r.no}</strong>{pendingIds.has(r.id) && <span className="tag q" style={{ marginLeft: 8 }}>waiting to sync</span>}</div>
                <div className="a">{rm(r.total)}</div>
                <div className="m">{r.items} {r.items === 1 ? "item" : "items"} · {r.method ? MNAME[r.method] ?? r.method : "?"}{r.event ? ` · ${r.event}` : ""}</div>
                <div className="m" style={{ justifySelf: "end" }}>{day ? "" : dateMY(r.at) + ", "}{timeMY(r.at)}</div>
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


/** First screen of the day: say what the till is open for, so the money lands under the right event. */
function OpenTill({ events, online, waiting, canInstall, isIos, promptInstall, onStart, onResume, onShop, onSignOut }: { events: EventRow[]; online: boolean; waiting: number; canInstall: boolean; isIos: boolean; promptInstall: () => Promise<boolean>; onStart: (name: string, place: string) => void; onResume: (e: EventRow) => void; onShop: () => void; onSignOut: () => void }) {
  const [name, setName] = useState("");
  const [place, setPlace] = useState("");
  const [install, setInstall] = useState(false);
  const open = events.filter((e) => !e.closedAt).slice(0, 6);
  return (
    <div className="opentill">
      <header className="ot-h">
        <div className="brand">3D <b>Ninjaz</b><span> POS</span></div>
        <span className="ot-conn"><i style={{ background: online ? undefined : "var(--amber)" }} />{online ? "Connected to store" : "Offline: sales are saved"}{waiting ? ` · ${waiting} waiting to sync` : ""}</span>
        <button type="button" className="signout" onClick={onSignOut}>Sign out</button>
      </header>
      <div className="ot-body">
        <form className="ot-card" onSubmit={(e) => { e.preventDefault(); onStart(name, place); }}>
          <h1>Open the till for an event</h1>
          <p>Every sale is counted under this name. You can add the stall fee and other costs in Accounting later to see the profit.</p>
          <div className="field"><label htmlFor="evn">Event name</label><input id="evn" type="text" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} autoComplete="off" autoCapitalize="words" enterKeyHint="next" placeholder="e.g. Sunway Pyramid bazaar" /></div>
          <div className="field"><label htmlFor="evp">Place (optional)</label><input id="evp" type="text" value={place} onChange={(e) => setPlace(e.target.value)} maxLength={120} autoComplete="off" autoCapitalize="words" enterKeyHint="go" /></div>
          <button type="submit" className="charge" disabled={!name.trim()}>Start event</button>
        </form>
        <div className="ot-side">
          {open.length > 0 && (
            <div className="ot-card">
              <h2>Carry on with an open event</h2>
              <ul className="ot-list">
                {open.map((e) => (
                  <li key={e.id}>
                    <button type="button" onClick={() => onResume(e)}>
                      <CalendarDays aria-hidden />
                      <span><b>{e.name}</b><small>{e.place ? e.place + " · " : ""}since {dateMY(e.startedAt)}</small></span>
                      <span className="amt"><strong>{rm(e.sales)}</strong><small>{e.saleCount} {e.saleCount === 1 ? "sale" : "sales"}</small></span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <button type="button" className="ot-shop" onClick={onShop}><Store aria-hidden /><span><b>Shop counter</b><small>Sell without an event</small></span><ChevronRight aria-hidden /></button>
          {canInstall && (
            <button type="button" className="ot-shop ot-install" onClick={async () => { if (!(await promptInstall())) setInstall(true); }}><Download aria-hidden /><span><b>Install app</b><small>Full screen, works with no signal</small></span><ChevronRight aria-hidden /></button>
          )}
        </div>
      </div>
      {install && <div className="scrim" onClick={(e) => { if (e.target === e.currentTarget) setInstall(false); }}><InstallSheet isIos={isIos} onClose={() => setInstall(false)} /></div>}
    </div>
  );
}

function EventSheet({ session, rows, takings, waiting, online, onSignOut, onInstall, onClose, onSwitch, onEnd, onTotals }: { session: TillSession; rows: TodayRow[]; takings: number; waiting: number; online: boolean; onSignOut: () => void; onInstall: (() => void) | null; onClose: () => void; onSwitch: () => void; onEnd: () => void; onTotals: () => void }) {
  const [armed, setArmed] = useState(false);
  const cash = rows.filter((r) => r.method === "cash").reduce((n, r) => n + r.total, 0);
  const isEvent = session.mode === "event";
  return (
    <div className="sheet" role="dialog" aria-modal="true" aria-label={isEvent ? "Event" : "Shop counter"}>
      <div className="sh-h"><h2>{isEvent ? session.name : "Shop counter"}</h2><button type="button" className="x" onClick={onClose} aria-label="Close"><X aria-hidden /></button></div>
      {isEvent ? (
        <>
          <p className="ev-sub">{session.place ? session.place + " · " : ""}Started {dateMY(session.startedAt)}, {timeMY(session.startedAt)}</p>
          <div className="kpis ev-k">
            <div className="kpi"><small>Taken so far</small><strong>{rm(takings)}</strong></div>
            <div className="kpi"><small>Sales</small><strong>{rows.length}</strong></div>
            <div className="kpi"><small>Cash in the drawer</small><strong>{rm(cash)}</strong></div>
          </div>
          {!online || waiting ? <p className="ev-note">{waiting ? `${waiting} ${waiting === 1 ? "sale is" : "sales are"} saved on this device and will reach the store when there is signal.` : "Offline. This shows the sales made on this device."}</p> : null}
          <button type="button" className="sm wide" onClick={onTotals}>See every sale</button>
          <button type="button" className="sm wide" onClick={onSwitch}>Switch to another event or the shop counter</button>
          <button type="button" className={`sm wide end${armed ? " arm" : ""}`} onClick={() => { if (armed) onEnd(); else { setArmed(true); window.setTimeout(() => setArmed(false), 4000); } }}>{armed ? "Tap again to end the event" : "End this event"}</button>
          <p className="ev-note">Ending keeps every sale. Add the event costs under Accounting, Events.</p>
        </>
      ) : (
        <>
          <p className="ev-sub">Sales are recorded as ordinary counter sales, not under an event.</p>
          <button type="button" className="charge" onClick={onSwitch}>Open the till for an event</button>
        </>
      )}
      {onInstall && <button type="button" className="sm wide" onClick={onInstall}><Download aria-hidden /> Install app on this device</button>}
      <button type="button" className="sm wide ev-out" onClick={onSignOut}>Sign out of the till</button>
    </div>
  );
}

/** iPad and iPhone have no install button of their own: show the three taps. Other browsers get their own steps. */
function InstallSheet({ isIos, onClose }: { isIos: boolean; onClose: () => void }) {
  return (
    <div className="sheet" role="dialog" aria-modal="true" aria-label="Install the till as an app">
      <div className="sh-h"><h2>Install the till as an app</h2><button type="button" className="x" onClick={onClose} aria-label="Close"><X aria-hidden /></button></div>
      {isIos ? (
        <>
          <p className="ev-sub">On this iPad or iPhone, in Safari:</p>
          <ol className="inst">
            <li><Share aria-hidden /><span>Tap the <b>Share</b> button. On an iPad it is at the top right, on an iPhone at the bottom.</span></li>
            <li><SquarePlus aria-hidden /><span>Choose <b>Add to Home Screen</b>. Scroll the list if you do not see it.</span></li>
            <li><Check aria-hidden /><span>Tap <b>Add</b>. Open <b>Ninjaz POS</b> from the home screen from now on.</span></li>
          </ol>
          <p className="ev-note">Open the app once while you have signal, so it can save the products. After that it sells with no signal and sends the sales when the signal is back.</p>
        </>
      ) : (
        <>
          <p className="ev-sub">In Chrome or Edge:</p>
          <ol className="inst">
            <li><Download aria-hidden /><span>Open the browser menu and choose <b>Install app</b> or <b>Add to Home screen</b>.</span></li>
            <li><Check aria-hidden /><span>Confirm. Open <b>Ninjaz POS</b> from the home screen or the apps list from now on.</span></li>
          </ol>
          <p className="ev-note">Open the app once while you have signal, so it can save the products.</p>
        </>
      )}
      <button type="button" className="charge" onClick={onClose}>Done</button>
    </div>
  );
}
