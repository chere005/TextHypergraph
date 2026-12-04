import { readFileSync, writeFileSync } from 'node:fs';
import { buildGraph, matchCV, searchCV, walkGraph } from '../dist/engine.mjs';
import { findSyntax, parseSyntax } from '../dist/syntax.mjs';

const data = new URL('../dist/data/', import.meta.url);
const manifest = JSON.parse(readFileSync(new URL('samples.json', data), 'utf8'));
const runs = {};
for (const sample of manifest.samples) {
  const graph = buildGraph(readFileSync(new URL(sample.file, data), 'utf8'), 0);
  const parsed = parseSyntax(graph);
  const counts = {
    tokens: graph.tokens.length,
    sentences: graph.sentences.length,
    words: graph.words.length,
    relations: graph.edges.length,
    windows: graph.windowCount,
    cvForms: graph.words.filter(([word]) => matchCV(word, 'CVC')).length,
    syntaxMatches: findSyntax(parsed, 'S(NP,VP)').length,
    walkExamples: walkGraph(graph, {length: 3, limit: 3}).map(({words, kind}) => ({words, kind})),
    cvExamples: searchCV(graph, 'CVC', {limit: 3}).map(match => match.words),
    syntaxCoverage: parsed.summary,
  };
  if (!counts.words || !counts.relations || counts.sentences !== parsed.summary.total) {
    throw new Error(`Incomplete run for ${sample.id}`);
  }
  runs[sample.id] = counts;
  console.log(`${sample.title}: ${counts.tokens} tokens, ${counts.relations} relations, ${counts.cvForms} CVC forms, ${counts.syntaxMatches} syntax matches`);
}
writeFileSync(new URL('runs.json', data), JSON.stringify(runs, null, 2) + '\n');
