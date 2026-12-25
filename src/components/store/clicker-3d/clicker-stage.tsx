"use client";

import { useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import type { ClickerColours, ClickerScene } from "./clicker-scene";
import type { ClickerShape, Glyphs } from "./clicker-shapes";
import { playClick } from "./click-sound";

export type ClickerStageHandle = Pick<ClickerScene, "separate" | "resetView" | "snapshot">;

/** Loads Three.js only when this is on the page. Shows `fallback` until it is ready. */
export function ClickerStage({
  ref,
  shape,
  text,
  colours,
  sound,
  fallback,
}: {
  ref?: Ref<ClickerStageHandle>;
  shape: ClickerShape;
  text: string;
  colours: ClickerColours;
  sound: boolean;
  fallback: React.ReactNode;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sceneRef = useRef<ClickerScene | null>(null);
  const soundRef = useRef(sound);
  soundRef.current = sound;
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");

  useEffect(() => {
    let gone = false;
    const load = () =>
      Promise.all([import("./clicker-scene"), shape === "round" ? import("./glyphs-round.json") : import("./glyphs.json")]);
    // Download at once, but build the scene in a quiet moment so the page answers first.
    const quiet = new Promise<void>((done) => {
      if ("requestIdleCallback" in window) window.requestIdleCallback(() => done(), { timeout: 1500 });
      else setTimeout(done, 200);
    });
    // A phone can lose its signal for a moment: try twice more before giving up.
    const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));
    load()
      .catch(() => pause(1500).then(load))
      .catch(() => pause(4000).then(load))
      .then((parts) => quiet.then(() => parts))
      .then(([{ createClickerScene }, glyphs]) => {
        if (gone || !canvasRef.current) return;
        sceneRef.current = createClickerScene(canvasRef.current, {
          shape,
          glyphs: glyphs.default as unknown as Glyphs,
          reducedMotion: window.matchMedia("(prefers-reduced-motion: reduce)").matches,
          onPress: () => soundRef.current && playClick(),
        });
        setState("ready");
      })
      .catch(() => !gone && setState("failed"));
    return () => {
      gone = true;
      sceneRef.current?.dispose();
      sceneRef.current = null;
    };
  }, [shape]);

  const { base, cap, letter } = colours;
  useEffect(() => sceneRef.current?.setColours({ base, cap, letter }), [state, base, cap, letter]);
  useEffect(() => sceneRef.current?.setText(text), [state, text]);

  useImperativeHandle(ref, () => ({
    separate: () => sceneRef.current?.separate(),
    resetView: () => sceneRef.current?.resetView(),
    snapshot: () => sceneRef.current?.snapshot() ?? null,
  }));

  // The flat preview shows the name and colours at once, and stays if 3D cannot run.
  return (
    <div className="relative h-full w-full">
      <div
        className="absolute inset-0 flex items-center justify-center p-4 transition-opacity duration-300"
        style={{ opacity: state === "ready" ? 0 : 1 }}
        aria-hidden={state === "ready"}
      >
        {fallback}
      </div>
      {state !== "failed" ? (
        <canvas
          ref={canvasRef}
          role="img"
          aria-label={`3D preview of a clicker that says ${text}. Drag to turn it.`}
          className="absolute inset-0 block h-full w-full transition-opacity duration-300"
          style={{ opacity: state === "ready" ? 1 : 0 }}
        />
      ) : null}
    </div>
  );
}
