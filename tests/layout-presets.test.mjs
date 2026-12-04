import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const workerSource = readFileSync(new URL('../dist/layout.js', import.meta.url), 'utf8');
const graph = {
  size: 10,
  edges: Array.from({ length: 9 }, (_, index) => [[index, index + 1], index + 1]),
  weights: Array.from({ length: 10 }, (_, index) => index + 1),
  kinds: Uint8Array.from({ length: 10 }, (_, index) => index % 2),
};
const presets = ['force', 'rings', 'layers', 'grid'];
const defaults = { spread: 0.55, depth: 0.65, pull: 0.45 };

function layout(preset, settings, input = graph) {
  let result;
  const self = {
    postMessage({ positions, spatial }) {
      result = { positions: Array.from(positions), spatial: Array.from(spatial) };
    },
  };
  runInNewContext(workerSource, { self });
  self.onmessage({ data: { ...input, preset, settings } });
  return result;
}

test('the default layout is Force', () => {
  assert.deepEqual(layout(), layout('force', defaults));
});

test('each layout preset has distinct, repeatable coordinates and depth for every node', () => {
  const layouts = presets.map(preset => {
    const result = layout(preset);
    const { positions, spatial } = result;
    assert.deepEqual(result, layout(preset));
    assert.equal(positions.length, graph.size * 2);
    assert.equal(spatial.length, graph.size * 3);
    assert.ok(positions.every(Number.isFinite) && spatial.every(Number.isFinite));
    assert.deepEqual(positions, spatial.filter((_, index) => index % 3 !== 2));
    assert.ok(new Set(spatial.filter((_, index) => index % 3 === 2)).size > 1);
    return positions.join(',');
  });
  assert.equal(new Set(layouts).size, layouts.length);
});

test('Layers keeps distinct planar bands at zero depth and two broad incidence slabs with depth', () => {
  const flat = layout('layers', { ...defaults, depth: 0 });
  const rows = flat.positions.filter((_, index) => index % 2 === 1);
  const members = rows.filter((_, node) => graph.kinds[node] === 0);
  const hyperedges = rows.filter((_, node) => graph.kinds[node] === 1);
  assert.ok(Math.max(...members) < Math.min(...hyperedges));

  const { positions, spatial } = layout('layers');
  const depths = new Set(spatial.filter((_, index) => index % 3 === 2));
  assert.equal(depths.size, 2);
  const [memberDepth, hubDepth] = [...depths].sort((a, b) => a - b);
  assert.ok(hubDepth - memberDepth > 1100);
  const [yaw, pitch] = [-Math.PI / 6, Math.PI / 9];
  const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
  const frontPoints = new Set();
  const obliquePoints = new Set();
  const slabs = [[], []];
  for (let node = 0; node < graph.size; node++) {
    const kind = graph.kinds[node];
    const [x, y, z] = spatial.slice(node * 3, node * 3 + 3);
    assert.equal(z, kind === 0 ? memberDepth : hubDepth);
    frontPoints.add(positions.slice(node * 2, node * 2 + 2).join(','));
    const rotatedZ = -x * sy + z * cy;
    const viewDepth = y * sp + rotatedZ * cp;
    const scale = 2300 / (2300 - viewDepth);
    obliquePoints.add([Math.round((x * cy + z * sy) * scale), Math.round((y * cp - rotatedZ * sp) * scale)].join(','));
    slabs[kind].push({ x, y });
  }
  assert.equal(frontPoints.size, graph.size);
  assert.equal(obliquePoints.size, graph.size);
  for (const slab of slabs) {
    assert.ok(Math.max(...slab.map(p => p.x)) - Math.min(...slab.map(p => p.x)) > 1000);
    assert.ok(Math.max(...slab.map(p => p.y)) - Math.min(...slab.map(p => p.y)) > 500);
  }
});

test('Word Layers preserves frequency tiers and places each on a single depth plane', () => {
  const { spatial } = layout('layers', defaults, { ...graph, kinds: undefined });
  const depths = spatial.filter((_, index) => index % 3 === 2).reverse();
  assert.deepEqual(depths.map(depth => Math.sign(depth)), [-1, -1, -1, -1, 0, 0, 0, 0, 1, 1]);
  assert.equal(new Set(depths).size, 3);
});

test('Incidence slabs align strong pattern links despite opposite ranks', () => {
  const labels = 6;
  const input = {
    size: labels * 2,
    kinds: [...Array(labels).fill(0), ...Array(labels).fill(1)],
    weights: [6, 5, 4, 3, 2, 1, 1, 2, 3, 4, 5, 6],
    edges: Array.from({ length: labels }, (_, node) => [[node, node + labels], 200]),
  };
  input.edges.push([[5, 6], 1]);
  const { positions } = layout('layers', defaults, input);
  const gap = (from, to) => Math.hypot(positions[from * 2] - positions[to * 2], positions[from * 2 + 1] - positions[to * 2 + 1]);
  const matchedGap = Array.from({ length: labels }, (_, node) => gap(node, node + labels)).reduce((a, b) => a + b);
  const opposedGap = Array.from({ length: labels }, (_, node) => gap(node, labels * 2 - node - 1)).reduce((a, b) => a + b);
  assert.ok(matchedGap < opposedGap / 3);
});

test('Depth flattens every preset at zero and expands the usable depth range as it increases', () => {
  for (const preset of presets) {
    const flat = layout(preset, { ...defaults, depth: 0 });
    const near = layout(preset, { ...defaults, depth: 0.2 });
    const deep = layout(preset, { ...defaults, depth: 1 });
    const distinct = new Set();
    for (let node = 0; node < graph.size; node++) {
      const start = node * 3;
      assert.equal(flat.spatial[start + 2], 0);
      distinct.add(flat.spatial.slice(start, start + 2).join(','));
      assert.ok(Math.hypot(...deep.spatial.slice(start, start + 3)) < 1800);
    }
    assert.equal(distinct.size, graph.size, preset);
    const maxDepth = ({ spatial }) => Math.max(...spatial.filter((_, index) => index % 3 === 2).map(Math.abs));
    assert.ok(maxDepth(deep) > 3 * maxDepth(near) && maxDepth(near) > 0, preset);
  }
});

test('Spacing changes fitted geometry and Link pull changes only Clusters', () => {
  for (const preset of presets) {
    const narrow = layout(preset, { ...defaults, spread: 0 });
    const spaced = layout(preset, { ...defaults, spread: 1 });
    assert.ok(narrow.positions.some((coordinate, i) => Math.abs(coordinate - spaced.positions[i]) > 10), preset);

    const loose = layout(preset, { ...defaults, pull: 0 });
    const strong = layout(preset, { ...defaults, pull: 1 });
    if (preset === 'force') {
      assert.ok(loose.positions.some((coordinate, i) => Math.abs(coordinate - strong.positions[i]) > 10));
    } else {
      assert.deepEqual(loose, strong, preset);
    }
  }
});

test('Empty and single-node layouts are finite at the slider limits', () => {
  for (const preset of presets) {
    const settings = { spread: 1, depth: 1, pull: 1 };
    assert.deepEqual(layout(preset, settings, { size: 0, edges: [] }), { positions: [], spatial: [] });
    assert.deepEqual(layout(preset, settings, { size: 1, edges: [] }), { positions: [0, 0], spatial: [0, 0, 0] });
  }
});

test('Disconnected vertices still use depth in Clusters', () => {
  const { spatial } = layout('force', defaults, { size: 4, edges: [] });
  assert.equal(new Set(spatial.filter((_, index) => index % 3 === 2)).size, 4);
});
