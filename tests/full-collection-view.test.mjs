import assert from 'node:assert/strict';
import test from 'node:test';
import { findFullRelation } from '../dist/full-collection-view.mjs';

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
