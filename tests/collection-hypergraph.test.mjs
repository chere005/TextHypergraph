import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { gunzipSync } from 'node:zlib';
import { buildCollectionHypergraph } from '../tools/build-collection-hypergraph.mjs';
import { indexCollectionArchive } from '../dist/collection-archive.mjs';
import { createCollectionIndex } from '../dist/collection-hypergraph.mjs';

test('uploaded collections page through every relation in order with exact counts and evidence', () => {
  const index = createCollectionIndex();
  index.addDocument({ id:'a', text:'One two three. One two.' });
  index.addDocument({ id:'b', text:'Two three four.' });
  const first = index.browse(0, 3);
  assert.deepEqual(first.relations.map(row => row.pattern), ['one two', 'one two three', 'two three']);
  assert.equal(first.total, 5);
  assert.deepEqual(first.relations[0].counts, [[0, 2]]);
  assert.deepEqual(first.relations[2].counts, [[0, 1], [1, 1]]);
  assert.deepEqual(first.relations[2].examples.map(example => [example.documentId, example.start]), [['a', 4], ['b', 0]]);
  assert.deepEqual(index.browse(3, 3).relations.map(row => row.pattern), ['two three four', 'three four']);
  assert.deepEqual(index.browse(99, 3).relations.map(row => row.pattern), ['three four']);
  index.addDocument({ id:'c', text:'Blue sky.' });
  assert.equal(index.browse(5, 1).relations[0].pattern, 'blue sky');
});

test('the archive preserves every ordered window and its individual document counts', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'text-collection-'));
  const manifest = join(directory, 'samples.json');
  const prefix = join(directory, 'output');
  const sentences = [
    [['one', 'two', 'three', 'four', 'five'], ['two', 'one']],
    [['one', 'two', 'three', 'four', 'five', 'one']],
    [['one', 'one', 'one'], ['two', 'one']],
  ];
  const texts = sentences.map(document => document.map(words => words.join(' ') + '.').join(' '));
  try {
    const samples = texts.map((_, index) => ({ id: `book-${index}`, title: `Book ${index}`, file: `book-${index}.txt` }));
    await writeFile(manifest, JSON.stringify({ title: 'Test collection', samples }));
    await Promise.all(samples.map((sample, index) => writeFile(join(directory, sample.file), texts[index])));
    const metadata = await buildCollectionHypergraph(manifest, prefix);
    const contents = gunzipSync(await readFile(`${prefix}.jsonl.gz`)).toString('utf8');
    const [header, ...rows] = contents.trimEnd().split('\n').map(line => JSON.parse(line));
    const archive = indexCollectionArchive(contents);
    assert.deepEqual(archive.page(rows.length - 1, 42), {
      offset:rows.length - 1, total:rows.length,
      relations:rows.slice(-1).map(([ids, count, counts]) => {
        const members = ids.map(id => header.nodes[id][0]);
        return { pattern:members.join(' '), members, count, counts, documents:counts.length, examples:[] };
      }),
    });
    assert.deepEqual(archive.page(rows.length, 42).relations, []);
    assert.throws(() => indexCollectionArchive(contents.slice(0, -1)), /incomplete/);

    const expected = new Map();
    const words = new Map();
    for (const [index, document] of sentences.entries()) {
      for (const sentence of document) {
        for (const word of sentence) words.set(word, (words.get(word) ?? 0) + 1);
        for (let start = 0; start < sentence.length; start++) {
          for (let length = 2; length <= 5 && start + length <= sentence.length; length++) {
            const pattern = sentence.slice(start, start + length).join(' ');
            if (!expected.has(pattern)) expected.set(pattern, new Map());
            const counts = expected.get(pattern);
            counts.set(index, (counts.get(index) ?? 0) + 1);
          }
        }
      }
    }

    assert.equal(header.documents.length, 3);
    assert.equal(rows.length, expected.size);
    assert.equal(metadata.totals.relations, expected.size);
    assert.deepEqual(new Map(header.nodes), words);
    assert.deepEqual(header.totals, metadata.totals);
    let windows = 0;
    for (const [members, count, pairs] of rows) {
      const pattern = members.map(id => header.nodes[id][0]).join(' ');
      const documentCounts = expected.get(pattern);
      assert.ok(documentCounts, pattern);
      assert.deepEqual(pairs, [...documentCounts]);
      assert.equal(count, [...documentCounts.values()].reduce((total, value) => total + value, 0));
      windows += count;
      expected.delete(pattern);
    }
    assert.equal(expected.size, 0);
    assert.equal(metadata.totals.windows, windows);
    for (const relation of metadata.relations) {
      for (const example of relation.examples) {
        assert.equal(example.text, relation.pattern);
        assert.equal(texts[example.document].slice(example.start, example.end), example.text);
      }
    }
    assert.ok(metadata.relations.some(relation => relation.pattern === 'one two three four five' && relation.count === 2));
    assert.ok(metadata.relations.every(relation => relation.pattern !== 'five two'));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
