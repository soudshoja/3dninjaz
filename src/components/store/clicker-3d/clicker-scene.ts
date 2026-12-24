/**
 * The 3D keyboard clicker: a small Three.js scene with no React in it.
 *
 * Every shape is our own, built in code in millimetres. The only outside data
 * is the letter outlines in glyphs.json (Lilita One, SIL Open Font License).
 *
 * Draws on demand: the loop stops as soon as nothing moves.
 */
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import glyphData from "./glyphs.json";

export type ClickerColours = { base: string; cap: string; letter: string };

export type ClickerScene = {
  setText: (text: string) => void;
  setColours: (c: ClickerColours) => void;
  /** Lifts the caps and letters apart for a moment, so a colour change is easy to see. */
  separate: () => void;
  resetView: () => void;
  /** A small square picture for the bag, or null when nothing can be drawn. */
  snapshot: () => string | null;
  dispose: () => void;
};

const PITCH = 18.2;
const WALL_H = 9;
const CAP_Y = 7.2;
const CAP_H = 9.4;
const LETTER_Y = CAP_Y + CAP_H / 2 - 0.15;
const PRESS_MM = 2.4;
/** Longer names are turned further away, so they still fill the stage. */
const homeAzimuth = (count: number) => -Math.min(0.34 + count * 0.05, 0.84);
const HOME_POLAR = 0.82;

type GlyphCommand = [string, ...number[]];
const GLYPHS = glyphData as unknown as Record<string, GlyphCommand[]>;

function roundedSquare<T extends THREE.Path>(path: T, half: number, r: number): T {
  path.moveTo(-half + r, -half);
  path.lineTo(half - r, -half);
  path.absarc(half - r, -half + r, r, -Math.PI / 2, 0, false);
  path.lineTo(half, half - r);
  path.absarc(half - r, half - r, r, 0, Math.PI / 2, false);
  path.lineTo(-half + r, half);
  path.absarc(-half + r, half - r, r, Math.PI / 2, Math.PI, false);
  path.lineTo(-half, -half + r);
  path.absarc(-half + r, -half + r, r, Math.PI, Math.PI * 1.5, false);
  return path;
}

/** Extrudes a flat shape upwards from y = 0. */
function extrudeUp(shape: THREE.Shape | THREE.Shape[], height: number, bevel: number) {
  const g = new THREE.ExtrudeGeometry(shape, {
    depth: height - bevel * 2,
    bevelEnabled: true,
    bevelSize: bevel,
    bevelThickness: bevel,
    bevelOffset: -bevel,
    bevelSegments: 3,
    curveSegments: 10,
  });
  g.translate(0, 0, bevel);
  g.rotateX(-Math.PI / 2);
  return g;
}

function wallGeometry() {
  const s = roundedSquare(new THREE.Shape(), 9.2, 4);
  s.holes.push(roundedSquare(new THREE.Path(), 7.5, 2.9));
  return extrudeUp(s, WALL_H, 0.45);
}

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
  return extrudeUp(s, 4, 0.45);
}

function letterGeometry(ch: string): THREE.BufferGeometry | null {
  const commands = GLYPHS[ch];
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
  return extrudeUp(path.toShapes(false), 1.5, 0.2);
}

type Key = {
  ch: string;
  group: THREE.Group;
  moving: THREE.Group;
  letter: THREE.Mesh;
  x: number;
  targetX: number;
  size: number;
  drop: number;
  press: number;
  held: boolean;
};

export function createClickerScene(
  canvas: HTMLCanvasElement,
  opts: { reducedMotion: boolean; onPress: () => void },
): ClickerScene {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  const env = pmrem.fromScene(room, 0.04);
  room.dispose();
  scene.environment = env.texture;
  scene.environmentIntensity = 0.7;

  const sun = new THREE.DirectionalLight(0xffffff, 2.1);
  sun.position.set(55, 120, 5);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 1024);
  sun.shadow.camera.left = -125;
  sun.shadow.camera.right = 125;
  sun.shadow.camera.top = 60;
  sun.shadow.camera.bottom = -60;
  sun.shadow.camera.far = 320;
  sun.shadow.radius = 5;
  sun.shadow.normalBias = 0.25;
  scene.add(sun);

  const camera = new THREE.PerspectiveCamera(26, 1, 5, 2500);

  const baseMat = new THREE.MeshStandardMaterial({ roughness: 0.62 });
  const capMat = new THREE.MeshStandardMaterial({ roughness: 0.5 });
  const letterMat = new THREE.MeshStandardMaterial({ roughness: 0.45 });
  const steelMat = new THREE.MeshStandardMaterial({ color: "#c9ced6", metalness: 1, roughness: 0.25 });
  const shadowMat = new THREE.ShadowMaterial({ color: "#1b1f4a", opacity: 0.28 });

  const wallGeo = wallGeometry();
  const floorGeo = new RoundedBoxGeometry(15.4, 2.4, 15.4, 3, 1);
  const capGeo = new RoundedBoxGeometry(14.3, CAP_H, 14.3, 6, 2.6);
  const tabGeo = tabGeometry();
  const ringGeo = new THREE.TorusGeometry(5.2, 0.65, 12, 48);
  const groundGeo = new THREE.PlaneGeometry(900, 900);
  const letters = new Map<string, THREE.BufferGeometry | null>();
  const letterGeo = (ch: string) => {
    if (!letters.has(ch)) letters.set(ch, letterGeometry(ch));
    return letters.get(ch) ?? null;
  };

  const ground = new THREE.Mesh(groundGeo, shadowMat);
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);

  const solid = (g: THREE.BufferGeometry, m: THREE.Material) => {
    const mesh = new THREE.Mesh(g, m);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
  };

  const tab = new THREE.Group();
  tab.add(solid(tabGeo, baseMat));
  const ring = solid(ringGeo, steelMat);
  ring.position.set(-4.6, 2.6, 0);
  ring.rotation.x = Math.PI / 2 - 0.42;
  tab.add(ring);
  scene.add(tab);

  let keys: Key[] = [];
  let apart = 0;
  let apartUntil = 0;
  let halfLength = PITCH / 2;
  let first = true;

  function makeKey(ch: string, x: number): Key {
    const group = new THREE.Group();
    const floor = solid(floorGeo, baseMat);
    floor.position.y = 1.2;
    group.add(solid(wallGeo, baseMat), floor);
    const moving = new THREE.Group();
    const cap = solid(capGeo, capMat);
    cap.position.y = CAP_Y;
    const letter = solid(letterGeo(ch) ?? new THREE.BufferGeometry(), letterMat);
    letter.position.y = LETTER_Y;
    moving.add(cap, letter);
    group.add(moving);
    scene.add(group);
    const still = opts.reducedMotion || first;
    return { ch, group, moving, letter, x, targetX: x, size: still ? 1 : 0.4, drop: still ? 0 : 16, press: 0, held: false };
  }

  // ---- camera -------------------------------------------------------------
  const controls = new OrbitControls(camera, canvas);
  controls.enableZoom = false;
  controls.enablePan = false;
  controls.enableDamping = !opts.reducedMotion;
  controls.minPolarAngle = 0.12;
  controls.maxPolarAngle = 1.42;
  controls.target.set(-4, 5, 0);
  // Side-to-side drags turn the clicker, up-and-down drags still scroll the page.
  canvas.style.touchAction = "pan-y";

  let distance = 0;
  let turned = false;
  const corner = new THREE.Vector3();
  const right = new THREE.Vector3();
  const up = new THREE.Vector3();
  const back = new THREE.Vector3();

  function homeCamera() {
    camera.position
      .setFromSphericalCoords(distance || 200, HOME_POLAR, homeAzimuth(keys.length))
      .add(controls.target);
    controls.update();
  }

  /** The distance at which the whole clicker fits, from the current angle. */
  function fitDistance() {
    camera.updateMatrixWorld();
    camera.matrixWorld.extractBasis(right, up, back);
    const tanV = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const tanH = tanV * camera.aspect;
    let d = 0;
    for (let i = 0; i < 8; i++) {
      corner.set(i & 1 ? halfLength + 2 : -halfLength - 12, i & 2 ? 15 : 0, i & 4 ? 10 : -10).sub(controls.target);
      const towards = corner.dot(back);
      d = Math.max(d, Math.abs(corner.dot(right)) / tanH + towards, Math.abs(corner.dot(up)) / tanV + towards);
    }
    // One or two keys would otherwise fill the whole stage.
    return Math.max(d * 1.06, 120);
  }

  function placeCamera(snap: boolean) {
    const want = fitDistance();
    distance = snap || !distance ? want : distance + (want - distance) * 0.14;
    camera.position.sub(controls.target).setLength(distance).add(controls.target);
    camera.updateMatrixWorld();
    return Math.abs(want - distance) > 0.05;
  }

  // ---- loop ---------------------------------------------------------------
  let raf = 0;
  let last = 0;
  let visible = true;
  let disposed = false;

  const near = (value: number, target: number, rate: number, dt: number) =>
    opts.reducedMotion ? target : value + (target - value) * (1 - Math.exp(-rate * dt));

  function step(dt: number, now: number) {
    let moving = false;
    const goalApart = now < apartUntil ? 1 : 0;
    apart = near(apart, goalApart, 11, dt);
    if (goalApart || apart > 0.002) moving = true;
    else apart = 0;
    for (const k of keys) {
      k.x = near(k.x, k.targetX, 13, dt);
      k.size = near(k.size, 1, 15, dt);
      k.drop = near(k.drop, 0, 12, dt);
      k.press = near(k.press, k.held ? 1 : 0, k.held ? 45 : 20, dt);
      if (Math.abs(k.x - k.targetX) > 0.01 || k.size < 0.998 || k.drop > 0.01 || Math.abs(k.press - (k.held ? 1 : 0)) > 0.005) moving = true;
      k.group.position.set(k.x, k.drop, 0);
      k.group.scale.setScalar(k.size);
      k.moving.position.y = apart * 7 - k.press * PRESS_MM;
      k.letter.position.y = LETTER_Y + apart * 6;
    }
    if (keys[0]) tab.position.set(keys[0].x - 12, 0, 0);
    return moving;
  }

  function frame(now: number) {
    raf = 0;
    if (disposed || !visible) return;
    const dt = Math.min((now - (last || now)) / 1000, 0.05);
    last = now;
    const a = step(dt, now);
    const b = controls.update();
    const c = placeCamera(opts.reducedMotion);
    renderer.render(scene, camera);
    if (a || b || c) raf = requestAnimationFrame(frame);
    else last = 0;
  }
  function wake() {
    if (!raf && !disposed && visible) raf = requestAnimationFrame(frame);
  }
  controls.addEventListener("change", wake);
  controls.addEventListener("start", () => {
    turned = true;
    wake();
  });

  // ---- pressing a key -----------------------------------------------------
  const ray = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  function keyAt(e: PointerEvent) {
    const r = canvas.getBoundingClientRect();
    pointer.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(pointer, camera);
    const hit = ray.intersectObjects(keys.map((k) => k.moving), true)[0];
    return hit ? keys.find((k) => k.moving === hit.object.parent) ?? null : null;
  }
  function onDown(e: PointerEvent) {
    const k = keyAt(e);
    if (!k) return;
    k.held = true;
    opts.onPress();
    wake();
  }
  function onUp() {
    for (const k of keys) k.held = false;
    wake();
  }
  function onHover(e: PointerEvent) {
    if (e.pointerType === "mouse" && e.buttons === 0) canvas.style.cursor = keyAt(e) ? "pointer" : "grab";
  }
  canvas.addEventListener("pointerdown", onDown);
  canvas.addEventListener("pointermove", onHover);
  window.addEventListener("pointerup", onUp);
  window.addEventListener("pointercancel", onUp);

  // ---- size and visibility ------------------------------------------------
  function resize() {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    placeCamera(true);
    renderer.render(scene, camera);
    wake();
  }
  const sizeWatch = new ResizeObserver(resize);
  sizeWatch.observe(canvas);
  const viewWatch = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    last = 0;
    wake();
  });
  viewWatch.observe(canvas);

  homeCamera();

  return {
    setText(text) {
      const chars = [...text];
      const start = (-(chars.length - 1) * PITCH) / 2;
      halfLength = (chars.length * PITCH) / 2;
      const next = chars.map((ch, i) => {
        const x = start + i * PITCH;
        const old = keys[i];
        if (!old) return makeKey(ch, x);
        old.targetX = x;
        if (old.ch !== ch) {
          old.ch = ch;
          old.letter.geometry = letterGeo(ch) ?? new THREE.BufferGeometry();
          if (!opts.reducedMotion) old.press = 1;
        }
        return old;
      });
      for (const gone of keys.slice(chars.length)) scene.remove(gone.group);
      const resized = keys.length !== next.length;
      keys = next;
      if (resized && !turned) homeCamera();
      if (first) placeCamera(true);
      first = false;
      wake();
    },
    setColours(c) {
      baseMat.color.set(c.base);
      capMat.color.set(c.cap);
      letterMat.color.set(c.letter);
      wake();
    },
    separate() {
      if (opts.reducedMotion) return;
      apartUntil = performance.now() + 650;
      wake();
    },
    resetView() {
      turned = false;
      homeCamera();
      wake();
    },
    snapshot() {
      try {
        const size = 240;
        const keepPosition = camera.position.clone();
        const keepDistance = distance;
        const keepRatio = renderer.getPixelRatio();
        renderer.setPixelRatio(1);
        renderer.setSize(size, size, false);
        camera.aspect = 1;
        camera.updateProjectionMatrix();
        // Turned further than the page view, so a long name fills a square.
        camera.position.setFromSphericalCoords(200, 0.62, -0.8).add(controls.target);
        camera.lookAt(controls.target);
        placeCamera(true);
        renderer.render(scene, camera);
        const url = canvas.toDataURL("image/webp", 0.85);
        renderer.setPixelRatio(keepRatio);
        camera.position.copy(keepPosition);
        camera.lookAt(controls.target);
        distance = keepDistance;
        resize();
        return url;
      } catch {
        return null;
      }
    },
    dispose() {
      disposed = true;
      cancelAnimationFrame(raf);
      sizeWatch.disconnect();
      viewWatch.disconnect();
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointermove", onHover);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      controls.dispose();
      for (const g of [wallGeo, floorGeo, capGeo, tabGeo, ringGeo, groundGeo]) g.dispose();
      for (const g of letters.values()) g?.dispose();
      for (const m of [baseMat, capMat, letterMat, steelMat, shadowMat]) m.dispose();
      sun.shadow.map?.dispose();
      env.dispose();
      pmrem.dispose();
      renderer.dispose();
    },
  };
}
