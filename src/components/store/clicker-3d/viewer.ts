/**
 * The part every 3D preview shares: light, camera, turning, tapping, and the
 * drawing loop. It draws only while something moves, and lowers its own
 * sharpness when a device cannot keep up.
 */
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";

/** More pixels than this look no better and cost a lot. */
const MAX_PIXELS = 1_500_000;

/** The space the model takes up, in millimetres. */
export type Box = { x: [number, number]; y: [number, number]; z: [number, number] };

export type Viewer = {
  scene: THREE.Scene;
  /** Asks for a new picture. */
  wake: () => void;
  /** Moves towards a target, or jumps there when the device should not animate. */
  near: (value: number, target: number, rate: number, dt: number) => number;
  /** No movement: asked for by the visitor, or the device is too slow for it. */
  isCalm: () => boolean;
  /** Call after the model changed size. `snap` jumps to the new distance. */
  refit: (snap: boolean) => void;
  resetView: () => void;
  /** A small square picture for the bag, or null when nothing can be drawn. */
  snapshot: () => string | null;
  dispose: () => void;
};

export function createViewer(
  canvas: HTMLCanvasElement,
  opts: {
    reducedMotion: boolean;
    /** What the camera looks at. Read again when the model changes size. */
    target: () => [number, number, number];
    /** Reads the current size of the model. */
    box: () => Box;
    /** How far the camera is from straight above, in radians. */
    polar: number;
    /** The first view is the turn between these two that fills the stage best. */
    turn: [from: number, to: number];
    minDistance: number;
    /** The view used for the bag picture. */
    shot: { polar: number; turn: number };
    /** Moves the model. Returns true while it still moves. */
    step: (dt: number, now: number) => boolean;
    /** Presses what is under the pointer. Returns false when nothing is. */
    press: (ray: THREE.Raycaster) => boolean;
    canPress: (ray: THREE.Raycaster) => boolean;
    release: () => void;
  },
): Viewer {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xffffff, 0xa9aed0, 1.9));
  const sun = new THREE.DirectionalLight(0xffffff, 1.55);
  sun.position.set(-40, 90, 55);
  scene.add(sun);
  const camera = new THREE.PerspectiveCamera(26, 1, 5, 2500);
  let calm = opts.reducedMotion;

  // ---- camera -------------------------------------------------------------
  const controls = new OrbitControls(camera, canvas);
  controls.enableZoom = false;
  controls.enablePan = false;
  controls.enableDamping = !calm;
  controls.dampingFactor = 0.12;
  controls.minPolarAngle = 0.12;
  controls.maxPolarAngle = 1.42;
  controls.target.set(...opts.target());
  // Side-to-side drags turn the model, up-and-down drags still scroll the page.
  canvas.style.touchAction = "pan-y";

  let distance = 0;
  let turned = false;
  const corner = new THREE.Vector3();
  const right = new THREE.Vector3();
  const up = new THREE.Vector3();
  const back = new THREE.Vector3();

  /** Turns the model to the angle at which it fills the stage best, wide or narrow. */
  function homeCamera() {
    let best = Infinity;
    let angle = 0;
    for (let i = 0; i <= 10; i++) {
      const a = opts.turn[0] + ((opts.turn[1] - opts.turn[0]) * i) / 10;
      camera.position.setFromSphericalCoords(200, opts.polar, a).add(controls.target);
      camera.lookAt(controls.target);
      const d = fitDistance();
      if (d < best) [best, angle] = [d, a];
    }
    camera.position.setFromSphericalCoords(best, opts.polar, angle).add(controls.target);
    controls.update();
  }

  /** The distance at which the whole model fits, from the current angle. */
  function fitDistance() {
    camera.updateMatrixWorld();
    camera.matrixWorld.extractBasis(right, up, back);
    const tanV = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const tanH = tanV * camera.aspect;
    let d = 0;
    const { x, y, z } = opts.box();
    for (let i = 0; i < 8; i++) {
      corner.set(x[i & 1], y[(i >> 1) & 1], z[(i >> 2) & 1]).sub(controls.target);
      const towards = corner.dot(back);
      d = Math.max(d, Math.abs(corner.dot(right)) / tanH + towards, Math.abs(corner.dot(up)) / tanV + towards);
    }
    // A small model would otherwise fill the whole stage.
    return Math.max(d * 1.06, opts.minDistance);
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
    const a = opts.step(dt, now);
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

  // ---- pressing -----------------------------------------------------------
  const ray = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  function aim(e: PointerEvent) {
    const r = canvas.getBoundingClientRect();
    pointer.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(pointer, camera);
    return ray;
  }
  function onDown(e: PointerEvent) {
    if (opts.press(aim(e))) wake();
  }
  function onUp() {
    opts.release();
    wake();
  }
  function onHover(e: PointerEvent) {
    if (e.pointerType === "mouse" && e.buttons === 0) canvas.style.cursor = opts.canPress(aim(e)) ? "pointer" : "grab";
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
    scene,
    wake,
    near,
    isCalm: () => calm,
    refit(snap) {
      const from = controls.target.clone();
      camera.position.add(controls.target.set(...opts.target()).clone().sub(from));
      if (!turned) homeCamera();
      if (snap) placeCamera(true);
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
        camera.position.setFromSphericalCoords(200, opts.shot.polar, opts.shot.turn).add(controls.target);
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
      renderer.dispose();
    },
  };
}
