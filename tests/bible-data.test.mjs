import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const data = new URL('../dist/data/', import.meta.url);

test('every KJV book preserves the original words, verse order, and chapter breaks', async () => {
  const manifest = JSON.parse(await readFile(new URL('bible.json', data), 'utf8'));
  const archive = await readFile(new URL(manifest.download, data));
  assert.equal(createHash('sha256').update(archive).digest('hex'), manifest.sha256);
  const normalized = archive.toString('utf8').replace(/\r\n?/g, '\n');
  const body = normalized.slice(normalized.indexOf('\n1:1 '), normalized.indexOf('\n*** END OF THE PROJECT GUTENBERG EBOOK'));
  const references = [...body.matchAll(/(?<!\S)(\d+):(\d+)\s+/g)];
  const starts = references.flatMap((reference, index) => reference[1] === '1' && reference[2] === '1' ? [index] : []);
  assert.equal(references.length, 31102);
  assert.equal(starts.length, 66);
  assert.equal(manifest.samples.length, 66);
  assert.equal(new Set(manifest.samples.map(book => book.id)).size, 66);
  assert.equal(manifest.samples.filter(book => book.testament === 'Old Testament').length, 39);
  assert.equal(manifest.samples.filter(book => book.testament === 'New Testament').length, 27);

  let chapters = 0;
  for (const [index, book] of manifest.samples.entries()) {
    const first = starts[index];
    const end = starts[index + 1] ?? references.length;
    const expected = [];
    for (let n = first; n < end; n++) {
      const reference = references[n];
      if (n > first && reference[2] === '1') expected.push('');
      const next = references[n + 1]?.index ?? body.length;
      const verse = body.slice(reference.index + reference[0].length, next);
      // A full book break is followed by the next book title or testament heading.
      const text = n === end - 1 ? verse.replace(/\n{3,}[\s\S]*$/, '') : verse;
      expected.push(text.trim().replace(/\s+/g, ' '));
    }
    assert.equal(book.verses, end - first, book.title);
    assert.equal(book.chapters, Number(references[end - 1][1]), book.title);
    assert.equal(await readFile(new URL(book.file, data), 'utf8'), expected.join('\n') + '\n', book.title);
    chapters += book.chapters;
  }
  assert.equal(chapters, 1189);
  assert.equal(manifest.chapters, chapters);
  assert.equal(manifest.verses, references.length);
});
