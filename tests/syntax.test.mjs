import assert from 'node:assert/strict';
import test from 'node:test';
import { buildGraph } from '../dist/engine.mjs';
import { catalogSyntax, findSyntax, parseSyntax } from '../dist/syntax.mjs';

function terminals(node) {
  return node.children.length ? node.children.flatMap(terminals) : [node];
}

test('builds NP and VP structure with exact source offsets and original tokens', () => {
  const graph = buildGraph('The quick fox chased a rabbit.  She gave him a book.');
  const parsed = parseSyntax(graph);
  const first = parsed.sentences[0];
  assert.equal(first.quality, 'structured');
  assert.deepEqual(first.tree.children.map(node => node.label), ['NP', 'VP']);
  assert.deepEqual(first.tree.children[0].children.map(node => node.label), ['DET', 'ADJ', 'N']);
  assert.deepEqual(first.tree.children[1].children.map(node => node.label), ['V', 'NP']);
  assert.deepEqual(parsed.summary, { total: 2, structured: 2, partial: 0, fragment: 0, unknown: 0 });
  const leaves = parsed.sentences.flatMap(row => terminals(row.tree));
  assert.deepEqual(leaves.map(leaf => leaf.token), graph.tokens.map((_, index) => index));
  assert.deepEqual(leaves.map(leaf => graph.text.slice(leaf.start, leaf.end)), graph.tokens.map(token => token.raw));
});

test('matches direct ordered child patterns, nesting, wildcards, and whole token phrases', () => {
  const graph = buildGraph('The fox chased a rabbit. She gave him a book. He said that she saw the dog.');
  const parsed = parseSyntax(graph);
  assert.deepEqual(findSyntax(parsed, 'VP(V,NP)').map(match => match.node.text), ['chased a rabbit', 'saw the dog']);
  assert.deepEqual(findSyntax(parsed, 's (np, vp)', 'A RABBIT').map(match => match.sentence), [0]);
  assert.deepEqual(findSyntax(parsed, 'VP(V,SBAR)', 'she saw').map(match => match.node.text), ['said that she saw the dog']);
  assert.deepEqual(findSyntax(parsed, 'VP(V,*,NP)', 'a book').map(match => match.node.text), ['gave him a book']);
  assert.equal(findSyntax(parsed, 'VP(NP,V)').length, 0);
  assert.equal(findSyntax(parsed, 'VP', 'rab').length, 0);
  assert.equal(findSyntax(parsed, 'VP', 'a the').length, 0);
  assert.throws(() => findSyntax(parsed, 'S(NP,VP'), SyntaxError);
});

test('retains archaic and technical text, distinguishing fallback and fragments', () => {
  const graph = buildGraph('Thou art a scholar. An API caches raw bytecode. The blue sky.');
  const parsed = parseSyntax(graph);
  assert.deepEqual(parsed.sentences.map(row => row.quality), ['partial', 'partial', 'fragment']);
  assert.deepEqual(findSyntax(parsed, 'VP(V,NP)').map(match => match.node.text), ['art a scholar', 'caches raw bytecode']);
  assert.deepEqual(findSyntax(parsed, 'FRAG(NP)').map(match => match.node.text), ['The blue sky']);
  assert.equal(parsed.summary.unknown, 0);
  assert.equal(parsed.summary.partial, 2);
});

test('preserves inverted questions, auxiliaries, leading clauses, and word contractions', () => {
  const graph = buildGraph('Did Alice read the book? If the compiler fails, the pipeline stops. The committee can’t approve this plan.');
  const parsed = parseSyntax(graph);
  assert.equal(findSyntax(parsed, 'SQ(AUX,NP,VP)').length, 1);
  assert.equal(findSyntax(parsed, 'S(SBAR,S)').length, 1);
  const match = findSyntax(parsed, 'VP(AUX,V,NP)', "can't approve");
  assert.equal(match.length, 1);
  assert.equal(match[0].node.text, 'can’t approve this plan');
  assert.deepEqual(parsed.sentences.flatMap(row => terminals(row.tree)).map(leaf => leaf.text), graph.tokens.map(token => token.raw));
});

test('does not invent structure for empty input', () => {
  const parsed = parseSyntax(buildGraph('…'));
  assert.deepEqual(parsed.sentences, []);
  assert.equal(parsed.summary.total, 0);
  assert.deepEqual(findSyntax(parsed, 'S'), []);
});

test('catalogs each observed production, with all source occurrences and their sentence coverage', () => {
  const parsed = parseSyntax(buildGraph('The fox chased a rabbit. The blue sky. She said that she saw the dog.'));
  const catalog = catalogSyntax(parsed);
  const noun = catalog.find(entry => entry.pattern === 'NP(DET,N)');
  assert.deepEqual(noun.matches.map(({ sentence, node }) => [sentence, node.text]), [
    [0, 'The fox'], [0, 'a rabbit'], [2, 'the dog'],
  ]);
  assert.equal(catalog.find(entry => entry.pattern === 'FRAG(NP)').counts.fragment, 1);
  assert.ok(catalog.some(entry => entry.pattern === 'SBAR(SUB,S)'));
  assert.equal(catalog.some(entry => entry.pattern === 'N'), false);
  for (const { pattern, matches, counts } of catalog) {
    assert.deepEqual(matches.map(({ sentence, node }) => ({ sentence, node })), findSyntax(parsed, pattern));
    assert.equal(Object.values(counts).reduce((total, count) => total + count, 0), matches.length);
  }
  assert.deepEqual(catalogSyntax({ sentences: [] }), []);
});
