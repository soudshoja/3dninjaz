/**
 * Offline store for the till (IndexedDB). Sales are written here FIRST, then
 * synced to the server, so a dropped signal never loses a sale. Everything is
 * wrapped so a blocked/missing IndexedDB (private mode) degrades to memory.
 */
import type { CounterProduct, SaleDiscount } from "@/lib/pos-counter-types";

export type SaleLine =
  | { kind: "tier"; productId: string; count: number; qty: number; name: string; label: string; unit: number }
  | { kind: "variant"; productId: string; variantId: string; qty: number; name: string; label: string; unit: number }
  | { kind: "custom"; name: string; price: number; qty: number; label: string; unit: number };

export type StoredSale = {
  id: string; // UUID, doubles as the server order id (idempotent retries)
  at: number;
  method: "tng" | "cash" | "bank_transfer";
  lines: SaleLine[];
  /** After the discount. */
  total: number;
  discount?: SaleDiscount & { off: number };
  status: "queued" | "synced" | "failed";
  orderNumber?: string;
  error?: string;
  phone?: string; // E.164-ish digits typed at the till
  receipt: "none" | "queued" | "sent" | "failed";
  /** The number is kept with the sale even when no receipt is sent. */
  contact?: "queued" | "saved";
  receiptError?: string;
  /** The event the till was open for when this was rung up (none = shop counter). */
  eventId?: string;
  eventName?: string;
  eventStartedAt?: number;
};

/** What the till is open for. Kept on the device so it survives a restart with no signal. */
export type TillSession =
  | { mode: "shop" }
  | { mode: "event"; id: string; name: string; place: string | null; startedAt: number };

/** An event change waiting to reach the store (start, rename, end, reopen). */
export type EventOp = { id: string; name: string; place?: string | null; startedAt?: number; closedAt?: number | null };

/** An event as the store knows it, with what it has taken. */
export type EventRow = { id: string; name: string; place: string | null; startedAt: string; closedAt: string | null; sales: number; saleCount: number };

const DB = "ninjaz-pos";
let memSales = new Map<string, StoredSale>();
let memMeta = new Map<string, unknown>();

function open(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      if (typeof indexedDB === "undefined") return resolve(null);
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => {
        r.result.createObjectStore("sales", { keyPath: "id" });
        r.result.createObjectStore("meta");
      };
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function tx<T>(store: "sales" | "meta", mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | null> {
  return open().then(
    (db) =>
      new Promise<T | null>((resolve) => {
        if (!db) return resolve(null);
        try {
          const req = fn(db.transaction(store, mode).objectStore(store));
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => resolve(null);
        } catch {
          resolve(null);
        }
      }),
  );
}

export async function putSale(s: StoredSale): Promise<void> {
  memSales.set(s.id, s);
  await tx("sales", "readwrite", (st) => st.put(s));
}
export async function allSales(): Promise<StoredSale[]> {
  const rows = await tx<StoredSale[]>("sales", "readonly", (st) => st.getAll());
  const list = rows ?? [...memSales.values()];
  return list.sort((a, b) => a.at - b.at);
}
export async function deleteSale(id: string): Promise<void> {
  memSales.delete(id);
  await tx("sales", "readwrite", (st) => st.delete(id));
}
export async function getMeta<T>(key: string): Promise<T | null> {
  const v = await tx<T>("meta", "readonly", (st) => st.get(key));
  return (v as T | null) ?? ((memMeta.get(key) as T | undefined) ?? null);
}
export async function setMeta(key: string, value: unknown): Promise<void> {
  memMeta.set(key, value);
  await tx("meta", "readwrite", (st) => st.put(value, key));
}
export type { CounterProduct };
export const _resetForTests = () => { memSales = new Map(); memMeta = new Map(); };
