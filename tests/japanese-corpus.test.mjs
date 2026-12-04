import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { buildGraph, edgeEvidence } from '../dist/engine.mjs';

const read = file => readFileSync(new URL('../dist/data/' + file, import.meta.url), 'utf8');

test('Japanese uses word boundaries and keeps exact source offsets', () => {
  const text = '私は猫です。明日は雨。';
  const graph = buildGraph(text, 'all', { tokenizer:'japanese' });
  assert.deepEqual(graph.tokens.map(token => token.word), ['私', 'は', '猫', 'です', '明日', 'は', '雨']);
  assert.equal(graph.sentences.length, 2);
  assert.equal(graph.windowCount, 9);
  assert.equal(graph.words.find(([word]) => word === 'は')[1], 2);
  for (const [index] of graph.edges.entries()) {
    for (const item of edgeEvidence(graph, index)) {
      assert.equal(item.text, text.slice(item.start, item.end));
      assert.ok(!item.text.includes('。'));
    }
  }
});

test('bundled Japanese word counts reproduce from their texts', () => {
  const { samples } = JSON.parse(read('japanese.json'));
  const runs = JSON.parse(read('japanese-runs.json'));
  for (const sample of samples) {
    const graph = buildGraph(read(sample.file), 'all', { tokenizer:sample.tokenizer });
    const run = runs[sample.id];
    assert.equal(graph.tokens.length, run.tokens);
    assert.equal(graph.words.length, run.words);
    assert.equal(graph.windowCount, run.windows);
    assert.equal(graph.edges.length, run.relations);
    assert.equal(graph.sentences.length, run.sentences);
  }
});
