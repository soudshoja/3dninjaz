import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, timingSafeEqual } from "node:crypto";

/**
 * Till device link.
 *
 * The counter till can be opened on a registered device with no login: the
 * owner opens /pos?k=<POS_DEVICE_KEY> once, the device gets a long-lived
 * cookie, and from then on /api/pos/* accepts it.
 *
 * What the link unlocks is the till ONLY (catalog, counter sales, receipts,
 * events, today). It is not an admin session and opens nothing under /admin.
 * Unset POS_DEVICE_KEY (or change it) to switch every device link off.
 */

export const POS_DEVICE_COOKIE = "pos_device";
/** About 13 months. Safari caps cookies near this anyway. */
export const POS_DEVICE_MAX_AGE = 400 * 24 * 3600;

const sha = (v: string) => createHash("sha256").update(v).digest();

function configuredKey(): string | null {
  const k = (process.env.POS_DEVICE_KEY ?? "").trim();
  // A short key would be guessable: treat it as "not configured".
  return k.length >= 32 ? k : null;
}

/** True when the key is the configured device key. Constant time. */
export function isDeviceKey(key: unknown): boolean {
  const k = configuredKey();
  if (!k || typeof key !== "string" || !key) return false;
  return timingSafeEqual(sha(key), sha(k));
}

/**
 * The device token: a digest of the key, never the key itself. It is the cookie
 * value, and the till keeps it (and puts it in the installed app's start
 * address) so the owner's key is used once and then gone from the device.
 */
export function deviceCookieValue(): string | null {
  const k = configuredKey();
  return k ? sha("pos-device-cookie|" + k).toString("hex") : null;
}

export function isDeviceCookie(value: unknown): boolean {
  const want = deviceCookieValue();
  if (!want || typeof value !== "string" || !value) return false;
  return timingSafeEqual(sha(value), sha(want));
}

/** Receipts a till device may send per hour: enough for a busy stall, too few to spam. */
const RECEIPT_LIMIT = 60;
const receiptTimes: number[] = [];
export function tillReceiptAllowed(now = Date.now()): boolean {
  while (receiptTimes.length && receiptTimes[0] < now - 3600_000) receiptTimes.shift();
  if (receiptTimes.length >= RECEIPT_LIMIT) return false;
  receiptTimes.push(now);
  return true;
}

const tillStore = new AsyncLocalStorage<{ till: true }>();

/**
 * Run the till's own work for a registered device. Only /api/pos route
 * handlers call this, and only after checking the device cookie. A browser
 * cannot enter this context: it is not a parameter of any action.
 */
export function runAsTill<T>(fn: () => Promise<T>): Promise<T> {
  return tillStore.run({ till: true }, fn);
}

/** True while the request is a registered till device doing till work. */
export function inTillContext(): boolean {
  return tillStore.getStore()?.till === true;
}
