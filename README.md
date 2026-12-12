# MERIDIAN — Sci-Fi Map World Generator (Phase 1)

> **Phase 1: Planetary & Continent Cartography Engine** — A local-first, client-side, zero-backend **data-first** planetary world generator built with React, TypeScript, Vite, Tailwind CSS, `delaunator`, and HTML5 Canvas 2D.

Every generated planet produces a deterministic, relational, typed-array-backed `WorldState` object that serves as the single source of truth for both the 60fps interactive map renderer and downstream **City Generator** exports (`city_context.json`).

---

## Documentation

- **Canonical Schema:** [DATA_SCHEMA.md](./DATA_SCHEMA.md)
- **Project Wiki:** See the repository **Wiki** tab for Phase 1 architecture, simulation pipeline, and downstream integration notes.

---

## Key Features

- **Strict Data-First Architecture (`DATA_SCHEMA.md` & `src/engine/types.ts`)**
  - Unified `WorldState` (`meta`, `mesh`, `geophysics`, `environment`, `resources`, `factions`, `settlements`, `networks`).
  - Deterministic `Mulberry32` seeded PRNG — identical seed + preset + parameters always produce the exact same world.
- **4 Distinct Planetary Presets**
  1. **Future Earth / Post-Climate Terran** — Tectonic continents *or* **Grayscale Heightmap Image Importer**, real-time **Sea-Level Rise (`+0m` to `+70m`)** with dynamic lowland flooding, automatic **Mega-Seawall** protection around high-value coastal megacities, shifting **wet-bulb heat exclusion zones**, and **Megaregion Sprawl** corridors.
  2. **Colonized / Terraformed Exoplanet** — High-contrast ferric highlands, layered procedural impact craters (bowls, central peaks, raised rims), canyon rifts, localized breathable terraforming zones, and equator-biased orbital elevators/spaceports.
  3. **Ecumenopolis / Hive World** — Quantized plated continental sectors, rectilinear structural trenches, heat-sink coolant reservoirs, stacked hive spires, and dense super-transit arteries.
  4. **Alien / Exotic Biosphere** — Optional **Tidal Lock** mode (scorched substellar day side, frozen night side, habitable twilight terminator ring), exotic liquid seas, radiation belts, and alien biome distributions.
- **Systemic Simulation Pipeline (`src/engine/sim/`)**
  - `10,000–18,000` jittered Voronoi/Delaunay cells (clipped cleanly to the map frame with shared vertex indices and an O(1) spatial lookup index).
  - Hydrology (ocean flood-fill, inland lakes, slope, downhill flow, river flux accumulation, named landmasses).
  - Climate, breathability, hazards (radiation, toxic, wet-bulb heat, tectonic, cryo, solar scorch), and a 41-biome catalog.
  - Strategic resources (Water/Ice, Rare Earths, Geothermal, Solar Yield, Helium-3) + equatorial **Orbital Launch Efficiency** score.
  - Weighted **Dijkstra** flood-fill for organic, geographically logical faction borders across 5 archetypes (`Nation-State`, `Megacorp Zone`, `Autonomous AI Sector`, `Free Trade Enclave`, `Unclaimed Wasteland`).
  - Data-driven placement of 8 settlement tiers + **Megaregion Sprawl** corridor clustering.
  - **A\*** pathfinding for Maglev/Hyperloop and Maritime/Sub-sea shipping lanes, plus Sub-orbital flight arcs and Mega-Seawall edge extraction.
- **Downstream City Generator Contract (`city_context.json`)**
  - Click any settlement to open the Inspector Panel with an interactive **0°–360° Bearing Compass Rose**, 8-sector cardinal neighbor matrix, full geographic/environmental/faction metadata, and one-click **Export City Context JSON**.
- **60fps Dual-Stage Canvas 2D Renderer (`src/engine/render/mapRenderer.ts`)**
  - Offscreen cached `2400×1200` Voronoi base raster (6 base modes: Biomes, Elevation, Factions, Hazards, Resources, Sprawl night-lights) with directional NW hillshading.
  - Live resolution-independent vector overlays (quadratic-smoothed coastlines & borders, tapered rivers, transit routes, sub-orbital arcs, mega-seawalls, tactical settlement glyphs, and non-overlapping screen-space LOD labels).
- **Exports & Persistence**
  - Full `world_state.json` export & re-import (with schema validation).
  - Single-settlement `city_context.json` export (+ copy/preview).
  - High-resolution `3200×1692` PNG map export with cartographic title plate.

---

## Project Layout

```
DATA_SCHEMA.md                    # Canonical WorldState & CityContextExport specification
src/
  engine/
    types.ts                      # Strict TypeScript schema definitions
    catalogs.ts                   # Biomes, hazards, resources, settlement tiers, preset defaults
    naming.ts                     # Deterministic procedural sci-fi naming system
    pipeline.ts                   # generateWorld() & incremental applySeaLevelUpdate()
    math/
      rng.ts                      # Seeded Mulberry32 PRNG
      noise.ts                    # Deterministic 2D/3D Simplex noise + cylindrical fBm/ridged
      priorityQueue.ts            # Binary min-heap for Dijkstra & A*
      geometry.ts                 # Polygon clipping, bearings, haversine, segment stitching
    sim/
      mesh.ts                     # Delaunator Voronoi graph + SpatialIndex
      geophysics.ts               # Elevation (4 presets + heightmap) & hydrology
      environment.ts              # Temperature (incl. tidal lock), moisture, hazards, biomes
      resources.ts                # Resource fields, orbital launch score, strategic deposits
      factionsAndSettlements.ts   # Tiered placement, Dijkstra expansion, sprawl, seawalls
      networks.ts                 # A* Maglev, Maritime/Sub-sea, Sub-orbital arcs
    io/
      cityContext.ts              # Self-contained CityContextExport builder
      serializer.ts               # world_state.json serialize/deserialize & heightmap loader
    render/
      mapRenderer.ts              # Cached offscreen raster + 60fps vector/LOD label renderer
  components/
    MapViewport.tsx               # Interactive pan/zoom canvas host
    ControlDrawer.tsx             # World config, layer toggles, data/I/O, rosters
    InspectorPanel.tsx            # Settlement & cell dossier + SVG bearing rose + JSON export
    TelemetryBar.tsx              # Hover telemetry readout, active legend, zoom controls
    SchemaModal.tsx               # In-app pipeline & schema overview
  App.tsx                         # Top-level application orchestration
```

## Running Locally

```bash
npm install
npm run dev
npm run build
```
