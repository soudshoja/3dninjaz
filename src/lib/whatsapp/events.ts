/**
 * WhatsApp notification event keys, labels, variable hints, default templates,
 * and the seed helper.
 *
 * NOT "use server" — safe to import from both client and server.
 * Templates and event keys are co-located here so the editor sidebar can read
 * the variable hints without a DB round-trip.
 *
 * TODO: wire order_cancelled when a cancellation flow calls the email sender
 * (sendOrderCancelledEmail exists in send-emails.ts but has no confirmed
 * call site at the time of writing — confirm with the team before wiring).
 */

import type { WhatsappNotificationSeed } from "@/lib/db/schema";

export const WHATSAPP_EVENT_KEYS = [
  "order_pending",
  "order_bank_transfer_instructions",
  "order_approved",
  "order_confirmation",
  "order_processing",
  "order_shipped",
  "order_delivered",
  "order_cancelled",
  "order_refunded",
  "return_requested",
  "return_approved",
  "return_rejected",
  "return_received",
  "return_expired",
  "draft_abandoned_reminder",
] as const;

export type WhatsappEventKey = (typeof WHATSAPP_EVENT_KEYS)[number];

export const WHATSAPP_EVENT_LABELS: Record<WhatsappEventKey, string> = {
  order_pending: "Order pending — payment link",
  order_bank_transfer_instructions:
    "Bank transfer — payment instructions (auto-sent on WhatsApp order)",
  order_approved: "Order approved / payment confirmed",
  order_confirmation: "Order confirmed / paid (PayPal)",
  order_processing: "Order processing",
  order_shipped: "Order shipped",
  order_delivered: "Order delivered",
  order_cancelled: "Order cancelled",
  order_refunded: "Order refunded",
  return_requested: "Return requested",
  return_approved: "Return approved",
  return_rejected: "Return rejected",
  return_received: "Return received",
  return_expired: "Return window expired",
  draft_abandoned_reminder:
    "Abandoned checkout — 24h reminder to the customer (OFF by default)",
};

// Variables each event template may use (surfaced in the editor sidebar).
export const WHATSAPP_EVENT_VARIABLES: Record<WhatsappEventKey, string[]> = {
  order_pending:      ["customerName", "orderNumber", "orderTotal", "paymentLink"],
  order_bank_transfer_instructions: [
    "customerName", "orderNumber", "orderTotal",
    "bankName", "bankAccountNumber", "bankAccountHolder",
  ],
  order_approved:     ["customerName", "orderNumber", "orderUrl"],
  order_confirmation: ["customerName", "orderNumber", "orderTotal", "orderUrl"],
  order_processing:   ["customerName", "orderNumber", "orderUrl"],
  order_shipped:      ["customerName", "orderNumber", "courierName", "trackingNo", "trackingUrl"],
  order_delivered:    ["customerName", "orderNumber", "orderUrl"],
  order_cancelled:    ["customerName", "orderNumber", "reason"],
  order_refunded:     ["customerName", "orderNumber", "refundAmount"],
  return_requested:   ["customerName", "orderNumber"],
  return_approved:    ["customerName", "orderNumber", "shipByDate"],
  return_rejected:    ["customerName", "orderNumber", "reason"],
  return_received:    ["customerName", "orderNumber"],
  return_expired:     ["customerName", "orderNumber"],
  draft_abandoned_reminder: ["customerName", "itemsSummary", "subtotal", "bagUrl"],
};

const DEFAULT_TEMPLATES: Record<WhatsappEventKey, string> = {
  order_pending:
    "Hi {{customerName}}, your 3D Ninjaz order {{orderNumber}} (RM {{orderTotal}}) is reserved! Complete payment here: {{paymentLink}} — link valid for 30 days.",
  // Auto-sent the moment a WhatsApp bank-transfer order is created — the
  // amount always matches that order's total (admin request 2026-06-13).
  order_bank_transfer_instructions:
    "Hi, from 3D Ninjaz\n\nTo proceed with your order, please make payment via bank transfer using the details below:\n\n{{bankAccountHolder}}\n{{bankName}}\n{{bankAccountNumber}}\n\nTotal to be paid {{orderTotal}}\n\nOnce payment has been paid please provide us with the bank in statement to confirm your order.\n\nThank you for supporting 3D Ninjaz! 😊\n\nKind regards,\n3D Ninjaz\n🌐 www.3dninjaz.com\nInstagram: @3dninjaz",
  order_approved:
    "Hi {{customerName}}, great news! Your payment for order {{orderNumber}} has been confirmed. We'll start preparing it soon. Track it: {{orderUrl}}",
  order_confirmation:
    "Hi {{customerName}}! 🥷 Your 3D Ninjaz order {{orderNumber}} is confirmed. Total: {{orderTotal}}. Track it: {{orderUrl}}",
  order_processing:
    "Hi {{customerName}}, your order {{orderNumber}} is now being prepared. We'll update you when it ships.",
  order_shipped:
    "Good news {{customerName}}! Order {{orderNumber}} has shipped via {{courierName}}. Tracking: {{trackingNo}} {{trackingUrl}}",
  order_delivered:
    "Your order {{orderNumber}} has been delivered, {{customerName}}. Enjoy! 🎉",
  order_cancelled:
    "Hi {{customerName}}, your order {{orderNumber}} has been cancelled. {{reason}}",
  order_refunded:
    "Hi {{customerName}}, a refund of {{refundAmount}} for order {{orderNumber}} has been processed.",
  return_requested:
    "Hi {{customerName}}, we received your return request for order {{orderNumber}}. We'll review it shortly.",
  return_approved:
    "Hi {{customerName}}, your return for order {{orderNumber}} is approved. Please ship it back by {{shipByDate}}.",
  return_rejected:
    "Hi {{customerName}}, your return request for order {{orderNumber}} was not approved. {{reason}}",
  return_received:
    "Hi {{customerName}}, we've received your returned item for order {{orderNumber}}. Thank you!",
  return_expired:
    "Hi {{customerName}}, your return window for order {{orderNumber}} has expired as the item was not shipped within the required timeframe. Please contact support if you need help.",
  // Sent to the CUSTOMER (not the admin) ~24h after they reached checkout and
  // never paid. Deliberately closes by stating it is one-off: exactly one
  // reminder is ever sent per draft (enforced by checkout_drafts
  // .customer_notified_at), so there is no opt-out list to honour and we should
  // not imply one exists.
  draft_abandoned_reminder:
    "Hi {{customerName}}, you left {{itemsSummary}} (RM{{subtotal}}) in your 3D Ninjaz bag 🥷\n\nStill want it? Pick up where you left off: {{bagUrl}}\n\nThis is a one-off reminder — we won't message you about this again.",
};

/**
 * Per-event default for the `enabled` column at seed time. Anything not listed
 * defaults to true, matching the original behaviour for the order/return events.
 *
 * draft_abandoned_reminder is false ON PURPOSE. It messages customers who never
 * messaged us first, over an Evolution/Baileys personal-account gateway, so
 * enabling it is a deliberate business decision the admin makes in
 * /admin/notifications — not something a lazy seed switches on during an
 * unrelated deploy. Note that getWhatsappNotificationsAll() backfills newly
 * added keys automatically, so without this map the reminder would have gone
 * live by itself.
 */
const DEFAULT_ENABLED: Partial<Record<WhatsappEventKey, boolean>> = {
  draft_abandoned_reminder: false,
};

export function seedWhatsappNotifications(): WhatsappNotificationSeed[] {
  return WHATSAPP_EVENT_KEYS.map((eventKey) => ({
    eventKey,
    enabled: DEFAULT_ENABLED[eventKey] ?? true,
    template: DEFAULT_TEMPLATES[eventKey],
  }));
}

// Pure renderer — substitutes {{var}} with vars[var] (missing → "").
export function renderWhatsappTemplate(
  template: string,
  vars: Record<string, unknown>,
): string {
  return template.replace(/\{\{(\w+)\}\}/g, (_, name: string) => {
    const v = vars[name];
    return v === undefined || v === null ? "" : String(v);
  });
}

// Normalise a phone to Evolution digit form (country code, no +, no spaces).
// Numbers are stored with their country code already (phone.ts
// sanitizeToMsisdn), so only Malaysian shorthand gets "60" added:
//   "+60 11 2543 4730" → "601125434730"   (already international)
//   "0125434730"       → "60125434730"    (MY trunk zero)
//   "125434730"        → "60125434730"    (MY mobile, no prefix)
//   "6581234567"       → "6581234567"     (Singapore, left alone)
//   "00447911123456"   → "447911123456"   (international 00 prefix)
// The old rule added "60" to ANY number of 10 digits or fewer, which turned
// valid 10-digit Singapore, Brunei and New Zealand numbers into non-existent
// "60…" ones that WhatsApp rejects.
export function normalizeMsisdn(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let d = raw.replace(/\D/g, "");
  if (!d) return null;
  if (d.startsWith("00")) d = d.slice(2);
  else if (d.startsWith("0")) d = "60" + d.slice(1);
  else if (/^1\d{8,9}$/.test(d)) d = "60" + d;
  // E.164 allows at most 15 digits; below 8 is never a real mobile number.
  return d.length >= 8 && d.length <= 15 ? d : null;
}
