import { buildCollectionGeometry, readCollectionGeometry } from './full-collection-geometry.mjs';

let archivePromise;
let latest;

async function loadArchive() {
  const response = await fetch(new URL('./data/bible/hypergraph.jsonl.gz', import.meta.url));
  if (!response.ok || !response.body) throw new Error('Could not load the full hypergraph archive.');
  return readCollectionGeometry(response.body.pipeThrough(new DecompressionStream('gzip')));
}

self.onmessage = async ({ data }) => {
  if (data?.action !== 'build') return;
  const { id, layout, settings } = data;
  latest = id;
  try {
    const archive = await (archivePromise ??= loadArchive().catch(error => {
      archivePromise = undefined;
      throw error;
    }));
    if (id !== latest) return;
    const geometry = buildCollectionGeometry(archive, layout, settings);
    self.postMessage({ action: 'geometry', id, ...geometry }, [
      geometry.positions.buffer, geometry.indices.buffer, geometry.arities.buffer,
    ]);
  } catch (error) {
    if (id === latest) self.postMessage({ action: 'error', id, error: error.message });
  }
};
