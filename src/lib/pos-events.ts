import "server-only";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { expenses, orderItems, orders, posEvents, products } from "@/lib/db/schema";
import { ensureTiers } from "@/lib/config-fields";
import { resolveUnitCosts } from "@/lib/product-cost";
import { toCostString } from "@/lib/product-cost-math";
import { productSalesOf } from "@/lib/accounting-math";

/**
 * POS events: a bazaar, fair or pop-up the counter till is opened for.
 *
 * The till makes the event id itself (it may be offline), then every sale
 * carries { id, name } so the store can create the event row the first time
 * it hears about it. Money for an event = its paid counter sales. Costs for an
 * event = product cost of what was sold + expenses entered against the event.
 *
 * MariaDB: no LATERAL, and orders (latin1) vs pos_events (utf8mb4) must not be
 * joined in SQL. Everything here is separate queries joined in memory.
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string => typeof v === "string" && UUID_RE.test(v);

const num = (v: string | number | null | undefined) => {
  const n = typeof v === "number" ? v : Number.parseFloat(v ?? "");
  return Number.isFinite(n) ? n : 0;
};
const round2 = (n: number) => Math.round(n * 100) / 100;

/** A time the till reported. Never in the future, never older than 60 days. */
export function clampClientTime(ms: unknown, now = Date.now()): Date | null {
  const n = typeof ms === "number" ? ms : Number(ms);
  if (!Number.isFinite(n) || n <= 0) return null;
  // A till can be offline for a whole event, not for months: a week is the limit.
  const min = now - 7 * 24 * 3600 * 1000;
  return new Date(Math.min(now, Math.max(min, n)));
}

export type PosEventInput = {
  id: string;
  name: string;
  place?: string | null;
  /** ms since epoch, from the till's clock. */
  startedAt?: number | null;
  /** ms = ended at that time, null = open again, undefined = leave as it is. */
  closedAt?: number | null;
  /**
   * True only for a deliberate rename (Accounting). The till keeps the name it
   * had when it was opened, so its later messages must not undo a rename.
   */
  rename?: boolean;
};

const cleanName = (v: unknown) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, 80);
const cleanPlace = (v: unknown) => {
  const s = String(v ?? "").replace(/\s+/g, " ").trim().slice(0, 120);
  return s || null;
};

/**
 * Create the event if the store has never seen it, otherwise update only what
 * was sent. Safe to call again and again with the same input.
 */
export async function upsertPosEvent(input: PosEventInput): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!input || typeof input !== "object") return { ok: false, error: "Bad request." };
  if (!isUuid(input.id)) return { ok: false, error: "Invalid event id." };
  const name = cleanName(input.name);
  if (!name) return { ok: false, error: "Give the event a name." };
  const place = cleanPlace(input.place);
  const startedAt = clampClientTime(input.startedAt) ?? new Date();
  const closedAt = input.closedAt == null ? null : clampClientTime(input.closedAt) ?? new Date();

  const [existing] = await db.select({ id: posEvents.id }).from(posEvents).where(eq(posEvents.id, input.id)).limit(1);
  if (!existing) {
    try {
      await db.insert(posEvents).values({ id: input.id, name, place, startedAt, closedAt });
      return { ok: true };
    } catch (e) {
      // Two devices syncing the same new event at once: the other one won.
      if ((e as { code?: string })?.code !== "ER_DUP_ENTRY") throw e;
    }
  }
  // The store already has this event: change only what was asked for.
  const set: Partial<typeof posEvents.$inferInsert> = {};
  if (input.rename) {
    set.name = name;
    if (input.place !== undefined) set.place = place;
  }
  if (input.closedAt !== undefined) set.closedAt = closedAt;
  if (Object.keys(set).length) await db.update(posEvents).set(set).where(eq(posEvents.id, input.id));
  return { ok: true };
}

/**
 * Make sure the event a sale names exists. Never renames or reopens an event
 * the store already has: an old queued sale must not undo a later change.
 */
export async function ensurePosEvent(id: string, name: string, startedAt?: number | null): Promise<boolean> {
  if (!isUuid(id)) return false;
  const [existing] = await db.select({ id: posEvents.id }).from(posEvents).where(eq(posEvents.id, id)).limit(1);
  if (existing) return true;
  try {
    await db.insert(posEvents).values({
      id,
      name: cleanName(name) || "Event",
      startedAt: clampClientTime(startedAt) ?? new Date(),
    });
  } catch (e) {
    if ((e as { code?: string })?.code !== "ER_DUP_ENTRY") throw e;
  }
  return true;
}

type OrderRow = {
  id: string;
  eventId: string | null;
  createdAt: Date;
  amountPaid: number;
  refunded: number;
  shipping: number;
  extraCost: number;
  method: string | null;
};

async function paidOrdersFor(eventIds: string[]): Promise<OrderRow[]> {
  if (!eventIds.length) return [];
  const rows = await db
    .select({
      id: orders.id,
      eventId: orders.posEventId,
      createdAt: orders.createdAt,
      amountPaid: orders.amountPaid,
      refunded: orders.refundedAmount,
      shipping: orders.shippingCost,
      extraCost: orders.extraCost,
      method: orders.paymentMethod,
    })
    .from(orders)
    .where(and(inArray(orders.posEventId, eventIds), sql`CAST(${orders.amountPaid} AS DECIMAL(12,2)) > 0`));
  return rows.map((r) => ({
    id: r.id,
    eventId: r.eventId,
    createdAt: r.createdAt,
    amountPaid: num(r.amountPaid),
    refunded: num(r.refunded),
    shipping: num(r.shipping),
    extraCost: num(r.extraCost),
    method: r.method,
  }));
}

/** Same product-sales figure the accounting pages use. */
const salesOf = (o: OrderRow) => productSalesOf(o);

export type PosEventSummary = {
  id: string;
  name: string;
  place: string | null;
  startedAt: string;
  closedAt: string | null;
  sales: number;
  saleCount: number;
};

/** Newest events first, each with what it has taken so far. */
export async function listPosEvents(limit = 40): Promise<PosEventSummary[]> {
  const evs = await db.select().from(posEvents).orderBy(desc(posEvents.startedAt)).limit(limit);
  if (!evs.length) return [];
  const os = await paidOrdersFor(evs.map((e) => e.id));
  const tot = new Map<string, { sales: number; n: number }>();
  for (const o of os) {
    if (!o.eventId) continue;
    const t = tot.get(o.eventId) ?? { sales: 0, n: 0 };
    t.sales += salesOf(o);
    t.n += 1;
    tot.set(o.eventId, t);
  }
  return evs.map((e) => ({
    id: e.id,
    name: e.name,
    place: e.place,
    startedAt: e.startedAt.toISOString(),
    closedAt: e.closedAt ? e.closedAt.toISOString() : null,
    sales: round2(tot.get(e.id)?.sales ?? 0),
    saleCount: tot.get(e.id)?.n ?? 0,
  }));
}

/** Event costs entered in Accounting, summed per event. */
export async function posEventCostTotals(eventIds: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (!eventIds.length) return out;
  const rows = await db
    .select({ id: expenses.posEventId, total: sql<string>`COALESCE(SUM(${expenses.amount}), 0)` })
    .from(expenses)
    .where(inArray(expenses.posEventId, eventIds))
    .groupBy(expenses.posEventId);
  for (const r of rows) if (r.id) out.set(r.id, round2(num(r.total)));
  return out;
}

type LineRow = {
  id: string;
  orderId: string;
  productId: string;
  variantId: string;
  name: string;
  label: string | null;
  quantity: number;
  lineTotal: number;
  unitCost: number | null;
  config: string | null;
};

async function linesFor(orderIds: string[]): Promise<LineRow[]> {
  const out: LineRow[] = [];
  for (let i = 0; i < orderIds.length; i += 500) {
    const rows = await db
      .select({
        id: orderItems.id,
        orderId: orderItems.orderId,
        productId: orderItems.productId,
        variantId: orderItems.variantId,
        name: orderItems.productName,
        label: orderItems.variantLabel,
        quantity: orderItems.quantity,
        lineTotal: orderItems.lineTotal,
        unitCost: orderItems.unitCost,
        config: orderItems.configurationData,
      })
      .from(orderItems)
      .where(inArray(orderItems.orderId, orderIds.slice(i, i + 500)));
    for (const r of rows) {
      out.push({ ...r, quantity: r.quantity ?? 0, lineTotal: num(r.lineTotal), unitCost: r.unitCost == null ? null : num(r.unitCost) });
    }
  }
  return out;
}

function configValues(raw: string | null): Record<string, string> | null {
  if (!raw) return null;
  try {
    const p = JSON.parse(raw) as { values?: Record<string, string> };
    return p?.values && typeof p.values === "object" ? p.values : null;
  } catch {
    return null;
  }
}

/**
 * Today's product cost for lines that were sold before a cost was entered.
 * Counter keycap lines keep their count only in the label ("3 keycaps").
 */
async function currentCosts(lines: LineRow[]): Promise<(number | null)[]> {
  if (!lines.length) return [];
  // A product with a single price tier is sold with no label, so its count
  // (for example a fixed 3-keycap keychain) comes from the product itself.
  const unlabelled = [...new Set(lines.filter((l) => !l.label && !l.config && UUID_RE.test(l.productId)).map((l) => l.productId))];
  const soleTier = new Map<string, number>();
  if (unlabelled.length) {
    const rows = await db.select({ id: products.id, priceTiers: products.priceTiers }).from(products).where(inArray(products.id, unlabelled));
    for (const r of rows) {
      const keys = Object.keys(ensureTiers(r.priceTiers)).map(Number).filter((n) => Number.isInteger(n) && n > 0);
      if (keys.length === 1) soleTier.set(r.id, keys[0]);
    }
  }
  const resolved = await resolveUnitCosts(
    lines.map((l) => {
      const m = /^(\d+)\s/.exec(l.label ?? "");
      return {
        productId: UUID_RE.test(l.productId) ? l.productId : null,
        variantId: UUID_RE.test(l.variantId) ? l.variantId : null,
        unitCount: m ? Number(m[1]) : soleTier.get(l.productId) ?? null,
        configValues: configValues(l.config),
      };
    }),
  );
  return resolved.map((r) => r.unitCost);
}

export type PosEventProductRow = {
  key: string;
  name: string;
  label: string | null;
  quantity: number;
  sales: number;
  /** Cost of the units sold, or null when no cost is known for this product. */
  cost: number | null;
};
export type PosEventCostRow = {
  id: string;
  date: string;
  note: string | null;
  category: string;
  amount: number;
  paidFrom: string;
};
export type PosEventReport = {
  event: { id: string; name: string; place: string | null; startedAt: string; closedAt: string | null };
  sales: number;
  saleCount: number;
  itemCount: number;
  byMethod: { method: string; amount: number; count: number }[];
  byDay: { day: string; amount: number; count: number }[];
  products: PosEventProductRow[];
  /** Cost of the goods sold, using the saved cost or today's product cost. */
  productCost: number;
  /** Lines whose cost is not saved on the sale yet (today's cost was used). */
  unsavedCostLines: number;
  /** Lines with no cost at all: enter the product cost to complete the profit. */
  missingCostLines: number;
  lineCount: number;
  costs: PosEventCostRow[];
  eventCosts: number;
  /** Customer numbers collected at the till, newest first, one row per number. */
  phones: { phone: string; lastAt: string; sales: number; spent: number }[];
  /** sales - productCost - eventCosts. */
  profit: number;
  /** True when every line sold has a cost, so the profit is complete. */
  profitComplete: boolean;
};

const dayMY = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: "Asia/Kuala_Lumpur" });

export async function getPosEventReport(id: string): Promise<PosEventReport | null> {
  if (!isUuid(id)) return null;
  const [ev] = await db.select().from(posEvents).where(eq(posEvents.id, id)).limit(1);
  if (!ev) return null;

  const os = await paidOrdersFor([id]);
  const lines = await linesFor(os.map((o) => o.id));
  const unsaved = lines.filter((l) => l.unitCost == null);
  const nowCosts = await currentCosts(unsaved);
  const fallback = new Map(unsaved.map((l, i) => [l.id, nowCosts[i]]));

  let sales = 0;
  let extra = 0;
  const methods = new Map<string, { amount: number; count: number }>();
  const days = new Map<string, { amount: number; count: number }>();
  for (const o of os) {
    const s = salesOf(o);
    sales += s;
    extra += o.extraCost;
    const m = methods.get(o.method ?? "other") ?? { amount: 0, count: 0 };
    m.amount += s;
    m.count += 1;
    methods.set(o.method ?? "other", m);
    const dk = dayMY(o.createdAt);
    const d = days.get(dk) ?? { amount: 0, count: 0 };
    d.amount += s;
    d.count += 1;
    days.set(dk, d);
  }

  let productCost = extra;
  let itemCount = 0;
  let missing = 0;
  const prods = new Map<string, PosEventProductRow>();
  for (const l of lines) {
    const unit = l.unitCost ?? fallback.get(l.id) ?? null;
    itemCount += l.quantity;
    if (unit == null) missing += 1;
    else productCost += unit * l.quantity;
    const key = `${l.productId}|${l.name}|${l.label ?? ""}`;
    const p = prods.get(key) ?? { key, name: l.name, label: l.label, quantity: 0, sales: 0, cost: 0 };
    p.quantity += l.quantity;
    p.sales += l.lineTotal;
    p.cost = unit == null || p.cost == null ? null : p.cost + unit * l.quantity;
    prods.set(key, p);
  }

  const phoneRows = await db
    .select({ id: orders.id, phone: orders.shippingPhone })
    .from(orders)
    .where(eq(orders.posEventId, id));
  const phoneOf = new Map(phoneRows.map((r) => [r.id, (r.phone ?? "").trim()]));
  const byPhone = new Map<string, { phone: string; last: Date; sales: number; spent: number }>();
  for (const o of os) {
    const ph = phoneOf.get(o.id);
    if (!ph) continue;
    const c = byPhone.get(ph) ?? { phone: ph, last: o.createdAt, sales: 0, spent: 0 };
    c.sales += 1;
    c.spent += salesOf(o);
    if (o.createdAt > c.last) c.last = o.createdAt;
    byPhone.set(ph, c);
  }

  const costRows = await db
    .select({
      id: expenses.id,
      date: expenses.expenseDate,
      note: expenses.note,
      category: expenses.category,
      amount: expenses.amount,
      paidFrom: expenses.paidFrom,
    })
    .from(expenses)
    .where(eq(expenses.posEventId, id))
    .orderBy(desc(expenses.expenseDate));
  const costs = costRows.map((c) => ({ ...c, amount: num(c.amount) }));
  const eventCosts = costs.reduce((n, c) => n + c.amount, 0);

  return {
    event: {
      id: ev.id,
      name: ev.name,
      place: ev.place,
      startedAt: ev.startedAt.toISOString(),
      closedAt: ev.closedAt ? ev.closedAt.toISOString() : null,
    },
    sales: round2(sales),
    saleCount: os.length,
    itemCount,
    phones: [...byPhone.values()]
      .sort((a, b) => b.last.getTime() - a.last.getTime())
      .map((c) => ({ phone: c.phone, lastAt: c.last.toISOString(), sales: c.sales, spent: round2(c.spent) })),
    byMethod: [...methods.entries()].map(([method, v]) => ({ method, amount: round2(v.amount), count: v.count })).sort((a, b) => b.amount - a.amount),
    byDay: [...days.entries()].map(([day, v]) => ({ day, amount: round2(v.amount), count: v.count })).sort((a, b) => a.day.localeCompare(b.day)),
    products: [...prods.values()]
      .map((p) => ({ ...p, sales: round2(p.sales), cost: p.cost == null ? null : round2(p.cost) }))
      .sort((a, b) => b.sales - a.sales),
    productCost: round2(productCost),
    unsavedCostLines: unsaved.length - missing,
    missingCostLines: missing,
    lineCount: lines.length,
    costs,
    eventCosts: round2(eventCosts),
    profit: round2(sales - productCost - eventCosts),
    profitComplete: missing === 0,
  };
}

/**
 * Write today's product cost onto the event's sale lines that have none, so
 * the main accounting reports show the same cost. Marked 'estimate' because
 * the cost was entered after the sale. Returns how many lines were filled.
 */
export async function savePosEventCosts(id: string): Promise<number> {
  if (!isUuid(id)) return 0;
  const os = await paidOrdersFor([id]);
  const unsaved = (await linesFor(os.map((o) => o.id))).filter((l) => l.unitCost == null);
  const nowCosts = await currentCosts(unsaved);
  let n = 0;
  for (const [i, l] of unsaved.entries()) {
    const cost = toCostString(nowCosts[i]);
    if (cost == null) continue;
    await db
      .update(orderItems)
      .set({ unitCost: cost, unitCostSource: "estimate" })
      .where(and(eq(orderItems.id, l.id), isNull(orderItems.unitCost)));
    n += 1;
  }
  return n;
}
