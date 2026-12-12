# MERIDIAN — Canonical Data Schema (`WorldState` v1.4.0)

> **Philosophy:** *Data First, Visuals Second.* Every generated world is represented by a single, deterministic, relational `WorldState` object. All simulation modules read from and mutate this object in strict pipeline order. The renderer and all exporters are pure projections of `WorldState`.

---

## 1. Coordinate System & Units

| Property | Convention |
| --- | --- |
| World canvas space | Equirectangular `width = 2000`, `height = 1000` (2:1 aspect ratio) on planets. A regional crop keeps its own local width/height at the same degrees-per-unit scale and records the parent frame in `meta.regionBounds` |
| Longitude (`lon`) | `[-180, +180]` degrees, linear in `x`: `lon = (x / width) * 360 - 180` |
| Latitude (`lat`) | `[+90, -90]` degrees, inverted in `y`: `lat = 90 - (y / height) * 180` |
| Elevation | Meters (`m`). `baseElevation` is relative to datum `0m`; `elevation = baseElevation - meta.seaLevelOffsetM` |
| Distance / Area | Kilometers (`km`) and `km²`, scaled from `meta.planetRadiusKm` (default `6,371 km` for Terran) |
| Bearings | Compass azimuth in degrees `[0, 360)`: `0° = North`, `90° = East`, `180° = South`, `270° = West` |
| Determinism | Seeded `Mulberry32` PRNG initialized via 32-bit hash of `meta.seed`. Identical `GenerationParams` + optional heightmap reproduce initial geography and entities (timing metadata excluded); authored changes require a saved world |

---

## 2. Top-Level `WorldState` Structure

```ts
interface WorldState {
  schemaVersion: '1.4.0';
  meta: WorldMeta;
  mesh: WorldMesh;
  geophysics: WorldGeophysics;
  environment: WorldEnvironment;
  resources: WorldResources;
  factions: WorldFactions;
  settlements: WorldSettlements;
  networks: WorldNetworks;
}
```

### 2.1 `meta: WorldMeta`
Global planetary identity and reproducible generation parameters.
- `name: string` — Editable world designation. Both name and epoch year are independent of generation parameters.
- `seed: string` — Canonical seed string.
- `preset: 'future_earth' | 'exoplanet' | 'ecumenopolis' | 'alien_biosphere'`
- `planetRadiusKm: number` — Planetary mean radius in km (governs edge lengths, areas, orbital launch scaling).
- `gravityG: number` — Surface gravity in Earth `g`.
- `seaLevelOffsetM: number` — Dynamic sea-level rise/drop in meters (`0` to `+70` live for Future Earth).
- `baseSeaLevelOffsetM: number` — Baseline offset at generation time.
- `year: number` — In-universe epoch year (e.g. `2148`, `2384`).
- `tidalLock: boolean` — Enables substellar day / frozen night / twilight terminator physics.
- `substellarLon: number` — Longitude of permanent noon when `tidalLock === true`.
- `liquidType: 'water' | 'brine' | 'coolant' | 'methane' | 'ammonia'` — Sea composition label.
- `hasImportedHeightmap: boolean` — True if `baseElevation` was sampled from an uploaded grayscale image.
- `params: GenerationParams` — Exact user-configured input parameters (cell count, roughness, faction count, settlement density, preset knobs).
- `generationTimeMs: number` — Pipeline execution duration.
- `stats: WorldStats` — Derived summary counters (land %, flooded cells, population, seawall km, etc.).

### 2.2 `mesh: WorldMesh`
Clipped Voronoi/Delaunay cell graph built via `delaunator` over jittered grid points + exterior boundary guard points (`N = 10,000–20,000` interior cells).

- `cellCount: number` (`N`)
- `width: number`, `height: number` (`2000 × 1000`)
- `centroids: Float32Array` — Length `2N`, interleaved `[x0, y0, x1, y1, ...]`.
- `lat: Float32Array` — Length `N`, degrees `[-90, 90]`.
- `lon: Float32Array` — Length `N`, degrees `[-180, 180]`.
- `vertices: Float32Array` — Shared Voronoi vertex pool, interleaved `[vx0, vy0, ...]`.
- `cellVertices: number[][]` — Length `N`. Ordered CCW polygon vertex indices into `vertices`, clipped to `[0, width] × [0, height]`.
- `neighbors: number[][]` — Length `N`. Adjacent cell IDs for each cell.
- `edgeLengthsKm: number[][]` — Length `N`. Parallel to `neighbors[i]`; shared Voronoi edge length in km.
- `cellAreaKm2: Float32Array` — Length `N`. Approximate planetary surface area in `km²`.
- `isBorder: Uint8Array` — `1` if polygon touches map perimeter.
- `isCoastal: Uint8Array` — `0` interior, `1` coastal land (borders ocean), `2` coastal ocean (borders land). *Recomputed on sea-level update.*
- `landmassId: Int32Array` — Connected component ID (`>= 0` index into `landmasses`).
- `landmasses: LandmassRecord[]` — Named continents, islands, oceans, seas, and lakes/reservoirs. `name`, `lore: string`, `isManual: boolean` travel with the best overlapping component of the same land/water class when topology changes.

### 2.3 `geophysics: WorldGeophysics`
Elevation, tectonics, craters, and hydrology. All per-cell arrays have length `N`.

- `baseElevation: Float32Array` — Datum elevation in meters (immutable during live sea-level slider).
- `elevation: Float32Array` — Active elevation relative to current sea level (`baseElevation - seaLevelOffsetM`).
- `tectonicPlate: Uint8Array` — Plate/sector ID.
- `tectonicStress: Float32Array` — `[0, 1]` ridge/trench/fault intensity.
- `craterMask: Float32Array` — `[0, 1]` impact crater intensity (rim/floor).
- `slope: Float32Array` — `[0, 1]` normalized steepest elevation gradient to adjacent cells.
- `isWater: Uint8Array` — `0` dry land (including seawall-protected polders), `1` ocean, `2` inland lake / heat-sink reservoir.
- `isFlooded: Uint8Array` — `1` if `baseElevation >= 0` was submerged by `seaLevelOffsetM > 0`.
- `isSeawallProtected: Uint8Array` — `1` if `elevation < 0` (or vulnerable lowland) and kept dry by a Mega-Seawall.
- `coastDistance: Int16Array` — BFS graph hops from coastline (positive inland, negative offshore, `0` coastal).
- `drainageElevation: Float64Array` — Priority-Flood hydraulic surface in meters, separate from physical relief. Depression filling adds a minimum 1 mm rise per upstream step.
- `downhill: Int32Array` — Adjacent cell with strictly lower hydraulic elevation, or `-1` at an ocean or terminal basin. Enclosed lakes of at least `max(12, 0.002 × cellCount)` cells are terminal; smaller lakes pass flow through to spillways. A dry world uses its lowest cell as a terminal lake.
- `riverFlux: Float32Array` — Runoff weighted by latitude, distance inland and preset, accumulated in reverse flood order.
- `rivers: RiverRecord[]` — Named main stems and tributaries (`id`, `name`, `cellPath`, `maxFlux`, `lengthKm`, `mouthCell`). Paths run from source to outlet or confluence; follow `downhill` beyond a junction to reach the terminal water body.

### 2.4 `environment: WorldEnvironment`
Climate, atmosphere, biome classification, and hazard modeling.

- `temperatureC: Float32Array` — Mean annual surface temperature (°C).
- `moisture: Float32Array` — `[0, 1]` effective precipitation / humidity.
- `breathability: Float32Array` — `[0, 1]` human-breathable atmosphere index.
- `atmosphereStatus: Uint8Array` — Enum: `0 Breathable`, `1 Thin`, `2 Filtered`, `3 Toxic`, `4 Vacuum`, `5 Corrosive`.
- `biomeId: Uint8Array` — Index into `BIOME_CATALOG` (covers Terran, Exoplanet, Ecumenopolis, and Alien biomes).
- `hazardType: Uint8Array` — Enum: `0 None`, `1 Radiation`, `2 Toxic`, `3 WetBulbHeat`, `4 Tectonic`, `5 CryoExtreme`, `6 SolarScorch`.
- `hazardIntensity: Float32Array` — `[0, 1]` severity of dominant hazard.
- `habitability: Float32Array` — `[0, 1]` composite human/colonial habitability score.

### 2.5 `resources: WorldResources`
Continuous resource fields + curated strategic deposit nodes.

- `waterIce: Float32Array` — `[0, 1]`
- `rareEarths: Float32Array` — `[0, 1]`
- `geothermal: Float32Array` — `[0, 1]`
- `solarYield: Float32Array` — `[0, 1]`
- `helium3: Float32Array` — `[0, 1]`
- `orbitalLaunchScore: Float32Array` — `[0, 1]` equatorial velocity bonus + elevation bonus − hazard/atmosphere penalty.
- `deposits: ResourceDeposit[]` — Discrete strategic nodes (`id`, `cellId`, `type`, `richness`, `label`).

### 2.6 `factions: WorldFactions`
Political/corporate/AI territorial control expanded via weighted Dijkstra flood-fill.

- `cellFaction: Int16Array` — Length `N`. Faction ID or `-1` for unclaimed/open ocean.
- `list: FactionRecord[]`
  - `id`, `name`, `shortCode`, `color`
  - `archetype: 'Nation-State' | 'Megacorp Zone' | 'Autonomous AI Sector' | 'Free Trade Enclave' | 'Unclaimed Wasteland'`
  - `lore: string`, `isManual: boolean`
  - `capitalSettlementId`, `capitalCellId` (`-1` when no capital is assigned)
  - `territoryCells: number[]`
  - `areaKm2`, `population`, `gdpIndex`, `techLevel` (`1–10`), `stability` (`0–100`)
  - `stance: 'Expansionist' | 'Mercantile' | 'Isolationist' | 'Technocratic' | 'Cooperative'`
  - `relations: Record<number, 'Allied' | 'Trade' | 'Neutral' | 'Rival' | 'Cold War'>`
  - `doctrine: string`

### 2.7 `settlements: WorldSettlements`
Hierarchical urban & outpost graph plus merged Megaregion Sprawl corridors.

- `cellSettlement: Int32Array` — Length `N`. Settlement ID or `-1`.
- `cellUrbanDensity: Float32Array` — Length `N`. `[0, 1]` continuous population/sprawl intensity.
- `list: SettlementRecord[]`
  - `id`, `name`, `cellId`, `factionId`
  - `tier: 'Orbital Elevator' | 'Megacity' | 'Arcology' | 'Spaceport' | 'Seastead' | 'Mining Outpost' | 'Research Station' | 'Terraforming Hub'`
  - `population: number`, `techLevel: number` (`1–10`), `foundedYear: number`
  - `primaryEconomy: string`, `secondaryEconomies: string[]`
  - `lore: string`, `isManual: boolean`, `customTags: string[]` (preserved across derived tag refreshes)
  - `tags: string[]` (e.g. `['coastal', 'seawall_protected', 'orbital_hub', 'sprawl_corridor', 'capital', 'riverine', 'equatorial']`)
  - `isCapital: boolean`, `seawallProtected: boolean`, `isFlooded: boolean`
  - `megaregionId: number | null`
  - `connectedRouteIds: number[]`
- `megaregions: MegaregionRecord[]`
  - `id`, `name`, `settlementIds: number[]`, `cellIds: number[]`, `totalPopulation: number`, `corridorLengthKm: number`

### 2.8 `networks: WorldNetworks`
Pathfound transit infrastructure and coastal defense megastructures.

- `transitTechs: TransitTech[]` — Per-world registry, including disabled and custom technologies. A new world starts from the preset defaults in `src/engine/catalogs.ts`. Enable/disable via **Layers → Transit Tech Matrix**. Full world JSON persists the definitions; changing the registry rebuilds routes, settlement references and route counts only.
  - `id: string` (unique, open-ended), `name: string`, `prefix: string` (route shortcode), `enabled: boolean`.
  - `color: string` (hex), `lineStyle: 'solid' | 'dashed' | 'dotted' | 'arc'`, optional `legendLabel: string` and `regional: boolean` (short-range skyways).
  - `physicsMode` selects one routing algorithm, independent of the technology ID:

| Physics | Routing | Built-in IDs |
| --- | --- | --- |
| `surface_path` | Land A* weighted by terrain, elevation, slope, hazards and urbanization | `maglev`, `hyperloop` |
| `liquid_path` | Ocean A* between ports or floating settlements | `maritime`, `subsea` |
| `aero_corridor` | Smoothed atmospheric path ignoring relief and water, excluding extreme hazards in transit | `aero_skyway`, `antigrav_lane` |
| `orbital_arc` | Long-distance arcs between megacities, elevators and spaceports | `suborbital`, `pulsar_lane` |
| `instant_link` | Rank-based hub links independent of geography; rings remain visible when Portal Tethers is off | `warp_portal` |

- `parkedRoutes?: Record<string, TransitRoute[]>` — Disabled technology networks, keyed by technology ID. These retain authored links and intentional deletions without contributing active route references. Re-enabling assigns fresh dense route IDs.
- `routes: TransitRoute[]`
  - `isManual: boolean`, `disrupted?: boolean`. A temporarily impossible path remains attached to both endpoints with `disrupted: true`, `cellPath: []` and `distanceKm: 0`. It is omitted from drawing and usable city connections until a later edit restores a feasible path.
  - `id: number` (zero-based index, also used by `connectedRouteIds`), `name: string` (prefix, display number and ordered endpoint codes), `techId: string` references `transitTechs[].id`, replacing the old closed `type` field.
  - `fromSettlementId`, `toSettlementId`
  - `cellPath: number[]` — Ordered Voronoi cell IDs including terminals. Orbital arcs and instant links store only the two terminal cells.
  - `distanceKm: number` (path length, or geographic great-circle separation for arcs and jumps), `capacityIndex: number` (`0–1`). Jump distance is descriptive, not a routing cost.
- `seawalls: SeawallSegment[]`
  - `id`, `settlementId`, `protectedCellId`, `waterCellId`
  - `ax`, `ay`, `bx`, `by` — Shared Voronoi edge endpoints in world coordinates.
  - `heightM: number`, `lengthKm: number`.

---

## 3. Simulation Pipeline & Data Flow

```
GenerationParams (+ optional Grayscale Heightmap)
  │
  ▼
[1. Mesh]         delaunator jittered Voronoi + clip + adjacency + areas
  │
  ▼
[2. Geophysics]   baseElevation (tectonics / craters / plating / heightmap)
  │               → hydrology (ocean flood-fill, lakes, slope, rivers, landmasses)
  ▼
[3. Environment]  temperature (incl. tidal lock) → moisture (wind/orographic)
  │               → breathability → hazards (wet-bulb, radiation, toxic, tectonic)
  │               → biomes & habitability
  ▼
[4. Resources]    water/ice, rare earths, geothermal, solar, He-3, orbitalLaunchScore
  │               → curated strategic deposits
  ▼
[5. Settlements]  data-driven tiered placement (elevators on equator, mines on deposits,
  │               megacities on coasts/rivers, seasteads on shelves, hubs on frontiers)
  ▼
[6. Factions]     capital selection → weighted Dijkstra flood-fill → diplomacy & economy
  │               → urban density field → Megaregion Sprawl corridor clustering
  ▼
[7. Networks]     Preset registry → A* surface, liquid and atmospheric routes
  │               → orbital arcs and instant links → Mega-Seawall segment extraction
  ▼
WorldState (single source of truth)
```

### Incremental Sea-Level Update (`applySeaLevelUpdate`)
When the user drags **Sea-Level Rise** (`+0m` to `+70m`), the engine preserves `mesh`, `baseElevation`, `settlements` identities, and `factions`, and rapidly recomputes:
1. `isSeawallProtected` (high-value coastal settlements + immediate core cells when `baseElevation >= 0` and `elevation < +3m`).
2. `elevation`, `isWater`, `isFlooded`, `isCoastal`, `coastDistance`, `rivers`, `landmasses`.
3. `environment` (coupled warming offset shifts arid & **wet-bulb heat exclusion** zones).
4. `networks.seawalls` (rebuilds exact fortified Voronoi boundary edges around protected polders).
5. `networks.routes`: retry broken links and reroute invalidated paths, preserving the endpoint graph and authored deletions.
6. `settlements` tags (`seawall_protected`, `below_sea_level`, `flooded_outpost`, `coastal`) and `meta.stats`.

---

## 4. Downstream `CityContextExport` Contract (v1.4.0)

Clicking **Export City Context JSON** on any settlement emits a self-contained JSON payload requiring zero access to the full `WorldState`:

- `schemaVersion: '1.3.0'`
- `exportedAt: string` (ISO-8601)
- `world`: `{ name, seed, preset, year, planetRadiusKm, gravityG, seaLevelOffsetM, liquidType, tidalLock }`
- `settlement`: `{ id, name, lore, isManual, customTags, isFlooded, tier, isCapital, population, techLevel, foundedYear, primaryEconomy, secondaryEconomies, tags, megaregion }`
- `faction`: `{ id, name, lore, doctrine, isManual, shortCode, archetype, color, stance, techLevel, stability } | null`
- `location`: `{ cellId, lat, lon, worldX, worldY, cellAreaKm2, landmassName, landmassLore, landmassKind }`
- `geography`:
  - `baseElevationM`, `elevationM`, `seaLevelDeltaM`, `isBelowSeaLevel`, `isSeawallProtected`, `seawallHeightM`, `seawallLengthKm`
  - `slope`, `coastDistanceHops`, `isCoastal`, `riverFlux`, `tectonicStress`, `craterIntensity`
- `environment`:
  - `biomeId`, `biomeName`, `biomeCategory`, `temperatureC`, `moisture`, `breathability`, `atmosphereStatus`
  - `hazardType`, `hazardIntensity`, `habitability`
- `resources`: `{ waterIce, rareEarths, geothermal, solarYield, helium3, orbitalLaunchScore, nearbyDeposits[] }`
- `bearings`:
  - `nearestCoastline: { bearingDeg, distanceKm, targetCellId, kind } | null`
  - `highestTerrainGradient: { bearingDeg, elevationDeltaM, slope, targetCellId } | null`
  - `riversIncoming: Array<{ bearingDeg, flux, fromCellId }>`
  - `riverOutgoing: { bearingDeg, flux, toCellId } | null`
  - `transitConnections: Array<{ routeId, routeName, isManual, techId, techName, physicsMode, color, bearingDeg, distanceKm, destinationSettlementId, destinationName, destinationTier }>` — `bearingDeg` is `null` for `instant_link`, otherwise a local compass bearing in degrees.
- `cardinalNeighbors`: Record over `'N' | 'NE' | 'E' | 'SE' | 'S' | 'SW' | 'W' | 'NW'` summarizing `{ cellId, bearingDeg, distanceKm, elevationM, isWater, isSeawallProtected, biomeName, landUse, hazardType, urbanDensity, factionId }`.
- `immediateNeighbors`: Full list of adjacent Voronoi cell summaries.


## 5. Editing and migration

`WorldState` is the only authored document. `src/engine/editor` applies commands directly to the current document. A gesture contributes one history entry (maximum 40), using touched-cell IDs plus before/after values or entity snapshots and shared immutable route records. History, camera, active brush and preview pixels are session UI state, not JSON. A new command discards redo; generation and import start new histories.

| Change | Dependent work |
| --- | --- |
| Elevation | Preview `baseElevation` and `elevation` during drag. On release update water, coasts, connected components, drainage, environment, defenses, flooding, urban footprints and invalidated paths. Neither settlement placement nor political expansion runs again. |
| Territory | Update city allegiance on painted cells, capital references, area, population, GDP, centroids, color overlay and border chains. Land-only is the default; optional sea claims are restricted to coastal ocean cells. |
| Settlement | Keep `cellSettlement`, megaregions, tags, population totals, capital and wall references synchronized. Moving a terminal re-paths its links, including parked ones. Deleting removes incident routes. |
| Route | Direct pair routing uses the selected registry physics without automatic hub or distance filters. Reindex route names and both endpoints' `connectedRouteIds`. |
| Text and lore | Update labels and exports; settlement renames also update endpoint codes. |

Planet documents use dense ids. A **regional crop** keeps each inherited settlement's parent id, even when its neighbours lie outside the crop, and numbers new local details from `parentSettlementCount` upward. Legacy dense-index assumptions therefore hold on planets only; always look cities up with `cityById`. Regional delete/move operations must not renumber the remaining cities. Do not cache foreign keys across planet edits.

`world_state.json` writes full numeric values for typed arrays. The importer accepts **1.2.0** and **1.3.0** worlds, defaulting missing lore to `''`, manual flags to `false`, custom tags to `[]`, parked networks to `{}`, scope to `planet` and `projectionWidth` to the mesh width. It does not rerun generation. New world and city exports always use **1.4.0**.

### Region-scoped extensions

- `meta.scope: 'planet' | 'region'`, `meta.regionBounds: RegionBounds | null` — parent name/seed, parent settlement count, the parent box, and the rounded lat/lon frame. `parentLandmassName` labels continent-focused crops.
- `meta.stats.regionAreaKm2` — true latitude-weighted area of the crop; regional documents also persist it in `mesh.regional.areaKm2`.
- `mesh.projectionWidth` — units per 360° of longitude. Equals `mesh.width` on planets and is larger for a zoomed crop so km distances use the parent's degrees-per-unit.
- `mesh.regional` — replay constraints for standalone editing: `protectedCells`, `lakes`, `oceans`, clipped `channels` (name, local cells, inflow, whether they leave the frame), sampled `climate`, `seaLevel`, `cellCount` and `areaKm2`. Regional hydrology re-anchors clipped channels at the frame and never requires the parent document.
- `networks.boundaryExits` — `{ parentRouteId, techId, isManual, fromSettlementId, destinationSettlementId, destinationName, destinationTier, distanceKm, x, y, cellPath }`. `x/y` is the exact regional-frame crossing; the destination city may live outside the crop. Surface/aero exits end on a legal border cell; instant links carry only the source city.
- `settlements.list[].isRegionalDetail: true` — a town generated inside the crop. Inherited parent cities are `false` and keep their parent ids.
- `routes[].disrupted` — the link is authored and still indexed on both endpoints, but no corridor exists through the current water/hazard masks; `cellPath` is empty and `distanceKm` is `0` until a later edit restores it. This also applies to parked routes.
