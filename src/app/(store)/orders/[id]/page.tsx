import { redirect, notFound } from "next/navigation";
import Link from "next/link";
import Image from "next/image";
import { eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { orders as ordersTable, orderItems as orderItemsTable, products as productsTable } from "@/lib/db/schema";
import { getSessionUser } from "@/lib/auth-helpers";
import { getMyOrder } from "@/actions/orders";
import { ensureOrderItemConfigData, ensureImagesV2 } from "@/lib/config-fields";
import { BRAND } from "@/lib/brand";
import { formatOrderNumber, isManualLine } from "@/lib/orders";
import { formatMYR } from "@/lib/format";
import { OrderStatusBadge } from "@/components/orders/order-status-badge";
import { OrderTimeline } from "@/components/orders/order-timeline";
import { ResendReceiptButton } from "@/components/orders/resend-receipt-button";
// Phase 6 Wave 3 — feature sections injected by 06-05 / 06-06 / 06-07
import { ReviewsSection } from "@/components/orders/reviews-section";
import { DownloadInvoiceButton } from "@/components/orders/download-invoice-button";
import { OrderActionsPanel } from "@/components/orders/order-actions-panel";
import { OrderRequestsList } from "@/components/orders/order-requests-list";
import { listMyOrderRequests } from "@/actions/order-requests";
// Phase 9 (09-02) — live courier tracking timeline (customer view).
import { getMyOrderTracking } from "@/actions/shipping";
import { OrderTracking } from "@/components/store/order-tracking";
// 260601-afs — return ship form (shown when a return is approved)
import { ReturnShipForm } from "@/components/orders/return-ship-form";
import { redactOrderItemCost } from "@/lib/order-item-redact";

// ── Guest order row type ────────────────────────────────────────────────────
type GuestOrderRow = typeof ordersTable.$inferSelect & {
  items: Array<typeof orderItemsTable.$inferSelect>;
};

/**
 * Product-image fallback (mirrors the admin order page): configurable /
 * keychain items don't snapshot a product_image at add-to-bag, so
 * order_items.product_image is NULL. Look up each product's primary image by
 * product_id so the thumbnail still shows. Returns productId -> imageUrl.
 */
async function productImageFallback(
  items: Array<{ productImage: string | null; productId: string; variantId: string }>,
): Promise<Record<string, string>> {
  const missing = Array.from(
    new Set(
      items
        .filter((i) => !i.productImage && !isManualLine(i) && i.productId)
        .map((i) => i.productId),
    ),
  );
  if (missing.length === 0) return {};
  const rows = await db
    .select({ id: productsTable.id, images: productsTable.images })
    .from(productsTable)
    .where(inArray(productsTable.id, missing));
  const map: Record<string, string> = {};
  for (const p of rows) {
    const first = ensureImagesV2(p.images)[0]?.url;
    if (first) map[p.id] = first;
  }
  return map;
}

/**
 * Read-only order view for guests accessing via tokenized email link.
 * No cancel/return, no invoice download, no receipt resend — just the
 * order details and progress so the guest can track their order.
 */
function GuestOrderView({
  row,
  justPaid,
  imgFallback,
}: {
  row: GuestOrderRow;
  justPaid: boolean;
  imgFallback: Record<string, string>;
}) {

  return (
    <main className="min-h-screen bg-white" style={{ color: BRAND.ink }}>
      <div className="mx-auto max-w-3xl px-4 py-8 md:py-14">
        {justPaid ? (
          <div
            className="rounded-2xl p-5 mb-6 flex items-center gap-4 flex-wrap"
            style={{ backgroundColor: `${BRAND.green}30`, color: BRAND.ink }}
            role="status"
          >
            <Image
              src="/icons/ninja/emoji/success.png"
              alt=""
              width={72}
              height={72}
              priority
              className="h-[72px] w-[72px] object-contain shrink-0"
            />
            <div className="flex-1 min-w-0">
              <p className="font-bold text-lg">Payment confirmed. Thank you!</p>
              <p className="text-slate-700 text-sm mt-0.5">
                We&apos;ll email your receipt in a moment.
              </p>
            </div>
          </div>
        ) : null}

        {/* Guest account prompt */}
        <div className="mb-5 rounded-2xl border border-zinc-200 bg-zinc-50 p-4 text-sm text-zinc-700">
          <Link href="/register?next=/orders" className="font-medium underline text-zinc-900">
            Create an account
          </Link>{" "}
          to manage your orders, reorder faster, and keep your history — all in one place.
        </div>

        <header className="mb-6 flex items-start justify-between gap-4 flex-wrap">
          <div>
            <h1 className="font-[var(--font-heading)] text-3xl md:text-4xl">
              {formatOrderNumber(row.id)}
            </h1>
            <p className="text-slate-600 mt-1">
              Placed {new Date(row.createdAt).toLocaleString("en-MY", { timeZone: "Asia/Kuala_Lumpur" })}
            </p>
          </div>
          <OrderStatusBadge status={row.status} />
        </header>

        {row.paypalCaptureId ? (
          <p className="mb-4 text-xs text-slate-600">
            Payment reference:{" "}
            <span className="font-mono break-words">{row.paypalCaptureId}</span>
          </p>
        ) : null}

        <section
          aria-labelledby="g-progress"
          className="rounded-2xl p-4 md:p-6 mb-6"
          style={{ backgroundColor: "#ffffff" }}
        >
          <h2 id="g-progress" className="font-[var(--font-heading)] text-xl mb-4">
            Progress
          </h2>
          <OrderTimeline status={row.status} />
        </section>

        <section
          aria-labelledby="g-items"
          className="rounded-2xl p-4 md:p-6 mb-6"
          style={{ backgroundColor: "#ffffff" }}
        >
          <h2 id="g-items" className="font-[var(--font-heading)] text-xl mb-4">
            Items
          </h2>
          <ul className="divide-y divide-black/10">
            {row.items.map((i) => {
              const cfg = ensureOrderItemConfigData(i.configurationData);
              const summary = cfg?.computedSummary ?? i.variantLabel ?? (i.size ? `Size ${i.size}` : null);
              return (
                <li key={i.id} className="flex gap-4 py-4">
                  <div
                    className="h-16 w-16 md:h-20 md:w-20 rounded-xl overflow-hidden shrink-0"
                    style={{ backgroundColor: `${BRAND.blue}15` }}
                  >
                    {i.productImage || (!isManualLine(i) && imgFallback[i.productId]) ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={i.productImage || imgFallback[i.productId]}
                        alt=""
                        className="h-full w-full object-cover"
                      />
                    ) : null}
                  </div>
                  <div className="flex-1 min-w-0">
                    <span className="font-bold truncate block">{i.productName}</span>
                    <p className="text-sm text-slate-600 mt-0.5">
                      {summary ? `${summary} · ` : ""}Qty {i.quantity} · {formatMYR(i.unitPrice)} each
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="font-[var(--font-heading)] text-lg">{formatMYR(i.lineTotal)}</p>
                  </div>
                </li>
              );
            })}
          </ul>
          <div className="mt-4 space-y-2 text-sm">
            <div className="flex justify-between">
              <span className="text-slate-600">Subtotal</span>
              <span>{formatMYR(row.subtotal)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-600">Shipping</span>
              <span>{formatMYR(row.shippingCost)}</span>
            </div>
            <div className="flex justify-between pt-2 border-t border-black/10 font-bold text-base">
              <span>Total</span>
              <span>{formatMYR(row.totalAmount)} {row.currency}</span>
            </div>
          </div>
        </section>

        <section
          aria-labelledby="g-ship"
          className="rounded-2xl p-4 md:p-6 mb-6"
          style={{ backgroundColor: "#ffffff" }}
        >
          <h2 id="g-ship" className="font-[var(--font-heading)] text-xl mb-3">
            Shipping to
          </h2>
          <address className="not-italic leading-relaxed text-slate-800">
            {row.shippingName}<br />
            {row.shippingLine1}<br />
            {row.shippingLine2 ? <>{row.shippingLine2}<br /></> : null}
            {row.shippingCity} {row.shippingPostcode}<br />
            {row.shippingState}, {row.shippingCountry}<br />
            {row.shippingPhone}
          </address>
        </section>

        <section
          aria-labelledby="g-receipt"
          className="rounded-2xl p-4 md:p-6"
          style={{ backgroundColor: "#ffffff" }}
        >
          <h2 id="g-receipt" className="font-[var(--font-heading)] text-xl mb-3">
            Receipt
          </h2>
          <p className="text-slate-600">
            Your order confirmation was emailed to{" "}
            <strong>{row.customerEmail}</strong>.
          </p>
        </section>
      </div>
    </main>
  );
}

/**
 * /orders/[id] — doubles as post-checkout confirmation (PAY-04) AND long-lived
 * order detail (ORD-02).
 *
 * Behaviour:
 *  - Auth gate: unauthenticated -> /login?next=/orders/[id] (D3-03).
 *  - Ownership gate via getMyOrder (T-03-21/D3-22). Non-owner non-admin gets
 *    the same notFound() response as a missing ID — blocks email enumeration.
 *  - `?from=checkout` OR "paid within 2 minutes" renders the green confirmation
 *    banner. T-03-24: spoofing the flag is cosmetic only.
 *  - Resend-receipt button shown only for orders that have actually been paid
 *    (paid/processing/shipped/delivered).
 *
 * force-dynamic because we read the session cookie and the order status may
 * change between requests (admin updates).
 */

export const dynamic = "force-dynamic";

export default async function OrderDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ from?: string; t?: string }>;
}) {
  const user = await getSessionUser();
  const { id } = await params;
  const { from, t: tokenParam } = await searchParams;

  // Guest order access: if the visitor is not logged in AND a `t` token is
  // present in the URL, allow viewing without a session — but ONLY if the
  // order's guestAccessToken is non-null and matches exactly.
  if (!user) {
    if (tokenParam) {
      // Token path: fetch the order and validate the token before rendering.
      const [orderRow] = await db
        .select()
        .from(ordersTable)
        .where(eq(ordersTable.id, id))
        .limit(1);

      // Security: token must be non-empty (guard against absent/empty tokenParam),
      // at most 64 chars, non-null guestAccessToken on the row, and must match
      // exactly. We allow this even when userId is set (phone-linking after
      // checkout sets userId but the emailed link must still work).
      if (
        !orderRow ||
        !tokenParam ||
        tokenParam.length > 64 ||
        !orderRow.guestAccessToken ||
        orderRow.guestAccessToken !== tokenParam
      ) {
        notFound();
      }

      const items = (
        await db
          .select()
          .from(orderItemsTable)
          .where(eq(orderItemsTable.orderId, orderRow.id))
      ).map(redactOrderItemCost); // never expose cost to the customer

      const row = { ...orderRow, items };
      const guestImgFallback = await productImageFallback(items);
      // Render a simplified view for the guest (no cancel/return, no review).
      return (
        <GuestOrderView
          row={row}
          justPaid={from === "checkout"}
          imgFallback={guestImgFallback}
        />
      );
    }
    // No token and no session — redirect to login.
    redirect(`/login?next=/orders/${id}`);
  }

  const row = await getMyOrder(id);
  if (!row) notFound();

  // Thumbnail fallback for configurable items (no image snapshot at add-to-bag).
  const imgFallback = await productImageFallback(row.items);

  // "Just paid" shows the green banner. Either the capture action tacked
  // `?from=checkout` on the redirect, or the order transitioned to paid
  // less than 2 minutes ago (handles direct navigation after checkout).
  const justPaid =
    from === "checkout" ||
    (row.status === "paid" &&
      Date.now() - new Date(row.updatedAt).getTime() < 120_000);

  const canResend =
    row.status === "paid" ||
    row.status === "processing" ||
    row.status === "shipped" ||
    row.status === "delivered";

  // Phase 6 06-06 / 06-07 — past + pending cancel/return requests on this
  // order. The OrderActionsPanel uses the pending flag to gate the form.
  const myRequests = await listMyOrderRequests(row.id);
  const hasPendingRequest = myRequests.some((r) => r.status === "pending");
  // 260601-afs — find any approved return request so we can show the ship form
  const approvedReturnRequest = myRequests.find(
    (r) => r.type === "return" && r.status === "approved",
  );

  // Phase 9 (09-02) — live courier tracking view. Ownership re-checked inside
  // getMyOrderTracking (first await, CVE-2025-29927). Returns an empty-shape
  // view (hasShipment: false) when no courier has been booked yet, which
  // renders the friendly "being prepared" panel.
  const tracking = await getMyOrderTracking(row.id);

  return (
    <main
      className="min-h-screen bg-white"
      style={{ color: BRAND.ink }}
    >
      <div className="mx-auto max-w-3xl px-4 py-8 md:py-14">
        {justPaid ? (
          <div
            className="rounded-2xl p-5 mb-6 flex items-center gap-4 flex-wrap"
            style={{ backgroundColor: `${BRAND.green}30`, color: BRAND.ink }}
            role="status"
          >
            <Image
              src="/icons/ninja/emoji/success.png"
              alt=""
              width={72}
              height={72}
              priority
              className="h-[72px] w-[72px] object-contain shrink-0"
            />
            <div className="flex-1 min-w-0">
              <p className="font-bold text-lg">Payment confirmed. Thank you!</p>
              <p className="text-slate-700 text-sm mt-0.5">
                We&apos;ll email your receipt in a moment.
              </p>
            </div>
          </div>
        ) : null}

        <nav className="mb-4 text-sm">
          <Link href="/orders" className="text-slate-600 hover:text-slate-900">
            &larr; All orders
          </Link>
        </nav>

        <header className="mb-6 flex items-start justify-between gap-4 flex-wrap">
          <div>
            <h1 className="font-[var(--font-heading)] text-3xl md:text-4xl">
              {formatOrderNumber(row.id)}
            </h1>
            <p className="text-slate-600 mt-1">
              Placed {new Date(row.createdAt).toLocaleString("en-MY", { timeZone: "Asia/Kuala_Lumpur" })}
            </p>
          </div>
          <div className="flex items-center gap-3 flex-wrap">
            <OrderStatusBadge status={row.status} />
            {/* Phase 6 06-06 — invoice download for any status */}
            <DownloadInvoiceButton orderId={row.id} />
          </div>
        </header>

        {row.paypalCaptureId ? (
          <p className="mb-4 text-xs text-slate-600">
            Payment reference:{" "}
            <span className="font-mono break-words">{row.paypalCaptureId}</span>
          </p>
        ) : null}

        <section
          aria-labelledby="progress"
          className="rounded-2xl p-4 md:p-6 mb-6"
          style={{ backgroundColor: "#ffffff" }}
        >
          <h2
            id="progress"
            className="font-[var(--font-heading)] text-xl mb-4"
          >
            Progress
          </h2>
          <OrderTimeline status={row.status} />
        </section>

        {tracking ? (
          <section
            aria-labelledby="tracking"
            className="rounded-2xl p-4 md:p-6 mb-6 border"
            style={{
              backgroundColor: "#ffffff",
              borderColor: "#e4e4e7",
            }}
          >
            <h2
              id="tracking"
              className="font-[var(--font-heading)] text-xl mb-4"
            >
              Tracking
            </h2>
            <OrderTracking view={tracking} />
          </section>
        ) : null}

        <section
          aria-labelledby="items"
          className="rounded-2xl p-4 md:p-6 mb-6"
          style={{ backgroundColor: "#ffffff" }}
        >
          <h2 id="items" className="font-[var(--font-heading)] text-xl mb-4">
            Items
          </h2>
          <ul className="divide-y divide-black/10">
            {row.items.map((i) => (
              <li key={i.id} className="flex gap-4 py-4">
                <div
                  className="h-16 w-16 md:h-20 md:w-20 rounded-xl overflow-hidden shrink-0"
                  style={{ backgroundColor: `${BRAND.blue}15` }}
                >
                  {/* Honor a snapshotted product_image even on manual lines
                      (draft-converted orders carry one); product-id fallback
                      only applies to non-manual lines. */}
                  {i.productImage || (!isManualLine(i) && imgFallback[i.productId]) ? (
                    // eslint-disable-next-line @next/next/no-img-element -- product may be deleted
                    <img
                      src={i.productImage || imgFallback[i.productId]}
                      alt=""
                      className="h-full w-full object-cover"
                    />
                  ) : null}
                </div>
                <div className="flex-1 min-w-0">
                  {/* D-08 (Phase 20): manual lines must NOT link to /products/<manual> */}
                  {isManualLine(i) ? (
                    <span className="font-bold truncate block">
                      {i.productName}
                    </span>
                  ) : (
                    <Link
                      href={`/products/${i.productSlug}`}
                      className="font-bold truncate block hover:underline"
                    >
                      {i.productName}
                    </Link>
                  )}
                  <p className="text-sm text-slate-600 mt-0.5">
                    {(() => {
                      // D-08: manual lines have no variant/config — show qty + price only
                      if (isManualLine(i)) {
                        return <>Qty {i.quantity} · {formatMYR(i.unitPrice)} each</>;
                      }
                      const cfg = ensureOrderItemConfigData(i.configurationData);
                      const summary = cfg?.computedSummary ?? i.variantLabel ?? (i.size ? `Size ${i.size}` : null);
                      return <>{summary ? `${summary} · ` : ""}Qty {i.quantity} · {formatMYR(i.unitPrice)} each</>;
                    })()}
                  </p>
                </div>
                <div className="text-right">
                  <p className="font-[var(--font-heading)] text-lg">
                    {formatMYR(i.lineTotal)}
                  </p>
                </div>
              </li>
            ))}
          </ul>
          <div className="mt-4 space-y-2 text-sm">
            <div className="flex justify-between">
              <span className="text-slate-600">Subtotal</span>
              <span>{formatMYR(row.subtotal)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-600">Shipping</span>
              <span>{formatMYR(row.shippingCost)}</span>
            </div>
            <div className="flex justify-between pt-2 border-t border-black/10 font-bold text-base">
              <span>Total</span>
              <span>
                {formatMYR(row.totalAmount)} {row.currency}
              </span>
            </div>
          </div>
        </section>

        {/* Phase 6 06-05 — Review section. Hidden when order isn't in a
            buyer-qualifying status. */}
        {/* D-08 (Phase 20): filter out manual lines — they have no product record */}
        {/* One review per PRODUCT, not per line item: an order with 8 lines of
            the same configurable product (e.g. 8 named clickers) should show a
            single review card, not 8. Dedupe by productId, keep first line. */}
        <ReviewsSection
          status={row.status}
          items={Array.from(
            row.items
              .filter((i) => !isManualLine(i))
              .reduce((acc, i) => {
                if (!acc.has(i.productId)) {
                  acc.set(i.productId, {
                    id: i.id,
                    productId: i.productId,
                    productSlug: i.productSlug,
                    productName: i.productName,
                    size: i.size,
                    variantLabel: i.variantLabel ?? null,
                  });
                }
                return acc;
              }, new Map<string, { id: string; productId: string; productSlug: string; productName: string; size: string | null; variantLabel: string | null }>())
              .values(),
          )}
        />

        {/* Phase 6 06-06 / 06-07 — Cancel / return action panel. Renders only
            when the status + recency rules allow at least one of the actions.
            260601-afs: passes orderLines for the per-item return picker. */}
        <OrderActionsPanel
          orderId={row.id}
          status={row.status}
          updatedAt={row.updatedAt}
          hasPendingRequest={hasPendingRequest}
          orderLines={row.items.map((i) => ({
            id: i.id,
            productName: i.productName,
            quantity: i.quantity,
          }))}
        />

        {/* 260601-afs — ship-back form shown when a return is approved */}
        {approvedReturnRequest?.approvedAt ? (
          <ReturnShipForm
            requestId={approvedReturnRequest.id}
            approvedAt={approvedReturnRequest.approvedAt}
          />
        ) : null}

        {/* Phase 6 06-06 — past requests (pending / approved / rejected). */}
        <OrderRequestsList requests={myRequests} />

        <section
          aria-labelledby="ship"
          className="rounded-2xl p-4 md:p-6 mb-6"
          style={{ backgroundColor: "#ffffff" }}
        >
          <h2 id="ship" className="font-[var(--font-heading)] text-xl mb-3">
            Shipping to
          </h2>
          <address className="not-italic leading-relaxed text-slate-800">
            {row.shippingName}
            <br />
            {row.shippingLine1}
            <br />
            {row.shippingLine2 ? (
              <>
                {row.shippingLine2}
                <br />
              </>
            ) : null}
            {row.shippingCity} {row.shippingPostcode}
            <br />
            {row.shippingState}, {row.shippingCountry}
            <br />
            {row.shippingPhone}
          </address>
        </section>

        {canResend ? (
          <section
            aria-labelledby="receipt"
            className="rounded-2xl p-4 md:p-6"
            style={{ backgroundColor: "#ffffff" }}
          >
            <h2
              id="receipt"
              className="font-[var(--font-heading)] text-xl mb-3"
            >
              Receipt
            </h2>
            <p className="text-slate-600 mb-4">
              Lost the confirmation email? Resend it to{" "}
              <strong>{row.customerEmail}</strong>.
            </p>
            <ResendReceiptButton orderId={row.id} />
          </section>
        ) : null}
      </div>
    </main>
  );
}
