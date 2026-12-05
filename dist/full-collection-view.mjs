import { createFullCollectionGL, projectFullCollectionPoint } from './full-collection-gl.mjs';

const angled = { yaw:.48, pitch:-.29 };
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

export function createFullCollectionView({ canvas, overlay, status, tooltip, spin, onTrace, onScope }) {
  const ink = overlay.getContext('2d');
  const dark = matchMedia('(prefers-color-scheme: dark)');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const camera = { ...angled, width:0, height:0, dpr:1, panX:0, panY:0, scale:1, dark:dark.matches, opacity:.9 };
  let active = false;
  let onscreen = true;
  let spinning = !reducedMotion.matches;
  let frame = 0;
  let dirty = false;
  let lastDraw = -Infinity;
  let worker, renderer, data, gesture, highlighted, selected, selectedWord;
  let layout = 'rings';
  let settings = {};
  let request = 0;
  let requested;
  let radius = 1;
  let annotated = [];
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

  function paintLabels() {
    const { width, height, dpr } = camera;
    ink.setTransform(dpr, 0, 0, dpr, 0, 0);
    ink.clearRect(0, 0, width, height);
    ink.font = '600 12px ui-monospace, monospace';
    ink.textBaseline = 'middle';
    annotated = [];
    const top = Math.min(12, data.nodes.length);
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
    if (!frame && active && onscreen && data && !document.hidden) frame = requestAnimationFrame(draw);
  }

  function draw(time) {
    frame = 0;
    if (!active || !onscreen || !data || document.hidden) return;
    const elapsed = time - lastDraw;
    if ((dirty || spinning) && elapsed >= (gesture ? 65 : 100)) {
      if (spinning) camera.yaw += Math.min(elapsed, 150) * .00023;
      const painted = renderer.render({ ...camera, focus, highlighted });
      if (painted !== false) {
        paintLabels();
        canvas.dataset.renderedEdges = String(data.edges);
        canvas.dataset.renderedIncidences = String(data.incidences);
      }
      lastDraw = time;
      dirty = painted === false;
    }
    if (dirty || spinning) frame = requestAnimationFrame(draw);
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
    highlighted = ids?.every(Number.isInteger) ? findFullRelation(data.indices, data.arities, ids) : null;
    focus = words.get(selectedWord) ?? -1;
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
    const first = !data;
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
    const key = JSON.stringify([layout, settings]);
    if (key === requested) return;
    if (!renderer) renderer = createFullCollectionGL(canvas);
    if (!renderer) {
      message('WebGL 2 is unavailable. Relation detail and book planes are available.', true);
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
    worker.postMessage({ action:'build', id:++request, layout, settings });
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
    let distance = 64;
    for (let index = 0; index < data.nodes.length; index++) {
      const [a, b] = projection(index);
      const squared = (a - x) ** 2 + (b - y) ** 2;
      if (squared < distance) { distance = squared; found = index; }
    }
    return found;
  }

  function rotate(dx, dy) {
    camera.yaw += dx;
    camera.pitch = Math.max(-1.45, Math.min(1.45, camera.pitch + dy));
    schedule();
  }

  let lastHover = 0;
  overlay.addEventListener('pointerdown', event => {
    if (!data || event.button !== 0) return;
    pause();
    tooltip.hidden = true;
    gesture = { id:event.pointerId, x:event.clientX, y:event.clientY, distance:0, pan:event.shiftKey };
    overlay.setPointerCapture(event.pointerId);
  });
  overlay.addEventListener('pointermove', event => {
    if (!data) return;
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
      const index = nearest(...coordinates(event));
      if (index >= 0) onTrace(data.nodes[index][0]);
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
    if (!data) return;
    const arrows = { ArrowLeft:[-.16,0], ArrowRight:[.16,0], ArrowUp:[0,-.16], ArrowDown:[0,.16] };
    const direction = arrows[event.key];
    if (!direction && !['+', '=', '-', 'Home'].includes(event.key)) return;
    event.preventDefault();
    pause();
    if (direction && event.shiftKey) { camera.panX += direction[0]*160; camera.panY += direction[1]*160; schedule(); }
    else if (direction) rotate(...direction);
    else if (event.key === 'Home') fit();
    else zoom(event.key === '-' ? 1 / 1.3 : 1.3);
  });
  spin.disabled = true;
  spinLabel();
  spin.addEventListener('click', () => { spinning = !spinning; spinLabel(); schedule(); });
  dark.addEventListener('change', () => { camera.dark = dark.matches; schedule(); });
  reducedMotion.addEventListener('change', () => { if (reducedMotion.matches) pause(); });
  document.addEventListener('visibilitychange', schedule);
  new ResizeObserver(resize).observe(overlay);
  new IntersectionObserver(([entry]) => { onscreen = entry.isIntersecting; if (onscreen) schedule(); }).observe(overlay);

  return {
    fit, zoom, pause,
    setActive(value) { active = value; if (value) { resize(); build(); schedule(); } },
    setLayout(preset, values) { layout = preset; settings = values; build(); },
    setOpacity(value) { camera.opacity = value; schedule(); },
    select(members, word) { selected = members; selectedWord = word; applySelection(); },
    discard() {
      request++;
      worker?.terminate();
      renderer?.dispose();
      worker = renderer = data = requested = undefined;
      radius = 1;
      spin.disabled = true;
      delete canvas.dataset.renderedEdges;
      delete canvas.dataset.renderedIncidences;
    },
    front() { pause(); Object.assign(camera, { yaw:0, pitch:0 }); schedule(); },
    spatialView() { pause(); Object.assign(camera, angled); schedule(); },
  };
}
