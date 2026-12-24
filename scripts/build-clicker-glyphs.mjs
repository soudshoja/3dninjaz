/**
 * Builds src/components/store/clicker-3d/glyphs.json: the outlines of the
 * raised letters on the 3D keyboard clicker, in millimetres and centred.
 *
 * Source font: Lilita One, Copyright (c) 2011 Juan Montoreano, SIL Open Font
 * License 1.1 (see src/components/store/clicker-3d/GLYPHS-LICENSE.txt).
 *
 * Run: node scripts/build-clicker-glyphs.mjs <path to LilitaOne-Regular.ttf>
 */
import fs from "node:fs";
import opentype from "three/examples/jsm/libs/opentype.module.js";

const src = process.argv[2];
if (!src) throw new Error("Pass the path to the .ttf file");
const buf = fs.readFileSync(src);
const font = opentype.parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));

const CAP_HEIGHT_MM = 8.6;
const MAX_WIDTH_MM = 10.4;
const capUnits = font.charToGlyph("H").getBoundingBox().y2;
const r = (n) => Math.round(n * 1000) / 1000;

const out = {};
for (const ch of "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789") {
  const g = font.charToGlyph(ch);
  const b = g.getBoundingBox();
  const s = Math.min(CAP_HEIGHT_MM / capUnits, MAX_WIDTH_MM / (b.x2 - b.x1));
  const cx = (b.x1 + b.x2) / 2;
  const cy = (b.y1 + b.y2) / 2;
  const X = (v) => r((v - cx) * s);
  const Y = (v) => r((v - cy) * s);
  out[ch] = g.path.commands.map((c) => {
    if (c.type === "Z") return ["Z"];
    const a = [c.type];
    if (c.x1 !== undefined) a.push(X(c.x1), Y(c.y1));
    if (c.x2 !== undefined) a.push(X(c.x2), Y(c.y2));
    a.push(X(c.x), Y(c.y));
    return a;
  });
}
fs.writeFileSync("src/components/store/clicker-3d/glyphs.json", JSON.stringify(out));
console.log(Object.keys(out).length, "glyphs");
