import { useRef, useState } from "react";
import type { Box, Point } from "../engine/region/projection";

export function FocusBox({
  project,
  generate,
  cancel,
}: {
  project: (x: number, y: number) => Point;
  generate: (box: Box) => void;
  cancel: () => void;
}) {
  const start = useRef<Point>([0, 0]);
  const [box, setBox] = useState<Box | null>(null);
  return (
    <div className="absolute inset-0">
      <div
        className="absolute inset-0 touch-none cursor-crosshair"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          start.current = [e.clientX, e.clientY];
          setBox(null);
        }}
        onPointerMove={(e) => {
          if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
          const [x, y] = start.current;
          setBox([
            Math.min(x, e.clientX),
            Math.min(y, e.clientY),
            Math.abs(x - e.clientX),
            Math.abs(y - e.clientY),
          ]);
        }}
      >
        {box && (
          <div
            className="pointer-events-none absolute border border-cyan-200 bg-cyan-300/10 shadow-[0_0_0_3000px_#0007]"
            style={{ left: box[0], top: box[1], width: box[2], height: box[3] }}
          />
        )}
      </div>
      <div className="fixed top-14 left-1/2 -translate-x-1/2 tactical-panel rounded-md flex items-center gap-4 text-xs text-slate-300 px-3 py-2">
        <span>Drag a rectangle on the planet</span>
        <button
          className="scope-btn"
          disabled={!box || box[2] < 6 || box[3] < 6}
          onClick={() =>
            box &&
            generate([
              ...project(box[0], box[1]),
              ...project(box[0] + box[2], box[1] + box[3]),
            ])
          }
        >
          Generate Regional Map
        </button>
        <button className="cursor-pointer" onClick={cancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}
