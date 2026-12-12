import { generateRegion } from "./engine/region/regionGenerator";
import { landmassBounds, type Box } from "./engine/region/projection";
import { Globe2, Scan } from "lucide-react";
import { cityById } from "./engine/types";
import { ModeBar, ToolPanel } from "./components/Editor";
import { Command, EditorStore } from "./engine/editor/editorStore";
import { defaults, Tools } from "./engine/editor/brushes";
import * as edit from "./engine/editor/commands";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  BookOpen,
  Compass,
  Dices,
  PanelLeftClose,
  PanelLeftOpen,
  RefreshCw,
} from "lucide-react";
import { ControlDrawer } from "./components/ControlDrawer";
import { InspectorPanel } from "./components/InspectorPanel";
import { MapViewport, MapViewportHandle } from "./components/MapViewport";
import { SchemaModal } from "./components/SchemaModal";
import { TelemetryBar } from "./components/TelemetryBar";
import { createDefaultParams } from "./engine/catalogs";
import {
  deserializeWorldState,
  downloadBlob,
  downloadTextFile,
  loadHeightmapFromFile,
  serializeWorldState,
  slugify,
} from "./engine/io/serializer";
import { generateRandomSeedString } from "./engine/math/rng";
import { generateWorld } from "./engine/pipeline";
import {
  GenerationParams,
  HeightmapInput,
  LayerVisibility,
  PresetId,
  WorldState,
} from "./engine/types";

const DEFAULT_LAYERS: LayerVisibility = {
  baseMode: "biomes",
  hillshade: true,
  rivers: true,
  borders: true,
  transit: true,
  portalTethers: true,
  seawalls: true,
  resourceNodes: false,
  sprawl: true,
  settlements: true,
  settlementLights: true,
  labels: true,
  graticule: true,
  orbital: false,
  frontlines: false,
};

export function App() {
  const [params, setParams] = useState<GenerationParams>(() =>
    createDefaultParams("future_earth", "MERIDIAN-2148"),
  );
  const [heightmap, setHeightmap] = useState<HeightmapInput | null>(null);
  const [world, setWorld] = useState<WorldState>(() =>
    generateWorld(createDefaultParams("future_earth", "MERIDIAN-2148")),
  );
  const [layers, setLayers] = useState<LayerVisibility>(DEFAULT_LAYERS);
  const [drawerOpen, setDrawerOpen] = useState(true);
  const [schemaOpen, setSchemaOpen] = useState(false);

  const [hoveredCellId, setHoveredCellId] = useState(-1);
  const [selectedCellId, setSelectedCellId] = useState(-1);
  const [selectedSettlementId, setSelectedSettlementId] = useState<
    number | null
  >(null);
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

  const [other, setOther] = useState<{
    world: WorldState;
    history: EditorStore;
    params: GenerationParams;
  } | null>(null);
  const [globe, setGlobe] = useState(false),
    [focus, setFocus] = useState(false);
  const [history, setHistory] = useState(() => new EditorStore());
  const [tools, setTools] = useState<Tools>(defaults);
  const change = (patch: Partial<Tools>) =>
    setTools((prev) => ({ ...prev, ...patch }));
  const resetEditor = useCallback(() => {
    history.clear();
    setOther(null);
    setGlobe(false);
    setFocus(false);
    setTools(defaults);
    if (seaRafRef.current !== null) cancelAnimationFrame(seaRafRef.current);
  }, [history]);
  const clearSelection = () => {
    setSelectedCellId(-1);
    setSelectedSettlementId(null);
  };
  const commit = useCallback(
    (cmd: Command) => {
      history.execute(world, cmd);
      setWorld({ ...world });
    },
    [history, world],
  );
  const replay = useCallback(
    (redo: boolean) => {
      if (!(redo ? history.canRedo : history.canUndo)) return;
      if (redo) history.redo(world);
      else history.undo(world);
      setWorld({ ...world });
      setParams((p) => ({ ...p, seaLevelOffsetM: world.meta.seaLevelOffsetM }));
      setTools((t) => ({
        ...t,
        from: null,
        faction: world.factions.list[t.faction] ? t.faction : -1,
      }));
      if (selectedSettlementId !== null) {
        const s = cityById(world.settlements, selectedSettlementId)!;
        if (!s || s.cellId !== selectedCellId) clearSelection();
      }
      showToast(redo ? "Change redone" : "Change undone");
    },
    [history, world, selectedCellId, selectedSettlementId, showToast],
  );
  const selectMode = (mode: Tools["mode"]) => {
    setGlobe(false);
    setFocus(false);
    change({ mode, from: null });
    clearSelection();
    setLayers((l) => ({
      ...l,
      ...(mode === "Factions" ? { baseMode: "factions", borders: true } : {}),
      ...(mode === "Terrain" ? { baseMode: "elevation", rivers: true } : {}),
      ...(mode === "Routes" ? { transit: true, settlements: true } : {}),
      ...(mode === "Settlements" ? { settlements: true } : {}),
    }));
  };
  const activeTech =
    world.networks.transitTechs.find(
      (t) => t.enabled && t.id === tools.technology,
    ) ?? world.networks.transitTechs.find((t) => t.enabled);
  const onMapEdit = (
    cell: number,
    city: number | null,
    origin: number | null,
  ) => {
    try {
      if (tools.mode === "Settlements") {
        if (tools.settlement === "Delete") {
          if (city === null) throw Error("Click a settlement marker.");
          commit(edit.deleteSettlement(world, city));
          clearSelection();
          return;
        }
        if (tools.settlement === "Move") {
          if (origin === null) throw Error("Drag from a settlement marker.");
          if (cityById(world.settlements, origin)!.cellId !== cell)
            commit(edit.moveSettlement(world, origin, cell));
          city = origin;
        } else if (city === null) {
          commit(edit.placeSettlement(world, cell, tools.tier));
          city = world.settlements.cellSettlement[cell];
        }
      } else if (tools.mode === "Routes") {
        if (city === null) throw Error("Select a settlement marker.");
        if (tools.from === null) change({ from: city });
        else {
          commit(edit.drawRoute(world, activeTech?.id ?? "", tools.from, city));
          change({ from: null });
          showToast("Transit link created");
        }
      }
      if (city !== null) {
        setSelectedCellId(cityById(world.settlements, city)!.cellId);
        setSelectedSettlementId(city);
      }
    } catch (e) {
      showToast((e as Error).message);
    }
  };

  const runGenerate = useCallback(
    (nextParams: GenerationParams, nextHm: HeightmapInput | null) => {
      setIsGenerating(true);
      // Yield one frame so the button spinner paints before synchronous generation
      requestAnimationFrame(() => {
        setTimeout(() => {
          try {
            const generated = generateWorld(nextParams, nextHm);
            resetEditor();
            setWorld(generated);
            setSelectedCellId(-1);
            setSelectedSettlementId(null);
            setHoveredCellId(-1);
            showToast(
              `Synthesized ${generated.meta.name} · ${generated.mesh.cellCount.toLocaleString()} cells (${generated.meta.generationTimeMs}ms)`,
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
    [showToast, resetEditor],
  );

  const handleSelectPreset = useCallback(
    (preset: PresetId) => {
      const next = createDefaultParams(preset, params.seed);
      next.cellCount = params.cellCount;
      setParams(next);
      runGenerate(next, preset === "future_earth" ? heightmap : null);
    },
    [heightmap, params.cellCount, params.seed, runGenerate],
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
      if (world.meta.preset !== "future_earth") return;
      if (seaRafRef.current !== null) cancelAnimationFrame(seaRafRef.current);
      seaRafRef.current = requestAnimationFrame(() => {
        seaRafRef.current = null;
        commit(edit.seaLevel(world, meters));
      });
    },
    [world, commit],
  );

  const handleUploadHeightmap = useCallback(
    async (file: File) => {
      try {
        const hm = await loadHeightmapFromFile(file);
        setHeightmap(hm);
        const next = { ...params, preset: "future_earth" as PresetId };
        setParams(next);
        runGenerate(next, hm);
      } catch (err) {
        showToast((err as Error).message);
      }
    },
    [params, runGenerate, showToast],
  );

  const handleClearHeightmap = useCallback(() => {
    setHeightmap(null);
    runGenerate(params, null);
  }, [params, runGenerate]);

  const handleExportWorldJSON = useCallback(() => {
    try {
      const json = serializeWorldState(world);
      downloadTextFile(
        json,
        `world_state_${slugify(world.meta.name)}_${slugify(world.meta.seed)}.json`,
      );
      showToast("Exported world_state.json");
    } catch (err) {
      showToast(`Export failed: ${(err as Error).message}`);
    }
  }, [showToast, world]);

  const handleImportWorldJSON = useCallback(
    async (file: File) => {
      try {
        const text = await file.text();
        const imported = deserializeWorldState(text);
        resetEditor();
        setWorld(imported);
        setParams(imported.meta.params);
        setSelectedCellId(-1);
        setSelectedSettlementId(null);
        setHoveredCellId(-1);
        viewportRef.current?.fitWorld();
        showToast(
          `Imported ${imported.meta.name} (${imported.mesh.cellCount.toLocaleString()} cells)`,
        );
      } catch (err) {
        showToast(`Import failed: ${(err as Error).message}`);
      }
    },
    [showToast, resetEditor],
  );

  const handleExportPNG = useCallback(async () => {
    if (!viewportRef.current) return;
    setIsExportingPNG(true);
    try {
      const blob = await viewportRef.current.exportPNG();
      downloadBlob(
        blob,
        `meridian_${slugify(world.meta.name)}_${layers.baseMode}.png`,
      );
      showToast("Exported high-resolution PNG (3200×1692)");
    } catch (err) {
      showToast(`PNG export failed: ${(err as Error).message}`);
    } finally {
      setIsExportingPNG(false);
    }
  }, [layers.baseMode, showToast, world.meta.name]);

  const handleJumpToSettlement = useCallback(
    (settlementId: number) => {
      const s = cityById(world.settlements, settlementId)!;
      if (!s) return;
      setSelectedCellId(s.cellId);
      setSelectedSettlementId(s.id);
      viewportRef.current?.focusOn(
        world.mesh.centroids[s.cellId * 2],
        world.mesh.centroids[s.cellId * 2 + 1],
        1.75,
      );
    },
    [world],
  );

  // Native text editing shortcuts take precedence over world history.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (
        (e.target as HTMLElement)?.matches(
          "input:not([type=range],[type=checkbox]), textarea, select",
        )
      )
        return;
      if (
        (e.ctrlKey || e.metaKey) &&
        ["z", "y"].includes(e.key.toLowerCase())
      ) {
        e.preventDefault();
        replay(e.shiftKey || e.key.toLowerCase() === "y");
        return;
      }
      if (e.key === "Escape") {
        setFocus(false);
        setGlobe(false);
        if (schemaOpen) setSchemaOpen(false);
        else {
          change({ from: null });
          setSelectedCellId(-1);
          setSelectedSettlementId(null);
        }
      } else if (e.key === "f" || e.key === "F") {
        viewportRef.current?.fitWorld();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [schemaOpen, replay]);

  const planet = world.meta.scope === "planet";
  const mass = world.mesh.landmasses[world.mesh.landmassId[selectedCellId]];
  const swap = (next: NonNullable<typeof other>) => {
    if (seaRafRef.current !== null) cancelAnimationFrame(seaRafRef.current);
    setOther({ world, history, params });
    setWorld(next.world);
    setHistory(next.history);
    setParams(next.params);
    setTools(defaults);
    setFocus(false);
    setGlobe(false);
    setDrawerOpen(true);
    clearSelection();
    setHoveredCellId(-1);
  };
  const refine = (box: Box, name: string | null = null) => {
    try {
      const child = generateRegion(world, box, name, params.cellCount);
      swap({
        world: child,
        params: child.meta.params,
        history: new EditorStore(),
      });
      showToast(
        `${child.mesh.cellCount.toLocaleString()} cells · ${child.networks.boundaryExits.length} boundary exits`,
      );
    } catch (e) {
      showToast((e as Error).message);
    }
  };
  // A regional document is a crop, not a new planet. The only way back to the
  // planetary generator is the cached parent session.
  const freshStart = () => {
    if (other) swap(other);
    else setDrawerOpen(false);
  };
  const openView = (sphere: boolean) => {
    selectMode("Inspect");
    setDrawerOpen(false);
    setGlobe(sphere && !globe);
    setFocus(!sphere && !focus);
  };

  return (
    <div className="relative w-screen h-screen overflow-hidden bg-[#060a0f]">
      {/* Full-bleed interactive map canvas */}
      <MapViewport
        key={`${world.meta.scope}:${world.meta.seed}:${world.meta.generationTimeMs}:${world.meta.regionBounds?.minX ?? 0}:${world.meta.regionBounds?.minY ?? 0}`}
        focus={focus}
        globe={globe}
        generate={refine}
        cancel={() => setFocus(false)}
        tools={tools}
        commit={commit}
        onMapEdit={onMapEdit}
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
            onClick={() => {
              if (tools.mode !== "Inspect") {
                selectMode("Inspect");
                setDrawerOpen(true);
              } else setDrawerOpen((v) => !v);
            }}
            className="tactical-panel rounded-md p-2 text-slate-300 hover:text-white transition-colors cursor-pointer"
            title={
              tools.mode !== "Inspect"
                ? "Open world controls"
                : drawerOpen
                  ? "Collapse controls"
                  : "Expand controls"
            }
          >
            {drawerOpen ? (
              <PanelLeftClose className="w-4 h-4" />
            ) : (
              <PanelLeftOpen className="w-4 h-4" />
            )}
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
              <button
                className="scope-link"
                aria-disabled={planet || !other}
                onClick={() => other && swap(other)}
              >
                World:{" "}
                {planet
                  ? world.meta.name
                  : (other?.world.meta.name ??
                    world.meta.regionBounds?.parentWorldName)}
              </button>
              {(!planet || other) && (
                <>
                  <span className="text-slate-500">›</span>
                  <button
                    className="scope-link"
                    disabled={!planet}
                    onClick={() => other && swap(other)}
                  >
                    Region: {planet ? other?.world.meta.name : world.meta.name}
                  </button>
                </>
              )}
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

          {planet && (
            <>
              <button
                className="scope-btn tactical-panel"
                aria-pressed={focus}
                onClick={() => openView(false)}
              >
                <Scan size={14} />
                Focus Region
              </button>
              <button
                className="scope-btn tactical-panel"
                aria-pressed={globe}
                onClick={() => openView(true)}
              >
                <Globe2 size={14} />
                {globe ? "Map View" : "Globe View"}
              </button>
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
            </>
          )}
        </div>

        {/* Right Quick Actions: Base Layer Pills + Schema */}
        <div className="pointer-events-auto flex items-center gap-2">
          <div className="hidden min-[1370px]:flex tactical-panel rounded-md p-0.5 items-center text-[10.5px] font-medium">
            {(
              [
                "biomes",
                "elevation",
                "factions",
                "hazards",
                "resources",
                "sprawl",
              ] as const
            ).map((m) => (
              <button
                key={m}
                onClick={() => setLayers((prev) => ({ ...prev, baseMode: m }))}
                className={`px-2.5 py-1 rounded-sm capitalize transition-colors cursor-pointer ${
                  layers.baseMode === m
                    ? "bg-[#56b4c9]/22 text-white"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                {m}
              </button>
            ))}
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

      {globe && (
        <p className="fixed bottom-6 left-1/2 -translate-x-1/2 text-slate-300 tracking-widest font-mono text-[11px] pointer-events-none">
          DRAG TO SPIN ·{" "}
          {world.meta.tidalLock
            ? "LOCKED SUBSTELLAR POINT"
            : "SOLAR TERMINATOR"}
        </p>
      )}
      {!focus && !globe && (
        <ModeBar
          mode={tools.mode}
          select={selectMode}
          history={history}
          replay={replay}
        />
      )}
      {tools.mode !== "Inspect" && (
        <ToolPanel
          tools={{ ...tools, technology: activeTech?.id ?? "" }}
          change={change}
          world={world}
          commit={commit}
        />
      )}
      {/* Left Control Drawer */}
      <ControlDrawer
        commit={commit}
        open={drawerOpen && tools.mode === "Inspect"}
        onChangeTransit={(techs) => {
          commit(edit.transitMatrix(world, techs));
          setLayers((prev) => ({ ...prev, transit: true }));
        }}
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
        onFreshStart={freshStart}
        onFocusCoords={(x, y, z) => viewportRef.current?.focusOn(x, y, z)}
        onSelectSettlement={(sid) => {
          const s = cityById(world.settlements, sid)!;
          if (s) {
            setSelectedCellId(s.cellId);
            setSelectedSettlementId(s.id);
          }
        }}
      />

      {/* Right Settlement / Cell Inspector */}
      <InspectorPanel
        focus={
          planet &&
          tools.mode === "Inspect" &&
          mass &&
          (mass.kind === "continent" ||
            (mass.kind === "island" && mass.isMajor))
            ? () => refine(landmassBounds(world, mass.id), mass.name)
            : undefined
        }
        commit={commit}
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
      {!globe && !focus && (
        <TelemetryBar
          editing={tools.mode !== "Inspect"}
          world={world}
          hoveredCellId={hoveredCellId}
          baseMode={layers.baseMode}
          transit={layers.transit}
          zoom={zoom}
          onZoomIn={() => viewportRef.current?.zoomBy(1.4)}
          onZoomOut={() => viewportRef.current?.zoomBy(1 / 1.4)}
          onFit={() => viewportRef.current?.fitWorld()}
        />
      )}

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
