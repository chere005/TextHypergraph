import { createFullCollectionGL, fullCollectionWordRadius, projectFullCollectionPoint } from './full-collection-gl.mjs';

const angled = { yaw:.48, pitch:-.29 };
const bookAngle = { yaw:.68, pitch:-.42 };
const format = new Intl.NumberFormat();

export function findFullRelation(indices, arities, members) {
  if (members.length < 2) return null;
  let offset = 0;
  for (const arity of arities) {
    const end = offset + arity * 2;
    if (arity === members.length && members.every((member, index) => indices[offset + index * 2 + 1] === member)) {
      return { hubs:Uint32Array.of(indices[offset]), indices:indices.slice(offset, end) };
    }
    offset = end;
  }
  return null;
}

export function findBookRelation(data, members) {
  if (members.length < 2) return null;
  const { indices, arities, nodes, relationCopies } = data;
  let offset = 0;
  for (let relation = 0; relation < relationCopies.length - 1; relation++) {
    const start = relationCopies[relation];
    const copies = relationCopies[relation + 1] - start;
    const arity = arities[start];
    const stride = arity * 2;
    const end = offset + stride * copies;
    if (arity === members.length && members.every((member, index) => nodes[indices[offset + index * 2 + 1]][3] === member)) {
      const hubs = new Uint32Array(copies);
      const bridges = new Uint32Array(Math.max(0, copies - 1) * 2);
      for (let copy = 0; copy < copies; copy++) {
        hubs[copy] = indices[offset + copy * stride];
        if (copy) bridges.set([hubs[copy - 1], hubs[copy]], (copy - 1) * 2);
      }
      return { hubs, indices:indices.slice(offset, end), bridges };
    }
    offset = end;
  }
  return null;
}

export function createFullCollectionView({ canvas, overlay, status, tooltip, spin, orbit, onTrace, onBook, onClear, onScope }) {
  const ink = overlay.getContext('2d');
  const dark = matchMedia('(prefers-color-scheme: dark)');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const camera = { ...angled, width:0, height:0, dpr:1, panX:0, panY:0, scale:1, dark:dark.matches, opacity:.9, bridgeOpacity:.7 };
  let active = false;
  let onscreen = true;
  let spinning = !reducedMotion.matches;
  let speed = .5;
  let orbitEnabled = true;
  let frame = 0;
  let dirty = false;
  let lastDraw = -Infinity;
  let worker, renderer, data, gesture, highlighted, selected, selectedWord, selectedBook;
  let layout = 'rings';
  let mode = 'whole';
  let settings = {};
  let request = 0;
  let requested;
  let radius = 1;
  let annotated = [];
  let bookLabels = [];
  let matchedBooks = [];
  let focus = -1;
  let words = new Map();

  function message(text, error = false) {
    status.textContent = text;
    status.dataset.error = String(error);
  }

  function spinLabel() {
    spin.textContent = spinning ? 'Pause rotation' : 'Auto rotate';
    spin.setAttribute('aria-pressed', String(spinning));
  }

  function pause() {
    spinning = false;
    spinLabel();
    schedule();
  }

  function projection(index) {
    const start = index * 3;
    return projectFullCollectionPoint(data.positions[start], data.positions[start + 1], data.positions[start + 2], camera);
  }

  function planeCorners({ bounds:[minX, minY, maxX, maxY], z }) {
    return [[minX,minY], [maxX,minY], [maxX,maxY], [minX,maxY]]
      .map(([x,y]) => projectFullCollectionPoint(x, y, z, camera));
  }

  function paintPlanes() {
    bookLabels = [];
    if (!data.planes) return;
    const { width, height } = camera;
    const shown = new Set([0, Math.floor(data.planes.length / 3), Math.floor(data.planes.length * 2 / 3), data.planes.length - 1]);
    if (selectedBook !== undefined) shown.add(selectedBook);
    for (const [index, plane] of data.planes.entries()) {
      const corners = planeCorners(plane);
      const focused = index === selectedBook;
      const matched = matchedBooks[index] > 0;
      ink.strokeStyle = focused ? (camera.dark ? '#ffc978' : '#934813')
        : matched ? (camera.dark ? 'rgba(125,233,222,.72)' : 'rgba(16,111,100,.65)')
          : (camera.dark ? 'rgba(163,180,227,.30)' : 'rgba(43,67,113,.20)');
      ink.lineWidth = focused ? 1.8 : matched ? 1.05 : .55;
      ink.beginPath();
      ink.moveTo(corners[0][0], corners[0][1]);
      for (const [x,y] of corners.slice(1)) ink.lineTo(x,y);
      ink.closePath();
      ink.stroke();
      if (!shown.has(index)) continue;
      const [x,y] = corners.reduce((right, point) => point[0] > right[0] ? point : right);
      const label = plane.title;
      const labelWidth = ink.measureText(label).width + 10;
      const start = Math.min(Math.max(4, x + 5), width - labelWidth - 4);
      if (y < 10 || y > height - 10 || (!focused && bookLabels.some(box => Math.abs(box.y - y) < 18))) continue;
      bookLabels.push({ index, left:start, right:start + labelWidth, y });
      ink.fillStyle = camera.dark ? '#18243b' : '#edf2fc';
      ink.fillRect(start, y - 8, labelWidth, 16);
      ink.fillStyle = camera.dark ? (focused ? '#ffc978' : '#c1cee7') : (focused ? '#783f15' : '#354a74');
      ink.fillText(label, start + 5, y);
    }
  }

  function paintLabels() {
    const { width, height, dpr } = camera;
    ink.setTransform(dpr, 0, 0, dpr, 0, 0);
    ink.clearRect(0, 0, width, height);
    ink.font = '600 12px ui-monospace, monospace';
    ink.textBaseline = 'middle';
    paintPlanes();
    annotated = [];
    const top = Math.min(data.planes ? 5 : 12, data.nodes.length);
    const candidates = [...new Set([focus, ...Array.from({ length:top }, (_, index) => index)])].filter(index => index >= 0);
    for (const index of candidates) {
      const [x, y] = projection(index);
      const word = data.nodes[index][0];
      const left = x + 6;
      const right = left + ink.measureText(word).width + 12;
      if (x < 5 || y < 12 || right > width - 4 || y > height - 12) continue;
      if (annotated.some(box => Math.abs(y - box.y) < 23 && left < box.right + 3 && right > box.left - 3)) continue;
      annotated.push({ index, left, right, y });
      ink.fillStyle = camera.dark ? 'rgba(16,23,37,.88)' : 'rgba(250,252,255,.9)';
      ink.beginPath();
      ink.roundRect(left, y - 9, right - left, 18, 4);
      ink.fill();
      ink.fillStyle = index === focus ? (camera.dark ? '#ffd89d' : '#783f15') : (camera.dark ? '#c6eff5' : '#163f52');
      ink.fillText(word, left + 6, y);
    }
  }

  function schedule() {
    dirty = true;
    if (!frame && active && onscreen && data && Boolean(data.planes) === (mode === 'books') && !document.hidden) frame = requestAnimationFrame(draw);
  }

  function draw(time) {
    frame = 0;
    if (!active || !onscreen || !data || Boolean(data.planes) !== (mode === 'books') || document.hidden) return;
    const elapsed = time - lastDraw;
    const rotating = spinning && speed > 0;
    if ((dirty || rotating) && elapsed >= (gesture ? 65 : 100)) {
      if (rotating) camera.yaw += Math.min(elapsed, 150) * .00046 * speed;
      const painted = renderer.render({ ...camera, focus, highlighted });
      if (painted !== false) {
        paintLabels();
        canvas.dataset.renderedEdges = String(data.edges);
        canvas.dataset.renderedIncidences = String(data.incidences);
        canvas.dataset.renderedHubs = String(data.hubs ?? data.edges);
        canvas.dataset.renderedBridges = String(data.bridgeCount ?? 0);
      }
      lastDraw = time;
      dirty = painted === false;
    }
    if (dirty || rotating) frame = requestAnimationFrame(draw);
  }

  function fit() {
    camera.scale = Math.min(camera.width, camera.height) * .4 / radius;
    camera.panX = camera.panY = 0;
    schedule();
  }

  function resize() {
    const { width, height } = overlay.getBoundingClientRect();
    if (!width || !height) return;
    const hadSize = camera.width && camera.height;
    const priorFit = Math.min(camera.width, camera.height);
    Object.assign(camera, { width, height, dpr:Math.min(devicePixelRatio || 1, 1.5) });
    overlay.width = Math.round(width * camera.dpr);
    overlay.height = Math.round(height * camera.dpr);
    if (hadSize) {
      camera.scale *= Math.min(width, height) / priorFit;
      schedule();
    } else fit();
  }

  function applySelection() {
    if (!data) return;
    const ids = selected?.map(word => words.get(word));
    focus = -1;
    if (data.planes) {
      const originals = ids?.map(id => data.nodes[id]?.[3]);
      highlighted = originals?.every(Number.isInteger) ? findBookRelation(data, originals) : null;
      if (selectedWord) focus = data.nodes.findIndex(([word,,book]) => word === selectedWord && book === selectedBook);
    } else highlighted = ids?.every(Number.isInteger) ? findFullRelation(data.indices, data.arities, ids) : null;
    if (focus < 0) focus = words.get(selectedWord) ?? -1;
    schedule();
  }

  function receive({ data:next }) {
    if (next.id !== request) return;
    if (next.action === 'error') {
      requested = undefined;
      message(next.error, true);
      return;
    }
    if (next.action !== 'geometry') return;
    const first = !data || Boolean(data.planes) !== Boolean(next.planes);
    const previousRadius = radius;
    let extent = 0;
    for (let index = 0; index < next.positions.length; index += 3) {
      const x = next.positions[index];
      const y = next.positions[index + 1];
      const z = next.positions[index + 2];
      extent = Math.max(extent, x*x + y*y + z*z);
    }
    radius = Math.sqrt(extent) || 1;
    try {
      if (!renderer.setGeometry(next)) throw new Error('The graphics device could not load the whole graph. Relation detail is available.');
    } catch (error) {
      requested = undefined;
      message(error.message, true);
      return;
    }
    data = next;
    canvas.style.visibility = '';
    words = new Map(next.nodes.map(([word], index) => [word, index]));
    applySelection();
    spin.disabled = false;
    message('');
    onScope(next);
    if (first) fit();
    else camera.scale *= previousRadius / radius;
    schedule();
  }

  function build() {
    if (!active) return;
    const key = JSON.stringify([mode, layout, settings]);
    if (key === requested) return;
    if (!renderer) renderer = createFullCollectionGL(canvas);
    if (!renderer) {
      message('The complete graph requires WebGL 2. Open Relation detail to explore the data.', true);
      return;
    }
    if (!worker) {
      worker = new Worker(new URL('./full-collection-worker.mjs', import.meta.url), { type:'module' });
      worker.onmessage = receive;
      worker.onerror = () => {
        worker.terminate();
        worker = undefined;
        requested = undefined;
        message('Could not build the complete graph.', true);
      };
    }
    requested = key;
    message(data ? 'Arranging the complete graph…' : 'Loading every relation…');
    worker.postMessage({ action:'build', id:++request, layout, settings, mode });
  }

  function zoom(factor, x = camera.width / 2, y = camera.height / 2) {
    const normal = Math.min(camera.width, camera.height) * .4 / radius;
    const scale = Math.max(normal * .35, Math.min(normal * 18, camera.scale * factor));
    const change = scale / camera.scale;
    const dx = x - camera.width / 2;
    const dy = y - camera.height / 2;
    camera.panX = dx + (camera.panX - dx) * change;
    camera.panY = dy + (camera.panY - dy) * change;
    camera.scale = scale;
    schedule();
  }

  function coordinates(event) {
    const bounds = overlay.getBoundingClientRect();
    return [event.clientX - bounds.left, event.clientY - bounds.top];
  }

  function nearest(x, y) {
    const label = annotated.find(box => x >= box.left && x <= box.right && Math.abs(y - box.y) < 10);
    if (label) return label.index;
    let found = -1;
    let distance = 1;
    const zoom = camera.scale / (Math.min(camera.width, camera.height) * .43);
    for (let index = 0; index < data.nodes.length; index++) {
      const [a, b] = projection(index);
      const radius = Math.max(8, fullCollectionWordRadius(zoom, camera.pointScale ?? 1, data.frequencies[index] / 255) + 3);
      const squared = ((a - x) ** 2 + (b - y) ** 2) / radius ** 2;
      if (squared < distance) { distance = squared; found = index; }
    }
    return found;
  }

  function rotate(dx, dy) {
    camera.yaw += dx;
    camera.pitch = Math.max(-Math.PI / 2, Math.min(Math.PI / 2, camera.pitch + dy));
    schedule();
  }

  function orient(pose) {
    pause();
    Object.assign(camera, pose);
    schedule();
  }

  function frameSelection() {
    if (!data) return;
    pause();
    const plane = data.planes?.[selectedBook];
    const points = plane ? planeCorners(plane) : Array.from(highlighted?.hubs ?? [], projection);
    if (focus >= 0 && !plane) points.push(projection(focus));
    if (!points.length) return;
    const xs = points.map(point => point[0]);
    const ys = points.map(point => point[1]);
    const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
    const x = (minX + maxX) / 2;
    const y = (minY + maxY) / 2;
    const factor = Math.min(3.8, camera.width * .72 / Math.max(28, maxX - minX), camera.height * .72 / Math.max(28, maxY - minY));
    zoom(factor, x, y);
    camera.panX += camera.width / 2 - x;
    camera.panY += camera.height / 2 - y;
    schedule();
  }

  let lastHover = 0;
  overlay.addEventListener('pointerdown', event => {
    if (!data || Boolean(data.planes) !== (mode === 'books') || event.button !== 0) return;
    pause();
    tooltip.hidden = true;
    gesture = { id:event.pointerId, x:event.clientX, y:event.clientY, distance:0, pan:event.shiftKey === orbitEnabled };
    overlay.setPointerCapture(event.pointerId);
  });
  overlay.addEventListener('pointermove', event => {
    if (!data || Boolean(data.planes) !== (mode === 'books')) return;
    if (gesture?.id === event.pointerId) {
      const dx = event.clientX - gesture.x;
      const dy = event.clientY - gesture.y;
      gesture.x = event.clientX;
      gesture.y = event.clientY;
      gesture.distance += Math.abs(dx) + Math.abs(dy);
      if (gesture.pan) { camera.panX += dx; camera.panY += dy; schedule(); }
      else rotate(dx * .006, dy * .006);
      return;
    }
    if (event.timeStamp - lastHover < 65) return;
    lastHover = event.timeStamp;
    const [x, y] = coordinates(event);
    const index = nearest(x, y);
    tooltip.hidden = index < 0;
    if (index >= 0) {
      const [word, count] = data.nodes[index];
      tooltip.textContent = `${word} · ${format.format(count)} occurrences`;
      tooltip.style.left = `${Math.min(x + 12, camera.width - 115)}px`;
      tooltip.style.top = `${Math.max(6, y - 34)}px`;
    }
  });
  overlay.addEventListener('pointerup', event => {
    if (gesture?.id !== event.pointerId) return;
    if (gesture.distance < 4) {
      const [x,y] = coordinates(event);
      const label = bookLabels.find(box => x >= box.left && x <= box.right && Math.abs(y - box.y) < 9);
      if (label) onBook(label.index);
      else {
        const index = nearest(x,y);
        if (index >= 0) onTrace(data.nodes[index][0]);
        else onClear();
      }
    }
    gesture = undefined;
  });
  overlay.addEventListener('lostpointercapture', () => { gesture = undefined; });
  overlay.addEventListener('pointerleave', () => { tooltip.hidden = true; });
  overlay.addEventListener('wheel', event => {
    if (!data) return;
    event.preventDefault();
    pause();
    zoom(event.deltaY < 0 ? 1.15 : 1 / 1.15, ...coordinates(event));
  }, { passive:false });
  overlay.addEventListener('keydown', event => {
    if (event.key === 'Escape') { event.preventDefault(); onClear(); return; }
    if (!data) return;
    const arrows = { ArrowLeft:[-.16,0], ArrowRight:[.16,0], ArrowUp:[0,-.16], ArrowDown:[0,.16] };
    const direction = arrows[event.key];
    if (!direction && !['+', '=', '-', 'Home'].includes(event.key)) return;
    event.preventDefault();
    pause();
    if (direction && event.shiftKey === orbitEnabled) { camera.panX += direction[0]*160; camera.panY += direction[1]*160; schedule(); }
    else if (direction) rotate(...direction);
    else if (event.key === 'Home') fit();
    else zoom(event.key === '-' ? 1 / 1.3 : 1.3);
  });
  spin.disabled = true;
  spinLabel();
  spin.addEventListener('click', () => { spinning = !spinning; spinLabel(); schedule(); });
  orbit.addEventListener('click', () => {
    orbitEnabled = !orbitEnabled;
    orbit.textContent = orbitEnabled ? 'Drag to orbit' : 'Drag to pan';
    orbit.setAttribute('aria-pressed', String(orbitEnabled));
  });
  dark.addEventListener('change', () => { camera.dark = dark.matches; schedule(); });
  reducedMotion.addEventListener('change', () => { if (reducedMotion.matches) pause(); });
  document.addEventListener('visibilitychange', schedule);
  new ResizeObserver(resize).observe(overlay);
  new IntersectionObserver(([entry]) => { onscreen = entry.isIntersecting; if (onscreen) schedule(); }).observe(overlay);

  return {
    fit, zoom, pause, frameSelection,
    rotate(dx, dy) { pause(); rotate(dx,dy); },
    setActive(value) { active = value; if (value) { resize(); build(); schedule(); } },
    setMode(next) {
      if (mode === next) return;
      mode = next;
      Object.assign(camera, mode === 'books' ? bookAngle : angled);
      canvas.style.visibility = 'hidden';
      ink.clearRect(0, 0, camera.width, camera.height);
      for (const count of ['renderedEdges', 'renderedIncidences', 'renderedHubs', 'renderedBridges']) delete canvas.dataset[count];
      build();
    },
    setLayout(preset, values) { layout = preset; settings = values; build(); },
    setViewSettings({ line, speed:rotationSpeed, points }) { camera.opacity = line; camera.pointScale = points; speed = rotationSpeed; schedule(); },
    setBridgeOpacity(value) { camera.bridgeOpacity = value; schedule(); },
    setMatchedBooks(counts) { matchedBooks = counts; schedule(); },
    selectBook(index) { selectedBook = index; applySelection(); },
    select(members, word) { selected = members; selectedWord = word; applySelection(); },
    discard() {
      request++;
      worker?.terminate();
      renderer?.dispose();
      worker = renderer = data = requested = undefined;
      radius = 1;
      spin.disabled = true;
      for (const count of ['renderedEdges', 'renderedIncidences', 'renderedHubs', 'renderedBridges']) delete canvas.dataset[count];
    },
    front() { orient({ yaw:0, pitch:0 }); },
    spatialView() { orient(mode === 'books' ? bookAngle : angled); },
    top() { orient({ yaw:0, pitch:-Math.PI / 2 }); },
    side() { orient({ yaw:Math.PI / 2, pitch:0 }); },
  };
}
