"use client";

import { useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import type { ClickerColours, ClickerScene } from "./clicker-scene";
import type { ClickerShape, Glyphs } from "./clicker-shapes";
import { playClick } from "./click-sound";

export type ClickerStageHandle = Pick<ClickerScene, "separate" | "resetView" | "snapshot">;

/** Loads Three.js only when this is on the page. Shows `fallback` if 3D cannot run. */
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
    // Wait for a quiet moment, so the page itself comes up first.
    const quiet = new Promise<void>((done) => {
      if ("requestIdleCallback" in window) window.requestIdleCallback(() => done(), { timeout: 1500 });
      else setTimeout(done, 200);
    });
    quiet
      .then(() => Promise.all([
        import("./clicker-scene"),
        shape === "round" ? import("./glyphs-round.json") : import("./glyphs.json"),
      ]))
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

  if (state === "failed") {
    return <div className="flex h-full w-full items-center justify-center p-4">{fallback}</div>;
  }
  return (
    <canvas
      ref={canvasRef}
      role="img"
      aria-label={`3D preview of a clicker that says ${text}. Drag to turn it.`}
      className="block h-full w-full transition-opacity duration-300"
      style={{ opacity: state === "ready" ? 1 : 0 }}
    />
  );
}
