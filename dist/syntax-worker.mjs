import { findSyntax, parseSyntax } from './syntax.mjs';

let parsed;
self.onmessage = ({ data }) => {
  try {
    if (data.graph) parsed = parseSyntax(data.graph);
    if (!parsed) throw new Error('Build a graph first.');
    const matches = findSyntax(parsed, data.pattern, data.contains);
    const results = matches.slice(0, data.limit).map(match => ({
      ...match,
      quality: parsed.sentences[match.sentence]?.quality,
    }));
    self.postMessage({ id: data.id, total: matches.length, results, summary: parsed.summary });
  } catch (error) {
    self.postMessage({ id: data.id, error: error.message });
  }
};
