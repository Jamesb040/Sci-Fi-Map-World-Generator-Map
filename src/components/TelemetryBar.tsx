import React from 'react';
import { Maximize2, Minus, Plus } from 'lucide-react';
import { BIOME_CATALOG, HAZARD_COLORS, RESOURCE_META } from '../engine/catalogs';
import {
  BaseLayerMode,
  HAZARD_LABELS,
  HazardTypeCode,
  ResourceType,
  WorldState,
} from '../engine/types';

interface TelemetryBarProps {
  world: WorldState;
  hoveredCellId: number;
  baseMode: BaseLayerMode;
  zoom: number;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onFit: () => void;
}

function formatLatLon(lat: number, lon: number): string {
  const ns = lat >= 0 ? 'N' : 'S';
  const ew = lon >= 0 ? 'E' : 'W';
  return `${Math.abs(lat).toFixed(1)}°${ns} ${Math.abs(lon).toFixed(1)}°${ew}`;
}

export const TelemetryBar: React.FC<TelemetryBarProps> = ({
  world,
  hoveredCellId,
  baseMode,
  zoom,
  onZoomIn,
  onZoomOut,
  onFit,
}) => {
  const hasCell = hoveredCellId >= 0 && hoveredCellId < world.mesh.cellCount;

  let cellReadout: React.ReactNode = (
    <span className="text-[#6b7d93]">
      Drag to pan · Scroll to zoom · Click any settlement to inspect &amp; export City Context JSON
    </span>
  );

  if (hasCell) {
    const c = hoveredCellId;
    const lat = world.mesh.lat[c];
    const lon = world.mesh.lon[c];
    const elev = Math.round(world.geophysics.elevation[c]);
    const temp = world.environment.temperatureC[c];
    const biome = BIOME_CATALOG[world.environment.biomeId[c]]?.name ?? 'Unknown';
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
        <span className="text-[#8b9bb0]">
          #{String(c).padStart(5, '0')}
        </span>
        <span className="text-slate-600">|</span>
        <span className={elev < 0 && isProtected ? 'text-[#6ad4e6]' : 'text-[#cbd5e1]'}>
          {elev >= 0 ? `+${elev.toLocaleString()}m` : `${elev.toLocaleString()}m`}
          {isProtected && elev < 0 ? ' [POLDER]' : isFlooded ? ' [FLOODED]' : ''}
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
  if (baseMode === 'elevation') {
    return (
      <div className="pointer-events-auto tactical-panel rounded-md px-2.5 py-1.5 flex items-center gap-2 text-[10px] font-mono text-slate-300">
        <span>-6km</span>
        <div
          className="w-28 h-2 rounded-sm"
          style={{
            background:
              'linear-gradient(90deg, #08162a 0%, #245c80 35%, #4a7a56 42%, #a8a26c 58%, #a87e56 72%, #8e8c8e 86%, #e0e6ec 100%)',
          }}
        />
        <span>+7km</span>
      </div>
    );
  }

  if (baseMode === 'hazards') {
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
              {HAZARD_LABELS[code].split(' ')[0]}
            </span>
          );
        })}
      </div>
    );
  }

  if (baseMode === 'resources') {
    const keys: ResourceType[] = ['rare_earths', 'geothermal', 'water_ice', 'solar', 'helium3'];
    return (
      <div className="pointer-events-auto tactical-panel rounded-md px-2.5 py-1.5 flex items-center gap-2.5 text-[10px] font-mono text-slate-300">
        {keys.map((k) => (
          <span key={k} className="inline-flex items-center gap-1">
            <span className="w-2 h-2 rotate-45" style={{ backgroundColor: RESOURCE_META[k].color }} />
            {RESOURCE_META[k].short}
          </span>
        ))}
      </div>
    );
  }

  if (baseMode === 'sprawl') {
    return (
      <div className="pointer-events-auto tactical-panel rounded-md px-2.5 py-1.5 flex items-center gap-2 text-[10px] font-mono text-slate-300">
        <span>Rural</span>
        <div
          className="w-24 h-2 rounded-sm"
          style={{
            background: 'linear-gradient(90deg, #121822 0%, #6e522d 45%, #f8c670 100%)',
          }}
        />
        <span>Megasprawl</span>
      </div>
    );
  }

  if (baseMode === 'factions') {
    return (
      <div className="pointer-events-auto tactical-panel rounded-md px-2.5 py-1.5 flex items-center gap-2 text-[10px] font-mono text-slate-400">
        <span>{world.factions.list.length} Polities</span>
        <span className="text-slate-600">·</span>
        <span>Dashed = Border</span>
      </div>
    );
  }

  // Biomes compact key for transit/seawall cues
  return (
    <div className="pointer-events-auto tactical-panel rounded-md px-2.5 py-1.5 flex items-center gap-3 text-[10px] font-mono text-slate-400">
      <span className="inline-flex items-center gap-1">
        <span className="w-3 h-[2px] bg-[#e8e0cc]" /> Maglev
      </span>
      <span className="inline-flex items-center gap-1">
        <span className="w-3 h-0 border-t border-dashed border-[#82c0de]" /> Sea
      </span>
      <span className="inline-flex items-center gap-1">
        <span className="w-3 h-0 border-t border-dashed border-[#ebc06e]" /> Sub-Orb
      </span>
      {world.networks.seawalls.length > 0 && (
        <span className="inline-flex items-center gap-1 text-[#6ad4e6]">
          <span className="w-3 h-[2.5px] bg-[#6ad4e6]" /> Seawall
        </span>
      )}
    </div>
  );
};
