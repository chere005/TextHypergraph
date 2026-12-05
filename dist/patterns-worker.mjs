import { buildGraph } from './engine.mjs';
import { buildConsonantHypergraph } from './consonant-hypergraphs.mjs';
import { buildSyntaxHypergraph } from './syntax-hypergraphs.mjs';
import { parseSyntax } from './syntax.mjs';
import { corpusDataPath } from './corpora.mjs';

let corpus;
let graph;
let parsed;

async function readData(file, json = false) {
  const response = await fetch(corpusDataPath(file));
  if (!response.ok) throw new Error('Could not load the corpus.');
  return json ? response.json() : response.text();
}

self.onmessage = async ({ data: { id, sample, mode } }) => {
  try {
    if (!graph) {
      corpus ??= Promise.all([sample.text ?? readData(sample.file), sample.segments && readData(sample.segments, true)]);
      const [text, locations] = await corpus;
      graph ??= buildGraph(text, 'all', { tokenizer:sample.tokenizer, segments:locations?.segments });
    }

    let result;
    if (mode === 'syntax' || mode === 'pos') {
      parsed ??= parseSyntax(graph);
      result = { edges:buildSyntaxHypergraph(graph, mode, parsed), omitted:0 };
    } else {
      result = buildConsonantHypergraph(graph, mode);
    }
    self.postMessage({ id, ...result, text:graph.text });
  } catch (error) {
    self.postMessage({ id, error:error.message });
  }
};
