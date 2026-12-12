import { SeededRNG } from './math/rng';
import { FactionArchetype, LandmassKind, PresetId, SettlementTier } from './types';

const TERRAN_SYLLABLES_A = [
  'Aure', 'Bore', 'Cale', 'Casp', 'Dori', 'Eri', 'Faro', 'Gala', 'Hali', 'Iber',
  'Kora', 'Luma', 'Mari', 'Nori', 'Ocea', 'Paci', 'Sava', 'Tera', 'Valo', 'Vero',
  'Zeph', 'Alba', 'Sola', 'Meri', 'Cora', 'Vela', 'Nava', 'Kald', 'Orin', 'Sere',
];
const TERRAN_SYLLABLES_B = [
  'lia', 'nia', 'ria', 'dor', 'mar', 'via', 'sca', 'tis', 'ton', 'van',
  'ra', 'on', 'is', 'os', 'ea', 'um', 'an', 'en', 'ar', 'ia',
];

const EXO_SYLLABLES_A = [
  'Ares', 'Cydo', 'Elys', 'Hell', 'Kepl', 'Lyra', 'Noct', 'Ophi', 'Phor', 'Rhea',
  'Sirt', 'Thar', 'Utop', 'Vall', 'Xant', 'Bore', 'Chry', 'Daed', 'Hesp', 'Isid',
  'Kest', 'Mero', 'Nyxs', 'Orph', 'Pyrr', 'Tala', 'Tyrr', 'Vesp', 'Zeta', 'Aeth',
];
const EXO_SYLLABLES_B = [
  'is', 'os', 'on', 'ia', 'us', 'ar', 'ex', 'or', 'um', 'en',
  'ion', 'ara', 'era', 'ium', 'ax', 'ith', 'ane', 'ova', 'is', 'al',
];

const ECU_PREFIXES = [
  'Axiom', 'Bastion', 'Cinder', 'Dread', 'Ferrum', 'Gantry', 'Helix', 'Iron', 'Kestrel', 'Lumen',
  'Magna', 'Nexus', 'Obsidian', 'Pillar', 'Quorum', 'Relic', 'Spire', 'Torus', 'Umbra', 'Vector',
  'Vertex', 'Zenith', 'Aegis', 'Strata', 'Monolith', 'Conduit', 'Vault', 'Crown', 'Foundry', 'Apex',
];

const ALIEN_SYLLABLES_A = [
  'Xyl', 'Vorr', 'Qel', 'Thal', 'Zor', 'Nyx', 'Kael', 'Syth', 'Orr', 'Phael',
  'Ulv', 'Cael', 'Yrr', 'Vesh', 'Drel', 'Mael', 'Sorr', 'Tzel', 'Ael', 'Ixx',
  'Rhu', 'Ghael', 'Korr', 'Leth', 'Nael', 'Oth', 'Rael', 'Shal', 'Vael', 'Zeth',
];
const ALIEN_SYLLABLES_B = [
  'ith', 'ara', 'os', 'un', 'ax', 'iel', 'or', 'ys', 'en', 'ul',
  'ath', 'is', 'oa', 'ek', 'um', 'an', 'ir', 'on', 'ae', 'ux',
];

const CITY_ROOTS_TERRAN = [
  'New Geneva', 'Port Meridian', 'Kuroda', 'San Solis', 'Valenport', 'Novaya', 'Cascadia',
  'Aethel', 'Bramwell', 'Corvin', 'Delmar', 'Estuary', 'Halcyon', 'Kestrel', 'Linden',
  'Maris', 'Norrland', 'Oakhaven', 'Pelago', 'Riviera', 'Solstice', 'Tamar', 'Vanguard',
  'Westreach', 'Alder', 'Bayside', 'Caldera', 'Driftwood', 'Echelon', 'Fairwind',
  'Harborview', 'Kinsale', 'Longshore', 'Miramar', 'Northgate', 'Oster', 'Portsmouth',
  'Redcliffe', 'Seabrook', 'Tidewater', 'Veridian', 'Whitehall', 'Ashford', 'Belmont',
  'Clearwater', 'Dunmore', 'Eastport', 'Glassbay', 'Highbridge', 'Ironhaven',
];

const CITY_ROOTS_EXO = [
  'Bradbury', 'Sagan', 'Lowell', 'Aldrin', 'Clarke', 'Tsiolkov', 'Gagarin', 'Jemison',
  'Huygens', 'Cassini', 'Tycho', 'Copernic', 'Kuiper', 'Oort', 'Valkyrie', 'Horizon',
  'Dawnfall', 'Redstone', 'Firstlight', 'Cinderfall', 'Ochre', 'Dusthaven', 'Aegis',
  'Prospect', 'Wayfarer', 'Farpoint', 'Outrider', 'Sunward', 'Starfall', 'Helios',
  'Perigee', 'Apogee', 'Solaria', 'Erebus', 'Tantalus', 'Hyperion', 'Icarus', 'Janus',
];

const CITY_ROOTS_ALIEN = [
  'Terminus', 'Duskline', 'Penumbra', 'Umbral', 'Liminal', 'Twilight', 'Gloomhaven',
  'Amberwatch', 'Mycelia', 'Sporegate', 'Vespera', 'Eventide', 'Sunbreak', 'Frostward',
  'Starward', 'Cinderwatch', 'Glassmire', 'Riftgate', 'Saltspire', 'Ashline', 'Nightfall',
  'Palewatch', 'Cairn', 'Solstice', 'Equinox', 'Meridian', 'Nadir', 'Zenith',
];

const FACTION_STEMS = [
  'Helios', 'Meridian', 'Kestrel', 'Aegis', 'Vanguard', 'Caspian', 'Boreal', 'Aurelian',
  'Pacific', 'Orinoco', 'Solstice', 'Valkyr', 'Hyperion', 'Novus', 'Stratos', 'Tethys',
  'Eridani', 'Cygnus', 'Polaris', 'Vesper', 'Kuroda', 'Sovereign', 'Calyx', 'Arcturus',
  'Valen', 'Iberian', 'Tharsis', 'Elysian', 'Axiom', 'Monolith', 'Aether', 'Cinder',
];

const ARCHETYPE_SUFFIXES: Record<FactionArchetype, string[]> = {
  'Nation-State': ['Directorate', 'Commonwealth', 'Republic', 'Federation', 'Compact', 'Union', 'Confederacy'],
  'Megacorp Zone': ['Consortium', 'Syndicate', 'Holdings', 'Combine', 'Industrial', 'Zaibatsu', 'Charter'],
  'Autonomous AI Sector': ['Continuum', 'Lattice', 'Directive', 'Core', 'Matrix', 'Consensus', 'Array'],
  'Free Trade Enclave': ['League', 'Freeport', 'Concordat', 'Exchange', 'Maritime Pact', 'Hanse', 'Coalition'],
  'Unclaimed Wasteland': ['Frontier', 'Exclusion', 'Badlands', 'Drift', 'March', 'Reach', 'Buffer'],
};

const DOCTRINES: Record<FactionArchetype, string[]> = {
  'Nation-State': [
    'Constitutional technocracy prioritizing resilient infrastructure and civic defense.',
    'Federated maritime-continental polity bound by shared orbital transit treaties.',
    'Post-climate reconstruction state focused on hydrological sovereignty.',
  ],
  'Megacorp Zone': [
    'Extractive logistics charter administering sovereign industrial and launch corridors.',
    'Vertically integrated syndicate governing arcologies, power grids, and rare-earth rights.',
    'Off-world capital consortium leasing planetary territory for high-yield manufacturing.',
  ],
  'Autonomous AI Sector': [
    'Distributed machine-governance lattice optimizing thermal efficiency and compute throughput.',
    'Self-maintaining infrastructural custodian zone regulating automated transit and grids.',
    'Algorithmic stewardship enclave operating low-latency research and orbital telemetry.',
  ],
  'Free Trade Enclave': [
    'Neutral port-state confederation brokering tariffs, shipping lanes, and orbital slots.',
    'Decentralized mercantile league anchored around coastal hubs and open data exchanges.',
  ],
  'Unclaimed Wasteland': [
    'Loosely policed buffer territory populated by salvage crews and independent stations.',
    'Hazardous autonomous reach outside formal treaty jurisdiction.',
  ],
};

function makeRoot(rng: SeededRNG, preset: PresetId): string {
  if (preset === 'future_earth') {
    return rng.pick(TERRAN_SYLLABLES_A) + rng.pick(TERRAN_SYLLABLES_B);
  }
  if (preset === 'exoplanet') {
    return rng.pick(EXO_SYLLABLES_A) + rng.pick(EXO_SYLLABLES_B);
  }
  if (preset === 'ecumenopolis') {
    return rng.pick(ECU_PREFIXES);
  }
  return rng.pick(ALIEN_SYLLABLES_A) + rng.pick(ALIEN_SYLLABLES_B);
}

export function generateRiverName(rng: SeededRNG, preset: PresetId, used: Set<string>): string {
  const root = makeRoot(rng, preset);
  const base = preset === 'ecumenopolis' ? `${root} Canal` : `${root} River`;
  let name = base;
  for (let suffix = 2; used.has(name); suffix++) name = `${base} ${suffix}`;
  used.add(name);
  return name;
}

export function generateWorldName(rng: SeededRNG, preset: PresetId): string {
  if (preset === 'future_earth') {
    const names = ['Terra Nova', 'Sol III — Meridian', 'Earth (Post-Holocene)', 'Gaia Tertius', 'New Tellus'];
    return rng.chance(0.45) ? rng.pick(names) : `Terra ${makeRoot(rng, preset)}`;
  }
  if (preset === 'exoplanet') {
    const roman = ['II', 'III', 'IV', 'V', 'VI', 'b', 'c', 'd'];
    return `${makeRoot(rng, preset)} ${rng.pick(roman)}`;
  }
  if (preset === 'ecumenopolis') {
    const suf = ['Prime', 'Core', 'Majoris', 'IX', 'Central', 'Citadel'];
    return `${rng.pick(ECU_PREFIXES)} ${rng.pick(suf)}`;
  }
  const cat = ['GL', 'KEP', 'TAU', 'TR', 'HD', 'LHS'];
  return `${makeRoot(rng, preset)} (${rng.pick(cat)}-${rng.int(104, 988)}${rng.pick(['b', 'c', 'd', 'e'])})`;
}

export function generateLandmassName(
  rng: SeededRNG,
  preset: PresetId,
  kind: LandmassKind,
  used: Set<string>
): string {
  for (let attempt = 0; attempt < 24; attempt++) {
    const root = makeRoot(rng, preset);
    let name = root;
    if (kind === 'continent') {
      if (preset === 'ecumenopolis') {
        name = `${root} ${rng.pick(['Plate', 'Stratum', 'Quadrant', 'Superblock', 'Continent'])}`;
      } else if (preset === 'exoplanet') {
        name = `${root} ${rng.pick(['Terra', 'Planitia', 'Highlands', 'Regio', 'Massif'])}`;
      } else {
        name = rng.chance(0.6) ? root : `${root} ${rng.pick(['Major', 'Reach', 'Continent', 'Shield'])}`;
      }
    } else if (kind === 'island') {
      name =
        preset === 'ecumenopolis'
          ? `${root} ${rng.pick(['Deck', 'Platform', 'Atoll'])}`
          : `${root} ${rng.pick(['Isle', 'Archipelago', 'Atoll', 'Key', 'Craton'])}`;
    } else if (kind === 'ocean') {
      if (preset === 'ecumenopolis') name = `${root} ${rng.pick(['Coolant Sink', 'Abyssal Basin', 'Thermal Sea'])}`;
      else if (preset === 'alien_biosphere') name = `${root} ${rng.pick(['Expanse', 'Mare', 'Deep', 'Basin'])}`;
      else name = `${root} ${rng.pick(['Ocean', 'Expanse', 'Deep'])}`;
    } else if (kind === 'sea') {
      if (preset === 'ecumenopolis') name = `${root} ${rng.pick(['Reservoir', 'Sump', 'Basin'])}`;
      else name = `${root} ${rng.pick(['Sea', 'Gulf', 'Mare', 'Sound'])}`;
    } else {
      name = `${root} ${rng.pick(['Basin', 'Lake', 'Reservoir', 'Lacus'])}`;
    }
    if (!used.has(name)) {
      used.add(name);
      return name;
    }
  }
  const fallback = `Sector-${rng.int(100, 999)}`;
  used.add(fallback);
  return fallback;
}

export function generateFactionIdentity(
  rng: SeededRNG,
  archetype: FactionArchetype,
  used: Set<string>
): { name: string; shortCode: string; doctrine: string } {
  for (let attempt = 0; attempt < 30; attempt++) {
    const stem = rng.pick(FACTION_STEMS);
    const suffix = rng.pick(ARCHETYPE_SUFFIXES[archetype]);
    const name = `${stem} ${suffix}`;
    if (!used.has(name)) {
      used.add(name);
      const shortCode = (stem.slice(0, 2) + suffix.slice(0, 1)).toUpperCase();
      const doctrine = rng.pick(DOCTRINES[archetype]);
      return { name, shortCode, doctrine };
    }
  }
  const id = rng.int(10, 99);
  const name = `Sector ${id} ${rng.pick(ARCHETYPE_SUFFIXES[archetype])}`;
  used.add(name);
  return { name, shortCode: `S${id}`, doctrine: rng.pick(DOCTRINES[archetype]) };
}

export function generateSettlementName(
  rng: SeededRNG,
  preset: PresetId,
  tier: SettlementTier,
  used: Set<string>
): string {
  for (let attempt = 0; attempt < 32; attempt++) {
    let base: string;
    if (preset === 'future_earth') {
      base = rng.chance(0.62) ? rng.pick(CITY_ROOTS_TERRAN) : makeRoot(rng, preset);
    } else if (preset === 'exoplanet') {
      base = rng.chance(0.55) ? rng.pick(CITY_ROOTS_EXO) : makeRoot(rng, preset);
    } else if (preset === 'ecumenopolis') {
      base = `${rng.pick(ECU_PREFIXES)}-${rng.int(1, 99).toString().padStart(2, '0')}`;
    } else {
      base = rng.chance(0.5) ? rng.pick(CITY_ROOTS_ALIEN) : makeRoot(rng, preset);
    }

    let name = base;
    if (tier === 'Orbital Elevator') {
      name = `${base.replace(/-\d+$/, '')} ${rng.pick(['Tether', 'Spire', 'Anchor', 'Skyhook', 'Pillar'])}`;
    } else if (tier === 'Megacity') {
      if (preset === 'ecumenopolis') name = `Hive ${base}`;
      else if (rng.chance(0.28) && !base.startsWith('New ') && !base.startsWith('Port ')) {
        name = `New ${base}`;
      }
    } else if (tier === 'Arcology') {
      name = rng.chance(0.55) ? `${base} ${rng.pick(['Arc', 'Dome', 'Citadel', 'Vault'])}` : `Arc ${base}`;
    } else if (tier === 'Spaceport') {
      name = `${base.replace(/^Port /, '')} ${rng.pick(['Port', 'Launch', 'Starport', 'Terminal'])}`;
    } else if (tier === 'Seastead') {
      name = `${base} ${rng.pick(['Atoll', 'Platform', 'Drift', 'Rig', 'Pelagic'])}`;
    } else if (tier === 'Mining Outpost') {
      name = `${base} ${rng.pick(['Shaft', 'Claim', 'Works', 'Dig', 'Quarry'])}`;
    } else if (tier === 'Research Station') {
      name = `${base} ${rng.pick(['Station', 'Array', 'Lab', 'Observatory', 'Relay'])}`;
    } else if (tier === 'Terraforming Hub') {
      name = `${base} ${rng.pick(['Well', 'Processor', 'Basin', 'Sower', 'Atmo-Hub'])}`;
    }

    if (!used.has(name)) {
      used.add(name);
      return name;
    }
  }
  const fallback = `Node-${rng.int(100, 999)}`;
  used.add(fallback);
  return fallback;
}

export function generateMegaregionName(
  rng: SeededRNG,
  anchorA: string,
  anchorB: string,
  preset: PresetId
): string {
  const clean = (s: string) =>
    s
      .replace(/^(New|Port|Hive|Arc|San)\s+/i, '')
      .replace(/\s+(Tether|Spire|Anchor|Arc|Dome|Port|Citadel|Terminal|Starport)$/i, '')
      .split(/[\s-]/)[0];
  const a = clean(anchorA).slice(0, 4);
  const b = clean(anchorB).slice(0, 4);
  const suffix =
    preset === 'ecumenopolis'
      ? rng.pick(['Super-Sprawl', 'Mega-Stratum', 'Axis'])
      : rng.pick(['Corridor', 'Megaregion', 'Conurbation', 'Belt']);
  return `${a}–${b} ${suffix}`;
}
