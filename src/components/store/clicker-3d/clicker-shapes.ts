/**
 * The parts of the 3D clickers, in millimetres, built in code.
 *
 * Every plastic part is one outline swept around a corner circle, with the four
 * corners pushed apart: no push is a round key, one direction is the long round
 * base, both directions is a square key or tub. That keeps parts to a few
 * hundred triangles, with smooth edges and shading baked into the colours.
 */
import * as THREE from "three";

/** One point of an outline: radius, height, the way it faces, and how lit it is (1 = full). */
type Point = [r: number, y: number, nr: number, ny: number, light?: number];

/** A rounded corner from one facing to another, in degrees (0 = out, 90 = up). */
function bend(cr: number, cy: number, radius: number, from: number, to: number, light = 1, steps = 4, inside = false): Point[] {
  return Array.from({ length: steps + 1 }, (_, i) => {
    const a = THREE.MathUtils.degToRad(from + ((to - from) * i) / steps);
    const flip = inside ? -1 : 1;
    return [cr + Math.cos(a) * radius, cy + Math.sin(a) * radius, Math.cos(a) * flip, Math.sin(a) * flip, light] as Point;
  });
}

const CORNER_STEPS = 9;

export function sweep(outline: Point[], pushX: number, pushZ: number): THREE.BufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  const col: number[] = [];
  const corner: number[] = [];
  for (let q = 0; q < 4; q++) {
    const sx = q === 0 || q === 3 ? 1 : -1;
    const sz = q < 2 ? 1 : -1;
    for (let i = 0; i <= CORNER_STEPS; i++) {
      const a = ((q + i / CORNER_STEPS) * Math.PI) / 2;
      const c = Math.cos(a);
      const s = Math.sin(a);
      for (const [r, y, nr, ny, light = 1] of outline) {
        // The middle of a face has no radius: keep it in the middle.
        const mid = r === 0 ? 0 : 1;
        pos.push(c * r + sx * pushX * mid, y, s * r + sz * pushZ * mid);
        nor.push(c * nr, ny, s * nr);
        col.push(light, light, light);
        corner.push(sx * mid);
      }
    }
  }
  const rows = outline.length;
  const cols = 4 * (CORNER_STEPS + 1);
  const index: number[] = [];
  const at = (n: number, from: number[]) => new THREE.Vector3(from[n * 3], from[n * 3 + 1], from[n * 3 + 2]);
  const tri = (a: number, b: number, c: number) => {
    const p = at(a, pos);
    const face = at(b, pos).sub(p).cross(at(c, pos).sub(p));
    if (face.lengthSq() < 1e-10) return;
    const out = at(a, nor).add(at(b, nor)).add(at(c, nor));
    if (face.dot(out) >= 0) index.push(a, b, c);
    else index.push(a, c, b);
  };
  for (let i = 0; i < cols; i++) {
    const j = (i + 1) % cols;
    for (let k = 0; k < rows - 1; k++) {
      tri(i * rows + k, j * rows + k, j * rows + k + 1);
      tri(i * rows + k, j * rows + k + 1, i * rows + k + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(index);
  g.userData.corner = corner;
  g.userData.x = pos.filter((_, i) => i % 3 === 0);
  return g;
}

const BUILT_REACH = 1;
/** Sets how far the round ends of the long base are from its middle. */
export function stretch(g: THREE.BufferGeometry, reach: number) {
  const by = reach - BUILT_REACH;
  const p = g.getAttribute("position") as THREE.BufferAttribute;
  const { x, corner } = g.userData as { x: number[]; corner: number[] };
  for (let i = 0; i < x.length; i++) p.setX(i, x[i] + corner[i] * by);
  p.needsUpdate = true;
}

/** A closed block standing on y = `from`. `lean` makes the top narrower than the foot. */
function block(r: number, from: number, to: number, edge: number, lean = 0): Point[] {
  const low = r;
  const high = r - lean;
  return [
    [0, from, 0, -1, 0.7],
    [low - 0.5, from, 0, -1, 0.7],
    ...bend(low - 0.5, from + 0.5, 0.5, -90, 0, 0.8, 2),
    ...bend(high - edge, to - edge, edge, 0, 90),
    [0, to, 0, 1],
  ];
}

export type ClickerShape = "square" | "round";

export type ShapeSpec = {
  /** Distance from one key to the next. */
  pitch: number;
  /** Half the width of the whole clicker. */
  halfDepth: number;
  /** Where the letter stands. */
  capTop: number;
  press: number;
  /** Half the length of a clicker with one key. */
  end: number;
  build: () => {
    /** One per key, or one long part shared by all keys. */
    base: THREE.BufferGeometry;
    baseIsShared: boolean;
    cap: THREE.BufferGeometry;
    /** The raised ring on a round key, in the letter colour. */
    rim: THREE.BufferGeometry | null;
    /** A soft dark edge where a round key goes into the base. */
    well: THREE.BufferGeometry | null;
  };
};

function wellGeometry(inner: number, outer: number) {
  const g = new THREE.RingGeometry(inner, outer, 32, 3);
  g.rotateX(-Math.PI / 2);
  const p = g.getAttribute("position");
  const c: number[] = [];
  for (let i = 0; i < p.count; i++) {
    const t = (Math.hypot(p.getX(i), p.getZ(i)) - inner) / (outer - inner);
    c.push(0, 0, 0, 0.5 * (1 - t) ** 2);
  }
  g.setAttribute("color", new THREE.Float32BufferAttribute(c, 4));
  return g;
}

export const SHAPES: Record<ClickerShape, ShapeSpec> = {
  square: {
    pitch: 18.4,
    halfDepth: 9.2,
    capTop: 15.6,
    press: 2.6,
    end: 9.2,
    build: () => ({
      // A tub: up the outside, over the rim, down the inside to a dark floor.
      base: sweep(
        [
          [0, 0, 0, -1, 0.6],
          [2.4, 0, 0, -1, 0.6],
          ...bend(2.4, 0.8, 0.8, -90, 0, 0.8, 3),
          ...bend(3.3, 10.6, 0.7, 0, 90, 1, 3),
          ...bend(3, 10.6, 0.7, 90, 180, 0.9, 3),
          [2.2, 5, -1, 0, 0.3],
          [2.2, 5, 0, 1, 0.3],
          [0, 5, 0, 1, 0.3],
        ],
        5.2,
        5.2,
      ),
      baseIsShared: false,
      cap: sweep(block(3.1, 5.6, 15.6, 1.5, 0.6), 4.3, 4.3),
      rim: null,
      well: null,
    }),
  },
  round: {
    pitch: 19.4,
    halfDepth: 10,
    capTop: 14,
    press: 2.6,
    end: 10,
    build: () => ({
      // Built 1 mm long each way, so the straight sides exist to be stretched.
      base: sweep(block(10, 0, 9, 1.1, 0.3), BUILT_REACH, 0),
      baseIsShared: true,
      cap: sweep(block(8, 6, 14, 0.8, 0.35), 0, 0),
      rim: sweep(
        [
          [6.2, 13.9, -1, 0],
          ...bend(6.4, 14.25, 0.2, 180, 90, 1, 2),
          ...bend(6.75, 14.25, 0.2, 90, 0, 1, 2),
          [6.95, 13.9, 1, 0],
        ],
        0,
        0,
      ),
      well: wellGeometry(7.6, 9.6),
    }),
  },
};

type GlyphCommand = [string, ...number[]];
export type Glyphs = Record<string, GlyphCommand[]>;

/** A raised letter lying flat, standing on y = 0. */
export function letterGeometry(commands: GlyphCommand[] | undefined): THREE.BufferGeometry | null {
  if (!commands) return null;
  const path = new THREE.ShapePath();
  for (const [type, ...a] of commands) {
    if (type === "M") path.moveTo(a[0], a[1]);
    else if (type === "L") path.lineTo(a[0], a[1]);
    else if (type === "Q") path.quadraticCurveTo(a[0], a[1], a[2], a[3]);
    else if (type === "C") path.bezierCurveTo(a[0], a[1], a[2], a[3], a[4], a[5]);
    else if (type === "Z") path.currentPath?.closePath();
  }
  // TrueType outlines run clockwise, so `false`: clockwise is solid.
  const g = new THREE.ExtrudeGeometry(path.toShapes(false), {
    depth: 0.9,
    bevelEnabled: true,
    bevelSize: 0.18,
    bevelThickness: 0.18,
    bevelOffset: -0.08,
    bevelSegments: 2,
    curveSegments: 5,
  });
  g.rotateX(-Math.PI / 2);
  return g;
}
