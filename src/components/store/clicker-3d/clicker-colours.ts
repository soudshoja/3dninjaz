/** Colour helpers for the 3D clicker builder. */
export type Colour = { id: string; name: string; hex: string };

function rgb(hex: string): [number, number, number] {
  const n = parseInt(hex.replace("#", "").slice(0, 6), 16);
  return Number.isNaN(n) ? [0, 0, 0] : [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function luminance(hex: string): number {
  const [r, g, b] = rgb(hex).map((v) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

export function nearest(colours: Colour[], hex: string): Colour | undefined {
  const [r, g, b] = rgb(hex);
  const far = (c: Colour) => {
    const [x, y, z] = rgb(c.hex);
    return (x - r) ** 2 + (y - g) ** 2 + (z - b) ** 2;
  };
  return colours.reduce<Colour | undefined>((best, c) => (!best || far(c) < far(best) ? c : best), undefined);
}

/** A random base, keycap and letter colour where the letter is easy to read. */
export function shuffleColours(base: Colour[], cap: Colour[], letter: Colour[]): [Colour, Colour, Colour] | null {
  if (!base.length || !cap.length || !letter.length) return null;
  const pick = (list: Colour[]) => list[Math.floor(Math.random() * list.length)];
  let best: [Colour, Colour, Colour] = [pick(base), pick(cap), pick(letter)];
  for (let i = 0; i < 60; i++) {
    const next: [Colour, Colour, Colour] = [pick(base), pick(cap), pick(letter)];
    if (contrast(next[1].hex, next[2].hex) >= 3 && contrast(next[0].hex, next[1].hex) >= 1.25) return next;
    if (contrast(next[1].hex, next[2].hex) > contrast(best[1].hex, best[2].hex)) best = next;
  }
  return best;
}
