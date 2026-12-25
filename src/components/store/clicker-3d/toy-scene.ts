/** One toy on a table: builds it, colours it, and lets it be tapped. */
import * as THREE from "three";
import type { Glyphs } from "./clicker-shapes";
import { paintShadow } from "./shadow";
import type { ToyChoice, ToyName } from "./toy-for";
import type { Body, Paint } from "./toy-kit";
import { TOYS, type Model } from "./toys";
import { createViewer } from "./viewer";

export type ToyScene = {
  set: (choice: ToyChoice) => void;
  resetView: () => void;
  snapshot: () => string | null;
  dispose: () => void;
};

type Part = { body: Body; group: THREE.Group; area: THREE.Box3 | null; press: number; held: boolean };

export function createToyScene(
  canvas: HTMLCanvasElement,
  opts: { toy: ToyName; glyphs: Glyphs; reducedMotion: boolean; first: ToyChoice; onPress: () => void },
): ToyScene {
  const toy = TOYS[opts.toy];
  const materials = new Map<Paint, THREE.MeshPhongMaterial>();
  const material = (paint: Paint) => {
    const key = typeof paint === "string" ? "fixed" : paint;
    let m = materials.get(key);
    if (!m) {
      m = new THREE.MeshPhongMaterial({ vertexColors: true, specular: 0x222222, shininess: 30 });
      materials.set(key, m);
    }
    return m;
  };

  let model: Model = toy.build(opts.first, opts.glyphs);
  let parts: Part[] = [];
  const middle = (k: "x" | "y" | "z") => (model.box[k][0] + model.box[k][1]) / 2;
  const viewer = createViewer(canvas, {
    reducedMotion: opts.reducedMotion,
    target: () => [middle("x"), middle("y"), middle("z")],
    box: () => model.box,
    polar: toy.polar,
    turn: toy.turn,
    minDistance: 90,
    shot: { polar: toy.polar, turn: (toy.turn[0] + toy.turn[1]) / 2 },
    step(dt) {
      let moving = false;
      for (const p of parts) {
        if (!p.body.press) continue;
        const goal = p.held ? 1 : 0;
        p.press = viewer.near(p.press, goal, p.held ? 45 : 20, dt);
        if (Math.abs(p.press - goal) > 0.005) moving = true;
        p.group.position.set(...p.body.at).addScaledVector(new THREE.Vector3(...p.body.press), p.press);
      }
      return moving;
    },
    canPress: (ray) => !!partAt(ray),
    press(ray) {
      const p = partAt(ray);
      if (!p) return false;
      p.held = true;
      opts.onPress();
      return true;
    },
    release() {
      for (const p of parts) p.held = false;
    },
  });

  const hit = new THREE.Vector3();
  function partAt(ray: THREE.Raycaster) {
    let best: Part | null = null;
    let nearest = Infinity;
    for (const p of parts) {
      if (!p.area || !ray.ray.intersectBox(p.area, hit)) continue;
      const d = hit.distanceTo(ray.ray.origin);
      if (d < nearest) [best, nearest] = [p, d];
    }
    return best;
  }

  const MARGIN = 16;
  const shadowCanvas = document.createElement("canvas");
  const shadowMat = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false });
  const groundGeo = new THREE.PlaneGeometry(1, 1);
  const ground = new THREE.Mesh(groundGeo, shadowMat);
  ground.rotation.x = -Math.PI / 2;
  viewer.scene.add(ground);

  function show() {
    for (const p of parts) {
      viewer.scene.remove(p.group);
      p.group.children.forEach((m) => (m as THREE.Mesh).geometry.dispose());
    }
    parts = model.bodies.map((body) => {
      const group = body.build(material);
      group.position.set(...body.at);
      viewer.scene.add(group);
      return { body, group, area: body.press ? new THREE.Box3().setFromObject(group) : null, press: 0, held: false };
    });
    const [x, z] = [model.foot?.x ?? model.box.x, model.foot?.z ?? model.box.z];
    const [halfX, halfZ] = [(x[1] - x[0]) / 2, (z[1] - z[0]) / 2];
    paintShadow(shadowCanvas, halfX, halfZ, true, MARGIN);
    shadowMat.map?.dispose();
    const map = new THREE.CanvasTexture(shadowCanvas);
    map.colorSpace = THREE.SRGBColorSpace;
    map.generateMipmaps = false;
    map.minFilter = THREE.LinearFilter;
    shadowMat.map = map;
    // Something flat hardly casts a shadow.
    shadowMat.opacity = model.box.y[1] < 10 ? 0.5 : 1;
    shadowMat.needsUpdate = true;
    ground.scale.set((halfX + MARGIN) * 2, (halfZ + MARGIN) * 2, 1);
    ground.position.set((x[0] + x[1]) / 2 + 2, -0.05, (z[0] + z[1]) / 2 - 1.5);
  }

  const shapeOf = (c: ToyChoice) => JSON.stringify([c.picks, c.many, c.text]);
  let shape = shapeOf(opts.first);
  function paint(c: ToyChoice) {
    toy.colours.forEach((start, i) => material(i).color.set(c.colours[i] ?? start));
  }
  show();
  paint(opts.first);
  viewer.refit(true);

  return {
    set(c) {
      const next = shapeOf(c);
      if (next !== shape) {
        shape = next;
        model = toy.build(c, opts.glyphs);
        show();
        viewer.refit(false);
      }
      paint(c);
      viewer.wake();
    },
    resetView: viewer.resetView,
    snapshot: viewer.snapshot,
    dispose() {
      for (const p of parts) p.group.children.forEach((m) => (m as THREE.Mesh).geometry.dispose());
      for (const m of materials.values()) m.dispose();
      shadowMat.map?.dispose();
      shadowMat.dispose();
      groundGeo.dispose();
      viewer.dispose();
    },
  };
}
