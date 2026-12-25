/**
 * The 3D clicker: a small Three.js scene with no React in it.
 *
 * Kept light on purpose, so it also runs on old phones and PCs with no graphics
 * card: simple materials, one draw per kind of part, a painted shadow instead
 * of a calculated one. viewer.ts holds the camera and the drawing loop.
 */
import * as THREE from "three";
import { letterGeometry, SHAPES, stretch, type ClickerShape, type Glyphs } from "./clicker-shapes";
import { paintShadow } from "./shadow";
import { createViewer } from "./viewer";

export type ClickerColours = { base: string; cap: string; letter: string };

export type ClickerScene = {
  setText: (text: string) => void;
  setColours: (c: ClickerColours) => void;
  /** Lifts the caps and letters apart for a moment, to show a new colour mix. */
  separate: () => void;
  resetView: () => void;
  /** A small square picture for the bag, or null when nothing can be drawn. */
  snapshot: () => string | null;
  dispose: () => void;
};

/** The most keys one clicker can have. */
const MAX_KEYS = 24;

type Key = {
  ch: string;
  letter: THREE.Mesh;
  x: number;
  targetX: number;
  size: number;
  drop: number;
  press: number;
  held: boolean;
};

/** The small eye the key ring goes through. */
function tabGeometry() {
  const s = new THREE.Shape();
  s.moveTo(4, -4.2);
  s.lineTo(0, -4.2);
  s.absarc(0, 0, 4.2, -Math.PI / 2, Math.PI / 2, true);
  s.lineTo(4, 4.2);
  s.closePath();
  const hole = new THREE.Path();
  hole.absarc(-0.3, 0, 2.1, 0, Math.PI * 2, false);
  s.holes.push(hole);
  const g = new THREE.ExtrudeGeometry(s, { depth: 2.4, bevelEnabled: true, bevelSize: 0.4, bevelThickness: 0.4, bevelOffset: -0.4, bevelSegments: 2, curveSegments: 10 });
  g.rotateX(-Math.PI / 2);
  g.translate(0, 3, 0);
  g.setAttribute("color", new THREE.Float32BufferAttribute(new Float32Array(g.getAttribute("position").count * 3).fill(1), 3));
  return g;
}

export function createClickerScene(
  canvas: HTMLCanvasElement,
  opts: { shape: ClickerShape; glyphs: Glyphs; reducedMotion: boolean; onPress: () => void },
): ClickerScene {
  const spec = SHAPES[opts.shape];
  let halfLength = spec.end;
  const viewer = createViewer(canvas, {
    reducedMotion: opts.reducedMotion,
    target: () => [-4, 6, 0],
    box: () => ({ x: [-halfLength - 12, halfLength + 2], y: [0, spec.capTop + 1], z: [-10, 10] }),
    polar: 0.82,
    turn: [-0.3, -0.9],
    minDistance: 120,
    // Turned further than the page view, so a long name fills a square.
    shot: { polar: 0.62, turn: -0.8 },
    step: (dt, now) => step(dt, now),
    canPress: (ray) => !!keyAt(ray),
    press(ray) {
      const k = keyAt(ray);
      if (!k) return false;
      k.held = true;
      opts.onPress();
      return true;
    },
    release() {
      for (const k of keys) k.held = false;
    },
  });
  const { scene } = viewer;

  const plastic = (shininess: number) =>
    new THREE.MeshPhongMaterial({ vertexColors: true, specular: 0x262626, shininess });
  const baseMat = plastic(28);
  const capMat = plastic(45);
  const rimMat = plastic(45);
  const letterMat = new THREE.MeshPhongMaterial({ specular: 0x262626, shininess: 45 });
  const wellMat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false });

  const parts = spec.build();
  const tabGeo = tabGeometry();
  const ringGeo = new THREE.TorusGeometry(5, 0.95, 10, 36);
  ringGeo.setAttribute("color", new THREE.Float32BufferAttribute(new Float32Array(ringGeo.getAttribute("position").count * 3).fill(1), 3));
  const letters = new Map<string, THREE.BufferGeometry | null>();
  const letterGeo = (ch: string) => {
    if (!letters.has(ch)) letters.set(ch, letterGeometry(opts.glyphs[ch]));
    return letters.get(ch) ?? null;
  };
  const noLetter = new THREE.BufferGeometry();

  /** One draw for all copies of a part. */
  const copies = (g: THREE.BufferGeometry, m: THREE.Material) => {
    const mesh = new THREE.InstancedMesh(g, m, MAX_KEYS);
    mesh.count = 0;
    mesh.frustumCulled = false;
    scene.add(mesh);
    return mesh;
  };
  const caps = copies(parts.cap, capMat);
  const rims = parts.rim && copies(parts.rim, rimMat);
  const wells = parts.well && copies(parts.well, wellMat);
  const tubs = parts.baseIsShared ? null : copies(parts.base, baseMat);
  const longBase = parts.baseIsShared ? new THREE.Mesh(parts.base, baseMat) : null;
  if (longBase) {
    longBase.frustumCulled = false;
    scene.add(longBase);
  }

  const tab = new THREE.Group();
  const ring = new THREE.Mesh(ringGeo, baseMat);
  ring.position.set(-5, 5, 0);
  ring.rotation.x = Math.PI / 2 - 0.42;
  tab.add(new THREE.Mesh(tabGeo, baseMat), ring);
  scene.add(tab);

  const SHADOW_MARGIN = 20;
  const shadowCanvas = document.createElement("canvas");
  let shadowTexture: THREE.CanvasTexture | null = null;
  const shadowMat = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false });
  const groundGeo = new THREE.PlaneGeometry(1, 1);
  const ground = new THREE.Mesh(groundGeo, shadowMat);
  ground.rotation.x = -Math.PI / 2;
  ground.position.set(3, -0.05, -2.5);
  scene.add(ground);
  function layShadow() {
    paintShadow(shadowCanvas, halfLength, spec.halfDepth, opts.shape === "round", SHADOW_MARGIN);
    shadowTexture?.dispose();
    shadowTexture = new THREE.CanvasTexture(shadowCanvas);
    shadowTexture.colorSpace = THREE.SRGBColorSpace;
    shadowTexture.generateMipmaps = false;
    shadowTexture.minFilter = THREE.LinearFilter;
    shadowMat.map = shadowTexture;
    shadowMat.needsUpdate = true;
    ground.scale.set((halfLength + SHADOW_MARGIN) * 2, (spec.halfDepth + SHADOW_MARGIN) * 2, 1);
  }

  let keys: Key[] = [];
  let apart = 0;
  let apartUntil = 0;
  let baseReach = -1;
  let first = true;

  function makeKey(ch: string, x: number): Key {
    const letter = new THREE.Mesh(letterGeo(ch) ?? noLetter, letterMat);
    scene.add(letter);
    const still = viewer.isCalm() || first;
    return { ch, letter, x, targetX: x, size: still ? 1 : 0.4, drop: still ? 0 : 16, press: 0, held: false };
  }

  const { near } = viewer;
  const place = new THREE.Matrix4();
  const WELL_Y = 9.03;

  function step(dt: number, now: number) {
    let moving = false;
    const goalApart = now < apartUntil ? 1 : 0;
    apart = near(apart, goalApart, 11, dt);
    if (goalApart || apart > 0.002) moving = true;
    else apart = 0;
    keys.forEach((k, i) => {
      k.x = near(k.x, k.targetX, 13, dt);
      k.size = near(k.size, 1, 15, dt);
      k.drop = near(k.drop, 0, 12, dt);
      k.press = near(k.press, k.held ? 1 : 0, k.held ? 45 : 20, dt);
      if (Math.abs(k.x - k.targetX) > 0.01 || k.size < 0.998 || k.drop > 0.01 || Math.abs(k.press - (k.held ? 1 : 0)) > 0.005) moving = true;
      const lift = apart * 7 - k.press * spec.press;
      place.makeScale(k.size, k.size, k.size).setPosition(k.x, k.drop, 0);
      tubs?.setMatrixAt(i, place);
      place.setPosition(k.x, k.drop + lift * k.size, 0);
      caps.setMatrixAt(i, place);
      place.setPosition(k.x, k.drop + (lift + apart * 6) * k.size, 0);
      rims?.setMatrixAt(i, place);
      place.setPosition(k.x, WELL_Y, 0);
      wells?.setMatrixAt(i, place);
      k.letter.scale.setScalar(k.size);
      k.letter.position.set(k.x, k.drop + (spec.capTop - 0.05 + lift + apart * 6) * k.size, 0);
    });
    for (const m of [tubs, caps, rims, wells]) {
      if (!m) continue;
      m.count = keys.length;
      m.instanceMatrix.needsUpdate = true;
    }
    if (longBase && keys.length) {
      const reach = keys[keys.length - 1].x;
      const left = keys[0].x;
      longBase.position.x = (reach + left) / 2;
      if (Math.abs((reach - left) / 2 - baseReach) > 0.001) {
        baseReach = (reach - left) / 2;
        stretch(parts.base, baseReach);
      }
    }
    if (keys[0]) tab.position.set(keys[0].x - spec.end - 2.8, 0, 0);
    return moving;
  }

  const top = new THREE.Plane(new THREE.Vector3(0, 1, 0), -(spec.capTop - 1.5));
  const spot = new THREE.Vector3();
  function keyAt(ray: THREE.Raycaster) {
    if (!ray.ray.intersectPlane(top, spot)) return null;
    const half = spec.pitch / 2;
    return Math.abs(spot.z) > half ? null : keys.find((k) => Math.abs(spot.x - k.x) <= half) ?? null;
  }

  return {
    setText(text) {
      const chars = [...text].slice(0, MAX_KEYS);
      const start = (-(chars.length - 1) * spec.pitch) / 2;
      halfLength = -start + spec.end;
      const next = chars.map((ch, i) => {
        const x = start + i * spec.pitch;
        const old = keys[i];
        if (!old) return makeKey(ch, x);
        old.targetX = x;
        if (old.ch !== ch) {
          old.ch = ch;
          old.letter.geometry = letterGeo(ch) ?? noLetter;
          if (!viewer.isCalm()) old.press = 1;
        }
        return old;
      });
      for (const gone of keys.slice(chars.length)) scene.remove(gone.letter);
      const resized = keys.length !== next.length;
      keys = next;
      if (resized) layShadow();
      if (resized || first) viewer.refit(first);
      first = false;
      viewer.wake();
    },
    setColours(c) {
      baseMat.color.set(c.base);
      capMat.color.set(c.cap);
      letterMat.color.set(c.letter);
      rimMat.color.set(c.letter);
      viewer.wake();
    },
    separate() {
      if (viewer.isCalm()) return;
      apartUntil = performance.now() + 650;
      viewer.wake();
    },
    resetView: viewer.resetView,
    snapshot: viewer.snapshot,
    dispose() {
      for (const g of [parts.base, parts.cap, parts.rim, parts.well, tabGeo, ringGeo, groundGeo, noLetter]) g?.dispose();
      for (const g of letters.values()) g?.dispose();
      for (const m of [baseMat, capMat, rimMat, letterMat, wellMat, shadowMat]) m.dispose();
      for (const m of [tubs, caps, rims, wells]) m?.dispose();
      shadowTexture?.dispose();
      viewer.dispose();
    },
  };
}
