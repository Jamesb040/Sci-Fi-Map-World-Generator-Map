import { HeightmapInput, SCHEMA_VERSION, WorldState } from '../types';

export function serializeWorldState(world: WorldState): string {
  const payload = {
    schemaVersion: SCHEMA_VERSION,
    meta: world.meta,
    mesh: {
      cellCount: world.mesh.cellCount,
      projectionWidth: world.mesh.projectionWidth, regional: world.mesh.regional,
      width: world.mesh.width,
      height: world.mesh.height,
      centroids: Array.from(world.mesh.centroids),
      lat: Array.from(world.mesh.lat),
      lon: Array.from(world.mesh.lon),
      vertices: Array.from(world.mesh.vertices),
      cellVertices: world.mesh.cellVertices,
      neighbors: world.mesh.neighbors,
      edgeLengthsKm: world.mesh.edgeLengthsKm,
      cellAreaKm2: Array.from(world.mesh.cellAreaKm2),
      isBorder: Array.from(world.mesh.isBorder),
      isCoastal: Array.from(world.mesh.isCoastal),
      landmassId: Array.from(world.mesh.landmassId),
      landmasses: world.mesh.landmasses,
    },
    geophysics: {
      baseElevation: Array.from(world.geophysics.baseElevation),
      elevation: Array.from(world.geophysics.elevation),
      tectonicPlate: Array.from(world.geophysics.tectonicPlate),
      tectonicStress: Array.from(world.geophysics.tectonicStress),
      craterMask: Array.from(world.geophysics.craterMask),
      slope: Array.from(world.geophysics.slope),
      isWater: Array.from(world.geophysics.isWater),
      isFlooded: Array.from(world.geophysics.isFlooded),
      isSeawallProtected: Array.from(world.geophysics.isSeawallProtected),
      coastDistance: Array.from(world.geophysics.coastDistance),
      drainageElevation: Array.from(world.geophysics.drainageElevation),
      downhill: Array.from(world.geophysics.downhill),
      riverFlux: Array.from(world.geophysics.riverFlux),
      rivers: world.geophysics.rivers,
    },
    environment: {
      temperatureC: Array.from(world.environment.temperatureC),
      moisture: Array.from(world.environment.moisture),
      breathability: Array.from(world.environment.breathability),
      atmosphereStatus: Array.from(world.environment.atmosphereStatus),
      biomeId: Array.from(world.environment.biomeId),
      hazardType: Array.from(world.environment.hazardType),
      hazardIntensity: Array.from(world.environment.hazardIntensity),
      habitability: Array.from(world.environment.habitability),
    },
    resources: {
      waterIce: Array.from(world.resources.waterIce),
      rareEarths: Array.from(world.resources.rareEarths),
      geothermal: Array.from(world.resources.geothermal),
      solarYield: Array.from(world.resources.solarYield),
      helium3: Array.from(world.resources.helium3),
      orbitalLaunchScore: Array.from(world.resources.orbitalLaunchScore),
      deposits: world.resources.deposits,
    },
    factions: {
      cellFaction: Array.from(world.factions.cellFaction),
      list: world.factions.list,
    },
    settlements: {
      cellSettlement: Array.from(world.settlements.cellSettlement),
      cellUrbanDensity: Array.from(world.settlements.cellUrbanDensity),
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
  if (raw.schemaVersion === '1.2.0' || raw.schemaVersion === '1.3.0') {
    raw.meta.scope = 'planet'; raw.meta.regionBounds = null;
    raw.mesh.projectionWidth = raw.mesh.width;
    raw.networks.boundaryExits = [];
    for (const city of raw.settlements.list) city.isRegionalDetail = false;
    raw.networks.parkedRoutes ??= {};
    for (const item of [...raw.mesh.landmasses, ...raw.settlements.list, ...raw.factions.list]) {
      item.lore ??= '';
      item.isManual ??= false;
    }
    for (const city of raw.settlements.list) city.customTags ??= [];
    for (const route of raw.networks.routes) route.isManual ??= false;
  } else if (raw.schemaVersion !== SCHEMA_VERSION) {
    throw new Error(`Unsupported schemaVersion "${raw.schemaVersion}". Expected "${SCHEMA_VERSION}".`);
  }

  return {
    schemaVersion: SCHEMA_VERSION,
    meta: raw.meta,
    mesh: {
      cellCount: raw.mesh.cellCount,
      projectionWidth: raw.mesh.projectionWidth, regional: raw.mesh.regional,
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
      drainageElevation: new Float64Array(raw.geophysics.drainageElevation),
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
