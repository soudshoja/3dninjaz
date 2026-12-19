import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/auth-helpers";
import { BRAND } from "@/lib/brand";
import { fmtMoney, todayMYT } from "@/lib/accounting-format";
import { formatYmd } from "@/lib/date-range";
import { STORE_TZ } from "@/lib/format";
import {
  ACCOUNT_LABELS,
  EXPENSE_CATEGORY_LABELS,
  PAYMENT_METHOD_LABELS,
  type AccountKey,
  type ExpenseCategory,
  type PaymentMethod,
} from "@/lib/accounting-types";
import { getPosEventReport } from "@/lib/pos-events";
import {
  CopyNumbersButton,
  EventCostForm,
  EventDetailsForm,
  RemoveCostButton,
  SaveProductCostsButton,
} from "@/components/admin/accounting/event-forms";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Admin · Event report",
  robots: { index: false, follow: false },
};

const when = (iso: string) =>
  new Date(iso).toLocaleDateString("en-MY", { timeZone: STORE_TZ, day: "numeric", month: "short", year: "numeric" });

const card = { backgroundColor: "#ffffff" };

export default async function AdminEventReportPage({ params }: { params: Promise<{ id: string }> }) {
  await requireAdmin();
  const { id } = await params;
  const r = await getPosEventReport(id);
  if (!r) notFound();

  const closed = !!r.event.closedAt;
  const methodLabel = (m: string) => PAYMENT_METHOD_LABELS[m as PaymentMethod] ?? "Other";

  return (
    <main className="min-h-screen" style={{ backgroundColor: BRAND.cream, color: BRAND.ink }}>
      <div className="mx-auto max-w-6xl px-4 py-8">
        <p className="mb-2 text-sm">
          <Link href="/admin/accounting/events" className="inline-flex min-h-[44px] items-center font-semibold underline">
            All events
          </Link>
        </p>
        <header className="mb-6">
          <h1 className="text-2xl font-bold break-words">{r.event.name}</h1>
          <p className="mt-1 text-sm text-slate-600">
            {r.event.place ? `${r.event.place} · ` : ""}
            Started {when(r.event.startedAt)}
            {r.event.closedAt ? ` · Ended ${when(r.event.closedAt)}` : " · Open"}
          </p>
        </header>

        <section aria-labelledby="ev-result" className="mb-6 rounded-2xl p-5" style={card}>
          <h2 id="ev-result" className="mb-3 text-base font-bold">What the event made</h2>
          <dl className="grid max-w-xl grid-cols-[minmax(0,1fr)_auto] gap-x-6 gap-y-2 text-sm">
            <dt>
              Sales
              <span className="block text-xs text-slate-500">
                {r.saleCount} {r.saleCount === 1 ? "sale" : "sales"}, {r.itemCount} {r.itemCount === 1 ? "item" : "items"}
              </span>
            </dt>
            <dd className="text-right font-semibold tabular-nums">{fmtMoney(r.sales)}</dd>
            <dt>
              Cost of the products sold
              {r.missingCostLines > 0 ? (
                <span className="block text-xs text-amber-800">
                  {r.missingCostLines} of {r.lineCount} sale lines have no product cost yet
                </span>
              ) : null}
            </dt>
            <dd className="text-right tabular-nums">{fmtMoney(-r.productCost)}</dd>
            <dt>Event costs</dt>
            <dd className="text-right tabular-nums">{fmtMoney(-r.eventCosts)}</dd>
            <dt className="border-t border-black/10 pt-2 text-base font-bold">
              {r.profitComplete ? "Profit" : "Profit so far"}
            </dt>
            <dd
              className="border-t border-black/10 pt-2 text-right text-xl font-bold tabular-nums"
              style={{ color: r.profit < 0 ? "#b91c1c" : BRAND.ink }}
            >
              {fmtMoney(r.profit)}
            </dd>
          </dl>
          {r.missingCostLines > 0 ? (
            <p className="mt-3 max-w-2xl rounded-xl px-3 py-2 text-sm" role="note" style={{ backgroundColor: "#fef3c7", color: "#92400e" }}>
              Some products sold here have no cost entered, so the profit is higher than the real figure. Enter the cost
              under{" "}
              <Link href="/admin/products/costs" className="font-semibold underline">
                Products, Costs
              </Link>{" "}
              and this report updates by itself. Custom items have no product cost.
            </p>
          ) : null}
          {r.unsavedCostLines > 0 ? (
            <div className="mt-3 grid gap-2">
              <p className="max-w-2xl text-sm text-slate-600">
                {r.unsavedCostLines} sale {r.unsavedCostLines === 1 ? "line was" : "lines were"} sold before the product
                cost was entered. This report already uses today&apos;s cost for them. Save it on the sales so the Sales
                and Summary pages show the same cost.
              </p>
              <SaveProductCostsButton id={r.event.id} lines={r.unsavedCostLines} />
            </div>
          ) : null}
        </section>

        <section aria-labelledby="ev-costs" className="mb-6 rounded-2xl p-5" style={card}>
          <h2 id="ev-costs" className="text-base font-bold">Event costs</h2>
          <p className="mb-3 mt-1 max-w-2xl text-sm text-slate-600">
            Stall fee, transport, helpers, food. Each one is also listed under Expenses, counted once.
          </p>
          <EventCostForm eventId={r.event.id} today={todayMYT()} />
          {r.costs.length === 0 ? (
            <p className="mt-4 text-sm text-slate-600">No costs entered for this event yet.</p>
          ) : (
            <ul className="mt-4 divide-y divide-black/10">
              {r.costs.map((c) => (
                <li key={c.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 py-3 sm:grid-cols-[minmax(0,1fr)_auto_auto]">
                  <span className="min-w-0">
                    <span className="block font-semibold break-words">{c.note || "Cost"}</span>
                    <span className="block text-xs text-slate-600">
                      {formatYmd(c.date)} · {EXPENSE_CATEGORY_LABELS[c.category as ExpenseCategory] ?? c.category} · paid from{" "}
                      {ACCOUNT_LABELS[c.paidFrom as AccountKey] ?? c.paidFrom}
                    </span>
                  </span>
                  <span className="text-right font-semibold tabular-nums whitespace-nowrap">{fmtMoney(c.amount)}</span>
                  <span className="col-span-2 flex justify-end gap-2 sm:col-span-1">
                    <Link
                      href={`/admin/accounting/expenses/${c.id}/edit`}
                      className="inline-flex min-h-[44px] items-center rounded-full border-2 px-4 text-sm font-semibold"
                      style={{ borderColor: `${BRAND.ink}33` }}
                      aria-label={`Edit cost: ${c.note || "Cost"}`}
                    >
                      Edit
                    </Link>
                    <RemoveCostButton id={c.id} label={c.note || "Cost"} />
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <div className="mb-6 grid gap-6 lg:grid-cols-2">
          <section aria-labelledby="ev-paid" className="rounded-2xl p-5" style={card}>
            <h2 id="ev-paid" className="mb-3 text-base font-bold">How customers paid</h2>
            {r.byMethod.length === 0 ? (
              <p className="text-sm text-slate-600">No sales recorded for this event yet.</p>
            ) : (
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs text-slate-500">
                    <th scope="col" className="pb-2 font-semibold">Method</th>
                    <th scope="col" className="pb-2 text-right font-semibold">Sales</th>
                    <th scope="col" className="pb-2 text-right font-semibold">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {r.byMethod.map((m) => (
                    <tr key={m.method} className="border-t border-black/10">
                      <td className="py-2">{methodLabel(m.method)}</td>
                      <td className="py-2 text-right tabular-nums">{m.count}</td>
                      <td className="py-2 text-right font-semibold tabular-nums">{fmtMoney(m.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
          <section aria-labelledby="ev-days" className="rounded-2xl p-5" style={card}>
            <h2 id="ev-days" className="mb-3 text-base font-bold">By day</h2>
            {r.byDay.length === 0 ? (
              <p className="text-sm text-slate-600">Sales show here once the POS has sent them.</p>
            ) : (
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs text-slate-500">
                    <th scope="col" className="pb-2 font-semibold">Day</th>
                    <th scope="col" className="pb-2 text-right font-semibold">Sales</th>
                    <th scope="col" className="pb-2 text-right font-semibold">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {r.byDay.map((d) => (
                    <tr key={d.day} className="border-t border-black/10">
                      <td className="py-2">{formatYmd(d.day)}</td>
                      <td className="py-2 text-right tabular-nums">{d.count}</td>
                      <td className="py-2 text-right font-semibold tabular-nums">{fmtMoney(d.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        </div>

        <section aria-labelledby="ev-products" className="mb-6 rounded-2xl p-5" style={card}>
          <h2 id="ev-products" className="mb-3 text-base font-bold">What sold</h2>
          {r.products.length === 0 ? (
            <p className="text-sm text-slate-600">Nothing sold at this event yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[520px] text-sm">
                <thead>
                  <tr className="text-left text-xs text-slate-500">
                    <th scope="col" className="pb-2 font-semibold">Product</th>
                    <th scope="col" className="pb-2 text-right font-semibold">Sold</th>
                    <th scope="col" className="pb-2 text-right font-semibold">Sales</th>
                    <th scope="col" className="pb-2 text-right font-semibold">Cost</th>
                    <th scope="col" className="pb-2 text-right font-semibold">Margin</th>
                  </tr>
                </thead>
                <tbody>
                  {r.products.map((p) => (
                    <tr key={p.key} className="border-t border-black/10 align-top">
                      <td className="py-2">
                        <span className="font-semibold break-words">{p.name}</span>
                        {p.label ? <span className="block text-xs text-slate-600">{p.label}</span> : null}
                      </td>
                      <td className="py-2 text-right tabular-nums">{p.quantity}</td>
                      <td className="py-2 text-right tabular-nums">{fmtMoney(p.sales)}</td>
                      <td className="py-2 text-right tabular-nums">
                        {p.cost == null ? <span className="text-amber-800">No cost yet</span> : fmtMoney(p.cost)}
                      </td>
                      <td className="py-2 text-right font-semibold tabular-nums">
                        {p.cost == null ? <span className="font-normal text-slate-400">Not known</span> : fmtMoney(p.sales - p.cost)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section aria-labelledby="ev-phones" className="mb-6 rounded-2xl p-5" style={card}>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <h2 id="ev-phones" className="text-base font-bold">Customer numbers</h2>
            {r.phones.length > 0 && <CopyNumbersButton numbers={r.phones.map((c) => c.phone)} />}
          </div>
          {r.phones.length === 0 ? (
            <p className="text-sm" style={{ color: "#475569" }}>No numbers yet. Type the customer's number on the till after the payment and it is kept with the sale.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left" style={{ color: "#475569" }}>
                    <th scope="col" className="py-2 pr-3 font-semibold">Number</th>
                    <th scope="col" className="py-2 pr-3 text-right font-semibold">Sales</th>
                    <th scope="col" className="py-2 text-right font-semibold">Spent</th>
                  </tr>
                </thead>
                <tbody>
                  {r.phones.map((c) => (
                    <tr key={c.phone} className="border-t" style={{ borderColor: "#E2E8F0" }}>
                      <td className="py-2 pr-3 tabular-nums">+{c.phone}</td>
                      <td className="py-2 pr-3 text-right tabular-nums">{c.sales}</td>
                      <td className="py-2 text-right tabular-nums">{fmtMoney(c.spent)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section aria-labelledby="ev-details" className="rounded-2xl p-5" style={card}>
          <h2 id="ev-details" className="mb-3 text-base font-bold">Event details</h2>
          <EventDetailsForm id={r.event.id} name={r.event.name} place={r.event.place} closed={closed} />
        </section>
      </div>
    </main>
  );
}
