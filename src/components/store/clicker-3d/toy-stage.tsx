"use client";

import { useEffect, useImperativeHandle, useState, type Ref } from "react";
import { RotateCcw, Volume2, VolumeX } from "lucide-react";
import type { Glyphs } from "./clicker-shapes";
import { SceneFrame } from "./scene-frame";
import type { ToyChoice, ToyName } from "./toy-for";
import type { ToyScene } from "./toy-scene";
import { useScene } from "./use-scene";

export type ToyStageHandle = Pick<ToyScene, "snapshot">;

const TOOL =
  "inline-flex h-11 w-11 items-center justify-center rounded-full bg-white shadow-sm ring-1 ring-black/10 transition " +
  "active:scale-[0.97] hover:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-offset-2";

/** The 3D panel of a toy's product page. Stays in view on phones while the options scroll. */
export function ToyStage({
  ref,
  toy,
  name,
  choice,
  fallback,
}: {
  ref?: Ref<ToyStageHandle>;
  toy: ToyName;
  name: string;
  choice: ToyChoice;
  fallback: React.ReactNode;
}) {
  const [sound, setSound] = useState(true);
  const { canvasRef, sceneRef, state } = useScene(
    toy,
    sound,
    () => Promise.all([import("./toy-scene"), import("./glyphs.json")]),
    (canvas, [{ createToyScene }, glyphs], env) =>
      createToyScene(canvas, { toy, glyphs: glyphs.default as unknown as Glyphs, first: choice, ...env }),
  );
  useEffect(() => sceneRef.current?.set(choice), [sceneRef, state, choice]);
  useImperativeHandle(ref, () => ({ snapshot: () => sceneRef.current?.snapshot() ?? null }));

  const clicks = toy !== "nameCord";
  const hint = clicks ? "Drag to turn, tap to click it" : "Sample charms. We help you pick yours.";
  return (
    <div
      className="relative h-[34svh] max-h-80 min-h-60 overflow-hidden lg:h-[min(640px,calc(100svh-8.5rem))] lg:max-h-none lg:rounded-3xl"
      style={{ background: "linear-gradient(#eef0fb, #dfe3f6)" }}
      data-toy-stage={state}
    >
      <div className="absolute inset-x-0 bottom-1 top-9">
        <SceneFrame canvasRef={canvasRef} state={state} label={`3D preview of ${name}. Drag to turn it.`} fallback={fallback} />
      </div>
      <p className="pointer-events-none absolute left-4 right-4 top-2 text-sm font-semibold text-slate-600">{state === "ready" ? hint : null}</p>
      {state === "ready" ? (
        <div className="absolute bottom-2 right-2 flex gap-2 lg:bottom-3 lg:right-3">
          {clicks ? (
            <button type="button" className={TOOL} onClick={() => setSound((s) => !s)} aria-pressed={sound} aria-label="Click sound">
              {sound ? <Volume2 size={18} aria-hidden="true" /> : <VolumeX size={18} aria-hidden="true" />}
            </button>
          ) : null}
          <button type="button" className={TOOL} onClick={() => sceneRef.current?.resetView()} aria-label="Turn back to the front">
            <RotateCcw size={18} aria-hidden="true" />
          </button>
        </div>
      ) : null}
    </div>
  );
}
