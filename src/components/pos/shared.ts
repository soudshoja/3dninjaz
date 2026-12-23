import type { SaleLine } from "./queue";

export type CartLine = SaleLine & { k: string };

export const MNAME: Record<string, string> = { tng: "Touch 'n Go", cash: "Cash", bank_transfer: "Bank transfer" };
export const rm = (n: number) => "RM " + (Math.round(n * 100) / 100).toFixed(2);
/** For big totals: RM 1,284.50 */
export const rmBig = (n: number) => "RM " + (Math.round(n * 100) / 100).toLocaleString("en-MY", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const orderNo = (id: string) => "PN-" + id.replace(/-/g, "").slice(-8).toUpperCase();
export const lineTotal = (l: SaleLine) => l.qty * l.unit;
export const timeMY = (ms: number | string) =>
  new Date(ms).toLocaleTimeString("en-MY", { timeZone: "Asia/Kuala_Lumpur", hour: "numeric", minute: "2-digit" });
export const dayKeyMY = (ms: number | string) =>
  new Date(ms).toLocaleDateString("en-CA", { timeZone: "Asia/Kuala_Lumpur" });
export const dateMY = (ms: number | string) =>
  new Date(ms).toLocaleDateString("en-MY", { timeZone: "Asia/Kuala_Lumpur", day: "numeric", month: "short" });
export const weekdayMY = (ms: number | string) =>
  new Date(ms).toLocaleDateString("en-MY", { timeZone: "Asia/Kuala_Lumpur", weekday: "short", day: "numeric", month: "short" });

/** Shown the way it is said in Malaysia: 012-345 6789. The store adds the 60 itself. */
export function phoneText(raw: string): string {
  const only = raw.replace(/\D/g, "").replace(/^60(?=1)/, "0").slice(0, 11);
  const d = only && !only.startsWith("0") ? ("0" + only).slice(0, 11) : only;
  return d.length <= 3 ? d : d.length <= 6 ? d.slice(0, 3) + "-" + d.slice(3) : d.slice(0, 3) + "-" + d.slice(3, 6) + " " + d.slice(6);
}
/** The number as the store keeps it (60123456789), or null when it is too short. */
export function phoneMsisdn(raw: string): string | null {
  const d = raw.replace(/\D/g, "").replace(/^60(?=1)/, "").replace(/^0/, "");
  return d.length >= 8 ? "60" + d : null;
}
