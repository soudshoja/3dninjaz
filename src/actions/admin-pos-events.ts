"use server";

// Accounting side of POS events: create or rename an event, end or reopen it,
// enter a cost against it, and save product costs onto its sales.
// "use server" file: export async functions ONLY (a type or const export here
// is a runtime ReferenceError).

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { and, eq, isNotNull } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/lib/db";
import { expenses, posEvents } from "@/lib/db/schema";
import { requireAdmin } from "@/lib/auth-helpers";
import { ACCOUNT_KEYS, EXPENSE_CATEGORIES, type MutateResult } from "@/lib/accounting-types";
import { isValidYmd, mytStartOfDay } from "@/lib/date-range";
import { isUuid, savePosEventCosts, upsertPosEvent } from "@/lib/pos-events";

const BASE = "/admin/accounting";

function revalidate(id?: string) {
  for (const p of ["", "/events", "/expenses", "/summary"]) revalidatePath(`${BASE}${p}`);
  if (id) revalidatePath(`${BASE}/events/${id}`);
}

const text = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();

/** Set up an event from Accounting (for example a bazaar that already happened). */
export async function createPosEvent(fd: FormData): Promise<MutateResult> {
  await requireAdmin();
  const name = text(fd, "name");
  const date = text(fd, "date");
  if (!name) return { ok: false, error: "Give the event a name." };
  if (date && !isValidYmd(date)) return { ok: false, error: "Pick a valid date." };
  const id = randomUUID();
  // Stored directly: an event set up here may be older than the till's 60 day window.
  try {
    await db.insert(posEvents).values({
      id,
      name: name.replace(/\s+/g, " ").slice(0, 80),
      place: text(fd, "place").replace(/\s+/g, " ").slice(0, 120) || null,
      startedAt: date ? mytStartOfDay(date) : new Date(),
    });
  } catch (e) {
    console.error("[admin-pos-events] createPosEvent", e);
    return { ok: false, error: "Unable to create the event." };
  }
  revalidate(id);
  return { ok: true, id };
}

export async function updatePosEvent(id: string, fd: FormData): Promise<MutateResult> {
  await requireAdmin();
  if (!isUuid(id)) return { ok: false, error: "Event not found." };
  const [ev] = await db.select({ id: posEvents.id }).from(posEvents).where(eq(posEvents.id, id)).limit(1);
  if (!ev) return { ok: false, error: "Event not found." };
  const r = await upsertPosEvent({ id, name: text(fd, "name"), place: text(fd, "place"), rename: true });
  if (!r.ok) return r;
  // Keep the label on this event's costs in step with the new name.
  await db
    .update(expenses)
    .set({ projectTag: text(fd, "name").replace(/\s+/g, " ").slice(0, 64) })
    .where(eq(expenses.posEventId, id));
  revalidate(id);
  return { ok: true, id };
}

/** End the event, or open it again so the till can keep selling under it. */
export async function setPosEventClosed(id: string, closed: boolean): Promise<MutateResult> {
  await requireAdmin();
  if (!isUuid(id)) return { ok: false, error: "Event not found." };
  await db.update(posEvents).set({ closedAt: closed ? new Date() : null }).where(eq(posEvents.id, id));
  revalidate(id);
  return { ok: true, id };
}

const costSchema = z.object({
  date: z.string().refine(isValidYmd, "Pick a valid date."),
  note: z.string().min(1, "Say what the cost was for.").max(500),
  amount: z
    .string()
    .regex(/^\d{1,7}(\.\d{1,2})?$/, "Enter the amount in RM, for example 150 or 150.50.")
    .refine((v) => Number(v) > 0, "The amount must be more than zero."),
  category: z.enum(EXPENSE_CATEGORIES),
  paidFrom: z.enum(ACCOUNT_KEYS),
});

/**
 * A cost of the event (stall fee, transport, helper). Stored as an ordinary
 * expense tagged with the event, so it also counts in the main accounts once.
 */
export async function createPosEventCost(eventId: string, fd: FormData): Promise<MutateResult> {
  await requireAdmin();
  if (!isUuid(eventId)) return { ok: false, error: "Event not found." };
  const [ev] = await db.select({ name: posEvents.name }).from(posEvents).where(eq(posEvents.id, eventId)).limit(1);
  if (!ev) return { ok: false, error: "Event not found." };
  const parsed = costSchema.safeParse({
    date: text(fd, "date"),
    note: text(fd, "note"),
    amount: text(fd, "amount"),
    category: text(fd, "category") || "other",
    paidFrom: text(fd, "paidFrom") || "cash",
  });
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  const d = parsed.data;
  const id = randomUUID();
  try {
    await db.insert(expenses).values({
      id,
      expenseDate: d.date,
      category: d.category,
      note: d.note,
      amount: Number(d.amount).toFixed(2),
      paidFrom: d.paidFrom,
      projectTag: ev.name.slice(0, 64),
      posEventId: eventId,
    });
  } catch (e) {
    console.error("[admin-pos-events] createPosEventCost", e);
    return { ok: false, error: "Unable to save the cost." };
  }
  revalidate(eventId);
  return { ok: true, id };
}

/** Remove a cost from the event. Only touches expenses that belong to an event. */
export async function deletePosEventCost(id: string): Promise<MutateResult> {
  await requireAdmin();
  if (!isUuid(id)) return { ok: false, error: "Cost not found." };
  const [row] = await db
    .select({ eventId: expenses.posEventId })
    .from(expenses)
    .where(and(eq(expenses.id, id), isNotNull(expenses.posEventId)))
    .limit(1);
  if (!row) return { ok: false, error: "Cost not found." };
  await db.delete(expenses).where(and(eq(expenses.id, id), isNotNull(expenses.posEventId)));
  revalidate(row.eventId ?? undefined);
  return { ok: true, id };
}

/** Write today's product costs onto this event's sales that have none yet. */
export async function savePosEventProductCosts(id: string): Promise<{ ok: true; filled: number } | { ok: false; error: string }> {
  await requireAdmin();
  if (!isUuid(id)) return { ok: false, error: "Event not found." };
  try {
    const filled = await savePosEventCosts(id);
    revalidate(id);
    revalidatePath(`${BASE}/sales`);
    return { ok: true, filled };
  } catch (e) {
    console.error("[admin-pos-events] savePosEventProductCosts", e);
    return { ok: false, error: "Unable to save the costs." };
  }
}
