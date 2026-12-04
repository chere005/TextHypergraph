import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { buildGraph } from '../dist/engine.mjs';
import { parseSyntax } from '../dist/syntax.mjs';
import { buildSyntaxHypergraph } from '../dist/syntax-hypergraphs.mjs';

test('counts all observed productions and tag windows in The Yellow Wallpaper', () => {
  const source = readFileSync(new URL('../dist/data/yellow-wallpaper.txt', import.meta.url), 'utf8');
  const graph = buildGraph(source);
  const parsed = parseSyntax(graph);
  const productions = buildSyntaxHypergraph(graph, 'syntax', parsed);
  const sentence = productions.find(edge => edge.pattern === 'S(NP,VP)');
  assert.equal(productions.length, 600);
  assert.deepEqual(sentence.members, ['S', 'NP', 'VP']);
  assert.equal(sentence.count, 384);
  assert.equal(sentence.examples.length, 4);
  assert.deepEqual(productions.find(edge => edge.pattern === 'S(NP,NP,VP)').members, ['S', 'NP', 'NP', 'VP']);

  const windows = buildSyntaxHypergraph(graph, 'pos', parsed);
  assert.equal(windows.reduce((count, edge) => count + edge.count, 0), graph.windowCount);
  assert.ok(windows.some(edge => edge.members.length === 5));
  for (const { examples } of [...productions, ...windows]) {
    assert.ok(examples.length <= 4);
    for (const example of examples) {
      const span = graph.sentences[example.sentence];
      assert.equal(example.text, source.slice(example.start, example.end));
      assert.ok(example.tokenStart >= span.tokenStart);
      assert.ok(example.tokenEnd <= span.tokenEnd);
      assert.equal(example.start, graph.tokens[example.tokenStart].start);
      assert.equal(example.end, graph.tokens[example.tokenEnd - 1].end);
    }
  }
});

test('tag windows keep repeats and unknown tags but stop at missing leaves', () => {
  const graph = buildGraph('Red blue green yellow black. White orange purple.');
  const leaf = (token, label) => ({ children: [], token, label });
  const row = (sentence, children) => ({ sentence, tree: { children }, quality: 'partial' });
  const parsed = { sentences: [
    row(0, [leaf(4, 'AUX'), leaf(3, 'X'), leaf(1, 'N'), leaf(0, 'N')]),
    row(1, [leaf(5, 'X'), leaf(6, 'V'), leaf(7, 'N')]),
  ] };
  const windows = buildSyntaxHypergraph(graph, 'pos', parsed);
  assert.deepEqual(windows.map(edge => edge.pattern), ['N N', 'V N', 'X AUX', 'X V', 'X V N']);
  assert.deepEqual(windows.find(edge => edge.pattern === 'N N').members, ['N', 'N']);
  assert.equal(windows.find(edge => edge.pattern === 'X AUX').examples[0].text, 'yellow black');
  const eva = buildGraph('daiin chol', 'all', { tokenizer: 'eva' });
  assert.deepEqual(buildSyntaxHypergraph(eva, 'pos'), []);
  assert.deepEqual(buildSyntaxHypergraph(eva, 'syntax'), []);
});
