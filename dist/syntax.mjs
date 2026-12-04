// POS tags come from Compromise 14.21.0 (MIT). Phrase structure is assigned locally.
import tagger from './vendor/compromise-two.mjs';

const archaicPronouns = new Set(['thou', 'thee', 'ye']);
const archaicDeterminers = new Set(['thy', 'thine']);
const archaicVerbs = new Set(['art', 'dost', 'doth', 'hast', 'hath', 'shalt', 'wilt', 'wast', 'wert', 'saith', 'spake', 'gat']);
const archaicAuxiliaries = new Set(['dost', 'doth', 'hast', 'hath', 'shalt', 'wilt']);
const technicalVerbs = new Set([
  'align', 'annotate', 'benchmark', 'cache', 'classify', 'cluster', 'compile', 'decode', 'deploy',
  'encode', 'encrypt', 'filter', 'hash', 'index', 'parse', 'query', 'quantize', 'render', 'serialize',
  'stop', 'synthesize', 'tokenize', 'transcode', 'validate', 'vectorize',
]);
const subordinators = new Set(['although', 'because', 'before', 'if', 'since', 'unless', 'when', 'whereas', 'while']);
const coordinators = new Set(['and', 'but', 'nor', 'or', 'yet']);
const questionAuxiliaries = new Set('am are can could did do does had has have is may might must shall should was were will would'.split(' '));
const maxDepth = 32;

function normal(word) {
  return word.normalize('NFC').replace(/[‘’]/g, "'").toLowerCase();
}

function classify(word, tags) {
  if (archaicPronouns.has(word)) return ['PRON', true];
  if (archaicDeterminers.has(word)) return ['DET', true];
  if (archaicVerbs.has(word)) return [archaicAuxiliaries.has(word) ? 'AUX' : 'V', true];
  if (tags.has('Pronoun')) return ['PRON', false];
  if (tags.has('Determiner') || tags.has('Possessive')) return ['DET', false];
  if (word === 'to' && tags.has('Particle')) return ['PART', false];
  if (coordinators.has(word)) return ['CONJ', false];
  if (subordinators.has(word) && !tags.has('Preposition')) return ['SUB', false];
  if (tags.has('Preposition')) return ['PREP', false];
  if (tags.has('Conjunction')) return ['SUB', false];
  if (tags.has('Auxiliary') || tags.has('Modal')) return ['AUX', false];
  if (tags.has('Verb')) return ['V', false];
  if (tags.has('Adverb') || tags.has('Negative')) return ['ADV', false];
  if (tags.has('Adjective')) return ['ADJ', false];
  if (tags.has('Value')) return ['NUM', false];
  if (tags.has('Noun')) return ['N', false];
  if (tags.has('Particle')) return ['PART', false];
  if (/^\p{N}+(?:[.,]\p{N}+)*$/u.test(word)) return ['NUM', true];
  return ['X', true];
}

function technicalVerb(word) {
  const uninflected = word.replace(/(?:es|ed|ing)$/, '');
  return technicalVerbs.has(word) || technicalVerbs.has(word.replace(/[sd]$/, '')) ||
    technicalVerbs.has(uninflected) || technicalVerbs.has(uninflected + 'e');
}

function retagTechnicalPredicate(leaves) {
  if (leaves.some(leaf => leaf.label === 'V' || leaf.label === 'AUX')) return;
  const index = leaves.findIndex((leaf, i) => i > 0 && ['N', 'PRON'].includes(leaves[i - 1].label) &&
    ['N', 'X'].includes(leaf.label) && technicalVerb(normal(leaf.text)) &&
    (i === leaves.length - 1 ? /(?:s|ed)$/.test(normal(leaf.text)) :
      ['DET', 'ADJ', 'ADV', 'N', 'PRON', 'NUM'].includes(leaves[i + 1].label)));
  if (index >= 0) {
    leaves[index].label = 'V';
    leaves[index].fallback = true;
  }
}

function leavesFor(source, sentence, tokens) {
  const sentenceText = source.slice(sentence.start, sentence.end);
  const terms = tagger(sentenceText).json({ offset: true }).flatMap(row => row.terms)
    .filter(term => term.offset?.length > 0);
  let cursor = 0;
  const leaves = tokens.map((token, index) => {
    const start = token.start - sentence.start;
    const end = token.end - sentence.start;
    while (cursor < terms.length && terms[cursor].offset.start + terms[cursor].offset.length <= start) cursor++;
    const tags = new Set();
    for (let j = cursor; j < terms.length && terms[j].offset.start < end; j++) {
      for (const tag of terms[j].tags) tags.add(tag);
    }
    const [label, fallback] = classify(normal(token.raw), tags);
    return {
      label, children: [], token: sentence.tokenStart + index, text: token.raw,
      start: token.start, end: token.end, fallback, proper: tags.has('ProperNoun'),
    };
  });
  retagTechnicalPredicate(leaves);
  return leaves;
}

function phraseBuilder(source, leaves) {
  function make(label, children) {
    const { start } = children[0];
    const { end } = children.at(-1);
    return { label, children, text: source.slice(start, end), start, end };
  }

  function punctuated(index) {
    return index > 0 && /[,;:—]/u.test(source.slice(leaves[index - 1].end, leaves[index].start));
  }

  function nounPhrase(start, end) {
    if (start >= end) return [null, start];
    let i = start;
    let head = false;
    const modifiers = ['DET', 'ADJ', 'NUM', 'N'];
    if (leaves[i]?.label === 'PRON') return [make('NP', leaves.slice(i, i + 1)), i + 1];
    while (i < end && modifiers.includes(leaves[i].label)) {
      if (i > start && (punctuated(i) || (head && leaves[i].label === 'DET') ||
          (head && leaves[i].proper && !leaves[i - 1].proper))) break;
      head ||= ['N', 'NUM'].includes(leaves[i].label);
      i++;
    }
    return head ? [make('NP', leaves.slice(start, i)), i] : [null, start];
  }

  function part(index, end, depth) {
    const leaf = leaves[index];
    if (leaf.label === 'PREP') {
      const [object, next] = nounPhrase(index + 1, end);
      return object ? [make('PP', [leaf, object]), next] : [leaf, index + 1];
    }
    if (leaf.label === 'PART' && index + 1 < end && leaves[index + 1].label === 'V' && depth < maxDepth) {
      return [make('INF', [leaf, verbPhrase(index + 1, end, depth + 1)]), end];
    }
    if (leaf.label === 'SUB' && index + 1 < end && depth < maxDepth) {
      return [make('SBAR', [leaf, clause(index + 1, end, depth + 1)]), end];
    }
    if (leaf.label === 'ADJ' || leaf.label === 'ADV') {
      const [nominal, next] = nounPhrase(index, end);
      if (nominal) return [nominal, next];
      let finish = index + 1;
      while (finish < end && leaves[finish].label === leaf.label && !punctuated(finish)) finish++;
      return [make(leaf.label === 'ADJ' ? 'ADJP' : 'ADVP', leaves.slice(index, finish)), finish];
    }
    const [nominal, next] = nounPhrase(index, end);
    return nominal ? [nominal, next] : [leaf, index + 1];
  }

  function phrases(start, end, depth) {
    const children = [];
    let index = start;
    while (index < end) {
      const [child, next] = part(index, end, depth);
      const prior = children.at(-2);
      if (prior?.label === 'NP' && children.at(-1).label === 'CONJ' && child.label === 'NP') {
        children.splice(-2, 2, make('NP', [prior, children.at(-1), child]));
      } else children.push(child);
      index = next;
    }
    return children;
  }

  function verbPhrase(start, end, depth) {
    return make('VP', phrases(start, end, depth));
  }

  function predicateIndex(start, end) {
    for (let i = start; i < end; i++) {
      if (leaves[i].label === 'V' || leaves[i].label === 'AUX') return i;
    }
    return end;
  }

  function clause(start, end, depth) {
    const head = predicateIndex(start, end);
    if (depth >= maxDepth || head === end) return make('FRAG', phrases(start, end, maxDepth));
    if (leaves[start].label === 'SUB') {
      for (let i = head + 1; i + 1 < end; i++) {
        if (!punctuated(i)) continue;
        retagTechnicalPredicate(leaves.slice(i, end));
        if (predicateIndex(i, end) < end) {
          const subordinate = make('SBAR', [leaves[start], clause(start + 1, i, depth + 1)]);
          return make('S', [subordinate, clause(i, end, depth + 1)]);
        }
      }
    }
    for (let i = head + 1; i + 2 < end; i++) {
      if (leaves[i].label === 'SUB') break;
      if (leaves[i].label !== 'CONJ') continue;
      const [subject, next] = nounPhrase(i + 1, end);
      if (subject && predicateIndex(next, end) < end) {
        return make('S', [clause(start, i, depth + 1), leaves[i], clause(i + 1, end, depth + 1)]);
      }
    }
    if (head === start && questionAuxiliaries.has(normal(leaves[head].text)) &&
        /^\s*\?/u.test(source.slice(leaves[end - 1].end, leaves[end - 1].end + 3))) {
      const [subject, next] = nounPhrase(head + 1, end);
      if (subject && predicateIndex(next, end) < end) {
        return make('SQ', [{ ...leaves[head], label: 'AUX' }, subject, verbPhrase(next, end, depth)]);
      }
    }
    let startVP = head;
    while (startVP > start && leaves[startVP - 1].label === 'ADV') startVP--;
    return make('S', [...phrases(start, startVP, depth), verbPhrase(startVP, end, depth)]);
  }

  return clause(0, leaves.length, 0);
}

function* walk(node) {
  yield node;
  for (const child of node.children) yield* walk(child);
}

// Spans use the source graph's UTF-16 offsets. A leaf's token indexes graph.tokens.
// Quality describes this grammar's coverage, not a probability that the analysis is correct.
export function parseSyntax(graph) {
  const sentences = [];
  const summary = { total: 0, structured: 0, partial: 0, fragment: 0, unknown: 0 };
  for (const [sentence, span] of graph.sentences.entries()) {
    const tokens = graph.tokens.slice(span.tokenStart, span.tokenEnd);
    if (!tokens.length) continue;
    const leaves = leavesFor(graph.text, span, tokens);
    const tree = phraseBuilder(graph.text, leaves);
    const unknown = leaves.filter(leaf => leaf.label === 'X').length;
    const fallback = leaves.filter(leaf => leaf.fallback).length;
    const stray = [...walk(tree)].some(node => node.label === 'FRAG' ||
      (node.label === 'S' && node.children.some(child => child.label === 'N' || child.label === 'DET')));
    const quality = tree.label === 'FRAG' ? 'fragment' : unknown || fallback || stray ? 'partial' : 'structured';
    sentences.push({ sentence, tree, quality, unknown, fallback });
    summary[quality]++;
    summary.total++;
    summary.unknown += unknown;
  }
  return { sentences, summary };
}

// A production records a phrase and the labels of its immediate children, in order.
export function catalogSyntax(parsed) {
  const catalog = new Map();
  for (const { sentence, tree, quality } of parsed.sentences) {
    for (const node of walk(tree)) {
      if (!node.children.length) continue;
      const pattern = `${node.label}(${node.children.map(child => child.label).join(',')})`;
      if (!catalog.has(pattern)) catalog.set(pattern, { pattern, matches: [], counts: { structured: 0, partial: 0, fragment: 0 } });
      const entry = catalog.get(pattern);
      entry.matches.push({ sentence, node, quality });
      entry.counts[quality]++;
    }
  }
  return [...catalog.values()].sort((a, b) => b.matches.length - a.matches.length || a.pattern.localeCompare(b.pattern, 'en'));
}

function patternTree(pattern) {
  const pieces = pattern.match(/[a-z]+|[*,()]|\S/gi) || [];
  let index = 0;
  function parse(depth) {
    const label = pieces[index++]?.toUpperCase();
    if (!label || !/^[A-Z]+$|^\*$/.test(label) || depth > maxDepth) throw new SyntaxError('Expected a phrase label');
    if (pieces[index] !== '(') return { label };
    index++;
    const children = [parse(depth + 1)];
    while (pieces[index] === ',') {
      index++;
      children.push(parse(depth + 1));
    }
    if (pieces[index++] !== ')') throw new SyntaxError('Close each phrase with a parenthesis');
    return { label, children };
  }
  const root = pieces.length ? parse(0) : { label: '*' };
  if (index !== pieces.length) throw new SyntaxError('Unexpected text after the phrase pattern');
  return root;
}

function matchesTree(pattern, node) {
  return (pattern.label === '*' || pattern.label === node.label) && (!pattern.children ||
    (pattern.children.length === node.children.length && pattern.children.every((child, i) => matchesTree(child, node.children[i]))));
}

function containsWords(node, query) {
  if (!query.length) return true;
  const words = [...walk(node)].filter(descendant => descendant.token !== undefined).map(leaf => normal(leaf.text));
  return words.some((_, i) => query.every((word, offset) => words[i + offset] === word));
}

// Children match exactly in order. Bare labels match any node with that label, and * is a wildcard.
// A word filter matches a contiguous sequence of whole source tokens inside the matched subtree.
export function findSyntax(parsed, pattern = '', subtreeWords = '') {
  const query = patternTree(pattern);
  const words = normal(subtreeWords).match(/[\p{L}\p{N}\p{M}]+(?:['-][\p{L}\p{N}\p{M}]+)*/gu) || [];
  const matches = [];
  for (const { sentence, tree } of parsed.sentences) {
    for (const node of walk(tree)) if (matchesTree(query, node) && containsWords(node, words)) matches.push({ sentence, node });
  }
  return matches;
}
