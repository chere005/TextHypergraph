import assert from 'node:assert/strict';
import test from 'node:test';
import { createCollectionIndex } from '../dist/collection-hypergraph.mjs';
import { buildGraph, sourceTokens } from '../dist/engine.mjs';

const records = [
  { id:'first', title:'First source', group:'First group', text:'Light, LIGHT light light turns. After light. Light light!' },
  { id:'second', title:'Second source', group:'Second group', text:'LIGHT light. Light returns. No re-light here.' },
  { id:'empty', title:'Empty source', text:'' },
];

function collection() {
  const index = createCollectionIndex();
  for (const record of records) index.addDocument(record);
  return index;
}

test('collection totals agree with the independently built source graphs', () => {
  const { documents, totals, suggested } = collection().summary();
  const graphs = records.map(({ text }) => buildGraph(text));
  assert.deepEqual(documents, records.map(({ id, title, group }, index) => ({ id, title, group,
    tokens:graphs[index].tokens.length, windows:graphs[index].windowCount })));
  assert.deepEqual(totals, { tokens:graphs.reduce((sum, graph) => sum + graph.tokens.length, 0),
    windows:graphs.reduce((sum, graph) => sum + graph.windowCount, 0),
    words:new Set(graphs.flatMap(graph => graph.words.map(([word]) => word))).size });
  assert.equal(suggested[0], 'light');
});

test('query windows deduplicate overlaps and preserve per-document counts and raw evidence', () => {
  const result = collection().search('“LiGhT light”');
  assert.equal(result.query, 'light light');
  assert.deepEqual(result.counts, [4, 1, 0]);
  assert.equal(result.matches, 5);
  const expected = new Map();
  for (const [document, { text }] of records.entries()) {
    const graph = buildGraph(text);
    for (const [ids, count] of graph.edges) {
      const words = ids.map(id => graph.words[id][0]);
      if (!words.some((word, index) => word === 'light' && words[index + 1] === 'light')) continue;
      const pattern = words.join(' ');
      if (!expected.has(pattern)) expected.set(pattern, []);
      expected.get(pattern).push([document, count]);
    }
  }
  assert.equal(result.relations.length, expected.size);
  for (const { pattern, members, count, documents, counts, examples } of result.relations) {
    assert.deepEqual(counts, expected.get(pattern), pattern);
    assert.equal(count, counts.reduce((sum, [, amount]) => sum + amount, 0));
    assert.equal(documents, counts.length);
    assert.equal(examples.length, documents);
    assert.deepEqual(members, pattern.split(' '));
    for (const example of examples) {
      const record = records[example.document];
      assert.equal(example.documentId, record.id);
      assert.equal(example.text, record.text.slice(example.start, example.end));
      assert.deepEqual(sourceTokens(example.text).tokens.map(token => token.word), members);
    }
  }
  const pair = result.relations.find(relation => relation.pattern === 'light light');
  assert.deepEqual(pair.examples.map(example => example.text), ['Light, LIGHT', 'LIGHT light']);
  assert.equal(result.windows, result.relations.reduce((sum, relation) => sum + relation.count, 0));
});

test('sentence and document boundaries hold and longer phrases still have exact counts', () => {
  const index = createCollectionIndex();
  index.addDocument({ id:'left', title:'Left', text:'left edge. next edge. one two three four five six.' });
  index.addDocument({ id:'right', title:'Right', text:'right edge. a heart’s line.' });
  assert.equal(index.search('edge next').matches, 0);
  assert.equal(index.search('six right').matches, 0);
  const long = index.search('one two three four five six');
  assert.deepEqual(long.counts, [1, 0]);
  assert.deepEqual(long.relations, []);
  assert.equal(index.search("HEART'S").matches, 1);
  assert(index.search('edge', 2).relations.every(relation => relation.members.length === 2));
  assert.deepEqual(index.search('!!').counts, [0, 0]);
  assert.throws(() => index.search('edge', 6), RangeError);
});
