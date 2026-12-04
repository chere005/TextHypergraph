import { catalogSyntax, findSyntax, parseSyntax } from './syntax.mjs';

let parsed;
let catalog;
let lastSearch;

function catalogPage({ query, pattern, quality, catalogOffset, limit }) {
  const matches = catalog.map(entry => ({ entry, count: quality ? entry.counts[quality] : entry.matches.length }))
    .filter(({ entry, count }) => count > 0 && entry.pattern.includes(query));
  if (quality) matches.sort((a, b) => b.count - a.count || a.entry.pattern.localeCompare(b.entry.pattern, 'en'));
  const page = matches.slice(catalogOffset, catalogOffset + limit);
  const active = page.find(({ entry }) => entry.pattern === pattern) ?? page[0];
  return {
    catalogTotal: matches.length,
    catalogRows: page.map(({ entry, count }) => ({ pattern: entry.pattern, count })),
    maximum: matches[0]?.count ?? 0,
    active,
  };
}

self.onmessage = ({ data }) => {
  const { id, view, pattern, quality, offset, limit } = data;
  try {
    if (data.graph) {
      parsed = parseSyntax(data.graph);
      catalog = catalogSyntax(parsed);
      lastSearch = undefined;
    }
    const response = { id, coverage: parsed.summary };
    let matches;
    if (view === 'observed') {
      const { active, ...page } = catalogPage(data);
      Object.assign(response, page, { observedPattern: active?.entry.pattern ?? '' });
      matches = active?.entry.matches ?? [];
    } else if (view === 'sentences') {
      matches = parsed.sentences.map(({ sentence, tree, quality }) => ({ sentence, node: tree, quality }));
    } else {
      if (lastSearch?.pattern !== pattern) {
        const matches = findSyntax(parsed, pattern).map(row => ({ ...row, quality: parsed.sentences[row.sentence].quality }));
        lastSearch = { pattern, matches };
      }
      matches = lastSearch.matches;
    }
    const selected = quality ? matches.filter(row => row.quality === quality) : matches;
    self.postMessage({ ...response, total: selected.length, rows: selected.slice(offset, offset + limit) });
  } catch (error) {
    self.postMessage({ id, error:error.message });
  }
};
