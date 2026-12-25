/**
 * The toys that have a 3D page. Every shape is our own, built in code from our
 * product photos. Brand logos and film characters are left out on purpose.
 */
import * as THREE from "three";
import { sweep, type Glyphs } from "./clicker-shapes";
import { ball, blob, Body, box, cord, hoop, letter, letterWidth, mould, on, rod, roundRect, slab, spread, step, turned, type Paint, type V3 } from "./toy-kit";
import type { ToyChoice, ToyName } from "./toy-for";
import type { Box } from "./viewer";

export type Model = {
  bodies: Body[];
  box: Box;
  /** What casts the shadow, when it is less than everything. */
  foot?: Pick<Box, "x" | "z">;
};
export type Toy = {
  /** Colours shown until the customer picks. */
  colours: string[];
  polar: number;
  turn: [number, number];
  build: (choice: ToyChoice, glyphs: Glyphs) => Model;
};

const BLACK = "#1b1b1f";
const WHITE = "#f7f5f0";
const LEAF = "#2f8f3f";

const has = (picks: string[], word: string) => picks.some((p) => p.toLowerCase().includes(word));

function pressed(by: V3) {
  const b = new Body();
  b.press = by;
  return b;
}

type Egg = { at: V3; r: V3 };
const egg = (b: Body, e: Egg, paint: Paint, detail = 26) => b.add(ball(1, detail), paint, { at: e.at, size: e.r });

/** Two eyes and a smile on an egg shape. */
function face(b: Body, e: Egg, o: { apart: number; up: number; eye: number; smile: number; cheeks?: boolean; whites?: boolean }) {
  for (const side of [-1, 1]) {
    const eye = on(e, side * o.apart, o.up);
    if (o.whites) b.add(ball(1, 16), "#ffffff", { ...eye, size: [o.eye * 1.75, o.eye * 2, o.eye * 0.6] });
    const pupil = on(e, side * (o.apart - (o.whites ? 2 : 0)), o.up, o.whites ? o.eye * 0.45 : 0);
    b.add(ball(1, 14), BLACK, { ...pupil, size: [o.eye, o.eye * 1.1, o.eye * 0.45] });
    b.add(ball(1, 8), "#ffffff", { ...on(e, side * o.apart - 2.5, o.up + 3, o.eye * (o.whites ? 0.85 : 0.4)), size: o.eye * 0.3 });
    if (o.cheeks) b.add(ball(1, 10), "#f2a0ae", { ...on(e, side * (o.apart + 13), o.up - 9), size: [o.eye * 0.75, o.eye * 0.45, 0.25] });
  }
  const mouth = on(e, 0, o.up - 9, 0.05);
  b.add(hoop(o.smile, o.smile * 0.17, 180, 6), BLACK, { at: mouth.at, turn: [mouth.turn[0], 0, 180] });
}

/** A key ring lying on the table, with a few links to the toy. */
function keyRing(b: Body, x: number, y: number) {
  for (let i = 0; i < 4; i++) {
    const t = i / 3;
    b.add(hoop(1.5, 0.4, 360, 6, 14), "#c3c8d2", { at: [x - 1 - i * 2.2, y * (1 - t) ** 1.5 + 0.8, 0], turn: [i % 2 ? 90 : 25, 0, 0], size: [1.25, 1, 1] });
  }
  b.add(hoop(5.6, 0.65, 360, 8, 36), "#c3c8d2", { at: [x - 14, 0.8, 0], turn: [90, 0, 0] });
}

// ---- dumpling -------------------------------------------------------------
const dumpling: Toy = {
  colours: ["#F7E6DE"],
  polar: 1.12,
  turn: [-0.2, -0.45],
  build() {
    const steamer = new Body();
    const wood = (x: number, y: number, z: number) => 0.94 + 0.06 * Math.sin(Math.atan2(z, x) * 46 + y * 0.8);
    steamer.add(
      turned([[0, 0], [16.2, 0], [16.9, 0.3], [17.1, 1], [17.1, 4.6], [16.6, 5], [16.6, 5.4], [17.4, 5.8], [17.6, 6.4], [17.6, 10.2], [17.3, 10.9], [16.7, 11.1], [16, 10.9], [15.7, 10.3], [15.6, 5], [0, 5]], 56),
      "#dba66b",
      { shade: (x, y, z) => wood(x, y, z) * (Math.hypot(x, z) < 15.8 && y < 10.4 ? 0.5 : 1) },
    );
    keyRing(steamer, -17.6, 6);
    const bun = pressed([0, -3, 0]);
    const e: Egg = { at: [0, 10.5, 0], r: [14.9, 14.4, 14.9] };
    bun.add(
      mould(ball(1, 84), (p) => {
        const h = p.y;
        const fold = 0.5 + 0.5 * Math.cos(Math.atan2(p.z, p.x) * 13 + h * 2.2);
        const deep = step(h, 0.45, 0.93) * 0.15;
        p.x *= 1 - deep * fold;
        p.z *= 1 - deep * fold;
        p.y += step(h, 0.9, 1) * 0.1 - deep * fold * 0.25;
        p.multiply(new THREE.Vector3(...e.r)).add(new THREE.Vector3(...e.at));
      }),
      0,
    );
    face(bun, e, { apart: 21, up: 21, eye: 1.55, smile: 1.5, cheeks: true });
    return { bodies: [steamer, bun], box: { x: [-37, 18], y: [0, 27], z: [-17, 17] }, foot: { x: [-17, 17], z: [-17, 17] } };
  },
};

// ---- berry tart -----------------------------------------------------------
function blueberry(b: Body, at: V3, r = 2.75) {
  const lean: V3 = [at[2] * 5, 0, -at[0] * 5];
  b.add(ball(r, 16), "#27457c", { at });
  const top = new THREE.Vector3(0, r * 0.93, 0).applyEuler(new THREE.Euler(...(lean.map(THREE.MathUtils.degToRad) as V3), "YXZ"));
  b.add(hoop(r * 0.38, r * 0.14, 360, 6, 10), "#1b3160", { at: [at[0] + top.x, at[1] + top.y, at[2] + top.z], turn: [lean[0] + 90, 0, lean[2]] });
}
function raspberry(b: Body, at: V3) {
  b.add(ball(1.7, 10), "#c22a2c", { at });
  for (const [x, y, z] of spread(26)) b.add(ball(0.68, 7), "#de3f3b", { at: [at[0] + x * 1.75, at[1] + y * 2.05, at[2] + z * 1.75] });
}
const tart: Toy = {
  colours: [],
  polar: 0.82,
  turn: [-0.1, -0.5],
  build({ picks }) {
    const crust = new Body();
    crust.add(
      mould(turned([[0, 0], [11.6, 0], [12.4, 0.5], [13, 2], [14.6, 7], [16.2, 13], [16.4, 14], [16, 14.7], [15, 14.7], [14.4, 14.2], [14.1, 12], [13.8, 9], [0, 9]], 180), (p) => {
        // Only the outside is fluted: soft bumps with narrow grooves between.
        const outside = step(Math.hypot(p.x, p.z) - (12.3 + p.y * 0.28), -1.3, -0.1);
        const wave = 1 + 0.075 * outside * (Math.abs(Math.cos(Math.atan2(p.z, p.x) * 9)) - 0.6);
        p.x *= wave;
        p.z *= wave;
      }),
      "#cf9f70",
      { shade: (x, y, z) => (Math.hypot(x, z) < 14.2 && y < 13 ? 0.55 : 0.85 + 0.15 * step(y, 0, 12)) },
    );
    for (let i = 0; i < 20; i++) {
      const t = i / 19;
      crust.add(ball(0.85, 8), "#d9b154", { at: [-15.5 - t * 17, Math.max(0.85, 11 * (1 - t * 2.2) ** 2 * (t < 0.45 ? 1 : 0) + 0.85), 3 * Math.sin(t * 5)] });
    }
    const top = pressed([0, -2.5, 0]);
    top.add(turned([[13.8, 9.5], [13.8, 13.4], [13.3, 14.2], [12, 14.6], [0, 14.6]], 40), "#f3dc8c");
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2;
      top.add(mould(ball(1, 18), (p) => {
        p.y += step(p.y, 0.6, 1) * 0.22;
      }), WHITE, { at: [Math.cos(a) * 9, 14.9, Math.sin(a) * 9], size: [3.1, 2.5, 3.1] });
    }
    top.add(ball(1, 18), WHITE, { at: [0, 14, 0], size: [7, 3.2, 7] });
    const mixed = !picks.length || has(picks, "raspberry");
    blueberry(top, [0, 19.6, 0]);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + 0.3;
      const at: V3 = [Math.cos(a) * 5.1, 18, Math.sin(a) * 5.1];
      if (mixed && i % 2) raspberry(top, at);
      else blueberry(top, at);
    }
    if (mixed) {
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * Math.PI * 2 + 0.3;
        raspberry(top, [Math.cos(a) * 8.2, 17.4, Math.sin(a) * 8.2]);
      }
    }
    if (has(picks, "pearl")) {
      for (const [x, y, z] of [[2.6, 21.2, 1.2], [-2.4, 21.2, 1.6], [0.2, 21.2, -2.9], [5.2, 20.7, 3.4], [-5.4, 20.7, 2.8], [0.4, 20.7, 5.9], [-3, 20.6, -5.2], [4.4, 20.6, -4]] as V3[]) top.add(ball(0.8, 10), "#ffffff", { at: [x, y, z] });
    }
    return { bodies: [crust, top], box: { x: [-33, 17], y: [0, 22], z: [-17, 17] }, foot: { x: [-13, 13], z: [-13, 13] } };
  },
};

// ---- 67 -------------------------------------------------------------------
const sixSeven: Toy = {
  colours: ["#0086D6", "#00AE42"],
  polar: 1.2,
  turn: [-0.35, -0.6],
  build(_, glyphs) {
    const outline = (inset: number) => {
      const s = new THREE.Shape();
      const [r, right, c] = [17 - inset, 28 - inset, 5];
      s.moveTo(-11, inset);
      s.lineTo(right - c, inset).quadraticCurveTo(right, inset, right, inset + c);
      s.lineTo(right, 34 - inset - c).quadraticCurveTo(right, 34 - inset, right - c, 34 - inset);
      s.lineTo(-11, 34 - inset);
      s.absarc(-11, 17, r, Math.PI / 2, (Math.PI * 3) / 2, false);
      return s;
    };
    const base = new Body();
    base.add(slab(outline(0), 9, 1.2, 20), "#f4f4f2", { at: [0, 0, -9] });
    const rim = outline(0);
    rim.holes.push(new THREE.Path(outline(2.2).getPoints(20).reverse()));
    base.add(slab(rim, 6, 0.7, 20), "#f4f4f2", { at: [0, 0, -1] });
    for (const x of [-16, -9]) base.add(rod(1.4, 1.4, 0.3, 16), "#4a4d55", { at: [x, 17 + Math.sqrt(17 ** 2 - (x + 11) ** 2), -4], turn: [0, 0, -(x + 11) * 3.4] });
    const six = pressed([0, 0, -2.6]);
    six.add(rod(14, 14, 5, 48), "#fbfbfa", { at: [-11, 17, 2], turn: [90, 0, 0] });
    six.add(letter(glyphs, "6", 2.95, 4.6), 0, { at: [-11, 17, 4.2] });
    const seven = pressed([0, 0, -2.6]);
    seven.add(letter(glyphs, "7", 3.1, 9), 1, { at: [14, 17, 0], size: [1.12, 1, 1] });
    return { bodies: [base, six, seven], box: { x: [-28, 28], y: [0, 34], z: [-9, 9] } };
  },
};

// ---- candy in a bag -------------------------------------------------------
const candy: Toy = {
  colours: ["#DE4343", "#EED230"],
  polar: 1.15,
  turn: [-0.08, -0.22],
  build({ picks }, glyphs) {
    const bag = new Body();
    const [rx, rz] = [16, 12.5];
    const lip = (a: number) => 1.3 * Math.cos(a * 2);
    bag.add(
      mould(turned([[0, 0], [0.86, 0], [0.93, 0.6], [0.96, 2], [0.97, 8], [1, 16], [1.05, 23], [1.05, 23.5], [1.02, 23.5], [0.99, 22], [0.93, 14], [0, 13]], 72), (p) => {
        const a = Math.atan2(p.z, p.x);
        const r = Math.hypot(p.x, p.z);
        const crease = 1 + 0.012 * Math.sin(a * 11 + p.y * 0.5) * step(p.y, 0, 4);
        if (r > 0.5) p.y += lip(a) * step(p.y, 14, 23);
        p.x *= rx * crease;
        p.z *= rz * crease;
      }),
      1,
      { shade: (x, y, z) => (Math.hypot(x / rx, z / rz) < 0.98 && y > 12.5 ? 0.62 : 1) },
    );
    for (const side of [-1, 1]) {
      bag.add(mould(box(3.6, 25, 1.6, 0.5), (p) => {
        p.x += side * (rx * (0.97 + 0.07 * step(p.y, -4, 12)) + 0.9);
        p.y += 12.8;
        p.z -= 0.8;
      }), 1);
    }
    // The words follow the round front of the bag. Our own letters, not a logo.
    const word = picks.length && !has(picks, "candies") ? "M&M" : "CANDIES";
    const size = word === "M&M" ? 0.95 : 0.5;
    const widths = [...word].map((ch) => letterWidth(glyphs, ch) * size + 0.95);
    let x = -widths.reduce((a, b) => a + b, 0) / 2;
    [...word].forEach((ch, i) => {
      const mid = x + widths[i] / 2;
      x += widths[i];
      const a = mid / 14.6;
      const at = (out: number): V3 => [Math.sin(a) * (rx * 0.99 + out), 11.5 - (mid / 13) ** 2 * 0.6, Math.cos(a) * (rz * 0.99 + out)];
      const turn: V3 = [-2, THREE.MathUtils.radToDeg(Math.atan2(Math.sin(a) / rx, Math.cos(a) / rz)), -mid * 0.45];
      bag.add(letter(glyphs, ch, size, 0.9, 0.55), "#fffdf6", { at: at(-0.3), turn });
      bag.add(letter(glyphs, ch, size, 0.9), "#4a2a1c", { at: at(0.25), turn });
    });
    const sweet = pressed([0, -3, 0]);
    const e: Egg = { at: [0, 26.5, 0], r: [13.4, 12.6, 11.4] };
    egg(sweet, e, 0, 40);
    face(sweet, e, { apart: 19, up: 20, eye: 1.7, smile: 2.6, whites: true });
    return { bodies: [bag, sweet], box: { x: [-19, 19], y: [0, 39], z: [-13, 13] } };
  },
};

// ---- strawberries and frogs -----------------------------------------------
function strawberry(b: Body, at: V3, r: number, o: { skin: string; seed: string; seeds: number; turn?: V3; detail?: number }) {
  const spin = new THREE.Euler(...((o.turn ?? [0, 0, 0]).map(THREE.MathUtils.degToRad) as V3), "YXZ");
  // Wide at the shoulders, narrow at the tip, tip pointing up.
  const form = (p: THREE.Vector3) => {
    const w = 1 - 0.3 * step(p.y, -0.2, 1) + 0.04 * step(-p.y, 0, 0.8);
    return p.set(p.x * w * r, p.y * r * 1.08, p.z * w * r).applyEuler(spin).add(new THREE.Vector3(...at));
  };
  b.add(mould(ball(1, o.detail ?? 16), form), o.skin);
  const mid = new THREE.Vector3(...at);
  for (const s of spread(o.seeds)) {
    const p = form(new THREE.Vector3(...s));
    const n = p.clone().sub(mid).normalize();
    b.add(ball(1, 6), o.seed, {
      at: [p.x, p.y, p.z],
      turn: [-THREE.MathUtils.radToDeg(Math.asin(n.y)), THREE.MathUtils.radToDeg(Math.atan2(n.x, n.z)), 0],
      size: [r * 0.06, r * 0.095, r * 0.035],
    });
  }
}
function leaves(b: Body, at: V3, count: number, long: number, droop: number, colour: string, start = 0, clearFront = false) {
  for (let i = 0; i < count; i++) {
    const a = (i / count) * 360 + start;
    if (clearFront && Math.cos(THREE.MathUtils.degToRad(a)) > 0.45) continue;
    const g = mould(ball(1, 12), (p) => {
      const t = (p.z + 1) / 2;
      const w = Math.sin(Math.PI * Math.min(1, t * 0.86 + 0.14));
      p.set(p.x * long * 0.3 * w, p.y * 0.5 + Math.abs(p.x) * 0.5 * w - t * t * long * droop, t * long);
    });
    b.add(g, colour, { at, turn: [0, a, 0] });
  }
}
function basket(colour: string) {
  const b = new Body();
  b.add(
    sweep(
      [[0, 0, 0, -1, 0.7], [1.6, 0, 0, -1, 0.7], [2, 0.3, 0.8, -0.6, 0.8], [4.6, 17.2, 0.99, -0.15], [5.4, 17.4, 0.7, -0.7], [5.6, 18, 1, 0], [5.6, 19.6, 1, 0], [5.2, 20, 0, 1], [4, 20, 0, 1], [3.7, 19.6, -1, 0.1, 0.8], [2.6, 9, -1, 0.1, 0.35], [0, 9, 0, 1, 0.3]],
      11,
      11,
    ),
    colour,
  );
  // Slits and ribs on each side; the walls lean out by about 9 degrees.
  const dark = `#${new THREE.Color(colour).multiplyScalar(0.28).getHexString()}`;
  for (let s = 0; s < 4; s++) {
    for (const x of [-7, 0, 7]) {
      const spot = (y: number, sideways: number, out: number): V3 => {
        const a = (s * Math.PI) / 2;
        const d = 13 + (y / 17.2) * 2.6 + out;
        return [Math.cos(a) * sideways + Math.sin(a) * d, y, -Math.sin(a) * sideways + Math.cos(a) * d];
      };
      b.add(box(2, 7, 0.5, 0.3), dark, { at: spot(5.5, x, -0.32), turn: [8.7, s * 90, 0] });
      if (x) b.add(box(1.4, 14, 0.9, 0.4), colour, { at: spot(9, x / 2, -0.3), turn: [8.7, s * 90, 0] });
    }
  }
  return b;
}
const PILE: V3[] = [
  [-8.4, 17, -8.4], [0, 17.6, -9], [8.4, 17, -8.4], [-9, 17.6, 0], [9, 17.6, 0], [-8.4, 17, 8.4], [0, 17.6, 9], [8.4, 17, 8.4],
  [-4.4, 22.4, -4.2], [4.6, 22.8, -4], [-4.4, 22.4, 4.6], [4.6, 22, 4.6],
];
function smallFrog(b: Body, at: V3, turn: number) {
  const spin = THREE.MathUtils.degToRad(turn);
  const place = (x: number, y: number, z: number): V3 => [at[0] + x * Math.cos(spin) + z * Math.sin(spin), at[1] + y, at[2] - x * Math.sin(spin) + z * Math.cos(spin)];
  b.add(ball(1, 14), "#a9c86a", { at, size: [4.9, 4.2, 4.6], turn: [0, turn, 0] });
  for (const s of [-1, 1]) {
    b.add(ball(1.55, 10), "#a9c86a", { at: place(s * 2.5, 3.5, 1.9) });
    b.add(ball(1, 9), "#4a3126", { at: place(s * 2.6, 3.8, 3), turn: [0, turn, 0], size: [1.1, 1.1, 0.7] });
    b.add(ball(0.34, 6), "#ffffff", { at: place(s * 2.6 - 0.3, 4.3, 3.6) });
  }
  b.add(hoop(0.95, 0.2, 180, 5), "#5b7a2c", { at: place(0, 1.6, 4.35), turn: [-12, turn, 180] });
  b.add(ball(1, 9), "#efb45c", { at: place(0, -1.3, 3.7), turn: [0, turn, 0], size: [1.8, 1.4, 0.9] });
}
const RED = { skin: "#cf1f2e", seed: "#f4cf6a" };
const strawberryFrog: Toy = {
  colours: [],
  polar: 1.1,
  turn: [-0.3, -0.6],
  build({ picks }) {
    const pick = picks[0]?.toLowerCase() ?? "";
    const square: Box = { x: [-17, 17], y: [0, 27], z: [-17, 17] };
    if (pick.includes("basket")) {
      const frogs = pick.includes("frog");
      const pale = pick.includes("korean");
      const b = basket(frogs || pale ? "#a9672f" : "#5fb4bd");
      const fill = pressed([0, -3, 0]);
      PILE.forEach((at, i) => {
        if (frogs) smallFrog(fill, at, [-20, 10, 25, -30, 35, -10, 5, 20, -15, 20, -8, 12][i]);
        else strawberry(fill, at, i < 8 ? 5 : 5.2, { ...(pale ? { skin: "#f6dcc4", seed: "#b5322f" } : RED), seeds: 26, turn: [at[2] * 5, 0, -at[0] * 5] });
      });
      if (!frogs) leaves(fill, [0, 27.2, 0], 7, 8.4, 0.3, pale ? "#9cc46a" : LEAF);
      return { bodies: [b, fill], box: square };
    }
    const green = "#a8c95c";
    const frog = new Body();
    egg(frog, { at: [0, 9.5, -1], r: [12.5, 9.5, 11.5] }, green);
    const head: Egg = { at: [0, 16.5, 3.5], r: [12, 8.6, 9.2] };
    egg(frog, head, green);
    egg(frog, { at: [0, 6.8, 7.4], r: [6, 6.2, 4.6] }, "#f3ead0");
    for (const s of [-1, 1]) {
      frog.add(ball(1, 18), green, { at: [s * 9.6, 6.6, 6.2], turn: [0, s * 18, s * 14], size: [4.3, 6.8, 5] });
      egg(frog, { at: [s * 6.6, 1.7, 11], r: [3.4, 1.7, 3] }, green, 14);
      egg(frog, { at: [s * 10.5, 3.4, -6], r: [4.6, 3.4, 6] }, green, 16);
      const socket: Egg = { at: [s * 8, 23, 5.6], r: [4.7, 4.7, 4.5] };
      egg(frog, socket, green, 20);
      frog.add(ball(1, 18), "#4b3025", { ...on(socket, s * 12, 2, -0.5), size: [3.6, 3.7, 1.5] });
      frog.add(ball(1, 10), "#ffffff", { ...on(socket, s * 12 - 16, 20, 0.8), size: [1.15, 1.25, 0.5] });
      frog.add(ball(1, 8), "#ffffff", { ...on(socket, s * 12 + 14, -20, 0.75), size: [0.55, 0.55, 0.35] });
    }
    frog.add(hoop(2, 0.42, 180, 7), "#5f8a2c", { at: on(head, 0, 5, 0.1).at, turn: [-4, 0, 180] });
    const berry = pressed([0, -3, 0]);
    strawberry(berry, [0, 32.5, -7], 14.5, { ...RED, seeds: 46, detail: 44, turn: [-14, 0, 0] });
    leaves(frog, [0, 18.5, -7], 9, 19, -0.55, LEAF, 20, true);
    leaves(frog, [0, 17.5, -7], 9, 19.5, -0.15, "#26783a", 40, true);
    return { bodies: [frog, berry], box: { x: [-18, 18], y: [0, 48], z: [-21, 14] }, foot: { x: [-14, 14], z: [-12, 13] } };
  },
};

// ---- wizard hat shelf -----------------------------------------------------
type Figure = (b: Body, glyphs: Glyphs) => void;
const GOLD = "#e9ae2d";
function book(b: Body, at: V3, size: V3, colour: string, upright: boolean) {
  b.add(box(size[0], size[1], size[2], 0.7), colour, { at: [at[0], at[1], at[2] - size[2] / 2] });
  for (const t of [-0.32, 0.32]) {
    const w: V3 = upright ? [size[0] + 0.2, 1.1, size[2] + 0.3] : [1.2, size[1] + 0.2, size[2] + 0.3];
    b.add(box(w[0], w[1], w[2], 0.3), GOLD, { at: upright ? [at[0], at[1] + t * size[1] * 1.15, at[2] - w[2] / 2] : [at[0] + t * size[0], at[1], at[2] - w[2] / 2] });
  }
}
const FIGURES: [word: string, make: Figure][] = [
  ["owl", (b) => {
    const white = "#f6f4ee";
    b.add(mould(ball(1, 40), (p) => {
      const n = 1 + 0.03 * Math.sin(p.y * 16) * Math.cos(Math.atan2(p.z, p.x) * 9);
      p.set(p.x * 6.8 * n, p.y * 8.6 + 9.2, p.z * 5 * n);
    }), white);
    const head: Egg = { at: [0, 17.6, 0.6], r: [6, 5.2, 4.9] };
    egg(b, head, white);
    for (const s of [-1, 1]) {
      b.add(ball(1, 16), white, { at: [s * 6.2, 9.4, 0], turn: [0, 0, s * 9], size: [1.9, 6.6, 3.6] });
      b.add(ball(1, 14), "#f2c230", { ...on(head, s * 25, 6, -0.2), size: [1.75, 1.75, 0.6] });
      b.add(ball(1, 12), BLACK, { ...on(head, s * 24, 6, 0.25), size: [1.1, 1.1, 0.45] });
      for (const t of [-1.1, 0, 1.1]) b.add(ball(1, 8), BLACK, { at: [s * 2.9 + t, 0.7, 4], size: [0.6, 0.7, 1.3] });
    }
    b.add(rod(0, 0.9, 2.6, 10), BLACK, { at: [0, 16.2, 5.6], turn: [160, 0, 0] });
  }],
  ["snitch", (b) => {
    book(b, [0, 2.4, 4.5], [18, 4.4, 8.4], "#cdb18a", false);
    book(b, [0.4, 6.9, 4.5], [17, 4.2, 8.4], "#8fe0bd", false);
    book(b, [-0.2, 11.2, 4.5], [17.6, 4.2, 8.4], "#f0c4d2", false);
    b.add(rod(3.4, 4, 1.2, 20), "#cdb18a", { at: [0, 13.9, 0.4] });
    b.add(ball(4.7, 24), GOLD, { at: [0, 18.6, 0.4] });
    for (const [x, y] of [[90, 0], [62, 24], [118, -24]]) b.add(hoop(4.62, 0.3, 360, 6, 32), "#c98e18", { at: [0, 18.6, 0.4], turn: [x, y, 0] });
  }],
  ["books", (b, glyphs) => {
    ["#c62f22", "#5b7a3b", "#1f468f", "#6b58bd"].forEach((c, i) => {
      const x = -6.9 + i * 4.6;
      book(b, [x, 9.4, 4.5], [4.4, 18.6, 8.4], c, true);
      b.add(letter(glyphs, "GSHR"[i], 0.42, 0.8), GOLD, { at: [x, 11.4, 8.4] });
    });
  }],
  ["mandrake", (b) => {
    b.add(turned([[0, 0], [4.9, 0], [5.3, 0.4], [6.2, 6.4], [7, 6.5], [7.2, 7], [7.2, 8.6], [6.9, 9], [6, 9], [5.8, 8.2], [0, 8.2]], 32), "#dd6a2c", { size: [1, 1, 0.75] });
    const e: Egg = { at: [0, 12.4, 0.2], r: [5.2, 5.6, 4] };
    egg(b, e, "#8a5f45");
    for (const s of [-1, 1]) {
      b.add(ball(1, 12), "#8a5f45", { at: [s * 5.6, 9.6, 2.4], size: [1.6, 1.5, 1.6] });
      b.add(hoop(0.95, 0.24, 180, 5), "#3a2318", { ...on(e, s * 24, 20, 0.05) });
      b.add(mould(ball(1, 14), (p) => p.set(p.x * 4.4 + s * 4.2, p.y * 0.9 + 19 + (1 - p.x * p.x) * 1.2, p.z * 2.7)), "#3aa655");
    }
    b.add(ball(1, 14), "#5b1c1a", { ...on(e, 0, -8, -0.1), size: [2, 1.8, 0.5] });
    b.add(ball(1, 10), "#d8453c", { ...on(e, 0, -14, 0.25), size: [1.2, 0.8, 0.35] });
    b.add(rod(0.7, 0.9, 3, 10), "#3aa655", { at: [0, 18.2, 0] });
  }],
  ["frog", (b) => {
    const five = (r: number) => new THREE.Shape(Array.from({ length: 5 }, (_, i) => new THREE.Vector2(Math.sin((i * Math.PI * 2) / 5) * r, Math.cos((i * Math.PI * 2) / 5) * r)));
    b.add(slab(five(10.6), 4.5, 0.6), GOLD, { at: [0, 8.8, -3] });
    b.add(slab(five(8.6), 0.8, 0.2), "#7d62b8", { at: [0, 8.8, 1.2] });
    for (let i = 0; i < 5; i++) {
      const a = ((i + 0.5) * Math.PI * 2) / 5;
      b.add(ball(1, 10), GOLD, { at: [Math.sin(a) * 5.7, 8.8 + Math.cos(a) * 5.7, 1.9], size: [1.1, 1.1, 0.5] });
    }
    const brown = "#5a3a28";
    b.add(ball(1, 22), brown, { at: [0, 8, 3], size: [3.1, 4.6, 2.4] });
    b.add(ball(1, 18), brown, { at: [0, 12.2, 3.2], size: [2.6, 2.3, 2] });
    for (const s of [-1, 1]) {
      b.add(ball(0.9, 10), brown, { at: [s * 1.7, 13.4, 4.3] });
      b.add(cord([[s * 2.2, 10.4, 3], [s * 5, 11.2, 3.4], [s * 6.4, 13.8, 2.6]], 0.8), brown);
      b.add(cord([[s * 2.4, 5.4, 3], [s * 5.8, 7.4, 3.6], [s * 5, 3.6, 3], [s * 6.8, 2.6, 2.6]], 0.95), brown);
      for (const t of [-1, 0, 1]) {
        b.add(ball(0.62, 8), brown, { at: [s * 6.5 + t, 14.3 - Math.abs(t) * 0.4, 2.6] });
        b.add(ball(0.62, 8), brown, { at: [s * 7 + t * 0.9, 2.1 - Math.abs(t) * 0.3, 2.6] });
      }
    }
  }],
  ["hat", (b) => {
    const felt = "#80583f";
    const bend = (p: THREE.Vector3) => p.set(p.x + 4.6 * step(p.y, 9, 19) * step(p.y, 9, 19), p.y - 2.2 * step(p.y, 16, 20), p.z * 0.72);
    b.add(mould(turned([[0, 0.4], [9.6, 0], [10.2, 0.6], [9.4, 1.4], [6.8, 2], [6.2, 3.4], [5.6, 6], [6, 7], [4.6, 9.6], [4.2, 11], [4.4, 12], [2.9, 14.6], [2.7, 16], [1.7, 18.4], [0.8, 20.6], [0, 21]], 40), bend), felt);
    for (const s of [-1, 1]) {
      b.add(cord([[s * 0.8, 9.2, 4.2], [s * 2.4, 10, 3.9], [s * 4.2, 9.4, 2.6]], 0.75, 12), "#6a4630");
      b.add(ball(1, 10), "#3c2518", { at: [s * 2.3, 8.2, 3.9], turn: [0, s * 25, s * -12], size: [1.3, 0.55, 0.5] });
    }
    b.add(cord([[-3.2, 4.4, 4.2], [-1.2, 5.2, 4.7], [1.2, 4.9, 4.7], [3.2, 5.6, 4.1]], 0.55, 14), "#3c2518");
  }],
];
function figureFor(pick: string): Figure {
  const p = pick.toLowerCase();
  // The hat comes last: its word is the one most likely to be in another name.
  return (FIGURES.find(([word]) => p.includes(word)) ?? FIGURES[FIGURES.length - 1])[1];
}
/** A smooth outline with a straight foot at y = 0. */
function standing(points: [number, number][], foot: number) {
  const p = blob(points);
  const lifted = p.map((v) => v.y > foot + 0.4);
  // Start just after the foot, so the points left over are one unbroken line.
  const start = lifted.findIndex((up, i) => up && !lifted[(i + p.length - 1) % p.length]);
  const line = [...p.slice(start), ...p.slice(0, start)].filter((v) => v.y > foot + 0.4);
  return [new THREE.Vector2(line[0].x, foot), ...line, new THREE.Vector2(line[line.length - 1].x, foot)];
}
const TIP: [number, number][] = [[-15.5, 56], [-15, 72], [-8, 87], [5, 95], [20, 92], [31, 83], [41, 73], [40.5, 67.5], [34, 69], [24, 75], [18, 73], [20.5, 61]];
const wizardHat: Toy = {
  colours: ["#6F5034"],
  polar: 1.3,
  turn: [-0.2, -0.4],
  build({ picks, many }, glyphs) {
    const hat = new Body();
    const drop = many ? 0 : 30;
    const foot: [number, number][] = many ? [[-32, 0], [-31.4, 7], [-28.5, 20], [-23.5, 32], [-22, 42]] : [[-24, 30], [-23.4, 34], [-21.5, 42]];
    const back: [number, number][] = many ? [[23.5, 44], [27.5, 27], [31, 8], [32, 0]] : [[23.4, 42], [24.6, 34], [25, 30]];
    const edge = standing([...foot, ...TIP, ...back], drop).map((p) => new THREE.Vector2(p.x, p.y - drop));
    const shell = new THREE.Shape(edge);
    hat.add(slab(new THREE.Shape(edge), 4, 0.8), 0, { shade: (_, y) => (y < 66 - drop ? 0.72 : 1) });
    const upper = standing([[-18.4, 33.6], [-18.2, 41], [-13, 54], [-6, 62.5], [2, 64.5], [11, 61.5], [17.5, 53], [20, 42], [20.6, 33.6]], 34).map((p) => new THREE.Vector2(p.x, p.y - drop));
    shell.holes.push(new THREE.Path(upper));
    if (many) {
      const s = new THREE.Shape();
      s.moveTo(-27.8, 4);
      s.lineTo(28, 4);
      s.lineTo(24.2, 29.6);
      s.lineTo(-20.6, 29.6);
      s.quadraticCurveTo(-26, 19, -27.8, 4);
      shell.holes.push(s);
    }
    hat.add(slab(shell, 15, 1.1), 0);
    // Folds in the felt.
    for (const pts of [
      [[-14, 64, 11], [-6, 71, 14.4], [6, 72, 14.6], [17, 69, 12]],
      [[-13.4, 74, 11], [-3, 80, 14.4], [9, 80, 14.4], [21, 78, 12]],
      [[-7, 85, 11], [4, 88.5, 14], [16, 86, 14.2], [28, 80, 12.4]],
      [[27, 84.5, 11], [33, 78, 13.6], [38, 70, 12.4]],
    ] as V3[][]) hat.add(cord(pts.map(([x, y, z]) => [x, y - drop, z]), 2, 18, 8), 0);
    const spots: V3[] = many ? [[1, 34, 8], [-12.4, 4, 8], [13, 4, 8]] : [[0.8, 4, 8]];
    const bodies = [hat];
    spots.forEach((at, i) => {
      if (picks[i]) return;
      hat.add(box(9, 9, 3, 0.8), "#26272c", { at: [at[0], at[1] + 11, 4] });
      hat.add(box(5.4, 5.4, 2.4, 0.6), "#cfd6de", { at: [at[0], at[1] + 11, 6.6] });
      hat.add(box(3.8, 1.2, 1.4, 0.2), "#ffffff", { at: [at[0], at[1] + 11, 8.6] });
      hat.add(box(1.2, 3.8, 1.4, 0.2), "#ffffff", { at: [at[0], at[1] + 11, 8.6] });
    });
    // More keycaps than places: the others stand beside the hat, four to a row.
    const spare = Math.min(Math.max(picks.length - spots.length, 0), 8);
    const side = many ? 45 : 38;
    picks.slice(0, spots.length + spare).forEach((pick, i) => {
      const b = pressed([0, 0, -2.6]);
      figureFor(pick)(b, glyphs);
      const n = i - spots.length;
      b.at = spots[i] ?? [side + (n % 4) * 21, 0, 6 + Math.floor(n / 4) * 20];
      bodies.push(b);
    });
    const reach = spare ? side + (Math.min(spare, 4) - 1) * 21 + 10 : many ? 32 : 25;
    const depth = spare > 4 ? 32 : 15;
    return {
      bodies,
      box: { x: [many ? -33 : -26, Math.max(42, reach)], y: [0, 96 - drop], z: [0, depth] },
      foot: { x: [many ? -32 : -25, reach], z: [0, depth] },
    };
  },
};

// ---- name on a cord -------------------------------------------------------
function star(points: number, r: number, inner: number) {
  return new THREE.Shape(Array.from({ length: points * 2 }, (_, i) => {
    const a = (i * Math.PI) / points;
    const d = i % 2 ? inner : r;
    return new THREE.Vector2(Math.sin(a) * d, Math.cos(a) * d);
  }));
}
const flat: V3 = [-90, 0, 0];
const nameCord: Toy = {
  colours: [],
  polar: 0.62,
  turn: [-0.12, -0.5],
  build({ text }, glyphs) {
    const name = text || "NINJA";
    const size = 1.4;
    const widths = [...name].map((ch) => letterWidth(glyphs, ch) * size + 3.4);
    const long = Math.max(widths.reduce((a, b) => a + b, 0), 54);
    const [left, right] = [-long / 2, long / 2];
    const b = new Body();
    const rope = "#24252a";
    const weave = (x: number, _: number, z: number) => 0.8 + 0.5 * Math.max(0, Math.sin(x * 3.2 + z * 2));
    b.add(cord([[left - 24, 2, 1], [left - 8, 2, 1.5], [left, 2, 6], [0, 2, 7], [right, 2, 6], [right + 9, 2.4, 0], [right + 20, 1.8, -3]], 1.55, 90), rope, { shade: weave });
    b.add(cord([[left - 24, 2, -1], [left - 8, 2, -1.5], [left, 2, -8], [0, 2, -9.5], [right, 2, -8], [right + 9, 2.4, 0], [right + 20, 1.8, 3]], 1.55, 90), rope, { shade: weave });
    for (let i = 0; i < 6; i++) b.add(hoop(3, 1.5, 360, 8, 20), rope, { at: [left - 21 + i * 2.7, 3, 0], turn: [0, 90, 0], shade: weave });
    b.add(hoop(2.6, 1.7, 360, 8, 20), rope, { at: [right + 9, 3, 0], turn: [0, 70, 0], shade: weave });
    b.add(hoop(2.6, 1.6, 360, 8, 20), rope, { at: [right + 10.6, 3, 0], turn: [50, 100, 0], shade: weave });
    for (const z of [-3, 3]) b.add(rod(1.7, 1.7, 5, 14), "#101114", { at: [right + 21, 1.8, z], turn: [0, 0, 90] });
    b.add(hoop(8, 1.1, 360, 10, 40), "#15161a", { at: [left - 32, 1.6, 0], turn: [90, 0, 0] });
    let x = -widths.reduce((a, c) => a + c, 0) / 2;
    [...name].forEach((ch, i) => {
      const mid = x + widths[i] / 2;
      x += widths[i];
      b.add(letter(glyphs, ch, size, 4, 1.35), "#17181c", { at: [mid, 1.4, 8], turn: flat });
      b.add(letter(glyphs, ch, size, 2), ["#1fa24a", "#d8262c", "#f7f6f2"][i % 3], { at: [mid, 4.8, 8], turn: flat });
    });
    // Plain sample charms: the real ones are chosen with us after ordering.
    const bolt = new THREE.Shape([[1.2, 5], [-3.2, -0.6], [-0.4, -0.6], [-1.4, -5], [3.2, 1], [0.4, 1]].map(([a, c]) => new THREE.Vector2(a, c)));
    const charms: [string, string, THREE.Shape][] = [["#f7f6f2", "#d8262c", star(5, 5.4, 2.3)], ["#1fa24a", "#17181c", bolt], ["#d8262c", "#f7f6f2", star(8, 5.2, 3.3)]];
    charms.forEach(([disc, mark, shape], i) => {
      const cx = (i - 1) * Math.min(long / 3, 22);
      b.add(rod(7.9, 7.9, 4, 40), disc, { at: [cx, 3, -11.5] });
      b.add(hoop(7.4, 0.6, 360, 6, 40), mark, { at: [cx, 5, -11.5], turn: [90, 0, 0] });
      b.add(slab(shape, 1.4, 0.3), mark, { at: [cx, 4.7, -11.5], turn: flat });
    });
    return { bodies: [b], box: { x: [left - 41, right + 24], y: [0, 7], z: [-20, 16] }, foot: { x: [left - 14, right + 8], z: [-14, 11] } };
  },
};

export const TOYS: Record<ToyName, Toy> = { dumpling, tart, sixSeven, candy, strawberryFrog, wizardHat, nameCord };
