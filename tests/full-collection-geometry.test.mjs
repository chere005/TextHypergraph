import assert from 'node:assert/strict';
import { createReadStream } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { Readable } from 'node:stream';
import test from 'node:test';
import { gzipSync } from 'node:zlib';
import { buildCollectionGeometry, readCollectionGeometry } from '../dist/full-collection-geometry.mjs';
import { buildCollectionBookGeometry, readCollectionBookWordCounts } from '../dist/full-collection-books.mjs';

const nodes = [['the', 51], ['deep', 12], ['river', 9], ['flowed', 7], ['sea', 5], ['été', 2]];
const relations = [
  [[0, 2], 9, []],
  [[2, 0], 4, []],
  [[2, 2], 2, []],
  [[1, 2, 1], 2, []],
  [[1, 2, 3, 4], 1, []],
  [[0, 1, 2, 3, 4], 1, []],
];

function archiveBody(rows = relations, headerSize = rows.length) {
  const header = { schema: 'text-hypergraph-collection/v1', nodes, totals: { relations: headerSize } };
  const text = [header, ...rows].map(row => JSON.stringify(row)).join('\r\n');
  const bytes = new TextEncoder().encode(text);
  // Exercise records and multibyte UTF-8 characters split across asynchronous reads.
  return new ReadableStream({
    start(controller) {
      for (let start = 0; start < bytes.length; start += 3) controller.enqueue(bytes.subarray(start, start + 3));
      controller.close();
    },
  });
}

function triples(positions) {
  const points = [];
  for (let offset = 0; offset < positions.length; offset += 3) {
    points.push([...positions.subarray(offset, offset + 3)]);
  }
  return points;
}

const bookTexts = ['the river river. the river. été.', 'the river flowed river.', 'river flowed river sea.'];
const documents = [
  { id: 'one', title: 'Book One · King James Bible', book: 'Book One', testament: 'Old Testament', file: 'bible/one.txt', tokens: 6, words: 3, relations: 2 },
  { id: 'two', title: 'Book Two · King James Bible', book: 'Book Two', testament: 'Old Testament', file: 'bible/two.txt', tokens: 4, words: 3, relations: 2 },
  { id: 'three', title: 'Book Three · King James Bible', book: 'Book Three', testament: 'New Testament', file: 'bible/three.txt', tokens: 4, words: 3, relations: 1 },
];
const bookRelations = [
  [[0, 2], 3, [[0, 2], [1, 1]]],
  [[2, 2], 1, [[0, 1]]],
  [[2, 3, 2], 2, [[1, 1], [2, 1]]],
];
const bookFixture = [{ schema: 'text-hypergraph-collection/v1', documents, nodes, totals: { relations: bookRelations.length } }, ...bookRelations]
  .map(row => JSON.stringify(row)).join('\n');

let bibleArchive;
const bibleFile = new URL('../dist/data/bible/hypergraph.jsonl.gz', import.meta.url);

function readBibleArchive() {
  return bibleArchive ??= readCollectionGeometry(
    Readable.toWeb(createReadStream(bibleFile)).pipeThrough(new DecompressionStream('gzip')),
  );
}

test('packed geometry preserves all ordered members, including repeated word positions', async () => {
  const archive = await readCollectionGeometry(archiveBody());
  const geometry = buildCollectionGeometry(archive);
  assert.deepEqual(geometry.nodes, nodes);
  assert.deepEqual([...geometry.arities], [2, 2, 2, 3, 4, 5]);
  assert.deepEqual([...geometry.indices], [
    6, 0, 6, 2, 7, 2, 7, 0, 8, 2, 8, 2,
    9, 1, 9, 2, 9, 1, 10, 1, 10, 2, 10, 3, 10, 4,
    11, 0, 11, 1, 11, 2, 11, 3, 11, 4,
  ]);
  assert.equal(geometry.edges, 6);
  assert.equal(geometry.incidences, 18);
  assert.equal(geometry.positions.length, 36);
  assert.ok(geometry.positions instanceof Float32Array);
  assert.ok(geometry.indices instanceof Uint32Array);
  assert.ok(geometry.arities instanceof Uint8Array);
  assert.notEqual(geometry.arities.buffer, archive.arities.buffer);
  assert.deepEqual([...archive.relationCounts], [9, 4, 2, 2, 1, 1]);
  assert.equal(geometry.frequencies.length, 12);
  assert.equal(geometry.frequencies[0], 255);
  assert(geometry.frequencies[0] > geometry.frequencies[1]);
  assert.deepEqual([...geometry.frequencies.slice(6)], [255, 161, 80, 80, 0, 0]);
});

test('all layout presets keep separate hubs, appropriate depth, and stable ordered indices', async () => {
  const archive = await readCollectionGeometry(archiveBody());
  const baseline = buildCollectionGeometry(archive);
  const layouts = ['force', 'rings', 'layers', 'grid'];
  const predefined = { spread: 0.55, depth: 0.65, pull: 0.45 };
  for (const layout of layouts) {
    const geometry = buildCollectionGeometry(archive, layout);
    const embedded = triples(geometry.positions);
    assert.deepEqual(geometry.indices, baseline.indices, layout);
    assert.deepEqual(geometry.arities, baseline.arities, layout);
    assert.deepEqual(buildCollectionGeometry(archive, layout, predefined).positions, geometry.positions, layout);
    assert.equal(new Set(embedded.map(point => point.join(','))).size, embedded.length, layout);
    assert.ok(geometry.positions.every(value => Number.isFinite(value) && Math.abs(value) <= 1), layout);
    assert.ok(embedded.some(([, , z]) => z !== 0), layout);

    const flat = triples(buildCollectionGeometry(archive, layout, { depth: 0 }).positions);
    assert.ok(flat.every(([, , z]) => z === 0), layout);
    assert.equal(new Set(flat.map(point => point.join(','))).size, flat.length, layout);
    assert.notDeepEqual(
      buildCollectionGeometry(archive, layout, { spread: 0 }).positions,
      buildCollectionGeometry(archive, layout, { spread: 1 }).positions,
      layout,
    );
    const weak = buildCollectionGeometry(archive, layout, { pull: 0 }).positions;
    const strong = buildCollectionGeometry(archive, layout, { pull: 1 }).positions;
    if (layout === 'force') assert.notDeepEqual(weak, strong, layout);
    else assert.deepEqual(weak, strong, layout);
  }
});

test('archive validation rejects an incomplete relation count and unknown word IDs', async () => {
  await assert.rejects(readCollectionGeometry(archiveBody(relations, 8)), /Incomplete/);
  await assert.rejects(readCollectionGeometry(archiveBody([[[0, 6], 1, []]])), /Unknown word vertex/);
  const mismatchedBookTotal = bookFixture.replace('[[0,2],3,', '[[0,2],4,');
  await assert.rejects(readCollectionGeometry(new Response(mismatchedBookTotal).body), /Book occurrence counts disagree/);
});

test('worker transfers all buffers and reuses its inflated archive across layouts', async () => {
  const original = { self: globalThis.self, fetch: globalThis.fetch };
  const outbox = [];
  const fetched = [];
  globalThis.self = { postMessage(message, transfers) { outbox.push(structuredClone(message, { transfer: transfers })); } };
  globalThis.fetch = async url => {
    fetched.push(url.pathname);
    if (url.pathname.endsWith('hypergraph.jsonl.gz')) return new Response(gzipSync(bookFixture));
    const book = documents.findIndex(document => url.pathname.endsWith(document.file));
    return new Response(bookTexts[book]);
  };
  try {
    await import('../dist/full-collection-worker.mjs');
    await Promise.all([
      self.onmessage({ data: { action: 'build', id: 1, layout: 'force' } }),
      self.onmessage({ data: { action: 'build', id: 2, layout: 'rings' } }),
    ]);
    await self.onmessage({ data: { action: 'build', id: 3, layout: 'grid' } });
    assert.equal(fetched.length, 1);
    assert.deepEqual(outbox.map(entry => [entry.action, entry.id]), [['geometry', 2], ['geometry', 3]]);
    assert.deepEqual(outbox[0].indices, outbox[1].indices);
    assert.deepEqual(outbox[0].arities, outbox[1].arities);
    assert.deepEqual(outbox[0].frequencies, outbox[1].frequencies);
    assert.notDeepEqual(outbox[0].positions, outbox[1].positions);
    await self.onmessage({ data: { action: 'build', id: 4, layout: 'layers', mode: 'books' } });
    await self.onmessage({ data: { action: 'build', id: 5, layout: 'grid', mode: 'books' } });
    assert.equal(fetched.length, 4);
    assert.deepEqual([...outbox[2].bridges], [9, 10, 12, 13]);
    assert.deepEqual(outbox[2].hubBooks, outbox[3].hubBooks);
    assert.deepEqual(outbox[2].relationCopies, outbox[3].relationCopies);
    assert.notDeepEqual(outbox[2].positions, outbox[3].positions);
  } finally {
    Object.assign(globalThis, original);
  }
});

test('book geometry uses exact local words, planar copies, and ordered bridges', async () => {
  const archive = await readCollectionGeometry(new Response(bookFixture).body);
  const counts = await readCollectionBookWordCounts(archive, document => bookTexts[documents.findIndex(entry => entry.id === document.id)]);
  const view = buildCollectionBookGeometry(archive, counts, 'grid', { depth: 0 });
  assert.equal(view.edges, 3);
  assert.equal(view.hubs, 5);
  assert.equal(view.incidences, 12);
  assert.equal(view.bridgeCount, 2);
  assert.deepEqual(view.nodes, [
    ['the', 2, 0, 0], ['river', 3, 0, 2], ['été', 1, 0, 5],
    ['the', 1, 1, 0], ['river', 2, 1, 2], ['flowed', 1, 1, 3],
    ['river', 2, 2, 2], ['flowed', 1, 2, 3], ['sea', 1, 2, 4],
  ]);
  assert.deepEqual([...view.arities], [2, 2, 2, 3, 3]);
  assert.deepEqual([...view.relationCopies], [0, 2, 3, 5]);
  assert.deepEqual([...view.hubBooks], [0, 1, 0, 1, 2]);
  assert.deepEqual([...archive.bookHubCounts], [2, 1, 1, 1, 1]);
  assert.deepEqual([...view.frequencies], [161, 255, 0, 0, 161, 0, 161, 0, 0, 255, 0, 0, 0, 0]);
  assert.deepEqual([...view.indices], [9, 0, 9, 1, 10, 3, 10, 4, 11, 1, 11, 1, 12, 4, 12, 5, 12, 4, 13, 6, 13, 7, 13, 6]);
  assert.deepEqual([...view.bridges], [9, 10, 12, 13]);
  assert.deepEqual(view.planes.map(({ title, group }) => [title, group]), [
    ['Book One', 'Old Testament'], ['Book Two', 'Old Testament'], ['Book Three', 'New Testament'],
  ]);
  const points = triples(view.positions);
  for (let index = 0; index < view.nodes.length; index++) assert.equal(points[index][2], view.planes[view.nodes[index][2]].z);
  for (let copy = 0; copy < view.hubs; copy++) assert.equal(points[view.nodes.length + copy][2], view.planes[view.hubBooks[copy]].z);
  assert.deepEqual(points[9].slice(0, 2), points[10].slice(0, 2));
  assert.deepEqual(points[12].slice(0, 2), points[13].slice(0, 2));
  assert.ok(view.planes[0].z < view.planes[1].z && view.planes[1].z < view.planes[2].z);
});

test('the complete KJV archive retains every relation, position, hub, and repeated member', async () => {
  const archive = await readBibleArchive();
  const geometry = buildCollectionGeometry(archive, 'force', { depth: 0 });
  assert.equal(geometry.nodes.length, 12772);
  assert.equal(geometry.edges, 1657590);
  assert.equal(geometry.incidences, 6531892);
  assert.deepEqual([...archive.arityCounts], [0, 0, 148595, 387231, 535811, 585953]);

  const { positions, indices, arities } = geometry;
  const placed = new Set();
  for (let vertex = 0; vertex < positions.length; vertex += 3) {
    const x = positions[vertex], y = positions[vertex + 1];
    if (!(Math.abs(x) <= 1 && Math.abs(y) <= 1 && positions[vertex + 2] === 0)) {
      assert.fail('Expected finite normalized XY coordinates in the flat view');
    }
    const key = Math.round((x + 1) * 2 ** 22) * 2 ** 24 + Math.round((y + 1) * 2 ** 22);
    placed.add(key);
  }
  assert.equal(placed.size, geometry.nodes.length + geometry.edges);

  let cursor = 0;
  let repeated = 0;
  for (let edge = 0; edge < arities.length; edge++) {
    const hub = geometry.nodes.length + edge;
    let sameMember = false;
    for (let slot = 0; slot < arities[edge]; slot++) {
      const index = cursor + slot;
      const word = indices[index * 2 + 1];
      if (indices[index * 2] !== hub || word !== archive.members[index]) {
        assert.fail('A relation or its ordered member changed during geometry construction');
      }
      for (let previous = 0; previous < slot; previous++) {
        if (indices[(cursor + previous) * 2 + 1] === word) sameMember = true;
      }
    }
    cursor += arities[edge];
    if (sameMember) repeated++;
  }
  assert.equal(cursor, geometry.incidences);
  assert.equal(repeated, 81959);
});

test('all 66 KJV planes preserve every book incidence and bridge', async () => {
  const archive = await readBibleArchive();
  const dataRoot = new URL('../dist/data/', import.meta.url);
  const counts = await readCollectionBookWordCounts(archive, document => readFile(new URL(document.file, dataRoot), 'utf8'));
  const view = buildCollectionBookGeometry(archive, counts, 'force');
  assert.equal(view.edges, 1657590);
  assert.equal(view.nodes.length, 78563);
  assert.equal(view.hubs, 2139131);
  assert.equal(view.incidences, 7923645);
  assert.equal(view.bridgeCount, 481541);
  assert.equal(view.planes.length, 66);
  assert.equal(view.planes[0].title, 'Genesis');
  assert.equal(view.planes[65].title, 'Revelation');
  assert.equal(view.nodes.reduce((sum, [, count]) => sum + count, 0), 789626);
  assert.ok(view.planes.every((plane, index) => index === 0 || plane.z > view.planes[index - 1].z));

  const linkedWords = new Uint8Array(view.nodes.length);
  const bookHubs = new Uint32Array(view.planes.length);
  let member = 0;
  let spoke = 0;
  let bridge = 0;
  let repeated = 0;
  for (let relation = 0; relation < view.edges; relation++) {
    const arity = archive.arities[relation];
    let hasRepeat = false;
    for (let slot = 1; slot < arity; slot++) {
      if (archive.members.indexOf(archive.members[member + slot], member) !== member + slot) hasRepeat = true;
    }
    const first = view.relationCopies[relation];
    for (let copy = first; copy < view.relationCopies[relation + 1]; copy++) {
      const hub = view.nodes.length + copy;
      const book = view.hubBooks[copy];
      bookHubs[book]++;
      if (view.arities[copy] !== arity || view.positions[hub * 3 + 2] !== view.planes[book].z) {
        assert.fail('A relation copy changed arity or left its book plane');
      }
      if (copy > first) {
        if (view.bridges[bridge++] !== hub - 1 || view.bridges[bridge++] !== hub) {
          assert.fail('A bridge did not connect two consecutive copies of the same relation');
        }
      }
      for (let slot = 0; slot < arity; slot++) {
        const sourceHub = view.indices[spoke++];
        const vertex = view.indices[spoke++];
        const [, , localBook, globalWord] = view.nodes[vertex];
        if (sourceHub !== hub || localBook !== book || globalWord !== archive.members[member + slot]) {
          assert.fail('An incidence went to the wrong local word or changed order');
        }
        linkedWords[vertex] = 1;
      }
      if (hasRepeat) repeated++;
    }
    member += arity;
  }
  assert.equal(spoke, view.incidences * 2);
  assert.equal(bridge, view.bridgeCount * 2);
  assert.equal(repeated, 97411);
  assert.equal(linkedWords.filter(value => !value).length, 25);
  assert.deepEqual([...bookHubs], archive.documents.map(document => document.relations));
});
