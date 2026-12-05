import { packGraphFrequencies } from './occurrence-size.mjs';

const maxArity = 5;
const extent = 1000;
const goldenAngle = Math.PI * (3 - Math.sqrt(5));
const defaults = { spread: 0.55, depth: 0.65, pull: 0.45 };

function setting(settings, key) {
  const value = settings?.[key];
  return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : defaults[key];
}

function allocateArchive(header) {
  const { nodes, totals } = header ?? {};
  const documents = header?.documents ?? [];
  const edges = totals?.relations;
  if (header?.schema !== 'text-hypergraph-collection/v1'
      || !Array.isArray(nodes) || !nodes.length || !Number.isSafeInteger(edges) || edges < 0
      || nodes.length + edges > 2 ** 32
      || !nodes.every(entry => Array.isArray(entry) && typeof entry[0] === 'string'
        && Number.isSafeInteger(entry[1]) && entry[1] > 0)) {
    throw new Error('Invalid collection archive header.');
  }
  if (!Array.isArray(documents) || documents.length > 256
      || !documents.every(document => Number.isSafeInteger(document?.relations) && document.relations >= 0)) {
    throw new Error('Invalid book metadata in collection archive header.');
  }
  const copies = documents.reduce((sum, document) => sum + document.relations, 0);
  const WordId = nodes.length <= 2 ** 16 ? Uint16Array : Uint32Array;
  return {
    nodes,
    edges,
    documents,
    relationCopies: new Uint32Array(documents.length ? edges + 1 : 0),
    relationCounts: new Uint32Array(edges),
    hubBooks: new Uint8Array(copies),
    bookHubCounts: new Uint32Array(copies),
    bookSpokes: 0,
    members: new WordId(edges * maxArity),
    arities: new Uint8Array(edges),
    arityCounts: new Uint32Array(maxArity + 1),
    partners: Uint32Array.from(nodes, (_, index) => index),
  };
}

export async function readCollectionGeometry(body) {
  const reader = body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let archive, affinity, normalizers, perBookRelations;
  let relation = 0;
  let member = 0;
  let copy = 0;

  function line(record) {
    if (!record.trim()) return;
    const row = JSON.parse(record);
    if (!archive) {
      archive = allocateArchive(row);
      affinity = new Float64Array(archive.nodes.length);
      normalizers = Float64Array.from(archive.nodes, ([, count]) => 1 / count ** 0.7);
      perBookRelations = new Uint32Array(archive.documents.length);
      return;
    }
    if (!Array.isArray(row)) throw new Error('Invalid relation in collection archive.');
    const [ids, count, books] = row;
    if (!Array.isArray(ids) || ids.length < 2 || ids.length > maxArity
        || relation >= archive.edges || !Number.isSafeInteger(count) || count < 1 || count > 0xffffffff) {
      throw new Error('Invalid relation in collection archive.');
    }
    archive.relationCounts[relation] = count;
    archive.arities[relation++] = ids.length;
    archive.arityCounts[ids.length]++;
    for (const id of ids) {
      if (!Number.isInteger(id) || id < 0 || id >= archive.nodes.length) {
        throw new Error('Unknown word vertex in collection archive.');
      }
      archive.members[member++] = id;
    }
    if (ids.length === 2 && ids[0] !== ids[1]) {
      const [left, right] = ids;
      const towardRight = count * normalizers[right];
      const towardLeft = count * normalizers[left];
      if (towardRight > affinity[left]) {
        affinity[left] = towardRight;
        archive.partners[left] = right;
      }
      if (towardLeft > affinity[right]) {
        affinity[right] = towardLeft;
        archive.partners[right] = left;
      }
    }
    if (archive.documents.length) {
      if (!Array.isArray(books) || !books.length || copy + books.length > archive.hubBooks.length) {
        throw new Error('Invalid relation book membership in collection archive.');
      }
      let previous = -1;
      let occurrences = 0;
      for (const entry of books) {
        const book = entry?.[0];
        const bookCount = entry?.[1];
        if (!Number.isInteger(book) || book <= previous || book >= archive.documents.length
            || !Number.isSafeInteger(bookCount) || bookCount < 1 || bookCount > count) {
          throw new Error('Invalid relation book entry in collection archive.');
        }
        archive.bookHubCounts[copy] = bookCount;
        archive.hubBooks[copy++] = book;
        perBookRelations[book]++;
        previous = book;
        occurrences += bookCount;
      }
      if (occurrences !== count) throw new Error('Book occurrence counts disagree with the relation total.');
      archive.relationCopies[relation] = copy;
      archive.bookSpokes += books.length * ids.length;
    }
  }

  let pending = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const content = pending + decoder.decode(value, { stream: true });
      let start = 0;
      for (let end = content.indexOf('\n'); end >= 0; end = content.indexOf('\n', start)) {
        line(content.slice(start, end));
        start = end + 1;
      }
      pending = content.slice(start);
    }
    line(pending + decoder.decode());
    if (!archive || relation !== archive.edges) {
      throw new Error('Incomplete collection archive.');
    }
    if (archive.documents.some(({ relations }, book) => relations !== perBookRelations[book])) {
      throw new Error('Incomplete book membership in collection archive.');
    }
    archive.members = archive.members.subarray(0, member);
    return archive;
  } catch (error) {
    await reader.cancel(error).catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
}

function hashUnit(value) {
  value = Math.imul(value ^ (value >>> 16), 0x45d9f3b);
  value = Math.imul(value ^ (value >>> 16), 0x45d9f3b);
  return ((value ^ (value >>> 16)) >>> 0) / 2 ** 32;
}

function setPoint(positions, index, x, y, z) {
  const cursor = index * 3;
  positions[cursor] = x;
  positions[cursor + 1] = y;
  positions[cursor + 2] = z;
}

function rankShell(index, count, radius, depth) {
  const phase = index * goldenAngle;
  const height = 2 * (index + 0.5) / count - 1;
  const flat = Math.sqrt(1 - height * height * depth);
  return [radius * flat * Math.cos(phase), radius * flat * Math.sin(phase), radius * height * depth];
}

function find(partition, index) {
  while (partition[index] !== index) {
    partition[index] = partition[partition[index]];
    index = partition[index];
  }
  return index;
}

function clusterWords(positions, partners, spread, depth) {
  const groups = 32;
  const partition = Uint32Array.from(partners, (_, index) => index);
  for (let index = 0; index < partners.length; index++) {
    const left = find(partition, index);
    const right = find(partition, partners[index]);
    partition[Math.max(left, right)] = Math.min(left, right);
  }
  const counts = new Uint32Array(groups);
  const ordinals = new Uint32Array(groups);
  const membership = Uint8Array.from(partners, (_, index) => {
    const group = Math.floor(hashUnit(find(partition, index) + 1) * groups);
    counts[group]++;
    return group;
  });
  const centers = Array.from({ length: groups }, (_, index) => rankShell(index, groups,
    (315 + 235 * spread) * (0.42 + 0.58 * Math.sqrt((index + 1) / groups)), depth));
  for (let index = 0; index < membership.length; index++) {
    const group = membership[index];
    const ordinal = ordinals[group]++;
    const phase = ordinal * goldenAngle;
    const radius = (85 + 85 * spread) * Math.sqrt((ordinal + 0.5) / counts[group]);
    const [x, y, z] = centers[group];
    setPoint(positions, index, x + radius * Math.cos(phase), y + radius * Math.sin(phase),
      z + (2 * hashUnit(index + 15) - 1) * radius * depth);
  }
}

function placeWords(positions, archive, layout, spread, depth) {
  const { nodes, partners } = archive;
  if (layout === 'force') {
    clusterWords(positions, partners, spread, depth);
    return;
  }
  for (let index = 0; index < nodes.length; index++) {
    if (layout === 'rings') {
      const radius = 120 + (145 + 65 * spread) * Math.sqrt((index + 0.5) / nodes.length);
      setPoint(positions, index, ...rankShell(index, nodes.length, radius, depth));
    } else {
      const x = (2 * hashUnit(index + 7) - 1) * (430 + 270 * spread);
      const y = (-550 + (2 * hashUnit(index * 3 + 9) - 1) * 85) * (0.65 + 0.35 * spread);
      setPoint(positions, index, x, y, -depth * (410 + 230 * spread));
    }
  }
}

function placeHubs(positions, archive, layout, spread, depth, pull) {
  const { nodes, members, arities, arityCounts } = archive;
  const ordinals = new Uint32Array(maxArity + 1);
  let offset = 0;
  for (let edge = 0; edge < arities.length; edge++) {
    const arity = arities[edge];
    let x = 0, y = 0, z = 0;
    let strongest = members[offset];
    for (let member = offset; member < offset + arity; member++) {
      const id = members[member];
      const vertex = id * 3;
      x += positions[vertex];
      y += positions[vertex + 1];
      z += positions[vertex + 2];
      if (nodes[id][1] < nodes[strongest][1]) strongest = id;
    }
    offset += arity;
    x /= arity;
    y /= arity;
    z /= arity;

    if (layout === 'force') {
      const anchor = strongest * 3;
      const weight = 0.28 + 0.64 * pull;
      const jitter = (18 + 90 * spread) * (1 - 0.5 * pull);
      x = x * weight + positions[anchor] * (1 - weight) + (2 * hashUnit(edge * 3 + 1) - 1) * jitter;
      y = y * weight + positions[anchor + 1] * (1 - weight) + (2 * hashUnit(edge * 3 + 2) - 1) * jitter;
      z = z * weight + positions[anchor + 2] * (1 - weight) + (2 * hashUnit(edge * 3 + 3) - 1) * jitter * depth;
    } else if (layout === 'rings') {
      const radius = 370 + (arity - 2) * (104 + 43 * spread) + (2 * hashUnit(edge + 5) - 1) * (17 + 18 * spread);
      const [shellX, shellY, shellZ] = rankShell(ordinals[arity]++, arityCounts[arity], radius, depth);
      x = shellX + x * 0.15;
      y = shellY + y * 0.15;
      z = shellZ + z * 0.15;
    } else {
      const tier = arity - 3;
      x = x * 0.23 + (2 * hashUnit(edge * 3 + 1) - 1) * (480 + 235 * spread);
      y = (-290 + tier * 242) * (0.65 + 0.35 * spread)
        + (2 * hashUnit(edge * 3 + 2) - 1) * (52 + 36 * spread);
      z = (tier + 0.5) * (165 + 95 * spread) * depth;
    }
    setPoint(positions, nodes.length + edge, x, y, z);
  }
}

function greatestCommonDivisor(left, right) {
  while (right) [left, right] = [right, left % right];
  return left;
}

function placeGrid(positions, spread, depth) {
  const count = positions.length / 3;
  const levels = Math.min(count, 1 + Math.round(depth * 13));
  const side = Math.ceil(Math.sqrt(count / levels));
  const horizontal = 920;
  const vertical = 625 + 295 * spread;
  const elevation = 710 * depth;
  // A coprime step distributes the frequency-ordered vocabulary throughout the lattice.
  let step = Math.max(1, Math.floor(count * 0.618));
  while (greatestCommonDivisor(step, count) !== 1) step++;
  let slot = 0;
  for (let index = 0; index < count; index++) {
    const shelf = Math.floor(slot / levels);
    const x = side === 1 ? 0 : (2 * (shelf % side) / (side - 1) - 1) * horizontal;
    const y = side === 1 ? 0 : (2 * Math.floor(shelf / side) / (side - 1) - 1) * vertical;
    const z = levels === 1 ? 0 : (2 * (slot % levels) / (levels - 1) - 1) * elevation;
    setPoint(positions, index, x, y, z);
    slot = (slot + step) % count;
  }
}

function ensureDistinctHorizontalPositions(positions) {
  // Give each vertex a unique, representable slot inside its local cell, even in the flat view.
  const side = 128;
  const scale = side / (2 * extent);
  const cells = new Uint32Array(side * side);
  const nextSlot = new Uint32Array(cells.length);
  const cellWidth = new Uint32Array(cells.length);
  const cellFor = position => Math.max(0, Math.min(side - 1, Math.floor((position + extent) * scale)));
  for (let vertex = 0; vertex < positions.length; vertex += 3) {
    cells[cellFor(positions[vertex + 1]) * side + cellFor(positions[vertex])]++;
  }
  for (let cell = 0; cell < cells.length; cell++) {
    cellWidth[cell] = Math.ceil(Math.sqrt(cells[cell]));
  }
  for (let vertex = 0; vertex < positions.length; vertex += 3) {
    const x = cellFor(positions[vertex]);
    const y = cellFor(positions[vertex + 1]);
    const cell = y * side + x;
    const sideSlots = cellWidth[cell];
    if (sideSlots <= 1) continue;
    const slot = nextSlot[cell]++;
    positions[vertex] = (x + 0.12 + 0.76 * ((slot % sideSlots + 0.5) / sideSlots)) / scale - extent;
    positions[vertex + 1] = (y + 0.12 + 0.76 * ((Math.floor(slot / sideSlots) + 0.5) / sideSlots)) / scale - extent;
  }
}

export function collectionLayoutPositions(archive, layout = 'force', settings) {
  const { nodes, edges } = archive;
  const spread = setting(settings, 'spread');
  const depth = setting(settings, 'depth');
  const pull = setting(settings, 'pull');
  const positions = new Float32Array(3 * (nodes.length + edges));
  if (layout === 'grid') {
    placeGrid(positions, spread, depth);
  } else {
    const preset = layout === 'rings' || layout === 'layers' ? layout : 'force';
    placeWords(positions, archive, preset, spread, depth);
    placeHubs(positions, archive, preset, spread, depth, pull);
    ensureDistinctHorizontalPositions(positions);
  }
  for (let coordinate = 0; coordinate < positions.length; coordinate++) {
    positions[coordinate] /= extent;
  }
  return positions;
}

export function buildCollectionGeometry(archive, layout = 'force', settings) {
  const { nodes, edges, members, arities } = archive;
  const positions = collectionLayoutPositions(archive, layout, settings);
  const indices = new Uint32Array(members.length * 2);
  let member = 0;
  for (let edge = 0; edge < edges; edge++) {
    const hub = nodes.length + edge;
    for (let slot = 0; slot < arities[edge]; slot++, member++) {
      indices[member * 2] = hub;
      indices[member * 2 + 1] = members[member];
    }
  }
  const frequencies = packGraphFrequencies(nodes, archive.relationCounts);
  return { nodes, positions, indices, frequencies, arities: arities.slice(), edges, incidences: members.length };
}
