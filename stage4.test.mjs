import assert from 'node:assert/strict';
import test from 'node:test';
import { runnerImport } from 'vite';

const load = async (path) => (await runnerImport(`./src/engine/${path}.ts`)).module;
const { generateWorld } = await load('pipeline');
const { createDefaultParams } = await load('catalogs');
const { serializeWorldState, deserializeWorldState } = await load('io/serializer');
const { buildCityContextExport: context } = await load('io/cityContext');
const { EditorStore } = await load('editor/editorStore');
const { defaults, Stroke } = await load('editor/brushes');
const edit = await load('editor/commands');
const generate = () => generateWorld(createDefaultParams('future_earth', 'MERIDIAN-2148'));
const at = (w, c) => w.mesh.centroids.slice(2 * c, 2 * c + 2);
function brush(w, h, options, start, end = start) {
  const stroke = new Stroke(w, { ...defaults, mode: 'Terrain', soft: false, ...options }, start);
  stroke.paint(...at(w, start));
  stroke.paint(...at(w, end));
  const cmd = stroke.finish();
  assert.ok(cmd);
  h.execute(w, cmd);
  return stroke.before.size;
}
function links(w) {
  const { networks: n, settlements: s } = w;
  assert.equal(w.meta.stats.routeCount, n.routes.length);
  for (const [i, city] of s.list.entries()) {
    assert.equal(city.id, i);
    assert.equal(s.cellSettlement[city.cellId], i);
    for (const rid of city.connectedRouteIds) {
      const r = n.routes[rid];
      assert.ok(r.fromSettlementId === i || r.toSettlementId === i);
    }
  }
  for (const [i, r] of n.routes.entries()) {
    const a = s.list[r.fromSettlementId],
      b = s.list[r.toSettlementId];
    assert.equal(i, r.id);
    assert.ok(a.connectedRouteIds.includes(i) && b.connectedRouteIds.includes(i));
    if (r.disrupted) continue;
    assert.equal(r.cellPath[0], a.cellId);
    assert.equal(r.cellPath.at(-1), b.cellId);
  }
}

test('14k island and strait: live delta, confluences, flood flags, exact inverse', () => {
  const w = generate(),
    h = new EditorStore(),
    g = w.geophysics,
    m = w.mesh;
  const original = g.baseElevation.slice(),
    water = g.isWater.slice(),
    coast = m.isCoastal.slice(),
    down = g.downhill.slice();
  const ocean = g.coastDistance.findIndex((d) => d < -6);
  const city = w.settlements.list.find((s) => s.tier === 'Megacity');
  const land = m.landmassId[city.cellId];
  h.execute(w, edit.editLandmass(w, land, 'Veridian', 'A green continent'));
  const s = new Stroke(w, { ...defaults, mode: 'Terrain', strength: 10000, soft: false }, ocean);
  s.paint(...at(w, ocean));
  assert.ok(g.elevation[ocean] > 0);
  assert.equal(g.isWater[ocean], 1);
  h.execute(w, s.finish());
  assert.equal(g.isWater[ocean], 0);
  assert.equal(m.landmasses[m.landmassId[city.cellId]].name, 'Veridian');
  const [x] = at(w, city.cellId);
  const endpoint = (y) =>
    m.neighbors.reduce(
      (a, _, i) =>
        Math.hypot(m.centroids[2 * i] - x, m.centroids[2 * i + 1] - y) <
        Math.hypot(m.centroids[2 * a] - x, m.centroids[2 * a + 1] - y)
          ? i
          : a,
      0
    );
  brush(w, h, { brush: 'Lower', strength: 10000, radius: 2 }, endpoint(0), endpoint(1000));
  assert.equal(g.isWater[city.cellId], 1);
  assert.equal(city.isFlooded, true);
  for (const [i, d] of g.downhill.entries()) {
    if (d < 0) assert.ok(g.isWater[i]);
    else assert.ok(g.drainageElevation[d] < g.drainageElevation[i]);
  }
  links(w);
  h.undo(w);
  h.undo(w);
  assert.deepEqual(g.baseElevation, original);
  assert.deepEqual(g.isWater, water);
  assert.deepEqual(m.isCoastal, coast);
  assert.deepEqual(g.downhill, down);
  assert.equal(m.landmasses[land].lore, 'A green continent');
  h.redo(w);
  assert.equal(g.isWater[ocean], 0);
});

test('political delta updates city, territory and relations without touching hydrology or transit', () => {
  const w = generate(),
    h = new EditorStore(),
    rivers = w.geophysics.rivers,
    routes = w.networks.routes;
  const id = w.factions.list.length,
    city = w.settlements.list.find((s) => !s.isCapital && !w.geophysics.isWater[s.cellId]);
  const old = city.factionId;
  h.execute(
    w,
    edit.saveFaction(w, id, {
      name: 'Eos',
      shortCode: 'EOS',
      archetype: 'Free Trade Enclave',
      stance: 'Cooperative',
      color: '#ff00ae',
      doctrine: 'Exchange',
      lore: 'Dawn',
    })
  );
  const n = brush(w, h, { mode: 'Factions', faction: id, radius: 6 }, city.cellId);
  const f = w.factions.list[id];
  assert.ok(n >= 20 && f.territoryCells.length === n && f.areaKm2 > 0 && f.population >= city.population);
  assert.equal(context(w, city.id).faction.lore, 'Dawn');
  assert.equal(w.geophysics.rivers, rivers);
  assert.equal(w.networks.routes, routes);
  h.undo(w);
  assert.equal(city.factionId, old);
  h.redo(w);
  h.execute(w, edit.deleteFaction(w, 0));
  assert.equal(city.factionId, id - 1);
  h.undo(w);
  assert.equal(context(w, city.id).faction.id, id);
  h.execute(w, edit.deleteFaction(w, id));
  assert.equal(city.factionId, -1);
  h.undo(w);
  assert.equal(w.factions.list[id].territoryCells.length, n);
});

test('custom portal and aerial link survive edits, toggles, packing, flood, undo and world JSON', () => {
  const w = generate(),
    h = new EditorStore();
  const run = (cmd) => h.execute(w, cmd);
  const custom = {
    id: 'custom_1',
    name: 'Graviton Slipstream',
    prefix: 'GS',
    physicsMode: 'aero_corridor',
    color: '#abba66',
    lineStyle: 'dotted',
    enabled: true,
  };
  const techs = [
    ...w.networks.transitTechs.map((t) => ({ ...t, enabled: t.enabled || t.id === 'warp_portal' })),
    custom,
  ];
  run(edit.transitMatrix(w, techs));
  const site = () => w.geophysics.elevation.findIndex((z, i) => z > 500 && w.settlements.cellSettlement[i] < 0);
  const c = site(),
    id = w.settlements.list.length;
  run(edit.placeSettlement(w, c, 'Orbital Elevator'));
  const cap = w.settlements.list
    .filter((s) => s.isCapital)
    .sort(
      (a, b) => Math.abs(w.mesh.lon[b.cellId] - w.mesh.lon[c]) - Math.abs(w.mesh.lon[a.cellId] - w.mesh.lon[c])
    )[0];
  run(edit.editMeta(w, 'New Sol', 2300));
  run(
    edit.editSettlement(w, id, {
      name: 'Eos Anchor',
      lore: 'The first\ntether',
      customTags: ['tether'],
      population: 11000000,
    })
  );
  run(edit.editLandmass(w, w.mesh.landmassId[c], 'Meridian', 'Equatorial belt'));
  for (const tech of ['warp_portal', custom.id]) run(edit.drawRoute(w, tech, id, cap.id));
  links(w);
  run(
    edit.transitMatrix(
      w,
      techs.map((t) => ({ ...t, enabled: t.id !== 'warp_portal' && t.enabled }))
    )
  );
  run(edit.moveSettlement(w, id, site()));
  links(w);
  assert.equal(w.settlements.cellSettlement[c], -1);
  h.undo(w);
  links(w);
  run(edit.transitMatrix(w, techs));
  links(w);
  run(edit.deleteSettlement(w, 0));
  links(w);
  h.undo(w);
  links(w);
  brush(w, h, { brush: 'Paint Lake / Water', radius: 1 }, c);
  assert.equal(w.settlements.list[id].isFlooded, true);
  assert.equal(w.networks.routes.filter((r) => r.isManual).length, 2);
  h.undo(w);
  const restored = deserializeWorldState(serializeWorldState(w));
  links(restored);
  assert.deepEqual(restored.networks, w.networks);
  const ctx = context(restored, id);
  assert.equal(ctx.schemaVersion, '1.4.0');
  assert.equal(ctx.world.name, 'New Sol');
  assert.equal(ctx.settlement.name, 'Eos Anchor');
  assert.ok(ctx.settlement.isManual);
  assert.equal(ctx.settlement.lore, 'The first\ntether');
  assert.ok(ctx.settlement.tags.includes('tether'));
  assert.equal(ctx.location.landmassLore, 'Equatorial belt');
  const jump = ctx.bearings.transitConnections.find((tc) => tc.techId === 'warp_portal');
  const lane = ctx.bearings.transitConnections.find((tc) => tc.techId === custom.id);
  assert.ok(jump.isManual && lane.isManual);
  assert.equal(jump.bearingDeg, null);
  assert.equal(lane.techName, custom.name);
  run(edit.deleteRoute(w, jump.routeId));
  links(w);
  h.undo(w);
  links(w);
  run(edit.deleteSettlement(w, id));
  links(w);
  h.undo(w);
  links(w);
});

test('migration and 40-step cap; new edits discard redo', () => {
  const data = JSON.parse(serializeWorldState(generate()));
  data.schemaVersion = '1.2.0';
  for (const item of [
    ...data.mesh.landmasses,
    ...data.settlements.list,
    ...data.factions.list,
    ...data.networks.routes,
  ]) {
    delete item.lore;
    delete item.isManual;
    delete item.customTags;
  }
  const w = deserializeWorldState(JSON.stringify(data)),
    h = new EditorStore();
  assert.equal(w.schemaVersion, '1.4.0');
  assert.equal(w.networks.routes[0].isManual, false);
  assert.equal(context(w, 0).settlement.lore, '');
  assert.equal(w.factions.list[0].lore, '');
  for (let i = 0; i < 45; i++) h.execute(w, edit.editMeta(w, String(i), 2148));
  while (h.canUndo) h.undo(w);
  assert.equal(w.meta.name, '4');
  h.redo(w);
  assert.equal(w.meta.name, '5');
  h.execute(w, edit.editMeta(w, 'Branch', 2200));
  assert.equal(h.canRedo, false);
});

test('manual pair routing uses all five physics modes; deletes stay deleted', () => {
  const w = generate(),
    h = new EditorStore();
  h.execute(
    w,
    edit.transitMatrix(
      w,
      w.networks.transitTechs.map((t) => ({ ...t, enabled: true }))
    )
  );
  const before = w.geophysics.rivers;
  const technologies = ['maglev', 'maritime', 'aero_skyway', 'pulsar_lane', 'warp_portal'];
  for (const t of technologies) {
    const r = w.networks.routes.find((r) => r.techId === t);
    const { fromSettlementId: a, toSettlementId: b } = r;
    h.execute(w, edit.deleteRoute(w, r.id));
    h.execute(w, edit.drawRoute(w, t, a, b));
    const route = w.networks.routes.at(-1);
    assert.ok(route.isManual);
    assert.deepEqual(route.cellPath, r.cellPath);
    assert.equal(
      context(w, a).bearings.transitConnections.find((tc) => tc.routeId === route.id).destinationSettlementId,
      b
    );
    links(w);
  }
  assert.equal(w.geophysics.rivers, before);
  const routes = w.networks.routes;
  assert.throws(() => edit.drawRoute(w, 'maglev', 0, 0));
  assert.equal(w.networks.routes, routes);
  h.execute(w, edit.seaLevel(w, 38));
  assert.equal(w.networks.routes.filter((r) => r.isManual).length, technologies.length);
  h.undo(w);
  assert.deepEqual(w.networks.routes, routes);
});

test('all brushes are reversible; cancel rolls back preview without changing downstream state', () => {
  const w = generate(),
    h = new EditorStore(),
    g = w.geophysics;
  const site = g.coastDistance.findIndex((d) => d >= 5);
  const original = g.baseElevation.slice(),
    initial = g.rivers;
  const stroke = new Stroke(w, { ...defaults, mode: 'Terrain' }, site);
  stroke.paint(...at(w, site));
  stroke.cancel();
  assert.equal(g.rivers, initial);
  assert.deepEqual(g.baseElevation, original);
  for (const name of ['Flatten', 'Smooth', 'Carve Crater', 'Paint Lake / Water']) {
    brush(w, h, { brush: name, radius: 3 }, site);
    if (name === 'Flatten')
      for (const c of w.mesh.neighbors[site]) assert.equal(g.baseElevation[c], original[site]);
    if (name === 'Paint Lake / Water') assert.notEqual(g.isWater[site], 0);
    if (name === 'Carve Crater') assert.ok(g.baseElevation[site] < original[site]);
    h.undo(w);
    assert.deepEqual(g.baseElevation, original);
  }
});
