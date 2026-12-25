/**
 * Small tools to build a toy from simple shapes, in millimetres.
 * Everything in one body becomes one mesh per colour the customer can choose,
 * plus one mesh for all fixed colours, so a detailed toy is still a few draws.
 */
import * as THREE from "three";
import { mergeGeometries, mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { Glyphs } from "./clicker-shapes";

export type V3 = [number, number, number];
/** A fixed colour, or the number of the customer's colour. */
export type Paint = string | number;
type Placing = { at?: V3; turn?: V3; size?: number | V3; shade?: (x: number, y: number, z: number) => number };

const deg = THREE.MathUtils.degToRad;

export class Body {
  private pieces = new Map<Paint, THREE.BufferGeometry[]>();
  /** Which way it goes when tapped, in millimetres. Not set: it cannot be tapped. */
  press: V3 | null = null;
  at: V3 = [0, 0, 0];

  add(source: THREE.BufferGeometry, paint: Paint, { at = [0, 0, 0], turn = [0, 0, 0], size = 1, shade }: Placing = {}) {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", source.getAttribute("position").clone());
    g.setAttribute("normal", source.getAttribute("normal").clone());
    const count = g.getAttribute("position").count;
    g.setIndex(source.index ? source.index.clone() : Array.from({ length: count }, (_, i) => i));
    const s = typeof size === "number" ? new THREE.Vector3(size, size, size) : new THREE.Vector3(...size);
    const spin = new THREE.Quaternion().setFromEuler(new THREE.Euler(deg(turn[0]), deg(turn[1]), deg(turn[2]), "YXZ"));
    g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(...at), spin, s));
    const c = new THREE.Color(typeof paint === "string" ? paint : "#fff");
    const lit = source.getAttribute("color");
    const p = g.getAttribute("position");
    const col = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const l = (lit ? lit.getX(i) : 1) * (shade ? shade(p.getX(i), p.getY(i), p.getZ(i)) : 1);
      col.set([c.r * l, c.g * l, c.b * l], i * 3);
    }
    g.setAttribute("color", new THREE.BufferAttribute(col, 3));
    const key = typeof paint === "string" ? "fixed" : paint;
    this.pieces.set(key, [...(this.pieces.get(key) ?? []), g]);
    source.dispose();
    return this;
  }

  build(material: (paint: Paint) => THREE.Material): THREE.Group {
    const group = new THREE.Group();
    for (const [paint, list] of this.pieces) {
      group.add(new THREE.Mesh(mergeGeometries(list), material(paint)));
      list.forEach((g) => g.dispose());
    }
    return group;
  }
}

export const ball = (r = 1, detail = 18) => new THREE.SphereGeometry(r, detail, Math.ceil(detail * 0.7));
export const rod = (top: number, foot: number, h: number, sides = 18) => new THREE.CylinderGeometry(top, foot, h, sides);
export const hoop = (r: number, thick: number, arc = 360, sides = 8, steps = 28) =>
  new THREE.TorusGeometry(r, thick, sides, Math.max(6, Math.round((steps * arc) / 360)), deg(arc));

/** Moves the points of a shape, then smooths its shading. */
export function mould(g: THREE.BufferGeometry, move: (p: THREE.Vector3) => void) {
  g.deleteAttribute("uv");
  g.deleteAttribute("normal");
  const p = g.getAttribute("position");
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    move(v.fromBufferAttribute(p, i));
    p.setXYZ(i, v.x, v.y, v.z);
  }
  const smooth = mergeVertices(g, 1e-3);
  g.dispose();
  smooth.computeVertexNormals();
  return smooth;
}

/** An outline of [radius, height] points turned around the middle. Go up the outside and down the inside. */
export function turned(outline: [number, number][], sides = 40) {
  return new THREE.LatheGeometry(outline.map(([r, y]) => new THREE.Vector2(r, y)), sides);
}

/** A cord through some points. */
export function cord(points: V3[], thick: number, steps = points.length * 5, sides = 7) {
  return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p))), steps, thick, sides);
}

/** A flat outline made thick, facing the front, with its back at z = 0. */
export function slab(shape: THREE.Shape | THREE.Shape[], depth: number, edge = 0.6, curve = 10) {
  return new THREE.ExtrudeGeometry(shape, {
    depth: depth - edge * 2,
    bevelEnabled: edge > 0,
    bevelSize: edge,
    bevelOffset: -edge,
    bevelThickness: edge,
    bevelSegments: 3,
    curveSegments: curve,
  }).translate(0, 0, edge);
}

export function box(w: number, h: number, d: number, round = 0.8) {
  return slab(roundRect(-w / 2, -h / 2, w, h, round), d, Math.min(0.5, round), 4);
}

export function roundRect(x: number, y: number, w: number, h: number, r: number) {
  const s = new THREE.Shape();
  s.moveTo(x + r, y);
  s.lineTo(x + w - r, y).quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + h - r).quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  s.lineTo(x + r, y + h).quadraticCurveTo(x, y + h, x, y + h - r);
  s.lineTo(x, y + r).quadraticCurveTo(x, y, x + r, y);
  return s;
}

/** A smooth closed outline through some points. */
export function blob(points: [number, number][]) {
  const curve = new THREE.CatmullRomCurve3(points.map(([x, y]) => new THREE.Vector3(x, y, 0)), true, "centripetal");
  return curve.getPoints(points.length * 6).map((p) => new THREE.Vector2(p.x, p.y));
}

/** A letter facing the front, centred, with its back at z = 0. `grow` makes it fatter all round. */
export function letter(glyphs: Glyphs, ch: string, size: number, depth: number, grow = 0) {
  const path = new THREE.ShapePath();
  for (const [type, ...a] of glyphs[ch] ?? []) {
    const n = a.map((v) => v * size);
    if (type === "M") path.moveTo(n[0], n[1]);
    else if (type === "L") path.lineTo(n[0], n[1]);
    else if (type === "Q") path.quadraticCurveTo(n[0], n[1], n[2], n[3]);
    else if (type === "C") path.bezierCurveTo(n[0], n[1], n[2], n[3], n[4], n[5]);
    else if (type === "Z") path.currentPath?.closePath();
  }
  // Kept small: a wider edge folds over itself in narrow gaps, such as in an E.
  const edge = Math.min(0.12 * size, depth / 4);
  return new THREE.ExtrudeGeometry(path.toShapes(false), {
    depth: depth - edge * 2,
    bevelEnabled: true,
    bevelSize: edge + grow,
    bevelOffset: -edge,
    bevelThickness: edge,
    bevelSegments: 2,
    curveSegments: 5,
  }).translate(0, 0, edge);
}

export function letterWidth(glyphs: Glyphs, ch: string) {
  let far = 0;
  for (const [, ...a] of glyphs[ch] ?? []) for (let i = 0; i < a.length; i += 2) far = Math.max(far, Math.abs(a[i]));
  return far * 2;
}

/** Points spread evenly over a ball. */
export function spread(count: number): V3[] {
  return Array.from({ length: count }, (_, i) => {
    const y = 1 - (2 * (i + 0.5)) / count;
    const r = Math.sqrt(1 - y * y);
    const a = i * 2.39996;
    return [Math.cos(a) * r, y, Math.sin(a) * r];
  });
}

/** Where a point on an egg shape is, and how to turn something to sit on it. Angles in degrees. */
export function on(egg: { at: V3; r: V3 }, side: number, height: number, out = 0): { at: V3; turn: V3 } {
  const [a, b] = [deg(side), deg(height)];
  const d: V3 = [Math.sin(a) * Math.cos(b), Math.sin(b), Math.cos(a) * Math.cos(b)];
  const n = new THREE.Vector3(d[0] / egg.r[0], d[1] / egg.r[1], d[2] / egg.r[2]).normalize();
  return {
    at: [egg.at[0] + d[0] * egg.r[0] + n.x * out, egg.at[1] + d[1] * egg.r[1] + n.y * out, egg.at[2] + d[2] * egg.r[2] + n.z * out],
    turn: [-THREE.MathUtils.radToDeg(Math.asin(n.y)), THREE.MathUtils.radToDeg(Math.atan2(n.x, n.z)), 0],
  };
}

export const step = THREE.MathUtils.smoothstep;
