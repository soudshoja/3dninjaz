/**
 * Pictures of finished clickers for the bag, kept in this browser only.
 * Keyed by the bag line's key. The newest 12 are kept.
 */
import { useEffect, useState } from "react";

const KEY = "ninjaz-clicker-shots";
const LIMIT = 12;
type Shots = [key: string, url: string][];

function read(): Shots {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

export function saveClickerShot(lineKey: string, url: string) {
  try {
    const rest = read().filter(([k]) => k !== lineKey);
    localStorage.setItem(KEY, JSON.stringify([[lineKey, url], ...rest].slice(0, LIMIT)));
  } catch {
    // Storage full or blocked: the bag shows the product photo instead.
  }
}

export function useClickerShot(lineKey: string | undefined): string | null {
  const [shot, setShot] = useState<string | null>(null);
  useEffect(() => {
    const url = lineKey?.includes("::") ? read().find(([k]) => k === lineKey)?.[1] : null;
    setShot(url?.startsWith("data:image/") ? url : null);
  }, [lineKey]);
  return shot;
}
