"use client";

import { Briefcase, Cookie, Plus, TreePine, type LucideIcon } from "lucide-react";
import type { CounterOption, CounterProduct } from "@/lib/pos-counter-types";
import { rm } from "./shared";

/**
 * Pictures for the wall buttons, by "product id|option key". An item with no photo
 * yet shows an icon: add the photo to public/pos-icons/tiles and list it here.
 */
const T = "/pos-icons/tiles/";
const PHOTO: Record<string, string> = {
  "till:keycaps|themed": T + "keycap-themed.webp",
  "till:keycaps|food": T + "keycap-food.webp",
  "till:charm-keychain|1": T + "charm-keychain.webp",
  "till:special-clickers|harry-potter": T + "harry-potter.webp",
  "till:special-clickers|dunkin-donut": T + "dunkin-donut.webp",
  "till:special-clickers|matcha-girlie": T + "matcha-girlie.webp",
  "till:bento|1": T + "bento-single.webp",
  "till:bento|2": T + "bento-double.webp",
  "till:bento|4": T + "bento-four.webp",
};
const LUNCHBOX = T + "bento-lunchbox.webp";
/** Handed to the service worker so the wall has its pictures with no signal. */
export const WALL_PHOTOS = [...Object.values(PHOTO), LUNCHBOX];

const ICON: Record<string, { Icon: LucideIcon; tone: string; n?: number }> = {
  "till:special-clickers|christmas-house": { Icon: TreePine, tone: "green" },
  "till:special-clickers|macaroon": { Icon: Cookie, tone: "pink" },
  "till:retro-lunchbox|1": { Icon: Briefcase, tone: "amber" },
  "till:retro-lunchbox|2": { Icon: Briefcase, tone: "amber", n: 2 },
};

const GROUPS = ["Clicker", "Keycaps and keychain", "Special clickers", "Bento and lunchbox", "Other"] as const;
function groupOf(p: CounterProduct): (typeof GROUPS)[number] {
  if (p.id === "till:clicker") return "Clicker";
  if (p.id === "till:keycaps" || p.id === "till:charm-keychain") return "Keycaps and keychain";
  if (p.id === "till:special-clickers") return "Special clickers";
  if (/bento|lunch\s*box/i.test(p.name)) return "Bento and lunchbox";
  return "Other";
}
const ORDER = ["till:keycaps", "till:charm-keychain", "till:bento"];
const rank = (p: CounterProduct) => (ORDER.includes(p.id) ? ORDER.indexOf(p.id) - 10 : p.id === "till:retro-lunchbox" ? 1 : 0);

function nameOf(p: CounterProduct, o: CounterOption): string {
  if (p.id === "till:charm-keychain") return "Charm Keychain";
  if (p.id === "till:retro-lunchbox") return `Retro ${o.label}`;
  if (p.mode === "single") return p.name.replace(/\s+clicker$/i, "");
  return p.mode === "deal" ? o.label : `${p.name} ${o.label}`;
}

function Picture({ p, o }: { p: CounterProduct; o: CounterOption }) {
  const id = `${p.id}|${o.key}`;
  if (p.id === "till:clicker") {
    return <span className="pw-pic keys" aria-hidden>{Array.from({ length: Number(o.key) || 0 }, (_, i) => <i key={i} data-c={i}>{"ABCDEFGH"[i]}</i>)}</span>;
  }
  const photo = PHOTO[id] ?? (p.mode === "single" && /lunch\s*box/i.test(p.name) ? LUNCHBOX : p.image);
  if (photo) return <span className="pw-pic"><img src={photo} alt="" width={160} height={91} /></span>;
  const { Icon, tone, n = 1 } = ICON[id] ?? { Icon: Plus, tone: "plain" };
  return <span className={`pw-pic ic ${tone}`} aria-hidden>{Array.from({ length: n }, (_, i) => <Icon key={i} />)}</span>;
}

/** Every item the till sells on one screen: tap a picture to add one. */
export function ProductWall({ products, qtyFor, onAdd, onCustom }: { products: CounterProduct[]; qtyFor: (pid: string, key?: string) => number; onAdd: (p: CounterProduct, key: string) => void; onCustom: () => void }) {
  const last = GROUPS.filter((g) => products.some((p) => groupOf(p) === g));
  const customIn = last.includes("Special clickers") ? "Special clickers" : last[last.length - 1];
  return (
    <div className="pw">
      {last.map((g) => (
        <section key={g} aria-label={g}>
          <h2>{g}</h2>
          <div className="pw-g">
            {products.filter((p) => groupOf(p) === g).sort((a, b) => rank(a) - rank(b)).flatMap((p) => p.options.map((o) => {
              const q = qtyFor(p.id, o.key);
              const name = nameOf(p, o);
              return (
                <button key={`${p.id}|${o.key}`} type="button" className={`pw-t${q ? " on" : ""}`} onClick={() => onAdd(p, o.key)} aria-label={`${name}, ${rm(o.price)}${q ? `, ${q} in sale` : ""}`}>
                  <Picture p={p} o={o} />
                  <em>RM {Number.isInteger(o.price) ? o.price : o.price.toFixed(2)}</em>
                  <b>{name}</b>
                  {q ? <span className="pw-n">{q}</span> : null}
                </button>
              );
            }))}
            {g === customIn && <button type="button" className="pw-t custom" onClick={onCustom}><Plus aria-hidden /><b>Custom item</b></button>}
          </div>
        </section>
      ))}
    </div>
  );
}
