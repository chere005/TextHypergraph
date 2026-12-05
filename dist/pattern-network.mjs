import { createNetwork } from './network.mjs';

const patternKey = pattern => `p:${pattern}`;
const memberKey = member => `m:${member}`;

export function buildPatternNetwork(patterns) {
  const words = [];
  const kinds = [];
  const edges = [];
  const transitions = [];
  const indices = new Map();
  const membersByPattern = new Map();

  function addNode(key, label, kind, count) {
    if (!indices.has(key)) {
      indices.set(key, words.length);
      words.push([key, 0, label]);
      kinds.push(kind);
    }
    const index = indices.get(key);
    words[index][1] += count;
    return index;
  }

  for (const { pattern, members, count } of patterns) {
    const hub = addNode(patternKey(pattern), pattern, 1, count);
    const positions = members.map(memberKey);
    membersByPattern.set(pattern, positions);
    const distinct = new Map();
    for (const [order, key] of positions.entries()) {
      const vertex = addNode(key, members[order], 0, count);
      distinct.set(vertex, (distinct.get(vertex) ?? 0) + 1);
    }
    for (const [vertex, multiplicity] of distinct) {
      const weight = multiplicity * count;
      edges.push([[hub, vertex], weight]);
      transitions.push([hub, vertex, weight]);
    }
  }
  return { words, edges, transitions, nodeKinds: Uint8Array.from(kinds), membersByPattern };
}

export function createPatternNetwork({ canvas, status, tooltip, orbit, onPattern, onMember }) {
  let membersByPattern = new Map();
  const network = createNetwork({ canvas, status, tooltip, orbit, emptyMessage: 'No patterns match this view.',
    onWord(key) {
      if (key.startsWith('p:')) onPattern(key.slice(2));
      else onMember(key.slice(2));
    },
  });
  return {
    load(patterns) {
      const model = buildPatternNetwork(patterns);
      membersByPattern = model.membersByPattern;
      network.load(model);
    },
    selectPattern(pattern) {
      const members = membersByPattern.get(pattern);
      const hub = members ? patternKey(pattern) : '';
      network.select(hub);
      network.highlight(members ? [hub, ...members] : [], true, { incidence: true });
    },
    setLayout: network.setLayout,
    setViewSettings: network.setViewSettings,
    spatialView: network.spatialView,
    pauseSpin: network.pauseSpin,
    fit: network.fit,
    zoom: network.zoom,
  };
}
