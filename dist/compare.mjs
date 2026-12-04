const $ = selector => document.querySelector(selector);
const integer = new Intl.NumberFormat('en-US');
const decimal = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1, minimumFractionDigits: 1 });
const compact = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1, notation: 'compact' });
const order = new Intl.Collator('en-US');
const metrics = {
  tokens: {
    label: 'Tokens', detail: 'All word occurrences in the corpus.',
  },
  sentences: {
    label: 'Source units', detail: 'English sentences or uninterrupted readable EVA segments.',
    rate: ['tokens', 1000, 'Per 1,000 tokens'],
  },
  words: {
    label: 'Distinct words', detail: 'Unique spellings in the sample. The ratio varies with corpus length.',
    rate: ['tokens', 1000, 'Per 1,000 tokens'],
  },
  relations: {
    label: 'Ordered relations', detail: 'Different word sequences across all windows of two to five words.',
    rate: ['windows', 1000, 'Per 1,000 windows'],
  },
  windows: {
    label: 'Observed windows', detail: 'All occurrences of word sequences of two to five words.',
    rate: ['tokens', 1000, 'Per 1,000 tokens'],
  },
  cvForms: {
    label: 'CVC word forms', detail: 'Unique spellings matching consonant–vowel–consonant. EVA uses transliteration letters.',
    rate: ['words', 1000, 'Per 1,000 distinct words'],
  },
  syntaxMatches: {
    label: 'S(NP,VP) matches', detail: 'Exact sentence–noun phrase–verb phrase matches. A sentence can contain several matches.',
    rate: ['syntaxTotal', 100, 'Per 100 analyzed sentences'], syntax: true,
  },
  syntaxTotal: {
    label: 'Analyzed sentences', detail: 'English sentences analyzed by the phrase parser.', syntax: true,
  },
  syntaxStructured: {
    label: 'Structured sentences', detail: 'English sentences that fit the phrase rules without a fallback.',
    rate: ['syntaxTotal', 100, 'Percent of analyzed sentences'], syntax: true, percent: true,
  },
  syntaxPartial: {
    label: 'Partially structured sentences', detail: 'English analyses with fallback, unknown tokens, or unresolved structure.',
    rate: ['syntaxTotal', 100, 'Percent of analyzed sentences'], syntax: true, percent: true,
  },
  syntaxFragment: {
    label: 'Sentence fragments', detail: 'English source units without a clause parse.',
    rate: ['syntaxTotal', 100, 'Percent of analyzed sentences'], syntax: true, percent: true,
  },
  syntaxUnknown: {
    label: 'Unknown tokens', detail: 'Words the English parser leaves unclassified.',
    rate: ['tokens', 1000, 'Per 1,000 tokens'], syntax: true,
  },
};
const coverageKeys = { syntaxTotal: 'total', syntaxStructured: 'structured', syntaxPartial: 'partial',
  syntaxFragment: 'fragment', syntaxUnknown: 'unknown' };
const primaryColumns = ['tokens', 'sentences', 'words', 'relations', 'windows', 'cvForms', 'syntaxMatches'];
const controls = {
  metric: $('#compare-metric'), scale: $('#compare-scale'), sort: $('#compare-sort'),
  format: $('#compare-format'), filter: $('#compare-filter'), baseline: $('#compare-baseline'),
};
const status = $('#compare-status');
let corpora = [];

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function corpusLink(sample) {
  const link = element('a', sample.title);
  link.href = './corpus.html?' + new URLSearchParams({ sample: sample.id });
  return link;
}

function readMetric(sample, key) {
  const value = coverageKeys[key] ? sample.run?.syntaxCoverage?.[coverageKeys[key]] : sample.run?.[key];
  return Number.isFinite(value) ? value : null;
}

function metricValue(sample, key, rate) {
  const value = readMetric(sample, key);
  if (!rate || value === null) return value;
  const total = readMetric(sample, rate[0]);
  return total ? value / total * rate[1] : null;
}

function axisMaximum(values) {
  const max = Math.max(1, ...values);
  const magnitude = 10 ** Math.floor(Math.log10(max / 4));
  const step = [1, 1.25, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]
    .map(value => value * magnitude).find(value => value * 4 >= max);
  return step * 4;
}

function displayed(value, rate, percent) {
  return rate ? decimal.format(value) + (percent ? '%' : '') : integer.format(value);
}

function compareBar({ sample, value }, key, rate, maximum, reference) {
  const row = element('li', undefined, 'compare-row');
  row.dataset.format = sample.format;
  const name = element('div', undefined, 'compare-corpus');
  name.append(corpusLink(sample), element('span', sample.format === 'eva' ? 'Voynich EVA' : sample.category));
  const track = element('div', undefined, 'compare-track');
  track.setAttribute('aria-hidden', 'true');
  const bar = element('span', undefined, 'compare-bar');
  bar.style.setProperty('--bar-size', 100 * value / maximum + '%');
  track.append(bar);
  if (reference !== null) {
    const marker = element('span', undefined, 'compare-marker');
    marker.style.setProperty('--reference-position', 100 * reference / maximum + '%');
    track.append(marker);
  }
  const score = element('div', displayed(value, rate, metrics[key].percent), 'compare-value');
  score.title = rate ? rate[2] : 'Raw count';
  if (rate) score.append(element('small', integer.format(readMetric(sample, key)) + ' raw'));
  row.append(name, track, score);
  return row;
}

function tableRow(sample, columns) {
  const row = document.createElement('tr');
  const name = document.createElement('th');
  name.scope = 'row';
  name.append(corpusLink(sample));
  row.append(name);
  for (const key of columns) {
    const value = readMetric(sample, key);
    const cell = element('td', value === null ? '—' : integer.format(value));
    if (value === null) {
      cell.dataset.missing = '';
      cell.setAttribute('aria-label', 'Unavailable');
    }
    row.append(cell);
  }
  return row;
}

function render() {
  const key = controls.metric.value;
  const metric = metrics[key];
  const normalized = controls.scale.options[1];
  normalized.disabled = !metric.rate;
  normalized.text = metric.rate?.[2] || 'Normalized';
  if (!metric.rate) controls.scale.value = 'raw';
  const rate = controls.scale.value === 'normalized' ? metric.rate : null;
  const search = controls.filter.value.trim().toLowerCase();
  const visible = corpora.filter(sample => (controls.format.value === 'all' || controls.format.value === sample.format) &&
    [sample.title, sample.author, sample.category, sample.id].join(' ').toLowerCase().includes(search));
  for (const option of [...controls.baseline.options].slice(1)) {
    const sample = corpora.find(corpus => corpus.id === option.value);
    option.disabled = metricValue(sample, key, rate) === null;
  }
  if (controls.baseline.selectedOptions[0]?.disabled) controls.baseline.value = '';
  const baseline = corpora.find(sample => sample.id === controls.baseline.value);
  const reference = baseline ? metricValue(baseline, key, rate) : null;
  const rows = visible.map(sample => ({ sample, value: metricValue(sample, key, rate) }));
  const sort = controls.sort.value;
  rows.sort((a, b) => {
    if (sort !== 'alpha' && (a.value !== null || b.value !== null)) {
      if (a.value === null) return 1;
      if (b.value === null) return -1;
      if (a.value !== b.value) return sort === 'asc' ? a.value - b.value : b.value - a.value;
    }
    return order.compare(a.sample.title, b.sample.title);
  });
  const scored = rows.filter(row => row.value !== null);
  const maximum = axisMaximum(scored.map(row => row.value).concat(reference ?? 0));
  const details = [metric.detail];
  if (rate) details.push(rate[2] + '.');
  if (metric.syntax) details.push('English-only metric.');
  $('#explorer-title').textContent = metric.label;
  $('#metric-definition').textContent = details.join(' ');
  const referenceNote = $('#compare-reference');
  referenceNote.hidden = reference === null;
  referenceNote.textContent = reference === null ? '' : `Reference: ${baseline.title} · ${displayed(reference, rate, metric.percent)}`;
  status.textContent = !rows.length ? 'No corpora match these filters.' : !scored.length ? 'This metric is unavailable for the selected corpora.'
    : `${integer.format(scored.length)} of ${integer.format(rows.length)} ${rows.length === 1 ? 'corpus' : 'corpora'} shown`;
  const axis = $('#compare-axis');
  axis.hidden = !scored.length;
  const ticks = element('div', undefined, 'compare-ticks');
  for (let i = 0; i <= 4; i++) ticks.append(element('span', compact.format(i * maximum / 4)));
  axis.replaceChildren(ticks);
  $('#compare-bars').replaceChildren(...scored.map(row => compareBar(row, key, rate, maximum, reference)));
  $('#compare-raw').replaceChildren(...rows.map(({ sample }) => tableRow(sample, primaryColumns)));
  $('#compare-coverage').replaceChildren(...rows.map(({ sample }) => tableRow(sample, Object.keys(coverageKeys))));
}

async function read(path) {
  const response = await fetch(path);
  if (!response.ok) throw new Error('Saved corpus runs could not load.');
  return response.json();
}

async function init() {
  try {
    const [{ samples }, runs] = await Promise.all([read('./data/samples.json'), read('./data/runs.json')]);
    corpora = samples.map(sample => ({ ...sample, format: sample.tokenizer === 'eva' ? 'eva' : 'english', run: runs[sample.id] }));
    controls.metric.replaceChildren(...Object.entries(metrics).map(([key, item]) => new Option(item.label, key)));
    controls.metric.value = 'relations';
    controls.baseline.append(...corpora.map(sample => new Option(sample.title, sample.id)));
    for (const control of Object.values(controls)) control.addEventListener(control === controls.filter ? 'input' : 'change', render);
    render();
    $('#compare-controls').hidden = false;
    $('#compare-counts').hidden = false;
  } catch (error) {
    status.textContent = 'Saved corpus runs could not load.';
  }
}

init();
