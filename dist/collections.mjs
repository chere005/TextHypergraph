import { createPatternNetwork } from './pattern-network.mjs';
import { createDocumentPlanes } from './document-planes.mjs';
import { createScrollList } from './corpus-scroll.mjs';
import { mountLayoutControls } from './layout-controls.mjs';
import { createFullCollectionView } from './full-collection-view.mjs';

const $ = id => document.getElementById(id);
const format = new Intl.NumberFormat();
const params = new URLSearchParams(location.search);
const visibleLimit = 42;
let view = params.get('view') === 'planes' ? 'planes'
  : ['detail', 'whole'].includes(params.get('view')) || params.has('relation') ? 'detail' : 'full';
let isBible = true;
let version = 0;
let corpus;
let worker;
let archiveWorker;
let archiveRequest = 0;
let ready = false;
let request = 0;
let pendingQuery;
let result;
let selected;
let selectedDocument = '';
let plotted = [];
let browsing = false;
const fullStats = {};
let traceActive = false;

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function status(id, text, error = false) {
  const node = $(id);
  node.textContent = text;
  node.dataset.error = String(error);
}

const whole = createPatternNetwork({
  canvas:$('network'), status:$('collection-graph-status'), tooltip:$('collection-graph-tip'),
  orbit:{ wires:$('network-wires'), toggle:$('collection-orbit'), spin:$('collection-spin'), left:$('collection-left'), right:$('collection-right'),
    spatial:$('collection-spatial'), front:$('collection-front'), frame:$('collection-frame'), help:$('collection-help'),
    top:$('collection-top'), side:$('collection-side'), clear:clearSelection },
  onPattern(pattern) {
    const index = result?.relations.findIndex(edge => edge.pattern === pattern);
    if (index >= 0) { choose(result.relations[index]); rows.reveal(index); }
  },
  onMember:trace,
});

const planes = createDocumentPlanes({ canvas:$('document-planes'), tooltip:$('document-tip'), spin:$('planes-spin'),
  orbit:$('planes-orbit'), onDocument(index) { selectDocument(String(index) === selectedDocument ? undefined : index); },
  onClear:clearSelection });
const full = createFullCollectionView({
  canvas:$('full-collection-network'), overlay:$('full-collection-labels'), status:$('full-collection-status'),
  tooltip:$('full-collection-tip'), spin:$('full-collection-spin'), orbit:$('full-collection-orbit'), onClear:clearSelection,
  onTrace(word) { if (traceActive && word === result?.query) clearSelection(); else trace(word); },
  onBook(index) { selectDocument(String(index) === selectedDocument ? undefined : index); },
  onScope({ planes, edges, hubs, incidences, bridgeCount }) {
    fullStats[planes ? 'planes' : 'full'] = { books:planes?.length, edges, hubs, incidences, bridgeCount };
    updateScope();
  },
});

const layoutSettings = mountLayoutControls({
  panel:document.querySelector('[data-layout-controls]'), select:$('collection-layout'), params,
  network:{ setLayout(preset, settings) {
    whole.setLayout(preset, settings);
    full.setLayout(preset, settings);
    planes.setLayout(preset, settings);
  }, setViewSettings(settings) {
    whole.setViewSettings(settings);
    full.setViewSettings(settings);
    planes.setViewSettings(settings);
  } }, onChange:syncURL,
});

const rows = createScrollList($('collection-relations'), index => {
  const edge = result.relations[index];
  const item = element('li');
  const button = element('button', undefined, 'corpus-bar');
  button.type = 'button';
  button.title = edge.pattern;
  button.dataset.pattern = edge.pattern;
  button.setAttribute('aria-controls', 'collection-detail');
  button.setAttribute('aria-pressed', String(edge === selected));
  button.append(element('span', edge.pattern), element('small', format.format(edge.count)));
  button.addEventListener('click', () => choose(edge));
  item.append(button);
  return item;
});

function syncURL() {
  const query = new URLSearchParams();
  if (view === 'planes') query.set('view', 'planes');
  if (isBible && view === 'detail') query.set('view', 'detail');
  if (isBible && traceActive && result?.query) query.set('q', result.query);
  if (isBible && browsing && result?.page) query.set('relation', String(result.page.offset + 1));
  if (!isBible) query.set('source', 'files');
  layoutSettings.writeQuery(query);
  history.replaceState(null, '', './collections.html' + (query.size ? '?' + query : ''));
}

function choose(edge) {
  if (edge === selected) { clearSelection(); return; }
  whole.pauseSpin();
  if (view !== 'detail') full.pause();
  selected = edge;
  full.select(edge.members, result?.query);
  $('collection-bridge').value = 'relation';
  for (const button of $('collection-relations').querySelectorAll('button')) {
    button.setAttribute('aria-pressed', String(button.dataset.pattern === edge.pattern));
  }
  showWhole();
  showPlanes();
  showEvidence();
}

function showWhole() {
  if (view !== 'detail') return;
  const candidates = result?.relations ?? [];
  const top = candidates.slice(0, visibleLimit);
  const list = selected && !top.includes(selected) ? [selected, ...top.slice(0, visibleLimit - 1)] : top;
  if (list.length !== plotted.length || list.some((edge, index) => edge !== plotted[index])) {
    plotted = list;
    whole.load(plotted);
  }
  whole.selectPattern(selected?.pattern);
}

function planeCounts() {
  if (!corpus) return [];
  if (traceActive && result?.query && $('collection-bridge').value === 'query') return result.counts;
  const counts = corpus.documents.map(() => 0);
  for (const [index, count] of selected?.counts ?? []) counts[index] = count;
  return counts;
}

function planeLabel() {
  if (traceActive && result?.query && $('collection-bridge').value === 'query') return result.query;
  return selected?.pattern || '';
}

function showPlanes() {
  const documents = corpus?.documents ?? [];
  const counts = planeCounts();
  planes.load({ documents, counts });
  planes.select(selectedDocument === '' ? undefined : Number(selectedDocument));
  full.setMatchedBooks(view === 'planes' && isBible ? counts : []);
  if (view === 'planes') updateScope();
}

function selectDocument(index) {
  selectedDocument = Number.isInteger(index) && index >= 0 ? String(index) : '';
  $('collection-document').value = selectedDocument;
  planes.pauseSpin();
  planes.select(index);
  if (isBible) { full.pause(); full.selectBook(index); }
  showEvidence();
}

function updateScope() {
  if (view === 'full' || (isBible && view === 'planes')) {
    const stats = fullStats[view];
    const summary = stats && (view === 'full'
      ? `${format.format(stats.edges)} relation hubs · ${format.format(stats.incidences)} word connections`
      : `${format.format(stats.books)} books · ${format.format(stats.edges)} relations · ${format.format(stats.hubs)} book-local hubs · ${format.format(stats.incidences)} word connections · ${format.format(stats.bridgeCount)} shared links`);
    const label = view === 'planes' && planeLabel();
    const bookCount = label ? planeCounts().filter(count => count > 0).length : 0;
    $('collection-scope').textContent = [summary, label && `${label} in ${format.format(bookCount)} books`].filter(Boolean).join(' · ');
    return;
  }
  if (!result) { $('collection-scope').textContent = ''; return; }
  if (view === 'planes') {
    const active = planeCounts().filter(count => count > 0).length;
    const label = planeLabel();
    $('collection-scope').textContent = label ? `${label} · ${format.format(active)} of ${format.format(corpus.documents.length)} ${isBible ? 'books' : 'documents'}` : '';
    return;
  }
  const relationCount = result.query ? result.relations.length : corpus.totals.relations ?? result.relations.length;
  if (result.page && plotted.length) {
    const first = format.format(result.page.offset + 1);
    const range = plotted.length === 1 ? first : `${first}–${format.format(result.page.offset + plotted.length)}`;
    $('collection-scope').textContent = `${range} of ${format.format(result.page.total)} ordered relations`;
  } else {
    $('collection-scope').textContent = `${format.format(plotted.length)} of ${format.format(relationCount)} ordered relations shown`;
  }
}

function originalLink(document, label, example, relation = selected) {
  const query = new URLSearchParams({ sample:document.id });
  if (relation) {
    query.set('view', 'windows');
    query.set('sequence', relation.pattern);
    query.set('exact', '1');
    if (example?.start !== undefined) query.set('offset', example.start);
  }
  const link = element('a', label, 'collection-sample');
  link.href = './corpus.html?' + query + (relation ? '#sequences' : '');
  return link;
}

function showEvidence() {
  const detail = $('collection-detail');
  detail.replaceChildren();
  detail.scrollTop = 0;
  $('collection-clear').disabled = !selected && !traceActive && selectedDocument === '';
  $('full-collection-frame').disabled = !selected && !traceActive && (view !== 'planes' || selectedDocument === '');
  $('planes-frame').disabled = selectedDocument === '';
  updateScope();
  if (view === 'planes' && selectedDocument !== '') {
    const index = Number(selectedDocument);
    const document = corpus?.documents[index];
    if (document) {
      const count = planeCounts()[index] ?? 0;
      detail.append(element('h3', document.title));
      if (planeLabel()) detail.append(element('p', `${format.format(count)} ${count === 1 ? 'occurrence' : 'occurrences'} of “${planeLabel()}”`, 'muted'));
      if (isBible) detail.append(originalLink(document, 'Open book', undefined,
        $('collection-bridge').value === 'relation' ? selected : null));
    }
  }
  if (!selected) {
    detail.append(element('p', 'Select a relation to see examples.', 'muted'));
    return;
  }
  if (!detail.childNodes.length) detail.append(element('h3', selected.pattern),
    element('p', `${format.format(selected.count)} ${selected.count === 1 ? 'occurrence' : 'occurrences'} · ${format.format(selected.documents)} ${isBible ? 'books' : 'documents'}`, 'muted'));
  const examples = view === 'planes' && selectedDocument !== ''
    ? selected.examples.filter(example => example.document === Number(selectedDocument)) : selected.examples;
  if (!examples.length) {
    if (isBible && !selected.examples.length && selectedDocument === '') {
      const books = element('ol', undefined, 'corpus-evidence');
      for (const [index, count] of selected.counts.slice(0, 4)) {
        const item = element('li');
        item.append(originalLink(corpus.documents[index], `${corpus.documents[index].title} · ${format.format(count)}`));
        books.append(item);
      }
      detail.append(element('h4', 'Find in these books'), books);
    }
    return;
  }
  const list = element('ol', undefined, 'corpus-evidence');
  for (const example of examples) {
    const document = corpus.documents[example.document];
    if (!document) continue;
    const item = element('li');
    item.append(element('p', example.text));
    item.append(isBible ? originalLink(document, document.title, example) : element('p', document.title, 'location'));
    list.append(item);
  }
  detail.append(element('h4', 'In the text'), list);
}

function setView(next) {
  view = !isBible && next === 'full' ? 'detail' : next;
  const layered = view === 'planes';
  const complete = view === 'full';
  const large = complete || (isBible && layered);
  $('collection-workspace').dataset.view = view;
  $('collection-workspace').dataset.customPlanes = String(layered && !isBible);
  $('collection-full-mode').hidden = !isBible;
  $('collection-full-mode').setAttribute('aria-pressed', String(complete));
  $('collection-whole-mode').setAttribute('aria-pressed', String(view === 'detail'));
  $('collection-planes-mode').setAttribute('aria-pressed', String(layered));
  $('collection-full-view').hidden = !large;
  $('collection-whole-view').hidden = view !== 'detail';
  $('collection-extra-tools').hidden = view !== 'detail';
  $('full-extra-tools').hidden = !large;
  $('full-bridges').hidden = !layered || !isBible;
  $('planes-extra-tools').hidden = !layered || isBible;
  $('collection-planes-view').hidden = !layered || isBible;
  $('collection-document-control').hidden = !layered;
  $('collection-document-label').textContent = isBible ? 'Book' : 'Document';
  $('collection-bridge-control').hidden = !layered;
  $('collection-bridge-label').textContent = isBible ? 'Highlight by' : 'Connect by';
  const heading = { full:'Complete Bible hypergraph', detail:'Ordered relations', planes:isBible ? 'Complete Bible by book' : 'Document planes' };
  $('collection-graph-heading').textContent = heading[view];
  $('full-collection-help').textContent = layered
    ? 'Each plane contains its book’s hypergraph. Violet links connect shared relations between books.'
    : 'Each ordered relation has a hub and a spoke for each word position. Drag to rotate or select a word to trace it.';
  full.setActive(false);
  full.setMode(layered ? 'books' : 'whole');
  full.setActive(large && Boolean(corpus));
  if (layered) showPlanes();
  else if (!complete) showWhole();
  showEvidence();
  syncURL();
}

function display(data) {
  result = data;
  traceActive = Boolean(result.query);
  selected = traceActive || result.page ? result.relations[0] : undefined;
  full.select(result.query || result.page ? selected?.members : undefined, result.query);
  $('collection-bridge').options[1].disabled = !result.query;
  $('collection-bridge').value = result.query ? 'query' : 'relation';
  $('collection-relations').setAttribute('aria-label', data.page ? 'Ordered relations in this range' : 'Ordered relations by frequency');
  rows.setRows(result.relations.length);
  const hits = result.matches ?? 0;
  const label = result.query ? `${format.format(hits)} matches for “${result.query}” · ${format.format(result.relations.length)} relations`
    : result.page ? `${format.format(result.page.total)} relations · ${isBible ? 'archive order' : 'source order'}`
    : `${format.format(result.relations.length)} most frequent relations`;
  status('collection-results-status', label);
  showWhole();
  showPlanes();
  showEvidence();
  syncURL();
}

function clearSelection() {
  selected = undefined;
  traceActive = false;
  if (pendingQuery && ready) request++;
  pendingQuery = undefined;
  full.select(undefined, undefined);
  selectDocument(undefined);
  for (const button of $('collection-relations').querySelectorAll('button[aria-pressed="true"]')) button.setAttribute('aria-pressed', 'false');
  showWhole();
  showPlanes();
  showEvidence();
  syncURL();
}

function setupDocuments(data) {
  corpus.documents = data.documents;
  corpus.totals = { ...corpus.totals, ...data.totals };
  corpus.suggested = data.suggested ?? corpus.suggested ?? [];
  $('collection-document').replaceChildren(new Option(isBible ? 'All books' : 'All documents', ''),
    ...corpus.documents.map((document, index) => new Option(document.shortTitle ?? document.title, index)));
  $('collection-document').value = selectedDocument;
  $('collection-planes-mode').textContent = isBible ? 'Book planes' : 'Document planes';
  const { tokens, words, windows, relations } = corpus.totals;
  const totals = [`${format.format(corpus.documents.length)} ${isBible ? 'books' : 'documents'}`, `${format.format(tokens)} words`,
    `${format.format(words)} unique`, `${format.format(windows)} windows`];
  if (relations !== undefined) totals.push(`${format.format(relations)} ordered relations`);
  status('collection-summary', totals.join(' · '));
  $('collection-suggestions').replaceChildren(...corpus.suggested.slice(0, 5).map(word => {
    const button = element('button', word);
    button.type = 'button';
    button.addEventListener('click', () => trace(word));
    return button;
  }));
  showPlanes();
}

function sendSearch() {
  if (!ready || !pendingQuery) return;
  worker.postMessage({ action:'search', id:++request, query:pendingQuery });
}

function index() {
  if (worker || !corpus) return;
  worker = new Worker(new URL('./collection-worker.mjs', import.meta.url), { type:'module' });
  const activeWorker = worker;
  worker.onmessage = ({ data }) => {
    if (worker !== activeWorker || data.id !== request) return;
    if (data.error || data.action === 'error') {
      fail(data.error ?? 'Could not analyze the collection.');
      return;
    }
    if (data.action === 'loaded') {
      ready = true;
      setupDocuments(data);
      if (pendingQuery && !browsing) sendSearch();
      else if (!result && data.totals.windows) browsePage(0);
      else if (!result) status('collection-results-status', 'No ordered windows in the uploaded text.');
      if (!isBible) $('collection-browse-tools').hidden = !data.totals.windows;
    } else if (data.action === 'result' && !browsing) display(data.result);
    else if (data.action === 'browsed' && browsing) showArchivePage(data);
  };
  worker.onerror = () => fail('Could not analyze the collection.');
  worker.postMessage({ action:'load', id:++request, documents:corpus.sources });
}

function fail(message) {
  worker?.terminate();
  worker = undefined;
  ready = false;
  status('collection-results-status', message, true);
  $('collection-graph-status').textContent = '';
}

function trace(input) {
  if (!corpus) return;
  const query = input.trim();
  setBrowsing(false);
  $('collection-query').value = query;
  if (!query && corpus.overview) {
    request++;
    pendingQuery = undefined;
    if (!ready && worker) { worker.terminate(); worker = undefined; }
    display(corpus.overview);
    return;
  }
  pendingQuery = query || corpus.suggested?.[0];
  if (!pendingQuery) return;
  status('collection-results-status', ready ? 'Finding matching windows…' : 'Indexing the documents…');
  if (ready) sendSearch();
  else index();
}

function setBrowsing(enabled) {
  if (browsing !== enabled) {
    archiveRequest++;
    browsing = enabled;
  }
  $('collection-browse').setAttribute('aria-pressed', String(enabled));
  $('collection-browse').textContent = enabled ? 'Close relation browser' : 'Browse all relations';
  $('collection-browse-page').hidden = !enabled;
}

function showArchivePage({ offset, total, relations }) {
  const start = $('collection-start');
  start.max = Math.max(1, total);
  start.value = offset + 1;
  $('collection-previous').disabled = !offset;
  $('collection-next').disabled = offset + relations.length >= total;
  display({ query:'', relations, page:{ offset, total } });
}

function browsePage(position) {
  if (!corpus) return;
  if (view === 'full') setView('detail');
  const total = result?.page?.total ?? corpus.totals.relations;
  const offset = Math.max(0, total ? Math.min(position, total - 1) : position);
  setBrowsing(true);
  $('collection-query').value = '';
  $('collection-previous').disabled = true;
  $('collection-next').disabled = true;
  status('collection-results-status', 'Loading relations…');
  if (!isBible) {
    worker.postMessage({ action:'browse', id:++request, offset, limit:visibleLimit });
    return;
  }
  if (!archiveWorker) {
    archiveWorker = new Worker(new URL('./collection-archive-worker.mjs', import.meta.url), { type:'module' });
    archiveWorker.onmessage = ({ data }) => {
      if (!browsing || data.id !== archiveRequest) return;
      if (data.error) status('collection-results-status', data.error, true);
      else showArchivePage(data);
    };
  }
  archiveWorker.postMessage({ id:++archiveRequest, offset, limit:visibleLimit });
}

function resetDataset(bible) {
  worker?.terminate();
  full.setActive(false);
  full.select(undefined, undefined);
  full.selectBook(undefined);
  if (!bible) {
    full.discard();
    delete fullStats.full;
    delete fullStats.planes;
  }
  worker = undefined;
  ready = false;
  result = undefined;
  selected = undefined;
  traceActive = false;
  selectedDocument = '';
  pendingQuery = undefined;
  corpus = undefined;
  isBible = bible;
  setBrowsing(false);
  rows.setRows(0);
  $('collection-query').value = '';
  $('collection-download').hidden = true;
  $('collection-browse-tools').hidden = true;
  $('collection-bible').hidden = bible;
  $('collection-suggestions').replaceChildren();
  showWhole();
  showPlanes();
  showEvidence();
  return ++version;
}

async function fetchJSON(path) {
  const response = await fetch(path);
  if (!response.ok) throw new Error('Could not load the collection.');
  return response.json();
}

async function loadBible(initialQuery, initialRelation) {
  const id = resetDataset(true);
  $('collection-title').textContent = 'King James Bible';
  status('collection-summary', 'Loading the complete Bible graph…');
  try {
    const [manifest, summary] = await Promise.all([fetchJSON('./data/bible.json'), fetchJSON('./data/bible/hypergraph.json')]);
    if (id !== version) return;
    corpus = {
      sources:manifest.samples.map(sample => ({ ...sample, title:sample.book, shortTitle:sample.book, group:sample.testament })),
      overview:{ query:'', relations:summary.relations },
    };
    $('collection-download').href = './data/' + summary.download;
    $('collection-download').hidden = false;
    $('collection-browse-tools').hidden = false;
    setupDocuments({ ...summary, documents:summary.documents.map((document, index) => ({
      ...document, title:corpus.sources[index].title, group:corpus.sources[index].group,
    })) });
    display(corpus.overview);
    setView(view);
    if (initialQuery) trace(initialQuery);
    else if (Number.isSafeInteger(initialRelation) && initialRelation > 0) browsePage(initialRelation - 1);
  } catch (error) { if (id === version) status('collection-summary', error.message, true); }
}

async function loadFiles(files) {
  const id = resetDataset(false);
  $('collection-title').textContent = 'Text collection';
  status('collection-summary', 'Reading the selected files…');
  status('collection-results-status', 'Indexing the documents…');
  try {
    const sources = await Promise.all(files.map(async (file, index) => ({ id:'file-' + (index + 1),
      title:file.name.replace(/\.[^.]+$/u, ''), text:await file.text() })));
    if (id !== version) return;
    corpus = { sources, documents:[] };
    setView(view);
    index();
  } catch (error) { if (id === version) status('collection-summary', error.message, true); }
}

$('collection-full-mode').addEventListener('click', () => setView('full'));
$('collection-clear').addEventListener('click', clearSelection);
$('collection-whole-mode').addEventListener('click', () => setView('detail'));
$('collection-planes-mode').addEventListener('click', () => setView('planes'));
$('collection-bridge').addEventListener('change', () => { showPlanes(); showEvidence(); });
$('collection-document').addEventListener('change', event => selectDocument(event.target.value === '' ? undefined : Number(event.target.value)));
$('collection-search').addEventListener('submit', event => { event.preventDefault(); trace($('collection-query').value); });
$('collection-browse').addEventListener('click', () => browsing ? trace('') : browsePage(0));
$('collection-browse-page').addEventListener('submit', event => { event.preventDefault(); browsePage($('collection-start').valueAsNumber - 1); });
$('collection-previous').addEventListener('click', () => browsePage((result?.page?.offset ?? 0) - visibleLimit));
$('collection-next').addEventListener('click', () => browsePage((result?.page?.offset ?? 0) + visibleLimit));
$('collection-bible').addEventListener('click', () => { view = 'full'; loadBible(); });
$('collection-files').addEventListener('change', event => {
  const files = [...event.target.files];
  if (files.length) loadFiles(files);
  event.target.value = '';
});
$('collection-in').addEventListener('click', () => whole.zoom(1.4));
$('collection-out').addEventListener('click', () => whole.zoom(1 / 1.4));
$('collection-fit').addEventListener('click', whole.fit);
$('full-collection-in').addEventListener('click', () => full.zoom(1.4));
$('full-collection-out').addEventListener('click', () => full.zoom(1 / 1.4));
$('full-collection-fit').addEventListener('click', full.fit);
$('full-collection-front').addEventListener('click', full.front);
$('full-collection-spatial').addEventListener('click', full.spatialView);
$('full-collection-left').addEventListener('click', () => full.rotate(-.24, 0));
$('full-collection-right').addEventListener('click', () => full.rotate(.24, 0));
$('full-collection-top').addEventListener('click', full.top);
$('full-collection-side').addEventListener('click', full.side);
$('full-collection-frame').addEventListener('click', full.frameSelection);
$('full-bridge-opacity').addEventListener('input', event => full.setBridgeOpacity(event.target.valueAsNumber / 100));
$('planes-in').addEventListener('click', () => planes.zoom(1.4));
$('planes-out').addEventListener('click', () => planes.zoom(1 / 1.4));
$('planes-fit').addEventListener('click', planes.fit);
$('planes-front').addEventListener('click', planes.front);
$('planes-spatial').addEventListener('click', planes.spatialView);
$('planes-left').addEventListener('click', () => planes.rotate(-.24, 0));
$('planes-right').addEventListener('click', () => planes.rotate(.24, 0));
$('planes-top').addEventListener('click', planes.top);
$('planes-side').addEventListener('click', planes.side);
$('planes-frame').addEventListener('click', planes.frameSelection);
$('document-planes').addEventListener('keydown', event => { if (event.key === 'Escape') clearSelection(); });
loadBible(params.get('q'), Number(params.get('relation')));
