/** The soft shadow under a model, painted once for each size. */
export function paintShadow(canvas: HTMLCanvasElement, halfX: number, halfZ: number, round: boolean, margin: number) {
  const scale = 2;
  canvas.width = Math.ceil((halfX + margin) * 2 * scale);
  canvas.height = Math.ceil((halfZ + margin) * 2 * scale);
  const c = canvas.getContext("2d");
  if (!c) return;
  const r = (round ? halfZ : 4) * scale;
  const [w, h] = [halfX * 2 * scale, halfZ * 2 * scale];
  // Only the blur is wanted, so the shape itself is drawn outside the picture.
  const away = canvas.width * 2;
  c.shadowColor = "rgba(27,31,74,.42)";
  c.shadowOffsetX = away;
  for (const blur of [margin * 0.85, margin * 0.25]) {
    c.shadowBlur = blur * scale;
    c.beginPath();
    const [x, y] = [margin * scale - away, margin * scale];
    c.moveTo(x + r, y);
    c.arcTo(x + w, y, x + w, y + h, r);
    c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r);
    c.arcTo(x, y, x + w, y, r);
    c.fill();
  }
}
