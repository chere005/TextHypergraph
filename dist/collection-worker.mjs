import { createCollectionIndex } from './collection-hypergraph.mjs';

let active;

async function readDocument({ text, file, title }, signal) {
  if (typeof text === 'string') return text;
  const segments = typeof file === 'string' ? file.split('/') : [];
  if (!segments.length || segments.some(segment => !segment || segment === '.' || segment === '..')) {
    throw new Error(`No readable text for ${title || 'this document'}.`);
  }
  const path = './data/' + segments.map(encodeURIComponent).join('/');
  async function read() {
    const response = await fetch(path, { signal });
    if (!response.ok) throw new Error(`Could not load ${title || 'this document'}.`);
    return response.text();
  }
  try {
    return await read();
  } catch (error) {
    if (!(error instanceof TypeError) || signal.aborted) throw error;
    return read();
  }
}

async function load(documents, signal) {
  if (!Array.isArray(documents) || !documents.length) throw new Error('Select documents to build a collection.');
  const index = createCollectionIndex();
  for (const document of documents) {
    const text = await readDocument(document, signal);
    index.addDocument({ ...document, group:document.group ?? document.testament, text });
  }
  return index;
}

self.onmessage = async ({ data }) => {
  const { action, id } = data ?? {};
  if (!['load', 'search', 'browse'].includes(action)) return;

  if (action === 'load') {
    active?.controller.abort();
    const controller = new AbortController();
    active = { controller, ready:load(data.documents, controller.signal) };
  }
  const job = active;
  try {
    if (!job) throw new Error('Load a collection before searching.');
    const index = await job.ready;
    if (active !== job) return;
    if (action === 'load') self.postMessage({ action:'loaded', id, ...index.summary() });
    else if (action === 'search') self.postMessage({ action:'result', id, result:index.search(data.query, data.maxLength) });
    else self.postMessage({ action:'browsed', id, ...index.browse(data.offset, data.limit) });
  } catch (error) {
    if (active === job) self.postMessage({ action:'error', id, error:error.message });
  }
};
