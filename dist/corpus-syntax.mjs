import { catalogSyntax, findSyntax, parseSyntax } from './syntax.mjs';

let parsed;
let catalog;
let lastCatalog;
let lastSearch;
let activeRequest;
let activeRows = [];

function observedRows({ query, pattern, quality, catalogKey }, response) {
  const key = JSON.stringify([query, quality]);
  if (lastCatalog?.key !== key) {
    const matches = catalog.map(entry => ({ entry, count: quality ? entry.counts[quality] : entry.matches.length }))
      .filter(({ entry, count }) => count > 0 && entry.pattern.includes(query));
    if (quality) matches.sort((a, b) => b.count - a.count || a.entry.pattern.localeCompare(b.entry.pattern, 'en'));
    lastCatalog = { key, matches };
  }
  const { matches } = lastCatalog;
  const active = matches.find(({ entry }) => entry.pattern === pattern) ?? matches[0];
  response.observedPattern = active?.entry.pattern ?? '';
  if (catalogKey !== key) {
    response.catalogKey = key;
    response.catalogRows = matches.map(({ entry, count }) => ({ pattern:entry.pattern, count }));
  }
  return active?.entry.matches ?? [];
}

self.onmessage = ({ data }) => {
  const { id, view, pattern, quality, inspect } = data;
  try {
    if (inspect !== undefined) {
      if (id === activeRequest && activeRows[inspect]) self.postMessage({ id, inspect, row:activeRows[inspect] });
      return;
    }
    if (data.graph) {
      parsed = parseSyntax(data.graph);
      catalog = catalogSyntax(parsed);
      lastSearch = undefined;
      lastCatalog = undefined;
    }
    const response = { id, coverage: parsed.summary };
    let matches;
    if (view === 'observed') {
      matches = observedRows(data, response);
    } else if (view === 'sentences') {
      matches = parsed.sentences.map(({ sentence, tree, quality }) => ({ sentence, node: tree, quality }));
    } else {
      if (lastSearch?.pattern !== pattern) {
        const matches = findSyntax(parsed, pattern).map(row => ({ ...row, quality: parsed.sentences[row.sentence].quality }));
        lastSearch = { pattern, matches };
      }
      matches = lastSearch.matches;
    }
    activeRequest = id;
    activeRows = quality ? matches.filter(row => row.quality === quality) : matches;
    response.rows = activeRows.map(({ sentence, node }) => {
      const text = node.text.length > 240 ? node.text.slice(0, 240).trimEnd() + '…' : node.text;
      return { sentence, start:node.start, text, label:node.label };
    });
    self.postMessage(response);
  } catch (error) {
    self.postMessage({ id, error:error.message });
  }
};
