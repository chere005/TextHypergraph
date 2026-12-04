import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { buildGraph, searchCV } from '../dist/engine.mjs';
import { cvPresets, syntaxPresets } from '../dist/presets.mjs';
import { findSyntax, parseSyntax } from '../dist/syntax.mjs';

const source = name => readFileSync(new URL('../dist/data/' + name, import.meta.url), 'utf8');

test('letter presets find their named examples in the bundled English and EVA corpora', () => {
  const english = buildGraph(source('lantern.txt'), 2);
  const eva = buildGraph(source('voynich-zl3b.txt'), 2, {
    tokenizer: 'eva', segments: JSON.parse(source('voynich-zl3b-loci.json')).segments,
  });
  for (const [type, graph] of Object.entries({ english, eva })) {
    for (const [pattern, example] of cvPresets[type]) {
      const rows = searchCV(graph, pattern, { start: example.split(' ')[0], limit: 40 });
      const row = rows.find(result => result.words.join(' ') === example);
      assert.ok(row?.attested && row.count > 0, `${type} preset ${pattern} matches ${example}`);
    }
  }
});

test('every tree preset finds a construction in the bundled starter text', () => {
  const parsed = parseSyntax(buildGraph(source('lantern.txt'), 2));
  for (const [pattern] of syntaxPresets) {
    assert.ok(findSyntax(parsed, pattern).length > 0, `starter matches ${pattern}`);
  }
});
