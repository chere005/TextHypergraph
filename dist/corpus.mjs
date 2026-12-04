import { buildGraph, cvPattern, matchCV } from './engine.mjs';
import { filterSequences, indexSequences, readWindow, windowLengths } from './corpus-sequences.mjs';
import { createScrollList } from './corpus-scroll.mjs';
import { fillCorpusPicker, readCorpusCatalog } from './corpora.mjs';
import { corpusLink, facsimileLink } from './source-links.mjs';

const $ = id => document.getElementById(id);
const format = new Intl.NumberFormat();
const qualities = [['structured', 'Structured'], ['partial', 'Partial'], ['fragment', 'Fragment']];
let graph;
let lexicon;
let sequenceIndex;
let sequenceView = 'relations';
let sequenceLength = 0;
let sequenceKeys = [];
let selectedSequence;
let wordResults = [];
let sampleId;
let selectedWord = -1;
const syntax = {
  view: 'observed', quality: '', pattern: '', observedPattern: '',
  catalogRows: [], rows: [], activeIndex: -1, request: 0,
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

function integerParam(params, key, minimum) {
  const raw = params.get(key);
  const value = Number(raw);
  return /^\d+$/u.test(raw ?? '') && Number.isSafeInteger(value) && value >= minimum ? value : undefined;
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

function resultCount(id, count, noun, singular = noun.slice(0, -1)) {
  status(id, count ? `${format.format(count)} ${count === 1 ? singular : noun}` : `No ${noun} found.`);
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
  title.title = label;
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
  return item;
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

function changeSequenceView(view, label, offset) {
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
  drawSequences(offset);
}

function selectSequence(key) {
  selectedSequence = key;
  const list = $('relation-list');
  const detail = $('relation-detail');
  setSelection(list, key);
  detail.replaceChildren();
  detail.scrollTop = 0;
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

function windowRow(key) {
  const { start, relation } = readWindow(sequenceIndex, key);
  const item = element('li');
  const control = button(undefined, 'corpus-bar corpus-window-row');
  control.dataset.key = key;
  control.setAttribute('aria-controls', 'relation-detail');
  control.setAttribute('aria-pressed', String(key === selectedSequence));
  const label = element('span', sequenceIndex.labels[relation]);
  label.title = label.textContent;
  control.append(label, element('small', locationLabel(sourcePosition(start))));
  control.addEventListener('click', () => {
    selectSequence(key);
    revealEvidence('relation-detail');
  });
  item.append(control);
  return item;
}

const sequenceResults = createScrollList($('relation-list'), index => {
  const key = sequenceKeys[index];
  if (sequenceView === 'windows') return windowRow(key);
  return rankedRow($('relation-list'), key, sequenceIndex.labels[key], graph.edges[key][1],
    graph.edges[sequenceKeys[0]][1], selectedSequence, selectSequence);
});

function drawSequences(offset) {
  sequenceKeys = filterSequences(sequenceIndex, { length:sequenceLength, query:$('relation-search').value,
    exact:$('relation-exact').checked, view:sequenceView });
  const list = $('relation-list');
  const noun = sequenceView === 'windows' ? 'observed windows' : 'ordered relations';
  list.setAttribute('aria-label', noun);
  const requestedIndex = sequenceView === 'windows' && Number.isSafeInteger(offset)
    ? sequenceKeys.findIndex(key => graph.tokens[readWindow(sequenceIndex, key).start].start === offset) : -1;
  const index = Math.max(0, requestedIndex);
  const key = sequenceKeys[index];
  selectedSequence = key;
  sequenceResults.setRows(sequenceKeys.length);
  resultCount('relation-status', sequenceKeys.length, noun);
  $('sequence-download').disabled = !sequenceKeys.length;
  selectSequence(key);
  if (index > 0) requestAnimationFrame(() => {
    if (sequenceKeys[index] === key && selectedSequence === key) sequenceResults.reveal(index);
  });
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
      drawSequences();
    });
    chart.append(control);
  }
  setSelection(chart, sequenceLength);
}

function selectWord(index) {
  selectedWord = index;
  setSelection($('word-list'), index);
  const detail = $('word-detail');
  detail.replaceChildren();
  detail.scrollTop = 0;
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
  let positionBand = -1;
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
  renderBand(-1);
}

const vocabularyResults = createScrollList($('word-list'), index => {
  const { id, word, count, shape } = wordResults[index];
  return rankedRow($('word-list'), id, word, count, wordResults[0].count, selectedWord, selectWord, shape);
});

function drawWords() {
  const query = $('word-search').value.trim();
  const search = graph.tokenizer === 'eva' ? query : query.toLocaleLowerCase('en');
  const pattern = graph.tokenizer === 'japanese' ? '' : $('shape-search').value.trim().toUpperCase();
  setSelection($('shape-list'), pattern);
  if (pattern && !/^[CV?*]+$/.test(pattern)) {
    wordResults = [];
    $('word-download').disabled = true;
    vocabularyResults.setRows(0);
    status('word-status', 'Use C, V, ? and * for a letter pattern.', true);
    selectWord(-1);
    return;
  }
  wordResults = lexicon.filter(item => (!search || item.word.includes(search)) && (!pattern || matchCV(item.word, pattern)));
  selectedWord = wordResults[0]?.id ?? -1;
  vocabularyResults.setRows(wordResults.length);
  resultCount('word-status', wordResults.length, pattern === 'CVC' ? 'CVC forms' : 'spellings');
  $('word-download').disabled = !wordResults.length;
  selectWord(selectedWord);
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
      drawWords();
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

function showTree(row) {
  const detail = $('syntax-detail');
  detail.replaceChildren();
  detail.scrollTop = 0;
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

function drawSyntaxCatalog({ catalogRows, catalogKey, observedPattern }) {
  syntax.observedPattern = observedPattern;
  if (catalogRows) {
    syntax.catalogRows = catalogRows;
    syntax.catalogKey = catalogKey;
    syntaxCatalogList.setRows(catalogRows.length);
    resultCount('syntax-catalog-status', catalogRows.length, 'patterns', 'pattern');
  }
  setSelection($('syntax-catalog-list'), observedPattern);
  $('syntax-active-pattern').textContent = observedPattern;
}

function renderSyntax({ id, inspect, row, rows, coverage, error, ...catalog }) {
  if (id !== syntax.request) return;
  if (inspect !== undefined) {
    if (inspect === syntax.activeIndex) showTree(row);
    return;
  }
  $('syntax-submit').disabled = false;
  if (error) {
    status('syntax-status', error, true);
    clearSyntaxMatches('Select an occurrence to open its tree.');
    return;
  }
  if (!syntax.coverage) {
    syntax.coverage = coverage;
    drawSyntaxChart();
  }
  if (syntax.view === 'observed') drawSyntaxCatalog(catalog);
  syntax.rows = rows;
  syntax.activeIndex = -1;
  syntaxMatchList.setRows(rows.length);
  const noun = syntax.view === 'observed' ? ['occurrences', 'occurrence'] : syntax.view === 'sentences' ? ['sentences', 'sentence'] : ['matches', 'match'];
  resultCount('syntax-status', rows.length, ...noun);
  const anchor = syntax.anchor;
  syntax.anchor = undefined;
  if (rows.length) {
    const exactIndex = anchor?.offset === undefined ? -1 : rows.findIndex(row => row.sentence === anchor.sentence && row.start === anchor.offset);
    const sentenceIndex = anchor && exactIndex < 0 ? rows.findIndex(row => row.sentence === anchor.sentence) : -1;
    const index = Math.max(0, exactIndex, sentenceIndex);
    syntaxMatchList.reveal(index);
    selectSyntaxMatch(index);
  } else $('syntax-detail').replaceChildren(element('p', 'No tree matches this selection.', 'muted'));
}

function clearSyntaxMatches(message) {
  syntax.rows = [];
  syntax.activeIndex = -1;
  syntaxMatchList.setRows(0);
  $('syntax-detail').replaceChildren(element('p', message, 'muted'));
}

function selectSyntaxMatch(index) {
  syntax.activeIndex = index;
  setSelection($('syntax-list'), index);
  syntax.worker.postMessage({ id:syntax.request, inspect:index });
}

const syntaxCatalogList = createScrollList($('syntax-catalog-list'), index => {
  const { pattern, count } = syntax.catalogRows[index];
  const item = element('li');
  const control = button(undefined, 'corpus-bar');
  control.dataset.key = pattern;
  control.setAttribute('aria-pressed', String(pattern === syntax.observedPattern));
  control.setAttribute('aria-controls', 'syntax-matches');
  const label = element('code', pattern, 'syntax-production');
  label.title = pattern;
  control.append(label, element('small', format.format(count)),
    meter(count, syntax.catalogRows[0].count));
  control.addEventListener('click', () => {
    if (pattern !== syntax.observedPattern) {
      syntax.observedPattern = pattern;
      setSelection($('syntax-catalog-list'), pattern);
      requestSyntax();
    }
    revealEvidence('syntax-matches');
  });
  item.append(control);
  return item;
});

const syntaxMatchList = createScrollList($('syntax-list'), index => {
  const match = syntax.rows[index];
  const item = element('li');
  const control = button(undefined, 'corpus-bar');
  control.dataset.key = index;
  control.setAttribute('aria-pressed', String(index === syntax.activeIndex));
  const label = syntax.view === 'observed' ? `Sentence ${format.format(match.sentence + 1)}` : match.label;
  const passage = element('span', match.text);
  passage.title = match.text;
  control.append(passage, element('small', label));
  control.setAttribute('aria-controls', 'syntax-detail');
  control.addEventListener('click', () => {
    selectSyntaxMatch(index);
    revealEvidence('syntax-detail');
  });
  item.append(control);
  return item;
});

function requestSyntax() {
  const init = !syntax.worker;
  $('syntax-submit').disabled = true;
  status('syntax-status', init ? 'Analyzing English syntax…' : 'Loading results…');
  clearSyntaxMatches('Loading tree…');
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
    catalogKey: syntax.catalogKey,
  };
  if (init) request.graph = { text:graph.text, tokens:graph.tokens, sentences:graph.sentences };
  syntax.worker.postMessage(request);
}

function setSyntaxView(view) {
  syntax.view = view;
  $('syntax-layout').dataset.view = view;
  setSelection($('syntax-controls').querySelector('.syntax-switch'), view);
  if (view === 'search' && !syntax.pattern) {
    syntax.request++;
    $('syntax-submit').disabled = false;
    status('syntax-status', '');
    clearSyntaxMatches('Select a match to open its tree.');
  } else requestSyntax();
}

function setupSyntax(english, run, params) {
  $('syntax-controls').hidden = !english;
  if (!english) {
    $('grammar-note').textContent = 'The syntax parser runs on English texts.';
    return;
  }
  syntax.coverage = run?.syntaxCoverage;
  if (params?.get('view') === 'syntax') {
    syntax.quality = qualities.find(([key]) => key === params.get('quality'))?.[0] ?? '';
    syntax.pattern = params.get('pattern')?.trim() ?? '';
    const sentence = integerParam(params, 'sentence', 1);
    if (sentence !== undefined) syntax.anchor = { sentence:sentence - 1, offset:integerParam(params, 'offset', 0) };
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

const sectionLinks = [...document.querySelectorAll('.corpus-nav a')];
const sectionPositions = new Map();
let activeSection;

function showSection(id) {
  const next = sectionLinks.find(link => !link.hidden && link.hash === '#' + id) ?? sectionLinks[0];
  const section = $(next.hash.slice(1));
  if (section === activeSection) return;
  if (activeSection) {
    for (const pane of activeSection.querySelectorAll('.corpus-bars,.corpus-inspector')) sectionPositions.set(pane, pane.scrollTop);
  }
  for (const link of sectionLinks) {
    const active = link === next;
    $(link.hash.slice(1)).hidden = !active;
    if (active) link.setAttribute('aria-current', 'location');
    else link.removeAttribute('aria-current');
  }
  activeSection = section;
  requestAnimationFrame(() => {
    if (section !== activeSection) return;
    for (const pane of section.querySelectorAll('.corpus-bars,.corpus-inspector')) {
      if (sectionPositions.has(pane)) pane.scrollTop = sectionPositions.get(pane);
    }
  });
}

function sectionFromAddress() {
  const target = $(location.hash.slice(1))?.closest('.corpus-section')?.id;
  if (target) return target;
  const view = new URLSearchParams(location.search).get('view');
  return view === 'syntax' ? 'grammar' : (view === 'cvc' || view === 'spellings') ? 'vocabulary' : 'sequences';
}

for (const link of sectionLinks) {
  link.addEventListener('click', event => {
    if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    showSection(link.hash.slice(1));
  });
}
window.addEventListener('hashchange', () => showSection(sectionFromAddress()));

function setupAnalysis(sample, run, params) {
  sampleId = sample.id;
  const eva = graph.tokenizer === 'eva';
  const japanese = graph.tokenizer === 'japanese';
  const english = graph.tokenizer === 'english';
  $('corpus-content').classList.toggle('corpus-no-cv', japanese);
  const sections = eva ? new Set(graph.sentences.map(row => row.folio)).size : graph.sentences.length;
  sequenceIndex = indexSequences(graph);
  lexicon = graph.words.map(([word, count], id) => ({ id, word, count, shape:japanese ? '' : cvPattern(word), positions:[] }));
  graph.tokens.forEach((token, at) => lexicon[token.id].positions.push(at));
  const stats = [
    ['Word count', graph.tokens.length], ['Unique words', graph.words.length, 'words'],
    ['Observed windows', graph.windowCount, 'windows'], ['Ordered relations', graph.edges.length, 'relations'],
    ...(!japanese ? [['CVC forms', lexicon.filter(item => item.shape === 'CVC').length, 'cvForms']] : []),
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
  for (const [id, mode] of [['sequence-pattern-graph', 'cv-sequences'], ['word-pattern-graph', 'cv'], ['syntax-pattern-graph', 'syntax']]) {
    $(id).href = './patterns.html?' + new URLSearchParams({ sample:sample.id, mode });
  }
  $('patterns-link').href = './patterns.html?' + new URLSearchParams({ sample:sample.id });
  $('syntax-pattern-graph').hidden = !english;
  $('grammar-link').hidden = !english;
  $('word-pattern-graph').hidden = $('sequence-pattern-graph').hidden = japanese;
  for (const control of document.querySelectorAll('[data-latin-cv]')) control.hidden = japanese;
  $('source-description').textContent = [sample.description, sample.license].join(' · ');
  $('source-method').textContent = eva
    ? 'Exact EVA spellings. Windows stop at drawing breaks, unreadable text, and locus boundaries.'
    : japanese ? 'Words follow Japanese segmentation. Windows stay within sentences.'
      : 'Windows stay within sentences. Matching ignores English capitalization.';
  $('text-link').href = './data/' + sample.file;
  $('upstream-link').hidden = !sample.url;
  if (sample.url) $('upstream-link').href = sample.url;
  if (sample.segments) {
    $('location-link').href = './data/' + sample.segments;
    $('location-link').hidden = false;
  }
  if (eva) $('vocab-note').textContent = 'Search exact EVA spellings or patterns in their written letters.';
  if (japanese) $('vocab-note').textContent = 'Search words in the segmented Japanese text.';
  setupSyntax(english, run, params);
  const view = params.get('view');
  if (view === 'windows') {
    const sequence = params.get('sequence') ?? '';
    const exact = params.get('exact') === '1';
    const canonical = exact && sequence
      ? buildGraph(sequence, 'all', { tokenizer:graph.tokenizer }).tokens.map(token => token.word).join(' ') : '';
    $('relation-search').value = canonical || sequence;
    $('relation-exact').checked = exact;
  }
  changeSequenceView(view === 'windows' ? 'windows' : 'relations', undefined, integerParam(params, 'offset', 0));
  if (view === 'cvc' && !japanese) $('shape-search').value = 'CVC';
  if (view === 'spellings') {
    if (!japanese) $('shape-search').value = params.get('shape') ?? '';
    $('word-search').value = params.get('word') ?? '';
  }
  if (!japanese) drawShapeChart();
  drawWords();
  showSection(sectionFromAddress());
  $('corpus-content').hidden = false;
}

async function start() {
  try {
    const catalog = await readCorpusCatalog();
    const { samples } = catalog;
    const params = new URLSearchParams(location.search);
    const wanted = params.get('sample');
    const matched = samples.find(item => item.id === wanted);
    const sample = matched || samples[0];
    const picker = $('corpus-select');
    fillCorpusPicker(picker, catalog);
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
$('relation-search').addEventListener('input', drawSequences);
$('relation-exact').addEventListener('change', drawSequences);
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
for (const id of ['word-search', 'shape-search']) $(id).addEventListener('input', drawWords);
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
  syntax.observedPattern = '';
  setSyntaxView('observed');
});
start();
