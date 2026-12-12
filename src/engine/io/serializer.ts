import { HeightmapInput, SCHEMA_VERSION, WorldState } from '../types';

function roundFloatArray(arr: Float32Array, decimals = 2): number[] {
  const factor = Math.pow(10, decimals);
  const out = new Array<number>(arr.length);
  for (let i = 0; i < arr.length; i++) {
    out[i] = Math.round(arr[i] * factor) / factor;
  }
  return out;
}

export function serializeWorldState(world: WorldState): string {
  const payload = {
    schemaVersion: SCHEMA_VERSION,
    meta: world.meta,
    mesh: {
      cellCount: world.mesh.cellCount,
      width: world.mesh.width,
      height: world.mesh.height,
      centroids: roundFloatArray(world.mesh.centroids, 2),
      lat: roundFloatArray(world.mesh.lat, 3),
      lon: roundFloatArray(world.mesh.lon, 3),
      vertices: roundFloatArray(world.mesh.vertices, 2),
      cellVertices: world.mesh.cellVertices,
      neighbors: world.mesh.neighbors,
      edgeLengthsKm: world.mesh.edgeLengthsKm.map((r) => r.map((v) => Math.round(v * 10) / 10)),
      cellAreaKm2: roundFloatArray(world.mesh.cellAreaKm2, 1),
      isBorder: Array.from(world.mesh.isBorder),
      isCoastal: Array.from(world.mesh.isCoastal),
      landmassId: Array.from(world.mesh.landmassId),
      landmasses: world.mesh.landmasses,
    },
    geophysics: {
      baseElevation: roundFloatArray(world.geophysics.baseElevation, 1),
      elevation: roundFloatArray(world.geophysics.elevation, 1),
      tectonicPlate: Array.from(world.geophysics.tectonicPlate),
      tectonicStress: roundFloatArray(world.geophysics.tectonicStress, 3),
      craterMask: roundFloatArray(world.geophysics.craterMask, 3),
      slope: roundFloatArray(world.geophysics.slope, 3),
      isWater: Array.from(world.geophysics.isWater),
      isFlooded: Array.from(world.geophysics.isFlooded),
      isSeawallProtected: Array.from(world.geophysics.isSeawallProtected),
      coastDistance: Array.from(world.geophysics.coastDistance),
      downhill: Array.from(world.geophysics.downhill),
      riverFlux: roundFloatArray(world.geophysics.riverFlux, 1),
      rivers: world.geophysics.rivers,
    },
    environment: {
      temperatureC: roundFloatArray(world.environment.temperatureC, 1),
      moisture: roundFloatArray(world.environment.moisture, 3),
      breathability: roundFloatArray(world.environment.breathability, 3),
      atmosphereStatus: Array.from(world.environment.atmosphereStatus),
      biomeId: Array.from(world.environment.biomeId),
      hazardType: Array.from(world.environment.hazardType),
      hazardIntensity: roundFloatArray(world.environment.hazardIntensity, 3),
      habitability: roundFloatArray(world.environment.habitability, 3),
    },
    resources: {
      waterIce: roundFloatArray(world.resources.waterIce, 3),
      rareEarths: roundFloatArray(world.resources.rareEarths, 3),
      geothermal: roundFloatArray(world.resources.geothermal, 3),
      solarYield: roundFloatArray(world.resources.solarYield, 3),
      helium3: roundFloatArray(world.resources.helium3, 3),
      orbitalLaunchScore: roundFloatArray(world.resources.orbitalLaunchScore, 3),
      deposits: world.resources.deposits,
    },
    factions: {
      cellFaction: Array.from(world.factions.cellFaction),
      list: world.factions.list,
    },
    settlements: {
      cellSettlement: Array.from(world.settlements.cellSettlement),
      cellUrbanDensity: roundFloatArray(world.settlements.cellUrbanDensity, 3),
      list: world.settlements.list,
      megaregions: world.settlements.megaregions,
    },
    networks: world.networks,
  };
  return JSON.stringify(payload);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function deserializeWorldState(jsonText: string): WorldState {
  const raw = JSON.parse(jsonText);
  if (!raw || typeof raw !== 'object' || !raw.meta || !raw.mesh || !raw.geophysics) {
    throw new Error('Invalid world_state.json: missing required top-level sections.');
  }
  if (raw.schemaVersion !== SCHEMA_VERSION) {
    throw new Error(`Unsupported schemaVersion "${raw.schemaVersion}". Expected "${SCHEMA_VERSION}".`);
  }

  return {
    schemaVersion: SCHEMA_VERSION,
    meta: raw.meta,
    mesh: {
      cellCount: raw.mesh.cellCount,
      width: raw.mesh.width,
      height: raw.mesh.height,
      centroids: new Float32Array(raw.mesh.centroids),
      lat: new Float32Array(raw.mesh.lat),
      lon: new Float32Array(raw.mesh.lon),
      vertices: new Float32Array(raw.mesh.vertices),
      cellVertices: raw.mesh.cellVertices,
      neighbors: raw.mesh.neighbors,
      edgeLengthsKm: raw.mesh.edgeLengthsKm,
      cellAreaKm2: new Float32Array(raw.mesh.cellAreaKm2),
      isBorder: new Uint8Array(raw.mesh.isBorder),
      isCoastal: new Uint8Array(raw.mesh.isCoastal),
      landmassId: new Int32Array(raw.mesh.landmassId),
      landmasses: raw.mesh.landmasses,
    },
    geophysics: {
      baseElevation: new Float32Array(raw.geophysics.baseElevation),
      elevation: new Float32Array(raw.geophysics.elevation),
      tectonicPlate: new Uint8Array(raw.geophysics.tectonicPlate),
      tectonicStress: new Float32Array(raw.geophysics.tectonicStress),
      craterMask: new Float32Array(raw.geophysics.craterMask),
      slope: new Float32Array(raw.geophysics.slope),
      isWater: new Uint8Array(raw.geophysics.isWater),
      isFlooded: new Uint8Array(raw.geophysics.isFlooded),
      isSeawallProtected: new Uint8Array(raw.geophysics.isSeawallProtected),
      coastDistance: new Int16Array(raw.geophysics.coastDistance),
      downhill: new Int32Array(raw.geophysics.downhill),
      riverFlux: new Float32Array(raw.geophysics.riverFlux),
      rivers: raw.geophysics.rivers,
    },
    environment: {
      temperatureC: new Float32Array(raw.environment.temperatureC),
      moisture: new Float32Array(raw.environment.moisture),
      breathability: new Float32Array(raw.environment.breathability),
      atmosphereStatus: new Uint8Array(raw.environment.atmosphereStatus),
      biomeId: new Uint8Array(raw.environment.biomeId),
      hazardType: new Uint8Array(raw.environment.hazardType),
      hazardIntensity: new Float32Array(raw.environment.hazardIntensity),
      habitability: new Float32Array(raw.environment.habitability),
    },
    resources: {
      waterIce: new Float32Array(raw.resources.waterIce),
      rareEarths: new Float32Array(raw.resources.rareEarths),
      geothermal: new Float32Array(raw.resources.geothermal),
      solarYield: new Float32Array(raw.resources.solarYield),
      helium3: new Float32Array(raw.resources.helium3),
      orbitalLaunchScore: new Float32Array(raw.resources.orbitalLaunchScore),
      deposits: raw.resources.deposits,
    },
    factions: {
      cellFaction: new Int16Array(raw.factions.cellFaction),
      list: raw.factions.list,
    },
    settlements: {
      cellSettlement: new Int32Array(raw.settlements.cellSettlement),
      cellUrbanDensity: new Float32Array(raw.settlements.cellUrbanDensity),
      list: raw.settlements.list,
      megaregions: raw.settlements.megaregions,
    },
    networks: raw.networks,
  };
}

export function downloadTextFile(content: string, filename: string, mime = 'application/json'): void {
  const blob = new Blob([content], { type: mime });
  downloadBlob(blob, filename);
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function slugify(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48) || 'export';
}

export async function loadHeightmapFromFile(file: File): Promise<HeightmapInput> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Failed to decode heightmap image.'));
      el.src = url;
    });

    const maxW = 1024;
    const scale = Math.min(1, maxW / img.width);
    const w = Math.max(16, Math.round(img.width * scale));
    const h = Math.max(16, Math.round(img.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable.');
    ctx.drawImage(img, 0, 0, w, h);

    const imgData = ctx.getImageData(0, 0, w, h).data;
    const data = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) {
      const r = imgData[i * 4];
      const g = imgData[i * 4 + 1];
      const b = imgData[i * 4 + 2];
      // Perceptual luminance
      data[i] = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    }

    return { width: w, height: h, data, name: file.name };
  } finally {
    URL.revokeObjectURL(url);
  }
}
