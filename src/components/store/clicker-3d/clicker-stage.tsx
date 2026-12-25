"use client";

import { useEffect, useImperativeHandle, type Ref } from "react";
import type { ClickerColours, ClickerScene } from "./clicker-scene";
import type { ClickerShape, Glyphs } from "./clicker-shapes";
import { SceneFrame } from "./scene-frame";
import { useScene } from "./use-scene";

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
  const { canvasRef, sceneRef, state } = useScene(
    shape,
    sound,
    () => Promise.all([import("./clicker-scene"), shape === "round" ? import("./glyphs-round.json") : import("./glyphs.json")]),
    (canvas, [{ createClickerScene }, glyphs], env) =>
      createClickerScene(canvas, { shape, glyphs: glyphs.default as unknown as Glyphs, ...env }),
  );

  const { base, cap, letter } = colours;
  useEffect(() => sceneRef.current?.setColours({ base, cap, letter }), [sceneRef, state, base, cap, letter]);
  useEffect(() => sceneRef.current?.setText(text), [sceneRef, state, text]);

  useImperativeHandle(ref, () => ({
    separate: () => sceneRef.current?.separate(),
    resetView: () => sceneRef.current?.resetView(),
    snapshot: () => sceneRef.current?.snapshot() ?? null,
  }));

  return (
    <SceneFrame
      canvasRef={canvasRef}
      state={state}
      label={`3D preview of a clicker that says ${text}. Drag to turn it.`}
      fallback={fallback}
    />
  );
}
