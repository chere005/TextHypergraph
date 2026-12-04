import { cvPattern } from './engine.mjs';

const exampleLimit = 3;

function evidence(graph, first, length) {
  const token = graph.tokens[first];
  const source = graph.sentences[token.sentence];
  const example = { start: token.start, end: graph.tokens[first + length - 1].end, sentence: token.sentence };
  if (source.folio !== undefined) Object.assign(example, { folio: source.folio, locus: source.locus });
  if (source.position !== undefined) example.position = source.position + token.position;
  return example;
}

function finish(graph, grouped, length) {
  return [...grouped.values()]
    .sort((first, second) => second.count - first.count || first.pattern.localeCompare(second.pattern, 'en'))
    .map(({ starts, ...edge }) => ({ ...edge, examples: starts.map(start => evidence(graph, start, length(edge))) }));
}

function wordShapes(graph, shapes) {
  const grouped = new Map();
  let omitted = 0;
  for (const [id, [, count]] of graph.words.entries()) {
    const pattern = shapes[id];
    if (!pattern) {
      omitted += count;
      continue;
    }
    if (!grouped.has(pattern)) {
      const members = Array.from(pattern, (letter, position) => `${position + 1}:${letter}`);
      grouped.set(pattern, { pattern, members, count: 0, forms: 0, starts: [] });
    }
    const edge = grouped.get(pattern);
    edge.count += count;
    edge.forms++;
  }
  for (const [start, token] of graph.tokens.entries()) {
    const edge = grouped.get(shapes[token.id]);
    if (edge && edge.starts.length < exampleLimit) edge.starts.push(start);
  }
  return { edges: finish(graph, grouped, () => 1), omitted };
}

function shapeSequences(graph, shapes) {
  const grouped = new Map();
  let omitted = 0;
  for (const [sequence, count, , starts] of graph.edges) {
    const members = sequence.map(id => shapes[id]);
    if (members.includes('')) {
      omitted += count;
      continue;
    }
    const pattern = members.join(' ');
    if (!grouped.has(pattern)) grouped.set(pattern, { pattern, members, count: 0, starts: [] });
    const edge = grouped.get(pattern);
    edge.count += count;

    // Each relation's starts are in source order. Merge only its first candidates.
    for (const start of starts.slice(0, exampleLimit)) {
      if (edge.starts.length === exampleLimit && start >= edge.starts.at(-1)) break;
      edge.starts.push(start);
      edge.starts.sort((first, second) => first - second);
      if (edge.starts.length > exampleLimit) edge.starts.pop();
    }
  }
  return { edges: finish(graph, grouped, edge => edge.members.length), omitted };
}

export function buildConsonantHypergraph(graph, mode) {
  const shapes = graph.words.map(([word]) => cvPattern(word));
  if (mode === 'cv') return wordShapes(graph, shapes);
  if (mode === 'cv-sequences') return shapeSequences(graph, shapes);
  throw new RangeError('Choose word shapes or shape sequences.');
}
