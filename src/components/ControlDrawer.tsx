import { WorldFields, EditorProps } from "./Editor";
import { TransitMatrix } from "./TransitMatrix";
import React, { useRef, useState } from "react";
import {
  Database,
  Dices,
  Download,
  Globe2,
  Image as ImageIcon,
  Layers,
  RefreshCw,
  SlidersHorizontal,
  Trash2,
  Upload,
  Waves,
} from "lucide-react";
import { PRESET_CATALOG } from "../engine/catalogs";
import {
  BaseLayerMode,
  GenerationParams,
  HeightmapInput,
  LayerVisibility,
  PresetId,
  WorldState,
} from "../engine/types";

type DrawerTab = "world" | "layers" | "data";

interface ControlDrawerProps extends EditorProps {
  open: boolean;
  params: GenerationParams;
  world: WorldState;
  layers: LayerVisibility;
  heightmap: HeightmapInput | null;
  isGenerating: boolean;
  isExportingPNG: boolean;
  onChangeParams: (next: GenerationParams) => void;
  onSelectPreset: (preset: PresetId) => void;
  onRandomizeSeed: () => void;
  onGenerate: () => void;
  onSeaLevelLive: (meters: number) => void;
  onUploadHeightmap: (file: File) => void;
  onClearHeightmap: () => void;
  onChangeTransit: (techs: WorldState["networks"]["transitTechs"]) => void;
  onChangeLayers: (next: LayerVisibility) => void;
  onExportWorldJSON: () => void;
  onImportWorldJSON: (file: File) => void;
  onExportPNG: () => void;
  onFocusCoords: (x: number, y: number, zoom?: number) => void;
  onSelectSettlement: (settlementId: number) => void;
  onFreshStart: () => void;
}

const PRESET_ORDER: PresetId[] = [
  "future_earth",
  "exoplanet",
  "ecumenopolis",
  "alien_biosphere",
];

const BASE_MODES: Array<{ id: BaseLayerMode; label: string; desc: string }> = [
  { id: "biomes", label: "Biomes", desc: "Satellite atlas" },
  { id: "elevation", label: "Elevation", desc: "Hypsometric relief" },
  { id: "factions", label: "Factions", desc: "Polity territory" },
  { id: "hazards", label: "Hazards", desc: "Exclusion zones" },
  { id: "resources", label: "Resources", desc: "Strategic yields" },
  { id: "sprawl", label: "Sprawl", desc: "Night-lights density" },
];

const OVERLAY_ITEMS: Array<{
  key: keyof Omit<LayerVisibility, "baseMode">;
  label: string;
}> = [
  { key: "orbital", label: "Orbital" },
  { key: "frontlines", label: "Frontlines" },
  { key: "hillshade", label: "Directional Hillshade" },
  { key: "rivers", label: "Rivers & Lakes" },
  { key: "borders", label: "Faction Borders" },
  { key: "transit", label: "Transit Networks" },
  { key: "portalTethers", label: "Portal Tethers" },
  { key: "seawalls", label: "Mega-Seawalls" },
  { key: "sprawl", label: "Megaregion Sprawl" },
  { key: "resourceNodes", label: "Strategic Deposit Nodes" },
  { key: "settlements", label: "Settlements" },
  { key: "settlementLights", label: "Urban City-Lights" },
  { key: "labels", label: "Cartographic Labels" },
  { key: "graticule", label: "Lat/Lon Graticule" },
];

function formatPop(n: number): string {
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(2)}B`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(0)}K`;
  return String(n);
}

export const ControlDrawer: React.FC<ControlDrawerProps> = ({
  open,
  commit,
  params,
  world,
  layers,
  heightmap,
  isGenerating,
  isExportingPNG,
  onChangeParams,
  onSelectPreset,
  onRandomizeSeed,
  onGenerate,
  onSeaLevelLive,
  onUploadHeightmap,
  onClearHeightmap,
  onChangeTransit,
  onChangeLayers,
  onExportWorldJSON,
  onImportWorldJSON,
  onExportPNG,
  onFocusCoords,
  onSelectSettlement,
  onFreshStart,
}) => {
  const [tab, setTab] = useState<DrawerTab>("world");
  const hmInputRef = useRef<HTMLInputElement | null>(null);
  const jsonInputRef = useRef<HTMLInputElement | null>(null);

  if (!open) return null;

  const setField = <K extends keyof GenerationParams>(
    key: K,
    val: GenerationParams[K],
  ) => {
    onChangeParams({ ...params, [key]: val });
  };

  const stats = world.meta.stats;

  return (
    <aside className="fixed top-[104px] xl:top-14 left-3 bottom-12 z-20 w-[296px] tactical-panel rounded-lg flex flex-col overflow-hidden">
      {/* Tabs */}
      <div className="grid grid-cols-3 border-b border-slate-700/40 bg-slate-900/40 text-[11px] font-medium">
        {(
          [
            { id: "world", label: "World", icon: SlidersHorizontal },
            { id: "layers", label: "Layers", icon: Layers },
            { id: "data", label: "Data & I/O", icon: Database },
          ] as const
        ).map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            onClick={() => setTab(id)}
            className={`flex items-center justify-center gap-1.5 py-2.5 transition-colors cursor-pointer border-b-2 ${
              tab === id
                ? "border-[#56b4c9] text-white bg-slate-800/40"
                : "border-transparent text-slate-400 hover:text-slate-200"
            }`}
          >
            <Icon className="w-3.5 h-3.5" />
            {label}
          </button>
        ))}
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto tactical-scroll p-3 space-y-4">
        {tab === "world" && (
          <>
            <WorldFields world={world} commit={commit} />
            {/* Preset Picker */}
            <section className="space-y-1.5">
              <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400">
                Planetary Preset
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {PRESET_ORDER.map((pid) => {
                  const p = PRESET_CATALOG[pid];
                  const active = params.preset === pid;
                  return (
                    <button
                      key={pid}
                      onClick={() => onSelectPreset(pid)}
                      className={`text-left rounded-md px-2.5 py-2 border transition-colors cursor-pointer ${
                        active
                          ? "bg-[#56b4c9]/15 border-[#56b4c9]/60 text-white"
                          : "bg-slate-900/40 border-slate-700/40 text-slate-300 hover:border-slate-600"
                      }`}
                    >
                      <div className="text-[11px] font-semibold leading-tight truncate">
                        {p.name}
                      </div>
                      <div className="text-[10px] text-slate-400 leading-tight mt-0.5 truncate">
                        {p.subtitle}
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Seed & Mesh Resolution */}
            <section className="space-y-2.5 pt-2 border-t border-slate-800/80">
              <div>
                <label className="block text-[10px] font-mono uppercase tracking-wider text-slate-400 mb-1">
                  Deterministic Seed
                </label>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={params.seed}
                    onChange={(e) => setField("seed", e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && onGenerate()}
                    className="flex-1 bg-slate-950/70 border border-slate-700/60 rounded px-2.5 py-1.5 font-mono text-xs text-slate-100 focus:outline-none focus:border-[#56b4c9]"
                    placeholder="SEED-0000"
                  />
                  <button
                    onClick={onRandomizeSeed}
                    className="px-2.5 rounded bg-slate-800/70 border border-slate-700/60 text-slate-300 hover:text-white hover:border-slate-500 transition-colors cursor-pointer"
                    title="Randomize seed"
                  >
                    <Dices className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <div>
                <div className="flex justify-between text-[10px] font-mono uppercase tracking-wider text-slate-400 mb-1">
                  <span>Voronoi Cells</span>
                  <span className="text-slate-200">
                    {params.cellCount.toLocaleString()}
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-1">
                  {[10000, 14000, 18000].map((cnt) => (
                    <button
                      key={cnt}
                      onClick={() => setField("cellCount", cnt)}
                      className={`py-1 rounded font-mono text-[11px] border cursor-pointer transition-colors ${
                        params.cellCount === cnt
                          ? "bg-[#56b4c9]/20 border-[#56b4c9]/60 text-white"
                          : "bg-slate-900/40 border-slate-700/40 text-slate-400 hover:text-slate-200"
                      }`}
                    >
                      {cnt / 1000}k
                    </button>
                  ))}
                </div>
              </div>
            </section>

            {/* Crop provenance: lat/lon frame, true area and parent document */}
            {world.meta.regionBounds && (
              <section className="space-y-1.5 pt-2 border-t border-slate-800/80">
                <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400">
                  Regional Crop Frame
                </div>
                <div className="rounded bg-slate-900/60 border border-slate-700/60 px-2.5 py-1.5 font-mono text-[10px] text-slate-300 leading-relaxed">
                  <div>
                    {Math.round(world.meta.regionBounds.minLat)}°–
                    {Math.round(world.meta.regionBounds.maxLat)}° lat ·{" "}
                    {Math.round(world.meta.regionBounds.minLon)}°–
                    {Math.round(world.meta.regionBounds.maxLon)}° lon
                  </div>
                  <div className="text-slate-400">
                    {((world.meta.stats.regionAreaKm2 ?? 0) / 1e6).toFixed(1)}M
                    km² · from {world.meta.regionBounds.parentWorldName}
                  </div>
                </div>
                <div className="text-[10px] text-slate-500 leading-snug">
                  Live sea-level rise regenerates this crop from the planet's
                  mean radius. The planet document itself is unchanged.
                </div>
              </section>
            )}

            {/* Future Earth Live Sea-Level Rise & Heightmap Importer */}
            {params.preset === "future_earth" && (
              <section className="space-y-2.5 pt-2 border-t border-slate-800/80">
                <div className="rounded-md bg-slate-900/60 border border-[#56b4c9]/25 p-2.5 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#7cd1e0]">
                      <Waves className="w-3.5 h-3.5" />
                      Sea-Level Rise (Live)
                    </span>
                    <span className="font-mono text-xs font-semibold text-white">
                      +
                      {world.meta.preset === "future_earth"
                        ? world.meta.seaLevelOffsetM
                        : params.seaLevelOffsetM}
                      m
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={70}
                    step={1}
                    value={
                      world.meta.preset === "future_earth"
                        ? world.meta.seaLevelOffsetM
                        : params.seaLevelOffsetM
                    }
                    onChange={(e) => onSeaLevelLive(Number(e.target.value))}
                    className="tactical-range tactical-range-amber"
                  />
                  {world.meta.preset === "future_earth" && (
                    <div className="flex justify-between font-mono text-[10px] text-slate-400">
                      <span>Flooded: {stats.floodedCells} cells</span>
                      <span className="text-[#6ad4e6]">
                        Seawalls: {stats.seawallLengthKm.toLocaleString()} km
                      </span>
                    </div>
                  )}
                </div>

                <div>
                  <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400 mb-1.5">
                    Grayscale Heightmap
                  </div>
                  <input
                    ref={hmInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) onUploadHeightmap(f);
                      e.target.value = "";
                    }}
                  />
                  {heightmap ? (
                    <div className="flex items-center justify-between gap-2 rounded bg-slate-900/60 border border-slate-700/60 px-2.5 py-1.5">
                      <span className="text-[11px] font-mono text-slate-200 truncate">
                        {heightmap.name}
                      </span>
                      <button
                        onClick={onClearHeightmap}
                        className="text-slate-400 hover:text-rose-400 cursor-pointer shrink-0"
                        title="Remove heightmap"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ) : (
                    <button
                      onClick={() => hmInputRef.current?.click()}
                      className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded border border-dashed border-slate-600/70 text-[11px] text-slate-300 hover:border-[#56b4c9]/60 hover:text-white transition-colors cursor-pointer"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      Import Heightmap Image
                    </button>
                  )}
                </div>
              </section>
            )}

            {world.meta.scope === "region" && (
              <section className="space-y-2 pt-2 border-t border-slate-800/80">
                <SliderRow
                  label="Regional Detail"
                  value={`${Math.round(params.cellCount / 1000)}k cells`}
                  min={10000}
                  max={14000}
                  step={1000}
                  num={params.cellCount}
                  onChange={(v) => setField("cellCount", Math.round(v))}
                />
                <div className="text-[10px] text-slate-500 leading-snug">
                  Applies the next time a rectangle is refined into a region.
                </div>
              </section>
            )}

            {/* Preset-Specific Knobs */}
            {params.preset === "exoplanet" && (
              <section className="space-y-2.5 pt-2 border-t border-slate-800/80">
                <SliderRow
                  label="Terraforming"
                  value={`${Math.round(params.terraformingProgress * 100)}%`}
                  min={0}
                  max={1}
                  step={0.02}
                  num={params.terraformingProgress}
                  onChange={(v) => setField("terraformingProgress", v)}
                />
                <SliderRow
                  label="Crater Density"
                  value={`${Math.round(params.craterDensity * 100)}%`}
                  min={0}
                  max={1}
                  step={0.02}
                  num={params.craterDensity}
                  onChange={(v) => setField("craterDensity", v)}
                />
              </section>
            )}

            {params.preset === "ecumenopolis" && (
              <section className="space-y-2.5 pt-2 border-t border-slate-800/80">
                <SliderRow
                  label="Plating Density"
                  value={`${Math.round(params.platingDensity * 100)}%`}
                  min={0.3}
                  max={1}
                  step={0.02}
                  num={params.platingDensity}
                  onChange={(v) => setField("platingDensity", v)}
                />
              </section>
            )}

            {params.preset === "alien_biosphere" && (
              <section className="space-y-2.5 pt-2 border-t border-slate-800/80">
                <label className="flex items-center justify-between rounded bg-slate-900/50 border border-slate-700/40 px-2.5 py-2 cursor-pointer">
                  <div>
                    <div className="text-[11px] font-medium text-slate-200">
                      Tidal Lock Mode
                    </div>
                    <div className="text-[10px] text-slate-400">
                      Scorched day · Twilight ring · Frozen night
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={params.tidalLock}
                    onChange={(e) => setField("tidalLock", e.target.checked)}
                    className="accent-[#56b4c9] w-3.5 h-3.5"
                  />
                </label>
                <SliderRow
                  label="Radiation Belts"
                  value={`${Math.round(params.radiationLevel * 100)}%`}
                  min={0}
                  max={1}
                  step={0.02}
                  num={params.radiationLevel}
                  onChange={(v) => setField("radiationLevel", v)}
                />
              </section>
            )}

            {/* Common Parameters */}
            <section className="space-y-2.5 pt-2 border-t border-slate-800/80">
              <SliderRow
                label="Ocean Coverage"
                value={`${Math.round(params.seaCoverage * 100)}%`}
                min={0.12}
                max={0.82}
                step={0.02}
                num={params.seaCoverage}
                onChange={(v) => setField("seaCoverage", v)}
              />
              <SliderRow
                label="Tectonic Relief"
                value={`${Math.round(params.tectonicRoughness * 100)}%`}
                min={0.2}
                max={1}
                step={0.02}
                num={params.tectonicRoughness}
                onChange={(v) => setField("tectonicRoughness", v)}
              />
              <SliderRow
                label="Polities / Factions"
                value={`${params.factionCount}`}
                min={3}
                max={12}
                step={1}
                num={params.factionCount}
                onChange={(v) => setField("factionCount", v)}
              />
              <SliderRow
                label="Settlement Density"
                value={`${params.settlementDensity.toFixed(2)}×`}
                min={0.6}
                max={1.5}
                step={0.05}
                num={params.settlementDensity}
                onChange={(v) => setField("settlementDensity", v)}
              />
            </section>
          </>
        )}

        {tab === "layers" && (
          <>
            <section className="space-y-1.5">
              <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400">
                Base Map Layer
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {BASE_MODES.map((m) => {
                  const active = layers.baseMode === m.id;
                  return (
                    <button
                      key={m.id}
                      onClick={() =>
                        onChangeLayers({ ...layers, baseMode: m.id })
                      }
                      className={`text-left rounded-md px-2.5 py-2 border transition-colors cursor-pointer ${
                        active
                          ? "bg-[#56b4c9]/18 border-[#56b4c9]/65 text-white"
                          : "bg-slate-900/40 border-slate-700/40 text-slate-300 hover:border-slate-600"
                      }`}
                    >
                      <div className="text-[11px] font-semibold leading-tight">
                        {m.label}
                      </div>
                      <div className="text-[10px] text-slate-400 leading-tight mt-0.5">
                        {m.desc}
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>

            <section className="space-y-1 pt-2 border-t border-slate-800/80">
              <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400 mb-1.5">
                Vector Overlays
              </div>
              {OVERLAY_ITEMS.map(({ key, label }) => {
                const on = layers[key];
                return (
                  <button
                    key={key}
                    onClick={() => onChangeLayers({ ...layers, [key]: !on })}
                    className="w-full flex items-center justify-between px-2.5 py-1.5 rounded hover:bg-slate-800/50 transition-colors cursor-pointer"
                  >
                    <span
                      className={`text-[12px] ${on ? "text-slate-100" : "text-slate-500"}`}
                    >
                      {label}
                    </span>
                    <span
                      className={`w-7 h-4 rounded-full p-0.5 transition-colors flex items-center ${
                        on
                          ? "bg-[#56b4c9]/80 justify-end"
                          : "bg-slate-700/70 justify-start"
                      }`}
                    >
                      <span className="w-3 h-3 rounded-full bg-white shadow-xs" />
                    </span>
                  </button>
                );
              })}
            </section>
            <TransitMatrix
              networks={world.networks}
              onChange={onChangeTransit}
            />
          </>
        )}

        {tab === "data" && (
          <>
            {/* World Telemetry Summary */}
            <section className="space-y-1.5">
              <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400">
                WorldState Summary
              </div>
              <div className="grid grid-cols-2 gap-1.5 font-mono text-[11px]">
                <StatBox
                  label="Cells"
                  value={world.mesh.cellCount.toLocaleString()}
                />
                <StatBox
                  label="Land"
                  value={`${(stats.landFraction * 100).toFixed(1)}%`}
                />
                <StatBox
                  label="Population"
                  value={formatPop(stats.totalPopulation)}
                />
                <StatBox
                  label="Avg Temp"
                  value={`${stats.avgTempC.toFixed(1)}°C`}
                />
                <StatBox
                  label="Settlements"
                  value={String(stats.settlementCount)}
                />
                <StatBox
                  label="Megaregions"
                  value={String(stats.megaregionCount)}
                />
                <StatBox label="Routes" value={String(stats.routeCount)} />
                <StatBox
                  label="Build Time"
                  value={`${world.meta.generationTimeMs} ms`}
                />
              </div>
            </section>

            {/* Export / Import */}
            <section className="space-y-1.5 pt-2 border-t border-slate-800/80">
              <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400">
                Exports &amp; Persistence
              </div>
              <button
                onClick={onExportWorldJSON}
                className="w-full flex items-center justify-center gap-2 py-2 rounded-md bg-slate-800/80 border border-slate-600/60 text-xs font-medium text-slate-100 hover:bg-slate-700/80 transition-colors cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-[#56b4c9]" />
                Export world_state.json
              </button>
              <input
                ref={jsonInputRef}
                type="file"
                accept="application/json,.json"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) onImportWorldJSON(f);
                  e.target.value = "";
                }}
              />
              <button
                onClick={() => jsonInputRef.current?.click()}
                className="w-full flex items-center justify-center gap-2 py-2 rounded-md bg-slate-900/60 border border-slate-700/60 text-xs font-medium text-slate-300 hover:text-white hover:border-slate-500 transition-colors cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                Import world_state.json
              </button>
              <button
                onClick={onExportPNG}
                disabled={isExportingPNG}
                className="w-full flex items-center justify-center gap-2 py-2 rounded-md bg-slate-900/60 border border-slate-700/60 text-xs font-medium text-slate-300 hover:text-white hover:border-slate-500 disabled:opacity-50 transition-colors cursor-pointer"
              >
                <ImageIcon className="w-3.5 h-3.5 text-[#e5a95c]" />
                {isExportingPNG
                  ? "Rendering 3200×1692…"
                  : "Export High-Res PNG"}
              </button>
            </section>

            {/* Factions Roster */}
            <section className="space-y-1 pt-2 border-t border-slate-800/80">
              <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400 mb-1">
                Polities ({world.factions.list.length})
              </div>
              <div className="space-y-1">
                {world.factions.list.map((f) => (
                  <button
                    key={f.id}
                    onClick={() => {
                      onSelectSettlement(f.capitalSettlementId);
                      onFocusCoords(
                        world.mesh.centroids[f.capitalCellId * 2],
                        world.mesh.centroids[f.capitalCellId * 2 + 1],
                        1.35,
                      );
                    }}
                    className="w-full text-left px-2 py-1.5 rounded bg-slate-900/40 hover:bg-slate-800/70 border border-slate-800 transition-colors cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-100 truncate">
                        <span
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{ backgroundColor: f.color }}
                        />
                        {f.name}
                      </span>
                      <span className="font-mono text-[10px] text-slate-400 shrink-0">
                        {formatPop(f.population)}
                      </span>
                    </div>
                    <div className="text-[10px] text-slate-500 mt-0.5 flex justify-between">
                      <span>{f.archetype}</span>
                      <span className="font-mono">TL{f.techLevel}</span>
                    </div>
                  </button>
                ))}
              </div>
            </section>

            {/* Megaregion Corridors */}
            {world.settlements.megaregions.length > 0 && (
              <section className="space-y-1 pt-2 border-t border-slate-800/80">
                <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400 mb-1">
                  Megaregion Sprawl ({world.settlements.megaregions.length})
                </div>
                {world.settlements.megaregions.map((mr) => (
                  <button
                    key={mr.id}
                    onClick={() =>
                      onFocusCoords(mr.centroidX, mr.centroidY, 1.3)
                    }
                    className="w-full text-left px-2 py-1.5 rounded bg-slate-900/40 hover:bg-slate-800/70 border border-slate-800 transition-colors cursor-pointer"
                  >
                    <div className="flex items-center justify-between text-[11px] text-[#f2cf84]">
                      <span className="truncate font-medium">{mr.name}</span>
                      <span className="font-mono text-[10px] text-slate-400">
                        {formatPop(mr.totalPopulation)}
                      </span>
                    </div>
                    <div className="text-[10px] font-mono text-slate-500">
                      {mr.settlementIds.length} nodes ·{" "}
                      {mr.corridorLengthKm.toLocaleString()} km
                    </div>
                  </button>
                ))}
              </section>
            )}
          </>
        )}
      </div>

      {/* Footer Generate CTA (always visible on World tab) */}
      {tab === "world" && (
        <div className="p-3 border-t border-slate-700/40 bg-slate-900/50">
          <button
            onClick={world.meta.scope === "region" ? onFreshStart : onGenerate}
            disabled={isGenerating}
            className="w-full flex items-center justify-center gap-2 py-2 rounded-md bg-[#56b4c9] hover:bg-[#6bc4d8] text-[#061018] font-semibold text-xs transition-colors disabled:opacity-60 cursor-pointer"
          >
            {isGenerating ? (
              <>
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                Synthesizing World…
              </>
            ) : (
              <>
                <Globe2 className="w-3.5 h-3.5" />
                {world.meta.scope === "region"
                  ? "Back to Full Planet"
                  : "Generate World"}
              </>
            )}
          </button>
        </div>
      )}
    </aside>
  );
};

const SliderRow: React.FC<{
  label: string;
  value: string;
  min: number;
  max: number;
  step: number;
  num: number;
  onChange: (v: number) => void;
}> = ({ label, value, min, max, step, num, onChange }) => (
  <div>
    <div className="flex justify-between text-[11px] mb-1">
      <span className="text-slate-300">{label}</span>
      <span className="font-mono text-slate-400">{value}</span>
    </div>
    <input
      type="range"
      min={min}
      max={max}
      step={step}
      value={num}
      onChange={(e) => onChange(Number(e.target.value))}
      className="tactical-range"
    />
  </div>
);

const StatBox: React.FC<{ label: string; value: string }> = ({
  label,
  value,
}) => (
  <div className="rounded bg-slate-900/50 border border-slate-800 px-2 py-1.5">
    <div className="text-[9px] uppercase tracking-wider text-slate-500">
      {label}
    </div>
    <div className="text-slate-100 font-medium mt-0.5">{value}</div>
  </div>
);
