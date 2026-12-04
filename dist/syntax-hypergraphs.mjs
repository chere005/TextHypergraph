import { catalogSyntax, parseSyntax } from './syntax.mjs';
const exampleLimit = 4;
const maxWidth = 5;

function firstToken(node) {
  while (node.children.length) node = node.children[0];
  return node.token;
}

function endToken(node) {
  while (node.children.length) node = node.children.at(-1);
  return node.token + 1;
}

function syntaxProductions(parsed) {
  return catalogSyntax(parsed).map(({ pattern, matches }) => {
    const { node } = matches[0];
    return {
      pattern,
      members: [node.label, ...node.children.map(child => child.label)],
      count: matches.length,
      examples: matches.slice(0, exampleLimit).map(({ sentence, node, quality }) => ({
        text: node.text, sentence, start: node.start, end: node.end,
        tokenStart: firstToken(node), tokenEnd: endToken(node), quality,
      })),
    };
  });
}

function writeTags(node, tags, tokenStart) {
  if (node.token !== undefined) tags[node.token - tokenStart] = node.label;
  for (const child of node.children) writeTags(child, tags, tokenStart);
}

function partOfSpeechWindows(graph, parsed) {
  const records = new Map();
  for (const { sentence, tree, quality } of parsed.sentences) {
    const { tokenStart, tokenEnd } = graph.sentences[sentence];
    const tags = new Array(tokenEnd - tokenStart);
    writeTags(tree, tags, tokenStart);
    for (let first = 0; first < tags.length - 1; first++) {
      const members = [];
      for (let at = first; at < tags.length && at < first + maxWidth; at++) {
        const tag = tags[at];
        // An omitted leaf breaks the source sequence. The parser's explicit X tag is kept.
        if (tag === undefined) break;
        members.push(tag);
        if (members.length < 2) continue;
        const pattern = members.join(' ');
        let entry = records.get(pattern);
        if (!entry) {
          entry = { pattern, members: members.slice(), count: 0, examples: [] };
          records.set(pattern, entry);
        }
        entry.count++;
        if (entry.examples.length < exampleLimit) {
          const { start } = graph.tokens[tokenStart + first];
          const { end } = graph.tokens[tokenStart + at];
          entry.examples.push({ text: graph.text.slice(start, end), sentence, start, end,
            tokenStart: tokenStart + first, tokenEnd: tokenStart + at + 1, quality });
        }
      }
    }
  }
  return [...records.values()].sort((a, b) => b.count - a.count || a.pattern.localeCompare(b.pattern, 'en'));
}

export function buildSyntaxHypergraph(graph, mode, parsed) {
  if (mode !== 'syntax' && mode !== 'pos') throw new RangeError('Choose syntax productions or part-of-speech windows.');
  if (graph.tokenizer === 'eva') return [];
  const analysis = parsed ?? parseSyntax(graph);
  return mode === 'syntax' ? syntaxProductions(analysis) : partOfSpeechWindows(graph, analysis);
}
