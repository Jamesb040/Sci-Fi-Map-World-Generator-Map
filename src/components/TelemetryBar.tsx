import { TechSwatch } from "./TransitMatrix";
import React from "react";
import { AlertTriangle, Maximize2, Minus, Plus } from "lucide-react";
import {
  BIOME_CATALOG,
  HAZARD_COLORS,
  RESOURCE_META,
} from "../engine/catalogs";
import {
  BaseLayerMode,
  HAZARD_LABELS,
  HazardTypeCode,
  ResourceType,
  WorldState,
} from "../engine/types";

interface TelemetryBarProps {
  world: WorldState;
  hoveredCellId: number;
  baseMode: BaseLayerMode;
  editing: boolean;
  transit: boolean;
  zoom: number;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onFit: () => void;
}

function formatLatLon(lat: number, lon: number): string {
  const ns = lat >= 0 ? "N" : "S";
  const ew = lon >= 0 ? "E" : "W";
  return `${Math.abs(lat).toFixed(1)}°${ns} ${Math.abs(lon).toFixed(1)}°${ew}`;
}

export const TelemetryBar: React.FC<TelemetryBarProps> = ({
  world,
  hoveredCellId,
  baseMode,
  transit,
  editing,
  zoom,
  onZoomIn,
  onZoomOut,
  onFit,
}) => {
  const hasCell = hoveredCellId >= 0 && hoveredCellId < world.mesh.cellCount;
  const network = world.networks;
  const disrupted = [
    ...network.routes,
    ...Object.values(network.parkedRoutes ?? {}).flat(),
  ].filter((r) => r.disrupted).length;
  const severedExits = network.boundaryExits.filter(
    (e) =>
      !e.cellPath.length &&
      network.transitTechs.find((t) => t.id === e.techId)?.physicsMode !==
        "instant_link",
  ).length;

  let cellReadout: React.ReactNode = (
    <span className="text-[#6b7d93]">
      {editing
        ? "Right-drag to pan · Ctrl+Z undo · Ctrl+Y redo"
        : "Drag to pan · Scroll to zoom · Select a settlement or region to edit"}
    </span>
  );

  if (hasCell) {
    const c = hoveredCellId;
    const lat = world.mesh.lat[c];
    const lon = world.mesh.lon[c];
    const elev = Math.round(world.geophysics.elevation[c]);
    const temp = world.environment.temperatureC[c];
    const biome =
      BIOME_CATALOG[world.environment.biomeId[c]]?.name ?? "Unknown";
    const fid = world.factions.cellFaction[c];
    const faction = fid >= 0 ? world.factions.list[fid] : null;
    const launch = world.resources.orbitalLaunchScore[c];
    const hType = world.environment.hazardType[c] as HazardTypeCode;
    const hInt = world.environment.hazardIntensity[c];
    const isProtected = world.geophysics.isSeawallProtected[c] === 1;
    const isFlooded = world.geophysics.isFlooded[c] === 1;

    cellReadout = (
      <div className="flex items-center gap-3 overflow-hidden whitespace-nowrap">
        <span className="text-[#e6edf3]">{formatLatLon(lat, lon)}</span>
        <span className="text-slate-600">|</span>
        <span className="text-[#8b9bb0]">#{String(c).padStart(5, "0")}</span>
        <span className="text-slate-600">|</span>
        <span
          className={
            elev < 0 && isProtected ? "text-[#6ad4e6]" : "text-[#cbd5e1]"
          }
        >
          {elev >= 0
            ? `+${elev.toLocaleString()}m`
            : `${elev.toLocaleString()}m`}
          {isProtected && elev < 0
            ? " [POLDER]"
            : isFlooded
              ? " [FLOODED]"
              : ""}
        </span>
        <span className="text-slate-600">|</span>
        <span className="text-[#cbd5e1]">{temp.toFixed(1)}°C</span>
        <span className="text-slate-600">|</span>
        <span className="text-[#a8b8cc] truncate max-w-[170px]">{biome}</span>
        {faction && (
          <>
            <span className="text-slate-600 hidden lg:inline">|</span>
            <span className="hidden lg:inline-flex items-center gap-1.5 text-[#cbd5e1] truncate max-w-[180px]">
              <span
                className="inline-block w-2 h-2 rounded-full shrink-0"
                style={{ backgroundColor: faction.color }}
              />
              {faction.name}
            </span>
          </>
        )}
        {hType !== 0 && hInt > 0.25 && (
          <>
            <span className="text-slate-600 hidden xl:inline">|</span>
            <span className="hidden xl:inline text-[#e5a95c]">
              {HAZARD_LABELS[hType]} {Math.round(hInt * 100)}%
            </span>
          </>
        )}
        <span className="text-slate-600 hidden xl:inline">|</span>
        <span className="hidden xl:inline text-[#8b9bb0]">
          ORB {(launch * 100).toFixed(0)}%
        </span>
      </div>
    );
  }

  return (
    <div className="pointer-events-none fixed bottom-3 left-3 right-3 z-20 flex items-end justify-between gap-3">
      {/* Hover Telemetry Strip */}
      <div className="pointer-events-auto tactical-panel rounded-md px-3 py-1.5 font-mono text-[11px] leading-tight max-w-[calc(100vw-240px)] overflow-hidden">
        {cellReadout}
      </div>

      {/* Right side: compact legend + zoom controls */}
      <div className="flex flex-col items-end gap-2 shrink-0">
        <LayerLegend baseMode={baseMode} world={world} />
        {transit && world.networks.routes.length > 0 && (
          <div className="pointer-events-auto tactical-panel rounded-md grid grid-cols-2 max-w-[50vw] w-80 max-h-32 overflow-auto px-2 py-1 gap-x-3 gap-y-0.5 text-[10px] text-slate-300">
            {world.networks.transitTechs
              .filter((t) => t.enabled)
              .map((t) => (
                <span
                  key={t.id}
                  className="flex items-center gap-1"
                  title={t.name}
                >
                  <TechSwatch tech={t} />
                  <span className="truncate">{t.legendLabel ?? t.name}</span>
                </span>
              ))}
          </div>
        )}

        {(disrupted > 0 || severedExits > 0) && (
          <div
            className="pointer-events-auto tactical-panel rounded-md px-2.5 py-1 font-mono text-[10px] text-[#efba83] flex items-center gap-1.5"
            title="Authored links keep their endpoints but draw no line until a compatible corridor returns"
          >
            <AlertTriangle className="w-3 h-3" />
            {disrupted > 0 && <span>{disrupted} severed</span>}
            {severedExits > 0 && (
              <span>
                {disrupted > 0 ? "· " : ""}
                {severedExits} no exit
              </span>
            )}
          </div>
        )}

        <div className="pointer-events-auto tactical-panel rounded-md flex items-center divide-x divide-slate-700/50 overflow-hidden">
          <button
            onClick={onZoomOut}
            className="p-1.5 text-slate-300 hover:text-white hover:bg-slate-800/70 transition-colors cursor-pointer"
            title="Zoom out"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
          <span className="px-2.5 py-1 font-mono text-[11px] text-slate-300 min-w-[52px] text-center">
            {zoom.toFixed(2)}×
          </span>
          <button
            onClick={onZoomIn}
            className="p-1.5 text-slate-300 hover:text-white hover:bg-slate-800/70 transition-colors cursor-pointer"
            title="Zoom in"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={onFit}
            className="p-1.5 text-slate-300 hover:text-white hover:bg-slate-800/70 transition-colors cursor-pointer"
            title="Fit world"
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
};

const LayerLegend: React.FC<{ baseMode: BaseLayerMode; world: WorldState }> = ({
  baseMode,
  world,
}) => {
  if (baseMode === "elevation") {
    return (
      <div className="pointer-events-auto tactical-panel rounded-md px-2.5 py-1.5 flex items-center gap-2 text-[10px] font-mono text-slate-300">
        <span>-6km</span>
        <div
          className="w-28 h-2 rounded-sm"
          style={{
            background:
              "linear-gradient(90deg, #08162a 0%, #245c80 35%, #4a7a56 42%, #a8a26c 58%, #a87e56 72%, #8e8c8e 86%, #e0e6ec 100%)",
          }}
        />
        <span>+7km</span>
      </div>
    );
  }

  if (baseMode === "hazards") {
    const items: HazardTypeCode[] = [3, 1, 2, 4, 5, 6];
    return (
      <div className="pointer-events-auto tactical-panel rounded-md px-2.5 py-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[10px] font-mono text-slate-300 max-w-[320px]">
        {items.map((code) => {
          const [r, g, b] = HAZARD_COLORS[code];
          return (
            <span key={code} className="inline-flex items-center gap-1">
              <span
                className="w-2 h-2 rounded-xs"
                style={{ backgroundColor: `rgb(${r},${g},${b})` }}
              />
              {HAZARD_LABELS[code].split(" ")[0]}
            </span>
          );
        })}
      </div>
    );
  }

  if (baseMode === "resources") {
    const keys: ResourceType[] = [
      "rare_earths",
      "geothermal",
      "water_ice",
      "solar",
      "helium3",
    ];
    return (
      <div className="pointer-events-auto tactical-panel rounded-md px-2.5 py-1.5 flex items-center gap-2.5 text-[10px] font-mono text-slate-300">
        {keys.map((k) => (
          <span key={k} className="inline-flex items-center gap-1">
            <span
              className="w-2 h-2 rotate-45"
              style={{ backgroundColor: RESOURCE_META[k].color }}
            />
            {RESOURCE_META[k].short}
          </span>
        ))}
      </div>
    );
  }

  if (baseMode === "sprawl") {
    return (
      <div className="pointer-events-auto tactical-panel rounded-md px-2.5 py-1.5 flex items-center gap-2 text-[10px] font-mono text-slate-300">
        <span>Rural</span>
        <div
          className="w-24 h-2 rounded-sm"
          style={{
            background:
              "linear-gradient(90deg, #121822 0%, #6e522d 45%, #f8c670 100%)",
          }}
        />
        <span>Megasprawl</span>
      </div>
    );
  }

  if (baseMode === "factions") {
    return (
      <div className="pointer-events-auto tactical-panel rounded-md px-2.5 py-1.5 flex items-center gap-2 text-[10px] font-mono text-slate-400">
        <span>{world.factions.list.length} Polities</span>
        <span className="text-slate-600">·</span>
        <span>Dashed = Border</span>
      </div>
    );
  }

  return world.networks.seawalls.length ? (
    <span className="tactical-panel rounded-md px-2 py-1 text-[10px] text-[#6ad4e6]">
      ━ Seawall
    </span>
  ) : null;
};
