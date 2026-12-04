import assert from 'node:assert/strict';
import test from 'node:test';
import { buildGraph, cvPattern, edgeEvidence, matchCV, searchCV, walkGraph } from '../dist/engine.mjs';

function namedEdges(graph) {
  return graph.edges.map(([ids, count, sentenceCount]) => [
    ids.map(id => graph.words[id][0]).join(' '), count, sentenceCount,
  ]);
}

test('graph counts all widths once and retains word order, isolated words, and exact source positions', () => {
  const text = 'In time, in TIME. In rain we sing!\n\nTime.';
  const graph = buildGraph(text, 'all');
  assert.equal(graph.windowCount, 12);
  assert.deepEqual(graph.words, [['in', 3], ['time', 3], ['rain', 1], ['sing', 1], ['we', 1]]);
  assert.deepEqual(graph.sentences.map(row => [row.tokenStart, row.tokenEnd]), [[0, 4], [4, 8], [8, 9]]);
  assert.equal(graph.tokens[3].raw, 'TIME');
  assert.equal(graph.tokens[3].word, 'time');
  assert.equal(graph.tokens[3].sentence, 0);
  assert.equal(graph.tokens[3].position, 3);
  assert.equal(text.slice(graph.tokens[3].start, graph.tokens[3].end), 'TIME');
  assert.deepEqual(namedEdges(buildGraph(text, 2)), [
    ['in time', 2, 1], ['in rain', 1, 1], ['time in', 1, 1], ['rain we', 1, 1], ['we sing', 1, 1],
  ]);
  assert.equal(buildGraph(text, 3).windowCount, 4);
  assert.equal(buildGraph(text, 4).windowCount, 2);
  assert.equal(buildGraph(text, 5).windowCount, 0);
  const edge = graph.edges.findIndex(row => row[0].length === 2 && row[1] === 2);
  assert.deepEqual(edgeEvidence(graph, edge), [
    { sentence: 0, tokenStart: 0, tokenEnd: 2, start: 0, end: 7, text: 'In time', words: ['in', 'time'] },
    { sentence: 0, tokenStart: 2, tokenEnd: 4, start: 9, end: 16, text: 'in TIME', words: ['in', 'time'] },
  ]);
  assert.deepEqual(JSON.parse(JSON.stringify(graph)), graph);
});

test('repeated word paths retain exact arity and count distinct source sentences', () => {
  const graph = buildGraph('Go go go. Go go. Go now.', 2);
  assert.deepEqual(namedEdges(graph), [['go go', 3, 2], ['go now', 1, 1]]);
  assert.deepEqual(graph.edges[0][0], [0, 0]);
  assert.deepEqual(graph.transitions, [[0, 0, 3], [0, 1, 1]]);
  assert.deepEqual(edgeEvidence(graph, 0).map(example => example.sentence), [0, 0, 1]);
  assert.deepEqual(namedEdges(buildGraph(graph.text, 3)), [['go go go', 1, 1]]);
});

test('lexical normalization preserves pasted Unicode spelling and avoids common title boundaries', () => {
  const graph = buildGraph('Mr. D’Arcy reads co‑authors’ notes. café and naïve; fly. below!', 2);
  assert.deepEqual(graph.sentences.map(({ tokenStart, tokenEnd }) => (
    graph.tokens.slice(tokenStart, tokenEnd).map(token => token.word)
  )), [['mr', "d'arcy", 'reads', 'co-authors', 'notes'], ['café', 'and', 'naïve', 'fly'], ['below']]);
  assert.deepEqual(graph.tokens.slice(0, 5).map(token => token.raw), ['Mr', 'D’Arcy', 'reads', 'co‑authors', 'notes']);
  assert.equal(cvPattern('café'), 'CVCV');
  assert.equal(cvPattern('naïve'), 'CVVCV');
  assert.equal(cvPattern('D’Arcy'), 'CVCCC');
  assert.equal(cvPattern('rhythm'), 'CCCCCC');
});

test('CV wildcards match complete word shapes and multiword search reports attested source copies', () => {
  assert.equal(matchCV('fox', 'C?C'), true);
  assert.equal(matchCV('fox', 'C?'), false);
  assert.equal(matchCV('fox', 'C*C'), true);
  assert.equal(matchCV('fox', '*V*'), true);
  assert.equal(matchCV('try', 'CCC*'), true);
  assert.equal(matchCV('123', '*'), false);
  assert.throws(() => matchCV('fox', 'go'), RangeError);
  const graph = buildGraph('Red fox ran. Blue fox slept. RED fox ran.', 5);
  const matches = searchCV(graph, 'cvc CVC CVC', { start: 'rED' });
  assert.deepEqual(matches.map(({ words, count, kind }) => [words, count, kind]), [
    [['red', 'fox', 'ran'], 2, 'attested'],
  ]);
  assert.deepEqual(matches[0].evidence.map(item => item.text), ['Red fox ran', 'RED fox ran']);
  assert.deepEqual(searchCV(graph, 'CVC CVC CCVCC'), []);
  assert.deepEqual(searchCV(graph, 'CVC CVC CCVCC', { mode: 'walk', start: 'red' }), [
    { words: ['red', 'fox', 'slept'], count: 0, attested: false, kind: 'recombined', evidence: [] },
  ]);
});

test('walks distinguish attested phrases from recombinations and never add cross-sentence transitions', () => {
  const graph = buildGraph('Red fox ran. Blue fox slept. red fox ran.', 5);
  assert.equal(graph.edges.length, 0);
  const results = walkGraph(graph, { start: 'red', length: 3 });
  assert.deepEqual(results.map(({ words, count, attested }) => [words, count, attested]), [
    [['red', 'fox', 'ran'], 2, true], [['red', 'fox', 'slept'], 0, false],
  ]);
  assert.deepEqual(walkGraph(graph, { start: 'ran', length: 2 }), []);
  assert.deepEqual(walkGraph(graph, { start: 'missing', length: 3 }), []);
  assert.equal(walkGraph(graph, { start: 'red', length: 3, limit: 1 }).length, 1);
});

test('blank inputs, invalid widths, and unpunctuated paragraph breaks are handled', () => {
  const graph = buildGraph('…  \n  !', 0);
  assert.deepEqual(graph.words, []);
  assert.deepEqual(graph.sentences, []);
  assert.deepEqual(walkGraph(graph), []);
  assert.deepEqual(searchCV(graph, '*'), []);
  assert.throws(() => buildGraph('test', 6), RangeError);
  assert.deepEqual(namedEdges(buildGraph('red fox\n\nblue bird', 2)), [
    ['blue bird', 1, 1], ['red fox', 1, 1],
  ]);
});

test('EVA keeps literal forms and original positions, respects rows, and counts unique folios', () => {
  const text = " daiin qo@160;dy daiin\r\n\r\n ' qokedy daiin\n  daiin qo@160;dy daiin\nqo@160;dy daiin";
  const segments = [
    { folio: 'f1r', locus: 'f1r.1,@P0', position: 10 },
    { folio: 'f2v', locus: 'f2v.3,+P0', position: 1 },
    { folio: 'f1r', locus: 'f1r.5,+P0', position: 4 },
    { folio: 'f3r', locus: 'f3r.2,+P0', position: 1 },
  ];
  const graph = buildGraph(text, 'all', { tokenizer: 'eva', segments });
  assert.equal(graph.tokenizer, 'eva');
  assert.equal(graph.sourceUnit, 'folio');
  assert.equal(graph.windowCount, 10);
  assert.deepEqual(graph.words, [['daiin', 6], ['qo@160;dy', 3], ["'", 1], ['qokedy', 1]]);
  assert.deepEqual(graph.sentences.map(({ folio, locus, position }) => ({ folio, locus, position })), segments);
  const edges = namedEdges(graph);
  assert.deepEqual(edges[0], ['qo@160;dy daiin', 3, 2]);
  assert.deepEqual(edges[1], ['daiin qo@160;dy', 2, 1]);
  assert.equal(edges.some(([sequence]) => sequence === "daiin '"), false);
  assert.equal(edges.some(([sequence]) => sequence === 'daiin daiin'), false);
  const evidence = edgeEvidence(graph, 0);
  assert.deepEqual(evidence.map(({ folio, locus, position, text, words }) => (
    { folio, locus, position, text, words }
  )), [
    { folio: 'f1r', locus: 'f1r.1,@P0', position: 11, text: 'qo@160;dy daiin', words: ['qo@160;dy', 'daiin'] },
    { folio: 'f1r', locus: 'f1r.5,+P0', position: 5, text: 'qo@160;dy daiin', words: ['qo@160;dy', 'daiin'] },
    { folio: 'f3r', locus: 'f3r.2,+P0', position: 1, text: 'qo@160;dy daiin', words: ['qo@160;dy', 'daiin'] },
  ]);
  assert.equal(cvPattern('qo@160;dy'), 'CVCC');
  assert.equal(searchCV(graph, 'CVCC CVVVC', { start: 'qo@160;dy' })[0].count, 3);
  assert.deepEqual(walkGraph(graph, { start: "'", length: 2 })[0].words, ["'", 'qokedy']);
  assert.deepEqual(walkGraph(graph, { start: 'QO@160;DY', length: 2 }), []);
});

test('EVA without source metadata still uses line boundaries, even for punctuation-heavy spellings', () => {
  const graph = buildGraph("A'b d.aiin\n\nsheedy daiin", 2, { tokenizer: 'eva' });
  assert.equal(graph.sourceUnit, 'segment');
  assert.deepEqual(namedEdges(graph), [["A'b d.aiin", 1, 1], ['sheedy daiin', 1, 1]]);
  assert.equal(edgeEvidence(graph, 0)[0].folio, undefined);
  assert.throws(() => buildGraph('foo\nbar', 2, { tokenizer: 'eva', segments: [{ folio: 'f1r', locus: 'f1r.1,@P0' }] }),
    RangeError);
  assert.throws(() => buildGraph('foo', 2, { tokenizer: 'eva', segments: [null] }), TypeError);
});
