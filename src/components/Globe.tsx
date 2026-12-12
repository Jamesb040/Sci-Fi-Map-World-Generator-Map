import { useEffect, useRef } from "react";
import type { LayerVisibility, WorldState } from "../engine/types";
import type { MapRenderer } from "../engine/render/mapRenderer";
import { inclinations } from "../engine/render/strategic";

// Orthographic inverse projection. Latitude and relative longitude stay fixed
// during an axial spin; dragging changes only a wrapped scanline offset.
export function Globe({
  world,
  layers,
  renderer,
}: {
  world: WorldState;
  layers: LayerVisibility;
  renderer: MapRenderer;
}) {
  const ref = useRef<HTMLCanvasElement>(null),
    spin = useRef(0);
  useEffect(() => {
    const canvas = ref.current!,
      ctx = canvas.getContext("2d")!;
    const tex = document.createElement("canvas"),
      tw = (tex.width = 2048),
      th = (tex.height = 1024);
    const tc = tex.getContext("2d")!;
    renderer.renderFrame(
      tc,
      tw,
      th,
      1,
      world,
      { x: 1000, y: 500, zoom: tw / 2000 },
      { ...layers, labels: false, orbital: false, graticule: false },
      -1,
      -1,
      null,
    );
    const source = tc.getImageData(0, 0, tw, th).data;
    const size = 768,
      rad = size / 2,
      disc = document.createElement("canvas");
    disc.width = disc.height = size;
    const dc = disc.getContext("2d")!,
      out = dc.createImageData(size, size),
      pixels = out.data;
    const uv = new Int32Array(size * size).fill(-1),
      rim = new Float32Array(uv.length);
    const light = Float32Array.from({ length: tw }, (_, x) =>
      Math.cos((x / tw) * Math.PI * 2 - Math.PI),
    );
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        const i = y * size + x,
          a = (x + 0.5 - rad) / rad,
          b = (y + 0.5 - rad) / rad,
          z = Math.sqrt(1 - a * a - b * b);
        if (!Number.isFinite(z)) continue;
        uv[i] =
          Math.floor((0.5 + Math.asin(b) / Math.PI) * th) * tw +
          Math.floor((0.5 + Math.atan2(a, z) / (2 * Math.PI)) * tw);
        rim[i] = Math.pow(1 - z, 4);
        pixels[4 * i + 3] = 255;
      }
    let frame = 0;
    const draw = () => {
      frame = 0;
      const offset = Math.round(spin.current * tw);
      // A locked sun stays fixed over the recorded substellar meridian. On
      // rotating worlds local solar time advances as terrain turns beneath it.
      const sun = world.meta.tidalLock
        ? Math.round((world.meta.substellarLon / 360) * tw)
        : offset - tw / 6;
      for (let i = 0; i < uv.length; i++) {
        const p = uv[i];
        if (p < 0) continue;
        const x = (p + offset) & (tw - 1),
          j = ((p & -tw) + x) * 4,
          k = 4 * i;
        const f =
            0.26 +
            0.78 *
              Math.min(1, Math.max(0, light[(x - sun) & (tw - 1)] * 3 + 0.46)),
          r = rim[i];
        pixels[k] = source[j] * f + 38 * r;
        pixels[k + 1] = source[j + 1] * f + 108 * r;
        pixels[k + 2] = source[j + 2] * f + 162 * r;
      }
      dc.putImageData(out, 0, 0);
      const w = canvas.width,
        h = canvas.height,
        R = Math.min(w, h) * 0.39;
      ctx.setTransform(1, 0, 0, 1, w / 2, h / 2);
      ctx.fillStyle = "#040911";
      ctx.fillRect(-w / 2, -h / 2, w, h);
      const halo = ctx.createRadialGradient(0, 0, R * 0.98, 0, 0, R * 1.18);
      halo.addColorStop(0, "#459ed99a");
      halo.addColorStop(0.25, "#1c5a902e");
      halo.addColorStop(1, "#00102500");
      ctx.fillStyle = halo;
      ctx.fillRect(-w / 2, -h / 2, w, h);
      function rings(front: boolean) {
        if (!layers.orbital) return;
        ctx.strokeStyle = front ? "#8edffba8" : "#8edffb59";
        ctx.lineWidth = 1.2;
        inclinations.forEach((a, i) => {
          ctx.save();
          ctx.rotate((a * Math.PI) / 180);
          ctx.beginPath();
          ctx.ellipse(
            0,
            0,
            R * (1.13 + 0.07 * i),
            R * 0.22,
            0,
            front ? 0 : Math.PI,
            front ? Math.PI : Math.PI * 2,
          );
          ctx.stroke();
          ctx.fillStyle = "#ffdd99";
          for (let k = 0; k < 6; k++) {
            const angle = (k / 6 - spin.current) * Math.PI * 2;
            if (Math.sin(angle) > 0 === front)
              ctx.fillRect(
                Math.cos(angle) * R * (1.13 + 0.07 * i) - 2,
                Math.sin(angle) * R * 0.22 - 2,
                4,
                4,
              );
          }
          ctx.restore();
        });
      }
      rings(false);
      ctx.drawImage(disc, -R, -R, R * 2, R * 2);
      rings(true);
    };
    const resize = () => {
      canvas.width = canvas.clientWidth;
      canvas.height = canvas.clientHeight;
      draw();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    canvas.onpointerdown = (e) => canvas.setPointerCapture(e.pointerId);
    canvas.onpointermove = (e) => {
      if (canvas.hasPointerCapture(e.pointerId)) {
        spin.current =
          (spin.current -
            e.movementX / Math.min(canvas.width, canvas.height) / 1.8) %
          1;
        if (!frame) frame = requestAnimationFrame(draw);
      }
    };
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      canvas.onpointerdown = canvas.onpointermove = null;
    };
  }, [world, layers, renderer]);
  return (
    <canvas
      aria-label="Globe · drag to spin"
      ref={ref}
      className="absolute inset-0 w-full h-full touch-none cursor-grab active:cursor-grabbing"
    />
  );
}
