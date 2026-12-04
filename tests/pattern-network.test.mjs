import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildPatternNetwork } from '../dist/pattern-network.mjs';

test('incidence graph keeps hubs distinct and preserves every ordered member position', () => {
  const graph = buildPatternNetwork([
    { pattern: 'NP', members: ['NP', 'VP', 'NP'], count: 4 },
    { pattern: 'VP(NP,VP)', members: ['VP', 'NP', 'VP'], count: 7 },
  ]);
  assert.deepEqual(graph.words, [['p:NP', 4, 'NP'], ['m:NP', 15, 'NP'], ['m:VP', 18, 'VP'],
    ['p:VP(NP,VP)', 7, 'VP(NP,VP)']]);
  assert.deepEqual([...graph.nodeKinds], [1, 0, 0, 1]);
  assert.deepEqual(graph.membersByPattern.get('NP'), ['m:NP', 'm:VP', 'm:NP']);
  assert.deepEqual(graph.membersByPattern.get('VP(NP,VP)'), ['m:VP', 'm:NP', 'm:VP']);
  assert.deepEqual(graph.transitions, [[0, 1, 8], [0, 2, 4], [3, 2, 14], [3, 1, 7]]);
  assert.deepEqual(graph.edges, graph.transitions.map(([hub, vertex, weight]) => [[hub, vertex], weight]));
});
