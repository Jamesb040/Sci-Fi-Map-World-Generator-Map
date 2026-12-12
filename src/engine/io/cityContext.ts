import { cityById } from "../types";
import { BIOME_CATALOG } from "../catalogs";
import { angleDiffDeg, bearingDeg, worldUnitsToKm } from "../math/geometry";
import { findSharedEdge } from "../sim/mesh";
import {
  ATMOSPHERE_LABELS,
  AtmosphereStatusCode,
  CardinalDir,
  CITY_CONTEXT_SCHEMA_VERSION,
  CityContextExport,
  CoastalBearing,
  HAZARD_LABELS,
  HazardTypeCode,
  NeighborCellSummary,
  WorldState,
} from "../types";

const CARDINAL_ANGLES: Record<CardinalDir, number> = {
  N: 0,
  NE: 45,
  E: 90,
  SE: 135,
  S: 180,
  SW: 225,
  W: 270,
  NW: 315,
};

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function inferLandUse(world: WorldState, cellId: number): string {
  const {
    geophysics: geo,
    settlements,
    environment: env,
    resources: res,
  } = world;
  if (geo.isWater[cellId] === 1)
    return geo.isFlooded[cellId] ? "inundated_coast" : "open_water";
  if (geo.isWater[cellId] === 2) return "inland_basin";
  if (settlements.cellSettlement[cellId] !== -1) return "settlement_core";
  if (settlements.cellUrbanDensity[cellId] >= 0.6) return "dense_urban_sprawl";
  if (settlements.cellUrbanDensity[cellId] >= 0.3) return "suburban_corridor";
  if (geo.isSeawallProtected[cellId]) return "protected_polder";
  if (env.hazardIntensity[cellId] >= 0.5) return "hazard_exclusion";
  if (res.rareEarths[cellId] >= 0.7 || res.helium3[cellId] >= 0.65)
    return "extractive_reserve";
  if (res.solarYield[cellId] >= 0.78) return "solar_field_potential";
  if (env.habitability[cellId] >= 0.62) return "arable_habitable";
  return "wilderness_frontier";
}

function summarizeNeighbor(
  world: WorldState,
  originCell: number,
  nbCell: number,
): NeighborCellSummary {
  const {
    mesh,
    geophysics: geo,
    environment: env,
    settlements,
    factions,
    meta,
  } = world;
  const ox = mesh.centroids[originCell * 2];
  const oy = mesh.centroids[originCell * 2 + 1];
  const nx = mesh.centroids[nbCell * 2];
  const ny = mesh.centroids[nbCell * 2 + 1];
  const w = geo.isWater[nbCell];
  const bId = env.biomeId[nbCell];

  return {
    cellId: nbCell,
    bearingDeg: Math.round(bearingDeg(ox, oy, nx, ny) * 10) / 10,
    distanceKm:
      Math.round(
        worldUnitsToKm(
          nx - ox,
          ny - oy,
          mesh.projectionWidth,
          mesh.lat[originCell],
          meta.planetRadiusKm,
        ) * 10,
      ) / 10,
    elevationM: Math.round(geo.elevation[nbCell]),
    baseElevationM: Math.round(geo.baseElevation[nbCell]),
    isWater: w !== 0,
    waterKind: w === 1 ? "ocean" : w === 2 ? "lake" : "land",
    isSeawallProtected: Boolean(geo.isSeawallProtected[nbCell]),
    biomeId: bId,
    biomeName: BIOME_CATALOG[bId]?.name ?? "Unknown",
    landUse: inferLandUse(world, nbCell),
    hazardType:
      HAZARD_LABELS[env.hazardType[nbCell] as HazardTypeCode] ?? "None",
    hazardIntensity: round2(env.hazardIntensity[nbCell]),
    urbanDensity: round2(settlements.cellUrbanDensity[nbCell]),
    riverFlux: Math.round(geo.riverFlux[nbCell] * 10) / 10,
    factionId: factions.cellFaction[nbCell],
  };
}

/**
 * Stage 2 coastal accuracy: Voronoi cells at 10k resolution are ~200 km wide, so a
 * centroid-to-centroid distance badly overstates a shoreline's position. We locate the
 * exact shared coastal Voronoi edge and:
 *  - report the bearing toward that shared edge's midpoint (`coastlineBearingDeg`);
 *  - report `distanceToShoreEdgeKm` = 0 for any coastal settlement;
 *  - keep the neighbour centroid distance separately for diagnostics.
 */
function findNearestCoastline(
  world: WorldState,
  originCell: number,
): CoastalBearing | null {
  const { mesh, geophysics: geo, meta } = world;
  const originIsLiquid = geo.isWater[originCell] !== 0;
  const ox = mesh.centroids[originCell * 2];
  const oy = mesh.centroids[originCell * 2 + 1];

  const cameFrom = new Int32Array(mesh.cellCount).fill(-1);
  const visited = new Uint8Array(mesh.cellCount);
  visited[originCell] = 1;
  const queue: number[] = [originCell];
  let head = 0;
  const maxVisit = 4000;

  const isTarget = (cell: number): boolean =>
    originIsLiquid ? geo.isWater[cell] === 0 : geo.isWater[cell] !== 0;

  let hit = -1;
  while (head < queue.length && head < maxVisit && hit === -1) {
    const c = queue[head++];
    const nbrs = mesh.neighbors[c];
    for (let i = 0; i < nbrs.length; i++) {
      const nb = nbrs[i];
      if (visited[nb]) continue;
      visited[nb] = 1;
      cameFrom[nb] = c;
      if (isTarget(nb)) {
        hit = nb;
        break;
      }
      queue.push(nb);
    }
  }
  if (hit === -1) return null;

  // Previous cell on the path is the shoreline (liquid side or land side of the shared edge)
  const shoreCell = cameFrom[hit] !== -1 ? cameFrom[hit] : originCell;
  const edge = findSharedEdge(mesh, shoreCell, hit);

  let midX: number;
  let midY: number;
  if (edge) {
    midX = (edge[0] + edge[2]) * 0.5;
    midY = (edge[1] + edge[3]) * 0.5;
  } else {
    midX = (mesh.centroids[shoreCell * 2] + mesh.centroids[hit * 2]) * 0.5;
    midY =
      (mesh.centroids[shoreCell * 2 + 1] + mesh.centroids[hit * 2 + 1]) * 0.5;
  }

  const coastlineBearingDeg =
    Math.round(bearingDeg(ox, oy, midX, midY) * 10) / 10;

  // Path distance from origin centroid to the shoreline centroid, plus half-edge offset to the shore edge
  let pathKm = 0;
  let cursor = shoreCell;
  const guard = 4096;
  let count = 0;
  while (cursor !== originCell && cursor !== -1 && count++ < guard) {
    const prev = cameFrom[cursor];
    if (prev === -1) break;
    const dx = mesh.centroids[cursor * 2] - mesh.centroids[prev * 2];
    const dy = mesh.centroids[cursor * 2 + 1] - mesh.centroids[prev * 2 + 1];
    pathKm += worldUnitsToKm(
      dx,
      dy,
      mesh.projectionWidth,
      mesh.lat[cursor],
      meta.planetRadiusKm,
    );
    cursor = prev;
  }
  const centroidToEdge = worldUnitsToKm(
    midX - mesh.centroids[shoreCell * 2],
    midY - mesh.centroids[shoreCell * 2 + 1],
    mesh.projectionWidth,
    mesh.lat[shoreCell],
    meta.planetRadiusKm,
  );
  const originToEdge =
    shoreCell === originCell
      ? worldUnitsToKm(
          midX - ox,
          midY - oy,
          mesh.projectionWidth,
          mesh.lat[originCell],
          meta.planetRadiusKm,
        )
      : pathKm + centroidToEdge;

  const isCoastal =
    !originIsLiquid &&
    (mesh.isCoastal[originCell] === 1 || shoreCell === originCell);
  const shoreDistanceKm = isCoastal
    ? 0
    : Math.max(0, Math.round(originToEdge * 10) / 10);

  const neighborCentroidDistanceKm =
    Math.round(
      worldUnitsToKm(
        mesh.centroids[hit * 2] - ox,
        mesh.centroids[hit * 2 + 1] - oy,
        mesh.projectionWidth,
        mesh.lat[originCell],
        meta.planetRadiusKm,
      ) * 10,
    ) / 10;

  return {
    coastlineBearingDeg,
    bearingDeg: coastlineBearingDeg,
    distanceToShoreEdgeKm: shoreDistanceKm,
    neighborCentroidDistanceKm,
    distanceKm: shoreDistanceKm,
    targetCellId: hit,
    kind: originIsLiquid ? "land" : geo.isWater[hit] === 1 ? "ocean" : "lake",
    shoreEdgeMidpoint: {
      x: Math.round(midX * 10) / 10,
      y: Math.round(midY * 10) / 10,
    },
  };
}

export function buildCityContextExport(
  world: WorldState,
  settlementId: number,
): CityContextExport | null {
  const s = world.settlements.list.find((item) => item.id === settlementId);
  if (!s) return null;

  const {
    mesh,
    geophysics: geo,
    environment: env,
    resources: res,
    factions,
    settlements,
    networks,
    meta,
  } = world;
  const c = s.cellId;
  const ox = mesh.centroids[c * 2];
  const oy = mesh.centroids[c * 2 + 1];

  const faction =
    s.factionId >= 0 ? (factions.list[s.factionId] ?? null) : null;
  const lm = mesh.landmasses[mesh.landmassId[c]] ?? {
    name: "Uncharted",
    kind: geo.isWater[c] === 1 ? "ocean" : "island",
  };
  const biome = BIOME_CATALOG[env.biomeId[c]];

  // Seawall stats for this settlement
  let seawallHeightM = 0;
  let seawallLengthKm = 0;
  for (const sw of networks.seawalls) {
    if (sw.settlementId === s.id || sw.protectedCellId === c) {
      seawallLengthKm += sw.lengthKm;
      if (sw.heightM > seawallHeightM) seawallHeightM = sw.heightM;
    }
  }

  // Megaregion metadata
  const mr =
    s.megaregionId !== null
      ? (settlements.megaregions[s.megaregionId] ?? null)
      : null;

  // Immediate neighbor summaries
  const nbrIds = mesh.neighbors[c];
  const immediateNeighbors = nbrIds.map((nb) =>
    summarizeNeighbor(world, c, nb),
  );

  // Cardinal 8-sector assignment (pick closest-angle immediate neighbor; if > 40° gap, scan ring-2)
  const ring2 = new Set<number>(nbrIds);
  for (const nb of nbrIds) {
    for (const nb2 of mesh.neighbors[nb]) {
      if (nb2 !== c) ring2.add(nb2);
    }
  }
  const ring2Summaries = Array.from(ring2).map((nb) =>
    summarizeNeighbor(world, c, nb),
  );

  const cardinalNeighbors = {} as Record<
    CardinalDir,
    NeighborCellSummary | null
  >;
  (Object.keys(CARDINAL_ANGLES) as CardinalDir[]).forEach((dir) => {
    const targetAng = CARDINAL_ANGLES[dir];
    let best: NeighborCellSummary | null = null;
    let bestScore = Infinity;
    for (const sum of ring2Summaries) {
      const ad = angleDiffDeg(sum.bearingDeg, targetAng);
      if (ad > 38) continue;
      // Prefer immediate (closer) neighbors with tight angular alignment
      const score = ad + sum.distanceKm * 0.03;
      if (score < bestScore) {
        bestScore = score;
        best = sum;
      }
    }
    cardinalNeighbors[dir] = best;
  });

  // Highest uphill terrain gradient
  let highestGrad: CityContextExport["bearings"]["highestTerrainGradient"] =
    null;
  let bestDelta = -Infinity;
  for (const nb of nbrIds) {
    const delta = geo.elevation[nb] - geo.elevation[c];
    if (delta > bestDelta) {
      bestDelta = delta;
      const nx = mesh.centroids[nb * 2];
      const ny = mesh.centroids[nb * 2 + 1];
      highestGrad = {
        bearingDeg: Math.round(bearingDeg(ox, oy, nx, ny) * 10) / 10,
        elevationDeltaM: Math.round(delta),
        slope: round2(Math.abs(delta) / 2200),
        targetCellId: nb,
      };
    }
  }

  // Incoming & outgoing rivers
  const riversIncoming: CityContextExport["bearings"]["riversIncoming"] = [];
  const channels = new Set(geo.rivers.flatMap((r) => r.cellPath.slice(0, -1)));
  for (const nb of nbrIds) {
    if (geo.downhill[nb] === c && channels.has(nb)) {
      riversIncoming.push({
        bearingDeg:
          Math.round(
            bearingDeg(
              ox,
              oy,
              mesh.centroids[nb * 2],
              mesh.centroids[nb * 2 + 1],
            ) * 10,
          ) / 10,
        flux: Math.round(geo.riverFlux[nb] * 10) / 10,
        fromCellId: nb,
      });
    }
  }
  let riverOutgoing: CityContextExport["bearings"]["riverOutgoing"] = null;
  const dn = geo.downhill[c];
  if (dn !== -1 && channels.has(c)) {
    riverOutgoing = {
      bearingDeg:
        Math.round(
          bearingDeg(
            ox,
            oy,
            mesh.centroids[dn * 2],
            mesh.centroids[dn * 2 + 1],
          ) * 10,
        ) / 10,
      flux: Math.round(geo.riverFlux[c] * 10) / 10,
      toCellId: dn,
    };
  }

  // Connected transit bearings (use first 1-3 steps of path for accurate local approach azimuth)
  const transitConnections: CityContextExport["bearings"]["transitConnections"] =
    [];
  for (const rid of s.connectedRouteIds) {
    const route = networks.routes[rid];
    if (
      !route ||
      route.disrupted ||
      (route.fromSettlementId !== s.id && route.toSettlementId !== s.id)
    )
      continue;
    const tech = networks.transitTechs.find((t) => t.id === route.techId);
    if (!tech) continue;
    const isFrom = route.fromSettlementId === s.id;
    const otherId = isFrom ? route.toSettlementId : route.fromSettlementId;
    const other = cityById(settlements, otherId)!;
    if (!other) continue;

    let refCell = other.cellId;
    if (route.cellPath.length >= 2) {
      const lookAhead = Math.min(3, route.cellPath.length - 1);
      refCell = isFrom
        ? route.cellPath[lookAhead]
        : route.cellPath[route.cellPath.length - 1 - lookAhead];
    }
    const rx = mesh.centroids[refCell * 2];
    const ry = mesh.centroids[refCell * 2 + 1];

    transitConnections.push({
      isManual: route.isManual,
      routeId: route.id,
      routeName: route.name,
      techId: tech.id,
      techName: tech.name,
      physicsMode: tech.physicsMode,
      color: tech.color,
      bearingDeg:
        tech.physicsMode === "instant_link"
          ? null
          : Math.round(bearingDeg(ox, oy, rx, ry) * 10) / 10,
      distanceKm: route.distanceKm,
      destinationSettlementId: other.id,
      destinationName: other.name,
      destinationTier: other.tier,
    });
  }
  transitConnections.sort(
    (a, b) => (a.bearingDeg ?? 360) - (b.bearingDeg ?? 360),
  );

  // Nearby strategic deposits (within ~1800 km)
  const nearbyDeposits: CityContextExport["resources"]["nearbyDeposits"] = [];
  for (const dep of res.deposits) {
    const dx = mesh.centroids[dep.cellId * 2] - ox;
    const dy = mesh.centroids[dep.cellId * 2 + 1] - oy;
    if (Math.hypot(dx, dy) > 160) continue;
    const dKm = worldUnitsToKm(
      dx,
      dy,
      mesh.projectionWidth,
      mesh.lat[c],
      meta.planetRadiusKm,
    );
    nearbyDeposits.push({
      type: dep.type,
      richness: dep.richness,
      label: dep.label,
      bearingDeg:
        Math.round(
          bearingDeg(
            ox,
            oy,
            mesh.centroids[dep.cellId * 2],
            mesh.centroids[dep.cellId * 2 + 1],
          ) * 10,
        ) / 10,
      distanceKm: Math.round(dKm),
    });
  }
  nearbyDeposits.sort((a, b) => a.distanceKm - b.distanceKm);

  const elev = geo.elevation[c];
  const baseElev = geo.baseElevation[c];

  return {
    schemaVersion: CITY_CONTEXT_SCHEMA_VERSION,
    scope: meta.scope,
    parentWorldSeed: meta.regionBounds?.parentWorldSeed ?? null,
    boundaryExits: networks.boundaryExits.filter(
      (e) =>
        e.fromSettlementId === s.id &&
        networks.transitTechs.some((t) => t.enabled && t.id === e.techId),
    ),
    exportedAt: new Date().toISOString(),
    world: {
      name: meta.name,
      seed: meta.seed,
      preset: meta.preset,
      year: meta.year,
      planetRadiusKm: meta.planetRadiusKm,
      gravityG: meta.gravityG,
      seaLevelOffsetM: meta.seaLevelOffsetM,
      liquidType: meta.liquidType,
      tidalLock: meta.tidalLock,
    },
    settlement: {
      isRegionalDetail: s.isRegionalDetail,
      lore: s.lore,
      isManual: s.isManual,
      customTags: [...s.customTags],
      isFlooded: s.isFlooded,
      id: s.id,
      name: s.name,
      tier: s.tier,
      isCapital: s.isCapital,
      population: s.population,
      techLevel: s.techLevel,
      foundedYear: s.foundedYear,
      primaryEconomy: s.primaryEconomy,
      secondaryEconomies: s.secondaryEconomies,
      tags: [...s.tags],
      megaregion: mr
        ? {
            id: mr.id,
            name: mr.name,
            totalPopulation: mr.totalPopulation,
            corridorLengthKm: mr.corridorLengthKm,
            memberSettlements: mr.settlementIds.map(
              (id) => cityById(settlements, id)!?.name ?? `#${id}`,
            ),
          }
        : null,
    },
    faction: faction
      ? {
          lore: faction.lore,
          doctrine: faction.doctrine,
          isManual: faction.isManual,
          id: faction.id,
          name: faction.name,
          shortCode: faction.shortCode,
          archetype: faction.archetype,
          color: faction.color,
          stance: faction.stance,
          techLevel: faction.techLevel,
          stability: faction.stability,
        }
      : null,
    location: {
      cellId: c,
      lat: round2(mesh.lat[c]),
      lon: round2(mesh.lon[c]),
      worldX: round2(ox),
      worldY: round2(oy),
      cellAreaKm2: Math.round(mesh.cellAreaKm2[c]),
      landmassLore: lm.lore ?? "",
      landmassName: lm.name,
      landmassKind: lm.kind,
    },
    geography: {
      baseElevationM: Math.round(baseElev * 10) / 10,
      elevationM: Math.round(elev * 10) / 10,
      seaLevelDeltaM: Math.round(elev * 10) / 10,
      isBelowSeaLevel: elev < 0,
      isSeawallProtected: s.seawallProtected,
      seawallHeightM: Math.round(seawallHeightM * 10) / 10,
      seawallLengthKm: Math.round(seawallLengthKm * 10) / 10,
      slope: round2(geo.slope[c]),
      coastDistanceHops: geo.coastDistance[c],
      isCoastal: mesh.isCoastal[c] === 1,
      riverFlux: Math.round(geo.riverFlux[c] * 10) / 10,
      tectonicStress: round2(geo.tectonicStress[c]),
      craterIntensity: round2(geo.craterMask[c]),
    },
    environment: {
      biomeId: env.biomeId[c],
      biomeName: biome?.name ?? "Unknown",
      biomeCategory: biome?.category ?? "terran",
      temperatureC: Math.round(env.temperatureC[c] * 10) / 10,
      moisture: round2(env.moisture[c]),
      breathability: round2(env.breathability[c]),
      atmosphereStatus:
        ATMOSPHERE_LABELS[env.atmosphereStatus[c] as AtmosphereStatusCode] ??
        "Unknown",
      hazardType: HAZARD_LABELS[env.hazardType[c] as HazardTypeCode] ?? "None",
      hazardIntensity: round2(env.hazardIntensity[c]),
      habitability: round2(env.habitability[c]),
    },
    resources: {
      waterIce: round2(res.waterIce[c]),
      rareEarths: round2(res.rareEarths[c]),
      geothermal: round2(res.geothermal[c]),
      solarYield: round2(res.solarYield[c]),
      helium3: round2(res.helium3[c]),
      orbitalLaunchScore: round2(res.orbitalLaunchScore[c]),
      nearbyDeposits: nearbyDeposits.slice(0, 6),
    },
    bearings: {
      nearestCoastline: findNearestCoastline(world, c),
      highestTerrainGradient: highestGrad,
      riversIncoming,
      riverOutgoing,
      transitConnections,
    },
    cardinalNeighbors,
    immediateNeighbors,
  };
}
