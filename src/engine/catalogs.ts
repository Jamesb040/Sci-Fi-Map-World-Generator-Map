import {
  TransitTech,
  GenerationParams,
  HazardTypeCode,
  PresetId,
  ResourceType,
  SettlementTier,
} from './types';

export interface BiomeDef {
  id: number;
  name: string;
  category: 'water' | 'terran' | 'exo' | 'urban' | 'alien' | 'extreme';
  color: [number, number, number]; // RGB 0..255
  travelCost: number;
  habitabilityBase: number;
}

export const BiomeId = {
  // Water / Liquids (0-6)
  DeepOcean: 0,
  Ocean: 1,
  CoastalShelf: 2,
  InlandLake: 3,
  FloodedLowland: 4,
  CoolantReservoir: 5,
  ExoticSea: 6,

  // Terran / Future Earth (7-18)
  PolarIce: 7,
  Tundra: 8,
  BorealForest: 9,
  TemperateForest: 10,
  Grassland: 11,
  Savanna: 12,
  TropicalRainforest: 13,
  Wetland: 14,
  AridSteppe: 15,
  Desert: 16,
  Alpine: 17,
  WetBulbExclusion: 18,

  // Exoplanet / Terraformed (19-25)
  RegolithPlain: 19,
  RustHighland: 20,
  CraterBasin: 21,
  BasaltRift: 22,
  TerraformedSteppe: 23,
  TerraformedForest: 24,
  GlacialFrost: 25,

  // Ecumenopolis / Hive World (26-32)
  PlatedSector: 26,
  IndustrialFoundry: 27,
  HabitationTier: 28,
  HiveSpireCore: 29,
  StructuralTrench: 30,
  TransitDeck: 31,
  SolarCollectorArray: 32,

  // Alien / Exotic Biosphere (33-40)
  ScorchedObsidian: 33,
  SulfurBadlands: 34,
  TwilightMycelium: 35,
  AmberCanopy: 36,
  BioluminescentMarsh: 37,
  CrystallineWaste: 38,
  CryoNitrogenPlain: 39,
  IrradiatedBarrens: 40,

  // Additional liquid biomes — Stage 2 invariant: every isWater cell resolves to a water biome
  FrozenSea: 41,
  BrineSea: 42,
  InundatedOcean: 43,
} as const;

export const BIOME_CATALOG: BiomeDef[] = [
  // Water
  { id: 0, name: 'Abyssal Ocean', category: 'water', color: [10, 26, 44], travelCost: 4.0, habitabilityBase: 0.05 },
  { id: 1, name: 'Open Ocean', category: 'water', color: [17, 46, 74], travelCost: 3.2, habitabilityBase: 0.1 },
  { id: 2, name: 'Continental Shelf', category: 'water', color: [29, 76, 108], travelCost: 2.5, habitabilityBase: 0.2 },
  { id: 3, name: 'Inland Basin / Lake', category: 'water', color: [34, 88, 120], travelCost: 2.6, habitabilityBase: 0.25 },
  { id: 4, name: 'Inundated Lowland', category: 'water', color: [39, 96, 118], travelCost: 2.8, habitabilityBase: 0.08 },
  { id: 5, name: 'Heat-Sink Reservoir', category: 'water', color: [22, 58, 72], travelCost: 3.0, habitabilityBase: 0.1 },
  { id: 6, name: 'Exotic Liquid Sea', category: 'water', color: [24, 62, 74], travelCost: 3.5, habitabilityBase: 0.04 },

  // Terran
  { id: 7, name: 'Polar Ice Sheet', category: 'terran', color: [204, 218, 228], travelCost: 3.4, habitabilityBase: 0.12 },
  { id: 8, name: 'Subpolar Tundra', category: 'terran', color: [122, 134, 126], travelCost: 2.0, habitabilityBase: 0.32 },
  { id: 9, name: 'Boreal Taiga', category: 'terran', color: [58, 86, 68], travelCost: 1.7, habitabilityBase: 0.56 },
  { id: 10, name: 'Temperate Forest', category: 'terran', color: [68, 106, 68], travelCost: 1.2, habitabilityBase: 0.88 },
  { id: 11, name: 'Temperate Plains', category: 'terran', color: [112, 132, 82], travelCost: 1.0, habitabilityBase: 0.92 },
  { id: 12, name: 'Savanna', category: 'terran', color: [152, 142, 86], travelCost: 1.15, habitabilityBase: 0.68 },
  { id: 13, name: 'Tropical Canopy', category: 'terran', color: [42, 86, 54], travelCost: 1.9, habitabilityBase: 0.62 },
  { id: 14, name: 'Coastal Wetland', category: 'terran', color: [66, 98, 84], travelCost: 1.6, habitabilityBase: 0.58 },
  { id: 15, name: 'Arid Steppe', category: 'terran', color: [164, 144, 104], travelCost: 1.3, habitabilityBase: 0.42 },
  { id: 16, name: 'Hyper-Arid Desert', category: 'terran', color: [192, 166, 122], travelCost: 2.1, habitabilityBase: 0.18 },
  { id: 17, name: 'Alpine Ridge', category: 'terran', color: [116, 118, 122], travelCost: 3.5, habitabilityBase: 0.24 },
  { id: 18, name: 'Wet-Bulb Exclusion Zone', category: 'extreme', color: [166, 92, 68], travelCost: 2.8, habitabilityBase: 0.08 },

  // Exoplanet
  { id: 19, name: 'Ochre Regolith Plain', category: 'exo', color: [152, 108, 82], travelCost: 1.25, habitabilityBase: 0.34 },
  { id: 20, name: 'Ferric Highland', category: 'exo', color: [122, 78, 62], travelCost: 2.4, habitabilityBase: 0.22 },
  { id: 21, name: 'Impact Crater Basin', category: 'exo', color: [98, 72, 60], travelCost: 2.0, habitabilityBase: 0.28 },
  { id: 22, name: 'Basalt Rift', category: 'exo', color: [66, 58, 60], travelCost: 3.0, habitabilityBase: 0.18 },
  { id: 23, name: 'Terraformed Steppe', category: 'exo', color: [114, 128, 88], travelCost: 1.0, habitabilityBase: 0.82 },
  { id: 24, name: 'Engineered Biosphere', category: 'exo', color: [58, 102, 76], travelCost: 1.15, habitabilityBase: 0.9 },
  { id: 25, name: 'Volatile Frost Cap', category: 'exo', color: [188, 198, 206], travelCost: 2.8, habitabilityBase: 0.2 },

  // Ecumenopolis
  { id: 26, name: 'Plated Deck Sector', category: 'urban', color: [76, 84, 94], travelCost: 1.0, habitabilityBase: 0.72 },
  { id: 27, name: 'Foundry District', category: 'urban', color: [92, 74, 62], travelCost: 1.3, habitabilityBase: 0.45 },
  { id: 28, name: 'Habitation Tier', category: 'urban', color: [106, 112, 118], travelCost: 1.0, habitabilityBase: 0.88 },
  { id: 29, name: 'Hive Spire Citadel', category: 'urban', color: [148, 144, 134], travelCost: 1.4, habitabilityBase: 0.84 },
  { id: 30, name: 'Structural Trench', category: 'urban', color: [38, 44, 52], travelCost: 2.6, habitabilityBase: 0.26 },
  { id: 31, name: 'Super-Transit Deck', category: 'urban', color: [86, 98, 110], travelCost: 0.75, habitabilityBase: 0.68 },
  { id: 32, name: 'Solar Collector Array', category: 'urban', color: [54, 72, 92], travelCost: 1.2, habitabilityBase: 0.35 },

  // Alien
  { id: 33, name: 'Scorched Obsidian', category: 'alien', color: [72, 46, 42], travelCost: 3.1, habitabilityBase: 0.06 },
  { id: 34, name: 'Sulfur Badlands', category: 'alien', color: [158, 128, 68], travelCost: 2.2, habitabilityBase: 0.16 },
  { id: 35, name: 'Twilight Mycelium', category: 'alien', color: [78, 112, 108], travelCost: 1.3, habitabilityBase: 0.72 },
  { id: 36, name: 'Amber Xeno-Canopy', category: 'alien', color: [134, 92, 68], travelCost: 1.6, habitabilityBase: 0.64 },
  { id: 37, name: 'Luminous Fen', category: 'alien', color: [48, 104, 106], travelCost: 1.8, habitabilityBase: 0.56 },
  { id: 38, name: 'Crystalline Flats', category: 'alien', color: [108, 116, 138], travelCost: 2.1, habitabilityBase: 0.28 },
  { id: 39, name: 'Cryo-Nitrogen Plain', category: 'alien', color: [158, 178, 198], travelCost: 3.0, habitabilityBase: 0.1 },
  { id: 40, name: 'Irradiated Barrens', category: 'extreme', color: [122, 114, 70], travelCost: 3.2, habitabilityBase: 0.05 },

  // Liquids (41-43)
  { id: 41, name: 'Frozen Sea', category: 'water', color: [146, 174, 194], travelCost: 3.6, habitabilityBase: 0.08 },
  { id: 42, name: 'Brine Expanse', category: 'water', color: [34, 72, 82], travelCost: 3.3, habitabilityBase: 0.05 },
  { id: 43, name: 'Inundated Ocean', category: 'water', color: [30, 74, 96], travelCost: 3.2, habitabilityBase: 0.06 },
];

export const HAZARD_COLORS: Record<HazardTypeCode, [number, number, number]> = {
  0: [30, 38, 46],
  1: [198, 186, 56], // Radiation - muted ochre-yellow
  2: [118, 176, 82], // Toxic - sickly olive-green
  3: [212, 92, 64], // Wet-bulb - burnt coral-red
  4: [196, 122, 54], // Tectonic - amber-orange
  5: [108, 178, 218], // Cryo - pale ice-blue
  6: [228, 132, 62], // Solar scorch - bright amber
};

export const RESOURCE_META: Record<
  ResourceType,
  { label: string; short: string; color: string; rgb: [number, number, number] }
> = {
  water_ice: { label: 'Water / Volatiles', short: 'H₂O', color: '#58b4d1', rgb: [88, 180, 209] },
  rare_earths: { label: 'Rare Earths', short: 'REE', color: '#d49a52', rgb: [212, 154, 82] },
  geothermal: { label: 'Geothermal Vent', short: 'GEO', color: '#d96b4f', rgb: [217, 107, 79] },
  solar: { label: 'Solar Yield', short: 'SOL', color: '#e0c65a', rgb: [224, 198, 90] },
  helium3: { label: 'Helium-3 Regolith', short: 'He³', color: '#9c8fd6', rgb: [156, 143, 214] },
};

export const SETTLEMENT_TIER_META: Record<
  SettlementTier,
  {
    rank: number; // lower = more important
    minZoomLabel: number;
    popRange: [number, number];
    color: string;
    short: string;
    highValueCoastal: boolean;
  }
> = {
  'Regional Town': {rank:5, minZoomLabel:1.1, popRange:[18000,220000], color:'#b5ddd9',short:'TWN',highValueCoastal:false},
  'Industrial Depot': {rank:6, minZoomLabel:1.4, popRange:[4000,68000], color:'#efba83',short:'DEP',highValueCoastal:false},
  'Sensor Array': {rank:7, minZoomLabel:1.8, popRange:[120,4200], color:'#beace9',short:'SNS',highValueCoastal:false},
  'Local Port': {rank:5, minZoomLabel:1.2, popRange:[3000,90000], color:'#70cbe9',short:'PRT',highValueCoastal:false},
  'Outpost': {rank:7, minZoomLabel:1.8, popRange:[300,9200], color:'#afbfcb',short:'OUT',highValueCoastal:false},
  'Orbital Elevator': {
    rank: 1,
    minZoomLabel: 0.4,
    popRange: [3_500_000, 18_000_000],
    color: '#f2c166',
    short: 'ORB',
    highValueCoastal: true,
  },
  Megacity: {
    rank: 2,
    minZoomLabel: 0.55,
    popRange: [8_000_000, 48_000_000],
    color: '#f0f4f8',
    short: 'MEG',
    highValueCoastal: true,
  },
  Arcology: {
    rank: 3,
    minZoomLabel: 0.85,
    popRange: [1_200_000, 7_500_000],
    color: '#7cd1e0',
    short: 'ARC',
    highValueCoastal: true,
  },
  Spaceport: {
    rank: 4,
    minZoomLabel: 1.05,
    popRange: [350_000, 2_400_000],
    color: '#e5a95c',
    short: 'SPT',
    highValueCoastal: true,
  },
  'Terraforming Hub': {
    rank: 4,
    minZoomLabel: 1.0,
    popRange: [180_000, 1_400_000],
    color: '#73c79b',
    short: 'TFM',
    highValueCoastal: false,
  },
  Seastead: {
    rank: 5,
    minZoomLabel: 1.25,
    popRange: [80_000, 950_000],
    color: '#63b4cf',
    short: 'SEA',
    highValueCoastal: false,
  },
  'Mining Outpost': {
    rank: 6,
    minZoomLabel: 1.55,
    popRange: [12_000, 240_000],
    color: '#c99363',
    short: 'MIN',
    highValueCoastal: false,
  },
  'Research Station': {
    rank: 7,
    minZoomLabel: 1.75,
    popRange: [2_500, 65_000],
    color: '#a8b8cc',
    short: 'SCI',
    highValueCoastal: false,
  },
};

export interface PresetMeta {
  id: PresetId;
  name: string;
  subtitle: string;
  description: string;
  planetRadiusKm: number;
  gravityG: number;
  defaultYear: number;
  liquidType: 'water' | 'brine' | 'coolant' | 'methane' | 'ammonia';
  defaults: Omit<GenerationParams, 'seed' | 'preset' | 'cellCount'>;
}

export const PRESET_CATALOG: Record<PresetId, PresetMeta> = {
  future_earth: {
    id: 'future_earth',
    name: 'Future Earth',
    subtitle: 'Post-Climate Terran',
    description:
      'Tectonic continents or imported heightmap. Real-time +0–70m sea-level rise with mega-seawalls, wet-bulb heat exclusion, and megaregion sprawl.',
    planetRadiusKm: 6371,
    gravityG: 1.0,
    defaultYear: 2148,
    liquidType: 'water',
    defaults: {
      seaLevelOffsetM: 12,
      seaCoverage: 0.62,
      tectonicRoughness: 0.58,
      craterDensity: 0.04,
      terraformingProgress: 1.0,
      platingDensity: 0.0,
      radiationLevel: 0.12,
      tidalLock: false,
      factionCount: 8,
      settlementDensity: 1.05,
      warmingOffsetC: 2.2,
    },
  },
  exoplanet: {
    id: 'exoplanet',
    name: 'Terraformed Exoplanet',
    subtitle: 'Colonized Frontier',
    description:
      'High-contrast ferric highlands, layered impact craters, artificial seas, localized breathable terraforming zones, and equatorial orbital elevators.',
    planetRadiusKm: 5420,
    gravityG: 0.78,
    defaultYear: 2316,
    liquidType: 'brine',
    defaults: {
      seaLevelOffsetM: 0,
      seaCoverage: 0.34,
      tectonicRoughness: 0.74,
      craterDensity: 0.68,
      terraformingProgress: 0.42,
      platingDensity: 0.0,
      radiationLevel: 0.36,
      tidalLock: false,
      factionCount: 7,
      settlementDensity: 0.9,
      warmingOffsetC: -4.0,
    },
  },
  ecumenopolis: {
    id: 'ecumenopolis',
    name: 'Ecumenopolis',
    subtitle: 'Planetary Hive World',
    description:
      'Plated continental megastructures, structural trenches, heat-sink reservoirs, stacked hive spires, and dense radial super-transit arteries.',
    planetRadiusKm: 6850,
    gravityG: 1.12,
    defaultYear: 2890,
    liquidType: 'coolant',
    defaults: {
      seaLevelOffsetM: 0,
      seaCoverage: 0.24,
      tectonicRoughness: 0.42,
      craterDensity: 0.0,
      terraformingProgress: 1.0,
      platingDensity: 0.82,
      radiationLevel: 0.22,
      tidalLock: false,
      factionCount: 9,
      settlementDensity: 1.35,
      warmingOffsetC: 6.0,
    },
  },
  alien_biosphere: {
    id: 'alien_biosphere',
    name: 'Alien Biosphere',
    subtitle: 'Exotic / Tidal Lock',
    description:
      'Non-Earth physics with optional tidal lock (scorched day, frozen night, habitable twilight terminator), exotic seas, and radiation belts.',
    planetRadiusKm: 5980,
    gravityG: 0.91,
    defaultYear: 2472,
    liquidType: 'ammonia',
    defaults: {
      seaLevelOffsetM: 0,
      seaCoverage: 0.46,
      tectonicRoughness: 0.78,
      craterDensity: 0.28,
      terraformingProgress: 0.0,
      platingDensity: 0.0,
      radiationLevel: 0.54,
      tidalLock: true,
      factionCount: 6,
      settlementDensity: 0.8,
      warmingOffsetC: 0.0,
    },
  },
};

export const FACTION_PALETTE: string[] = [
  '#56b4c9', // steel cyan
  '#d99b43', // ochre amber
  '#76b882', // sage green
  '#c96b6b', // muted crimson
  '#8f85c9', // slate violet
  '#4ea898', // deep teal
  '#cf8258', // copper
  '#6c93cc', // cobalt slate
  '#b5b05c', // olive brass
  '#b8739e', // dusty plum
  '#84a9b8', // glacier steel
  '#a68a64', // khaki bronze
  '#64a36f', // pine
  '#c47a5a', // terracotta
];

export function createDefaultParams(preset: PresetId = 'future_earth', seed = 'MERIDIAN-2148'): GenerationParams {
  const meta = PRESET_CATALOG[preset];
  return {
    seed,
    preset,
    cellCount: 14000,
    ...meta.defaults,
  };
}

export const TRANSIT_CATALOG: Omit<TransitTech, 'enabled'>[] = [
  { id: 'maglev', legendLabel: 'Maglev', prefix: 'ML', name: 'Continental Maglev Spine', physicsMode: 'surface_path', color: '#f2e7ce', lineStyle: 'solid' },
  { id: 'hyperloop', legendLabel: 'Hyperloop', prefix: 'HL', name: 'Vacuum Hyperloop', physicsMode: 'surface_path', color: '#ff927a', lineStyle: 'dashed' },
  { id: 'maritime', legendLabel: 'Liquid Freight', prefix: 'SL', name: 'Autonomous Sea / Liquid Freight', physicsMode: 'liquid_path', color: '#89dafa', lineStyle: 'dashed' },
  { id: 'subsea', legendLabel: 'Sub-Sea Tunnel', prefix: 'SS', name: 'Sub-Sea / Abyssal Tunnel', physicsMode: 'liquid_path', color: '#4fe4d1', lineStyle: 'dotted' },
  { id: 'aero_skyway', legendLabel: 'Aerocar Skyway', prefix: 'AS', name: 'Regional Aerocar / VTOL Skyway', physicsMode: 'aero_corridor', color: '#9df5ad', lineStyle: 'dotted', regional: true },
  { id: 'antigrav_lane', legendLabel: 'Antigrav Lane', prefix: 'AG', name: 'Antigrav Heavy Freight Corridor', physicsMode: 'aero_corridor', color: '#ffab76', lineStyle: 'dashed' },
  { id: 'suborbital', legendLabel: 'Sub-Orbital', prefix: 'SO', name: 'Sub-Orbital Ballistic Shuttle', physicsMode: 'orbital_arc', color: '#ffce6a', lineStyle: 'dashed' },
  { id: 'pulsar_lane', legendLabel: 'Pulsar Lane', prefix: 'PL', name: 'Pulsar / Fusion Drive Atmospheric-Orbital Ship Lane', physicsMode: 'orbital_arc', color: '#bb9aff', lineStyle: 'arc' },
  { id: 'warp_portal', legendLabel: 'Warp Portal', prefix: 'WP', name: 'Quantum / Warp Portal Network', physicsMode: 'instant_link', color: '#ff83db', lineStyle: 'dashed' },
];

const ACTIVE_TECHS: Record<PresetId, string[]> = {
  future_earth: ['maglev', 'maritime', 'aero_skyway', 'suborbital'],
  ecumenopolis: ['antigrav_lane', 'aero_skyway', 'pulsar_lane', 'warp_portal'],
  alien_biosphere: ['antigrav_lane', 'maritime', 'pulsar_lane'],
  exoplanet: ['maglev', 'antigrav_lane', 'suborbital'],
};

export function createTransitRegistry(preset: PresetId): TransitTech[] {
  return TRANSIT_CATALOG.map(t => ({ ...t, enabled: ACTIVE_TECHS[preset].includes(t.id) }));
}
