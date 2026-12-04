import { createOrbitWires, orbitDistance } from './orbit-wires.mjs';

const layouts = new Set(['force', 'rings', 'layers', 'grid']);

export function createNetwork({ canvas, status, tooltip, onWord, orbit, emptyMessage = 'No words in this text.' }) {
  const ctx = canvas.getContext('2d');
  const view = { width: 1, height: 1, density: 1 };
  const camera = { x: 0, y: 0, scale: 1, fit: 1 };
  const orientation = { yaw: 0, pitch: 0 };
  const extent = 1050;
  let model, positions, overview, worker, frame, drag, selected;
  let flat, spatial, rotated, wire, fallbackWires, pendingOrientation;
  let orbitEnabled = false;
  let layout = 'force';
  let selfLinks = [];
  let trace = [];
  const ink = ['#526799', '#6f9fd0', '#78bfcb', '#a3eee2'];
  let lookup = new Map();

  function projected(index) {
    return [positions[index * 2] * camera.scale + camera.x, positions[index * 2 + 1] * camera.scale + camera.y];
  }

  function makePaths(curved) {
    const paths = ink.map(() => new Path2D());
    for (const [from, to, count] of model.transitions) {
      const [x1, y1, x2, y2] = [positions[from * 2], positions[from * 2 + 1], positions[to * 2], positions[to * 2 + 1]];
      const band = Math.min(paths.length - 1, Math.floor(Math.log2(count) / 2));
      const path = paths[band];
      const length = Math.hypot(x2 - x1, y2 - y1);
      if (!length) {
        path.moveTo(x1 + 16, y1);
        path.arc(x1 + 8, y1, 8, 0, 2 * Math.PI);
      } else if (curved) {
        const bend = Math.min(24, length * 0.12);
        path.moveTo(x1, y1);
        path.quadraticCurveTo((x1 + x2) / 2 - (y2 - y1) * bend / length,
          (y1 + y2) / 2 + (x2 - x1) * bend / length, x2, y2);
      } else {
        path.moveTo(x1, y1);
        path.lineTo(x2, y2);
      }
    }
    return paths;
  }

  function makeOverview() {
    const buffer = document.createElement('canvas');
    buffer.width = buffer.height = 2600;
    const painter = buffer.getContext('2d');
    const scale = buffer.width / (extent * 2);
    painter.setTransform(scale, 0, 0, scale, buffer.width / 2, buffer.height / 2);
    const paths = makePaths(!model.nodeKinds);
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
    if (trace.incidence) {
      drawIncidenceTrace();
      return;
    }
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

  function drawIncidenceTrace() {
    const [x, y] = projected(trace[0]);
    const members = new Map();
    for (let order = 1; order < trace.length; order++) {
      const member = trace[order];
      if (!members.has(member)) members.set(member, []);
      members.get(member).push(order);
    }
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#eacb90';
    ctx.beginPath();
    for (const member of members.keys()) {
      const [mx, my] = projected(member);
      ctx.moveTo(x, y);
      ctx.lineTo(mx, my);
    }
    ctx.stroke();
    ctx.font = '600 11px ui-monospace,monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#131424';
    ctx.fillStyle = '#f2daad';
    for (const [member, order] of members) {
      const [mx, my] = projected(member);
      const text = order.join(',');
      const tx = (x + mx) / 2;
      const ty = (y + my) / 2;
      ctx.strokeText(text, tx, ty);
      ctx.fillText(text, tx, ty);
    }
    ctx.textAlign = 'start';
    ctx.textBaseline = 'alphabetic';
  }

  function draw() {
    frame = null;
    const { width, height, density } = view;
    ctx.setTransform(density, 0, 0, density, 0, 0);
    ctx.clearRect(0, 0, width, height);
    if (!positions || !overview) return;
    if (pendingOrientation) applyOrientation();
    ctx.globalAlpha = trace.length ? 0.48 : 1;
    if (positions === flat) {
      orbit.wires.hidden = true;
      ctx.drawImage(overview, camera.x - extent * camera.scale, camera.y - extent * camera.scale,
        extent * 2 * camera.scale, extent * 2 * camera.scale);
    } else {
      orbit.wires.hidden = !(wire?.draw(orientation, camera, view));
      orbit.wires.style.opacity = ctx.globalAlpha;
      if (orbit.wires.hidden) drawFallbackWires();
      else drawSelfLinks();
    }
    ctx.globalAlpha = 1;
    drawTrace();
    const memberSet = new Set(trace);
    if (selected !== null) memberSet.add(selected);
    const candidates = new Set(memberSet);
    const dots = new Path2D();
    const highlights = new Path2D();
    const hubs = model.nodeKinds ? new Path2D() : null;
    const activeHubs = hubs ? new Path2D() : null;
    const radiusScale = model.words.length < 120 ? 1 : Math.min(1, Math.sqrt(camera.scale / 0.35));
    for (const [index, [, occurrences]] of model.words.entries()) {
      const [x, y] = projected(index);
      if (x < -6 || x > width + 6 || y < -6 || y > height + 6) continue;
      const highlighted = memberSet.has(index);
      if (model.nodeKinds?.[index] === 1) {
        const radius = highlighted ? 7 : 5.5;
        const path = highlighted ? activeHubs : hubs;
        path.moveTo(x, y - radius);
        path.lineTo(x + radius, y);
        path.lineTo(x, y + radius);
        path.lineTo(x - radius, y);
        path.closePath();
      } else {
        const radius = highlighted ? 4.5 : model.nodeKinds ? 3.4 : (model.words.length < 120 ? 2.4 : Math.min(2.8, 0.75 + 0.28 * Math.log2(1 + occurrences)) * radiusScale);
        const path = highlighted ? highlights : dots;
        path.moveTo(x + radius, y);
        path.arc(x, y, radius, 0, Math.PI * 2);
      }
      if (hubs || candidates.size < (model.words.length < 100 || camera.scale > camera.fit * 4 ? 52 : 12)) candidates.add(index);
    }
    ctx.fillStyle = '#a6e6e6';
    ctx.globalAlpha = trace.length ? 0.45 : 0.88;
    ctx.fill(dots);
    ctx.fillStyle = '#f2daad';
    ctx.globalAlpha = 0.88;
    ctx.fill(highlights);
    if (hubs) {
      ctx.fillStyle = '#d5a66b';
      ctx.globalAlpha = trace.length ? 0.6 : 0.94;
      ctx.fill(hubs);
      ctx.fillStyle = '#ffe4ac';
      ctx.globalAlpha = 1;
      ctx.fill(activeHubs);
    }
    ctx.globalAlpha = 1;
    ctx.font = '600 12px ui-monospace,monospace';
    ctx.lineJoin = 'round';
    const labels = [];
    for (const index of candidates) {
      const [x, y] = projected(index);
      if (x < -6 || x > width - 14 || y < 12 || y > height + 6) continue;
      const [key, , display] = model.words[index];
      const title = display ?? key;
      const word = hubs && title.length > 28 ? title.slice(0, 27) + '…' : title;
      const labelWidth = ctx.measureText(word).width;
      const labelX = hubs ? Math.max(5, Math.min(x + 7, width - labelWidth - 5)) : x + 5;
      const left = hubs ? labelX : x;
      const right = labelX + labelWidth + 3;
      if ((!memberSet.has(index) || hubs) && labels.some(box => Math.abs(y - box.y) < 14 && left < box.right && right > box.left)) continue;
      labels.push({ y, left, right });
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#131424';
      ctx.strokeText(word, labelX, y - 5);
      ctx.fillStyle = memberSet.has(index) || model.nodeKinds?.[index] === 1 ? '#f2daad' : '#e2f4ff';
      ctx.fillText(word, labelX, y - 5);
    }
  }

  function redraw() { if (!frame) frame = requestAnimationFrame(draw); }

  function drawFallbackWires() {
    fallbackWires ??= makePaths(false);
    ctx.save();
    ctx.translate(camera.x, camera.y);
    ctx.scale(camera.scale, camera.scale);
    const alpha = ctx.globalAlpha;
    ink.forEach((color, index) => {
      ctx.strokeStyle = color;
      ctx.globalAlpha = alpha * (0.2 + index * 0.13);
      ctx.lineWidth = (0.7 + index * 0.14) / camera.scale;
      ctx.stroke(fallbackWires[index]);
    });
    ctx.restore();
  }

  function drawSelfLinks() {
    ctx.save();
    ctx.strokeStyle = ink[0];
    ctx.globalAlpha *= 0.5;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (const index of selfLinks) {
      const [x, y] = projected(index);
      ctx.moveTo(x + 8, y);
      ctx.arc(x + 4, y, 4, 0, 2 * Math.PI);
    }
    ctx.stroke();
    ctx.restore();
  }

  function rotate(yaw, pitch) {
    if (!spatial) return;
    pendingOrientation = { yaw: yaw % (Math.PI * 2), pitch: Math.max(-1.4, Math.min(1.4, pitch)) };
    redraw();
  }

  function applyOrientation() {
    if (!pendingOrientation) return;
    const anchor = selected ?? trace[0];
    const before = anchor === undefined ? null : projected(anchor);
    Object.assign(orientation, pendingOrientation);
    pendingOrientation = null;
    fallbackWires = null;
    if (orientation.yaw || orientation.pitch) {
      const cy = Math.cos(orientation.yaw), sy = Math.sin(orientation.yaw);
      const cp = Math.cos(orientation.pitch), sp = Math.sin(orientation.pitch);
      for (let index = 0; index < spatial.length; index += 3) {
        const x = spatial[index], y = spatial[index + 1], z = spatial[index + 2];
        const rx = x * cy + z * sy;
        const rz = -x * sy + z * cy;
        const ry = y * cp - rz * sp;
        const perspective = orbitDistance / (orbitDistance - (y * sp + rz * cp));
        const point = index / 3 * 2;
        rotated[point] = rx * perspective;
        rotated[point + 1] = ry * perspective;
      }
      positions = rotated;
    } else positions = flat;
    if (before) {
      const after = projected(anchor);
      camera.x += before[0] - after[0];
      camera.y += before[1] - after[1];
    }
  }

  function rotateBy(yaw, pitch) {
    const current = pendingOrientation ?? orientation;
    rotate(current.yaw + yaw, current.pitch + pitch);
  }

  function setOrbitMode(enabled) {
    orbitEnabled = enabled;
    canvas.dataset.orbit = String(enabled);
    orbit.toggle.setAttribute('aria-pressed', String(enabled));
    orbit.help.textContent = enabled
      ? 'Drag or use the arrow keys to rotate. Select Rotate again to pan.'
      : 'Drag to pan. Use Rotate to orbit, or hold Shift and drag.';
  }

  function updateControls() {
    for (const button of [orbit.toggle, orbit.left, orbit.right, orbit.front]) button.disabled = !spatial;
    orbit.frame.disabled = !positions || (!trace.length && selected === null);
  }

  function fit(selection) {
    if (!positions?.length) return;
    applyOrientation();
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (let index = 0; index < (selection?.length ?? positions.length / 2); index++) {
      const i = (selection ? selection[index] : index) * 2;
      minX = Math.min(minX, positions[i]);
      maxX = Math.max(maxX, positions[i]);
      minY = Math.min(minY, positions[i + 1]);
      maxY = Math.max(maxY, positions[i + 1]);
    }
    const scale = Math.min(view.width / (maxX - minX + (selection ? 120 : 280)),
      view.height / (maxY - minY + (selection ? 120 : 240)));
    if (!selection) camera.fit = scale;
    camera.scale = Math.min(scale, camera.fit * 40);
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
    worker = null;
    wire?.dispose();
    orbit.wires.hidden = true;
    model = graph;
    lookup = new Map(model.words.map(([word], index) => [word, index]));
    flat = positions = spatial = rotated = overview = wire = pendingOrientation = fallbackWires = null;
    orientation.yaw = orientation.pitch = 0;
    drag = null;
    delete canvas.dataset.dragging;
    tooltip.hidden = true;
    selected = null;
    trace = [];
    setOrbitMode(false);
    updateControls();
    redraw();
    if (!model.words.length) {
      status.textContent = emptyMessage;
      return;
    }
    arrange();
  }

  function arrange() {
    worker?.terminate();
    status.textContent = 'Arranging the graph…';
    const currentWorker = worker = new Worker('./layout.js');
    currentWorker.onmessage = event => {
      if (worker !== currentWorker) return;
      wire?.dispose();
      flat = positions = event.data.positions;
      spatial = event.data.spatial;
      rotated = new Float32Array(positions.length);
      fallbackWires = null;
      wire = spatial ? createOrbitWires(orbit.wires, spatial, model.transitions) : null;
      selfLinks = model.transitions.filter(([from, to]) => from === to).map(([from]) => from);
      overview = makeOverview();
      currentWorker.terminate();
      worker = null;
      status.textContent = '';
      if (orientation.yaw || orientation.pitch) pendingOrientation ??= { ...orientation };
      updateControls();
      fit();
    };
    currentWorker.onerror = () => {
      if (worker !== currentWorker) return;
      currentWorker.terminate();
      worker = null;
      status.textContent = 'The network could not be drawn.';
    };
    currentWorker.postMessage({ size: model.words.length, edges: model.edges.map(edge => edge.slice(0, 2)),
      preset: layout, weights: model.words.map(([, count]) => count), kinds: model.nodeKinds });
  }

  function setLayout(name) {
    if (!layouts.has(name) || layout === name) return;
    layout = name;
    if (model?.words.length) arrange();
  }

  function select(word, center = false) {
    selected = lookup.get(word) ?? null;
    if (center && selected !== null && positions) {
      applyOrientation();
      camera.scale = Math.max(camera.scale, camera.fit * 1.65);
      camera.x = view.width / 2 - positions[selected * 2] * camera.scale;
      camera.y = view.height / 2 - positions[selected * 2 + 1] * camera.scale;
    }
    updateControls();
    redraw();
  }

  function highlight(words, observed = true, { incidence = false } = {}) {
    trace = words.map(word => lookup.get(word)).filter(index => index !== undefined);
    trace.observed = observed;
    trace.incidence = incidence;
    updateControls();
    redraw();
  }

  function at(event) {
    const bounds = canvas.getBoundingClientRect();
    return [event.clientX - bounds.left, event.clientY - bounds.top];
  }

  function nearest(x, y) {
    let distance = 121;
    let word = '';
    for (let index = 0; index < model.words.length; index++) {
      const dx = positions[index * 2] * camera.scale + camera.x - x;
      const dy = positions[index * 2 + 1] * camera.scale + camera.y - y;
      const delta = dx * dx + dy * dy;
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
    applyOrientation();
    drag = {
      id: event.pointerId, x, y, panX: camera.x, panY: camera.y,
      rotates: orbitEnabled || event.shiftKey, yaw: orientation.yaw, pitch: orientation.pitch, moved: false,
    };
    canvas.setPointerCapture(event.pointerId);
    canvas.dataset.dragging = 'true';
    tooltip.hidden = true;
  });
  canvas.addEventListener('pointermove', event => {
    if (!positions) return;
    const [x, y] = at(event);
    if (drag?.id === event.pointerId) {
      const dx = x - drag.x, dy = y - drag.y;
      drag.moved ||= dx * dx + dy * dy > 25;
      if (!drag.moved) return;
      if (drag.rotates) rotate(drag.yaw + dx * 0.008, drag.pitch + dy * 0.008);
      else {
        camera.x = drag.panX + dx;
        camera.y = drag.panY + dy;
        redraw();
      }
    } else if (event.pointerType === 'mouse') {
      applyOrientation();
      const word = nearest(x, y);
      tooltip.hidden = !word;
      tooltip.textContent = model.words[lookup.get(word)]?.[2] ?? word;
      tooltip.style.left = Math.min(x + 6, view.width - 100) + 'px';
      tooltip.style.top = Math.max(5, y - 30) + 'px';
    }
  });
  canvas.addEventListener('pointerup', event => {
    if (drag?.id !== event.pointerId) return;
    const [x, y] = at(event);
    const moved = drag.moved || Math.hypot(x - drag.x, y - drag.y) > 5;
    drag = null;
    delete canvas.dataset.dragging;
    if (!moved) {
      applyOrientation();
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
      const [x, y] = steps[event.key];
      if (orbitEnabled || event.shiftKey) rotateBy(-x * 0.008, -y * 0.008);
      else {
        camera.x += x;
        camera.y += y;
        redraw();
      }
    } else return;
    event.preventDefault();
  });
  orbit.toggle.addEventListener('click', () => setOrbitMode(!orbitEnabled));
  const step = Math.PI / 9;
  orbit.left.addEventListener('click', () => rotateBy(-step, 0));
  orbit.right.addEventListener('click', () => rotateBy(step, 0));
  orbit.front.addEventListener('click', () => { rotate(0, 0); fit(); });
  orbit.frame.addEventListener('click', () => fit(trace.length ? trace : [selected]));
  orbit.wires.addEventListener('webglcontextlost', redraw);
  orbit.wires.addEventListener('webglcontextrestored', redraw);
  new ResizeObserver(size).observe(canvas);
  return { load, setLayout, zoom, fit: () => fit(), select, highlight };
}
