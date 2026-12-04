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

function layout(preset) {
  let result;
  const self = {
    postMessage({ positions, spatial }) {
      result = { positions: Array.from(positions), spatial: Array.from(spatial) };
    },
  };
  runInNewContext(workerSource, { self });
  self.onmessage({ data: { ...graph, preset } });
  return result;
}

test('the default layout is Force', () => {
  assert.deepEqual(layout(), layout('force'));
});

test('each layout preset has distinct, repeatable coordinates and depth for every node', () => {
  const layouts = ['force', 'rings', 'layers', 'grid'].map(preset => {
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

test('Layers separates member and hyperedge incidence nodes', () => {
  const { positions } = layout('layers');
  const rows = positions.filter((_, index) => index % 2 === 1);
  const members = rows.filter((_, node) => graph.kinds[node] === 0);
  const hyperedges = rows.filter((_, node) => graph.kinds[node] === 1);
  assert.ok(Math.max(...members) < Math.min(...hyperedges));
});
