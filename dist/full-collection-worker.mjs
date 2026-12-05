import { buildCollectionGeometry, readCollectionGeometry } from './full-collection-geometry.mjs';
import { buildCollectionBookGeometry, readCollectionBookWordCounts } from './full-collection-books.mjs';

let archivePromise;
let bookCountsPromise;
let latest;

async function loadArchive() {
  const response = await fetch(new URL('./data/bible/hypergraph.jsonl.gz', import.meta.url));
  if (!response.ok || !response.body) throw new Error('Could not load the full hypergraph archive.');
  return readCollectionGeometry(response.body.pipeThrough(new DecompressionStream('gzip')));
}

async function loadBookText(document) {
  const base = new URL('./data/bible/', import.meta.url);
  const url = new URL(document.file, new URL('./data/', import.meta.url));
  if (!url.href.startsWith(base.href)) throw new Error('Invalid book source in collection archive.');
  const response = await fetch(url);
  if (!response.ok) throw new Error('Could not load ' + document.title + '.');
  return response.text();
}

self.onmessage = async ({ data }) => {
  if (data?.action !== 'build') return;
  const { id, layout, settings, mode } = data;
  latest = id;
  try {
    const archive = await (archivePromise ??= loadArchive().catch(error => {
      archivePromise = undefined;
      throw error;
    }));
    if (id !== latest) return;

    let geometry;
    if (mode === 'books') {
      const counts = await (bookCountsPromise ??= readCollectionBookWordCounts(archive, loadBookText).catch(error => {
        bookCountsPromise = undefined;
        throw error;
      }));
      if (id !== latest) return;
      geometry = buildCollectionBookGeometry(archive, counts, layout, settings);
    } else {
      geometry = buildCollectionGeometry(archive, layout, settings);
    }

    const transfers = [geometry.positions.buffer, geometry.indices.buffer, geometry.arities.buffer, geometry.frequencies.buffer];
    if (mode === 'books') transfers.push(geometry.bridges.buffer, geometry.relationCopies.buffer, geometry.hubBooks.buffer);
    self.postMessage({ action: 'geometry', id, ...geometry }, transfers);
  } catch (error) {
    if (id === latest) self.postMessage({ action: 'error', id, error: error.message });
  }
};
