import { BIOME_CATALOG, BiomeId } from '../catalogs';
import { clamp, SimplexNoise, smoothstep } from '../math/noise';
import { SeededRNG } from '../math/rng';
import {
  AtmosphereStatus,
  GenerationParams,
  HazardType,
  WorldEnvironment,
  WorldGeophysics,
  WorldMesh,
} from '../types';

export interface TerraformSeed {
  u: number;
  v: number;
  r: number;
}

export function generateTerraformSeeds(params: GenerationParams, rng: SeededRNG): TerraformSeed[] {
  if (params.preset !== 'exoplanet' || params.terraformingProgress <= 0.01) return [];
  const count = 4 + Math.round(params.terraformingProgress * 8);
  const seeds: TerraformSeed[] = [];
  for (let i = 0; i < count; i++) {
    seeds.push({
      u: rng.range(0.06, 0.94),
      v: rng.range(0.22, 0.78),
      r: rng.range(0.09, 0.2) * (0.55 + params.terraformingProgress * 0.75),
    });
  }
  return seeds;
}

export function computeEnvironment(
  mesh: WorldMesh,
  geo: WorldGeophysics,
  params: GenerationParams,
  seaLevelOffsetM: number,
  substellarLon: number,
  rng: SeededRNG,
  terraformSeeds: TerraformSeed[],
  existing?: WorldEnvironment
): WorldEnvironment {
  const N = mesh.cellCount;
  const env: WorldEnvironment = existing ?? {
    temperatureC: new Float32Array(N),
    moisture: new Float32Array(N),
    breathability: new Float32Array(N),
    atmosphereStatus: new Uint8Array(N),
    biomeId: new Uint8Array(N),
    hazardType: new Uint8Array(N),
    hazardIntensity: new Float32Array(N),
    habitability: new Float32Array(N),
  };

  const moistNoise = new SimplexNoise(rng.fork('moist'));
  const radNoise = new SimplexNoise(rng.fork('rad'));
  const toxNoise = new SimplexNoise(rng.fork('tox'));
  const tempNoise = new SimplexNoise(rng.fork('temp'));

  // On Future Earth, sea-level rise couples with global warming (0m -> +0°C, 70m -> +6.2°C)
  const coupledWarming =
    params.preset === 'future_earth' ? params.warmingOffsetC + seaLevelOffsetM * 0.088 : params.warmingOffsetC;

  const subLonRad = (substellarLon * Math.PI) / 180;

  for (let i = 0; i < N; i++) {
    const x = mesh.centroids[i * 2];
    const y = mesh.centroids[i * 2 + 1];
    const u = mesh.regional ? (mesh.lon[i]+180)/360 : x / mesh.width;
    const v = mesh.regional ? (90-mesh.lat[i])/180 : y / mesh.height;
    const lat = mesh.lat[i];
    const lon = mesh.lon[i];
    const absLat = Math.abs(lat);
    const elev = geo.elevation[i];
    const w = geo.isWater[i];
    const coastDist = Math.max(0, geo.coastDistance[i]);

    // 1. Temperature (°C)
    let temp = 0;
    const tJitter = tempNoise.fbmCyl(u, v, 5.0, 2.5, 3) * 4.5;

    if (params.preset === 'alien_biosphere' && params.tidalLock) {
      const latRad = (lat * Math.PI) / 180;
      const lonRad = (lon * Math.PI) / 180;
      const cosAng = Math.cos(latRad) * Math.cos(lonRad - subLonRad);
      // cosAng = +1 at substellar noon, 0 at terminator, -1 at antistellar midnight
      temp = 10 + cosAng * 88 + tJitter * 1.4;
      if (elev > 0) temp -= (elev / 1000) * 5.2;
    } else {
      const insolation = Math.cos((absLat / 90) * (Math.PI * 0.5));
      const baseEq =
        params.preset === 'exoplanet'
          ? 16 + params.terraformingProgress * 12
          : params.preset === 'ecumenopolis'
          ? 30
          : params.preset === 'alien_biosphere'
          ? 24
          : 29;
      const poleDrop = params.preset === 'ecumenopolis' ? 34 : params.preset === 'exoplanet' ? 62 : 54;
      temp = baseEq - (1 - Math.pow(insolation, 1.15)) * poleDrop + coupledWarming + tJitter;
      // Elevation lapse rate (~6.2°C per km)
      if (elev > 0) temp -= (elev / 1000) * 6.2;
      // Ocean thermal moderation
      if (w !== 0) temp = temp * 0.78 + 8 * 0.22;
      // Ecumenopolis waste heat in deep trenches/foundries
      if (params.preset === 'ecumenopolis' && elev > 0 && elev < 900) {
        temp += 8;
      }
    }
    const climate = mesh.regional?.climate[i];
    if (climate && climate.water === !!w) {
      const lapse = w ? 0 : (elev-climate.elevation)*0.0062;
      const warming = params.preset === 'future_earth' ? (seaLevelOffsetM-mesh.regional!.seaLevel)*0.088 : 0;
      temp = 0.78*(climate.temperature-lapse+warming) + 0.22*temp;
    }
    env.temperatureC[i] = Math.round(temp * 10) / 10;

    // 2. Moisture (0..1)
    let moist = 0;
    if (w !== 0) {
      moist = 1;
    } else {
      const mNoise = moistNoise.fbmCyl(u, v, 6.2, 3.2, 4) * 0.28;
      // Hadley cell bands: wet equator, dry subtropics (~26°), wet mid-lats (~52°), dry poles
      let band = 0.55;
      if (params.preset === 'alien_biosphere' && params.tidalLock) {
        // Moisture concentrates in the twilight terminator ring
        const latRad = (lat * Math.PI) / 180;
        const lonRad = (lon * Math.PI) / 180;
        const cosAng = Math.cos(latRad) * Math.cos(lonRad - subLonRad);
        band = Math.exp(-Math.pow(cosAng / 0.34, 2)) * 0.85 + 0.08;
      } else {
        const eqWet = Math.exp(-Math.pow(absLat / 14, 2)) * 0.42;
        const subDry = Math.exp(-Math.pow((absLat - 27) / 10, 2)) * 0.42;
        const midWet = Math.exp(-Math.pow((absLat - 52) / 13, 2)) * 0.26;
        band = 0.48 + eqWet - subDry + midWet;
      }
      const coastMoist = Math.exp(-coastDist / 14) * 0.42;
      const riverBonus = clamp(geo.riverFlux[i] / 120, 0, 0.28);
      const orographic = elev > 2600 ? -0.18 : 0;
      const warmingDry =
        params.preset === 'future_earth' && absLat > 16 && absLat < 44
          ? -seaLevelOffsetM * 0.0022
          : 0;
      const presetScale =
        params.preset === 'exoplanet'
          ? 0.35 + params.terraformingProgress * 0.55
          : params.preset === 'ecumenopolis'
          ? 0.25
          : 1.0;
      moist = clamp((band + coastMoist + mNoise + riverBonus + orographic + warmingDry) * presetScale, 0.02, 1);
    }
    if (climate && !w && !climate.water) moist = climate.moisture*0.72+moist*0.28;
    env.moisture[i] = moist;

    // 3. Breathability & Atmosphere Status
    let breath = 1;
    let atmo: number = AtmosphereStatus.Breathable;
    let tfField = 0;

    if (params.preset === 'future_earth') {
      breath = clamp(1 - Math.max(0, elev - 2800) / 7000, 0.2, 1);
      atmo = elev > 4200 ? AtmosphereStatus.Thin : AtmosphereStatus.Breathable;
    } else if (params.preset === 'exoplanet') {
      for (let s = 0; s < terraformSeeds.length; s++) {
        const ts = terraformSeeds[s];
        let du = Math.abs(u - ts.u);
        if (du > 0.5) du = 1 - du;
        du *= 2.0;
        const dv = v - ts.v;
        const d = Math.hypot(du, dv);
        if (d < ts.r) {
          tfField = Math.max(tfField, 1 - smoothstep(ts.r * 0.25, ts.r, d));
        }
      }
      const lowBonus = elev < 1400 ? 0.25 * params.terraformingProgress : 0;
      const coastBonus = w === 0 ? Math.exp(-coastDist / 6) * 0.22 * params.terraformingProgress : 0;
      breath = clamp(0.08 + tfField * 0.78 + lowBonus + coastBonus - Math.max(0, elev - 2400) / 8000, 0.02, 0.96);
      if (breath >= 0.68) atmo = AtmosphereStatus.Breathable;
      else if (breath >= 0.42) atmo = AtmosphereStatus.Thin;
      else if (breath >= 0.2) atmo = AtmosphereStatus.Toxic;
      else atmo = AtmosphereStatus.Vacuum;
    } else if (params.preset === 'ecumenopolis') {
      breath = elev > 2200 ? 0.86 : elev > 800 ? 0.64 : 0.34;
      atmo = elev > 2200 ? AtmosphereStatus.Breathable : elev > 500 ? AtmosphereStatus.Filtered : AtmosphereStatus.Toxic;
    } else {
      // Alien biosphere
      const inTemperate = temp > -12 && temp < 34;
      breath = inTemperate ? clamp(0.35 + moist * 0.35, 0.2, 0.7) : 0.12;
      if (temp > 55) atmo = AtmosphereStatus.Corrosive;
      else if (inTemperate && moist > 0.45) atmo = AtmosphereStatus.Filtered;
      else atmo = AtmosphereStatus.Toxic;
    }
    env.breathability[i] = breath;
    env.atmosphereStatus[i] = atmo;

    // 4. Hazards (dominant hazard & intensity)
    let hType: number = HazardType.None;
    let hInt = 0;

    const rField = (radNoise.fbmCyl(u, v, 4.5, 2.4, 3) * 0.5 + 0.5);
    const radBelt =
      params.preset === 'alien_biosphere'
        ? Math.exp(-Math.pow((absLat - 48) / 14, 2)) * 0.7 + rField * 0.45
        : rField;
    const radVal = clamp((radBelt - 0.52) * 2.2 * params.radiationLevel * 1.4, 0, 1);
    if (radVal > hInt && radVal > 0.22) {
      hType = HazardType.Radiation;
      hInt = radVal;
    }

    const tField = toxNoise.fbmCyl(u, v, 7.2, 3.6, 3) * 0.5 + 0.5;
    let toxVal = 0;
    if (params.preset === 'ecumenopolis' && w === 0 && elev < 900) {
      toxVal = clamp((tField - 0.35) * 1.4, 0, 0.92);
    } else if (params.preset === 'alien_biosphere' && w === 0) {
      toxVal = clamp((tField - 0.58) * 1.9, 0, 0.88);
    } else if (params.preset === 'future_earth' && w === 0 && tField > 0.82) {
      toxVal = clamp((tField - 0.82) * 3.8, 0, 0.72);
    }
    if (toxVal > hInt && toxVal > 0.24) {
      hType = HazardType.Toxic;
      hInt = toxVal;
    }

    // Wet-bulb heat exclusion (critical on Future Earth as warming / sea level rises!)
    if (w === 0 && temp > 29 && moist > 0.38) {
      // Simplified wet-bulb proxy: at 32°C & 0.8 moisture -> ~31°C WB; lethal > 33°C WB
      const wb = temp - (1 - moist) * 14.5;
      if (wb > 28.2) {
        const wbInt = clamp((wb - 28.2) / 7.5, 0, 1);
        if (wbInt > hInt && wbInt > 0.18) {
          hType = HazardType.WetBulbHeat;
          hInt = wbInt;
        }
      }
    }

    // Tectonic instability along active ridges
    if (geo.tectonicStress[i] > 0.68 && w === 0) {
      const tecInt = clamp((geo.tectonicStress[i] - 0.68) / 0.32, 0, 0.95);
      if (tecInt > hInt && tecInt > 0.25) {
        hType = HazardType.Tectonic;
        hInt = tecInt;
      }
    }

    // Extreme thermal hazards (esp. tidal lock)
    if (temp > 52 && w === 0) {
      const sc = clamp((temp - 52) / 48, 0, 1);
      if (sc > hInt) {
        hType = HazardType.SolarScorch;
        hInt = sc;
      }
    } else if (temp < -38 && w === 0) {
      const cr = clamp((-38 - temp) / 55, 0, 1);
      if (cr > hInt) {
        hType = HazardType.CryoExtreme;
        hInt = cr;
      }
    }

    env.hazardType[i] = hType;
    env.hazardIntensity[i] = hInt;

    // 5. Biome classification
    let biome: number = BiomeId.Ocean;
    if (w === 1) {
      // Stage 2 hard invariant: ocean cells ALWAYS resolve to a liquid biome.
      if (params.preset === 'ecumenopolis') {
        biome = BiomeId.CoolantReservoir;
      } else if (temp < -42) {
        biome = BiomeId.FrozenSea;
      } else if (geo.isFlooded[i]) {
        biome = biome === BiomeId.FrozenSea ? BiomeId.FrozenSea : BiomeId.InundatedOcean;
      } else if (params.preset === 'alien_biosphere') {
        biome = temp > 58 ? BiomeId.BrineSea : BiomeId.ExoticSea;
      } else if (params.preset === 'exoplanet') {
        if (elev > -160) biome = BiomeId.CoastalShelf;
        else if (elev > -2600) biome = BiomeId.BrineSea;
        else biome = BiomeId.DeepOcean;
      } else if (elev > -220) {
        biome = BiomeId.CoastalShelf;
      } else if (elev > -2800) {
        biome = BiomeId.Ocean;
      } else {
        biome = BiomeId.DeepOcean;
      }
    } else if (w === 2) {
      biome =
        params.preset === 'ecumenopolis'
          ? BiomeId.CoolantReservoir
          : temp < -30
          ? BiomeId.FrozenSea
          : BiomeId.InlandLake;
    } else if (params.preset === 'future_earth') {
      if (hType === HazardType.WetBulbHeat && hInt > 0.42) {
        biome = BiomeId.WetBulbExclusion;
      } else if (temp < -10 || (elev > 4400 && temp < 0)) {
        biome = BiomeId.PolarIce;
      } else if (elev > 3000) {
        biome = BiomeId.Alpine;
      } else if (temp < 1) {
        biome = BiomeId.Tundra;
      } else if (temp < 9) {
        biome = moist > 0.36 ? BiomeId.BorealForest : BiomeId.AridSteppe;
      } else if (temp < 21) {
        if (moist < 0.24) biome = BiomeId.Desert;
        else if (moist < 0.38) biome = BiomeId.AridSteppe;
        else if (moist < 0.56) biome = BiomeId.Grassland;
        else if (elev < 45 && coastDist <= 2 && moist > 0.68) biome = BiomeId.Wetland;
        else biome = BiomeId.TemperateForest;
      } else {
        if (moist < 0.25) biome = BiomeId.Desert;
        else if (moist < 0.42) biome = BiomeId.AridSteppe;
        else if (moist < 0.6) biome = BiomeId.Savanna;
        else if (elev < 40 && coastDist <= 2) biome = BiomeId.Wetland;
        else biome = BiomeId.TropicalRainforest;
      }
    } else if (params.preset === 'exoplanet') {
      if (temp < -28 || absLat > 78) {
        biome = BiomeId.GlacialFrost;
      } else if (breath > 0.62 && moist > 0.38 && temp > 2) {
        biome = moist > 0.58 ? BiomeId.TerraformedForest : BiomeId.TerraformedSteppe;
      } else if (breath > 0.46 && moist > 0.28 && temp > -2) {
        biome = BiomeId.TerraformedSteppe;
      } else if (geo.craterMask[i] > 0.42) {
        biome = BiomeId.CraterBasin;
      } else if (geo.tectonicStress[i] > 0.58 || elev > 4600) {
        biome = BiomeId.BasaltRift;
      } else if (elev > 2200) {
        biome = BiomeId.RustHighland;
      } else {
        biome = BiomeId.RegolithPlain;
      }
    } else if (params.preset === 'ecumenopolis') {
      if (elev < 350 || geo.tectonicStress[i] > 0.52) {
        biome = BiomeId.StructuralTrench;
      } else if (elev > 2550) {
        biome = BiomeId.HiveSpireCore;
      } else if (elev > 1650) {
        biome = BiomeId.HabitationTier;
      } else if (absLat < 22 && tField < 0.45) {
        biome = BiomeId.SolarCollectorArray;
      } else if (tField > 0.62) {
        biome = BiomeId.IndustrialFoundry;
      } else if (Math.abs(((u * 14) % 1) - 0.5) < 0.08 || Math.abs(((v * 7) % 1) - 0.5) < 0.08) {
        biome = BiomeId.TransitDeck;
      } else {
        biome = BiomeId.PlatedSector;
      }
    } else {
      // Alien biosphere
      if (hType === HazardType.Radiation && hInt > 0.58) {
        biome = BiomeId.IrradiatedBarrens;
      } else if (temp > 52) {
        biome = BiomeId.ScorchedObsidian;
      } else if (temp > 30) {
        biome = moist > 0.45 ? BiomeId.AmberCanopy : BiomeId.SulfurBadlands;
      } else if (temp < -34) {
        biome = BiomeId.CryoNitrogenPlain;
      } else if (temp < -12) {
        biome = BiomeId.CrystallineWaste;
      } else {
        if (moist > 0.62) biome = BiomeId.BioluminescentMarsh;
        else if (moist > 0.42) biome = BiomeId.TwilightMycelium;
        else if (moist > 0.26) biome = BiomeId.AmberCanopy;
        else biome = BiomeId.CrystallineWaste;
      }
    }

    // Defensive invariant: no liquid cell may ever carry a terrestrial biome classification.
    if (w !== 0 && BIOME_CATALOG[biome]?.category !== 'water') {
      biome =
        w === 2
          ? temp < -30
            ? BiomeId.FrozenSea
            : BiomeId.InlandLake
          : params.preset === 'ecumenopolis'
          ? BiomeId.CoolantReservoir
          : temp < -42
          ? BiomeId.FrozenSea
          : geo.isFlooded[i]
          ? BiomeId.InundatedOcean
          : params.preset === 'alien_biosphere'
          ? BiomeId.ExoticSea
          : BiomeId.Ocean;
    }

    env.biomeId[i] = biome;

    // 6. Composite habitability
    const bDef = BIOME_CATALOG[biome];
    const tempComfort = clamp(1 - Math.abs(temp - 16) / 36, 0, 1);
    const slopePenalty = geo.slope[i] * 0.35;
    const hab =
      w === 0
        ? clamp(
            bDef.habitabilityBase * 0.48 +
              breath * 0.28 +
              tempComfort * 0.24 -
              hInt * 0.48 -
              slopePenalty,
            0.02,
            1
          )
        : clamp(bDef.habitabilityBase * (1 - hInt * 0.5), 0.01, 0.28);
    env.habitability[i] = hab;
  }

  return env;
}
