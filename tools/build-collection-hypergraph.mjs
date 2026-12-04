import { createWriteStream } from 'node:fs';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, relative, resolve, sep } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { createGzip } from 'node:zlib';
import { buildGraph } from '../dist/engine.mjs';

const schema = 'text-hypergraph-collection/v1';
const previewLimit = 2500;
const exampleLimit = 3;

function compareNames(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function countWindows(sentences) {
  let count = 0;
  for (const { tokenStart, tokenEnd } of sentences) {
    for (let length = 2; length <= 5; length++) count += Math.max(tokenEnd - tokenStart - length + 1, 0);
  }
  return count;
}

function previewEntries(relations) {
  const frequencies = new Map();
  for (const [count] of relations.values()) frequencies.set(count, (frequencies.get(count) ?? 0) + 1);
  let higher = 0;
  let threshold = 0;
  for (const [count, bucket] of [...frequencies].sort((a, b) => b[0] - a[0])) {
    threshold = count;
    if (higher + bucket >= previewLimit) break;
    higher += bucket;
  }

  let ties = previewLimit - higher;
  const preview = [];
  for (const entry of relations) {
    const [, [count]] = entry;
    if (count > threshold || (count === threshold && ties-- > 0)) preview.push(entry);
  }
  return preview.sort((a, b) => b[1][0] - a[1][0] || compareNames(a[0], b[0]));
}

function expand(key, relation, nodes, texts) {
  const members = key.split(',').map(id => nodes[Number(id)][0]);
  const counts = [];
  const examples = [];
  for (let index = 1; index < relation.length; index += 4) {
    const [document, count, start, end] = relation.slice(index, index + 4);
    counts.push([document, count]);
    if (examples.length < exampleLimit) examples.push({ document, start, end, text: texts[document].slice(start, end) });
  }
  return { pattern: members.join(' '), members, count: relation[0], documents: counts.length, counts, examples };
}

function* archiveLines(header, wordRanks, relations, expectedWindows) {
  yield JSON.stringify(header) + '\n';
  let batch = '';
  let windows = 0;
  for (const [sequence, relation] of relations) {
    const members = sequence.split(',').map(id => wordRanks[Number(id)]);
    const counts = [];
    let sum = 0;
    for (let index = 1; index < relation.length; index += 4) {
      counts.push([relation[index], relation[index + 1]]);
      sum += relation[index + 1];
    }
    if (sum !== relation[0]) throw new Error(`Document counts do not match relation ${sequence}.`);
    windows += sum;
    batch += JSON.stringify([members, sum, counts]) + '\n';
    if (batch.length >= 128 * 1024) {
      yield batch;
      batch = '';
    }
  }
  if (windows !== expectedWindows) throw new Error('Archived windows do not match the source windows.');
  if (batch) yield batch;
}

export async function buildCollectionHypergraph(manifestPath, outputPrefix) {
  const manifestFile = resolve(manifestPath);
  const dataRoot = dirname(manifestFile);
  const manifest = JSON.parse(await readFile(manifestFile, 'utf8'));
  if (!Array.isArray(manifest.samples) || !manifest.samples.length) throw new Error('The manifest needs a nonempty samples array.');
  const documents = [];
  const totals = { tokens: 0, windows: 0, words: 0, relations: 0 };
  const sourceIds = new Set();
  const wordIds = new Map();
  const nodes = [];
  const texts = [];
  const relations = new Map();

  for (const [document, sample] of manifest.samples.entries()) {
    const { id, title, file, tokenizer = 'english', segments } = sample;
    if (!id || !title || !file || sourceIds.has(id)) throw new Error(`Invalid or duplicate sample at index ${document}.`);
    sourceIds.add(id);
    const text = await readFile(resolve(dataRoot, file), 'utf8');
    const source = segments ? JSON.parse(await readFile(resolve(dataRoot, segments), 'utf8')).segments : undefined;
    const graph = buildGraph(text, 'all', { tokenizer, segments: source });
    const windows = countWindows(graph.sentences);
    if (graph.windowCount !== windows) throw new Error(`Incorrect window count in ${title}.`);
    const localWordIds = graph.words.map(([word, count]) => {
      let globalId = wordIds.get(word);
      if (globalId === undefined) {
        globalId = nodes.length;
        wordIds.set(word, globalId);
        nodes.push([word, 0]);
      }
      nodes[globalId][1] += count;
      return globalId;
    });

    let relationWindows = 0;
    for (const [members, count, , [firstToken]] of graph.edges) {
      const key = members.map(id => localWordIds[id]).join(',');
      const start = graph.tokens[firstToken].start;
      const end = graph.tokens[firstToken + members.length - 1].end;
      const relation = relations.get(key);
      if (relation) {
        relation[0] += count;
        relation.push(document, count, start, end);
      } else {
        relations.set(key, [count, document, count, start, end]);
      }
      relationWindows += count;
    }
    if (relationWindows !== windows) throw new Error(`Incorrect relation totals in ${title}.`);
    documents.push({ id, title, file, book: sample.book, testament: sample.testament, tokenizer,
      tokens: graph.tokens.length, windows, words: graph.words.length, relations: graph.edges.length });
    texts.push(text);
    totals.tokens += graph.tokens.length;
    totals.windows += windows;
  }

  totals.words = nodes.length;
  totals.relations = relations.size;
  const rankedIds = nodes.map((_, id) => id).sort((a, b) => nodes[b][1] - nodes[a][1] || compareNames(nodes[a][0], nodes[b][0]));
  const wordRanks = new Uint32Array(nodes.length);
  for (const [rank, id] of rankedIds.entries()) wordRanks[id] = rank;
  const rankedNodes = rankedIds.map(id => nodes[id]);

  const prefix = resolve(outputPrefix);
  const archive = `${prefix}.jsonl.gz`;
  const metadataFile = `${prefix}.json`;
  const archiveTemp = `${archive}.${process.pid}.tmp`;
  const metadataTemp = `${metadataFile}.${process.pid}.tmp`;
  const title = manifest.title ?? 'Text collection';
  const header = { schema, title, documents, totals, nodes: rankedNodes,
    nodeFields: ['word', 'count'], relationFields: ['memberIds', 'count', 'documentCounts'],
    documentCountFields: ['document', 'count'] };
  const metadata = {
    schema, title, documents, totals,
    suggested: rankedNodes.slice(0, 14).map(([word]) => word),
    relations: previewEntries(relations).map(([key, item]) => expand(key, item, nodes, texts)),
    download: relative(dataRoot, archive).split(sep).join('/'),
  };

  await mkdir(dirname(prefix), { recursive: true });
  try {
    await pipeline(Readable.from(archiveLines(header, wordRanks, relations, totals.windows)), createGzip(), createWriteStream(archiveTemp));
    await writeFile(metadataTemp, JSON.stringify(metadata) + '\n');
    await rename(archiveTemp, archive);
    await rename(metadataTemp, metadataFile);
  } finally {
    await Promise.all([rm(archiveTemp, { force: true }), rm(metadataTemp, { force: true })]);
  }
  return metadata;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [, , manifest, prefix] = process.argv;
  if (!manifest || !prefix) throw new Error('Usage: node tools/build-collection-hypergraph.mjs <manifest> <output-prefix>');
  const { title, documents, totals } = await buildCollectionHypergraph(manifest, prefix);
  console.log(JSON.stringify({ title, documents: documents.length, ...totals }));
}
