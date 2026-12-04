import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { buildConsonantHypergraph } from '../dist/consonant-hypergraphs.mjs';
import { buildGraph, cvPattern } from '../dist/engine.mjs';

function enumerateWindows(graph) {
  const grouped = new Map();
  let omitted = 0;
  for (const { tokenStart, tokenEnd } of graph.sentences) {
    for (let first = tokenStart; first < tokenEnd; first++) {
      for (let width = 2; width <= Math.min(5, tokenEnd - first); width++) {
        const tokens = graph.tokens.slice(first, first + width);
        const members = tokens.map(({ word }) => cvPattern(word));
        if (!members.every(Boolean)) {
          omitted++;
          continue;
        }
        const pattern = members.join(' ');
        if (!grouped.has(pattern)) grouped.set(pattern, { count: 0, offsets: [] });
        const edge = grouped.get(pattern);
        edge.count++;
        if (edge.offsets.length < 3) edge.offsets.push([tokens[0].start, tokens.at(-1).end]);
      }
    }
  }
  return { grouped, omitted };
}

test('CV hyperedges preserve ordered positions, spelling and token counts, and original evidence', () => {
  const text = 'Cat dog cat. Bat, span 42 ran. Cat-dog Echo';
  const graph = buildGraph(text);
  const { edges, omitted } = buildConsonantHypergraph(graph, 'cv');
  const cvc = edges.find(({ pattern }) => pattern === 'CVC');
  assert.deepEqual(cvc.members, ['1:C', '2:V', '3:C']);
  assert.equal(cvc.count, 5);
  assert.equal(cvc.forms, 4);
  assert.equal(omitted, 1);
  assert.deepEqual(cvc.examples.map(({ start, end }) => text.slice(start, end)), ['Cat', 'dog', 'cat']);

  const sequences = buildConsonantHypergraph(graph, 'cv-sequences');
  const repeat = sequences.edges.find(({ pattern }) => pattern === 'CVC CVC');
  assert.deepEqual(repeat.members, ['CVC', 'CVC']);
  assert.equal(repeat.count, 2);
  assert.deepEqual(repeat.examples.map(({ start, end, sentence }) => [text.slice(start, end), sentence]),
    [['Cat dog', 0], ['dog cat', 0]]);
  assert.equal(sequences.omitted, 5);
});

test('Voynich CV hypergraphs cover all readable source positions and agree with the CVC catalog', () => {
  const data = new URL('../dist/data/', import.meta.url);
  const read = path => readFileSync(new URL(path, data), 'utf8');
  const text = read('voynich-zl3b.txt');
  const { segments } = JSON.parse(read('voynich-zl3b-loci.json'));
  const graph = buildGraph(text, 'all', { tokenizer: 'eva', segments });
  const words = buildConsonantHypergraph(graph, 'cv');
  const cvc = words.edges.find(({ pattern }) => pattern === 'CVC');
  const baseline = JSON.parse(read('runs.json'))['voynich-zl3b'];
  assert.equal(cvc.forms, baseline.cvForms);
  assert.equal(words.omitted + words.edges.reduce((count, edge) => count + edge.count, 0), baseline.tokens);
  assert.equal(cvc.examples[0].folio, segments[cvc.examples[0].sentence].folio);

  const sequences = buildConsonantHypergraph(graph, 'cv-sequences');
  const expected = enumerateWindows(graph);
  assert.equal(sequences.omitted, expected.omitted);
  assert.equal(sequences.edges.length, expected.grouped.size);
  assert.equal(sequences.omitted + sequences.edges.reduce((count, edge) => count + edge.count, 0), baseline.windows);
  for (const { pattern, count, examples } of sequences.edges) {
    assert.deepEqual({ count, offsets: examples.map(({ start, end }) => [start, end]) }, expected.grouped.get(pattern), pattern);
    for (const { sentence, folio, locus, position, start } of examples) {
      assert.equal(folio, segments[sentence].folio);
      assert.equal(locus, segments[sentence].locus);
      const first = graph.sentences[sentence].tokenStart;
      const token = graph.tokens.slice(first, graph.sentences[sentence].tokenEnd).find(token => token.start === start);
      assert.ok(token);
      const locusPosition = segments[sentence].position;
      assert.equal(position, locusPosition === undefined ? undefined : locusPosition + token.position);
    }
  }
});
