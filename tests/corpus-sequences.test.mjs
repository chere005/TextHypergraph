import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { filterSequences, indexSequences, readWindow, windowLengths } from '../dist/corpus-sequences.mjs';
import { buildGraph, matchCV } from '../dist/engine.mjs';

const data = new URL('../dist/data/', import.meta.url);
const read = path => readFileSync(new URL(path, data), 'utf8');
const { samples } = JSON.parse(read('samples.json'));
const runs = JSON.parse(read('runs.json'));
const filters = { length:0, query:'', exact:false };

test('every bundled window has a distinct source position and contributes to its ranked relation', () => {
  for (const sample of samples) {
    const segments = sample.segments ? JSON.parse(read(sample.segments)).segments : undefined;
    const graph = buildGraph(read(sample.file), 'all', { tokenizer:sample.tokenizer, segments });
    const index = indexSequences(graph);
    const relationKeys = filterSequences(index, { ...filters, view:'relations' });
    const windowKeys = filterSequences(index, { ...filters, view:'windows' });
    const expected = runs[sample.id];
    assert.equal(relationKeys.length, expected.relations, sample.id);
    assert.equal(windowKeys.length, expected.windows, sample.id);
    assert.equal(graph.words.filter(([word]) => matchCV(word, 'CVC')).length, expected.cvForms, sample.id);
    const occurrences = new Uint32Array(relationKeys.length);
    let cursor = 0;
    for (const { tokenStart, tokenEnd } of graph.sentences) {
      for (let start = tokenStart; start < tokenEnd; start++) {
        for (const length of windowLengths) {
          const end = start + length;
          if (end > tokenEnd) break;
          const row = readWindow(index, windowKeys[cursor++]);
          assert.equal(row.start, start);
          assert.equal(row.end, end);
          assert.equal(index.labels[row.relation], graph.tokens.slice(start, end).map(token => token.word).join(' '));
          occurrences[row.relation]++;
        }
      }
    }
    assert.equal(cursor, windowKeys.length);
    assert.deepEqual([...occurrences], graph.edges.map(edge => edge[1]), sample.id);
  }
});

test('exact sequence filters preserve repeats, case rules, and the requested length', () => {
  const query = { ...filters, query:'Can’t   can’t', exact:true, view:'windows' };
  const english = indexSequences(buildGraph('Can’t can’t stop. Can’t can’t.'));
  const eva = indexSequences(buildGraph('Can’t can’t stop\nCan’t can’t', 'all', { tokenizer:'eva' }));
  const matches = filterSequences(english, query);
  assert.deepEqual(matches.map(key => readWindow(english, key).start), [0, 3]);
  assert.equal(filterSequences(english, { ...query, length:3 }).length, 0);
  assert.equal(filterSequences(english, { ...query, exact:false }).length, 3);
  assert.equal(filterSequences(eva, { ...query, query:'can’t can’t' }).length, 0);
  assert.equal(filterSequences(eva, query).length, 2);
});
