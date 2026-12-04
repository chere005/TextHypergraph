'use strict';

const initialSpacing = 3.8;
const linkSpacing = 6;
const iterations = 135;
const maxStep = 3;
const closingWeight = 0.16;
const goldenAngle = Math.PI * (3 - Math.sqrt(5));
const defaults = { spread: 0.55, depth: 0.65, pull: 0.45 };

function layoutSettings(settings) {
  const options = {};
  for (const [key, fallback] of Object.entries(defaults)) {
    const value = settings?.[key];
    options[key] = Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : fallback;
  }
  return options;
}

function distribute(nodes, x, y, z, depth) {
  const height = initialSpacing * Math.sqrt(nodes.length) * depth * 0.65;
  for (let i = 0; i < nodes.length; i++) {
    const radius = initialSpacing * Math.sqrt(i + 0.5);
    const node = nodes[i];
    const angle = i * goldenAngle;
    x[node] = radius * Math.cos(angle);
    y[node] = radius * Math.sin(angle);
    const phase = (i + 1) * (Math.sqrt(2) - 1);
    z[node] = height * (2 * (phase - Math.floor(phase)) - 1);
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

function distributeComponents(components, x, y, z, depth, repulsionRange) {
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
    distribute(nodes, x, y, z, depth);
    for (const i of nodes) {
      x[i] += left + (width - shelfWidth) / 2;
      y[i] += top + (width - shelfWidth) / 2;
    }
    left += width;
    rowHeight = Math.max(rowHeight, width);
  }
}

function packComponents(components, isolated, x, y, gap) {
  // Pack the relaxed component bounds before fitting. An outer ring wastes scale on isolated words.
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

function pullLinks(links, x, y, z, forceX, forceY, forceZ) {
  for (const { first, second, weight } of links) {
    const dx = x[second] - x[first];
    const dy = y[second] - y[first];
    const dz = z[second] - z[first];
    const distance = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (distance <= linkSpacing) continue;
    const scale = weight * (1 - linkSpacing / distance) / distance;
    forceX[first] += dx * scale;
    forceY[first] += dy * scale;
    forceZ[first] += dz * scale;
    forceX[second] -= dx * scale;
    forceY[second] -= dy * scale;
    forceZ[second] -= dz * scale;
  }
}

function repelPair(i, j, x, y, z, forceX, forceY, forceZ, range, rangeSquared) {
  let dx = x[i] - x[j];
  let dy = y[i] - y[j];
  const dz = z[i] - z[j];
  if (dx === 0 && dy === 0 && dz === 0) {
    dx = 0.01;
    dy = 0.01;
  }
  const distanceSquared = dx * dx + dy * dy + dz * dz;
  if (distanceSquared >= rangeSquared) return;
  const distance = Math.sqrt(distanceSquared);
  const fraction = 1 - distance / range;
  const scale = 2.6 * fraction * fraction / distance;
  forceX[i] += dx * scale;
  forceY[i] += dy * scale;
  forceZ[i] += dz * scale;
  forceX[j] -= dx * scale;
  forceY[j] -= dy * scale;
  forceZ[j] -= dz * scale;
}

function spatialGrid(x, y, z, depth, range) {
  let extent = 0;
  for (let i = 0; i < x.length; i++) extent = Math.max(extent, Math.abs(x[i]), Math.abs(y[i]), Math.abs(z[i]));
  // A vertex cannot move more than maxStep per iteration. Padding keeps forward neighbors inside the grid.
  const offset = extent + iterations * maxStep + range * 2;
  const side = Math.ceil(offset * 2 / range) + 1;
  const plane = side * side;
  const neighbors = [];
  for (let dz = 0; dz <= (depth ? 1 : 0); dz++) {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dz || dy > 0 || (dy === 0 && dx > 0)) neighbors.push(dz * plane + dy * side + dx);
      }
    }
  }
  return { offset, side, plane, neighbors, range, rangeSquared: range ** 2, next: new Int32Array(x.length), head: new Map() };
}

function repelNeighbors(nodes, x, y, z, forceX, forceY, forceZ, grid) {
  const { offset, side, plane, neighbors, head, next, range, rangeSquared } = grid;
  head.clear();
  for (const i of nodes) {
    const column = Math.floor((x[i] + offset) / range);
    const row = Math.floor((y[i] + offset) / range);
    const layer = Math.floor((z[i] + offset) / range);
    const cell = layer * plane + row * side + column;
    next[i] = head.get(cell) ?? -1;
    head.set(cell, i);
  }
  // Visit forward neighbors only so each vertex pair repels exactly once per step.
  for (const [cell, first] of head) {
    for (let i = first; i >= 0; i = next[i]) {
      for (let j = next[i]; j >= 0; j = next[j]) repelPair(i, j, x, y, z, forceX, forceY, forceZ, range, rangeSquared);
    }
    for (const delta of neighbors) {
      const other = head.get(cell + delta);
      if (other === undefined) continue;
      for (let i = first; i >= 0; i = next[i]) {
        for (let j = other; j >= 0; j = next[j]) repelPair(i, j, x, y, z, forceX, forceY, forceZ, range, rangeSquared);
      }
    }
  }
}

function fitPositions(x, y, z, depth, positions, spatial) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < x.length; i++) {
    minX = Math.min(minX, x[i]);
    minY = Math.min(minY, y[i]);
    maxX = Math.max(maxX, x[i]);
    maxY = Math.max(maxY, y[i]);
    minZ = Math.min(minZ, z[i]);
    maxZ = Math.max(maxZ, z[i]);
  }
  const centerX = (minX + maxX) / 2;
  const centerY = (minY + maxY) / 2;
  const centerZ = (minZ + maxZ) / 2;
  const scale = 2000 / Math.max(maxX - minX, maxY - minY, 1);
  // Keep all points inside the near plane even when the camera rotates diagonally.
  const depthScale = 1900 * depth / Math.max(maxZ - minZ, 1);
  for (let i = 0; i < x.length; i++) {
    positions[i * 2] = (x[i] - centerX) * scale;
    positions[i * 2 + 1] = (y[i] - centerY) * scale;
    spatial[i * 3] = positions[i * 2];
    spatial[i * 3 + 1] = positions[i * 2 + 1];
    spatial[i * 3 + 2] = depth ? (z[i] - centerZ) * depthScale : 0;
  }
}

function layOut(size, inputEdges, { spread, depth, pull }) {
  const positions = new Float32Array(size * 2);
  const spatial = new Float32Array(size * 3);
  if (size < 2) return { positions, spatial };

  const x = new Float64Array(size);
  const y = new Float64Array(size);
  const z = new Float64Array(size);
  const forceX = new Float64Array(size);
  const forceY = new Float64Array(size);
  const forceZ = new Float64Array(size);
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
    const repulsionRange = 11 + 11 * spread;
    distributeComponents(components, x, y, z, depth, repulsionRange);
    const initialDepth = z.slice();
    const grid = spatialGrid(x, y, z, depth, repulsionRange);
    const pullStrength = 0.35 + 3.65 * pull;
    for (let iteration = 0; iteration < iterations; iteration++) {
      forceX.fill(0);
      forceY.fill(0);
      forceZ.fill(0);
      pullLinks(links, x, y, z, forceX, forceY, forceZ);
      for (const i of linked) {
        // Normalize weighted attraction so common words do not overwhelm local spacing.
        const attraction = pullStrength / degree[i];
        forceX[i] *= attraction;
        forceY[i] *= attraction;
        // A light depth anchor keeps sparse components from collapsing into a sheet.
        forceZ[i] = forceZ[i] * attraction + 0.035 * (initialDepth[i] - z[i]);
      }
      repelNeighbors(linked, x, y, z, forceX, forceY, forceZ, grid);
      const step = maxStep * (1 - 0.95 * iteration / (iterations - 1));
      for (const i of linked) {
        const scale = step / Math.sqrt(Math.max(1, forceX[i] ** 2 + forceY[i] ** 2 + forceZ[i] ** 2));
        x[i] += forceX[i] * scale;
        y[i] += forceY[i] * scale;
        z[i] += forceZ[i] * scale;
      }
    }
  }
  packComponents(components, isolated, x, y, 3 + 14 * spread);
  if (depth && isolated.length > 1) {
    const height = depth * initialSpacing * (linked.length ? 2 : Math.sqrt(isolated.length));
    for (const [index, node] of isolated.entries()) {
      z[node] = height * (2 * (index + 0.5) / isolated.length - 1);
    }
  }
  fitPositions(x, y, z, depth, positions, spatial);
  return { positions, spatial };
}

function placeRings(ranked, x, y, z, { spread, depth }) {
  let offset = 1;
  const spatialMix = Math.min(1, 1.4 * depth);
  for (let ring = 1; offset < ranked.length; ring++) {
    const count = Math.min(Math.round(6 * ring ** (1 + depth)), ranked.length - offset);
    const radius = ring ** (1 + spread * 0.4);
    for (let slot = 0; slot < count; slot++) {
      const flatAngle = 2 * Math.PI * slot / count + ring * goldenAngle;
      const shellAngle = (slot + ring) * goldenAngle;
      const latitude = count === 1 ? 0.64 : 2 * (slot + 0.5) / count - 1;
      const crossSection = Math.sqrt(1 - latitude * latitude);
      const node = ranked[offset + slot];
      x[node] = radius * ((1 - spatialMix) * Math.cos(flatAngle) + spatialMix * crossSection * Math.cos(shellAngle));
      y[node] = radius * ((1 - spatialMix) * Math.sin(flatAngle) + spatialMix * crossSection * Math.sin(shellAngle));
      z[node] = radius * latitude;
    }
    offset += count;
  }
}

function placeRows(nodes, columns, top, x, y, spacing = 1) {
  for (let index = 0; index < nodes.length; index++) {
    const column = index % columns;
    const rowWidth = Math.min(columns, nodes.length - index + column);
    x[nodes[index]] = (column - (rowWidth - 1) / 2) * spacing;
    y[nodes[index]] = top + Math.floor(index / columns);
  }
}

function layerBands(ranked, kinds) {
  if (kinds) return [ranked.filter(node => kinds[node] !== 1), ranked.filter(node => kinds[node] === 1)];
  const band = Math.ceil(ranked.length / 3);
  return [ranked.slice(0, band), ranked.slice(band, band * 2), ranked.slice(band * 2)];
}

function orderHubs(hubs, columns, kinds, edges, stackX, stackY) {
  const centers = new Map(hubs.map(node => [node, { x: 0, y: 0, weight: 0 }]));
  for (const [endpoints, count] of edges) {
    if (endpoints.length !== 2 || count <= 0) continue;
    const [first, second] = endpoints;
    const hub = kinds[first] === 1 ? first : second;
    const member = hub === first ? second : first;
    const center = centers.get(hub);
    if (!center || kinds[member] === 1) continue;
    const weight = Math.log1p(count);
    center.x += stackX[member] * weight;
    center.y += stackY[member] * weight;
    center.weight += weight;
  }
  for (const center of centers.values()) {
    if (!center.weight) continue;
    center.x /= center.weight;
    center.y /= center.weight;
  }
  // Place patterns near the center of their member positions, weighing stronger links more.
  const ordered = hubs.slice().sort((a, b) => centers.get(a).y - centers.get(b).y);
  const rows = [];
  for (let start = 0; start < ordered.length; start += columns) {
    rows.push(...ordered.slice(start, start + columns).sort((a, b) => centers.get(a).x - centers.get(b).x));
  }
  return rows;
}

function placeSlab(nodes, columns, rows, width, height, x, y) {
  const stepX = width / Math.max(1, columns - 1);
  const stepY = height / Math.max(1, rows - 1);
  for (const [index, node] of nodes.entries()) {
    const column = index % columns;
    const rowWidth = Math.min(columns, nodes.length - index + column);
    x[node] = (column - (rowWidth - 1) / 2) * stepX;
    y[node] = (Math.floor(index / columns) - (rows - 1) / 2) * stepY;
  }
}

function placeLayers(ranked, kinds, edges, x, y, z, { spread, depth }) {
  const slabs = layerBands(ranked, kinds).filter(nodes => nodes.length);
  const stackX = new Float64Array(ranked.length);
  const stackY = new Float64Array(ranked.length);
  const width = 12 + 6 * spread;
  const height = 7 + 2 * spread;
  const mix = Math.min(1, 2.75 * depth);
  let top = 0;
  for (const [layer, band] of slabs.entries()) {
    const columns = Math.ceil(Math.sqrt(band.length * 1.65));
    const rows = Math.ceil(band.length / columns);
    const nodes = mix && kinds?.[band[0]] === 1 && layer > 0
      ? orderHubs(band, columns, kinds, edges, stackX, stackY) : band;
    if (mix < 1) placeRows(nodes, columns, top, x, y, 0.8 + 0.4 * spread);
    if (mix > 0) {
      placeSlab(nodes, columns, rows, width, height, stackX, stackY);
      const tier = layer - (slabs.length - 1) / 2;
      // Offset whole slabs slightly so front view can still pick aligned vertices.
      const offsetX = tier * (0.72 + spread * 1.2);
      const offsetY = tier * (0.38 + spread * 0.65);
      for (const node of nodes) {
        x[node] = x[node] * (1 - mix) + (stackX[node] + offsetX) * mix;
        y[node] = y[node] * (1 - mix) + (stackY[node] + offsetY) * mix;
        z[node] = tier;
      }
    }
    top += rows + 1 + spread * Math.max(4, Math.sqrt(nodes.length) / 5);
  }
}

function placeGrid(ranked, x, y, z, { spread, depth }) {
  const flatColumns = Math.ceil(Math.sqrt(ranked.length * 1.35));
  const columnSpacing = 0.8 + 0.65 * spread;
  placeRows(ranked, flatColumns, 0, x, y, columnSpacing);
  if (!depth) return;

  const side = Math.min(Math.floor(Math.sqrt(ranked.length - 1)), Math.ceil(Math.cbrt(ranked.length)));
  const layers = Math.ceil(ranked.length / (side * side));
  const cells = Math.ceil(ranked.length / layers);
  const scale = flatColumns / side;
  const spatialMix = Math.min(1, 1.4 * depth);
  for (const [index, node] of ranked.entries()) {
    const slot = index % cells;
    const column = slot % side;
    const row = Math.floor(slot / side);
    const layer = Math.floor(index / cells) - (layers - 1) / 2;
    // Stagger lattice layers so front view keeps a separate pick target for each row.
    const latticeX = (column - (side - 1) / 2 + 0.32 * layer) * columnSpacing * scale;
    const latticeY = (row + 0.17 * layer) * scale;
    x[node] = x[node] * (1 - spatialMix) + latticeX * spatialMix;
    y[node] = y[node] * (1 - spatialMix) + latticeY * spatialMix;
    z[node] = layer;
  }
}

function layoutPreset(size, preset, weights, kinds, settings, edges) {
  const positions = new Float32Array(size * 2);
  const spatial = new Float32Array(size * 3);
  if (size < 2) return { positions, spatial };

  const x = new Float64Array(size);
  const y = new Float64Array(size);
  const z = new Float64Array(size);
  const ranked = Array.from({ length: size }, (_, index) => index)
    .sort((first, second) => (weights?.[second] ?? 0) - (weights?.[first] ?? 0) || first - second);
  if (preset === 'rings') placeRings(ranked, x, y, z, settings);
  else if (preset === 'layers') placeLayers(ranked, kinds, edges, x, y, z, settings);
  else placeGrid(ranked, x, y, z, settings);

  fitPositions(x, y, z, settings.depth, positions, spatial);
  return { positions, spatial };
}

self.onmessage = ({ data: { size, edges, preset, weights, kinds, settings } }) => {
  const options = layoutSettings(settings);
  const { positions, spatial } = ['rings', 'layers', 'grid'].includes(preset)
    ? layoutPreset(size, preset, weights, kinds, options, edges) : layOut(size, edges, options);
  self.postMessage({ positions, spatial }, [positions.buffer, spatial.buffer]);
};
