'use strict';

const repulsionRange = 15;
const repulsionRangeSquared = repulsionRange ** 2;
const initialSpacing = 3.8;
const linkSpacing = 6;
const iterations = 185;
const maxStep = 3;
const closingWeight = 0.16;
const goldenAngle = Math.PI * (3 - Math.sqrt(5));

function distribute(nodes, x, y) {
  for (let i = 0; i < nodes.length; i++) {
    const radius = initialSpacing * Math.sqrt(i + 0.5);
    x[nodes[i]] = radius * Math.cos(i * goldenAngle);
    y[nodes[i]] = radius * Math.sin(i * goldenAngle);
  }
}

function shuffle(nodes) {
  let state = 2026717;
  for (let i = nodes.length - 1; i > 0; i--) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const j = state % (i + 1);
    [nodes[i], nodes[j]] = [nodes[j], nodes[i]];
  }
}

function findComponent(parent, node) {
  while (parent[node] !== node) {
    parent[node] = parent[parent[node]];
    node = parent[node];
  }
  return node;
}

function distributeComponents(components, x, y) {
  const blocks = [...components.values()].map(nodes => ({
    nodes, width: 2 * (initialSpacing * Math.sqrt(nodes.length) + repulsionRange),
  })).sort((a, b) => b.width - a.width);
  const shelfWidth = Math.sqrt(blocks.reduce((area, block) => area + block.width ** 2, 0));
  let left = 0;
  let top = 0;
  let rowHeight = 0;
  for (const { nodes, width } of blocks) {
    if (left && left + width > shelfWidth) {
      left = 0;
      top += rowHeight;
      rowHeight = 0;
    }
    shuffle(nodes);
    distribute(nodes, x, y);
    for (const i of nodes) {
      x[i] += left + (width - shelfWidth) / 2;
      y[i] += top + (width - shelfWidth) / 2;
    }
    left += width;
    rowHeight = Math.max(rowHeight, width);
  }
}

function packComponents(components, isolated, x, y) {
  // Pack the relaxed component bounds before fitting. An outer ring wastes scale on isolated words.
  const gap = repulsionRange * 0.5;
  const blocks = [];
  for (const nodes of components.values()) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const i of nodes) {
      minX = Math.min(minX, x[i]);
      minY = Math.min(minY, y[i]);
      maxX = Math.max(maxX, x[i]);
      maxY = Math.max(maxY, y[i]);
    }
    blocks.push({ nodes, minX, minY, width: maxX - minX + gap, height: maxY - minY + gap });
  }
  for (const i of isolated) {
    blocks.push({ nodes: [i], minX: 0, minY: 0, width: initialSpacing, height: initialSpacing });
  }
  blocks.sort((a, b) => b.height - a.height || b.width - a.width);
  const occupiedArea = blocks.reduce((area, { width, height }) => area + width * height, 0);
  const maxWidth = blocks.reduce((maximum, { width }) => Math.max(maximum, width), 0);
  const shelfWidth = Math.max(maxWidth, Math.sqrt(1.15 * occupiedArea));
  let left = 0;
  let top = 0;
  let rowHeight = 0;
  for (const { nodes, minX, minY, width, height } of blocks) {
    if (left && left + width > shelfWidth) {
      left = 0;
      top += rowHeight;
      rowHeight = 0;
    }
    for (const i of nodes) {
      x[i] += left - minX;
      y[i] += top - minY;
    }
    left += width;
    rowHeight = Math.max(rowHeight, height);
  }
}

// Directions are kept by the renderer. One spring handles each unordered pair.
function addLink(projection, size, first, second, count, closing = false) {
  if (first === second) return;
  const key = Math.min(first, second) * size + Math.max(first, second);
  let link = projection.get(key);
  if (!link) {
    link = { count: 0, closingCount: 0 };
    projection.set(key, link);
  }
  if (closing) link.closingCount += count;
  else link.count += count;
}

function linkProjection(size, sequences, degree, parent) {
  const projection = new Map();
  for (const [members, count] of sequences) {
    if (count <= 0) continue;
    for (let i = 1; i < members.length; i++) {
      addLink(projection, size, members[i - 1], members[i], count);
    }
    // A weak closing spring shapes longer groups without inventing a text transition.
    if (members.length > 2 && new Set(members).size > 2) {
      addLink(projection, size, members[members.length - 1], members[0], count, true);
    }
  }
  const links = [];
  for (const [key, { count, closingCount }] of projection) {
    const first = Math.floor(key / size);
    const second = key % size;
    const weight = Math.log1p(count) + closingWeight * Math.log1p(closingCount);
    degree[first] += weight;
    degree[second] += weight;
    parent[findComponent(parent, second)] = findComponent(parent, first);
    links.push({ first, second, weight });
  }
  return links;
}

function pullLinks(links, x, y, forceX, forceY) {
  for (const { first, second, weight } of links) {
    const dx = x[second] - x[first];
    const dy = y[second] - y[first];
    const distance = Math.sqrt(dx * dx + dy * dy);
    if (distance <= linkSpacing) continue;
    const scale = weight * (1 - linkSpacing / distance) / distance;
    forceX[first] += dx * scale;
    forceY[first] += dy * scale;
    forceX[second] -= dx * scale;
    forceY[second] -= dy * scale;
  }
}

function repelPair(i, j, x, y, forceX, forceY) {
  let dx = x[i] - x[j];
  let dy = y[i] - y[j];
  if (dx === 0 && dy === 0) {
    dx = 0.01;
    dy = 0.01;
  }
  const distanceSquared = dx * dx + dy * dy;
  if (distanceSquared >= repulsionRangeSquared) return;
  const distance = Math.sqrt(distanceSquared);
  const fraction = 1 - distance / repulsionRange;
  const scale = 2.6 * fraction * fraction / distance;
  forceX[i] += dx * scale;
  forceY[i] += dy * scale;
  forceX[j] -= dx * scale;
  forceY[j] -= dy * scale;
}

function repelNeighbors(nodes, x, y, forceX, forceY, grid) {
  const { offset, side, head, next, occupied, neighborOffsets } = grid;
  let occupiedCount = 0;
  head.fill(-1);
  for (const i of nodes) {
    const column = Math.floor((x[i] + offset) / repulsionRange);
    const row = Math.floor((y[i] + offset) / repulsionRange);
    const cell = row * side + column;
    if (head[cell] < 0) occupied[occupiedCount++] = cell;
    next[i] = head[cell];
    head[cell] = i;
  }
  // Visit forward neighbors only so each vertex pair repels exactly once per step.
  for (let index = 0; index < occupiedCount; index++) {
    const cell = occupied[index];
    for (let i = head[cell]; i >= 0; i = next[i]) {
      for (let j = next[i]; j >= 0; j = next[j]) repelPair(i, j, x, y, forceX, forceY);
      for (const delta of neighborOffsets) {
        for (let j = head[cell + delta]; j >= 0; j = next[j]) {
          repelPair(i, j, x, y, forceX, forceY);
        }
      }
    }
  }
}

function addSpatialDepth(spatial, linked, components, links, degree) {
  if (!linked.length) return;
  const seeds = new Float64Array(degree.length);
  const depth = new Float64Array(degree.length);
  const neighborDepth = new Float64Array(degree.length);
  for (const i of linked) {
    const hash = Math.imul(i + 1, 0x9e3779b1);
    seeds[i] = depth[i] = ((hash ^ hash >>> 16) >>> 0) / 0x80000000 - 1;
  }

  // Relax depth across the same weighted links. The seeds keep each component from flattening.
  for (let pass = 0; pass < 12; pass++) {
    neighborDepth.fill(0);
    for (const { first, second, weight } of links) {
      neighborDepth[first] += weight * depth[second];
      neighborDepth[second] += weight * depth[first];
    }
    for (const i of linked) depth[i] = 0.15 * seeds[i] + 0.85 * neighborDepth[i] / degree[i];
  }

  let largest = 0;
  for (const nodes of components.values()) largest = Math.max(largest, nodes.length);
  for (const nodes of components.values()) {
    const center = nodes.reduce((sum, i) => sum + depth[i], 0) / nodes.length;
    const variance = nodes.reduce((sum, i) => sum + (depth[i] - center) ** 2, 0) / nodes.length;
    const scale = Math.max(2.2 * Math.sqrt(variance), 1e-6);
    const radius = 650 * Math.sqrt(nodes.length / largest);
    // Compress extremes smoothly so a few vertices cannot dominate the rotated bounds.
    for (const i of nodes) spatial[i * 3 + 2] = radius * Math.tanh((depth[i] - center) / scale);
  }
}

function fitPositions(x, y, positions, spatial) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < x.length; i++) {
    minX = Math.min(minX, x[i]);
    minY = Math.min(minY, y[i]);
    maxX = Math.max(maxX, x[i]);
    maxY = Math.max(maxY, y[i]);
  }
  const centerX = (minX + maxX) / 2;
  const centerY = (minY + maxY) / 2;
  const scale = 2000 / Math.max(maxX - minX, maxY - minY, 1);
  for (let i = 0; i < x.length; i++) {
    positions[i * 2] = (x[i] - centerX) * scale;
    positions[i * 2 + 1] = (y[i] - centerY) * scale;
    spatial[i * 3] = positions[i * 2];
    spatial[i * 3 + 1] = positions[i * 2 + 1];
  }
}

function layOut(size, inputEdges) {
  const positions = new Float32Array(size * 2);
  const spatial = new Float32Array(size * 3);
  if (size < 2) return { positions, spatial };

  const x = new Float64Array(size);
  const y = new Float64Array(size);
  const forceX = new Float64Array(size);
  const forceY = new Float64Array(size);
  const degree = new Float64Array(size);
  const parent = Int32Array.from({ length: size }, (_, i) => i);
  const links = linkProjection(size, inputEdges, degree, parent);

  const linked = [];
  const isolated = [];
  const components = new Map();
  for (let i = 0; i < size; i++) {
    if (degree[i] > 0) {
      linked.push(i);
      const component = findComponent(parent, i);
      if (!components.has(component)) components.set(component, []);
      components.get(component).push(i);
    } else {
      isolated.push(i);
    }
  }
  if (linked.length) {
    distributeComponents(components, x, y);
    let extent = 0;
    for (const i of linked) extent = Math.max(extent, Math.abs(x[i]), Math.abs(y[i]));
    // A vertex moves at most maxStep per iteration. Leave an extra cell for neighbor lookups.
    const offset = extent + iterations * maxStep + repulsionRange * 2;
    const side = Math.ceil(offset * 2 / repulsionRange);
    const grid = {
      offset, side, head: new Int32Array(side * side), next: new Int32Array(size),
      occupied: new Int32Array(linked.length), neighborOffsets: [1, side - 1, side, side + 1],
    };
    for (let iteration = 0; iteration < iterations; iteration++) {
      forceX.fill(0);
      forceY.fill(0);
      pullLinks(links, x, y, forceX, forceY);
      for (const i of linked) {
        // Normalize weighted attraction so common words do not overwhelm local spacing.
        const attraction = 2 / degree[i];
        forceX[i] *= attraction;
        forceY[i] *= attraction;
      }
      repelNeighbors(linked, x, y, forceX, forceY, grid);
      const step = maxStep * (1 - 0.95 * iteration / (iterations - 1));
      for (const i of linked) {
        const scale = step / Math.sqrt(Math.max(1, forceX[i] ** 2 + forceY[i] ** 2));
        x[i] += forceX[i] * scale;
        y[i] += forceY[i] * scale;
      }
    }
  }
  packComponents(components, isolated, x, y);
  fitPositions(x, y, positions, spatial);
  addSpatialDepth(spatial, linked, components, links, degree);
  return { positions, spatial };
}

function placeRings(ranked, x, y) {
  let offset = 1;
  for (let ring = 1; offset < ranked.length; ring++) {
    const count = Math.min(ring * 6, ranked.length - offset);
    for (let slot = 0; slot < count; slot++) {
      const angle = 2 * Math.PI * slot / count + ring * goldenAngle;
      const node = ranked[offset + slot];
      x[node] = ring * Math.cos(angle);
      y[node] = ring * Math.sin(angle);
    }
    offset += count;
  }
}

function placeRows(nodes, columns, top, x, y) {
  for (let index = 0; index < nodes.length; index++) {
    const column = index % columns;
    const rowWidth = Math.min(columns, nodes.length - index + column);
    x[nodes[index]] = column - (rowWidth - 1) / 2;
    y[nodes[index]] = top + Math.floor(index / columns);
  }
}

function layerBands(ranked, kinds) {
  if (kinds) return [ranked.filter(node => kinds[node] === 0), ranked.filter(node => kinds[node] === 1)];
  const band = Math.ceil(ranked.length / 3);
  return [ranked.slice(0, band), ranked.slice(band, band * 2), ranked.slice(band * 2)];
}

function placeLayers(ranked, kinds, x, y) {
  let top = 0;
  for (const nodes of layerBands(ranked, kinds)) {
    if (!nodes.length) continue;
    const columns = Math.max(6, Math.ceil(Math.sqrt(nodes.length * 1.8)));
    placeRows(nodes, columns, top, x, y);
    top += Math.ceil(nodes.length / columns) + 2;
  }
}

function layoutPreset(size, preset, weights, kinds) {
  const positions = new Float32Array(size * 2);
  const spatial = new Float32Array(size * 3);
  if (size < 2) return { positions, spatial };

  const x = new Float64Array(size);
  const y = new Float64Array(size);
  const ranked = Array.from({ length: size }, (_, index) => index)
    .sort((first, second) => (weights?.[second] ?? 0) - (weights?.[first] ?? 0) || first - second);
  if (preset === 'rings') placeRings(ranked, x, y);
  else if (preset === 'layers') placeLayers(ranked, kinds, x, y);
  else placeRows(ranked, Math.ceil(Math.sqrt(size * 1.35)), 0, x, y);

  fitPositions(x, y, positions, spatial);
  // Give frequency ranks predictable depth when the graph tilts away from its front view.
  for (const [rank, node] of ranked.entries()) spatial[node * 3 + 2] = 410 * (1 - 2 * rank / (size - 1));
  return { positions, spatial };
}

self.onmessage = ({ data: { size, edges, preset, weights, kinds } }) => {
  const { positions, spatial } = ['rings', 'layers', 'grid'].includes(preset)
    ? layoutPreset(size, preset, weights, kinds) : layOut(size, edges);
  self.postMessage({ positions, spatial }, [positions.buffer, spatial.buffer]);
};
