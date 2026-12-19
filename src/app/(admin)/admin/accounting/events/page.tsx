import type { Metadata } from "next";
import Link from "next/link";
import { requireAdmin } from "@/lib/auth-helpers";
import { BRAND } from "@/lib/brand";
import { fmtMoney, todayMYT } from "@/lib/accounting-format";
import { STORE_TZ } from "@/lib/format";
import { listPosEvents, posEventCostTotals } from "@/lib/pos-events";
import { NewEventForm } from "@/components/admin/accounting/event-forms";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Admin · Events",
  robots: { index: false, follow: false },
};

const day = (iso: string) =>
  new Date(iso).toLocaleDateString("en-MY", { timeZone: STORE_TZ, day: "numeric", month: "short", year: "numeric" });

export default async function AdminEventsPage() {
  await requireAdmin();
  const events = await listPosEvents(200);
  const costs = await posEventCostTotals(events.map((e) => e.id));

  return (
    <main className="min-h-screen" style={{ backgroundColor: BRAND.cream, color: BRAND.ink }}>
      <div className="mx-auto max-w-6xl px-4 py-8">
        <header className="mb-6">
          <h1 className="text-2xl font-bold">Events</h1>
          <p className="mt-1 max-w-2xl text-sm text-slate-600">
            A bazaar, fair or pop-up. Open the POS under an event and every sale is counted here. Add the stall fee and
            other costs afterwards to see what the event made.
          </p>
        </header>

        <section className="mb-6 rounded-2xl p-5" style={{ backgroundColor: "#ffffff" }} aria-labelledby="new-event">
          <h2 id="new-event" className="mb-3 text-base font-bold">Add an event</h2>
          <NewEventForm today={todayMYT()} />
          <p className="mt-3 text-xs text-slate-500">You can also start one straight from the POS, with or without signal.</p>
        </section>

        {events.length === 0 ? (
          <div className="rounded-2xl p-8 text-center" style={{ backgroundColor: "#ffffff" }}>
            <p className="text-lg font-bold">No events yet.</p>
            <p className="mt-1 text-sm text-slate-600">Add one above, or open the POS and name the event there.</p>
          </div>
        ) : (
          <div className="overflow-hidden rounded-2xl" style={{ backgroundColor: "#ffffff" }}>
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full min-w-[720px] text-sm">
                <thead>
                  <tr className="text-left" style={{ backgroundColor: `${BRAND.ink}0d` }}>
                    <th scope="col" className="p-3">Event</th>
                    <th scope="col" className="p-3">Started</th>
                    <th scope="col" className="p-3">Status</th>
                    <th scope="col" className="p-3 text-right">Sales</th>
                    <th scope="col" className="p-3 text-right">Taken</th>
                    <th scope="col" className="p-3 text-right">Event costs</th>
                    <th scope="col" className="p-3 text-right">Report</th>
                  </tr>
                </thead>
                <tbody>
                  {events.map((e) => (
                    <tr key={e.id} className="border-t border-black/10 align-top hover:bg-slate-50">
                      <td className="max-w-[280px] p-3">
                        <span className="font-semibold break-words">{e.name}</span>
                        {e.place ? <span className="block text-xs text-slate-600 break-words">{e.place}</span> : null}
                      </td>
                      <td className="whitespace-nowrap p-3">{day(e.startedAt)}</td>
                      <td className="p-3">
                        <span
                          className="rounded-full px-2 py-0.5 text-xs font-semibold"
                          style={e.closedAt ? { backgroundColor: `${BRAND.ink}0d`, color: BRAND.ink } : { backgroundColor: "#dcfce7", color: "#166534" }}
                        >
                          {e.closedAt ? "Ended" : "Open"}
                        </span>
                      </td>
                      <td className="p-3 text-right tabular-nums">{e.saleCount}</td>
                      <td className="whitespace-nowrap p-3 text-right font-semibold tabular-nums">{fmtMoney(e.sales)}</td>
                      <td className="whitespace-nowrap p-3 text-right tabular-nums">{fmtMoney(costs.get(e.id) ?? 0)}</td>
                      <td className="p-3 text-right">
                        <Link
                          href={`/admin/accounting/events/${e.id}`}
                          className="inline-flex min-h-[44px] items-center rounded-full border-2 px-4 text-sm font-semibold"
                          style={{ borderColor: `${BRAND.ink}33` }}
                          aria-label={`Open the report for ${e.name}`}
                        >
                          Open
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <ul className="divide-y divide-black/10 md:hidden">
              {events.map((e) => (
                <li key={e.id}>
                  <Link href={`/admin/accounting/events/${e.id}`} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 p-4">
                    <span className="font-semibold break-words">{e.name}</span>
                    <span className="text-right font-semibold tabular-nums">{fmtMoney(e.sales)}</span>
                    <span className="text-xs text-slate-600">
                      {day(e.startedAt)} · {e.closedAt ? "Ended" : "Open"}
                    </span>
                    <span className="text-right text-xs text-slate-600">
                      {e.saleCount} {e.saleCount === 1 ? "sale" : "sales"}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </main>
  );
}
