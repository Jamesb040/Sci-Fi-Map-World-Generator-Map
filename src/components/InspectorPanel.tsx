import { EntityFields, EditorProps } from "./Editor";
import { deleteRoute } from "../engine/editor/commands";
import React, { useMemo, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronUp,
  Compass,
  Copy,
  Download,
  MapPin,
  ShieldAlert,
  X,
} from "lucide-react";
import {
  BIOME_CATALOG,
  RESOURCE_META,
  SETTLEMENT_TIER_META,
} from "../engine/catalogs";
import { buildCityContextExport } from "../engine/io/cityContext";
import { downloadTextFile, slugify } from "../engine/io/serializer";
import {
  ATMOSPHERE_LABELS,
  AtmosphereStatusCode,
  CardinalDir,
  CityContextExport,
  HAZARD_LABELS,
  HazardTypeCode,
  ResourceType,
  WorldState,
} from "../engine/types";

interface InspectorPanelProps extends EditorProps {
  focus?: () => void;
  world: WorldState;
  selectedCellId: number;
  selectedSettlementId: number | null;
  onClose: () => void;
  onJumpToSettlement: (settlementId: number) => void;
}

function formatPop(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

export const InspectorPanel: React.FC<InspectorPanelProps> = ({
  world,
  commit,
  focus,
  selectedCellId,
  selectedSettlementId,
  onClose,
  onJumpToSettlement,
}) => {
  const [showJson, setShowJson] = useState(false);
  const [copied, setCopied] = useState(false);

  const cityContext = useMemo<CityContextExport | null>(() => {
    if (selectedSettlementId === null) return null;
    return buildCityContextExport(world, selectedSettlementId);
  }, [world, selectedSettlementId]);

  if (selectedCellId < 0 && selectedSettlementId === null) return null;

  const handleExport = () => {
    if (!cityContext) return;
    const filename = `city_context_${slugify(cityContext.settlement.name)}.json`;
    downloadTextFile(JSON.stringify(cityContext, null, 2), filename);
  };

  const handleCopy = async () => {
    if (!cityContext) return;
    await navigator.clipboard.writeText(JSON.stringify(cityContext, null, 2));
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  if (cityContext) {
    const {
      settlement: s,
      faction,
      location,
      geography: geo,
      environment: env,
      resources: res,
      bearings,
      cardinalNeighbors,
    } = cityContext;
    const tierMeta = SETTLEMENT_TIER_META[s.tier];

    return (
      <aside className="fixed top-[104px] 2xl:top-14 right-3 bottom-[84px] z-[25] w-[348px] max-w-[calc(100vw-24px)] tactical-panel rounded-lg flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-3.5 py-3 border-b border-slate-700/40 bg-slate-900/50 flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-[10px] font-mono uppercase tracking-wider">
              <span
                className="px-1.5 py-0.5 rounded-xs font-semibold"
                style={{
                  backgroundColor: `${tierMeta.color}22`,
                  color: tierMeta.color,
                }}
              >
                {s.tier}
              </span>
              {s.isManual && <span className="text-[#7dd6e6]">Manual</span>}
              {s.isFlooded && <span className="text-amber-300">Flooded</span>}
              {s.isCapital && (
                <span className="px-1.5 py-0.5 rounded-xs bg-amber-500/20 text-amber-300">
                  Capital
                </span>
              )}
            </div>
            <h2 className="text-[15px] font-semibold text-white mt-1 truncate">
              {s.name}
            </h2>
            <div className="flex items-center gap-1.5 text-[11px] text-slate-400 mt-0.5">
              {faction ? (
                <>
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: faction.color }}
                  />
                  <span className="truncate">{faction.name}</span>
                  <span className="text-slate-600">·</span>
                  <span className="text-slate-500 shrink-0">
                    {faction.archetype.split(" ")[0]}
                  </span>
                </>
              ) : (
                <span>Unclaimed Sector</span>
              )}
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1 rounded text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer shrink-0"
            title="Close inspector"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto tactical-scroll p-3.5 space-y-3.5 text-xs">
          {focus && (
            <button className="scope-btn w-full" onClick={focus}>
              Focus Continent (High-Res)
            </button>
          )}
          <EntityFields
            key={s.id}
            world={world}
            commit={commit}
            cell={location.cellId}
            city={s.id}
          />
          {/* Seawall / Below Sea-Level Alert */}
          {geo.isSeawallProtected && (
            <div className="rounded-md bg-[#56b4c9]/12 border border-[#56b4c9]/45 px-2.5 py-2 flex items-start gap-2">
              <ShieldAlert className="w-4 h-4 text-[#6ad4e6] shrink-0 mt-0.5" />
              <div className="text-[11px] leading-snug">
                <div className="font-semibold text-[#b8eef6]">
                  {geo.isBelowSeaLevel
                    ? "Below Sea Level · Mega-Seawall Active"
                    : "Coastal Surge Defense · Seawall Active"}
                </div>
                <div className="text-slate-300 font-mono text-[10px] mt-0.5">
                  ΔSea {geo.seaLevelDeltaM >= 0 ? "+" : ""}
                  {geo.seaLevelDeltaM}m · Wall {geo.seawallHeightM}m tall ·{" "}
                  {geo.seawallLengthKm} km
                </div>
              </div>
            </div>
          )}

          {/* Core Metrics */}
          <div className="grid grid-cols-3 gap-1.5 font-mono">
            <Metric label="Population" value={formatPop(s.population)} />
            <Metric label="Tech Level" value={`TL-${s.techLevel}`} />
            <Metric
              label="Elevation"
              value={`${geo.elevationM >= 0 ? "+" : ""}${Math.round(geo.elevationM)}m`}
              accent={geo.isBelowSeaLevel ? "#6ad4e6" : undefined}
            />
            <Metric label="Temp" value={`${env.temperatureC.toFixed(1)}°C`} />
            <Metric
              label="Habitability"
              value={`${Math.round(env.habitability * 100)}%`}
            />
            <Metric
              label="Launch Eff."
              value={`${Math.round(res.orbitalLaunchScore * 100)}%`}
            />
          </div>

          {/* Identity & Environment */}
          <div className="space-y-1 text-[11px] border-t border-slate-800/80 pt-2.5">
            <InfoRow
              label="Coordinates"
              value={`${Math.abs(location.lat).toFixed(2)}°${location.lat >= 0 ? "N" : "S"}, ${Math.abs(location.lon).toFixed(2)}°${location.lon >= 0 ? "E" : "W"}`}
              mono
            />
            <InfoRow label="Landmass" value={location.landmassName} />
            <InfoRow label="Biome" value={env.biomeName} />
            <InfoRow label="Atmosphere" value={env.atmosphereStatus} />
            <InfoRow
              label="Hazard"
              value={
                env.hazardIntensity > 0.05
                  ? `${env.hazardType} (${Math.round(env.hazardIntensity * 100)}%)`
                  : "Nominal"
              }
              warn={env.hazardIntensity > 0.45}
            />
            <InfoRow label="Economy" value={s.primaryEconomy} />
            {s.megaregion && (
              <InfoRow label="Megaregion" value={s.megaregion.name} accent />
            )}
          </div>

          {/* Tags */}
          {s.tags.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {s.tags.map((tag) => (
                <span
                  key={tag}
                  className="px-1.5 py-0.5 rounded-xs font-mono text-[10px] bg-slate-800/80 border border-slate-700/60 text-slate-300"
                >
                  {tag}
                </span>
              ))}
            </div>
          )}

          {/* Directional Bearing Compass Rose */}
          <div className="border-t border-slate-800/80 pt-3">
            <div className="flex items-center justify-between mb-2">
              <span className="inline-flex items-center gap-1.5 text-[10px] font-mono uppercase tracking-wider text-slate-400">
                <Compass className="w-3.5 h-3.5 text-[#56b4c9]" />
                Directional Bearings (0°–360°)
              </span>
            </div>
            <div className="flex items-center gap-3">
              <BearingCompass bearings={bearings} />
              <div className="flex-1 space-y-1 font-mono text-[10px]">
                {bearings.nearestCoastline && (
                  <BearingItem
                    color="#58b4d1"
                    label={`Coast (${bearings.nearestCoastline.kind})`}
                    deg={bearings.nearestCoastline.bearingDeg}
                    sub={`${bearings.nearestCoastline.distanceKm} km`}
                  />
                )}
                {bearings.highestTerrainGradient && (
                  <BearingItem
                    color="#b8a890"
                    label="Uphill Grad"
                    deg={bearings.highestTerrainGradient.bearingDeg}
                    sub={`+${Math.max(0, bearings.highestTerrainGradient.elevationDeltaM)}m`}
                  />
                )}
                {bearings.riverOutgoing && (
                  <BearingItem
                    color="#4ea8d8"
                    label="River Out"
                    deg={bearings.riverOutgoing.bearingDeg}
                    sub={`flux ${bearings.riverOutgoing.flux}`}
                  />
                )}
                {bearings.riversIncoming.slice(0, 2).map((rv, idx) => (
                  <BearingItem
                    key={idx}
                    color="#7cc4e8"
                    label="River In"
                    deg={rv.bearingDeg}
                    sub={`flux ${rv.flux}`}
                  />
                ))}
                <div className="text-wrap text-[9px] text-slate-500 pt-0.5">
                  {bearings.transitConnections.length} transit vector(s) plotted
                  {(() => {
                    const cut = world.networks.routes.filter(
                      (r) =>
                        r.disrupted &&
                        (r.fromSettlementId === s.id ||
                          r.toSettlementId === s.id),
                    ).length;
                    return cut ? (
                      <span className="text-[#efba83]"> · {cut} severed</span>
                    ) : null;
                  })()}
                </div>
              </div>
            </div>
          </div>

          {/* Connected Transit Lines */}
          {bearings.transitConnections.length > 0 && (
            <div className="border-t border-slate-800/80 pt-2.5 space-y-1">
              <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400 mb-1">
                Transit Connections ({bearings.transitConnections.length})
              </div>
              {bearings.transitConnections.map((tc) => (
                <div className="flex items-center gap-1" key={tc.routeId}>
                  <button
                    onClick={() =>
                      onJumpToSettlement(tc.destinationSettlementId)
                    }
                    className="min-w-0 flex-1 flex items-center justify-between gap-2 px-2 py-1 rounded bg-slate-900/50 hover:bg-slate-800/80 border border-slate-800 text-[11px] transition-colors cursor-pointer"
                  >
                    <span className="inline-flex items-center gap-1.5 truncate">
                      <span
                        className="w-1.5 h-1.5 rounded-full shrink-0"
                        style={{ backgroundColor: tc.color }}
                      />
                      <span className="truncate text-left" title={tc.routeName}>
                        <span className="block truncate text-slate-200">
                          {tc.destinationName}
                        </span>
                        <span className="block truncate text-[10px] text-slate-400">
                          {tc.isManual ? "Manual · " : ""}
                          {tc.techName}
                        </span>
                      </span>
                    </span>
                    <span className="font-mono text-[10px] text-slate-400 shrink-0">
                      {tc.bearingDeg === null
                        ? "Jump"
                        : `${tc.bearingDeg.toFixed(0)}°`}{" "}
                      · {tc.distanceKm.toLocaleString()}km
                    </span>
                  </button>
                  <button
                    title={`Delete route ${tc.routeName}`}
                    className="px-1.5 py-2 text-slate-400 hover:text-rose-300 cursor-pointer"
                    onClick={() => commit(deleteRoute(world, tc.routeId))}
                  >
                    <X size={14} />
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Cardinal Neighbor 3x3 Matrix */}
          <div className="border-t border-slate-800/80 pt-2.5">
            <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400 mb-1.5">
              Cardinal Neighbor Context
            </div>
            <div className="grid grid-cols-3 gap-1 font-mono text-[9px]">
              {(
                [
                  "NW",
                  "N",
                  "NE",
                  "W",
                  null,
                  "E",
                  "SW",
                  "S",
                  "SE",
                ] as Array<CardinalDir | null>
              ).map((dir, i) => {
                if (!dir) {
                  return (
                    <div
                      key={i}
                      className="rounded bg-[#56b4c9]/15 border border-[#56b4c9]/40 p-1.5 flex flex-col items-center justify-center text-[#b8eef6]"
                    >
                      <MapPin className="w-3 h-3" />
                      <span className="mt-0.5 font-semibold">CORE</span>
                    </div>
                  );
                }
                const nb = cardinalNeighbors[dir];
                return (
                  <div
                    key={dir}
                    className="rounded bg-slate-900/60 border border-slate-800 p-1.5 leading-tight"
                    title={
                      nb ? `${nb.biomeName} · ${nb.landUse}` : "No neighbor"
                    }
                  >
                    <div className="flex justify-between text-slate-400">
                      <span className="font-semibold text-slate-200">
                        {dir}
                      </span>
                      <span>
                        {nb
                          ? `${nb.elevationM >= 0 ? "+" : ""}${nb.elevationM}m`
                          : "—"}
                      </span>
                    </div>
                    <div className="text-slate-400 truncate mt-0.5">
                      {nb
                        ? nb.isWater
                          ? nb.waterKind
                          : nb.landUse.replace(/_/g, " ")
                        : "edge"}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Inline JSON Preview Toggle */}
          <div className="border-t border-slate-800/80 pt-2">
            <button
              onClick={() => setShowJson((v) => !v)}
              className="w-full flex items-center justify-between text-[11px] font-mono text-slate-400 hover:text-slate-200 cursor-pointer py-1"
            >
              <span>Preview City Context JSON</span>
              {showJson ? (
                <ChevronUp className="w-3.5 h-3.5" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
            </button>
            {showJson && (
              <pre className="mt-1.5 max-h-52 overflow-auto tactical-scroll rounded bg-slate-950/90 border border-slate-800 p-2 font-mono text-[9.5px] leading-relaxed text-slate-300 select-text">
                {JSON.stringify(cityContext, null, 2)}
              </pre>
            )}
          </div>
        </div>

        {/* Export Footer */}
        <div className="p-3 border-t border-slate-700/40 bg-slate-900/50 flex gap-1.5">
          <button
            onClick={handleExport}
            className="flex-1 flex items-center justify-center gap-1.5 py-2 rounded-md bg-[#56b4c9] hover:bg-[#6bc4d8] text-[#061018] font-semibold text-xs transition-colors cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Export City Context JSON
          </button>
          <button
            onClick={handleCopy}
            className="px-2.5 rounded-md bg-slate-800 border border-slate-600/60 text-slate-200 hover:bg-slate-700 transition-colors cursor-pointer"
            title="Copy JSON to clipboard"
          >
            {copied ? (
              <Check className="w-3.5 h-3.5 text-emerald-400" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
          </button>
        </div>
      </aside>
    );
  }

  // Raw Cell Inspector (when clicking terrain without a settlement)
  const c = selectedCellId;
  const biome = BIOME_CATALOG[world.environment.biomeId[c]];
  const fid = world.factions.cellFaction[c];
  const faction = fid >= 0 ? world.factions.list[fid] : null;
  const lm = world.mesh.landmasses[world.mesh.landmassId[c]];
  const elev = world.geophysics.elevation[c];
  const hType = world.environment.hazardType[c] as HazardTypeCode;
  const hInt = world.environment.hazardIntensity[c];
  const atmo =
    ATMOSPHERE_LABELS[
      world.environment.atmosphereStatus[c] as AtmosphereStatusCode
    ];

  const resList: Array<{ key: ResourceType; val: number }> = [
    { key: "water_ice", val: world.resources.waterIce[c] },
    { key: "rare_earths", val: world.resources.rareEarths[c] },
    { key: "geothermal", val: world.resources.geothermal[c] },
    { key: "solar", val: world.resources.solarYield[c] },
    { key: "helium3", val: world.resources.helium3[c] },
  ];

  return (
    <aside className="fixed top-[104px] 2xl:top-14 right-3 z-[25] w-[308px] tactical-panel rounded-lg max-h-[calc(100dvh-172px)] overflow-auto tactical-scroll">
      <div className="px-3.5 py-2.5 border-b border-slate-700/40 bg-slate-900/50 flex items-center justify-between">
        <div>
          <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400">
            Voronoi Cell #{String(c).padStart(5, "0")}
          </div>
          <div className="text-sm font-semibold text-white">
            {biome?.name ?? "Unknown"}
          </div>
        </div>
        <button
          onClick={onClose}
          className="p-1 rounded text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
      <div className="p-3.5 space-y-3 text-[11px]">
        {focus && (
          <button className="scope-btn w-full" onClick={focus}>
            Focus Continent (High-Res)
          </button>
        )}
        <EntityFields key={c} world={world} commit={commit} cell={c} />
        <div className="grid grid-cols-3 gap-1.5 font-mono">
          <Metric
            label="Elev"
            value={`${elev >= 0 ? "+" : ""}${Math.round(elev)}m`}
          />
          <Metric
            label="Temp"
            value={`${world.environment.temperatureC[c].toFixed(1)}°C`}
          />
          <Metric
            label="Launch"
            value={`${Math.round(world.resources.orbitalLaunchScore[c] * 100)}%`}
          />
        </div>
        <div className="space-y-1">
          <InfoRow
            label="Lat / Lon"
            value={`${Math.abs(world.mesh.lat[c]).toFixed(2)}°${world.mesh.lat[c] >= 0 ? "N" : "S"}, ${Math.abs(world.mesh.lon[c]).toFixed(2)}°${world.mesh.lon[c] >= 0 ? "E" : "W"}`}
            mono
          />
          <InfoRow label="Region" value={lm?.name ?? "—"} />
          <InfoRow
            label="Polity"
            value={faction ? faction.name : "Unclaimed"}
          />
          <InfoRow label="Atmosphere" value={atmo} />
          <InfoRow
            label="Moisture"
            value={`${Math.round(world.environment.moisture[c] * 100)}%`}
            mono
          />
          <InfoRow
            label="Slope"
            value={`${Math.round(world.geophysics.slope[c] * 100)}%`}
            mono
          />
          {world.geophysics.rivers
            .filter((r) => r.cellPath.includes(c))
            .map((r) => (
              <InfoRow key={r.id} label="Watercourse" value={r.name} />
            ))}
          <InfoRow
            label="River Flux"
            value={world.geophysics.riverFlux[c].toFixed(1)}
            mono
          />
          <InfoRow
            label="Hazard"
            value={
              hType !== 0
                ? `${HAZARD_LABELS[hType]} (${Math.round(hInt * 100)}%)`
                : "None"
            }
            warn={hInt > 0.45}
          />
        </div>
        <div className="border-t border-slate-800/80 pt-2.5 space-y-1.5">
          <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400">
            Resource Yields
          </div>
          {resList.map(({ key, val }) => (
            <div
              key={key}
              className="flex items-center gap-2 font-mono text-[10px]"
            >
              <span className="w-8 text-slate-400">
                {RESOURCE_META[key].short}
              </span>
              <div className="flex-1 h-1.5 rounded-full bg-slate-800 overflow-hidden">
                <div
                  className="h-full rounded-full"
                  style={{
                    width: `${Math.round(val * 100)}%`,
                    backgroundColor: RESOURCE_META[key].color,
                  }}
                />
              </div>
              <span className="w-8 text-right text-slate-300">
                {Math.round(val * 100)}%
              </span>
            </div>
          ))}
        </div>
      </div>
    </aside>
  );
};

const BearingCompass: React.FC<{ bearings: CityContextExport["bearings"] }> = ({
  bearings,
}) => {
  const size = 104;
  const cx = size / 2;
  const cy = size / 2;
  const r = 38;

  const pt = (deg: number, len: number): [number, number] => {
    const rad = ((deg - 90) * Math.PI) / 180;
    return [cx + Math.cos(rad) * len, cy + Math.sin(rad) * len];
  };

  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      className="shrink-0"
    >
      <circle
        cx={cx}
        cy={cy}
        r={r + 6}
        fill="rgba(6,10,16,0.75)"
        stroke="rgba(148,163,184,0.2)"
      />
      <circle
        cx={cx}
        cy={cy}
        r={r}
        fill="none"
        stroke="rgba(148,163,184,0.18)"
        strokeDasharray="2 3"
      />
      <circle
        cx={cx}
        cy={cy}
        r={r * 0.52}
        fill="none"
        stroke="rgba(148,163,184,0.12)"
      />
      <line
        x1={cx}
        y1={cy - r}
        x2={cx}
        y2={cy + r}
        stroke="rgba(148,163,184,0.14)"
      />
      <line
        x1={cx - r}
        y1={cy}
        x2={cx + r}
        y2={cy}
        stroke="rgba(148,163,184,0.14)"
      />

      {/* Cardinal labels */}
      <text
        x={cx}
        y={10}
        textAnchor="middle"
        fill="#94a3b8"
        fontSize="8"
        fontFamily="JetBrains Mono"
      >
        N
      </text>
      <text
        x={size - 5}
        y={cy + 3}
        textAnchor="middle"
        fill="#64748b"
        fontSize="7.5"
        fontFamily="JetBrains Mono"
      >
        E
      </text>
      <text
        x={cx}
        y={size - 3}
        textAnchor="middle"
        fill="#64748b"
        fontSize="7.5"
        fontFamily="JetBrains Mono"
      >
        S
      </text>
      <text
        x={5}
        y={cy + 3}
        textAnchor="middle"
        fill="#64748b"
        fontSize="7.5"
        fontFamily="JetBrains Mono"
      >
        W
      </text>

      {/* Transit vectors */}
      {bearings.transitConnections.map((tc) => {
        if (tc.bearingDeg === null) return null;
        const [x, y] = pt(tc.bearingDeg, r - 2);
        const col = tc.color;
        return (
          <g key={tc.routeId}>
            <line
              x1={cx}
              y1={cy}
              x2={x}
              y2={y}
              stroke={col}
              strokeWidth={1.3}
              strokeDasharray={
                tc.physicsMode === "surface_path" ? undefined : "2.5 2"
              }
              opacity={0.85}
            />
            <circle cx={x} cy={y} r={2.2} fill={col} />
          </g>
        );
      })}

      {/* Uphill gradient */}
      {bearings.highestTerrainGradient &&
        (() => {
          const [x, y] = pt(
            bearings.highestTerrainGradient.bearingDeg,
            r * 0.72,
          );
          return (
            <line
              x1={cx}
              y1={cy}
              x2={x}
              y2={y}
              stroke="#b8a890"
              strokeWidth={1.5}
              opacity={0.8}
            />
          );
        })()}

      {/* River outgoing */}
      {bearings.riverOutgoing &&
        (() => {
          const [x, y] = pt(bearings.riverOutgoing.bearingDeg, r * 0.85);
          return (
            <line
              x1={cx}
              y1={cy}
              x2={x}
              y2={y}
              stroke="#4ea8d8"
              strokeWidth={1.8}
            />
          );
        })()}

      {/* Nearest coastline */}
      {bearings.nearestCoastline &&
        (() => {
          const [x, y] = pt(bearings.nearestCoastline.bearingDeg, r);
          return (
            <g>
              <line
                x1={cx}
                y1={cy}
                x2={x}
                y2={y}
                stroke="#58b4d1"
                strokeWidth={2}
              />
              <circle
                cx={x}
                cy={y}
                r={3}
                fill="#060a0f"
                stroke="#58b4d1"
                strokeWidth={1.6}
              />
            </g>
          );
        })()}

      <circle cx={cx} cy={cy} r={2.8} fill="#56b4c9" />
    </svg>
  );
};

const BearingItem: React.FC<{
  color: string;
  label: string;
  deg: number;
  sub: string;
}> = ({ color, label, deg, sub }) => (
  <div className="flex items-center justify-between gap-1">
    <span className="inline-flex items-center gap-1.5 text-slate-300 truncate">
      <span className="w-2 h-0.5 shrink-0" style={{ backgroundColor: color }} />
      {label}
    </span>
    <span className="text-slate-200 shrink-0">
      {deg.toFixed(0).padStart(3, "0")}°{" "}
      <span className="text-slate-500">{sub}</span>
    </span>
  </div>
);

const Metric: React.FC<{ label: string; value: string; accent?: string }> = ({
  label,
  value,
  accent,
}) => (
  <div className="rounded bg-slate-900/55 border border-slate-800 px-2 py-1.5">
    <div className="text-[9px] uppercase tracking-wider text-slate-500">
      {label}
    </div>
    <div
      className="text-[11px] font-semibold mt-0.5 truncate"
      style={{ color: accent ?? "#e6edf3" }}
    >
      {value}
    </div>
  </div>
);

const InfoRow: React.FC<{
  label: string;
  value: string;
  mono?: boolean;
  warn?: boolean;
  accent?: boolean;
}> = ({ label, value, mono, warn, accent }) => (
  <div className="flex items-baseline justify-between gap-3">
    <span className="text-slate-500 shrink-0">{label}</span>
    <span
      className={`text-right truncate ${mono ? "font-mono text-[10.5px]" : ""} ${
        warn ? "text-[#e5a95c]" : accent ? "text-[#f2cf84]" : "text-slate-200"
      }`}
    >
      {value}
    </span>
  </div>
);
