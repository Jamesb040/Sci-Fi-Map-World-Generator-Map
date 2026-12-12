const { Canvas, Path2D } = require('skia-canvas');
global.Path2D = Path2D;
global.document = {
  createElement(tag) {
    if (tag !== 'canvas') throw new Error('only canvas supported: ' + tag);
    return new Canvas(300, 150);
  },
};
const { generateWorld, applySeaLevelUpdate } = require('/tmp/p2.cjs');
const { createDefaultParams } = require('/tmp/c2.cjs');
const { MapRenderer } = require('/tmp/r.cjs');

function render(world, layers, camera, W, H, file) {
  const canvas = new Canvas(W, H);
  const ctx = canvas.getContext('2d');
  const renderer = new MapRenderer();
  renderer.renderFrame(ctx, W, H, 1, world, camera, layers, -1, -1, null);
  canvas.saveAsSync(file);
  console.log('wrote', file);
}

const baseLayers = {
  baseMode: 'biomes', hillshade: true, rivers: true, borders: true, transit: true,
  seawalls: true, resourceNodes: false, sprawl: true, settlements: true, settlementLights: true, labels: true, graticule: true,
};

const p = { ...createDefaultParams('future_earth', 'MERIDIAN-2148') };
const t0 = Date.now();
const w0 = generateWorld(p);
console.log('generated', w0.mesh.cellCount, Date.now() - t0, 'ms');
const w = applySeaLevelUpdate(w0, 40);
console.log('slr', w.meta.seaLevelOffsetM);

// Global view
render(w, baseLayers, { x: 1000, y: 500, zoom: 0.45 }, 1600, 900, '/tmp/m_global.png');
render(w, baseLayers, { x: 1000, y: 500, zoom: 0.82 }, 1600, 900, '/tmp/m_fit.png');
// Coastal megacity close view
const city = w.settlements.list.find(s => s.tier === 'Megacity' && s.seawallProtected) || w.settlements.list.find(s => s.tier === 'Megacity') || w.settlements.list[0];
const cx = w.mesh.centroids[city.cellId * 2], cy = w.mesh.centroids[city.cellId * 2 + 1];
console.log('city', city.name, city.tier, city.seawallProtected, cx, cy);
render(w, baseLayers, { x: cx, y: cy, zoom: 6 }, 1600, 900, '/tmp/m_close.png');
render(w, { ...baseLayers, baseMode: 'elevation' }, { x: 1000, y: 500, zoom: 0.8 }, 1600, 900, '/tmp/m_elev.png');
render(w, { ...baseLayers, baseMode: 'sprawl' }, { x: 1000, y: 500, zoom: 0.8 }, 1600, 900, '/tmp/m_sprawl.png');
