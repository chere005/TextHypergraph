import { createPatternNetwork } from './pattern-network.mjs';
import { mountLayoutControls } from './layout-controls.mjs';
import { fillCorpusPicker, readCorpusCatalog } from './corpora.mjs';
import { createScrollList } from './corpus-scroll.mjs';
import { facsimileLink, readPatternSource } from './source-links.mjs';
import { buildGraph } from './engine.mjs';

const $ = id => document.getElementById(id);
const format = new Intl.NumberFormat();
const descriptions = {
  cv: { name:'Word shapes', detail:'C = consonant, V = vowel. Each member is a letter class at a numbered position.', placeholder:'CVC', unit:'word occurrences' },
  'cv-sequences': { name:'Shape sequences', detail:'Each pattern joins the shapes of 2–5 consecutive words.', placeholder:'CVC CV', unit:'windows' },
  syntax: { name:'Syntax', detail:'Each pattern joins a parent category to its immediate children in order.', placeholder:'S(NP,VP)', unit:'occurrences', english:true },
  pos: { name:'Parts of speech', detail:'Each pattern joins the parser’s tags for 2–5 consecutive words.', placeholder:'DET N V', unit:'windows', english:true },
};

const params = new URLSearchParams(location.search);
const picker = $('pattern-sample');
const modeButtons = [...document.querySelectorAll('[data-mode]')];
const catalogs = new Map();
let samples = [];
let sample;
let mode = Object.hasOwn(descriptions, params.get('mode')) ? params.get('mode') : 'cv';
let worker;
let serial = 0;
let dataset;
let filtered = [];
let shown = [];
let selected;
let member = '';

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function corpusHref(query = {}, anchor = '') {
  if (sample.id === 'workspace') return './?sample=workspace#workspace';
  return './corpus.html?' + new URLSearchParams({ sample:sample.id, ...query }) + (anchor && '#' + anchor);
}

function renderStatus(text, error = false) {
  $('pattern-status').textContent = text;
  $('pattern-status').dataset.error = String(error);
}

const network = createPatternNetwork({
  canvas:$('network'), status:$('pattern-graph-status'), tooltip:$('pattern-tip'),
  orbit:{ wires:$('network-wires'), toggle:$('pattern-orbit'), spin:$('pattern-spin'), left:$('pattern-left'), right:$('pattern-right'),
    front:$('pattern-front'), spatial:$('pattern-spatial'), top:$('pattern-top'), side:$('pattern-side'),
    frame:$('pattern-frame'), help:$('pattern-help'), clear:clearSelection },
  onPattern(pattern) { choose(filtered.find(edge => edge.pattern === pattern), true); },
  onMember(label) { member = member === label ? '' : label; applyFilter(); },
});

const layoutSettings = mountLayoutControls({ panel:document.querySelector('[data-layout-controls]'),
  select:$('pattern-layout'), network, params, onChange() { if (sample) syncURL(); },
});

const patternList = createScrollList($('patterns-list'), index => {
  const edge = filtered[index];
  const row = element('li');
  const button = element('button', undefined, 'corpus-bar');
  button.type = 'button';
  button.dataset.pattern = edge.pattern;
  button.setAttribute('aria-controls', 'pattern-detail');
  button.setAttribute('aria-pressed', String(edge === selected));
  button.append(element('code', edge.pattern), element('small', format.format(edge.count)));
  button.title = edge.pattern;
  button.addEventListener('click', () => choose(edge));
  row.append(button);
  return row;
});

function syncURL() {
  const query = new URLSearchParams({ sample:sample.id, mode });
  if (selected) query.set('pattern', selected.pattern);
  layoutSettings.writeQuery(query);
  history.replaceState(null, '', '?' + query);
  const workspace = new URLSearchParams({ sample:sample.id });
  layoutSettings.writeQuery(workspace);
  $('pattern-workspace-link').href = './?' + workspace + '#workspace';
  if (sample.id === 'workspace') $('pattern-corpus').href = $('pattern-workspace-link').href;
}

function showGraph() {
  const limit = Number($('pattern-density').value);
  let visible = filtered.slice(0, limit);
  if (selected && !visible.includes(selected)) {
    const labels = new Set(selected.members);
    const neighbors = filtered.filter(edge => edge !== selected && edge.members.some(label => labels.has(label)));
    visible = [...new Set([selected, ...neighbors.slice(0, limit - 1), ...visible])].slice(0, limit);
  }
  if (visible.length !== shown.length || visible.some((edge, index) => edge !== shown[index])) {
    shown = visible;
    network.load(shown);
  }
  network.selectPattern(selected?.pattern);
  const omitted = dataset?.omitted;
  const note = omitted ? ` · ${format.format(omitted)} ${descriptions[mode].unit} without a complete pattern` : '';
  $('pattern-visible').textContent = `${format.format(shown.length)} of ${format.format(filtered.length)} shown` + note;
}

function detailsLink(edge) {
  if (sample.id === 'workspace') return null;
  if (mode === 'cv') return ['Open spellings', corpusHref({ view:'spellings', shape:edge.pattern }, 'vocabulary')];
  if (mode === 'syntax') return ['Open syntax matches', corpusHref({ view:'syntax', pattern:edge.pattern }, 'grammar')];
  return null;
}

function exampleCitation(example, evidence, edge) {
  if (example.folio && example.locus) return facsimileLink(example);
  const sentence = example.sentence + 1;
  const label = `Sentence ${format.format(sentence)}`;
  if (sample.id === 'workspace') return element('span', label);
  const link = element('a', label);
  if (mode === 'syntax' || mode === 'pos') {
    const query = mode === 'syntax' ? { pattern:edge.pattern, offset:example.start } : { tab:'sentences' };
    link.href = corpusHref({ view:'syntax', sentence, ...query }, 'grammar');
  } else {
    const sequence = buildGraph(evidence, 'all', { tokenizer:sample.tokenizer }).tokens.map(token => token.word).join(' ');
    link.href = mode === 'cv' ? corpusHref({ view:'spellings', shape:edge.pattern, word:sequence }, 'vocabulary')
      : corpusHref({ view:'windows', sequence, exact:'1', offset:example.start }, 'sequences');
  }
  return link;
}

function showDetails(edge) {
  $('pattern-clear').disabled = !edge;
  const detail = $('pattern-detail');
  detail.replaceChildren();
  detail.scrollTop = 0;
  if (!edge) {
    detail.append(element('p', 'Select a pattern to see examples.', 'muted'));
    return;
  }
  const count = [format.format(edge.count) + ' ' + descriptions[mode].unit];
  if (edge.forms !== undefined) count.push(`${format.format(edge.forms)} spellings`);
  detail.append(element('h3', edge.pattern), element('p', count.join(' · '), 'muted'));
  const members = element('ol', undefined, 'pattern-members');
  members.setAttribute('aria-label', 'Ordered members');
  for (const [index, label] of edge.members.entries()) {
    const item = element('li');
    item.append(element('small', mode === 'syntax' && index === 0 ? 'Parent' : String(index + 1)),
      element('span', mode === 'cv' ? label.split(':').at(-1) : label));
    members.append(item);
  }
  detail.append(members);
  const target = detailsLink(edge);
  if (target) {
    const link = element('a', target[0]);
    link.href = target[1];
    detail.append(link);
  }
  if (!edge.examples.length) return;
  const examples = element('ol', undefined, 'corpus-evidence');
  for (const source of edge.examples) {
    const evidence = source.text ?? dataset.text.slice(source.start, source.end);
    const example = element('li');
    const cite = element('p', undefined, 'location');
    cite.append(exampleCitation(source, evidence, edge));
    example.append(element('p', evidence), cite);
    examples.append(example);
  }
  detail.append(element('h4', 'In the text'), examples);
}

function choose(edge, reveal = false) {
  if (!edge) return;
  if (edge === selected) { clearSelection(); return; }
  network.pauseSpin();
  selected = edge;
  for (const button of $('patterns-list').querySelectorAll('button')) {
    button.setAttribute('aria-pressed', String(button.dataset.pattern === edge.pattern));
  }
  if (reveal) patternList.reveal(filtered.indexOf(edge));
  showDetails(edge);
  showGraph();
  syncURL();
}

function clearSelection() {
  if (!selected) return;
  selected = undefined;
  for (const button of $('patterns-list').querySelectorAll('button')) button.setAttribute('aria-pressed', 'false');
  showDetails();
  showGraph();
  syncURL();
}

$('pattern-clear').addEventListener('click', clearSelection);

function applyFilter(preferred = selected?.pattern) {
  if (!dataset) return;
  const query = $('pattern-search').value.trim().replace(/\s+/gu, ' ').toUpperCase();
  filtered = dataset.edges.filter(edge => (!query || edge.pattern.toUpperCase().includes(query)) &&
    (!member || edge.members.includes(member)));
  selected = filtered.find(edge => edge.pattern === preferred) ?? filtered[0];
  $('pattern-member').hidden = !member;
  $('pattern-member').textContent = member && `Member ${member} ×`;
  $('pattern-member').setAttribute('aria-label', `Clear member filter ${member}`);
  patternList.setRows(filtered.length);
  const matchIndex = filtered.indexOf(selected);
  if (matchIndex > 3) patternList.reveal(matchIndex);
  renderStatus(filtered.length ? `${format.format(filtered.length)} ${filtered.length === 1 ? 'pattern' : 'patterns'}` : 'No patterns match.');
  showDetails(selected);
  showGraph();
  syncURL();
}

function loadMode(preferred) {
  dataset = undefined;
  selected = undefined;
  filtered = [];
  member = '';
  patternList.setRows(0);
  showDetails();
  showGraph();
  $('pattern-member').hidden = true;
  $('pattern-search').value = '';
  $('pattern-search').placeholder = descriptions[mode].placeholder;
  $('pattern-export').disabled = true;
  const eva = sample.tokenizer === 'eva';
  const japanese = sample.tokenizer === 'japanese';
  for (const control of modeButtons) {
    control.disabled = japanese || (eva && descriptions[control.dataset.mode].english);
    control.setAttribute('aria-pressed', String(!japanese && control.dataset.mode === mode));
  }
  $('pattern-description').textContent = descriptions[mode].detail + (eva ? ' EVA spelling.' : '');
  $('pattern-corpus').href = corpusHref();
  $('pattern-corpus').textContent = sample.id === 'workspace' ? 'Back to workspace' : 'Corpus details';
  syncURL();
  if (japanese) {
    serial++;
    $('pattern-description').textContent = 'Japanese text is segmented into words in the workspace.';
    $('pattern-corpus').href = $('pattern-workspace-link').href;
    $('pattern-corpus').textContent = 'Open word hypergraph';
    statusUnavailable();
    return;
  }

  function display(result) {
    dataset = result;
    $('pattern-export').disabled = !result.edges.length;
    applyFilter(preferred);
  }

  const id = ++serial;
  if (catalogs.has(mode)) {
    display(catalogs.get(mode));
    return;
  }
  renderStatus('Analyzing patterns…');
  $('pattern-graph-status').textContent = 'Analyzing patterns…';
  const requestedMode = mode;
  worker.onmessage = ({ data:result }) => {
    if (result.id !== id || id !== serial) return;
    if (result.error) {
      renderStatus(result.error, true);
      $('pattern-graph-status').textContent = '';
      return;
    }
    $('pattern-graph-status').textContent = '';
    catalogs.set(requestedMode, result);
    display(result);
  };
  worker.postMessage({ id, sample, mode });
}

function statusUnavailable() {
  renderStatus('Choose an English or EVA text for these patterns.');
  $('pattern-graph-status').textContent = 'Word shapes and English grammar are unavailable for this text.';
}

function loadSample(id, preferred) {
  const next = samples.find(item => item.id === id);
  if (!next) return;
  if (next !== sample) {
    worker?.terminate();
    worker = new Worker(new URL('./patterns-worker.mjs', import.meta.url), { type:'module' });
    worker.onerror = () => {
      renderStatus('Could not analyze the text.', true);
      $('pattern-graph-status').textContent = '';
    };
    catalogs.clear();
    sample = next;
  }
  picker.value = id;
  if (sample.tokenizer === 'eva' && descriptions[mode].english) mode = 'cv';
  loadMode(preferred);
}

async function start() {
  try {
    const catalog = await readCorpusCatalog();
    ({ samples } = catalog);
    const custom = readPatternSource();
    if (custom) samples.unshift({ id:'workspace', title:'Workspace text', ...custom });
    fillCorpusPicker(picker, catalog, custom ? [new Option('Workspace text', 'workspace')] : []);
    picker.disabled = false;
    const initial = samples.find(item => item.id === params.get('sample')) ?? samples.find(item => item.id === 'yellow-wallpaper') ?? samples[0];
    loadSample(initial.id, params.get('pattern'));
  } catch (error) { renderStatus(error.message, true); }
}

for (const control of modeButtons) control.addEventListener('click', () => {
  if (mode !== control.dataset.mode) {
    mode = control.dataset.mode;
    loadMode();
  }
});
picker.addEventListener('change', () => loadSample(picker.value));
$('pattern-search').addEventListener('input', () => applyFilter());
$('pattern-member').addEventListener('click', () => { member = ''; applyFilter(); });
$('pattern-density').addEventListener('change', showGraph);
$('pattern-zoom-in').addEventListener('click', () => network.zoom(1.4));
$('pattern-zoom-out').addEventListener('click', () => network.zoom(1 / 1.4));
$('pattern-fit').addEventListener('click', network.fit);
$('pattern-export').addEventListener('click', () => {
  const { edges, omitted, text } = dataset;
  const data = { corpus:sample.id, title:sample.title, mode, tokenizer:sample.tokenizer ?? 'english', omitted, edges, text };
  const link = element('a');
  const url = link.href = URL.createObjectURL(new Blob([JSON.stringify(data)], { type:'application/json' }));
  link.download = `${sample.id}-${mode}-hypergraph.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});
start();
