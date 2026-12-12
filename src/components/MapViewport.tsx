import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
} from 'react';
import { clamp } from '../engine/math/noise';
import { CameraState, MapRenderer } from '../engine/render/mapRenderer';
import { SpatialIndex } from '../engine/sim/mesh';
import { LayerVisibility, WorldState } from '../engine/types';

export interface MapViewportHandle {
  fitWorld: () => void;
  zoomBy: (factor: number) => void;
  focusOn: (worldX: number, worldY: number, targetZoom?: number) => void;
  exportPNG: () => Promise<Blob>;
}

interface MapViewportProps {
  world: WorldState;
  layers: LayerVisibility;
  selectedCellId: number;
  selectedSettlementId: number | null;
  onHoverCell: (cellId: number) => void;
  onSelectCell: (cellId: number, settlementId: number | null) => void;
  onZoomChange: (zoom: number) => void;
}

const MIN_ZOOM = 0.32;
const MAX_ZOOM = 6.5;

export const MapViewport = forwardRef<MapViewportHandle, MapViewportProps>(function MapViewport(
  {
    world,
    layers,
    selectedCellId,
    selectedSettlementId,
    onHoverCell,
    onSelectCell,
    onZoomChange,
  },
  ref
) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rendererRef = useRef<MapRenderer | null>(null);

  const sizeRef = useRef({ w: 1280, h: 720, dpr: 1 });
  const cameraRef = useRef<CameraState>({ x: 1000, y: 500, zoom: 0.65 });
  const hoveredRef = useRef<number>(-1);
  const rafRef = useRef<number | null>(null);
  const animRef = useRef<{
    startX: number;
    startY: number;
    startZ: number;
    endX: number;
    endY: number;
    endZ: number;
    t0: number;
    dur: number;
  } | null>(null);

  const dragRef = useRef<{
    active: boolean;
    pointerId: number;
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    moved: boolean;
  }>({ active: false, pointerId: -1, startX: 0, startY: 0, lastX: 0, lastY: 0, moved: false });

  const spatial = useMemo(() => new SpatialIndex(world.mesh), [world.mesh]);

  // Keep latest props in refs for the RAF draw callback
  const propsRef = useRef({ world, layers, selectedCellId, selectedSettlementId });
  propsRef.current = { world, layers, selectedCellId, selectedSettlementId };

  const clampCamera = useCallback((cam: CameraState, w: number, h: number) => {
    const padX = w * 0.28;
    const padY = h * 0.28;
    cam.x = clamp(cam.x, -padX, w + padX);
    cam.y = clamp(cam.y, -padY, h + padY);
    cam.zoom = clamp(cam.zoom, MIN_ZOOM, MAX_ZOOM);
  }, []);

  const scheduleDraw = useCallback(() => {
    if (rafRef.current !== null) return;
    rafRef.current = requestAnimationFrame((now) => {
      rafRef.current = null;
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d', { alpha: false });
      if (!ctx) return;
      if (!rendererRef.current) rendererRef.current = new MapRenderer();

      // Smooth camera tween if active
      const anim = animRef.current;
      if (anim) {
        const p = clamp((now - anim.t0) / anim.dur, 0, 1);
        const ease = 1 - Math.pow(1 - p, 3);
        cameraRef.current.x = anim.startX + (anim.endX - anim.startX) * ease;
        cameraRef.current.y = anim.startY + (anim.endY - anim.startY) * ease;
        cameraRef.current.zoom = anim.startZ + (anim.endZ - anim.startZ) * ease;
        onZoomChange(cameraRef.current.zoom);
        if (p < 1) {
          scheduleDraw();
        } else {
          animRef.current = null;
        }
      }

      const { w, h, dpr } = sizeRef.current;
      const { world: cw, layers: cl, selectedCellId: sc, selectedSettlementId: ss } = propsRef.current;
      rendererRef.current.renderFrame(
        ctx,
        w,
        h,
        dpr,
        cw,
        cameraRef.current,
        cl,
        hoveredRef.current,
        sc,
        ss
      );
    });
  }, [onZoomChange]);

  const computeFitZoom = useCallback(() => {
    const { w, h } = sizeRef.current;
    const zx = (w - 40) / world.mesh.width;
    const zy = (h - 70) / world.mesh.height;
    return clamp(Math.min(zx, zy) * 0.96, MIN_ZOOM, 2.2);
  }, [world.mesh.width, world.mesh.height]);

  const animateTo = useCallback(
    (x: number, y: number, zoom: number, dur = 360) => {
      const cam = cameraRef.current;
      animRef.current = {
        startX: cam.x,
        startY: cam.y,
        startZ: cam.zoom,
        endX: clamp(x, 0, world.mesh.width),
        endY: clamp(y, 0, world.mesh.height),
        endZ: clamp(zoom, MIN_ZOOM, MAX_ZOOM),
        t0: performance.now(),
        dur,
      };
      scheduleDraw();
    },
    [scheduleDraw, world.mesh.width, world.mesh.height]
  );

  useImperativeHandle(
    ref,
    () => ({
      fitWorld: () => {
        animateTo(world.mesh.width * 0.5, world.mesh.height * 0.5, computeFitZoom(), 320);
      },
      zoomBy: (factor: number) => {
        const cam = cameraRef.current;
        animateTo(cam.x, cam.y, cam.zoom * factor, 180);
      },
      focusOn: (wx: number, wy: number, targetZoom?: number) => {
        const z = targetZoom ?? Math.max(cameraRef.current.zoom, 1.45);
        animateTo(wx, wy, z, 380);
      },
      exportPNG: async () => {
        if (!rendererRef.current) rendererRef.current = new MapRenderer();
        return rendererRef.current.exportHighResPNG(propsRef.current.world, propsRef.current.layers);
      },
    }),
    [animateTo, computeFitZoom, world.mesh.width, world.mesh.height]
  );

  // Resize observer
  useEffect(() => {
    const el = containerRef.current;
    const canvas = canvasRef.current;
    if (!el || !canvas) return;

    let initialized = false;
    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(100, Math.round(rect.width));
      const h = Math.max(100, Math.round(rect.height));
      sizeRef.current = { w, h, dpr };
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;

      if (!initialized) {
        initialized = true;
        cameraRef.current = {
          x: world.mesh.width * 0.5,
          y: world.mesh.height * 0.5,
          zoom: computeFitZoom(),
        };
        onZoomChange(cameraRef.current.zoom);
      }
      scheduleDraw();
    };

    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, [computeFitZoom, onZoomChange, scheduleDraw, world.mesh.height, world.mesh.width]);

  // Redraw when world / layers / selection updates
  useEffect(() => {
    scheduleDraw();
  }, [world, layers, selectedCellId, selectedSettlementId, scheduleDraw]);

  // Cleanup RAF
  useEffect(() => {
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, []);

  const screenToWorld = (clientX: number, clientY: number): [number, number] => {
    const rect = canvasRef.current!.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    const { w, h } = sizeRef.current;
    const cam = cameraRef.current;
    return [(sx - w * 0.5) / cam.zoom + cam.x, (sy - h * 0.5) / cam.zoom + cam.y];
  };

  const findSettlementNear = (wx: number, wy: number): number | null => {
    if (!propsRef.current.layers.settlements) return null;
    const snapRadiusWorld = 12 / cameraRef.current.zoom;
    const r2 = snapRadiusWorld * snapRadiusWorld;
    let bestId: number | null = null;
    let bestD2 = r2;
    const cw = propsRef.current.world;
    for (const s of cw.settlements.list) {
      const dx = cw.mesh.centroids[s.cellId * 2] - wx;
      const dy = cw.mesh.centroids[s.cellId * 2 + 1] - wy;
      const d2 = dx * dx + dy * dy;
      if (d2 < bestD2) {
        bestD2 = d2;
        bestId = s.id;
      }
    }
    return bestId;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0 && e.button !== 1) return;
    animRef.current = null;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      active: true,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      lastY: e.clientY,
      moved: false,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const d = dragRef.current;
    if (d.active && d.pointerId === e.pointerId) {
      const dx = e.clientX - d.lastX;
      const dy = e.clientY - d.lastY;
      d.lastX = e.clientX;
      d.lastY = e.clientY;
      if (Math.hypot(e.clientX - d.startX, e.clientY - d.startY) > 4) {
        d.moved = true;
      }
      const cam = cameraRef.current;
      cam.x -= dx / cam.zoom;
      cam.y -= dy / cam.zoom;
      clampCamera(cam, world.mesh.width, world.mesh.height);
      scheduleDraw();
      return;
    }

    // Hover cell lookup
    const [wx, wy] = screenToWorld(e.clientX, e.clientY);
    const cellId = spatial.findCell(wx, wy);
    if (cellId !== hoveredRef.current) {
      hoveredRef.current = cellId;
      onHoverCell(cellId);
      scheduleDraw();
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const d = dragRef.current;
    if (!d.active || d.pointerId !== e.pointerId) return;
    const wasMoved = d.moved;
    d.active = false;
    d.pointerId = -1;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }

    if (!wasMoved) {
      const [wx, wy] = screenToWorld(e.clientX, e.clientY);
      const snappedSettlement = findSettlementNear(wx, wy);
      if (snappedSettlement !== null) {
        const s = world.settlements.list[snappedSettlement];
        onSelectCell(s.cellId, s.id);
      } else {
        const cellId = spatial.findCell(wx, wy);
        if (cellId >= 0) {
          const sid = world.settlements.cellSettlement[cellId];
          onSelectCell(cellId, sid >= 0 ? sid : null);
        } else {
          onSelectCell(-1, null);
        }
      }
    }
  };

  const handlePointerLeave = () => {
    if (!dragRef.current.active && hoveredRef.current !== -1) {
      hoveredRef.current = -1;
      onHoverCell(-1);
      scheduleDraw();
    }
  };

  // Attach non-passive wheel listener for smooth cursor-anchored zooming without console warnings
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      animRef.current = null;
      const rect = canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const { w, h } = sizeRef.current;
      const cam = cameraRef.current;
      const cw = propsRef.current.world;

      const wx = (sx - w * 0.5) / cam.zoom + cam.x;
      const wy = (sy - h * 0.5) / cam.zoom + cam.y;

      const factor = Math.exp(-e.deltaY * 0.0014);
      const nextZoom = clamp(cam.zoom * factor, MIN_ZOOM, MAX_ZOOM);
      cam.zoom = nextZoom;
      cam.x = wx - (sx - w * 0.5) / nextZoom;
      cam.y = wy - (sy - h * 0.5) / nextZoom;
      clampCamera(cam, cw.mesh.width, cw.mesh.height);
      onZoomChange(cam.zoom);
      scheduleDraw();
    };
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onWheel);
  }, [clampCamera, onZoomChange, scheduleDraw]);

  const handleDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const [wx, wy] = screenToWorld(e.clientX, e.clientY);
    animateTo(wx, wy, Math.min(MAX_ZOOM, cameraRef.current.zoom * 1.85), 260);
  };

  return (
    <div ref={containerRef} className="absolute inset-0 w-full h-full overflow-hidden">
      <canvas
        ref={canvasRef}
        className="block w-full h-full cursor-grab active:cursor-grabbing touch-none"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onPointerLeave={handlePointerLeave}
        onDoubleClick={handleDoubleClick}
      />
    </div>
  );
});
