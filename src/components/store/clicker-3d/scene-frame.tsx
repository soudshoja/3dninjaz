import type { Ref } from "react";
import type { SceneState } from "./use-scene";

/** The 3D picture. `fallback` shows at once, and stays if 3D cannot run. */
export function SceneFrame({
  canvasRef,
  state,
  label,
  fallback,
}: {
  canvasRef: Ref<HTMLCanvasElement>;
  state: SceneState;
  label: string;
  fallback: React.ReactNode;
}) {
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
          aria-label={label}
          className="absolute inset-0 block h-full w-full transition-opacity duration-300"
          style={{ opacity: state === "ready" ? 1 : 0 }}
        />
      ) : null}
    </div>
  );
}
