import { sourceTokens } from './engine.mjs';
import { collectionLayoutPositions } from './full-collection-geometry.mjs';
import { packGraphFrequencies } from './occurrence-size.mjs';

export async function readCollectionBookWordCounts(archive, readDocument) {
  const { documents, nodes } = archive;
  const counts = new Uint32Array(documents.length * nodes.length);
  const words = new Map(nodes.map(([word], index) => [word, index]));
  let nextBook = 0;

  async function readBooks() {
    while (nextBook < documents.length) {
      const book = nextBook++;
      const document = documents[book];
      const text = await readDocument(document);
      const { tokens } = sourceTokens(text, document.tokenizer);
      const bookStart = book * nodes.length;
      let vocabulary = 0;
      for (const { word } of tokens) {
        const index = words.get(word);
        if (index === undefined) throw new Error('Unknown source word in ' + document.title + '.');
        if (counts[bookStart + index]++ === 0) vocabulary++;
      }
      if (tokens.length !== document.tokens || vocabulary !== document.words) {
        throw new Error('Source text counts disagree with the archive for ' + document.title + '.');
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(4, documents.length) }, readBooks));
  return counts;
}

function sharedBounds(positions) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let vertex = 0; vertex < positions.length; vertex += 3) {
    minX = Math.min(minX, positions[vertex]);
    minY = Math.min(minY, positions[vertex + 1]);
    maxX = Math.max(maxX, positions[vertex]);
    maxY = Math.max(maxY, positions[vertex + 1]);
  }
  return [minX - 0.045, minY - 0.045, maxX + 0.045, maxY + 0.045];
}

function copyPoint(position, vertex, source, original, z) {
  position[vertex * 3] = source[original * 3];
  position[vertex * 3 + 1] = source[original * 3 + 1];
  position[vertex * 3 + 2] = z;
}

export function buildCollectionBookGeometry(archive, wordCounts, layout, settings) {
  const { nodes: words, documents, edges, members, relationCopies, hubBooks, bookSpokes } = archive;
  if (!documents.length || wordCounts.length !== documents.length * words.length) {
    throw new Error('Missing book data for full book geometry.');
  }
  const flat = collectionLayoutPositions(archive, layout, { ...settings, depth: 0 });
  const bounds = sharedBounds(flat);
  const depth = Number.isFinite(settings?.depth) ? Math.max(0, Math.min(1, settings.depth)) : 0.65;
  const stackRadius = 0.61 + 0.83 * depth;
  const planes = documents.map((document, book) => ({
    id: document.id,
    title: document.book || document.title,
    group: document.testament || '',
    z: documents.length === 1 ? 0 : Math.fround((2 * book / (documents.length - 1) - 1) * stackRadius),
    bounds,
  }));

  const nodes = [];
  const localIds = new Uint32Array(wordCounts.length);
  for (let book = 0; book < documents.length; book++) {
    for (let word = 0; word < words.length; word++) {
      const index = book * words.length + word;
      const count = wordCounts[index];
      if (!count) continue;
      nodes.push([words[word][0], count, book, word]);
      localIds[index] = nodes.length;
    }
  }

  const hubs = hubBooks.length;
  const bridgeCount = hubs - edges;
  const bridges = new Uint32Array(bridgeCount * 2);
  const indices = new Uint32Array(bookSpokes * 2);
  const arities = new Uint8Array(hubs);
  const positions = new Float32Array((nodes.length + hubs) * 3);

  for (let vertex = 0; vertex < nodes.length; vertex++) {
    const [, , book, word] = nodes[vertex];
    copyPoint(positions, vertex, flat, word, planes[book].z);
  }

  let offset = 0;
  let spoke = 0;
  let bridge = 0;
  for (let relation = 0; relation < edges; relation++) {
    const start = relationCopies[relation];
    const arity = archive.arities[relation];
    for (let copy = start; copy < relationCopies[relation + 1]; copy++) {
      const hub = nodes.length + copy;
      const book = hubBooks[copy];
      const bookStart = words.length * book;
      copyPoint(positions, hub, flat, words.length + relation, planes[book].z);
      arities[copy] = arity;
      for (let slot = 0; slot < arity; slot++) {
        const vertex = localIds[bookStart + members[offset + slot]];
        if (!vertex) throw new Error('A relation references a word absent from its book.');
        indices[spoke++] = hub;
        indices[spoke++] = vertex - 1;
      }
      if (copy > start) {
        bridges[bridge++] = hub - 1;
        bridges[bridge++] = hub;
      }
    }
    offset += arity;
  }

  return {
    nodes, positions, indices, arities, edges, incidences: bookSpokes, hubs, bridgeCount, bridges, planes,
    frequencies: packGraphFrequencies(nodes, archive.bookHubCounts),
    relationCopies: relationCopies.slice(), hubBooks: hubBooks.slice(),
  };
}
