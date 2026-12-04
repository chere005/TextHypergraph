import { sourceTokens } from './engine.mjs';

const minWidth = 2;
const maxWidth = 5;
const exampleLimit = 4;
const kana = /[\p{Script=Hiragana}\p{Script=Katakana}]/u;

function windowCount(sentences) {
  let count = 0;
  for (const { tokenStart, tokenEnd } of sentences) {
    for (let width = minWidth; width <= maxWidth; width++) {
      count += Math.max(0, tokenEnd - tokenStart - width + 1);
    }
  }
  return count;
}

function compareText(first, second) {
  return first < second ? -1 : first > second ? 1 : 0;
}

function windowKey(words, first, last) {
  let key = String(words[first]);
  for (let index = first + 1; index < last; index++) key += ',' + words[index];
  return key;
}

function rememberWindow(groups, document, sentence, key, first, last) {
  let relation = groups.get(key);
  if (!relation) {
    relation = { count:0, counts:[], examples:[] };
    groups.set(key, relation);
  }
  relation.count++;
  const lastDocument = relation.counts.at(-1);
  if (lastDocument?.[0] === document) {
    lastDocument[1]++;
  } else {
    relation.counts.push([document, 1]);
    if (relation.examples.length < exampleLimit) relation.examples.push([document, sentence, first, last]);
  }
}

export function createCollectionIndex() {
  const documents = [];
  const wordIds = new Map();
  const vocabulary = [];
  const frequencies = [];
  let browseOrder;

  function addDocument({ id, title, group, text, tokenizer }) {
    if (typeof text !== 'string') throw new TypeError('Each document needs text.');
    const { tokens, sentences } = sourceTokens(text, tokenizer ?? (kana.test(text) ? 'japanese' : 'english'));
    const words = new Uint32Array(tokens.length);
    const starts = new Uint32Array(tokens.length);
    const ends = new Uint32Array(tokens.length);
    for (const [index, { word, start, end }] of tokens.entries()) {
      let wordId = wordIds.get(word);
      if (wordId === undefined) {
        wordId = vocabulary.length;
        wordIds.set(word, wordId);
        vocabulary.push(word);
        frequencies.push(0);
      }
      words[index] = wordId;
      starts[index] = start;
      ends[index] = end;
      frequencies[wordId]++;
    }
    const metadata = { id, title, group, tokens:words.length, windows:windowCount(sentences) };
    const sentenceEnds = Uint32Array.from(sentences, sentence => sentence.tokenEnd);
    documents.push({ metadata, text, words, starts, ends, sentenceEnds });
    browseOrder = undefined;
  }

  function summary() {
    const totals = { tokens:0, windows:0, words:vocabulary.length };
    for (const { metadata } of documents) {
      totals.tokens += metadata.tokens;
      totals.windows += metadata.windows;
    }
    const ranked = vocabulary.map((word, index) => ({ word, frequency:frequencies[index] }))
      .sort((first, second) => second.frequency - first.frequency || compareText(first.word, second.word));
    const suggested = ranked.filter(({ word }) => word.length >= 4).slice(0, 8).map(({ word }) => word);
    if (!suggested.length) suggested.push(...ranked.slice(0, 8).map(({ word }) => word));
    return { documents:documents.map(document => document.metadata), totals, suggested };
  }

  function example([document, sentence, tokenStart, tokenEnd]) {
    const source = documents[document];
    const start = source.starts[tokenStart];
    const end = source.ends[tokenEnd - 1];
    return { document, documentId:source.metadata.id, sentence, tokenStart, tokenEnd, start, end,
      text:source.text.slice(start, end) };
  }

  function expand(key, { count, counts, examples }) {
    const members = key.split(',').map(id => vocabulary[Number(id)]);
    return { pattern:members.join(' '), members, count, documents:counts.length, counts, examples:examples.map(example) };
  }

  function eachWindow(visit) {
    for (const [document, { words, sentenceEnds }] of documents.entries()) {
      let sentenceStart = 0;
      for (const [sentence, sentenceEnd] of sentenceEnds.entries()) {
        for (let first = sentenceStart; first + minWidth <= sentenceEnd; first++) {
          const limit = Math.min(first + maxWidth, sentenceEnd);
          for (let last = first + minWidth; last <= limit; last++) {
            visit(windowKey(words, first, last), document, sentence, first, last);
          }
        }
        sentenceStart = sentenceEnd;
      }
    }
  }

  function browse(offset, limit) {
    if (!browseOrder) {
      const keys = new Set();
      eachWindow(key => keys.add(key));
      browseOrder = [...keys];
    }
    const total = browseOrder.length;
    offset = Math.max(0, Math.min(offset, total - 1));
    const keys = browseOrder.slice(offset, offset + limit);
    const selected = new Set(keys);
    const counts = new Map();
    if (selected.size) eachWindow((key, document, sentence, first, last) => {
      if (selected.has(key)) rememberWindow(counts, document, sentence, key, first, last);
    });
    return { offset, total, relations:keys.map(key => expand(key, counts.get(key))) };
  }

  function search(query, maxLength = maxWidth) {
    if (typeof query !== 'string') throw new TypeError('Enter a word or phrase.');
    if (!Number.isSafeInteger(maxLength) || maxLength < minWidth || maxLength > maxWidth) {
      throw new RangeError('Choose 2–5 words for the maximum window length.');
    }
    const phrase = sourceTokens(query, kana.test(query) ? 'japanese' : 'english').tokens.map(token => token.word);
    const result = { query:phrase.join(' '), counts:documents.map(() => 0), relations:[], matches:0, windows:0 };
    const pattern = phrase.map(word => wordIds.get(word));
    if (!pattern.length || pattern.includes(undefined)) return result;

    const groups = new Map();
    const minLength = Math.max(minWidth, pattern.length);
    for (const [document, { words, sentenceEnds }] of documents.entries()) {
      let sentenceStart = 0;
      for (const [sentence, sentenceEnd] of sentenceEnds.entries()) {
        let previousMatch = sentenceStart - 1;
        for (let start = sentenceStart; start + pattern.length <= sentenceEnd; start++) {
          if (words[start] !== pattern[0] || !pattern.every((word, offset) => words[start + offset] === word)) continue;
          result.counts[document]++;
          result.matches++;
          for (let length = minLength; length <= maxLength; length++) {
            const lastStart = Math.min(start, sentenceEnd - length);
            // Attribute a window with repeated hits to its first hit.
            const firstStart = Math.max(start + pattern.length - length, previousMatch + 1);
            for (let first = firstStart; first <= lastStart; first++) {
              rememberWindow(groups, document, sentence, windowKey(words, first, first + length), first, first + length);
              result.windows++;
            }
          }
          previousMatch = start;
        }
        sentenceStart = sentenceEnd;
      }
    }
    for (const [key, relation] of groups) {
      groups.delete(key);
      result.relations.push(expand(key, relation));
    }
    result.relations.sort((first, second) => second.count - first.count || second.documents - first.documents ||
      compareText(first.pattern, second.pattern));
    return result;
  }

  return { addDocument, summary, search, browse };
}
