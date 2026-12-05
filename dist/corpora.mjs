export function corpusDataPath(file) {
  return './data/' + file.split('/').map(encodeURIComponent).join('/');
}

async function readManifest(name) {
  const response = await fetch('./data/' + name + '.json');
  if (!response.ok) throw new Error('Could not load the corpus catalog.');
  return response.json();
}

export async function readCorpusCatalog() {
  const [{ samples:featured }, bible, japanese] = await Promise.all([
    readManifest('samples'),
    readManifest('bible').catch(() => null),
    readManifest('japanese').catch(() => null),
  ]);
  return { featured, bible, japanese, samples:[...featured, ...(japanese?.samples ?? []), ...(bible?.samples ?? [])] };
}

export function fillCorpusPicker(select, { featured, bible, japanese }, first = []) {
  const option = sample => new Option(sample.title, sample.id);
  select.replaceChildren(...first, ...featured.map(option));
  for (const [name, collection] of [['Japanese literature', japanese], ['King James Bible', bible]]) {
    if (!collection?.samples?.length) continue;
    const books = document.createElement('optgroup');
    books.label = name;
    for (const sample of collection.samples) books.append(new Option(sample.book ?? sample.title, sample.id));
    select.append(books);
  }
}
