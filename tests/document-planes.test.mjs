import assert from 'node:assert/strict';
import test from 'node:test';
import { createDocumentPlanes, sharedDocumentLinks } from '../dist/document-planes.mjs';

test('shared focus connects only matching documents and preserves explicitly supplied pairs', () => {
  const counts = [5, 0, 4, 0, 9];
  assert.deepEqual(sharedDocumentLinks(counts), [[0, 2], [2, 4]]);
  assert.deepEqual(sharedDocumentLinks(counts, [[0, 4], [4, 0], [0, 1], [8, 2], [2, 2], { from: 2, to: 0 }]), [[0, 4], [2, 0]]);
  assert.deepEqual(sharedDocumentLinks(counts, []), []);
  assert.deepEqual(sharedDocumentLinks([0, 5, 0]), []);
});

test('the renderer retains all 66 planes and the exact marker and connection counts', t => {
  const updates = [];
  const events = new Map();
  const mockMethod = () => {};
  const context = {
    moveTo(x, y) { moves.push([x, y]); },
    fill() { fills++; },
    arc() { markers++; },
    createLinearGradient: () => ({ addColorStop: mockMethod }),
    measureText: label => ({ width: label.length * 7 }),
  };
  let moves = [], fills = 0, markers = 0;
  for (const method of ['setTransform', 'fillRect', 'fillText', 'strokeText', 'lineTo', 'beginPath', 'closePath', 'stroke']) {
    context[method] = mockMethod;
  }
  const canvas = {
    getContext: () => context,
    getBoundingClientRect: () => ({ width: 900, height: 520 }),
    addEventListener(name, callback) { events.set(name, callback); },
  };
  const globals = {
    matchMedia: () => ({ matches: false, addEventListener: mockMethod }),
    requestAnimationFrame: callback => updates.push(callback),
    ResizeObserver: class { observe() {} },
    devicePixelRatio: 1,
  };
  for (const [key, value] of Object.entries(globals)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() => previous ? Object.defineProperty(globalThis, key, previous) : delete globalThis[key]);
  }
  let selected;
  const renderer = createDocumentPlanes({ canvas, tooltip: {}, onDocument: index => { selected = index; } });
  const documents = Array.from({ length: 66 }, (_, index) => ({ title: 'Book ' + (index + 1), group: index < 39 ? 'OT' : 'NT' }));
  const counts = documents.map((_, index) => index % 8 === 0 ? index + 1 : 0);
  renderer.load({ documents, counts });
  updates.shift()();
  const expectedMarkers = counts.filter(Boolean).length;
  assert.equal(markers, expectedMarkers);
  assert.equal(fills - markers, 66);
  assert.equal(moves.length - 66, expectedMarkers - 1);
  const spatial = moves[0];

  moves = [];
  renderer.front();
  updates.shift()();
  assert.notDeepEqual(moves[0], spatial);
  events.get('keydown')({ key: 'PageDown', preventDefault: mockMethod });
  assert.equal(selected, 0);

  renderer.spatialView();
  const arrangements = new Set();
  for (const preset of ['force', 'rings', 'layers', 'grid']) {
    moves = [];
    fills = markers = 0;
    renderer.setLayout(preset, { spread:.71, depth:.8 });
    updates.shift()();
    arrangements.add(JSON.stringify(moves.slice(0, 66)));
    assert.equal(fills - markers, 66);
    assert.equal(moves.length - 66, expectedMarkers - 1);
  }
  assert.equal(arrangements.size, 4);
});
