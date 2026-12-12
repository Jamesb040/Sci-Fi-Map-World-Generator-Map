import { useCallback, useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  Compass,
  Dices,
  PanelLeftClose,
  PanelLeftOpen,
  RefreshCw,
} from 'lucide-react';
import { ControlDrawer } from './components/ControlDrawer';
import { InspectorPanel } from './components/InspectorPanel';
import { MapViewport, MapViewportHandle } from './components/MapViewport';
import { SchemaModal } from './components/SchemaModal';
import { TelemetryBar } from './components/TelemetryBar';
import { createDefaultParams, PRESET_CATALOG } from './engine/catalogs';
import {
  deserializeWorldState,
  downloadBlob,
  downloadTextFile,
  loadHeightmapFromFile,
  serializeWorldState,
  slugify,
} from './engine/io/serializer';
import { generateRandomSeedString } from './engine/math/rng';
import { applySeaLevelUpdate, generateWorld } from './engine/pipeline';
import {
  GenerationParams,
  HeightmapInput,
  LayerVisibility,
  PresetId,
  WorldState,
} from './engine/types';

const DEFAULT_LAYERS: LayerVisibility = {
  baseMode: 'biomes',
  hillshade: true,
  rivers: true,
  borders: true,
  transit: true,
  seawalls: true,
  resourceNodes: false,
  sprawl: true,
  settlements: true,
  settlementLights: true,
  labels: true,
  graticule: true,
};

export function App() {
  const [params, setParams] = useState<GenerationParams>(() => createDefaultParams('future_earth', 'MERIDIAN-2148'));
  const [heightmap, setHeightmap] = useState<HeightmapInput | null>(null);
  const [world, setWorld] = useState<WorldState>(() =>
    generateWorld(createDefaultParams('future_earth', 'MERIDIAN-2148'))
  );
  const [layers, setLayers] = useState<LayerVisibility>(DEFAULT_LAYERS);
  const [drawerOpen, setDrawerOpen] = useState(true);
  const [schemaOpen, setSchemaOpen] = useState(false);

  const [hoveredCellId, setHoveredCellId] = useState(-1);
  const [selectedCellId, setSelectedCellId] = useState(-1);
  const [selectedSettlementId, setSelectedSettlementId] = useState<number | null>(null);
  const [zoom, setZoom] = useState(0.65);

  const [isGenerating, setIsGenerating] = useState(false);
  const [isExportingPNG, setIsExportingPNG] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const viewportRef = useRef<MapViewportHandle | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const seaRafRef = useRef<number | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2800);
  }, []);

  const runGenerate = useCallback(
    (nextParams: GenerationParams, nextHm: HeightmapInput | null) => {
      setIsGenerating(true);
      // Yield one frame so the button spinner paints before synchronous generation
      requestAnimationFrame(() => {
        setTimeout(() => {
          try {
            const generated = generateWorld(nextParams, nextHm);
            setWorld(generated);
            setSelectedCellId(-1);
            setSelectedSettlementId(null);
            setHoveredCellId(-1);
            showToast(
              `Synthesized ${generated.meta.name} · ${generated.mesh.cellCount.toLocaleString()} cells (${generated.meta.generationTimeMs}ms)`
            );
          } catch (err) {
            console.error(err);
            showToast(`Generation error: ${(err as Error).message}`);
          } finally {
            setIsGenerating(false);
          }
        }, 12);
      });
    },
    [showToast]
  );

  const handleSelectPreset = useCallback(
    (preset: PresetId) => {
      const next = createDefaultParams(preset, params.seed);
      next.cellCount = params.cellCount;
      setParams(next);
      runGenerate(next, preset === 'future_earth' ? heightmap : null);
    },
    [heightmap, params.cellCount, params.seed, runGenerate]
  );

  const handleRandomizeSeed = useCallback(() => {
    const seed = generateRandomSeedString();
    const next = { ...params, seed };
    setParams(next);
    runGenerate(next, heightmap);
  }, [heightmap, params, runGenerate]);

  const handleSeaLevelLive = useCallback(
    (meters: number) => {
      setParams((prev) => ({ ...prev, seaLevelOffsetM: meters }));
      if (world.meta.preset !== 'future_earth') return;
      if (seaRafRef.current !== null) cancelAnimationFrame(seaRafRef.current);
      seaRafRef.current = requestAnimationFrame(() => {
        seaRafRef.current = null;
        setWorld((prev) => applySeaLevelUpdate(prev, meters));
      });
    },
    [world.meta.preset]
  );

  const handleUploadHeightmap = useCallback(
    async (file: File) => {
      try {
        const hm = await loadHeightmapFromFile(file);
        setHeightmap(hm);
        const next = { ...params, preset: 'future_earth' as PresetId };
        setParams(next);
        runGenerate(next, hm);
      } catch (err) {
        showToast((err as Error).message);
      }
    },
    [params, runGenerate, showToast]
  );

  const handleClearHeightmap = useCallback(() => {
    setHeightmap(null);
    runGenerate(params, null);
  }, [params, runGenerate]);

  const handleExportWorldJSON = useCallback(() => {
    try {
      const json = serializeWorldState(world);
      downloadTextFile(json, `world_state_${slugify(world.meta.name)}_${slugify(world.meta.seed)}.json`);
      showToast('Exported world_state.json');
    } catch (err) {
      showToast(`Export failed: ${(err as Error).message}`);
    }
  }, [showToast, world]);

  const handleImportWorldJSON = useCallback(
    async (file: File) => {
      try {
        const text = await file.text();
        const imported = deserializeWorldState(text);
        setWorld(imported);
        setParams(imported.meta.params);
        setSelectedCellId(-1);
        setSelectedSettlementId(null);
        setHoveredCellId(-1);
        viewportRef.current?.fitWorld();
        showToast(`Imported ${imported.meta.name} (${imported.mesh.cellCount.toLocaleString()} cells)`);
      } catch (err) {
        showToast(`Import failed: ${(err as Error).message}`);
      }
    },
    [showToast]
  );

  const handleExportPNG = useCallback(async () => {
    if (!viewportRef.current) return;
    setIsExportingPNG(true);
    try {
      const blob = await viewportRef.current.exportPNG();
      downloadBlob(blob, `meridian_${slugify(world.meta.name)}_${layers.baseMode}.png`);
      showToast('Exported high-resolution PNG (3200×1692)');
    } catch (err) {
      showToast(`PNG export failed: ${(err as Error).message}`);
    } finally {
      setIsExportingPNG(false);
    }
  }, [layers.baseMode, showToast, world.meta.name]);

  const handleJumpToSettlement = useCallback(
    (settlementId: number) => {
      const s = world.settlements.list[settlementId];
      if (!s) return;
      setSelectedCellId(s.cellId);
      setSelectedSettlementId(s.id);
      viewportRef.current?.focusOn(
        world.mesh.centroids[s.cellId * 2],
        world.mesh.centroids[s.cellId * 2 + 1],
        1.75
      );
    },
    [world]
  );

  // Keyboard shortcuts: Esc closes inspector/modal, R randomizes, F fits
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === 'Escape') {
        if (schemaOpen) setSchemaOpen(false);
        else {
          setSelectedCellId(-1);
          setSelectedSettlementId(null);
        }
      } else if (e.key === 'f' || e.key === 'F') {
        viewportRef.current?.fitWorld();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [schemaOpen]);

  const presetMeta = PRESET_CATALOG[world.meta.preset];

  return (
    <div className="relative w-screen h-screen overflow-hidden bg-[#060a0f]">
      {/* Full-bleed interactive map canvas */}
      <MapViewport
        ref={viewportRef}
        world={world}
        layers={layers}
        selectedCellId={selectedCellId}
        selectedSettlementId={selectedSettlementId}
        onHoverCell={setHoveredCellId}
        onSelectCell={(cid, sid) => {
          setSelectedCellId(cid);
          setSelectedSettlementId(sid);
        }}
        onZoomChange={setZoom}
      />

      {/* Top Command Bar */}
      <header className="pointer-events-none fixed top-3 left-3 right-3 z-30 flex items-center justify-between gap-2">
        <div className="pointer-events-auto flex items-center gap-2">
          <button
            onClick={() => setDrawerOpen((v) => !v)}
            className="tactical-panel rounded-md p-2 text-slate-300 hover:text-white transition-colors cursor-pointer"
            title={drawerOpen ? 'Collapse controls' : 'Expand controls'}
          >
            {drawerOpen ? <PanelLeftClose className="w-4 h-4" /> : <PanelLeftOpen className="w-4 h-4" />}
          </button>

          <div className="tactical-panel rounded-md px-3 py-1.5 flex items-center gap-3">
            <div className="flex items-center gap-1.5">
              <Compass className="w-4 h-4 text-[#56b4c9]" />
              <span className="font-mono text-xs font-semibold tracking-[0.18em] text-white">
                MERIDIAN
              </span>
            </div>
            <span className="h-3.5 w-px bg-slate-700/70" />
            <div className="flex items-baseline gap-2">
              <span className="text-xs font-semibold text-slate-100 truncate max-w-[190px]">
                {world.meta.name}
              </span>
              <span className="hidden sm:inline font-mono text-[10px] text-slate-400">
                {presetMeta.name} · {world.meta.year}
              </span>
              {world.meta.seaLevelOffsetM > 0 && (
                <span className="hidden md:inline font-mono text-[10px] px-1.5 py-0.5 rounded-xs bg-[#56b4c9]/15 text-[#7cd1e0]">
                  +{world.meta.seaLevelOffsetM}m SLR
                </span>
              )}
              {world.meta.tidalLock && (
                <span className="hidden md:inline font-mono text-[10px] px-1.5 py-0.5 rounded-xs bg-amber-500/15 text-amber-300">
                  TIDAL LOCK
                </span>
              )}
            </div>
          </div>

          <button
            onClick={handleRandomizeSeed}
            disabled={isGenerating}
            className="tactical-panel rounded-md px-2.5 py-1.5 inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-200 hover:text-white hover:border-slate-500/60 transition-colors disabled:opacity-50 cursor-pointer"
            title="Generate random world"
          >
            {isGenerating ? (
              <RefreshCw className="w-3.5 h-3.5 animate-spin text-[#56b4c9]" />
            ) : (
              <Dices className="w-3.5 h-3.5 text-[#56b4c9]" />
            )}
            <span className="hidden sm:inline">New Seed</span>
          </button>
        </div>

        {/* Right Quick Actions: Base Layer Pills + Schema */}
        <div className="pointer-events-auto flex items-center gap-2">
          <div className="hidden lg:flex tactical-panel rounded-md p-0.5 items-center text-[10.5px] font-medium">
            {(['biomes', 'elevation', 'factions', 'hazards', 'resources', 'sprawl'] as const).map(
              (m) => (
                <button
                  key={m}
                  onClick={() => setLayers((prev) => ({ ...prev, baseMode: m }))}
                  className={`px-2.5 py-1 rounded-sm capitalize transition-colors cursor-pointer ${
                    layers.baseMode === m
                      ? 'bg-[#56b4c9]/22 text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {m}
                </button>
              )
            )}
          </div>

          <button
            onClick={() => setSchemaOpen(true)}
            className="tactical-panel rounded-md px-2.5 py-1.5 inline-flex items-center gap-1.5 text-[11px] text-slate-300 hover:text-white transition-colors cursor-pointer"
            title="View WorldState schema & pipeline"
          >
            <BookOpen className="w-3.5 h-3.5 text-[#56b4c9]" />
            <span className="hidden sm:inline">Schema</span>
          </button>
        </div>
      </header>

      {/* Left Control Drawer */}
      <ControlDrawer
        open={drawerOpen}
        params={params}
        world={world}
        layers={layers}
        heightmap={heightmap}
        isGenerating={isGenerating}
        isExportingPNG={isExportingPNG}
        onChangeParams={setParams}
        onSelectPreset={handleSelectPreset}
        onRandomizeSeed={handleRandomizeSeed}
        onGenerate={() => runGenerate(params, heightmap)}
        onSeaLevelLive={handleSeaLevelLive}
        onUploadHeightmap={handleUploadHeightmap}
        onClearHeightmap={handleClearHeightmap}
        onChangeLayers={setLayers}
        onExportWorldJSON={handleExportWorldJSON}
        onImportWorldJSON={handleImportWorldJSON}
        onExportPNG={handleExportPNG}
        onFocusCoords={(x, y, z) => viewportRef.current?.focusOn(x, y, z)}
        onSelectSettlement={(sid) => {
          const s = world.settlements.list[sid];
          if (s) {
            setSelectedCellId(s.cellId);
            setSelectedSettlementId(s.id);
          }
        }}
      />

      {/* Right Settlement / Cell Inspector */}
      <InspectorPanel
        world={world}
        selectedCellId={selectedCellId}
        selectedSettlementId={selectedSettlementId}
        onClose={() => {
          setSelectedCellId(-1);
          setSelectedSettlementId(null);
        }}
        onJumpToSettlement={handleJumpToSettlement}
      />

      {/* Bottom Telemetry Strip & Zoom */}
      <TelemetryBar
        world={world}
        hoveredCellId={hoveredCellId}
        baseMode={layers.baseMode}
        zoom={zoom}
        onZoomIn={() => viewportRef.current?.zoomBy(1.4)}
        onZoomOut={() => viewportRef.current?.zoomBy(1 / 1.4)}
        onFit={() => viewportRef.current?.fitWorld()}
      />

      {/* Schema Modal */}
      <SchemaModal open={schemaOpen} onClose={() => setSchemaOpen(false)} />

      {/* Subtle Toast Notification */}
      {toast && (
        <div className="pointer-events-none fixed bottom-14 left-1/2 -translate-x-1/2 z-40 tactical-panel rounded-md px-3.5 py-1.5 font-mono text-[11px] text-slate-100 border-[#56b4c9]/40">
          {toast}
        </div>
      )}
    </div>
  );
}

export default App;
