import { useEffect, useRef, useState } from "react";
import { playClick } from "./click-sound";

export type SceneState = "loading" | "ready" | "failed";

/**
 * Loads a 3D scene only when its page is open, and removes it afterwards.
 * `load` fetches the code, `create` draws on the canvas. Both are read when
 * `key` changes, not on every render.
 */
export function useScene<Parts, Scene extends { dispose: () => void }>(
  key: string,
  sound: boolean,
  load: () => Promise<Parts>,
  create: (canvas: HTMLCanvasElement, parts: Parts, env: { reducedMotion: boolean; onPress: () => void }) => Scene,
) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sceneRef = useRef<Scene | null>(null);
  const latest = useRef({ sound, load, create });
  latest.current = { sound, load, create };
  const [state, setState] = useState<SceneState>("loading");

  useEffect(() => {
    let gone = false;
    const get = () => latest.current.load();
    // Download at once, but build the scene in a quiet moment so the page answers first.
    const quiet = new Promise<void>((done) => {
      if ("requestIdleCallback" in window) window.requestIdleCallback(() => done(), { timeout: 1500 });
      else setTimeout(done, 200);
    });
    // A phone can lose its signal for a moment: try twice more before giving up.
    const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));
    get()
      .catch(() => pause(1500).then(get))
      .catch(() => pause(4000).then(get))
      .then((parts) => quiet.then(() => parts))
      .then((parts) => {
        if (gone || !canvasRef.current) return;
        sceneRef.current = latest.current.create(canvasRef.current, parts, {
          reducedMotion: window.matchMedia("(prefers-reduced-motion: reduce)").matches,
          onPress: () => latest.current.sound && playClick(),
        });
        setState("ready");
      })
      .catch(() => !gone && setState("failed"));
    return () => {
      gone = true;
      sceneRef.current?.dispose();
      sceneRef.current = null;
    };
  }, [key]);

  return { canvasRef, sceneRef, state };
}
