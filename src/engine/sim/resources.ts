import { RESOURCE_META } from '../catalogs';
import { clamp, SimplexNoise } from '../math/noise';
import { SeededRNG } from '../math/rng';
import {
  GenerationParams,
  ResourceDeposit,
  ResourceType,
  WorldEnvironment,
  WorldGeophysics,
  WorldMesh,
  WorldResources,
} from '../types';

export function computeResources(
  mesh: WorldMesh,
  geo: WorldGeophysics,
  env: WorldEnvironment,
  params: GenerationParams,
  substellarLon: number,
  rng: SeededRNG
): WorldResources {
  const N = mesh.cellCount;
  const waterIce = new Float32Array(N);
  const rareEarths = new Float32Array(N);
  const geothermal = new Float32Array(N);
  const solarYield = new Float32Array(N);
  const helium3 = new Float32Array(N);
  const orbitalLaunchScore = new Float32Array(N);

  const nRee = new SimplexNoise(rng.fork('ree'));
  const nGeo = new SimplexNoise(rng.fork('geo'));
  const nHe3 = new SimplexNoise(rng.fork('he3'));
  const nIce = new SimplexNoise(rng.fork('ice'));

  const subLonRad = (substellarLon * Math.PI) / 180;

  for (let i = 0; i < N; i++) {
    const u = mesh.regional ? (mesh.lon[i]+180)/360 : mesh.centroids[i * 2] / mesh.width;
    const v = mesh.regional ? (90-mesh.lat[i])/180 : mesh.centroids[i * 2 + 1] / mesh.height;
    const lat = mesh.lat[i];
    const lon = mesh.lon[i];
    const absLat = Math.abs(lat);
    const elev = geo.elevation[i];
    const w = geo.isWater[i];
    const temp = env.temperatureC[i];
    const moist = env.moisture[i];

    // Water / Ice
    const iceNoise = nIce.fbmCyl(u, v, 7, 3.5, 3) * 0.5 + 0.5;
    let wi = 0;
    if (w !== 0) {
      wi = params.preset === 'alien_biosphere' ? 0.35 : 0.85;
    } else {
      const cryo = clamp((-temp - 2) / 38, 0, 1);
      const river = clamp(geo.riverFlux[i] / 90, 0, 0.75);
      const craterTrap = geo.craterMask[i] * (temp < 0 ? 0.65 : 0.15);
      wi = clamp(cryo * 0.65 + river * 0.5 + moist * 0.28 + craterTrap + (iceNoise - 0.5) * 0.25, 0, 1);
    }
    waterIce[i] = wi;

    // Rare Earths (tectonic belts, crater rims, highlands)
    const reeN = Math.pow(clamp(nRee.fbmCyl(u, v, 9.5, 4.8, 4) * 0.5 + 0.5, 0, 1), 1.8);
    const ree =
      w === 1 && elev < -600
        ? reeN * 0.35
        : clamp(
            reeN * 0.72 + geo.tectonicStress[i] * 0.38 + geo.craterMask[i] * 0.34 + (elev > 1600 ? 0.16 : 0),
            0,
            1
          );
    rareEarths[i] = ree;

    // Geothermal (tectonic boundaries & rifts)
    const geoN = nGeo.fbmCyl(u, v, 8, 4, 3) * 0.5 + 0.5;
    geothermal[i] = clamp(
      Math.pow(geo.tectonicStress[i], 1.25) * 0.82 + (geoN > 0.68 ? (geoN - 0.68) * 1.6 : 0),
      0,
      1
    );

    // Solar Yield
    let insol = Math.cos((absLat / 90) * (Math.PI * 0.5));
    if (params.preset === 'alien_biosphere' && params.tidalLock) {
      const latRad = (lat * Math.PI) / 180;
      const lonRad = (lon * Math.PI) / 180;
      insol = clamp(Math.cos(latRad) * Math.cos(lonRad - subLonRad), 0, 1);
    }
    const clearSky = 1 - moist * 0.55;
    const altGain = elev > 0 ? clamp(elev / 6000, 0, 0.18) : 0;
    solarYield[i] = w === 0 ? clamp(Math.pow(insol, 1.1) * clearSky * 1.12 + altGain, 0, 1) : 0.08;

    // Helium-3 (regolith exposed to solar wind / thin atmosphere)
    const heN = Math.pow(clamp(nHe3.fbmCyl(u, v, 8.2, 4.1, 3) * 0.5 + 0.5, 0, 1), 1.9);
    const atmoThin = 1 - env.breathability[i];
    const presetHe =
      params.preset === 'exoplanet'
        ? 1.0
        : params.preset === 'alien_biosphere'
        ? 0.85
        : params.preset === 'ecumenopolis'
        ? 0.45
        : 0.28;
    helium3[i] =
      w === 0
        ? clamp((heN * 0.75 + atmoThin * 0.42 + geo.craterMask[i] * 0.25) * presetHe, 0, 1)
        : 0;

    // Equatorial Orbital Launch Efficiency Score
    const eqBonus = Math.pow(Math.cos((absLat / 90) * (Math.PI * 0.5)), 3.2);
    const elevBonus = elev > 0 ? clamp(elev / 5000, 0, 0.22) : -0.15;
    const flatBonus = (1 - geo.slope[i]) * 0.12;
    const hazPenalty = env.hazardIntensity[i] * 0.25;
    const waterPenalty = w === 0 ? 0 : 0.35;
    orbitalLaunchScore[i] = clamp(eqBonus * 0.86 + elevBonus + flatBonus - hazPenalty - waterPenalty, 0, 1);
  }

  // Curate discrete strategic deposit nodes with minimum spacing
  const deposits: ResourceDeposit[] = [];
  const types: Array<{ type: ResourceType; arr: Float32Array; count: number; minVal: number; landOnly: boolean }> = [
    { type: 'rare_earths', arr: rareEarths, count: 16, minVal: 0.62, landOnly: true },
    { type: 'geothermal', arr: geothermal, count: 12, minVal: 0.58, landOnly: true },
    { type: 'water_ice', arr: waterIce, count: 12, minVal: 0.66, landOnly: true },
    { type: 'solar', arr: solarYield, count: 10, minVal: 0.72, landOnly: true },
    {
      type: 'helium3',
      arr: helium3,
      count: params.preset === 'exoplanet' || params.preset === 'alien_biosphere' ? 14 : 6,
      minVal: 0.42,
      landOnly: true,
    },
  ];

  const minSpacing = 68;
  const minSpacing2 = minSpacing * minSpacing;
  let depId = 0;

  for (const spec of types) {
    const candidates: number[] = [];
    for (let i = 0; i < N; i++) {
      if (spec.landOnly && geo.isWater[i] !== 0) continue;
      if (mesh.isBorder[i]) continue;
      if (spec.arr[i] >= spec.minVal) candidates.push(i);
    }
    candidates.sort((a, b) => spec.arr[b] - spec.arr[a]);

    let placed = 0;
    for (let c = 0; c < candidates.length && placed < spec.count; c++) {
      const id = candidates[c];
      const cx = mesh.centroids[id * 2];
      const cy = mesh.centroids[id * 2 + 1];
      let tooClose = false;
      for (let d = 0; d < deposits.length; d++) {
        const dc = deposits[d].cellId;
        const dx = mesh.centroids[dc * 2] - cx;
        const dy = mesh.centroids[dc * 2 + 1] - cy;
        const req = deposits[d].type === spec.type ? minSpacing2 * 1.6 : minSpacing2 * 0.45;
        if (dx * dx + dy * dy < req) {
          tooClose = true;
          break;
        }
      }
      if (tooClose) continue;
      placed++;
      deposits.push({
        id: depId++,
        cellId: id,
        type: spec.type,
        richness: Math.round(spec.arr[id] * 100) / 100,
        label: `${RESOURCE_META[spec.type].short}-${String(placed).padStart(2, '0')}`,
      });
    }
  }

  return {
    waterIce,
    rareEarths,
    geothermal,
    solarYield,
    helium3,
    orbitalLaunchScore,
    deposits,
  };
}
