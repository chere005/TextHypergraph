import { buildGraph, searchCV, cvPattern, walkGraph } from './engine.mjs';
import { createNetwork } from './network.mjs';
import { cvPresets, syntaxPresets } from './presets.mjs';
import { corpusCountCell, corpusLink, facsimileLink, patternSourceKey, readPatternSource, sourceLink } from './source-links.mjs';

const $ = selector => document.querySelector(selector);
const number = new Intl.NumberFormat('en');
const quantity = (count, single, plural = single + 's') => number.format(count) + ' ' + (count === 1 ? single : plural);
const textInput = $('#source-text');
const sampleControl = $('#sample');
const formatControl = $('#text-format');
const patternLink = $('#workspace-patterns');
const layoutControl = $('#network-layout');
const syntaxOption = $('#query-mode option[value="syntax"]');
const buildStatus = $('#build-status');
const queryStatus = $('#query-status');
const matches = $('#matches');
const evidence = $('#evidence');
const startWord = $('#start-word');
const mode = $('#query-mode');
const limit = 40;
let graph, syntax, buildId = 0, queryId = 0, sampleId = 0;
let samples = [];
let sourceSegments;

function element(tag, content, className) {
  const element = document.createElement(tag);
  if (content !== undefined) element.textContent = content;
  if (className) element.className = className;
  return element;
}

function status(target, text, error = false) {
  target.textContent = text;
  target.classList.toggle('error', error);
}

const network = createNetwork({
  canvas: $('#network'),
  orbit: { wires: $('#network-wires'), toggle: $('#network-orbit'), left: $('#network-rotate-left'),
    right: $('#network-rotate-right'), front: $('#network-front'), frame: $('#network-frame'), help: $('#graph-help') },
  status: $('#graph-load'),
  tooltip: $('#graph-tip'),
  onWord(word) { focusWord(word, false); },
});

function updatePatternLink() {
  const sample = sampleControl.value || (textInput.value.trim() ? 'workspace' : '');
  const query = new URLSearchParams();
  if (sample) query.set('sample', sample);
  query.set('mode', 'cv');
  if (layoutControl.value !== 'force') query.set('layout', layoutControl.value);
  patternLink.href = './patterns.html?' + query;
}

function focusWord(text, center = true) {
  if (!graph) return;
  const raw = text.trim();
  const query = graph.tokenizer === 'eva' ? raw : raw.toLowerCase().replace(/[’‘]/g, "'");
  const id = graph.words.findIndex(([word]) => word === query);
  if (id < 0) {
    status($('#word-status'), 'Word absent from this graph.', true);
    return;
  }
  const [word, count] = graph.words[id];
  const groups = [[], []];
  for (const [from, to, weight] of graph.transitions) {
    if (to === id) groups[0].push([from, weight]);
    if (from === id) groups[1].push([to, weight]);
  }
  const links = groups.map((rows, index) => {
    const paragraph = element('div');
    const buttons = element('div');
    paragraph.append(element('h3', index ? 'Next words' : 'Previous words'), buttons);
    rows.sort((left, right) => right[1] - left[1]);
    for (const [neighbor, weight] of rows.slice(0, 10)) {
      const button = element('button', graph.words[neighbor][0] + ' · ' + number.format(weight));
      button.type = 'button';
      button.addEventListener('click', () => focusWord(graph.words[neighbor][0]));
      buttons.append(button);
    }
    if (!rows.length) buttons.append(element('p', 'None', 'muted'));
    return paragraph;
  });
  network.select(word, center);
  $('#find-word').value = word;
  $('#clear-word').hidden = false;
  $('#neighbors').replaceChildren(...links);
  if (mode.value === 'syntax') $('#subtree').value = word;
  else startWord.value = word;
  status($('#word-status'), `${word} · ${cvPattern(word) || 'no letter pattern'} · ${number.format(count)} occurrences`);
}

function clearWord() {
  network.select('');
  $('#find-word').value = '';
  $('#clear-word').hidden = true;
  $('#neighbors').replaceChildren();
  status($('#word-status'), '');
}

function clearResults() {
  queryId++;
  matches.replaceChildren();
  evidence.replaceChildren();
  network.highlight([]);
  status(queryStatus, '');
}

function updateFormat() {
  const eva = formatControl.value === 'eva';
  syntaxOption.disabled = eva;
  if (eva && mode.value === 'syntax') {
    mode.value = 'cv';
    updateMode();
  }
  $('#cv-help').textContent = eva
    ? 'C consonant, V vowel, ? one letter, * any length. EVA spelling.'
    : 'C consonant, V vowel, ? one letter, * any length.';
  setCVPresets(eva ? cvPresets.eva : cvPresets.english);
}

async function build() {
  const current = ++buildId;
  $('#build').disabled = true;
  $('#download').disabled = true;
  $('#search').disabled = true;
  clearResults();
  syntax?.terminate();
  syntax = null;
  updateFormat();
  status(buildStatus, 'Reading the text…');
  await new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve, 0)));
  if (current !== buildId) return;
  try {
    graph = buildGraph(textInput.value, Number($('#context-window').value), {
      tokenizer: formatControl.value, segments: sourceSegments,
    });
    network.load(graph);
    clearWord();
    $('#graph-totals').textContent = `${number.format(graph.words.length)} distinct words · ${number.format(graph.edges.length)} relations · ${number.format(graph.windowCount)} windows`;
    $('#download').disabled = !graph.words.length;
    $('#search').disabled = !graph.words.length;
    const unit = graph.tokenizer === 'eva' ? 'segment' : 'sentence';
    status(buildStatus, `${quantity(graph.tokens.length, 'token')} in ${quantity(graph.sentences.length, unit)}.`);
    const selected = graph.tokenizer === 'eva' ? startWord.value.trim() : startWord.value.trim().toLowerCase();
    if (selected && !graph.words.some(([word]) => word === selected)) startWord.value = '';
  } catch (error) {
    status(buildStatus, error.message, true);
  } finally {
    $('#build').disabled = false;
  }
}

async function lookupJSON(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error('Sample data could not load.');
  return response.json();
}

async function loadSample(id, navigate = false) {
  const sample = samples.find(item => item.id === id);
  if (!sample) return;
  const current = ++sampleId;
  status(buildStatus, 'Loading sample…');
  try {
    const [response, locations] = await Promise.all([
      fetch('./data/' + encodeURIComponent(sample.file)),
      sample.segments ? lookupJSON('./data/' + encodeURIComponent(sample.segments)) : undefined,
    ]);
    if (!response.ok) throw new Error('Could not load this sample.');
    const text = await response.text();
    if (sampleId !== current) return;
    textInput.value = text;
    textInput.scrollTop = 0;
    sampleControl.value = sample.id;
    formatControl.value = sample.tokenizer || 'english';
    updatePatternLink();
    sourceSegments = locations?.segments;
    const line = [sample.author, sample.description].filter(Boolean).join(' · ');
    const meta = $('#source-meta');
    meta.replaceChildren(element('span', line));
    if (sample.url) meta.append(' ', sourceLink('Source', sample.url));
    if (navigate) $('#workspace').scrollIntoView({ block: 'start', behavior: 'smooth' });
    await build();
  } catch (error) {
    if (sampleId === current) status(buildStatus, error.message, true);
  }
}

function graphDownload() {
  if (!graph) return;
  const { words, edges, transitions, tokens, sentences, width, windowCount, text, tokenizer, sourceUnit } = graph;
  const payload = { words, edges, transitions, tokens, sentences, width, windowCount, text, tokenizer, sourceUnit };
  const blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = element('a');
  link.href = url;
  link.download = (sampleControl.value || 'text') + '-hypergraph.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function traceControl(words, observed = true) {
  const controls = element('div', undefined, 'trace-controls');
  const shown = element('span', undefined, 'trace-position');
  shown.setAttribute('role', 'status');
  const start = element('button', 'Start walk');
  const back = element('button', 'Back');
  const next = element('button', 'Next step');
  let step = words.length;
  for (const button of [start, back, next]) button.type = 'button';
  function render() {
    network.highlight(words.slice(0, step), observed);
    shown.textContent = `${step} of ${words.length}`;
    back.disabled = step <= 1;
    next.disabled = step >= words.length;
  }
  start.addEventListener('click', () => { step = 1; render(); });
  back.addEventListener('click', () => { step--; render(); });
  next.addEventListener('click', () => { step++; render(); });
  controls.append(start, back, next, shown);
  controls.hidden = words.length < 2;
  render();
  return controls;
}

function selectMatch(item, button, type) {
  for (const row of matches.querySelectorAll('button')) row.setAttribute('aria-pressed', String(row === button));
  if (type === 'syntax') {
    const root = element('ul', undefined, 'tree');
    const branch = node => {
      const item = element('li');
      item.append(element('code', node.label));
      if (!node.children.length) item.append(node.text || '');
      else {
        const children = element('ul');
        children.append(...node.children.map(branch));
        item.append(children);
      }
      return item;
    };
    root.append(branch(item.node));
    const source = graph.sentences[item.sentence];
    const sourceText = source ? graph.text.slice(source.start, source.end) : item.node.text;
    const words = graph.tokens.filter(token => token.start >= item.node.start && token.end <= item.node.end).map(token => token.word);
    evidence.replaceChildren(element('h3', 'Matched phrase'), element('blockquote', sourceText), root, traceControl(words));
    return;
  }
  const controls = traceControl(item.words, item.attested);
  if (!item.attested) {
    evidence.replaceChildren(element('h3', 'Recombined walk'),
      element('p', 'Each step occurs in the text. The full sequence is recombined.','muted'), controls);
    return;
  }
  evidence.replaceChildren(element('h3', 'Source examples'),
    ...item.evidence.map(row => {
      const quote = element('blockquote', row.text);
      if (row.locus && row.folio) {
        const marker = element('cite');
        marker.append(facsimileLink(row));
        quote.append(marker);
      }
      return quote;
    }), controls);
}

function renderResults(rows, type, summary) {
  status(queryStatus, summary);
  const choices = rows.map(item => {
    const li = element('li');
    const button = element('button');
    button.type = 'button';
    button.setAttribute('aria-pressed', 'false');
    const title = type === 'syntax' ? item.node.text : item.words.join(' → ');
    const tag = type === 'syntax' ? item.node.label + ' · ' + (item.quality || 'phrase')
      : item.attested ? number.format(item.count) + (item.count === 1 ? ' occurrence' : ' occurrences') : 'Recombined';
    button.append(element('strong', title), element('span', tag, 'muted'));
    button.addEventListener('click', () => selectMatch(item, button, type));
    li.append(button);
    return li;
  });
  matches.replaceChildren(...choices);
  if (rows.length) selectMatch(rows[0], choices[0].firstElementChild, type);
}

function find() {
  if (!graph?.words.length) return;
  clearResults();
  const current = queryId;
  const type = mode.value;
  try {
    if (type === 'syntax') {
      status(queryStatus, 'Reading syntax…');
      const first = !syntax;
      syntax ??= new Worker('./syntax-worker.mjs', { type: 'module' });
      syntax.onmessage = ({ data }) => {
        if (data.id !== queryId) return;
        if (data.error) status(queryStatus, data.error, true);
        else renderResults(data.results, type, `${quantity(data.total, 'match', 'matches')} · ${quantity(data.summary.structured, 'structured sentence')}`);
      };
      syntax.onerror = () => {
        if (current === queryId) status(queryStatus, 'The syntax worker could not load.', true);
      };
      syntax.postMessage({
        id: current,
        graph: first ? { text: graph.text, tokens: graph.tokens, sentences: graph.sentences } : undefined,
        pattern: $('#syntax-pattern').value, contains: $('#subtree').value.trim(), limit,
      });
    } else {
      const start = startWord.value.trim();
      const rows = type === 'cv' ? searchCV(graph, $('#cv-pattern').value, { mode: $('#cv-mode').value, start, limit })
        : walkGraph(graph, { start, length: Number($('#walk-length').value), limit });
      renderResults(rows, type, rows.length === limit ? `Showing first ${limit} matches` : quantity(rows.length, 'match', 'matches'));
    }
  } catch (error) {
    status(queryStatus, error.message, true);
  }
}

function updateMode() {
  $('#query-cv').hidden = mode.value !== 'cv';
  $('#query-walk').hidden = mode.value !== 'walk';
  $('#query-start').hidden = mode.value === 'syntax';
  $('#query-syntax').hidden = mode.value !== 'syntax';
  clearResults();
}

function mountPresets(panel, input, id, title) {
  const label = element('label', title);
  const select = element('select');
  label.htmlFor = select.id = id;
  panel.prepend(label, select);
  let current;
  select.addEventListener('change', () => {
    if (!select.value) return;
    input.value = select.value;
    if (!$('#search').disabled) find();
  });
  input.addEventListener('input', () => {
    if (input.value !== select.value) select.value = '';
  });
  return choices => {
    if (choices === current) return;
    current = choices;
    const selected = select.value;
    select.replaceChildren(new Option('Choose a preset', ''), ...choices.map(([pattern, example]) =>
      new Option(`${pattern} · ${example}`, pattern)));
    if (choices.some(([pattern]) => pattern === selected)) select.value = selected;
  };
}

const setCVPresets = mountPresets($('#query-cv'), $('#cv-pattern'), 'cv-preset', 'Letter presets');
setCVPresets(cvPresets.english);
mountPresets($('#query-syntax'), $('#syntax-pattern'), 'syntax-preset', 'Tree presets')(syntaxPresets);

function showCorpora(runs) {
  const rows = samples.map(sample => {
    const row = element('tr');
    const heading = element('td');
    const load = element('button', 'Load', 'secondary');
    load.type = 'button';
    load.setAttribute('aria-label', 'Load ' + sample.title);
    load.addEventListener('click', () => loadSample(sample.id, true));
    heading.append(load, corpusLink(sample));
    heading.append(element('small', sample.author + ' · ' + sample.category, 'muted'));
    const result = runs[sample.id];
    row.append(heading, ...['tokens', 'relations', 'windows', 'cvForms', 'syntaxMatches'].map(key =>
      corpusCountCell(sample, key, result?.[key] == null ? null : number.format(result[key]))));
    return row;
  });
  $('#corpus-rows').replaceChildren(...rows);
}

async function init() {
  try {
    const params = new URLSearchParams(location.search);
    const layout = params.get('layout');
    if ([...layoutControl.options].some(option => option.value === layout)) {
      layoutControl.value = layout;
      network.setLayout(layout);
    }
    const { samples: list } = await lookupJSON('./data/samples.json');
    samples = list;
    sampleControl.replaceChildren(new Option('Choose a corpus', ''),
      ...samples.map(sample => new Option(sample.title, sample.id)));
    showCorpora({});
    const runs = lookupJSON('./data/runs.json').then(showCorpora)
      .catch(error => status($('#corpus-status'), error.message, true));
    const requested = samples.find(sample => sample.id === params.get('sample'));
    const custom = params.get('sample') === 'workspace' && readPatternSource();
    if (!textInput.value.trim() && custom) {
      textInput.value = custom.text;
      formatControl.value = custom.tokenizer;
      updatePatternLink();
      await build();
    } else if (!textInput.value.trim() && samples.length) {
      await loadSample((requested || samples[0]).id);
      const requestedMode = params.get('mode');
      if (requested && sampleControl.value === requested.id && [...mode.options]
        .some(option => option.value === requestedMode && !option.disabled)) {
        mode.value = requestedMode;
        const pattern = params.get('pattern');
        if (pattern && requestedMode === 'cv') $('#cv-pattern').value = pattern;
        if (pattern && requestedMode === 'syntax') $('#syntax-pattern').value = pattern;
        updateMode();
        if (!$('#search').disabled) find();
      }
    }
    await runs;
  } catch (error) {
    status(buildStatus, error.message, true);
  }
}

$('#word-form').addEventListener('submit', event => { event.preventDefault(); focusWord($('#find-word').value); });
$('#clear-word').addEventListener('click', clearWord);
patternLink.addEventListener('click', event => {
  updatePatternLink();
  if (sampleControl.value || !textInput.value.trim()) return;
  try {
    sessionStorage.setItem(patternSourceKey, JSON.stringify({ text:textInput.value, tokenizer:formatControl.value }));
  } catch {
    event.preventDefault();
    try { sessionStorage.removeItem(patternSourceKey); } catch {}
    status(buildStatus, 'Could not open the workspace text in Pattern graphs.', true);
    $('#workspace').scrollIntoView();
  }
});
$('#graph-form').addEventListener('submit', event => { event.preventDefault(); build(); });
$('#query-form').addEventListener('submit', event => { event.preventDefault(); find(); });
mode.addEventListener('change', updateMode);
sampleControl.addEventListener('change', () => {
  updatePatternLink();
  if (sampleControl.value) loadSample(sampleControl.value);
});
formatControl.addEventListener('change', () => {
  sampleId++;
  sampleControl.value = '';
  sourceSegments = undefined;
  $('#source-meta').replaceChildren();
  updatePatternLink();
  if (textInput.value.trim()) build();
  else updateFormat();
});
textInput.addEventListener('input', () => {
  sampleId++;
  sourceSegments = undefined;
  sampleControl.value = '';
  $('#source-meta').replaceChildren();
  updatePatternLink();
});
$('#download').addEventListener('click', graphDownload);
layoutControl.addEventListener('change', () => {
  network.setLayout(layoutControl.value);
  updatePatternLink();
});
$('#zoom-in').addEventListener('click', () => network.zoom(1.4));
$('#zoom-out').addEventListener('click', () => network.zoom(1 / 1.4));
$('#zoom-fit').addEventListener('click', network.fit);
network.setLayout(layoutControl.value);
updatePatternLink();
init();
