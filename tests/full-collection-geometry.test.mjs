import assert from 'node:assert/strict';
import { createReadStream } from 'node:fs';
import { Readable } from 'node:stream';
import test from 'node:test';
import { gzipSync } from 'node:zlib';
import { buildCollectionGeometry, readCollectionGeometry } from '../dist/full-collection-geometry.mjs';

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
});

test('worker transfers all buffers and reuses its inflated archive across layouts', async () => {
  const original = { self: globalThis.self, fetch: globalThis.fetch };
  const outbox = [];
  let fetched = 0;
  const source = [{ schema: 'text-hypergraph-collection/v1', nodes, totals: { relations: relations.length } }, ...relations]
    .map(row => JSON.stringify(row)).join('\n');
  globalThis.self = { postMessage(message, transfers) { outbox.push(structuredClone(message, { transfer: transfers })); } };
  globalThis.fetch = async () => {
    fetched++;
    return new Response(gzipSync(source));
  };
  try {
    await import('../dist/full-collection-worker.mjs');
    await Promise.all([
      self.onmessage({ data: { action: 'build', id: 1, layout: 'force' } }),
      self.onmessage({ data: { action: 'build', id: 2, layout: 'rings' } }),
    ]);
    await self.onmessage({ data: { action: 'build', id: 3, layout: 'grid' } });
    assert.equal(fetched, 1);
    assert.deepEqual(outbox.map(entry => [entry.action, entry.id]), [['geometry', 2], ['geometry', 3]]);
    assert.deepEqual(outbox[0].indices, outbox[1].indices);
    assert.deepEqual(outbox[0].arities, outbox[1].arities);
    assert.notDeepEqual(outbox[0].positions, outbox[1].positions);
  } finally {
    Object.assign(globalThis, original);
  }
});

test('the complete KJV archive retains every relation, position, hub, and repeated member', async () => {
  const file = new URL('../dist/data/bible/hypergraph.jsonl.gz', import.meta.url);
  const archive = await readCollectionGeometry(
    Readable.toWeb(createReadStream(file)).pipeThrough(new DecompressionStream('gzip')),
  );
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
