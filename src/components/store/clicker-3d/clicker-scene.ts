/**
 * The 3D clicker: a small Three.js scene with no React in it.
 *
 * Kept light on purpose, so it also runs on old phones and PCs with no graphics
 * card: simple materials, one draw per kind of part, a painted shadow instead
 * of a calculated one. It draws only while something moves, and lowers its own
 * sharpness when a device cannot keep up.
 */
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { letterGeometry, SHAPES, stretch, type ClickerShape, type Glyphs } from "./clicker-shapes";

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

/** The most keys one clicker can have. */
const MAX_KEYS = 24;
/** More pixels than this look no better and cost a lot. */
const MAX_PIXELS = 1_500_000;
const HOME_POLAR = 0.82;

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

/** The soft shadow under the clicker, painted once for each length. */
function paintShadow(canvas: HTMLCanvasElement, halfX: number, halfZ: number, round: boolean, margin: number) {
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

export function createClickerScene(
  canvas: HTMLCanvasElement,
  opts: { shape: ClickerShape; glyphs: Glyphs; reducedMotion: boolean; onPress: () => void },
): ClickerScene {
  const spec = SHAPES[opts.shape];
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xffffff, 0xa9aed0, 1.9));
  const sun = new THREE.DirectionalLight(0xffffff, 1.55);
  sun.position.set(-40, 90, 55);
  scene.add(sun);
  const camera = new THREE.PerspectiveCamera(26, 1, 5, 2500);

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
  let halfLength = spec.end;
  let baseReach = -1;
  let first = true;
  /** No movement: asked for by the visitor, or the device is too slow for it. */
  let calm = opts.reducedMotion;

  function makeKey(ch: string, x: number): Key {
    const letter = new THREE.Mesh(letterGeo(ch) ?? noLetter, letterMat);
    scene.add(letter);
    const still = calm || first;
    return { ch, letter, x, targetX: x, size: still ? 1 : 0.4, drop: still ? 0 : 16, press: 0, held: false };
  }

  // ---- camera -------------------------------------------------------------
  const controls = new OrbitControls(camera, canvas);
  controls.enableZoom = false;
  controls.enablePan = false;
  controls.enableDamping = !calm;
  controls.dampingFactor = 0.12;
  controls.minPolarAngle = 0.12;
  controls.maxPolarAngle = 1.42;
  controls.target.set(-4, 6, 0);
  // Side-to-side drags turn the clicker, up-and-down drags still scroll the page.
  canvas.style.touchAction = "pan-y";

  let distance = 0;
  let turned = false;
  const corner = new THREE.Vector3();
  const right = new THREE.Vector3();
  const up = new THREE.Vector3();
  const back = new THREE.Vector3();

  /** Turns the clicker to the angle at which it fills the stage best, wide or narrow. */
  function homeCamera() {
    let best = Infinity;
    let angle = 0;
    for (let a = -0.3; a > -0.9; a -= 0.06) {
      camera.position.setFromSphericalCoords(200, HOME_POLAR, a).add(controls.target);
      camera.lookAt(controls.target);
      const d = fitDistance();
      if (d < best) [best, angle] = [d, a];
    }
    camera.position.setFromSphericalCoords(best, HOME_POLAR, angle).add(controls.target);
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
      corner.set(i & 1 ? halfLength + 2 : -halfLength - 12, i & 2 ? spec.capTop + 1 : 0, i & 4 ? 10 : -10).sub(controls.target);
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
    calm ? target : value + (target - value) * (1 - Math.exp(-rate * dt));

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

  // ---- sharpness ----------------------------------------------------------
  let sharp = 1;
  let slow = 0;
  function pixelRatio() {
    const area = Math.max(canvas.clientWidth * canvas.clientHeight, 1);
    return Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(MAX_PIXELS / area)) * sharp;
  }
  /** Called with the time between two frames in a row. */
  function watchSpeed(ms: number) {
    slow = ms > 30 ? slow + 1 : Math.max(0, slow - 1);
    if (slow < 5) return;
    slow = 0;
    if (sharp > 0.5) {
      sharp = sharp > 0.75 ? 0.7 : 0.5;
      renderer.setPixelRatio(pixelRatio());
    } else if (ms > 70) {
      calm = true;
      controls.enableDamping = false;
    }
  }

  function frame(now: number) {
    raf = 0;
    if (disposed || !visible) return;
    if (last) watchSpeed(now - last);
    const dt = Math.min((now - (last || now)) / 1000, 0.05);
    last = now;
    const a = step(dt, now);
    const b = controls.update();
    const c = placeCamera(calm);
    renderer.render(scene, camera);
    // controls.update() may already have asked for the next frame. Asking twice
    // would double the work on every frame.
    if (a || b || c) wake();
    else if (!raf) last = 0;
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
  const top = new THREE.Plane(new THREE.Vector3(0, 1, 0), -(spec.capTop - 1.5));
  const spot = new THREE.Vector3();
  function keyAt(e: PointerEvent) {
    const r = canvas.getBoundingClientRect();
    pointer.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(pointer, camera);
    if (!ray.ray.intersectPlane(top, spot)) return null;
    const half = spec.pitch / 2;
    return Math.abs(spot.z) > half ? null : keys.find((k) => Math.abs(spot.x - k.x) <= half) ?? null;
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
    renderer.setPixelRatio(pixelRatio());
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    if (!turned) homeCamera();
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
          if (!calm) old.press = 1;
        }
        return old;
      });
      for (const gone of keys.slice(chars.length)) scene.remove(gone.letter);
      const resized = keys.length !== next.length;
      keys = next;
      if (resized) layShadow();
      if (resized && !turned) homeCamera();
      if (first) placeCamera(true);
      first = false;
      wake();
    },
    setColours(c) {
      baseMat.color.set(c.base);
      capMat.color.set(c.cap);
      letterMat.color.set(c.letter);
      rimMat.color.set(c.letter);
      wake();
    },
    separate() {
      if (calm) return;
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
      for (const g of [parts.base, parts.cap, parts.rim, parts.well, tabGeo, ringGeo, groundGeo, noLetter]) g?.dispose();
      for (const g of letters.values()) g?.dispose();
      for (const m of [baseMat, capMat, rimMat, letterMat, wellMat, shadowMat]) m.dispose();
      for (const m of [tubs, caps, rims, wells]) m?.dispose();
      shadowTexture?.dispose();
      renderer.dispose();
    },
  };
}
