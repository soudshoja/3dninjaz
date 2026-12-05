import {
  Document,
  Page,
  Text,
  View,
  StyleSheet,
} from "@react-pdf/renderer";
import { BRAND } from "@/lib/brand";
import { formatMYR } from "@/lib/format";
import { formatOrderNumber, isManualLine } from "@/lib/orders";
import { ensureOrderItemConfigData } from "@/lib/config-fields";
import { HAND_DELIVERY_LABEL, isHandDelivery } from "@/lib/hand-delivery";

/**
 * Phase 6 06-06 — invoice PDF document.
 * Pure React-PDF — no headless browser, no Puppeteer. Runs cleanly under
 * cPanel Node. Text nodes are auto-escaped by react-pdf so no template-
 * string injection sink is exposed (T-06-06-PDF-injection).
 */

const styles = StyleSheet.create({
  page: {
    padding: 40,
    backgroundColor: "#ffffff",
    color: BRAND.ink,
    fontSize: 11,
    fontFamily: "Helvetica",
  },
  heading: { fontSize: 22, marginBottom: 4 },
  subhead: { fontSize: 13, marginBottom: 12, color: "#475569" },
  sectionTitle: {
    fontSize: 12,
    marginBottom: 6,
    marginTop: 18,
    color: BRAND.ink,
    textTransform: "uppercase",
    letterSpacing: 1,
  },
  row: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginBottom: 4,
  },
  label: { color: "#475569" },
  tableHead: {
    flexDirection: "row",
    paddingBottom: 6,
    borderBottom: 1,
    borderBottomColor: "#e2e8f0",
    marginBottom: 6,
  },
  tableRow: {
    flexDirection: "row",
    paddingVertical: 6,
    borderBottom: 1,
    borderBottomColor: "#f1f5f9",
  },
  col1: { flex: 3 },
  col2: { flex: 1, textAlign: "center" },
  col3: { flex: 1, textAlign: "center" },
  col4: { flex: 1, textAlign: "right" },
  totalRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    paddingTop: 6,
    borderTop: 1,
    borderTopColor: "#e2e8f0",
    marginTop: 6,
    fontSize: 13,
  },
  watermark: {
    position: "absolute",
    top: 260,
    left: 0,
    right: 0,
    textAlign: "center",
    fontSize: 72,
    color: "rgba(220, 38, 38, 0.18)",
    transform: "rotate(-20deg)",
  },
  watermarkPaid: {
    position: "absolute",
    top: 260,
    left: 0,
    right: 0,
    textAlign: "center",
    fontSize: 72,
    color: "rgba(34, 197, 94, 0.18)",
    transform: "rotate(-20deg)",
  },
  footer: {
    position: "absolute",
    bottom: 40,
    left: 40,
    right: 40,
    paddingTop: 10,
    borderTop: 1,
    borderTopColor: "#e2e8f0",
    color: "#64748b",
    fontSize: 9,
  },
});

export type InvoiceOrder = {
  id: string;
  status: string;
  createdAt: Date;
  /** PayPal settlement timestamp — null for non-PayPal / unpaid orders. */
  paypalSettleDate?: Date | string | null;
  /** Last status-transition time (admin mark-paid, slip upload, shipping). */
  updatedAt?: Date | string | null;
  currency: string;
  customerEmail: string;
  shippingName: string;
  shippingPhone: string;
  shippingLine1: string;
  shippingLine2: string | null;
  shippingCity: string;
  shippingState: string;
  shippingPostcode: string;
  shippingCountry: string;
  subtotal: string;
  shippingCost: string;
  /** Courier service name, or "Hand delivery" when the admin hands it over. */
  shippingServiceName?: string | null;
  totalAmount: string;
  /** Amount paid so far — drives the "Balance Due" line when < totalAmount. */
  amountPaid?: string | null;
  /** Optional coupon discount applied to the order (so the invoice total reconciles). */
  discountAmount?: string | null;
  discountCode?: string | null;
  items: Array<{
    id: string;
    productId: string;    // Phase 20 (20-13) — D-08 isManualLine guard
    variantId: string;    // Phase 20 (20-13) — D-08 isManualLine guard
    productName: string;
    size: string | null;
    variantLabel?: string | null;
    configurationData?: string | null; // Phase 19 (19-09) — raw LONGTEXT JSON or null
    quantity: number;
    unitPrice: string;
    lineTotal: string;
  }>;
};

export type InvoiceBusiness = {
  businessName: string;
  contactEmail: string;
  whatsappDisplay: string;
  pdpaLine: string;
};

export function InvoiceDocument({
  order,
  business,
}: {
  order: InvoiceOrder;
  business: InvoiceBusiness;
}) {
  const PAID_STATUSES_MINIMAL = new Set([
    "paid", "processing", "shipped", "delivered", "completed",
  ]);
  const isCancelled = order.status?.toLowerCase() === "cancelled";
  const isPaid = !isCancelled && PAID_STATUSES_MINIMAL.has(order.status?.toLowerCase() ?? "");

  return (
    <Document>
      <Page size="A4" style={styles.page}>
        {isCancelled ? (
          <Text style={styles.watermark}>CANCELLED</Text>
        ) : isPaid ? (
          <Text style={styles.watermarkPaid}>PAID</Text>
        ) : null}

        <Text style={styles.heading}>{business.businessName}</Text>
        <Text style={styles.subhead}>
          Invoice {formatOrderNumber(order.id)}
        </Text>

        <View style={styles.row}>
          <Text style={styles.label}>Order placed</Text>
          <Text>{new Date(order.createdAt).toLocaleDateString("en-MY", { timeZone: "Asia/Kuala_Lumpur" })}</Text>
        </View>
        <View style={styles.row}>
          <Text style={styles.label}>Status</Text>
          <Text>{order.status.toUpperCase()}</Text>
        </View>
        <View style={styles.row}>
          <Text style={styles.label}>Payment</Text>
          <Text>{isPaid ? "Paid" : "Unpaid"}</Text>
        </View>

        <Text style={styles.sectionTitle}>Ship to</Text>
        <Text>{order.shippingName}</Text>
        <Text>{order.shippingLine1}</Text>
        {order.shippingLine2 ? <Text>{order.shippingLine2}</Text> : null}
        <Text>
          {order.shippingCity} {order.shippingPostcode}
        </Text>
        <Text>
          {order.shippingState}, {order.shippingCountry}
        </Text>
        <Text>{order.shippingPhone}</Text>
        <Text style={styles.label}>Email: {order.customerEmail}</Text>

        <Text style={styles.sectionTitle}>Items</Text>
        <View style={styles.tableHead}>
          <Text style={styles.col1}>Product</Text>
          <Text style={styles.col2}>Variant</Text>
          <Text style={styles.col3}>Qty</Text>
          <Text style={styles.col4}>Line total</Text>
        </View>
        {order.items.map((i) => {
          // D-08 (Phase 20): manual lines (productId/variantId === 'manual') render
          // directly from productName + unitPrice. No variant/config summary needed —
          // these are free-text POS lines with no product record in the DB.
          if (isManualLine(i)) {
            return (
              <View key={i.id} style={styles.tableRow}>
                <Text style={styles.col1}>{i.productName}</Text>
                <Text style={styles.col2}>{"—"}</Text>
                <Text style={styles.col3}>{String(i.quantity)}</Text>
                <Text style={styles.col4}>{formatMYR(i.lineTotal)}</Text>
              </View>
            );
          }
          const cfg = ensureOrderItemConfigData(i.configurationData);
          const summary = cfg?.computedSummary ?? i.variantLabel ?? (i.size ? `Size ${i.size}` : "—");
          return (
            <View key={i.id} style={styles.tableRow}>
              <Text style={styles.col1}>{i.productName}</Text>
              <Text style={styles.col2}>{summary}</Text>
              <Text style={styles.col3}>{String(i.quantity)}</Text>
              <Text style={styles.col4}>{formatMYR(i.lineTotal)}</Text>
            </View>
          );
        })}

        <View style={{ marginTop: 12 }}>
          <View style={styles.row}>
            <Text style={styles.label}>Subtotal</Text>
            <Text>{formatMYR(order.subtotal)}</Text>
          </View>
          <View style={styles.row}>
            <Text style={styles.label}>Shipping</Text>
            <Text>
              {isHandDelivery(order.shippingServiceName)
                ? HAND_DELIVERY_LABEL
                : formatMYR(order.shippingCost)}
            </Text>
          </View>
          <View style={styles.totalRow}>
            <Text>{isPaid ? "Total Paid" : "Total Amount Due"}</Text>
            <Text>
              {formatMYR(order.totalAmount)} {order.currency}
            </Text>
          </View>
        </View>

        <View style={styles.footer} fixed>
          <Text>
            {business.businessName} · {business.contactEmail} · WhatsApp{" "}
            {business.whatsappDisplay}
          </Text>
          <Text>{business.pdpaLine}</Text>
        </View>
      </Page>
    </Document>
  );
}
