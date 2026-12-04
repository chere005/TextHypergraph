const tokenPattern = /[\p{L}\p{N}][\p{L}\p{M}\p{N}]*(?:['’‐‑-][\p{L}\p{N}][\p{L}\p{M}\p{N}]*)*/gu;
const titles = new Set(['dr', 'hon', 'jr', 'mr', 'mrs', 'ms', 'prof', 'rev', 'sr', 'st']);
const searchIndexes = new WeakMap();
let japaneseSegmenter;

export function normalizeWord(word) {
  return word.normalize('NFC').toLowerCase().replaceAll('’', "'").replace(/[‐‑]/g, '-');
}

function sentenceBreak(gap, previous, next) {
  if (/[!?…。！？]/u.test(gap) || /(?:\r\n?|\n)[^\S\r\n]*(?:\r\n?|\n)/u.test(gap)) return true;
  if (!gap.includes('.')) return false;
  if (/^\.\s+$/u.test(gap)) {
    if (titles.has(previous.word)) return false;
    if (/^\p{Lu}$/u.test(previous.raw) && previous.raw !== 'I' && /^\p{Lu}/u.test(next)) return false;
  }
  return /\s/u.test(gap) || /^\p{Lu}/u.test(next);
}

function* wordSpans(text, tokenizer) {
  if (tokenizer === 'japanese') {
    japaneseSegmenter ??= new Intl.Segmenter('ja', { granularity:'word' });
    for (const { segment, index, isWordLike } of japaneseSegmenter.segment(text)) {
      if (isWordLike) yield [segment, index];
    }
  } else {
    for (const match of text.matchAll(tokenPattern)) yield [match[0], match.index];
  }
}

export function sourceTokens(text, tokenizer = 'english') {
  const tokens = [];
  const sentences = [];
  let tokenStart = 0;

  function closeSentence() {
    const last = tokens.at(-1);
    sentences.push({ start: tokens[tokenStart].start, end: last.end, tokenStart, tokenEnd: tokens.length });
    tokenStart = tokens.length;
  }

  for (const [raw, start] of wordSpans(text, tokenizer)) {
    const previous = tokens.at(-1);
    if (previous && sentenceBreak(text.slice(previous.end, start), previous, raw)) closeSentence();
    tokens.push({
      word: normalizeWord(raw), raw, start, end: start + raw.length,
      sentence: sentences.length, position: tokens.length - tokenStart,
    });
  }
  if (tokens.length) closeSentence();
  return { tokens, sentences };
}

function evaTokens(text, segments) {
  const tokens = [];
  const sentences = [];
  for (const line of text.matchAll(/[^\r\n]+/gu)) {
    const tokenStart = tokens.length;
    for (const match of line[0].matchAll(/\S+/gu)) {
      const raw = match[0];
      const start = line.index + match.index;
      tokens.push({ word: raw, raw, start, end: start + raw.length,
        sentence: sentences.length, position: tokens.length - tokenStart });
    }
    if (tokens.length > tokenStart) {
      sentences.push({ start: tokens[tokenStart].start, end: tokens.at(-1).end,
        tokenStart, tokenEnd: tokens.length });
    }
  }
  if (segments !== undefined) {
    if (!Array.isArray(segments) || segments.length !== sentences.length) {
      throw new RangeError('Each nonempty EVA line needs one source segment.');
    }
    for (const [index, source] of segments.entries()) {
      if (!source || typeof source.locus !== 'string' || typeof source.folio !== 'string') {
        throw new TypeError('Each EVA source segment needs a folio and locus.');
      }
      const { folio, locus, position } = source;
      Object.assign(sentences[index], { folio, locus });
      if (Number.isSafeInteger(position) && position > 0) sentences[index].position = position;
    }
  }
  return { tokens, sentences };
}

function compareWords(first, second) {
  return first < second ? -1 : first > second ? 1 : 0;
}

function compareSequences(first, second) {
  for (let index = 0; index < Math.min(first.length, second.length); index++) {
    if (first[index] !== second[index]) return first[index] - second[index];
  }
  return first.length - second.length;
}

export function buildGraph(text, width = 0, { tokenizer = 'english', segments } = {}) {
  if (typeof text !== 'string') throw new TypeError('Enter text to build a graph.');
  if (width === 'all') width = 0;
  if (typeof width === 'string' && /^[02345]$/.test(width)) width = Number(width);
  if (![0, 2, 3, 4, 5].includes(width)) throw new RangeError('Choose 2–5 words or all context widths.');
  if (!['english', 'eva', 'japanese'].includes(tokenizer)) throw new RangeError('Choose English, Japanese, or EVA tokenization.');

  const { tokens, sentences } = tokenizer === 'eva' ? evaTokens(text, segments) : sourceTokens(text, tokenizer);
  const sourceUnit = tokenizer === 'eva' ? (segments === undefined ? 'segment' : 'folio') : 'sentence';
  const counts = new Map();
  for (const token of tokens) counts.set(token.word, (counts.get(token.word) || 0) + 1);
  const words = [...counts].sort((first, second) => second[1] - first[1] || compareWords(first[0], second[0]));
  const ids = new Map(words.map(([word], index) => [word, index]));
  for (const token of tokens) token.id = ids.get(token.word);

  const groups = new Map();
  const pairs = new Map();
  const minimum = width || 2;
  const maximum = width || 5;
  let windowCount = 0;
  for (const { tokenStart, tokenEnd } of sentences) {
    for (let start = tokenStart; start + 1 < tokenEnd; start++) {
      const from = tokens[start].id;
      const to = tokens[start + 1].id;
      const pair = from * words.length + to;
      pairs.set(pair, (pairs.get(pair) || 0) + 1);
      const sequence = [from];
      const upper = Math.min(start + maximum, tokenEnd);
      for (let end = start + 1; end < upper; end++) {
        sequence.push(tokens[end].id);
        if (sequence.length < minimum) continue;
        const key = sequence.join(',');
        let group = groups.get(key);
        if (!group) {
          group = { sequence: sequence.slice(), sentenceCount: 0, starts: [] };
          groups.set(key, group);
        }
        const previous = group.starts.at(-1);
        if (previous === undefined || tokens[previous].sentence !== tokens[start].sentence) group.sentenceCount++;
        group.starts.push(start);
        windowCount++;
      }
    }
  }
  const edges = [...groups.values()]
    .map(({ sequence, sentenceCount, starts }) => {
      const sources = sourceUnit === 'folio' && starts.length > 1
        ? new Set(starts.map(start => sentences[tokens[start].sentence].folio)).size
        : sentenceCount;
      return [sequence, starts.length, sources, starts];
    })
    .sort((first, second) => second[1] - first[1] || second[2] - first[2] || compareSequences(first[0], second[0]));
  const transitions = [...pairs].map(([key, count]) => [
    Math.floor(key / words.length), key % words.length, count,
  ]).sort((first, second) => second[2] - first[2] || first[0] - second[0] || first[1] - second[1]);
  return { text, width, tokenizer, sourceUnit, words, edges, transitions, tokens, sentences, windowCount };
}

function evidenceRow(graph, tokenStart, length) {
  const tokenEnd = tokenStart + length;
  const tokens = graph.tokens.slice(tokenStart, tokenEnd);
  const { start, sentence } = tokens[0];
  const { end } = tokens.at(-1);
  const row = { sentence, tokenStart, tokenEnd, start, end, text: graph.text.slice(start, end),
    words: tokens.map(token => token.word) };
  const { folio, locus, position } = graph.sentences[sentence];
  if (folio !== undefined) Object.assign(row, { folio, locus });
  if (position !== undefined) row.position = position + tokens[0].position;
  return row;
}

export function edgeEvidence(graph, edgeIndex, limit = 10) {
  const edge = graph.edges[edgeIndex];
  if (!edge) return [];
  return edge[3].slice(0, limit).map(start => evidenceRow(graph, start, edge[0].length));
}

export function cvPattern(word) {
  let shape = '';
  for (const letter of normalizeWord(word).normalize('NFD')) {
    if (/\p{L}/u.test(letter)) shape += 'aeiou'.includes(letter) ? 'V' : 'C';
  }
  return shape;
}

function readPatterns(value) {
  const patterns = Array.isArray(value) ? value : (value.trim().split(/\s+/u).filter(Boolean));
  return patterns.map(pattern => {
    const normalized = pattern.toUpperCase();
    if (!/^[CV?*]+$/u.test(normalized)) throw new RangeError('Use C, V, ?, and * in each word pattern.');
    return normalized;
  });
}

function matchesCV(shape, pattern) {
  if (!shape) return false;
  let slot = 0;
  let glyph = 0;
  let star = -1;
  let consumed = 0;
  while (glyph < shape.length) {
    if (pattern[slot] === '*') {
      star = slot++;
      consumed = glyph;
    } else if (pattern[slot] === shape[glyph] || pattern[slot] === '?') {
      glyph++;
      slot++;
    } else if (star >= 0) {
      slot = star + 1;
      glyph = ++consumed;
    } else {
      return false;
    }
  }
  while (pattern[slot] === '*') slot++;
  return slot === pattern.length;
}

export function matchCV(word, pattern) {
  const patterns = readPatterns(pattern);
  return patterns.length === 1 && matchesCV(cvPattern(word), patterns[0]);
}

function searchIndex(graph) {
  const cached = searchIndexes.get(graph);
  if (cached) return cached;
  const ids = new Map(graph.words.map(([word], index) => [word, index]));
  const forms = graph.words.map(([word]) => cvPattern(word));
  const positions = graph.words.map(() => []);
  const adjacent = graph.words.map(() => []);
  graph.tokens.forEach((token, position) => positions[token.id].push(position));
  for (const [from, to] of graph.transitions) adjacent[from].push(to);
  const index = { ids, forms, positions, adjacent };
  searchIndexes.set(graph, index);
  return index;
}

function attestedPositions(graph, starts, sequence) {
  return starts.filter(start => {
    const sentence = graph.sentences[graph.tokens[start].sentence];
    return start + sequence.length <= sentence.tokenEnd &&
      sequence.every((id, offset) => graph.tokens[start + offset].id === id);
  });
}

function searchResult(graph, sequence, starts) {
  const attested = starts.length > 0;
  return {
    words: sequence.map(id => graph.words[id][0]), count: starts.length,
    attested, kind: attested ? 'attested' : 'recombined',
    evidence: starts.slice(0, 5).map(start => evidenceRow(graph, start, sequence.length)),
  };
}

function resultLimit(limit) {
  if (!Number.isSafeInteger(limit) || limit < 0) throw new RangeError('Enter a nonnegative number of results.');
}

function searchSeed(graph, ids, value) {
  const word = value.trim();
  if (!word) return null;
  return ids.get(graph.tokenizer === 'eva' ? word : normalizeWord(word));
}

export function walkGraph(graph, { start = '', length = 3, patterns = '', limit = 24 } = {}) {
  resultLimit(limit);
  const filters = readPatterns(patterns);
  const steps = filters.length || length;
  if (!Number.isSafeInteger(steps) || steps < 1) throw new RangeError('Enter a positive walk length.');
  if (!limit || !graph.words.length) return [];

  const { ids, forms, positions, adjacent } = searchIndex(graph);
  const seed = searchSeed(graph, ids, start);
  if (seed === undefined) return [];

  // Mark prefixes that can still reach a complete walk so dead ends do not consume the search.
  const reachable = [];
  for (let depth = steps - 1; depth >= 0; depth--) {
    const next = reachable[depth + 1];
    const pattern = filters[depth];
    reachable[depth] = Uint8Array.from(forms, (form, id) => (
      (!pattern || matchesCV(form, pattern)) && (!next || adjacent[id].some(target => next[target]))
    ));
  }

  const first = seed === null ? [...ids.values()] : [seed];
  const stack = [{ choices: first, cursor: 0 }];
  const path = [];
  const results = [];
  while (stack.length && results.length < limit) {
    const depth = stack.length - 1;
    const frame = stack[depth];
    if (frame.cursor === frame.choices.length) {
      stack.pop();
      continue;
    }
    const id = frame.choices[frame.cursor++];
    if (!reachable[depth][id]) continue;
    path[depth] = id;
    if (depth + 1 === steps) {
      const starts = attestedPositions(graph, positions[path[0]], path);
      results.push(searchResult(graph, path, starts));
    } else {
      stack.push({ choices: adjacent[id], cursor: 0 });
    }
  }
  return results;
}

export function searchCV(graph, pattern, { mode = 'attested', start = '', limit = 24 } = {}) {
  const filters = readPatterns(pattern);
  resultLimit(limit);
  if (mode !== 'attested' && mode !== 'walk') throw new RangeError('Choose attested matches or graph walks.');
  if (!filters.length || !limit) return [];
  if (mode === 'walk') return walkGraph(graph, { start, patterns: filters, limit });
  if (!graph.sentences.some(sentence => sentence.tokenEnd - sentence.tokenStart >= filters.length)) return [];

  const { ids, forms } = searchIndex(graph);
  const seed = searchSeed(graph, ids, start);
  if (seed === undefined) return [];
  const allowed = filters.map(pattern => Uint8Array.from(forms, form => matchesCV(form, pattern)));
  const groups = new Map();
  for (const { tokenStart, tokenEnd } of graph.sentences) {
    for (let position = tokenStart; position + filters.length <= tokenEnd; position++) {
      if (seed !== null && graph.tokens[position].id !== seed) continue;
      if (!allowed.every((slot, offset) => slot[graph.tokens[position + offset].id])) continue;
      const sequence = graph.tokens.slice(position, position + filters.length).map(token => token.id);
      const key = sequence.join(',');
      let group = groups.get(key);
      if (!group) {
        group = { sequence, starts: [] };
        groups.set(key, group);
      }
      group.starts.push(position);
    }
  }
  return [...groups.values()]
    .sort((first, second) => second.starts.length - first.starts.length ||
      compareSequences(first.sequence, second.sequence))
    .slice(0, limit).map(({ sequence, starts }) => searchResult(graph, sequence, starts));
}
