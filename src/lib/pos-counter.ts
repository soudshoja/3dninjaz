import "server-only";
import { and, asc, desc, eq, gte, inArray, ne, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { account, categories, orders, orderItems, posEvents, products, productVariants, user } from "@/lib/db/schema";
import { ensureTiers } from "@/lib/config-fields";
import { createPosOrder, type PosLine } from "@/actions/admin-pos";
import { sendInvoiceViaWhatsApp } from "@/actions/admin-orders";
import { normalizeMsisdn } from "@/lib/whatsapp/events";
import { formatOrderNumber } from "@/lib/orders";
import { pickImage } from "@/lib/image-manifest";
import { PAYMENT_METHODS, type PaymentMethod } from "@/lib/accounting-types";
import { storeDateParts } from "@/lib/format";
import { clampClientTime, ensurePosEvent, isUuid } from "@/lib/pos-events";
import { inTillContext } from "@/lib/pos-device";

/** Shown as the customer name on counter-sale orders; also how Today finds them. */
export const COUNTER_NAME = "Counter sale";
const COUNTER_EMAIL = "counter-sales@3dninjaz.local";
/** Names the counter till offers. Widen this to add products to the till. */
// Keyboard clickers are sold from the bazaar price list below (the sign's
// prices differ from the store's), so the store products are not offered here.
const COUNTER_RANGE = /lunch\s*box|bento/i;

/**
 * Bazaar price-list items that are sold at the counter only and are not store
 * products (owner's printed price list, 2026-12). Each option is one fixed
 * price, sold as a named custom line, so the receipt and the event report show
 * exactly what the sign says. They carry no product cost: enter the cost of
 * these under the event's costs in Accounting.
 */
const COUNTER_PRICE_LIST: CounterProduct[] = [
  {
    // Clicker Price List sign: 3 slot RM11, then RM2 per extra slot, up to 8.
    id: "till:clicker", name: "Clicker", image: null, mode: "deal", price: null, category: "Clicker",
    options: [3, 4, 5, 6, 7, 8].map((n) => ({ key: String(n), label: `${n} slot`, price: 5 + 2 * n, lineName: `Clicker ${n} slot` })),
  },
  {
    // Added to a clicker, one tap per keycap.
    id: "till:keycaps", name: "Extra Keycaps", image: null, mode: "deal", price: null, category: "Clicker",
    options: [
      { key: "themed", label: "Themed", price: 1, lineName: "Themed Keycap" },
      { key: "food", label: "Food", price: 0.5, lineName: "Extra Food Keycap" },
    ],
  },
  {
    id: "till:special-clickers", name: "Special Clickers", image: null, mode: "deal", price: null, category: "Clicker",
    options: [
      { key: "christmas-house", label: "Christmas House", price: 50, lineName: "Christmas Clicker House" },
      { key: "harry-potter", label: "Harry Potter", price: 50, lineName: "Harry Potter Clicker" },
      { key: "dunkin-donut", label: "Dunkin Donut", price: 35, lineName: "Dunkin Donut Clicker" },
      { key: "matcha-girlie", label: "Matcha Girlie", price: 6, lineName: "Matcha Girlie Clicker" },
      { key: "macaroon", label: "Macaroon", price: 6, lineName: "Macaroon Clicker" },
    ],
  },
  {
    // Charm Keychain sign: rope, ring, 3 charms and a name of up to 7 letters.
    id: "till:charm-keychain", name: "Charm Keychain", image: null, mode: "deal", price: null, category: "Keychain",
    options: [{ key: "1", label: "3 charms + name", price: 20, lineName: "Charm Keychain (3 charms + name)" }],
  },
  {
    id: "till:bento", name: "Bento", image: "/pos-icons/bento.webp", mode: "deal", price: null, category: "Bento",
    options: [
      { key: "1", label: "Single", price: 12, lineName: "Single Bento" },
      { key: "2", label: "Double", price: 15, lineName: "Double Bento" },
      { key: "4", label: "Four", price: 30, lineName: "Four Bento" },
    ],
  },
  {
    id: "till:retro-lunchbox", name: "Retro Lunchbox", image: null, mode: "deal", price: null, category: "Bento",
    options: [
      { key: "1", label: "One", price: 40, lineName: "Retro Lunchbox" },
      { key: "2", label: "Two", price: 70, lineName: "Retro Lunchbox x2 (buy two)" },
    ],
  },
];

/**
 * The shared system customer every counter sale belongs to. THIS (userId), not the
 * editable shipping name, is what marks an order as a counter sale. Null until the
 * first sale, and null (fail closed) if the row ever gained a login.
 */
async function counterUserId(): Promise<string | null> {
  const [u] = await db.select({ id: user.id }).from(user).where(eq(user.email, COUNTER_EMAIL)).limit(1);
  if (!u) return null;
  const [login] = await db.select({ id: account.id }).from(account).where(eq(account.userId, u.id)).limit(1);
  return login ? null : u.id;
}

import type { CounterOption, CounterProduct, CounterReport } from "@/lib/pos-counter-types";
export type { CounterOption, CounterProduct, CounterReport };

function firstImage(images: unknown, thumbnailIndex: number | null): string | null {
  try {
    const raw = typeof images === "string" ? JSON.parse(images) : images;
    const arr = Array.isArray(raw) ? raw : [];
    const entry = arr[typeof thumbnailIndex === "number" ? thumbnailIndex : 0] ?? arr[0];
    if (typeof entry === "string") return entry;
    if (entry && typeof entry === "object" && "url" in entry) return String((entry as { url: unknown }).url);
  } catch {
    /* no image */
  }
  return null;
}

/** Small webp for the till grid (smallest variant of at least ~300px wide), else the fallback. */
async function tillThumb(url: string | null): Promise<string | null> {
  if (!url) return null;
  try {
    const pic = await pickImage(url);
    const webp = pic.sources.find((x) => x.type === "image/webp");
    if (webp) {
      const opts = webp.srcSet.split(",").map((p) => p.trim().split(/\s+/)).map(([u, w]) => ({ u, w: parseInt(w, 10) || 0 }));
      opts.sort((a, b) => a.w - b.w);
      const hit = opts.find((o) => o.w >= 300) ?? opts[opts.length - 1];
      if (hit?.u) return hit.u;
    }
    return pic.fallbackSrc || null;
  } catch {
    return null;
  }
}

/** Active, not sold-out products shaped for the till. Manual multi-query (MariaDB: no LATERAL). */
export async function getCounterCatalog(): Promise<CounterProduct[]> {
  const rows = await db
    .select({
      id: products.id,
      name: products.name,
      type: products.productType,
      images: products.images,
      thumbnailIndex: products.thumbnailIndex,
      priceTiers: products.priceTiers,
      unitField: products.unitField,
      categoryId: products.categoryId,
    })
    .from(products)
    .where(and(eq(products.isActive, true), eq(products.soldOut, false)))
    .orderBy(asc(products.name))
    .limit(300);
  // The till sells these only: the Lunchbox (Bento) Clicker and the Keyboard Clickers
  // (square and round). Name keychains (priced by letters) are not part of it.
  const sold = rows.filter((r) => COUNTER_RANGE.test(r.name) && r.unitField !== "name");
  rows.length = 0;
  rows.push(...sold);
  if (!rows.length) return [...COUNTER_PRICE_LIST];

  const catRows = await db.select({ id: categories.id, name: categories.name }).from(categories);
  const catName = new Map(catRows.map((c) => [c.id, c.name]));

  const variants = await db
    .select({
      id: productVariants.id,
      productId: productVariants.productId,
      price: productVariants.price,
      salePrice: productVariants.salePrice,
      saleFrom: productVariants.saleFrom,
      saleTo: productVariants.saleTo,
      inStock: productVariants.inStock,
      labelCache: productVariants.labelCache,
    })
    .from(productVariants)
    .where(inArray(productVariants.productId, rows.map((r) => r.id)));
  const byProduct = new Map<string, typeof variants>();
  for (const v of variants) {
    const list = byProduct.get(v.productId) ?? [];
    list.push(v);
    byProduct.set(v.productId, list);
  }

  const now = new Date();
  const out: CounterProduct[] = [];
  for (const r of rows) {
    const image = await tillThumb(firstImage(r.images, r.thumbnailIndex));
    const tiers = ensureTiers(r.priceTiers);
    const tierKeys = Object.keys(tiers).map(Number).filter((n) => Number.isInteger(n) && n > 0).sort((a, b) => a - b);
    const category = (r.categoryId && catName.get(r.categoryId)) || "Other";
    if (tierKeys.length === 1) {
      const n = tierKeys[0];
      out.push({ id: r.id, name: r.name, image, mode: "single", tierBased: true, price: tiers[String(n)], category, options: [{ key: String(n), label: "", price: tiers[String(n)] }] });
      continue;
    }
    if (tierKeys.length > 1) {
      const noun = r.unitField === "name" ? "letter" : "keycap";
      out.push({
        id: r.id, name: r.name, image, mode: "tier", price: null, category,
        options: tierKeys.map((n) => ({ key: String(n), label: `${n} ${noun}${n === 1 ? "" : "s"}`, price: tiers[String(n)] })),
      });
      continue;
    }
    const vs = (byProduct.get(r.id) ?? []).filter((v) => v.inStock);
    if (!vs.length) continue;
    const priced = vs.map((v) => {
      const onSale = v.salePrice !== null && (!v.saleFrom || v.saleFrom <= now) && (!v.saleTo || v.saleTo >= now);
      return { key: v.id, label: v.labelCache?.trim() || "Standard", price: parseFloat(onSale ? v.salePrice! : v.price) };
    });
    if (priced.length === 1) {
      out.push({ id: r.id, name: r.name, image, mode: "single", options: [{ key: priced[0].key, label: priced[0].label, price: priced[0].price }], price: priced[0].price, category });
    } else {
      out.push({ id: r.id, name: r.name, image, mode: "variant", options: priced, price: null, category });
    }
  }
  out.push(...COUNTER_PRICE_LIST);
  return out;
}

export type CounterSaleInput = {
  /** Client UUID: retrying the same sale never creates a second order. */
  id: string;
  method: PaymentMethod;
  /** When the sale was rung up on the till (ms). A queued sale can arrive hours later. */
  at?: number;
  /** The event the till was open for, if any. The store creates it on first sight. */
  event?: { id: string; name: string; startedAt?: number } | null;
  lines: Array<
    | { kind: "tier"; productId: string; count: number; qty: number }
    | { kind: "variant"; productId: string; variantId: string; qty: number }
    | { kind: "custom"; name: string; price: number; qty: number }
  >;
};
export type CounterSaleResult =
  | { ok: true; orderId: string; orderNumber: string; total: number }
  | { ok: false; error: string };

export async function createCounterSale(input: CounterSaleInput): Promise<CounterSaleResult> {
  if (!(PAYMENT_METHODS as readonly string[]).includes(input.method)) return { ok: false, error: "Invalid payment method." };
  if (!Array.isArray(input.lines) || input.lines.length === 0 || input.lines.length > 60) return { ok: false, error: "Empty sale." };

  const lines: PosLine[] = [];
  for (const l of input.lines) {
    const qty = Number(l.qty);
    if (!Number.isInteger(qty) || qty < 1 || qty > 99) return { ok: false, error: "Invalid quantity." };
    if (l.kind === "tier") lines.push({ kind: "counter_tier", productId: l.productId, quantity: qty, unitCount: Number(l.count) });
    else if (l.kind === "variant") lines.push({ kind: "stocked", productId: l.productId, variantId: l.variantId, quantity: qty });
    else if (l.kind === "custom") {
      const price = Number(l.price);
      if (!Number.isFinite(price) || price < 0 || price > 100000) return { ok: false, error: "Invalid custom price." };
      lines.push({ kind: "free_text", name: String(l.name ?? "").slice(0, 120) || "Custom item", quantity: qty, unitPrice: price });
    } else return { ok: false, error: "Invalid line." };
  }

  // The client id doubles as the order id. A retry of OUR sale is fine; an id that
  // belongs to any other order must never be touched.
  const [existing] = await db
    .select({ id: orders.id, userId: orders.userId })
    .from(orders)
    .where(eq(orders.id, input.id))
    .limit(1);
  if (existing && existing.userId !== (await counterUserId())) return { ok: false, error: "Invalid sale id." };

  const res = await createPosOrder({
    orderId: input.id,
    counterSale: true,
    handDelivery: true,
    paymentMethod: input.method,
    lines,
    customer: { name: COUNTER_NAME, phone: "", addressLine1: "Counter sale", city: "-", state: "-", postcode: "-" },
  });
  if (!res.ok) return res;

  // Paid and handed over on the spot. Direct update on purpose: the normal
  // paid transition messages the customer, and the receipt is sent on request.
  const ownerId = await counterUserId();
  if (!ownerId) return { ok: false, error: "Counter customer is not set up correctly." };
  // The status guard makes this run once per sale, so a retry never moves the
  // sale's time or event. The sale is dated when it was rung up, not when it
  // reached the store, so an offline bazaar day lands on the right date.
  const soldAt = clampClientTime(input.at);
  let eventId: string | null = null;
  if (input.event && isUuid(input.event.id)) {
    eventId = (await ensurePosEvent(input.event.id, input.event.name, input.event.startedAt)) ? input.event.id : null;
  }
  await db
    .update(orders)
    .set({
      status: "delivered",
      amountPaid: sql`${orders.totalAmount}`,
      posEventId: eventId,
      ...(soldAt ? { createdAt: soldAt } : {}),
    })
    .where(and(eq(orders.id, res.orderId), eq(orders.userId, ownerId), inArray(orders.status, ["pending", "paid"])));

  const [o] = await db.select({ total: orders.totalAmount }).from(orders).where(eq(orders.id, res.orderId)).limit(1);
  return { ok: true, orderId: res.orderId, orderNumber: res.orderNumber, total: Number(o?.total ?? 0) };
}

/**
 * A till device (no admin login) may only add a number or send a receipt for a
 * sale of the last few days: the till's own queue never holds older ones.
 */
const TILL_SALE_WINDOW_MS = 8 * 24 * 3600 * 1000;
function tillMayTouch(createdAt: Date): boolean {
  return !inTillContext() || Date.now() - createdAt.getTime() <= TILL_SALE_WINDOW_MS;
}

/** Keep the customer's number on a counter sale (no message is sent). */
export async function saveCounterPhone(orderId: string, phone: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const msisdn = normalizeMsisdn(phone);
  if (!msisdn) return { ok: false, error: "That phone number does not look right." };
  const ownerId = await counterUserId();
  if (!ownerId) return { ok: false, error: "Sale not found." };
  const [o] = await db.select({ id: orders.id, createdAt: orders.createdAt }).from(orders).where(and(eq(orders.id, orderId), eq(orders.userId, ownerId))).limit(1);
  if (!o || !tillMayTouch(o.createdAt)) return { ok: false, error: "Sale not found." };
  await db.update(orders).set({ shippingPhone: msisdn }).where(and(eq(orders.id, orderId), eq(orders.userId, ownerId)));
  return { ok: true };
}

export async function sendCounterReceipt(orderId: string, phone: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const msisdn = normalizeMsisdn(phone);
  if (!msisdn) return { ok: false, error: "That phone number does not look right." };
  const ownerId = await counterUserId();
  const [o] = await db
    .select({ id: orders.id, userId: orders.userId, createdAt: orders.createdAt })
    .from(orders)
    .where(eq(orders.id, orderId))
    .limit(1);
  if (!o || !ownerId || o.userId !== ownerId || !tillMayTouch(o.createdAt)) return { ok: false, error: "Sale not found." };
  await db.update(orders).set({ shippingPhone: msisdn }).where(eq(orders.id, orderId));
  return sendInvoiceViaWhatsApp(orderId);
}

export type CounterTodaySale = { id: string; no: string; total: number; method: string | null; items: number; at: string };
/** Today's counter sales, or every sale of one event when an event id is given. */
export async function getCounterToday(eventId?: string | null): Promise<CounterTodaySale[]> {
  const ownerId = await counterUserId();
  if (!ownerId) return [];
  if (eventId && !isUuid(eventId)) return [];
  // Start of today in Malaysia time, expressed as a UTC instant (server runs UTC).
  const { year, month, day } = storeDateParts(new Date());
  const since = new Date(Date.UTC(year, month - 1, day, 0, 0, 0) - 8 * 3600 * 1000);
  const rows = await db
    .select({ id: orders.id, total: orders.totalAmount, method: orders.paymentMethod, at: orders.createdAt })
    .from(orders)
    .where(and(eq(orders.userId, ownerId), eventId ? eq(orders.posEventId, eventId) : gte(orders.createdAt, since)))
    .orderBy(desc(orders.createdAt))
    .limit(eventId ? 2000 : 200);
  if (!rows.length) return [];
  const items = await db
    .select({ orderId: orderItems.orderId, n: sql<number>`SUM(${orderItems.quantity})` })
    .from(orderItems)
    .where(inArray(orderItems.orderId, rows.map((r) => r.id)))
    .groupBy(orderItems.orderId);
  const n = new Map(items.map((i) => [i.orderId, Number(i.n)]));
  return rows.map((r) => ({ id: r.id, no: formatOrderNumber(r.id), total: Number(r.total), method: r.method, items: n.get(r.id) ?? 0, at: r.at.toISOString() }));
}

/** How far back the till can look. Older days are in Accounting. */
const REPORT_DAYS = 90;
/** The latest sales listed under a report. Totals always count every sale. */
const REPORT_ROWS = 200;
const DAY_MS = 24 * 3600 * 1000;
const MYT_MS = 8 * 3600 * 1000;

/**
 * Counter sales for the till, by event and by day (Malaysia time).
 *
 * event: "all" (every event together), "shop" (no event), one event id, or
 * "any" (events and shop, what the till asked for before events were a filter).
 * day: "all" for the whole window, or YYYY-MM-DD.
 *
 * Cancelled sales are left out. Null when a filter is not valid or the day is
 * outside the window the till may see.
 */
export async function getCounterReport(event: string, day: string): Promise<CounterReport | null> {
  if (!["all", "shop", "any"].includes(event) && !isUuid(event)) return null;
  const { year, month, day: d } = storeDateParts(new Date());
  const today = Date.UTC(year, month - 1, d) - MYT_MS;
  const oldest = today - (REPORT_DAYS - 1) * DAY_MS;
  if (day !== "all") {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
    const start = Date.parse(`${day}T00:00:00Z`) - MYT_MS;
    if (!Number.isFinite(start) || start < oldest || start > today) return null;
  }
  const out: CounterReport = { event, day, all: { total: 0, sales: 0 }, shop: { total: 0, sales: 0 }, events: [], days: [], total: 0, count: 0, pay: {}, items: [], sales: [] };
  const ownerId = await counterUserId();
  if (!ownerId) return out;

  const mine = and(eq(orders.userId, ownerId), ne(orders.status, "cancelled"), gte(orders.createdAt, new Date(oldest)));
  const [rows, evs] = await Promise.all([
    db
      .select({ id: orders.id, total: orders.totalAmount, method: orders.paymentMethod, at: orders.createdAt, eventId: orders.posEventId })
      .from(orders)
      .where(mine)
      .orderBy(desc(orders.createdAt)),
    db.select().from(posEvents).orderBy(desc(posEvents.startedAt)).limit(100),
  ]);

  // Times are stored in UTC; the shop's day is UTC+8 (no daylight saving).
  const dayOf = (at: Date) => new Date(at.getTime() + MYT_MS).toISOString().slice(0, 10);
  const inEvent = (id: string | null) => (event === "any" ? true : event === "all" ? id !== null : event === "shop" ? id === null : id === event);
  const perEvent = new Map<string, { total: number; sales: number }>();
  const perDay = new Map<string, { total: number; sales: number }>();
  const add = (t: { total: number; sales: number }, v: number) => { t.total += v; t.sales += 1; };
  const picked: typeof rows = [];
  for (const r of rows) {
    const v = Number(r.total);
    const k = dayOf(r.at);
    const dayHit = day === "all" || k === day;
    const eventHit = inEvent(r.eventId);
    if (dayHit) {
      if (r.eventId) {
        const t = perEvent.get(r.eventId) ?? { total: 0, sales: 0 };
        add(t, v); perEvent.set(r.eventId, t); add(out.all, v);
      } else add(out.shop, v);
    }
    if (eventHit) {
      const t = perDay.get(k) ?? { total: 0, sales: 0 };
      add(t, v); perDay.set(k, t);
    }
    if (dayHit && eventHit) {
      picked.push(r);
      out.total += v; out.count += 1;
      const m = r.method ?? "other";
      out.pay[m] = (out.pay[m] ?? 0) + v;
    }
  }
  const name = new Map(evs.map((e) => [e.id, e.name]));
  out.events = evs.map((e) => ({ id: e.id, name: e.name, startedAt: e.startedAt.toISOString(), closedAt: e.closedAt ? e.closedAt.toISOString() : null, ...(perEvent.get(e.id) ?? { total: 0, sales: 0 }) }));
  out.days = [...perDay].map(([k, t]) => ({ day: k, ...t }));
  if (!picked.length) return out;

  const shown = picked.slice(0, REPORT_ROWS);
  const count = new Map<string, number>();
  const items = new Map<string, { name: string; qty: number; amount: number }>();
  const shownIds = new Set(shown.map((r) => r.id));
  // In blocks: a long report can hold more ids than one statement should carry.
  for (let i = 0; i < picked.length; i += 1000) {
    const lines = await db
      .select({ orderId: orderItems.orderId, name: orderItems.productName, label: orderItems.variantLabel, qty: orderItems.quantity, unit: orderItems.unitPrice })
      .from(orderItems)
      .where(inArray(orderItems.orderId, picked.slice(i, i + 1000).map((r) => r.id)));
    for (const l of lines) {
      if (shownIds.has(l.orderId)) count.set(l.orderId, (count.get(l.orderId) ?? 0) + l.qty);
      const n = l.label ? `${l.name} (${l.label})` : l.name;
      const it = items.get(n) ?? { name: n, qty: 0, amount: 0 };
      it.qty += l.qty;
      it.amount += l.qty * Number(l.unit);
      items.set(n, it);
    }
  }
  out.items = [...items.values()].sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name));
  out.sales = shown.map((r) => ({
    id: r.id, no: formatOrderNumber(r.id), total: Number(r.total), method: r.method, items: count.get(r.id) ?? 0,
    at: r.at.toISOString(), event: r.eventId ? name.get(r.eventId) ?? null : null,
  }));
  return out;
}
