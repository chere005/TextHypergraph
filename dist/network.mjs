export function createNetwork({ canvas, status, tooltip, onWord }) {
  const ctx = canvas.getContext('2d');
  const view = { width: 1, height: 1, density: 1 };
  const camera = { x: 0, y: 0, scale: 1, fit: 1 };
  const extent = 1050;
  let model, positions, overview, worker, frame, drag, selected;
  let trace = [];
  const ink = ['#526799', '#6f9fd0', '#78bfcb', '#a3eee2'];
  let lookup = new Map();

  function projected(index) {
    return [positions[index * 2] * camera.scale + camera.x, positions[index * 2 + 1] * camera.scale + camera.y];
  }

  function makeOverview() {
    const buffer = document.createElement('canvas');
    buffer.width = buffer.height = 2600;
    const painter = buffer.getContext('2d');
    const scale = buffer.width / (extent * 2);
    painter.setTransform(scale, 0, 0, scale, buffer.width / 2, buffer.height / 2);
    const paths = ink.map(() => new Path2D());
    for (const [from, to, count] of model.transitions) {
      const [x1, y1, x2, y2] = [positions[from * 2], positions[from * 2 + 1], positions[to * 2], positions[to * 2 + 1]];
      const band = Math.min(paths.length - 1, Math.floor(Math.log2(count) / 2));
      const path = paths[band];
      const length = Math.hypot(x2 - x1, y2 - y1);
      if (!length) {
        path.moveTo(x1 + 16, y1);
        path.arc(x1 + 8, y1, 8, 0, 2 * Math.PI);
      } else {
        const bend = Math.min(24, length * 0.12);
        path.moveTo(x1, y1);
        path.quadraticCurveTo((x1 + x2) / 2 - (y2 - y1) * bend / length,
          (y1 + y2) / 2 + (x2 - x1) * bend / length, x2, y2);
      }
    }
    ink.forEach((color, index) => {
      painter.strokeStyle = color;
      painter.globalAlpha = model.words.length < 120 ? 0.48 + index * 0.12 : 0.19 + index * 0.12;
      painter.lineWidth = model.words.length < 120 ? 3.1 + index * 0.65 : 1.5 + index * 0.32;
      painter.stroke(paths[index]);
    });
    return buffer;
  }

  function drawTrace() {
    if (trace.length < 2) return;
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#eacb90';
    ctx.lineJoin = 'round';
    ctx.setLineDash(trace.observed ? [] : [7, 5]);
    for (let index = 1; index < trace.length; index++) {
      const [x1, y1] = projected(trace[index - 1]);
      const [x2, y2] = projected(trace[index]);
      const angle = Math.atan2(y2 - y1, x2 - x1);
      const tx = x1 + (x2 - x1) * 0.68;
      const ty = y1 + (y2 - y1) * 0.68;
      ctx.beginPath();
      if (trace[index - 1] === trace[index]) ctx.arc(x1 + 8, y1 - 7, 10, 0, Math.PI * 2);
      else {
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.moveTo(tx - 8 * Math.cos(angle - 0.62), ty - 8 * Math.sin(angle - 0.62));
        ctx.lineTo(tx, ty);
        ctx.lineTo(tx - 8 * Math.cos(angle + 0.62), ty - 8 * Math.sin(angle + 0.62));
      }
      ctx.stroke();
    }
    ctx.setLineDash([]);
  }

  function draw() {
    frame = null;
    const { width, height, density } = view;
    ctx.setTransform(density, 0, 0, density, 0, 0);
    ctx.clearRect(0, 0, width, height);
    if (!positions || !overview) return;
    ctx.globalAlpha = trace.length ? 0.48 : 1;
    ctx.drawImage(overview, camera.x - extent * camera.scale, camera.y - extent * camera.scale,
      extent * 2 * camera.scale, extent * 2 * camera.scale);
    ctx.globalAlpha = 1;
    drawTrace();
    const memberSet = new Set(trace);
    if (selected !== null) memberSet.add(selected);
    const candidates = new Set(memberSet);
    const radiusScale = model.words.length < 120 ? 1 : Math.min(1, Math.sqrt(camera.scale / 0.35));
    for (const [index, [, occurrences]] of model.words.entries()) {
      const [x, y] = projected(index);
      if (x < -6 || x > width + 6 || y < -6 || y > height + 6) continue;
      const highlighted = memberSet.has(index);
      const radius = highlighted ? 4.5 : (model.words.length < 120 ? 2.4 : Math.min(2.8, 0.75 + 0.28 * Math.log2(1 + occurrences)) * radiusScale);
      ctx.fillStyle = highlighted ? '#f2daad' : '#a6e6e6';
      ctx.globalAlpha = highlighted || !trace.length ? 0.88 : 0.45;
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.fill();
      if (candidates.size < (model.words.length < 100 || camera.scale > camera.fit * 4 ? 52 : 12)) candidates.add(index);
    }
    ctx.globalAlpha = 1;
    ctx.font = '600 12px ui-monospace,monospace';
    ctx.lineJoin = 'round';
    const labels = [];
    for (const index of candidates) {
      const [x, y] = projected(index);
      if (x < -6 || x > width - 14 || y < 12 || y > height + 6) continue;
      const word = model.words[index][0];
      const labelWidth = ctx.measureText(word).width;
      if (!memberSet.has(index) && labels.some(box => Math.abs(y - box.y) < 14 && x < box.right && x + labelWidth + 8 > box.left)) continue;
      labels.push({ y, left: x, right: x + labelWidth + 8 });
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#131424';
      ctx.strokeText(word, x + 5, y - 5);
      ctx.fillStyle = memberSet.has(index) ? '#f2daad' : '#e2f4ff';
      ctx.fillText(word, x + 5, y - 5);
    }
  }

  function redraw() { if (!frame) frame = requestAnimationFrame(draw); }

  function fit() {
    if (!positions?.length) return;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (let i = 0; i < positions.length; i += 2) {
      minX = Math.min(minX, positions[i]);
      maxX = Math.max(maxX, positions[i]);
      minY = Math.min(minY, positions[i + 1]);
      maxY = Math.max(maxY, positions[i + 1]);
    }
    camera.fit = Math.min(view.width / Math.max(140, maxX - minX + 280), view.height / Math.max(140, maxY - minY + 240));
    camera.scale = camera.fit;
    camera.x = view.width / 2 - (minX + maxX) * camera.scale / 2;
    camera.y = view.height / 2 - (minY + maxY) * camera.scale / 2;
    redraw();
  }

  function zoom(factor, x = view.width / 2, y = view.height / 2) {
    if (!positions) return;
    const scale = Math.min(camera.fit * 40, Math.max(camera.fit * 0.48, camera.scale * factor));
    camera.x = x - (x - camera.x) * scale / camera.scale;
    camera.y = y - (y - camera.y) * scale / camera.scale;
    camera.scale = scale;
    redraw();
  }

  function size() {
    const { width, height } = canvas.getBoundingClientRect();
    const density = Math.min(2, devicePixelRatio || 1);
    camera.x += (width - view.width) / 2;
    camera.y += (height - view.height) / 2;
    Object.assign(view, { width, height, density });
    canvas.width = Math.round(width * density);
    canvas.height = Math.round(height * density);
    redraw();
  }

  function load(graph) {
    worker?.terminate();
    model = graph;
    lookup = new Map(model.words.map(([word], index) => [word, index]));
    positions = overview = null;
    selected = null;
    trace = [];
    redraw();
    if (!model.words.length) {
      status.textContent = 'No words in this text.';
      return;
    }
    status.textContent = 'Arranging the graph…';
    worker = new Worker('./layout.js');
    worker.onmessage = event => {
      positions = event.data.positions;
      overview = makeOverview();
      worker.terminate();
      worker = null;
      status.textContent = '';
      fit();
    };
    worker.onerror = () => { status.textContent = 'The network could not be drawn.'; };
    worker.postMessage({ size: model.words.length, edges: model.edges.map(edge => edge.slice(0, 2)) });
  }

  function select(word, center = false) {
    selected = lookup.get(word) ?? null;
    if (center && selected !== null && positions) {
      camera.scale = Math.max(camera.scale, camera.fit * 1.65);
      camera.x = view.width / 2 - positions[selected * 2] * camera.scale;
      camera.y = view.height / 2 - positions[selected * 2 + 1] * camera.scale;
    }
    redraw();
  }

  function highlight(words, observed = true) {
    trace = words.map(word => lookup.get(word)).filter(index => index !== undefined);
    trace.observed = observed;
    redraw();
  }

  function at(event) {
    const bounds = canvas.getBoundingClientRect();
    return [event.clientX - bounds.left, event.clientY - bounds.top];
  }

  function nearest(x, y) {
    let distance = 11;
    let word = '';
    for (let index = 0; index < model.words.length; index++) {
      const [px, py] = projected(index);
      const delta = Math.hypot(px - x, py - y);
      if (delta < distance) {
        distance = delta;
        word = model.words[index][0];
      }
    }
    return word;
  }

  canvas.addEventListener('pointerdown', event => {
    if (!positions || !event.isPrimary || event.button !== 0) return;
    const [x, y] = at(event);
    drag = { id: event.pointerId, x, y, panX: camera.x, panY: camera.y };
    canvas.setPointerCapture(event.pointerId);
    canvas.dataset.dragging = 'true';
    tooltip.hidden = true;
  });
  canvas.addEventListener('pointermove', event => {
    if (!positions) return;
    const [x, y] = at(event);
    if (drag?.id === event.pointerId) {
      camera.x = drag.panX + x - drag.x;
      camera.y = drag.panY + y - drag.y;
      redraw();
    } else if (event.pointerType === 'mouse') {
      const word = nearest(x, y);
      tooltip.hidden = !word;
      tooltip.textContent = word;
      tooltip.style.left = Math.min(x + 6, view.width - 100) + 'px';
      tooltip.style.top = Math.max(5, y - 30) + 'px';
    }
  });
  canvas.addEventListener('pointerup', event => {
    if (drag?.id !== event.pointerId) return;
    const [x, y] = at(event);
    const moved = Math.hypot(x - drag.x, y - drag.y) > 5;
    drag = null;
    delete canvas.dataset.dragging;
    if (!moved) {
      const word = nearest(x, y);
      if (word) {
        select(word);
        onWord(word);
      }
    }
  });
  canvas.addEventListener('pointercancel', () => { drag = null; delete canvas.dataset.dragging; });
  canvas.addEventListener('pointerleave', () => { tooltip.hidden = true; });
  canvas.addEventListener('wheel', event => {
    if (document.activeElement !== canvas && !event.ctrlKey && !event.metaKey) return;
    event.preventDefault();
    zoom(event.deltaY < 0 ? 1.17 : 1 / 1.17, ...at(event));
  }, { passive: false });
  canvas.addEventListener('keydown', event => {
    const steps = { ArrowLeft: [35, 0], ArrowRight: [-35, 0], ArrowUp: [0, 35], ArrowDown: [0, -35] };
    if (event.key === '0') fit();
    else if (event.key === '+' || event.key === '=') zoom(1.4);
    else if (event.key === '-') zoom(1 / 1.4);
    else if (steps[event.key]) {
      camera.x += steps[event.key][0];
      camera.y += steps[event.key][1];
      redraw();
    } else return;
    event.preventDefault();
  });
  new ResizeObserver(size).observe(canvas);
  return { load, zoom, fit, select, highlight };
}
