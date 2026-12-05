export function sourceLink(title, url) {
  const link = document.createElement('a');
  link.textContent = title;
  link.href = url;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  return link;
}

export function facsimileLink({ folio, locus, position }) {
  const args = { folio, locus };
  if (position) args.position = position;
  const label = position ? `${locus} · word ${position}` : locus;
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  const viewer = local ? 'http://127.0.0.1:8769' : '/voynich';
  return sourceLink(label, viewer + '/facsimiles?' + new URLSearchParams(args));
}

export const patternSourceKey = 'text-hypergraph-pattern-source';

export function readPatternSource() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(patternSourceKey));
    if (typeof saved?.text === 'string' && saved.text.trim()) {
      const tokenizer = ['eva', 'japanese'].includes(saved.tokenizer) ? saved.tokenizer : 'english';
      return { text:saved.text, tokenizer };
    }
  } catch { /* Bundled samples remain available without storage. */ }
  return null;
}

const corpusSections = {
  words: { anchor: 'vocabulary', label: 'distinct words' },
  relations: { query: { view: 'relations' }, anchor: 'sequences', label: 'ordered relations' },
  windows: { query: { view: 'windows' }, anchor: 'sequences', label: 'observed windows' },
  cvForms: { query: { view: 'cvc' }, anchor: 'vocabulary', label: 'CVC forms' },
  syntaxMatches: { query: { view: 'syntax', pattern: 'S(NP,VP)' }, anchor: 'grammar', label: 'S(NP,VP) matches' },
  syntaxTotal: { query: { view: 'syntax', tab: 'sentences' }, anchor: 'grammar', label: 'analyzed sentences' },
  syntaxStructured: { query: { view: 'syntax', tab: 'sentences', quality: 'structured' }, anchor: 'grammar', label: 'structured sentences' },
  syntaxPartial: { query: { view: 'syntax', tab: 'sentences', quality: 'partial' }, anchor: 'grammar', label: 'partially structured sentences' },
  syntaxFragment: { query: { view: 'syntax', tab: 'sentences', quality: 'fragment' }, anchor: 'grammar', label: 'sentence fragments' },
};

export function corpusLink(sample, metric, count) {
  const section = corpusSections[metric];
  const query = new URLSearchParams({ sample: sample.id, ...section?.query });
  const link = document.createElement('a');
  link.textContent = count ?? sample.title;
  link.href = './corpus.html?' + query + (section ? '#' + section.anchor : '');
  if (count !== undefined) link.setAttribute('aria-label', `${count} ${section.label} in ${sample.title}`);
  return link;
}

export function corpusCountCell(sample, metric, count) {
  const cell = document.createElement('td');
  if (count == null) {
    cell.textContent = '—';
    cell.dataset.missing = '';
    cell.setAttribute('aria-label', 'Unavailable');
  } else if (corpusSections[metric]) cell.append(corpusLink(sample, metric, count));
  else cell.textContent = count;
  return cell;
}
