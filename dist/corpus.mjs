import { buildGraph, cvPattern, matchCV } from './engine.mjs';
import { filterSequences, indexSequences, readWindow, windowLengths } from './corpus-sequences.mjs';
import { corpusLink, facsimileLink } from './source-links.mjs';

const $ = id => document.getElementById(id);
const format = new Intl.NumberFormat();
const pageSize = 9;
const qualities = [['structured', 'Structured'], ['partial', 'Partial'], ['fragment', 'Fragment']];
let graph;
let lexicon;
let sequenceIndex;
let sequenceView = 'relations';
let sequenceLength = 0;
let sequencePage = 0;
let sequenceKeys = [];
let wordResults = [];
let sampleId;
let wordPage = 0;
let selectedWord = -1;
let positionBand = -1;
const syntax = {
  view: 'observed', quality: '', page: 0, pattern: '',
  catalogPage: 0, observedPattern: '', request: 0,
};

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function button(text, className) {
  const control = element('button', text, className);
  control.type = 'button';
  return control;
}

function status(id, text, error = false) {
  const node = $(id);
  node.textContent = text;
  node.dataset.error = String(error);
}

async function read(path, asText = false) {
  const response = await fetch(new URL(path, import.meta.url));
  if (!response.ok) throw new Error('Could not load the corpus.');
  return asText ? response.text() : response.json();
}

function meter(value, maximum) {
  const node = element('meter', undefined, 'corpus-meter');
  node.max = Math.max(1, maximum);
  node.value = value;
  node.setAttribute('aria-hidden', 'true');
  return node;
}

function metric(label, count, maximum, caption) {
  const control = button(undefined, 'corpus-metric');
  control.append(element('span', label), element('strong', format.format(count)), meter(count, maximum));
  if (caption) control.append(element('small', caption));
  return control;
}

function setSelection(list, key) {
  for (const control of list.querySelectorAll('button')) control.setAttribute('aria-pressed', String(control.dataset.key === String(key)));
}

function firstPage(items, page) {
  const start = page * pageSize;
  return items.slice(start, start + pageSize);
}

function pager(section, page, count, noun) {
  const start = Math.min(page * pageSize, count);
  status(section + '-status', count ? `${format.format(start + 1)}–${format.format(Math.min(start + pageSize, count))} of ${format.format(count)} ${noun}` : `No ${noun} found.`);
  $(section + '-prev').disabled = page === 0;
  $(section + '-next').disabled = start + pageSize >= count;
  const jump = $(section + '-page');
  if (jump) {
    jump.max = Math.max(1, Math.ceil(count / pageSize));
    jump.value = page + 1;
    jump.disabled = jump.max === '1';
  }
}

function readPage(input) {
  const page = Math.trunc(Number(input.value));
  return Math.min(Number(input.max), Math.max(1, page)) - 1;
}

function downloadResults(name, rows) {
  const blob = new Blob([JSON.stringify({ corpus: sampleId, rows }, null, 2)], { type:'application/json' });
  const link = element('a');
  const url = link.href = URL.createObjectURL(blob);
  link.download = `${sampleId}-${name}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function revealEvidence(id) {
  const detail = $(id);
  if (matchMedia('(max-width:760px)').matches && detail.getBoundingClientRect().top > innerHeight - 88) {
    detail.scrollIntoView({ block:'start' });
  }
}

function rankedRow(list, key, label, count, maximum, picked, select, shape) {
  const item = element('li');
  const control = button(undefined, 'corpus-bar');
  const title = element('span', undefined, 'corpus-bar-text');
  title.append(element('span', label));
  if (shape) title.append(element('code', shape));
  control.dataset.key = key;
  const detailId = list.id.replace('-list', '-detail');
  control.setAttribute('aria-controls', detailId);
  control.setAttribute('aria-pressed', String(key === picked));
  control.append(title, element('small', format.format(count)), meter(count, maximum));
  control.addEventListener('click', () => {
    select(key);
    revealEvidence(detailId);
  });
  item.append(control);
  list.append(item);
}

function sourcePosition(first) {
  const token = graph.tokens[first];
  const row = graph.sentences[token.sentence];
  if (!row.locus || !row.folio) return { sentence:token.sentence + 1, position:token.position + 1 };
  const position = row.position === undefined ? undefined : row.position + token.position;
  return { folio:row.folio, locus:row.locus, position };
}

function locationLabel(position) {
  const label = position.locus || `Sentence ${format.format(position.sentence)}`;
  return position.position ? `${label} · word ${format.format(position.position)}` : label;
}

function excerpt(first, last = first + 1) {
  const token = graph.tokens[first];
  const row = graph.sentences[token.sentence];
  const left = Math.max(row.tokenStart, first - 7);
  const right = Math.min(row.tokenEnd, last + 7);
  const start = graph.tokens[left].start;
  const end = graph.tokens[right - 1].end;
  const line = element('p');
  if (left > row.tokenStart) line.append('… ');
  line.append(graph.text.slice(start, token.start));
  const matchEnd = graph.tokens[last - 1].end;
  line.append(element('mark', graph.text.slice(token.start, matchEnd)), graph.text.slice(matchEnd, end));
  if (right < row.tokenEnd) line.append(' …');
  const item = element('li');
  const marker = element('p', undefined, 'location');
  const position = sourcePosition(first);
  if (position.locus) marker.append(facsimileLink(position));
  else marker.textContent = locationLabel(position);
  item.append(line, marker);
  return item;
}

function evidence(container, heading, matches) {
  container.append(element('h4', heading));
  if (!matches.length) {
    container.append(element('p', 'No occurrences in this part of the text.', 'muted'));
    return;
  }
  const list = element('ol', undefined, 'corpus-evidence');
  for (const [first, last] of matches) list.append(excerpt(first, last));
  container.append(list);
}

function changeSequenceView(view, label) {
  sequenceView = view;
  if (label !== undefined) {
    $('relation-search').value = label;
    $('relation-exact').checked = true;
    $('sequences').scrollIntoView({ block:'start' });
    $(`view-${view}`).focus({ preventScroll:true });
  }
  $('view-relations').setAttribute('aria-pressed', String(view === 'relations'));
  $('view-windows').setAttribute('aria-pressed', String(view === 'windows'));
  $('window-note').textContent = view === 'windows'
    ? 'Every occurrence, in source order.' : 'Distinct ordered sequences, ranked by frequency.';
  drawWindowChart();
  drawSequences(true);
}

function selectSequence(key) {
  const list = $('relation-list');
  const detail = $('relation-detail');
  setSelection(list, key);
  detail.replaceChildren();
  if (key === undefined) {
    detail.append(element('p', 'No sequences match these filters.', 'muted'));
    return;
  }
  const occurrence = sequenceView === 'windows' ? readWindow(sequenceIndex, key) : null;
  const id = occurrence ? occurrence.relation : key;
  const [words, count, sources, starts] = graph.edges[id];
  const label = sequenceIndex.labels[id];
  detail.append(element('h3', label));
  if (occurrence) {
    evidence(detail, 'In the text', [[occurrence.start, occurrence.end]]);
  } else {
    const unit = graph.sourceUnit === 'folio' ? 'surface' : 'sentence';
    detail.append(element('p', `${format.format(count)} ${count === 1 ? 'occurrence' : 'occurrences'} · ${format.format(sources)} ${unit}${sources === 1 ? '' : 's'}`, 'muted'));
    evidence(detail, count > 5 ? 'Examples from the text' : 'In the text', starts.slice(0, 5).map(start => [start, start + words.length]));
  }
  const switchView = button(occurrence ? 'View ordered relation' : `View ${count > 1 ? 'all ' : ''}${format.format(count)} ${count === 1 ? 'window' : 'windows'}`, 'sequence-drill');
  switchView.addEventListener('click', () => changeSequenceView(occurrence ? 'relations' : 'windows', label));
  detail.append(switchView);
}

function windowRow(list, key) {
  const { start, relation } = readWindow(sequenceIndex, key);
  const item = element('li');
  const control = button(undefined, 'corpus-bar corpus-window-row');
  control.dataset.key = key;
  control.setAttribute('aria-controls', 'relation-detail');
  control.append(element('span', sequenceIndex.labels[relation]), element('small', locationLabel(sourcePosition(start))));
  control.addEventListener('click', () => {
    selectSequence(key);
    revealEvidence('relation-detail');
  });
  item.append(control);
  list.append(item);
}

function drawSequences(reset = false) {
  if (reset) {
    sequencePage = 0;
    sequenceKeys = filterSequences(sequenceIndex, { length:sequenceLength, query:$('relation-search').value,
      exact:$('relation-exact').checked, view:sequenceView });
  }
  const visible = firstPage(sequenceKeys, sequencePage);
  const list = $('relation-list');
  list.replaceChildren();
  const noun = sequenceView === 'windows' ? 'observed windows' : 'ordered relations';
  list.setAttribute('aria-label', noun);
  for (const key of visible) {
    if (sequenceView === 'windows') windowRow(list, key);
    else rankedRow(list, key, sequenceIndex.labels[key], graph.edges[key][1],
      graph.edges[sequenceKeys[0]][1], visible[0], selectSequence);
  }
  pager('relation', sequencePage, sequenceKeys.length, noun);
  $('sequence-download').disabled = !sequenceKeys.length;
  selectSequence(visible[0]);
}

function drawWindowChart() {
  const chart = $('window-chart');
  chart.replaceChildren();
  const otherView = sequenceView === 'windows' ? 'relations' : 'windows';
  const maximum = sequenceIndex.totals[0][sequenceView];
  for (const length of [0, ...windowLengths]) {
    const entry = sequenceIndex.totals[length];
    const control = metric(length ? `${length} words` : 'All lengths', entry[sequenceView], maximum,
      `${format.format(entry[otherView])} ${otherView}`);
    control.dataset.key = length;
    control.addEventListener('click', () => {
      sequenceLength = length;
      setSelection(chart, length);
      drawSequences(true);
    });
    chart.append(control);
  }
  setSelection(chart, sequenceLength);
}

function selectWord(index, band = -1) {
  selectedWord = index;
  positionBand = band;
  setSelection($('word-list'), index);
  const detail = $('word-detail');
  detail.replaceChildren();
  if (index < 0) {
    detail.append(element('p', 'No spellings match this selection.', 'muted'));
    return;
  }
  const item = lexicon[index];
  const headings = [format.format(item.count) + (item.count === 1 ? ' occurrence' : ' occurrences'), item.shape].filter(Boolean);
  detail.append(element('h3', item.word), element('p', headings.join(' · '), 'muted'));
  detail.append(element('h4', 'Occurrences across the text'));
  const bins = Array.from({ length: 10 }, () => []);
  for (const position of item.positions) bins[Math.floor(position * 10 / graph.tokens.length)].push(position);
  const chart = element('div', undefined, 'corpus-positions');
  chart.setAttribute('role', 'group');
  chart.setAttribute('aria-label', 'Occurrence counts in 10 equal portions of the text');
  const maximum = Math.max(...bins.map(bin => bin.length));
  const examples = element('div');
  const renderBand = chosen => {
    positionBand = chosen;
    setSelection(chart, chosen);
    examples.replaceChildren();
    const positions = chosen === -1 ? item.positions : bins[chosen];
    evidence(examples, chosen === -1 ? 'In the text' : `At ${chosen * 10}–${(chosen + 1) * 10}% of the text`,
      positions.slice(0, 5).map(position => [position, position + 1]));
  };
  for (const [i, positions] of bins.entries()) {
    const control = button(format.format(positions.length));
    control.dataset.key = i;
    control.setAttribute('aria-label', `${i * 10} to ${(i + 1) * 10}% of the text, ${positions.length} occurrences`);
    control.title = control.getAttribute('aria-label');
    const bar = element('span');
    bar.style.setProperty('--bar-height', (24 * positions.length / maximum) + 'px');
    control.append(bar);
    control.addEventListener('click', () => renderBand(positionBand === i ? -1 : i));
    chart.append(control);
  }
  detail.append(chart, examples);
  renderBand(band);
}

function drawWords(reset = false) {
  const query = $('word-search').value.trim();
  const search = graph.tokenizer === 'eva' ? query : query.toLocaleLowerCase('en');
  const pattern = $('shape-search').value.trim().toUpperCase();
  const list = $('word-list');
  list.replaceChildren();
  setSelection($('shape-list'), pattern);
  if (pattern && !/^[CV?*]+$/.test(pattern)) {
    wordResults = [];
    $('word-download').disabled = true;
    pager('word', 0, 0, 'spellings');
    status('word-status', 'Use C, V, ? and * for a letter pattern.', true);
    selectWord(-1);
    return;
  }
  wordResults = lexicon.filter(item => (!search || item.word.includes(search)) && (!pattern || matchCV(item.word, pattern)));
  const visible = firstPage(wordResults, wordPage);
  if (reset || !visible.some(item => item.id === selectedWord)) {
    selectedWord = visible[0]?.id ?? -1;
    positionBand = -1;
  }
  for (const {id, word, count, shape} of visible) rankedRow(list, id, word, count, wordResults[0].count, selectedWord, selectWord, shape);
  pager('word', wordPage, wordResults.length, pattern === 'CVC' ? 'CVC forms' : 'spellings');
  $('word-download').disabled = !wordResults.length;
  selectWord(selectedWord, positionBand);
}

function drawShapeChart() {
  const shapes = new Map();
  for (const { shape } of lexicon) if (shape) shapes.set(shape, 1 + (shapes.get(shape) || 0));
  const chart = $('shape-list');
  const common = [...shapes].filter(([shape]) => shape !== 'CVC')
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 4);
  for (const [shape, count] of [['CVC', shapes.get('CVC') || 0], ...common]) {
    const control = button(`${shape} · ${format.format(count)}`);
    control.dataset.key = shape;
    control.setAttribute('aria-label', `${shape}, ${format.format(count)} spellings`);
    control.addEventListener('click', () => {
      $('shape-search').value = $('shape-search').value === shape ? '' : shape;
      wordPage = 0;
      drawWords(true);
    });
    chart.append(control);
  }
}

function drawSyntaxChart() {
  const chart = $('syntax-chart');
  chart.replaceChildren();
  if (!syntax.coverage) return;
  for (const [key, label] of qualities) {
    const control = metric(label, syntax.coverage[key], syntax.coverage.total);
    control.setAttribute('aria-pressed', String(syntax.quality === key));
    control.addEventListener('click', () => {
      syntax.quality = syntax.quality === key ? '' : key;
      for (const child of chart.children) child.setAttribute('aria-pressed', String(syntax.quality === key && child === control));
      syntax.catalogPage = 0;
      setSyntaxView(syntax.view);
    });
    chart.append(control);
  }
}

function treeNode(node) {
  const item = element('li');
  item.append(element('code', node.label));
  if (node.token !== undefined || !node.children.length) item.append(node.text);
  else {
    const list = element('ul');
    for (const child of node.children) list.append(treeNode(child));
    item.append(list);
  }
  return item;
}

function showTree(row, index) {
  setSelection($('syntax-list'), index);
  const detail = $('syntax-detail');
  detail.replaceChildren();
  const tree = element('ul', undefined, 'tree');
  tree.append(treeNode(row.node));
  const source = graph.sentences[row.sentence];
  const excerpt = element('p', undefined, 'syntax-source');
  excerpt.append(graph.text.slice(source.start, row.node.start), element('mark', row.node.text), graph.text.slice(row.node.end, source.end));
  detail.append(element('h3', `Sentence ${format.format(row.sentence + 1)}`),
    excerpt,
    element('p', row.quality === 'structured' ? 'Structured' : row.quality === 'partial' ? 'Partial' : 'Fragment', 'muted'),
    tree);
}

function drawSyntaxCatalog({ catalogRows, catalogTotal, observedPattern, maximum }) {
  syntax.observedPattern = observedPattern;
  const list = $('syntax-catalog-list');
  const key = JSON.stringify(catalogRows);
  if (list.dataset.renderKey !== key) {
    list.dataset.renderKey = key;
    list.replaceChildren();
    for (const { pattern, count } of catalogRows) {
      const item = element('li');
      const control = button(undefined, 'corpus-bar');
      control.dataset.key = pattern;
      control.setAttribute('aria-controls', 'syntax-matches');
      control.append(element('code', pattern, 'syntax-production'), element('small', format.format(count)), meter(count, maximum));
      control.addEventListener('click', () => {
        syntax.observedPattern = pattern;
        syntax.page = 0;
        requestSyntax();
        revealEvidence('syntax-matches');
      });
      item.append(control);
      list.append(item);
    }
  }
  setSelection(list, observedPattern);
  $('syntax-active-pattern').textContent = observedPattern;
  pager('syntax-catalog', syntax.catalogPage, catalogTotal, catalogTotal === 1 ? 'pattern' : 'patterns');
  $('syntax-catalog-pager').hidden = false;
}

function renderSyntax({ id, total, rows, coverage, error, ...catalog }) {
  if (id !== syntax.request) return;
  $('syntax-submit').disabled = false;
  if (error) {
    status('syntax-status', error, true);
    $('syntax-pager').hidden = true;
    $('syntax-list').replaceChildren();
    $('syntax-detail').replaceChildren(element('p', 'Select an occurrence to open its tree.', 'muted'));
    return;
  }
  if (!syntax.coverage) {
    syntax.coverage = coverage;
    drawSyntaxChart();
  }
  if (syntax.view === 'observed') drawSyntaxCatalog(catalog);
  const list = $('syntax-list');
  list.replaceChildren();
  for (const [index, match] of rows.entries()) {
    const item = element('li');
    const control = button(undefined, 'corpus-bar');
    control.dataset.key = index;
    control.setAttribute('aria-pressed', 'false');
    const label = syntax.view === 'observed' ? `Sentence ${format.format(match.sentence + 1)}` : match.node.label;
    control.append(element('span', match.node.text, 'syntax-passage'), element('small', label));
    control.setAttribute('aria-controls', 'syntax-detail');
    control.addEventListener('click', () => {
      showTree(match, index);
      revealEvidence('syntax-detail');
    });
    item.append(control);
    list.append(item);
  }
  const noun = syntax.view === 'observed' ? 'occurrences' : syntax.view === 'sentences' ? 'sentences' : 'matches';
  pager('syntax', syntax.page, total, noun);
  $('syntax-pager').hidden = total <= pageSize;
  if (rows.length) showTree(rows[0], 0);
  else $('syntax-detail').replaceChildren(element('p', 'No tree matches this selection.', 'muted'));
}

function requestSyntax() {
  const init = !syntax.worker;
  $('syntax-submit').disabled = true;
  for (const id of ['syntax-prev', 'syntax-next', 'syntax-page', 'syntax-catalog-prev', 'syntax-catalog-next', 'syntax-catalog-page']) $(id).disabled = true;
  status('syntax-status', init ? 'Analyzing English syntax…' : 'Loading results…');
  if (init) {
    syntax.worker = new Worker(new URL('./corpus-syntax.mjs', import.meta.url), { type:'module' });
    syntax.worker.onmessage = event => renderSyntax(event.data);
    syntax.worker.onerror = () => {
      syntax.worker.terminate();
      syntax.worker = undefined;
      renderSyntax({ id:syntax.request, error:'Could not analyze syntax.' });
    };
  }
  const request = {
    id: ++syntax.request, view: syntax.view, quality: syntax.quality,
    pattern: syntax.view === 'observed' ? syntax.observedPattern : syntax.pattern,
    query: $('syntax-catalog-search').value.toUpperCase().replace(/\s+/g, ''),
    catalogOffset: syntax.catalogPage * pageSize, offset: syntax.page * pageSize, limit: pageSize,
  };
  if (init) request.graph = { text:graph.text, tokens:graph.tokens, sentences:graph.sentences };
  syntax.worker.postMessage(request);
}

function setSyntaxView(view) {
  syntax.view = view;
  syntax.page = 0;
  $('syntax-layout').dataset.view = view;
  setSelection($('syntax-controls').querySelector('.syntax-switch'), view);
  if (view === 'search' && !syntax.pattern) {
    syntax.request++;
    $('syntax-submit').disabled = false;
    status('syntax-status', '');
    $('syntax-list').replaceChildren();
    $('syntax-pager').hidden = true;
    $('syntax-detail').replaceChildren(element('p', 'Select a match to open its tree.', 'muted'));
  } else requestSyntax();
}

function setupSyntax(eva, run, params) {
  $('syntax-controls').hidden = eva;
  if (eva) {
    $('grammar-note').textContent = 'English syntax analysis is unavailable for Voynich EVA.';
    return;
  }
  syntax.coverage = run?.syntaxCoverage;
  if (params?.get('view') === 'syntax') {
    syntax.quality = qualities.find(([key]) => key === params.get('quality'))?.[0] ?? '';
    syntax.pattern = params.get('pattern')?.trim() ?? '';
    $('pattern-search').value = syntax.pattern;
    setSyntaxView(syntax.pattern ? 'search' : params.get('tab') === 'sentences' ? 'sentences' : 'observed');
  } else {
    const whenVisible = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      whenVisible.disconnect();
      if (!syntax.request) requestSyntax();
    });
    whenVisible.observe($('grammar'));
  }
  drawSyntaxChart();
}

function setupAnalysis(sample, run, params) {
  sampleId = sample.id;
  const eva = graph.tokenizer === 'eva';
  const sections = eva ? new Set(graph.sentences.map(row => row.folio)).size : graph.sentences.length;
  sequenceIndex = indexSequences(graph);
  lexicon = graph.words.map(([word, count], id) => ({ id, word, count, shape:cvPattern(word), positions:[] }));
  graph.tokens.forEach((token, at) => lexicon[token.id].positions.push(at));
  const stats = [
    ['Word tokens', graph.tokens.length], ['Distinct spellings', graph.words.length, 'words'],
    ['Observed windows', graph.windowCount, 'windows'], ['Ordered relations', graph.edges.length, 'relations'],
    ['CVC forms', lexicon.filter(item => item.shape === 'CVC').length, 'cvForms'],
    [eva ? 'Manuscript surfaces' : 'Sentences', sections],
  ];
  for (const [name, value, metric] of stats) {
    const item = element('div');
    const number = element('dd');
    const count = format.format(value);
    number.append(metric ? corpusLink(sample, metric, count) : count);
    item.append(element('dt', name), number);
    $('totals').append(item);
  }
  $('title').textContent = sample.title;
  document.title = sample.title + ' · Text Hypergraph';
  $('category').textContent = sample.category;
  $('byline').textContent = sample.author;
  $('workspace-link').href = './?sample=' + encodeURIComponent(sample.id) + '#workspace';
  $('source-description').textContent = [sample.description, sample.license].join(' · ');
  $('source-method').textContent = eva
    ? 'Exact EVA spellings. Windows stop at drawing breaks, unreadable text, and locus boundaries.'
    : 'Windows stay within sentences. Matching ignores English capitalization.';
  $('text-link').href = './data/' + sample.file;
  $('upstream-link').hidden = !sample.url;
  if (sample.url) $('upstream-link').href = sample.url;
  if (sample.segments) {
    $('location-link').href = './data/' + sample.segments;
    $('location-link').hidden = false;
  }
  if (eva) $('vocab-note').textContent = 'Search exact EVA spellings or patterns in their written letters.';
  setupSyntax(eva, run, params);
  changeSequenceView(params.get('view') === 'windows' ? 'windows' : 'relations');
  if (params.get('view') === 'cvc') $('shape-search').value = 'CVC';
  drawShapeChart();
  drawWords();
  $('corpus-content').hidden = false;
}

async function start() {
  try {
    const {samples} = await read('./data/samples.json');
    const params = new URLSearchParams(location.search);
    const wanted = params.get('sample');
    const matched = samples.find(item => item.id === wanted);
    const sample = matched || samples[0];
    const picker = $('corpus-select');
    picker.replaceChildren(...samples.map(item => new Option(item.title, item.id)));
    picker.value = sample.id;
    picker.disabled = false;
    picker.addEventListener('change', () => {
      const target = new URL(location.href);
      target.searchParams.set('sample', picker.value);
      location.href = target;
    });
    const [text, locations, runs] = await Promise.all([
      read('./data/' + sample.file, true),
      sample.segments ? read('./data/' + sample.segments) : undefined,
      read('./data/runs.json').catch(() => ({})),
    ]);
    graph = buildGraph(text, 'all', { tokenizer:sample.tokenizer, segments:locations?.segments });
    setupAnalysis(sample, runs[sample.id], params);
    status('load-status', wanted && !matched ? 'Sample not found. Showing the first available corpus.' : '');
    const target = document.getElementById(location.hash.slice(1));
    if (target) requestAnimationFrame(() => target.scrollIntoView());
  } catch (error) {
    status('load-status', error.message, true);
  }
}

$('view-relations').addEventListener('click', () => changeSequenceView('relations'));
$('view-windows').addEventListener('click', () => changeSequenceView('windows'));
$('relation-search').addEventListener('input', () => drawSequences(true));
$('relation-exact').addEventListener('change', () => drawSequences(true));
$('relation-prev').addEventListener('click', () => { sequencePage--; drawSequences(); });
$('relation-next').addEventListener('click', () => { sequencePage++; drawSequences(); });
$('relation-page').addEventListener('change', event => { sequencePage = readPage(event.target); drawSequences(); });
$('sequence-download').addEventListener('click', () => {
  const rows = sequenceKeys.map(key => {
    if (sequenceView === 'relations') {
      const [words, count, sources] = graph.edges[key];
      return { sequence:sequenceIndex.labels[key], length:words.length, count, sources };
    }
    const { start, end, relation } = readWindow(sequenceIndex, key);
    const startOffset = graph.tokens[start].start;
    const endOffset = graph.tokens[end - 1].end;
    return { sequence:sequenceIndex.labels[relation], length:end - start, ...sourcePosition(start),
      startOffset, endOffset, text:graph.text.slice(startOffset, endOffset) };
  });
  downloadResults(sequenceView, rows);
});
for (const id of ['word-search', 'shape-search']) $(id).addEventListener('input', () => { wordPage = 0; drawWords(true); });
$('word-prev').addEventListener('click', () => { wordPage--; drawWords(); });
$('word-next').addEventListener('click', () => { wordPage++; drawWords(); });
$('word-page').addEventListener('change', event => { wordPage = readPage(event.target); drawWords(); });
$('word-download').addEventListener('click', () => {
  const name = $('shape-search').value.trim().toUpperCase() === 'CVC' ? 'cvc' : 'spellings';
  downloadResults(name, wordResults.map(({ word, count, shape }) => ({ word, count, shape })));
});
$('syntax-form').addEventListener('submit', event => {
  event.preventDefault();
  syntax.pattern = $('pattern-search').value.trim();
  setSyntaxView('search');
});
for (const control of $('syntax-controls').querySelectorAll('.syntax-switch button')) {
  control.dataset.key = control.dataset.view;
  control.addEventListener('click', () => setSyntaxView(control.dataset.view));
}
$('syntax-catalog-search').addEventListener('input', () => {
  syntax.catalogPage = 0;
  syntax.observedPattern = '';
  setSyntaxView('observed');
});
for (const [section, key] of [['syntax', 'page'], ['syntax-catalog', 'catalogPage']]) {
  const turnPage = page => {
    syntax[key] = page;
    if (key === 'catalogPage') syntax.page = 0;
    requestSyntax();
  };
  $(section + '-prev').addEventListener('click', () => turnPage(syntax[key] - 1));
  $(section + '-next').addEventListener('click', () => turnPage(syntax[key] + 1));
  $(section + '-page').addEventListener('change', event => turnPage(readPage(event.currentTarget)));
}
start();
