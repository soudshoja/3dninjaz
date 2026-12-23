"use client";

import { useState } from "react";
import { Check, History, Pause, Plus, QrCode, Send } from "lucide-react";
import type { StoredSale } from "./queue";
import { lineTotal, MNAME, orderNo, phoneMsisdn, phoneText, rm, type CartLine } from "./shared";

type Method = StoredSale["method"];
const PAY: { id: Method; label: string }[] = [{ id: "tng", label: "Touch 'n Go" }, { id: "cash", label: "Cash" }, { id: "bank_transfer", label: "Bank" }];

/** The next two notes a customer is likely to hand over. */
function notesFor(total: number): number[] {
  return [10, 20, 50, 100].map((n) => Math.ceil(total / n) * n).filter((v, i, a) => v > total && a.indexOf(v) === i).sort((a, b) => a - b).slice(0, 2);
}

function PhoneField({ id, value, onChange }: { id: string; value: string; onChange: (v: string) => void }) {
  return (
    <div className="sp-ph">
      <label htmlFor={id}>Customer phone (optional)</label>
      {/* iPadOS can leave the page scrolled after its keyboard closes. */}
      <input id={id} type="tel" inputMode="tel" autoComplete="off" placeholder="012-345 6789" value={phoneText(value)} onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, 12))} onBlur={() => window.scrollTo(0, 0)} enterKeyHint="done" onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} />
    </div>
  );
}

/** The sale, how it is paid and the customer's number in one place, with no pop-ups. */
export function SalePane({ cart, total, count, held, armed, qr, onQr, onBigQr, onStep, onHold, onRecall, onClear, onPaid }: {
  cart: CartLine[]; total: number; count: number; held: number; armed: boolean; qr: string | null; onQr: (f: File) => void; onBigQr: () => void;
  onStep: (k: string, d: number) => void; onHold: () => void; onRecall: () => void; onClear: () => void; onPaid: (method: Method, phone: string | null, change: number) => void;
}) {
  const [method, setMethod] = useState<Method>("tng");
  // What the customer handed over: "exact", a note, or a typed amount.
  const [given, setGiven] = useState<"exact" | "other" | number>("exact");
  const [other, setOther] = useState("");
  const [phone, setPhone] = useState("");
  const notes = notesFor(total);
  // A note picked before more items were added may no longer be enough.
  const picked = typeof given === "number" && !notes.includes(given) ? "exact" : given;
  const typed = Number.parseFloat(other.replace(",", "."));
  const got = picked === "exact" ? total : picked === "other" ? typed : picked;
  const change = method === "cash" ? Math.round((got - total) * 100) / 100 : 0;
  const short = method === "cash" && !(change >= 0);
  const phoneBad = phone.length > 0 && !phoneMsisdn(phone);

  return (
    <>
      <div className="tk-h">
        <h2>Sale<span>{count} {count === 1 ? "item" : "items"}</span></h2>
        <button type="button" className="sm" onClick={onHold} disabled={!cart.length}><Pause aria-hidden /> Hold</button>
        <button type="button" className={`sm${armed ? " arm" : ""}`} onClick={onClear} disabled={!cart.length}>{armed ? "Tap again" : "Clear"}</button>
      </div>
      <ul className="sp-lines">
        {cart.map((l) => (
          <li key={l.k}>
            <span className="t">{l.name.replace(/ \(3 charms \+ name\)$/, "")}{l.label ? ` (${l.label})` : ""}</span>
            <span className="a">{rm(lineTotal(l))}</span>
            <span className="q">
              <button type="button" onClick={() => onStep(l.k, -1)} aria-label={`Remove one ${l.name}`}><span aria-hidden>−</span></button>
              <output>{l.qty}</output>
              <button type="button" onClick={() => onStep(l.k, 1)} aria-label={`Add one ${l.name}`}><Plus aria-hidden /></button>
            </span>
          </li>
        ))}
        {!cart.length && (
          <li className="tk-empty">
            Tap a picture to start a sale.
            {held ? <button type="button" className="sm" onClick={onRecall}><History aria-hidden /> Recall held sale ({held})</button> : null}
          </li>
        )}
      </ul>
      {cart.length > 0 && (
        <div className="sp-pay">
          <div className="sp-sum"><span>Total</span><strong>{rm(total)}</strong></div>
          <div className="sp-m" role="group" aria-label="How is the customer paying">
            {PAY.map((m) => <button key={m.id} type="button" aria-pressed={method === m.id} onClick={() => setMethod(m.id)}>{m.label}</button>)}
          </div>
          {method === "cash" && (
            <>
              <div className="sp-c" role="group" aria-label="Cash given">
                <button type="button" aria-pressed={picked === "exact"} onClick={() => setGiven("exact")}>Exact</button>
                {notes.map((n) => <button key={n} type="button" aria-pressed={picked === n} onClick={() => setGiven(n)}>RM {n}</button>)}
                <button type="button" aria-pressed={picked === "other"} onClick={() => setGiven("other")}>Other</button>
              </div>
              {picked === "other" && (
                <div className="sp-ph"><label htmlFor="sp-got">Cash given (RM)</label><input id="sp-got" type="text" inputMode="decimal" autoComplete="off" autoFocus value={other} onChange={(e) => setOther(e.target.value.replace(/[^\d.,]/g, "").slice(0, 8))} onBlur={() => window.scrollTo(0, 0)} enterKeyHint="done" onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} /></div>
              )}
              {picked !== "exact" && Number.isFinite(change) && <div className={`sp-chg${short ? " short" : ""}`} role="status"><span>{short ? "Still to collect" : "Give change"}</span><strong>{rm(Math.abs(change))}</strong></div>}
            </>
          )}
          {method === "tng" && (qr
            ? <button type="button" className="sp-qr" onClick={onBigQr}><img src={qr} alt="" /><span><b>Show the QR</b><small>Tap to make it big for the customer</small></span></button>
            : <label className="sp-qr add"><QrCode aria-hidden /><span><b>Add your QR</b><small>Pick the picture once, it stays here</small></span><input type="file" accept="image/*" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) onQr(f); }} /></label>)}
          <PhoneField id="sp-phone" value={phone} onChange={setPhone} />
          <button type="button" className="sp-go" disabled={short || phoneBad} onClick={() => onPaid(method, phoneMsisdn(phone), change)}>
            {phoneBad ? "Check the phone number" : method === "cash" ? "Cash received" : "Payment received"}
          </button>
        </div>
      )}
    </>
  );
}

/** Stays in the sale column after a payment until the next item is tapped. */
export function PaidPane({ sale, online, change, typed, setTyped, onSend, onNext }: { sale: StoredSale; online: boolean; change: number; typed: string; setTyped: (v: string) => void; onSend: (phone: string) => void; onNext: () => void }) {
  const kept = sale.phone ?? null;
  const phone = kept ?? phoneMsisdn(typed);
  const sent = sale.receipt === "sent";
  const queued = sale.receipt === "queued";
  return (
    <div className="sp-done" role="status">
      <div className="tick"><Check aria-hidden /></div>
      <h2>{rm(sale.total)} paid</h2>
      <p>{orderNo(sale.id)} · {MNAME[sale.method]}</p>
      {change > 0 && <div className="sp-chg big"><span>Give change</span><strong>{rm(change)}</strong></div>}
      <p>{sale.status === "failed" ? `The store rejected this sale: ${sale.error ?? "unknown reason"}. Find it under Report.` : sale.status === "synced" ? "Saved in the store." : online ? "Saving to the store..." : "Saved on this device. It goes to the store when there is signal."}</p>
      {kept ? <p><strong>Number saved: {phoneText(kept)}</strong></p> : <PhoneField id="sp-phone2" value={typed} onChange={setTyped} />}
      {sale.receipt === "failed" && <p className="err">{sale.receiptError ?? "Could not send the receipt"}.</p>}
      <button type="button" className={`sendwa${sent ? " sent" : ""}`} disabled={!phone || sent || queued} onClick={() => { if (phone) onSend(phone); }}>
        {sent ? <Check aria-hidden /> : <Send aria-hidden />}{sent ? "Receipt sent" : queued ? "Sending receipt..." : "WhatsApp receipt"}
      </button>
      <button type="button" className="sp-go" onClick={onNext}>Next sale</button>
    </div>
  );
}
