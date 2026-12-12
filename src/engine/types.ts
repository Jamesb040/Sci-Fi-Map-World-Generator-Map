// Canonical Data-First Schema for MERIDIAN Planetary Engine (v1.4.0)

export const SCHEMA_VERSION = '1.4.0' as const;

/** Downstream City Generator contract version. */
export const CITY_CONTEXT_SCHEMA_VERSION = '1.4.0' as const;

export type PresetId = 'future_earth' | 'exoplanet' | 'ecumenopolis' | 'alien_biosphere';

export type LiquidType = 'water' | 'brine' | 'coolant' | 'methane' | 'ammonia';

export type AtmosphereStatusCode = 0 | 1 | 2 | 3 | 4 | 5;
export const AtmosphereStatus = {
  Breathable: 0,
  Thin: 1,
  Filtered: 2,
  Toxic: 3,
  Vacuum: 4,
  Corrosive: 5,
} as const;

export const ATMOSPHERE_LABELS: Record<AtmosphereStatusCode, string> = {
  0: 'Breathable',
  1: 'Thin (O₂ Assist)',
  2: 'Filtered (Industrial)',
  3: 'Toxic',
  4: 'Near-Vacuum',
  5: 'Corrosive',
};

export type HazardTypeCode = 0 | 1 | 2 | 3 | 4 | 5 | 6;
export const HazardType = {
  None: 0,
  Radiation: 1,
  Toxic: 2,
  WetBulbHeat: 3,
  Tectonic: 4,
  CryoExtreme: 5,
  SolarScorch: 6,
} as const;

export const HAZARD_LABELS: Record<HazardTypeCode, string> = {
  0: 'None',
  1: 'Radiation Belt',
  2: 'Toxic Plume',
  3: 'Wet-Bulb Heat Exclusion',
  4: 'Tectonic Instability',
  5: 'Cryo Extreme',
  6: 'Solar Scorch',
};

export type ResourceType = 'water_ice' | 'rare_earths' | 'geothermal' | 'solar' | 'helium3';

export type FactionArchetype =
  | 'Nation-State'
  | 'Megacorp Zone'
  | 'Autonomous AI Sector'
  | 'Free Trade Enclave'
  | 'Unclaimed Wasteland';

export type FactionStance =
  | 'Expansionist'
  | 'Mercantile'
  | 'Isolationist'
  | 'Technocratic'
  | 'Cooperative';

export type DiplomaticRelation = 'Allied' | 'Trade' | 'Neutral' | 'Rival' | 'Cold War';

export const DETAIL_TIERS = ['Regional Town','Industrial Depot','Sensor Array','Local Port','Outpost'] as const;
export type SettlementTier = typeof DETAIL_TIERS[number]
  | 'Orbital Elevator'
  | 'Megacity'
  | 'Arcology'
  | 'Spaceport'
  | 'Seastead'
  | 'Mining Outpost'
  | 'Research Station'
  | 'Terraforming Hub';

export const PHYSICS_MODES = ['surface_path', 'liquid_path', 'aero_corridor', 'orbital_arc', 'instant_link'] as const;
export type PhysicsMode = typeof PHYSICS_MODES[number];
export const LINE_STYLES = ['solid', 'dashed', 'dotted', 'arc'] as const;
export interface TransitTech {
  id: string;
  name: string;
  prefix: string;
  physicsMode: PhysicsMode;
  color: string;
  lineStyle: typeof LINE_STYLES[number];
  enabled: boolean;
  regional?: boolean;
  legendLabel?: string;
}

export type LandmassKind = 'continent' | 'island' | 'ocean' | 'sea' | 'lake';

export type CardinalDir = 'N' | 'NE' | 'E' | 'SE' | 'S' | 'SW' | 'W' | 'NW';

export interface GenerationParams {
  seed: string;
  preset: PresetId;
  cellCount: number; // 10000 - 20000
  seaLevelOffsetM: number; // 0 to +70 for Future Earth (applied dynamically)
  seaCoverage: number; // 0.15 - 0.85 baseline water fraction
  tectonicRoughness: number; // 0.2 - 1.0
  craterDensity: number; // 0.0 - 1.0
  terraformingProgress: number; // 0.0 - 1.0 (exoplanet)
  platingDensity: number; // 0.3 - 1.0 (ecumenopolis)
  radiationLevel: number; // 0.0 - 1.0
  tidalLock: boolean; // alien biosphere
  factionCount: number; // 3 - 14
  settlementDensity: number; // 0.5 - 1.6
  warmingOffsetC: number; // additional global warming offset
}

export interface HeightmapInput {
  width: number;
  height: number;
  data: Float32Array; // normalized 0..1 grayscale (0 = deepest trench, 1 = highest peak)
  name: string;
}

export interface WorldStats {
  landCells: number;
  oceanCells: number;
  lakeCells: number;
  landFraction: number;
  floodedCells: number;
  seawallProtectedCells: number;
  seawallLengthKm: number;
  totalPopulation: number;
  factionCount: number;
  settlementCount: number;
  megaregionCount: number;
  routeCount: number;
  riverCount: number;
  avgTempC: number;
  habitableLandFraction: number;
  regionAreaKm2?: number;
}

export interface RegionBounds {
  minX: number; minY: number; maxX: number; maxY: number;
  minLat: number; maxLat: number; minLon: number; maxLon: number;
  parentWorldSeed: string; parentWorldName: string; parentLandmassName: string | null;
  parentSettlementCount: number;
}

/** Local constraints needed to replay a regional edit without the parent document. */
export interface RegionalConstraints {
  protectedCells: number[];
  /** Cell count of the standalone regional document, for stats replay. */
  cellCount?: number;
  /** True planetary surface area of this crop in km², weighted by latitude. */
  areaKm2?: number;
  lakes: number[];
  oceans: number[];
  channels: {name:string; cells:number[]; inflow:number; leavesRegion:boolean}[];
  climate: {temperature:number; moisture:number; elevation:number; water:boolean}[];
  seaLevel: number;
}

export interface WorldMeta {
  scope: 'planet' | 'region';
  regionBounds: RegionBounds | null;
  name: string;
  seed: string;
  preset: PresetId;
  planetRadiusKm: number;
  gravityG: number;
  seaLevelOffsetM: number;
  baseSeaLevelOffsetM: number;
  year: number;
  tidalLock: boolean;
  substellarLon: number;
  liquidType: LiquidType;
  hasImportedHeightmap: boolean;
  heightmapName: string | null;
  params: GenerationParams;
  generationTimeMs: number;
  stats: WorldStats;
}

export interface LandmassRecord {
  isManual: boolean;
  lore: string;
  id: number;
  name: string;
  kind: LandmassKind;
  cellCount: number;
  areaKm2: number;
  centroidX: number;
  centroidY: number;
  isMajor: boolean;
}

export interface WorldMesh {
  projectionWidth: number; // units per full 360 degrees, not the viewport width
  regional?: RegionalConstraints;
  cellCount: number;
  width: number;
  height: number;
  centroids: Float32Array; // 2*N
  lat: Float32Array; // N
  lon: Float32Array; // N
  vertices: Float32Array; // 2*V
  cellVertices: number[][]; // N arrays of vertex indices
  neighbors: number[][]; // N arrays of neighbor cell IDs
  edgeLengthsKm: number[][]; // N arrays parallel to neighbors
  cellAreaKm2: Float32Array; // N
  isBorder: Uint8Array; // N
  isCoastal: Uint8Array; // N: 0 interior, 1 coastal land, 2 coastal ocean
  landmassId: Int32Array; // N: index into landmasses
  landmasses: LandmassRecord[];
}

export interface RiverRecord {
  name: string;
  id: number;
  cellPath: number[];
  maxFlux: number;
  lengthKm: number;
  mouthCell: number;
}

export interface WorldGeophysics {
  baseElevation: Float32Array; // meters relative to 0 datum
  elevation: Float32Array; // meters relative to current sea level
  tectonicPlate: Uint8Array;
  tectonicStress: Float32Array; // 0..1
  craterMask: Float32Array; // 0..1
  slope: Float32Array; // 0..1
  isWater: Uint8Array; // 0 land, 1 ocean, 2 lake/reservoir
  isFlooded: Uint8Array; // 1 submerged by sea-level rise
  isSeawallProtected: Uint8Array; // 1 protected behind mega-seawall
  coastDistance: Int16Array; // graph hops (+ inland, - offshore)
  drainageElevation: Float64Array; // depression-filled hydraulic surface (meters)
  downhill: Int32Array; // neighbor cell ID or -1
  riverFlux: Float32Array;
  rivers: RiverRecord[];
}

export interface WorldEnvironment {
  temperatureC: Float32Array;
  moisture: Float32Array; // 0..1
  breathability: Float32Array; // 0..1
  atmosphereStatus: Uint8Array; // AtmosphereStatusCode
  biomeId: Uint8Array;
  hazardType: Uint8Array; // HazardTypeCode
  hazardIntensity: Float32Array; // 0..1
  habitability: Float32Array; // 0..1
}

export interface ResourceDeposit {
  id: number;
  cellId: number;
  type: ResourceType;
  richness: number; // 0..1
  label: string;
}

export interface WorldResources {
  waterIce: Float32Array;
  rareEarths: Float32Array;
  geothermal: Float32Array;
  solarYield: Float32Array;
  helium3: Float32Array;
  orbitalLaunchScore: Float32Array;
  deposits: ResourceDeposit[];
}

export interface FactionRecord {
  isManual: boolean;
  lore: string;
  id: number;
  name: string;
  shortCode: string;
  color: string;
  archetype: FactionArchetype;
  capitalSettlementId: number;
  capitalCellId: number;
  territoryCells: number[];
  areaKm2: number;
  population: number;
  gdpIndex: number;
  techLevel: number; // 1..10
  stability: number; // 0..100
  stance: FactionStance;
  relations: Record<number, DiplomaticRelation>;
  doctrine: string;
  centroidX: number;
  centroidY: number;
}

export interface WorldFactions {
  cellFaction: Int16Array; // -1 unclaimed
  list: FactionRecord[];
}

export interface SettlementRecord {
  isRegionalDetail: boolean;
  isManual: boolean;
  lore: string;
  id: number;
  name: string;
  cellId: number;
  tier: SettlementTier;
  factionId: number; // -1 if unclaimed
  population: number;
  techLevel: number; // 1..10
  foundedYear: number;
  primaryEconomy: string;
  secondaryEconomies: string[];
  tags: string[];
  isCapital: boolean;
  seawallProtected: boolean;
  isFlooded: boolean;
  megaregionId: number | null;
  customTags: string[];
  connectedRouteIds: number[];
}

export interface MegaregionRecord {
  id: number;
  name: string;
  settlementIds: number[];
  cellIds: number[];
  totalPopulation: number;
  corridorLengthKm: number;
  centroidX: number;
  centroidY: number;
}

export interface WorldSettlements {
  cellSettlement: Int32Array; // -1 none
  cellUrbanDensity: Float32Array; // 0..1
  list: SettlementRecord[];
  megaregions: MegaregionRecord[];
}

export interface TransitRoute {
  isManual: boolean;
  disrupted?: boolean;
  id: number;
  name: string;
  techId: string;
  fromSettlementId: number;
  toSettlementId: number;
  cellPath: number[];
  distanceKm: number;
  capacityIndex: number;
}

export interface SeawallSegment {
  id: number;
  settlementId: number;
  protectedCellId: number;
  waterCellId: number;
  ax: number;
  ay: number;
  bx: number;
  by: number;
  heightM: number;
  lengthKm: number;
}

export interface BoundaryExit {
  parentRouteId: number; techId: string; fromSettlementId: number;
  destinationSettlementId: number; destinationName: string; destinationTier: SettlementTier;
  distanceKm: number; x: number; y: number; cellPath: number[]; isManual: boolean;
}

export interface WorldNetworks {
  boundaryExits: BoundaryExit[];
  transitTechs: TransitTech[];
  parkedRoutes?: Record<string, TransitRoute[]>;
  routes: TransitRoute[];
  seawalls: SeawallSegment[];
}

export interface WorldState {
  schemaVersion: typeof SCHEMA_VERSION;
  meta: WorldMeta;
  mesh: WorldMesh;
  geophysics: WorldGeophysics;
  environment: WorldEnvironment;
  resources: WorldResources;
  factions: WorldFactions;
  settlements: WorldSettlements;
  networks: WorldNetworks;
}

// ---------- Downstream City Generator Contract ----------

export interface BearingRef {
  bearingDeg: number;
  distanceKm: number;
  targetCellId: number;
}

export interface NeighborCellSummary {
  cellId: number;
  bearingDeg: number;
  distanceKm: number;
  elevationM: number;
  baseElevationM: number;
  isWater: boolean;
  waterKind: 'land' | 'ocean' | 'lake';
  isSeawallProtected: boolean;
  biomeId: number;
  biomeName: string;
  landUse: string;
  hazardType: string;
  hazardIntensity: number;
  urbanDensity: number;
  riverFlux: number;
  factionId: number;
}

export interface CoastalBearing {
  /** Bearing (0–360°) toward the midpoint of the shared coastal Voronoi edge. */
  coastlineBearingDeg: number;
  /** Alias of `coastlineBearingDeg` retained for v1.0 consumers. */
  bearingDeg: number;
  /** Distance to the actual shoreline edge. Exactly `0` when the settlement cell is coastal. */
  distanceToShoreEdgeKm: number;
  /** Centroid-to-centroid distance to the neighbour water cell (large at 10k Voronoi resolution). */
  neighborCentroidDistanceKm: number;
  /** Deprecated v1.0 alias of `distanceToShoreEdgeKm`. */
  distanceKm: number;
  targetCellId: number;
  kind: 'ocean' | 'lake' | 'land';
  /** Shared Voronoi edge midpoint in world coordinates (null for a landward query). */
  shoreEdgeMidpoint: { x: number; y: number } | null;
}

export interface CityContextExport {
  scope: WorldMeta['scope'];
  parentWorldSeed: string | null;
  boundaryExits: BoundaryExit[];
  schemaVersion: typeof CITY_CONTEXT_SCHEMA_VERSION;
  exportedAt: string;
  world: {
    name: string;
    seed: string;
    preset: PresetId;
    year: number;
    planetRadiusKm: number;
    gravityG: number;
    seaLevelOffsetM: number;
    liquidType: LiquidType;
    tidalLock: boolean;
  };
  settlement: {
    isRegionalDetail: boolean;
    lore: string;
    isManual: boolean;
    customTags: string[];
    isFlooded: boolean;
    id: number;
    name: string;
    tier: SettlementTier;
    isCapital: boolean;
    population: number;
    techLevel: number;
    foundedYear: number;
    primaryEconomy: string;
    secondaryEconomies: string[];
    tags: string[];
    megaregion: {
      id: number;
      name: string;
      totalPopulation: number;
      corridorLengthKm: number;
      memberSettlements: string[];
    } | null;
  };
  faction: {
    lore: string;
    doctrine: string;
    isManual: boolean;
    id: number;
    name: string;
    shortCode: string;
    archetype: FactionArchetype;
    color: string;
    stance: FactionStance;
    techLevel: number;
    stability: number;
  } | null;
  location: {
    cellId: number;
    lat: number;
    lon: number;
    worldX: number;
    worldY: number;
    cellAreaKm2: number;
    landmassLore: string;
    landmassName: string;
    landmassKind: LandmassKind;
  };
  geography: {
    baseElevationM: number;
    elevationM: number;
    seaLevelDeltaM: number;
    isBelowSeaLevel: boolean;
    isSeawallProtected: boolean;
    seawallHeightM: number;
    seawallLengthKm: number;
    slope: number;
    coastDistanceHops: number;
    isCoastal: boolean;
    riverFlux: number;
    tectonicStress: number;
    craterIntensity: number;
  };
  environment: {
    biomeId: number;
    biomeName: string;
    biomeCategory: string;
    temperatureC: number;
    moisture: number;
    breathability: number;
    atmosphereStatus: string;
    hazardType: string;
    hazardIntensity: number;
    habitability: number;
  };
  resources: {
    waterIce: number;
    rareEarths: number;
    geothermal: number;
    solarYield: number;
    helium3: number;
    orbitalLaunchScore: number;
    nearbyDeposits: Array<{
      type: ResourceType;
      richness: number;
      label: string;
      bearingDeg: number;
      distanceKm: number;
    }>;
  };
  bearings: {
    nearestCoastline: CoastalBearing | null;
    highestTerrainGradient: {
      bearingDeg: number;
      elevationDeltaM: number;
      slope: number;
      targetCellId: number;
    } | null;
    riversIncoming: Array<{
      bearingDeg: number;
      flux: number;
      fromCellId: number;
    }>;
    riverOutgoing: {
      bearingDeg: number;
      flux: number;
      toCellId: number;
    } | null;
    transitConnections: Array<{
      isManual: boolean;
      routeId: number;
      routeName: string;
      techId: string;
      techName: string;
      physicsMode: PhysicsMode;
      color: string;
      bearingDeg: number | null;
      distanceKm: number;
      destinationSettlementId: number;
      destinationName: string;
      destinationTier: SettlementTier;
    }>;
  };
  cardinalNeighbors: Record<CardinalDir, NeighborCellSummary | null>;
  immediateNeighbors: NeighborCellSummary[];
}

// ---------- Renderer Layer Configuration ----------

export type BaseLayerMode =
  | 'biomes'
  | 'elevation'
  | 'factions'
  | 'hazards'
  | 'resources'
  | 'sprawl';

export interface LayerVisibility {
  baseMode: BaseLayerMode;
  hillshade: boolean;
  rivers: boolean;
  borders: boolean;
  transit: boolean;
  portalTethers: boolean;
  seawalls: boolean;
  resourceNodes: boolean;
  sprawl: boolean;
  settlements: boolean;
  settlementLights: boolean;
  labels: boolean;
  graticule: boolean;
  orbital: boolean;
  frontlines: boolean;
}

/** Region ids deliberately have gaps: an array position is not a foreign key. */
export function cityById(settlements: WorldSettlements, id: number) {
  const direct = settlements.list[id];
  return direct?.id === id ? direct : settlements.list.find(s => s.id === id);
}
