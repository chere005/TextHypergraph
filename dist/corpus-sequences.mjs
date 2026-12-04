import { normalizeWord } from './engine.mjs';

export const windowLengths = [2, 3, 4, 5];

export function indexSequences(graph) {
  const lengths = [0, ...windowLengths];
  const totals = Object.fromEntries(lengths.map(length => [length, { relations: 0, windows: 0 }]));
  const windowRelations = new Uint32Array(graph.tokens.length * windowLengths.length);
  const labels = graph.edges.map(([words, count, , starts], id) => {
    const length = words.length;
    for (const start of starts) windowRelations[start * windowLengths.length + length - windowLengths[0]] = id + 1;
    totals[length].windows += count;
    totals[length].relations++;
    return words.map(word => graph.words[word][0]).join(' ');
  });
  totals[0] = { relations: graph.edges.length, windows: graph.windowCount };
  return { graph, labels, totals, windowRelations };
}

export function filterSequences(index, { length, query, exact, view }) {
  const { graph, labels, windowRelations } = index;
  const text = query.trim().replace(/\s+/gu, ' ');
  const search = graph.tokenizer === 'eva' ? text : normalizeWord(text);
  const matches = (label, id) => (!length || graph.edges[id][0].length === length) &&
    (!search || (exact ? label === search : label.includes(search)));
  const relations = [];
  const visible = view === 'windows' ? new Uint8Array(labels.length) : null;
  for (const [id, label] of labels.entries()) {
    if (!matches(label, id)) continue;
    if (visible) visible[id] = 1;
    else relations.push(id);
  }
  if (!visible) return relations;

  const windows = [];
  for (let key = 0; key < windowRelations.length; key++) {
    const relation = windowRelations[key];
    if (relation && visible[relation - 1]) windows.push(key);
  }
  return windows;
}

export function readWindow(index, key) {
  const relation = index.windowRelations[key] - 1;
  const start = Math.floor(key / windowLengths.length);
  return { start, end: start + windowLengths[key % windowLengths.length], relation };
}
