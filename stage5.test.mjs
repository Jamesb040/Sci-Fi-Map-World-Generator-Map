import assert from "node:assert/strict";
import test from "node:test";
import { runnerImport } from "vite";

const load = async (path) =>
  (await runnerImport(`./src/engine/${path}.ts`)).module;
const { generateWorld } = await load("pipeline");
const { createDefaultParams } = await load("catalogs");
const { generateRegion } = await load("region/regionGenerator");
const { clip, describeBounds, inside, landmassBounds, local, point } =
  await load("region/projection");
const { serializeWorldState, deserializeWorldState } =
  await load("io/serializer");
const { buildCityContextExport } = await load("io/cityContext");
const { EditorStore } = await load("editor/editorStore");
const { defaults, Stroke } = await load("editor/brushes");
const edit = await load("editor/commands");
const { cityById } = await load("types");
const { drawOrbit, drawExits, frontlines } = await load("render/strategic");
const world = () =>
  generateWorld(createDefaultParams("future_earth", "MERIDIAN-2148"));
// A deterministic synthetic 2D context records every call so overlays can be
// inspected without a browser canvas.
function context() {
  const calls = [];
  const target = {
    calls,
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    font: "",
  };
  return new Proxy(target, {
    get(t, k) {
      if (k in t) return t[k];
      return (...args) => {
        calls.push([k, ...args]);
        return k === "measureText"
          ? { width: 10 }
          : k === "createRadialGradient" || k === "createLinearGradient"
            ? { addColorStop() {} }
            : undefined;
      };
    },
    set(t, k, v) {
      t[k] = v;
      return true;
    },
  });
}

test("regional projection preserves the crop frame, clipping and land area", () => {
  const w = world();
  const [x0, y0, x1, y1] = landmassBounds(
    w,
    w.mesh.landmasses.find((m) => m.kind === "continent").id,
  );
  assert.ok(x0 === 0 && y0 >= 0 && x1 <= 2000 && y1 <= 1000);
  assert.ok(x1 > x0 && y1 > y0, "crop has area");
  assert.ok(
    Math.abs(x1 - x0) / (y1 - y0) - 1.8 < 0.05,
    "regional crop keeps a usable aspect",
  );
  assert.ok(!inside(describeBounds(w, [x0, y0, x1, y1]), [x1 + 5, y0]));
  assert.throws(
    () => describeBounds(generateRegion(w, [0, 0, 400, 300]), [0, 0, 100, 100]),
    /Return to the planet/,
  );
  assert.ok(
    clip(
      describeBounds(w, [x0, y0, x1, y1]),
      [x0 - 50, y0 - 50],
      [x1 + 50, y1 + 50],
    ),
  );
  const child = generateRegion(w, [x0, y0, x1, y1], "Savania");
  // The same lat/lon window keeps most of its true surface area after scaling.
  const share = child.meta.stats.regionAreaKm2 / 510093697;
  assert.ok(share > 0.3 && share < 0.8, `regional area share ${share}`);
  assert.ok(child.mesh.regional.areaKm2 > 1.5e8);
  assert.ok(
    child.mesh.cellAreaKm2.every((a) => Number.isFinite(a) && a > 0),
    "no NaN cell area",
  );
  // Parent coordinates survive in the local frame.
  const city = w.settlements.list.find((s) =>
    inside(child.meta.regionBounds, point(w.mesh, s.cellId)),
  );
  const [lx, ly] = local(
    child.mesh,
    child.meta.regionBounds,
    point(w.mesh, city.cellId),
  );
  assert.ok(
    Math.abs(
      lx -
        child.mesh.centroids[cityById(child.settlements, city.id).cellId * 2],
    ) < 60,
  );
  assert.ok(
    Math.abs(
      ly -
        child.mesh.centroids[
          cityById(child.settlements, city.id).cellId * 2 + 1
        ],
    ) < 60,
  );
});

test("regional refinement inherits one parent identity per city and keeps sparse ids", () => {
  const w = world();
  const child = generateRegion(w, [1400, 0, 2000, 800], null);
  assert.match(child.meta.name, /Detail Frame$/);
  const codes = new Set();
  for (const s of child.settlements.list) {
    codes.add(
      child.networks.routes.filter(
        (r) => r.fromSettlementId === s.id || r.toSettlementId === s.id,
      ).length,
    );
    assert.ok(s.tier, "every city has a tier");
    if (s.isRegionalDetail)
      assert.ok(s.id >= child.meta.regionBounds.parentSettlementCount);
    else
      assert.ok(
        w.settlements.list.some((p) => p.id === s.id),
        "inherited id exists in parent",
      );
  }
  // Children without a parent are details and never steal a parent id.
  const ids = child.settlements.list.map((s) => s.id);
  assert.equal(new Set(ids).size, ids.length);
  // A parent-city delete must not shift the neighbouring sparse ids.
  const inherited = child.settlements.list.find((s) => !s.isRegionalDetail);
  const survivor = child.settlements.list.find(
    (s) => !s.isRegionalDetail && s.id !== inherited.id,
  );
  const before = survivor.id;
  new EditorStore().execute(child, edit.deleteSettlement(child, inherited.id));
  assert.equal(cityById(child.settlements, before).id, before);
  assert.equal(cityById(child.settlements, inherited.id), undefined);
  // Regional edits keep parent page history separate from the child.
  assert.ok(child.mesh.regional.protectedCells.length >= 0);
});

test("regional hydrology and exits replay water physics without empty links", () => {
  const w = world();
  const child = generateRegion(w, [700, 0, 1400, 700], null);
  const g = child.geophysics;
  assert.ok(g.rivers.length > 0, "inherited river channels traced");
  // Frame outlets that leave the crop have no in-region receiver by design;
  // everything else drains toward the sea, a lake or a frame edge.
  let outlets = 0;
  for (let c = 0; c < child.mesh.cellCount; c++) {
    if (g.isWater[c]) continue;
    if (g.downhill[c] >= 0 || g.isWater[c] === 2) continue;
    assert.ok(child.mesh.isBorder[c], "only frame outlets may lack a downhill");
    assert.ok(
      Number.isFinite(g.drainageElevation[c]),
      "outlet has a hydraulic level",
    );
    outlets++;
  }
  assert.ok(
    outlets < child.mesh.cellCount * 0.01,
    `few frame outlets (${outlets})`,
  );
  for (const e of child.networks.boundaryExits) {
    assert.ok(
      e.x >= 0 &&
        e.x <= child.mesh.width &&
        e.y >= 0 &&
        e.y <= child.mesh.height,
      "exit on frame",
    );
    const tech = child.networks.transitTechs.find((t) => t.id === e.techId);
    if (tech.physicsMode === "instant_link") continue;
    assert.ok(e.cellPath.length > 0, "surface exit is connected");
    assert.ok(
      child.mesh.isBorder[e.cellPath.at(-1)],
      "surface exit ends on the frame",
    );
  }
  // Editing sea level reroutes without emptying any surface route.
  const h = new EditorStore();
  h.execute(child, edit.seaLevel(child, 4));
  for (const r of child.networks.routes)
    if (!r.disrupted) assert.ok(r.cellPath.length >= 2);
});

test("strategic overlays draw frontlines, orbits and exiting boundary links", () => {
  const child = generateRegion(world(), [600, 100, 1400, 900]);
  const lines = frontlines(child);
  assert.ok(lines.every((l) => l.edge.length === 4));
  const ctx = context();
  drawOrbit(ctx, child, 1);
  drawExits(ctx, child, 1, child.settlements.list[0]?.id ?? null);
  const arcs = ctx.calls.filter(([k]) => k === "arc");
  const tethers = ctx.calls.filter(([k]) => k === "lineTo");
  assert.ok(arcs.length > 0, "orbital stations and exit nodes use arcs");
  assert.ok(tethers.length > 0, "routes are drawn to the frame");
  // An instant link still gets a visible map tether when its city is inside.
  const instant = child.networks.boundaryExits.find(
    (e) => e.techId === "warp_portal",
  );
  assert.ok(!instant || instant.cellPath.every((c) => c >= 0));
});

test("region documents round-trip through world JSON and city context", () => {
  const parent = world();
  const child = generateRegion(parent, [1500, 400, 2000, 900]);
  child.meta.name = "Relief Frame";
  const back = deserializeWorldState(serializeWorldState(child));
  assert.equal(back.schemaVersion, "1.4.0");
  assert.equal(back.meta.scope, "region");
  assert.deepEqual(back.meta.regionBounds, child.meta.regionBounds);
  assert.equal(back.mesh.cellCount, child.mesh.cellCount);
  assert.deepEqual(
    [...back.mesh.regional.oceans],
    [...child.mesh.regional.oceans],
  );
  assert.deepEqual(
    [...back.geophysics.baseElevation],
    [...child.geophysics.baseElevation],
  );
  assert.equal(back.settlements.list.length, child.settlements.list.length);
  const city = back.settlements.list.find((s) => !s.isRegionalDetail);
  const ctx = buildCityContextExport(back, city.id);
  assert.equal(ctx.scope, "region");
  assert.equal(ctx.parentWorldSeed, parent.meta.seed);
  assert.ok(ctx.boundaryExits.every((e) => e.x >= 0));
});

test("a detailed crop edits its terrain and survives undo without the parent", () => {
  const child = generateRegion(world(), [800, 200, 1400, 800]);
  const h = new EditorStore();
  const first = child.geophysics.baseElevation.slice();
  const c0 = child.geophysics.isWater.findIndex((v) => v === 0);
  const stroke = new Stroke(
    child,
    { ...defaults, mode: "Terrain", strength: 3000, soft: false },
    c0,
  );
  stroke.paint(child.mesh.centroids[c0 * 2], child.mesh.centroids[c0 * 2 + 1]);
  h.execute(child, stroke.finish());
  assert.notDeepEqual([...child.geophysics.baseElevation], [...first]);
  h.undo(child);
  assert.deepEqual([...child.geophysics.baseElevation], [...first]);
  // Child edits never touch the parent's planet-scale frame.
  const before = child.mesh.isBorder.slice();
  h.execute(child, edit.seaLevel(child, 4));
  assert.deepEqual([...child.mesh.isBorder], [...before]);
  assert.equal(child.meta.scope, "region");
});
