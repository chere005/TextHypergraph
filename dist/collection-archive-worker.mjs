import { indexCollectionArchive } from './collection-archive.mjs';

let ready;

async function load() {
  const response = await fetch('./data/bible/hypergraph.jsonl.gz');
  if (!response.ok || !response.body) throw new Error('Could not load the hypergraph archive.');
  const stream = response.body.pipeThrough(new DecompressionStream('gzip'));
  return indexCollectionArchive(await new Response(stream).text());
}

self.onmessage = async ({ data: { id, offset, limit } }) => {
  try {
    const archive = await (ready ??= load());
    self.postMessage({ id, ...archive.page(offset, limit) });
  } catch (error) {
    ready = undefined;
    self.postMessage({ id, error:error.message });
  }
};
