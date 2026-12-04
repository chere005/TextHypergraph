const search = document.getElementById('bible-search');
const testament = document.getElementById('bible-testament');
const status = document.getElementById('bible-status');
const books = document.getElementById('bible-books');
const count = new Intl.NumberFormat();

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function action(label, page, sample, fragment = '') {
  const link = element('a', label);
  link.href = `${page}?${new URLSearchParams({ sample: sample.id })}${fragment}`;
  link.setAttribute('aria-label', `${label} for ${sample.book}`);
  return link;
}

function bookCard(sample) {
  const item = element('li', '', 'bible-book');
  const chapterLabel = sample.chapters === 1 ? 'chapter' : 'chapters';
  const measures = `${count.format(sample.chapters)} ${chapterLabel} · ${count.format(sample.verses)} verses`;
  const links = element('div');
  links.append(action('Workspace', './', sample, '#workspace'), action('Patterns', './patterns.html', sample), action('Corpus', './corpus.html', sample));
  item.append(element('h4', sample.book), element('p', measures, 'muted'), links);
  return item;
}

function render(samples) {
  const query = search.value.trim().toLowerCase();
  const sections = new Map();
  let matches = 0;
  for (const sample of samples) {
    if (testament.value && sample.testament !== testament.value) continue;
    if (!sample.book.toLowerCase().includes(query) && !sample.sourceTitle.toLowerCase().includes(query)) continue;
    if (!sections.has(sample.testament)) sections.set(sample.testament, element('ul', '', 'bible-list'));
    sections.get(sample.testament).append(bookCard(sample));
    matches++;
  }
  const fragment = document.createDocumentFragment();
  for (const [name, list] of sections) {
    const section = element('div', '', 'bible-section');
    section.append(element('h3', name), list);
    fragment.append(section);
  }
  books.replaceChildren(fragment);
  status.textContent = matches ? `${matches} of ${samples.length} books` : 'No books match.';
}

async function init() {
  try {
    const response = await fetch('./data/bible.json');
    if (!response.ok) throw new Error('Could not load the book list.');
    const { samples } = await response.json();
    const refresh = () => render(samples);
    search.addEventListener('input', refresh);
    testament.addEventListener('change', refresh);
    refresh();
  } catch {
    status.textContent = 'Could not load the book list.';
    status.dataset.error = 'true';
  }
}

init();
