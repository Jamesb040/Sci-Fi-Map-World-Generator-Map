import assert from 'node:assert/strict';
import test from 'node:test';
import { runnerImport } from 'vite';

const load = async path => (await runnerImport(`./src/engine/${path}.ts`)).module;
const { generateWorld, updateTransit, applySeaLevelUpdate } = await load('pipeline');
const { createDefaultParams } = await load('catalogs');
const { buildSettlementCodes } = await load('sim/networks');
const { serializeWorldState, deserializeWorldState } = await load('io/serializer');
const { buildCityContextExport } = await load('io/cityContext');

function checkDrainage({ mesh, geophysics: g }) {
  const { downhill, riverFlux, isWater, rivers } = g;
  const incoming = new Float64Array(mesh.cellCount);
  for (let c = 0; c < mesh.cellCount; c++) {
    const d = downhill[c];
    if (d < 0) assert.ok(isWater[c], `dry sink ${c}`);
    else {
      assert.ok(mesh.neighbors[c].includes(d));
      assert.ok(g.drainageElevation[c] > g.drainageElevation[d]);
      incoming[d] += riverFlux[c];
    }
    let steps = 0;
    for (let i = c; downhill[i] >= 0; i = downhill[i]) assert.ok(++steps < mesh.cellCount, 'cycle');
  }
  for (let c = 0; c < mesh.cellCount; c++) assert.ok(riverFlux[c] >= incoming[c] - 0.001);
  const drawn = new Set();
  let oceanBranches = 0;
  for (const { cellPath, mouthCell } of rivers) {
    assert.equal(cellPath.at(-1), mouthCell);
    assert.ok(isWater[mouthCell] || drawn.has(mouthCell), 'disconnected tributary');
    for (const [i, c] of cellPath.slice(0, -1).entries()) {
      assert.equal(downhill[c], cellPath[i + 1]);
      assert.ok(!drawn.has(c), 'duplicate river edge');
      drawn.add(c);
    }
    if (!isWater[mouthCell]) {
      let c = mouthCell;
      while (downhill[c] >= 0) c = downhill[c];
      if (isWater[c] === 1) oceanBranches++;
    }
  }
  assert.ok(oceanBranches >= 2);
  return oceanBranches;
}

for (const preset of ['future_earth', 'ecumenopolis']) {
  test(`${preset}: continental drainage and transit round-trip`, () => {
    const original = generateWorld({ ...createDefaultParams(preset, 'MERIDIAN-2148'), cellCount: 14000 });
    const branches = checkDrainage(original);
    const count = original.geophysics.rivers.length;
    assert.ok(preset === 'future_earth' ? count >= 35 && count <= 80 : count < 35);
    const techs = original.networks.transitTechs.map(t => ({ ...t, enabled: true }));
    techs.push({ id: 'slip', name: 'Graviton Slipstream', prefix: 'GS', enabled: true,
      physicsMode: 'aero_corridor', lineStyle: 'arc', color: '#ff748b' });
    const world = updateTransit(original, techs);
    assert.equal(original.geophysics, world.geophysics);
    assert.equal(original.mesh, world.mesh);
    const saved = deserializeWorldState(serializeWorldState(world));
    assert.deepEqual(saved.networks, world.networks);
    const codes = buildSettlementCodes(saved.settlements.list);
    const seen = new Set();
    let connections = 0;
    for (const city of saved.settlements.list) {
      const ctx = JSON.parse(JSON.stringify(buildCityContextExport(saved, city.id)));
      assert.equal(ctx.schemaVersion, '1.4.0');
      for (const tc of ctx.bearings.transitConnections) {
        connections++;
        seen.add(tc.techId);
        const route = saved.networks.routes[tc.routeId];
        const tech = techs.find(t => t.id === route.techId);
        assert.equal(tc.techId, tech.id);
        assert.equal(tc.techName, tech.name);
        assert.equal(tc.physicsMode, tech.physicsMode);
        assert.equal(tc.distanceKm, route.distanceKm);
        assert.equal(tc.bearingDeg === null, tech.physicsMode === 'instant_link');
        const { fromSettlementId: a, toSettlementId: b, cellPath } = route;
        assert.ok(tc.routeName.endsWith(`${codes.get(a)}–${codes.get(b)}`));
        assert.deepEqual(new Set([city.id, tc.destinationSettlementId]), new Set([a, b]));
        for (const c of cellPath.slice(1, -1)) {
          if (tech.physicsMode === 'surface_path') assert.equal(world.geophysics.isWater[c], 0);
          if (tech.physicsMode === 'liquid_path') assert.equal(world.geophysics.isWater[c], 1);
          if (tech.physicsMode === 'aero_corridor') assert.ok(world.environment.hazardIntensity[c] < 0.8);
        }
      }
    }
    assert.equal(connections, saved.networks.routes.length * 2);
    assert.equal(seen.size, techs.length);
    const off = updateTransit(world, techs.map(t => ({ ...t, enabled: false })));
    assert.equal(off.meta.stats.routeCount, 0);
    assert.ok(off.settlements.list.every(s => s.connectedRouteIds.length === 0));
    if (preset === 'future_earth') checkDrainage(applySeaLevelUpdate(world, 40));
    console.log({ preset, count, oceanBranches: branches, connections });
  });
}
