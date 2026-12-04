import { findSyntax, parseSyntax } from './syntax.mjs';

let parsed;
self.onmessage = ({ data }) => {
  const { id, pattern, quality, offset, limit } = data;
  try {
    if (data.graph) parsed = parseSyntax(data.graph);
    const matches = pattern ? findSyntax(parsed, pattern) : parsed.sentences.map(({ sentence, tree }) => ({ sentence, node:tree }));
    const selected = quality ? matches.filter(row => parsed.sentences[row.sentence].quality === quality) : matches;
    const rows = selected.slice(offset, offset + limit).map(row => ({ ...row, quality:parsed.sentences[row.sentence].quality }));
    self.postMessage({ id, total:selected.length, rows, coverage:parsed.summary });
  } catch (error) {
    self.postMessage({ id, error:error.message });
  }
};
