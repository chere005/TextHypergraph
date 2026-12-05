import assert from 'node:assert/strict';
import test from 'node:test';
import { findBookRelation, findFullRelation } from '../dist/full-collection-view.mjs';

test('overview selections retain the hub, order, and repeated members of the exact relation', () => {
  const indices = Uint32Array.of(3, 0, 3, 1, 4, 1, 4, 0, 5, 0, 5, 1, 5, 0);
  const arities = Uint8Array.of(2, 2, 3);
  assert.deepEqual(findFullRelation(indices, arities, [1, 0]), {
    hubs:Uint32Array.of(4), indices:Uint32Array.of(4, 1, 4, 0),
  });
  assert.deepEqual(findFullRelation(indices, arities, [0, 1, 0]), {
    hubs:Uint32Array.of(5), indices:Uint32Array.of(5, 0, 5, 1, 5, 0),
  });
  assert.equal(findFullRelation(indices, arities, [0, 0, 1]), null);
});

test('a selected book relation retains each copy, each ordered slot, and each cross-book bridge', () => {
  const nodes = [['a', 2, 0, 0], ['b', 1, 0, 1], ['a', 2, 1, 0], ['b', 1, 1, 1]];
  const indices = Uint32Array.of(4, 0, 4, 1, 5, 0, 5, 1, 5, 0, 6, 2, 6, 3, 6, 2);
  const data = { nodes, indices, arities:Uint8Array.of(2, 3, 3), relationCopies:Uint32Array.of(0, 1, 3) };
  assert.deepEqual(findBookRelation(data, [0, 1, 0]), {
    hubs:Uint32Array.of(5, 6), indices:indices.slice(4), bridges:Uint32Array.of(5, 6),
  });
  assert.equal(findBookRelation(data, [1, 0, 0]), null);
});
