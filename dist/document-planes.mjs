import { orbitDistance } from './orbit-wires.mjs';
import { occurrenceStrength } from './occurrence-size.mjs';

const spatialPose = { yaw: -0.58, pitch: 0.39 };
const frontPose = { yaw: 0, pitch: 0 };
const spinSpeed = 0.07;
const halfWidth = 490;
const halfHeight = 305;
const cornerOffsets = [[-halfWidth, -halfHeight], [halfWidth, -halfHeight], [halfWidth, halfHeight], [-halfWidth, halfHeight]];
const countFormat = new Intl.NumberFormat();
const palette = {
  dark: { surface: '#101723', glow: '#202f46', labels: '#dbe6f8', muted: '#adc1d7',
    outline: '#0e1520', groups: ['#79addf', '#d8a6b9', '#9ec7ac', '#aca5e6'],
    focus: '#7be6d5', selected: '#ffcf85', track: '#d0fdf5' },
  light: { surface: '#ecf1f9', glow: '#fbfcff', labels: '#26394e', muted: '#415870',
    outline: '#f3f6fb', groups: ['#38679b', '#a45c77', '#538168', '#696394'],
    focus: '#15766b', selected: '#935625', track: '#136c60' },
};

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const positiveCount = value => Number.isFinite(value) && value > 0 ? value : 0;

export function sharedDocumentLinks(counts, links) {
  if (Array.isArray(links)) {
    const result = [];
    const seen = new Set();
    for (const link of links) {
      const [from, to] = Array.isArray(link) ? link : [link?.from, link?.to];
      if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from === to
        || !positiveCount(counts[from]) || !positiveCount(counts[to])) continue;
      const key = from < to ? from + ':' + to : to + ':' + from;
      if (seen.has(key)) continue;
      seen.add(key);
      result.push([from, to]);
    }
    return result;
  }
  const result = [];
  let previous = -1;
  for (let index = 0; index < counts.length; index++) {
    if (!positiveCount(counts[index])) continue;
    if (previous >= 0) result.push([previous, index]);
    previous = index;
  }
  return result;
}

function projector({ yaw, pitch }) {
  const cy = Math.cos(yaw), sy = Math.sin(yaw);
  const cp = Math.cos(pitch), sp = Math.sin(pitch);
  return (x, y, z) => {
    const rx = x * cy + z * sy;
    const rz = z * cy - x * sy;
    const ry = y * cp - rz * sp;
    const depth = y * sp + rz * cp;
    const scale = yaw || pitch ? orbitDistance / (orbitDistance - depth) : 1;
    return { x: rx * scale, y: ry * scale, depth };
  };
}

function segmentDistance(x, y, first, second) {
  const dx = second.x - first.x;
  const dy = second.y - first.y;
  const fraction = clamp(((x - first.x) * dx + (y - first.y) * dy) / (dx * dx + dy * dy || 1), 0, 1);
  return Math.hypot(x - first.x - dx * fraction, y - first.y - dy * fraction);
}

function inside(x, y, corners) {
  let direction = 0;
  for (let index = 0; index < corners.length; index++) {
    const first = corners[index];
    const next = corners[(index + 1) % corners.length];
    const sign = Math.sign((next.x - first.x) * (y - first.y) - (next.y - first.y) * (x - first.x));
    if (sign && direction && sign !== direction) return false;
    if (sign) direction = sign;
  }
  return Boolean(direction);
}

function planePath(ctx, corners) {
  ctx.beginPath();
  ctx.moveTo(corners[0].x, corners[0].y);
  for (const point of corners.slice(1)) ctx.lineTo(point.x, point.y);
  ctx.closePath();
}

export function createDocumentPlanes({ canvas, tooltip, onDocument, onClear, spin, orbit }) {
  const ctx = canvas.getContext('2d');
  const theme = matchMedia('(prefers-color-scheme: light)');
  const motion = spin && matchMedia('(prefers-reduced-motion: reduce)');
  let docs = [];
  let counts = [];
  let connections = [];
  let groups = new Map();
  let selected = -1;
  let hovered = -1;
  let spread = 55;
  let depth = 65;
  let layout = 'force';
  let lineVisibility = .9, pointScale = 1, rotationSpeed = 1;
  let pose = { ...spatialPose };
  let width = 1, height = 1, density = 1;
  let scale = 1, centerX = 0, centerY = 0, magnification = 1, panX = 0, panY = 0;
  let drag;
  let frame;
  let spinFrame = false;
  let spinEnabled = Boolean(motion && !motion.matches);
  let spinTime = null;
  let onScreen = false;
  let faces = [];
  let labels = [];
  let maximum = 1;
  let orbitEnabled = true;
  tooltip.hidden = true;

  function geometry() {
    const project = projector(pose);
    const lateralX = 110 + 3.7 * spread;
    const lateralY = 130 + 2.5 * spread;
    const thickness = 15.7 * depth;
    const columns = Math.ceil(Math.sqrt(docs.length));
    const rows = Math.ceil(docs.length / columns);
    return docs.map((doc, index) => {
      const order = docs.length < 2 ? 0 : index / (docs.length - 1) - 0.5;
      let x = order * lateralX;
      let y = order * lateralY;
      if (layout === 'rings' && docs.length > 1) {
        const angle = index * 2 * Math.PI / docs.length;
        x = Math.cos(angle) * lateralX;
        y = Math.sin(angle) * lateralY;
      } else if (layout === 'layers') {
        x = y = 0;
      } else if (layout === 'grid') {
        x = (index % columns - (columns - 1) / 2) * lateralX;
        y = (Math.floor(index / columns) - (rows - 1) / 2) * lateralY;
      }
      const z = -order * thickness;
      return { index, doc, middle:project(x, y, z),
        corners:cornerOffsets.map(([dx, dy]) => project(x + dx, y + dy, z)),
        marker:project(x - halfWidth * 0.18, y, z) };
    });
  }

  function frameGeometry(planes) {
    if (planes.length) {
      let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
      for (const { corners } of planes) {
        for (const point of corners) {
          left = Math.min(left, point.x);
          right = Math.max(right, point.x);
          top = Math.min(top, point.y);
          bottom = Math.max(bottom, point.y);
        }
      }
      const marginX = width < 580 ? 40 : 100;
      const marginY = 48;
      scale = Math.max(0.02, Math.min((width - marginX) / Math.max(1, right - left), (height - marginY) / Math.max(1, bottom - top)));
      centerX = (left + right) / 2;
      centerY = (top + bottom) / 2;
    }
  }

  function fitBounds(reset = false) {
    frameGeometry(geometry());
    if (reset) {
      magnification = 1;
      panX = panY = 0;
    }
    redraw();
  }

  function setPose(next) {
    pose = { ...next };
    hideHover();
    fitBounds(true);
  }

  function changeZoom(factor, x = width / 2, y = height / 2) {
    const next = clamp(magnification * factor, 0.5, 6);
    const ratio = next / magnification;
    panX = x - width / 2 - (x - width / 2 - panX) * ratio;
    panY = y - height / 2 - (y - height / 2 - panY) * ratio;
    magnification = next;
    redraw();
  }

  function screen(point) {
    return { x:(point.x - centerX) * scale * magnification + width / 2 + panX,
      y:(point.y - centerY) * scale * magnification + height / 2 + panY };
  }

  function drawLabel(face, colors, preferred = false) {
    const title = preferred ? face.doc.title : face.doc.shortTitle ?? face.doc.title;
    ctx.font = preferred ? '650 13px system-ui, sans-serif' : '550 11px system-ui, sans-serif';
    const length = Math.min(ctx.measureText(title).width, width - 16);
    const anchor = face.corners.reduce((right, point) => point.x > right.x ? point : right);
    const x = clamp(anchor.x + 6, 7, width - length - 7);
    const y = clamp(anchor.y + 3, 15, height - 9);
    const box = { x:x - 2, y:y - 12, width:length + 5, height:16, index:face.index };
    if (!preferred && labels.some(other => box.x < other.x + other.width && box.x + box.width > other.x
      && box.y < other.y + other.height && box.y + box.height > other.y)) return;
    ctx.lineWidth = preferred ? 5 : 4;
    ctx.lineJoin = 'round';
    ctx.strokeStyle = colors.outline;
    ctx.fillStyle = preferred ? colors.selected : counts[face.index] ? colors.labels : colors.muted;
    ctx.strokeText(title, x, y, length);
    ctx.fillText(title, x, y, length);
    labels.push(box);
  }

  function render(time) {
    const idleFrame = spinFrame;
    frame = undefined;
    spinFrame = false;
    const spinning = canSpin();
    if (spinning && spinTime === null) spinTime = time;
    const elapsed = spinning ? time - spinTime : 0;
    if (idleFrame && elapsed < 28) {
      scheduleSpin();
      return;
    }
    if (spinning) {
      spinTime = time;
      pose.yaw = (pose.yaw + rotationSpeed * spinSpeed * Math.min(elapsed, 100) / 1000) % (2 * Math.PI);
    }
    const colors = theme.matches ? palette.light : palette.dark;
    ctx.setTransform(density, 0, 0, density, 0, 0);
    const background = ctx.createLinearGradient(0, 0, width, height);
    background.addColorStop(0, colors.glow);
    background.addColorStop(1, colors.surface);
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, width, height);
    faces = [];
    labels = [];
    if (!docs.length) {
      ctx.fillStyle = colors.muted;
      ctx.font = '14px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('No documents to show.', width / 2, height / 2);
      ctx.textAlign = 'start';
      return;
    }

    const planes = geometry();
    if (spinning && elapsed > 0) frameGeometry(planes);
    for (const face of planes) {
      const count = counts[face.index];
      faces.push({ ...face, corners:face.corners.map(screen), marker:screen(face.marker),
        radius:count ? pointScale * (3 + 5 * occurrenceStrength(count, maximum)) : 0 });
    }
    const ordered = faces.slice().sort((a, b) => a.middle.depth - b.middle.depth);
    for (const face of ordered) {
      const { index, doc, corners } = face;
      const active = index === selected || index === hovered;
      ctx.fillStyle = colors.groups[groups.get(doc.group) % colors.groups.length];
      ctx.strokeStyle = active ? colors.selected : ctx.fillStyle;
      ctx.lineWidth = active ? 1.7 : 0.85;
      planePath(ctx, corners);
      ctx.globalAlpha = active ? 0.11 : counts[index] ? 0.045 : 0.017;
      ctx.fill();
      ctx.globalAlpha = active ? 0.92 : counts[index] ? 0.65 : 0.38;
      ctx.stroke();
    }

    if (connections.length) {
      ctx.globalAlpha = 0.76 * lineVisibility;
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = colors.track;
      ctx.beginPath();
      for (const [from, to] of connections) {
        ctx.moveTo(faces[from].marker.x, faces[from].marker.y);
        ctx.lineTo(faces[to].marker.x, faces[to].marker.y);
      }
      ctx.stroke();
    }

    ctx.globalAlpha = 1;
    for (const { index, marker, radius } of ordered) {
      if (!radius) continue;
      ctx.fillStyle = index === selected ? colors.selected : colors.focus;
      ctx.strokeStyle = colors.outline;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(marker.x, marker.y, radius, 0, 2 * Math.PI);
      ctx.fill();
      ctx.stroke();
    }

    if (selected >= 0) drawLabel(faces[selected], colors, true);
    const withMatches = ordered.filter(face => counts[face.index]).reverse();
    const remaining = ordered.filter(face => !counts[face.index]).reverse();
    for (const face of [...withMatches, ...remaining]) {
      if (face.index !== selected) drawLabel(face, colors);
    }
    scheduleSpin();
  }

  function redraw() {
    spinFrame = false;
    if (frame === undefined) frame = requestAnimationFrame(render);
  }

  function canSpin() {
    return spinEnabled && docs.length && depth > 0 && rotationSpeed > 0 && !drag && onScreen && !document.hidden;
  }

  function scheduleSpin() {
    if (canSpin()) {
      if (frame === undefined) {
        spinFrame = true;
        frame = requestAnimationFrame(render);
      }
    } else {
      spinTime = null;
      if (spinFrame) {
        cancelAnimationFrame(frame);
        frame = undefined;
        spinFrame = false;
      }
    }
  }

  function updateSpin() {
    if (!spin) return;
    const available = docs.length > 0 && depth > 0 && rotationSpeed > 0;
    const enabled = available && spinEnabled;
    spin.disabled = !available;
    spin.textContent = enabled ? 'Pause rotation' : 'Auto rotate';
    spin.setAttribute('aria-pressed', String(enabled));
    scheduleSpin();
  }

  function pauseSpin() {
    spinEnabled = false;
    updateSpin();
  }

  function pick(x, y) {
    for (const box of labels) {
      if (x >= box.x && x <= box.x + box.width && y >= box.y && y <= box.y + box.height) return box.index;
    }
    let marker;
    let nearest = 7;
    let edge;
    let surface;
    for (const face of faces) {
      const { corners, middle } = face;
      if (face.radius && Math.hypot(x - face.marker.x, y - face.marker.y) <= face.radius + 3
        && (!marker || middle.depth > marker.middle.depth)) marker = face;
      for (let point = 0; point < corners.length; point++) {
        const distance = segmentDistance(x, y, corners[point], corners[(point + 1) % corners.length]);
        if (distance < nearest) {
          nearest = distance;
          edge = face;
        }
      }
      if (inside(x, y, corners) && (!surface || middle.depth > surface.middle.depth)) surface = face;
    }
    return marker?.index ?? edge?.index ?? surface?.index ?? -1;
  }

  function pointerPosition(event) {
    const bounds = canvas.getBoundingClientRect();
    return { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
  }

  function hideHover() {
    tooltip.hidden = true;
    if (hovered !== -1) {
      hovered = -1;
      redraw();
    }
  }

  function hover(event) {
    const { x, y } = pointerPosition(event);
    const index = pick(x, y);
    if (index < 0) {
      hideHover();
      return;
    }
    if (hovered !== index) {
      hovered = index;
      redraw();
    }
    tooltip.hidden = false;
    tooltip.textContent = docs[index].title + ' · ' + countFormat.format(counts[index]);
    tooltip.style.left = clamp(x + 12, 5, Math.max(5, width - tooltip.offsetWidth - 5)) + 'px';
    tooltip.style.top = clamp(y + 12, 5, Math.max(5, height - tooltip.offsetHeight - 5)) + 'px';
  }

  function select(index) {
    selected = Number.isSafeInteger(index) && index >= 0 && index < docs.length ? index : -1;
    redraw();
  }

  function selectFromCanvas(index) {
    if (index < 0 || index >= docs.length) return;
    pauseSpin();
    select(index);
    onDocument?.(index, docs[index]);
  }

  canvas.addEventListener('pointerdown', event => {
    if (!docs.length || !event.isPrimary || event.button !== 0) return;
    const point = pointerPosition(event);
    drag = { ...point, ...pose, panX, panY, pan:event.shiftKey === orbitEnabled, id:event.pointerId, moved:false };
    canvas.setPointerCapture(event.pointerId);
    canvas.dataset.dragging = 'true';
    hideHover();
    scheduleSpin();
  });
  canvas.addEventListener('pointermove', event => {
    if (!drag) {
      if (event.pointerType === 'mouse') hover(event);
      return;
    }
    if (event.pointerId !== drag.id) return;
    const point = pointerPosition(event);
    const dx = point.x - drag.x;
    const dy = point.y - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) > 4) {
      drag.moved = true;
      pauseSpin();
    }
    if (!drag.moved) return;
    if (drag.pan) {
      panX = drag.panX + dx;
      panY = drag.panY + dy;
    } else {
      pose = { yaw:(drag.yaw + dx * 0.008) % (2 * Math.PI), pitch:clamp(drag.pitch + dy * 0.008, -Math.PI / 2, Math.PI / 2) };
    }
    redraw();
  });
  canvas.addEventListener('pointerup', event => {
    if (event.pointerId !== drag?.id) return;
    const clicked = !drag.moved;
    drag = undefined;
    delete canvas.dataset.dragging;
    pauseSpin();
    if (clicked) {
      const { x, y } = pointerPosition(event);
      const index = pick(x, y);
      if (index < 0) onClear?.();
      else selectFromCanvas(index);
    }
  });
  canvas.addEventListener('lostpointercapture', () => {
    drag = undefined;
    delete canvas.dataset.dragging;
    scheduleSpin();
  });
  canvas.addEventListener('pointerleave', hideHover);
  canvas.addEventListener('wheel', event => {
    if (!docs.length || (document.activeElement !== canvas && !event.ctrlKey)) return;
    event.preventDefault();
    const { x, y } = pointerPosition(event);
    changeZoom(event.deltaY < 0 ? 1.16 : 1 / 1.16, x, y);
  }, { passive:false });
  canvas.addEventListener('keydown', event => {
    if (!docs.length) return;
    const movements = { ArrowLeft:[-0.13, 0], ArrowRight:[0.13, 0], ArrowUp:[0, -0.13], ArrowDown:[0, 0.13] };
    const movement = movements[event.key];
    if (movement) {
      pauseSpin();
      if (event.shiftKey === orbitEnabled) {
        panX += movement[0] * 160;
        panY += movement[1] * 160;
      } else pose = { yaw:(pose.yaw + movement[0]) % (2 * Math.PI), pitch:clamp(pose.pitch + movement[1], -Math.PI / 2, Math.PI / 2) };
      redraw();
    } else if (event.key === 'Escape' && onClear) onClear();
    else if (event.key === '+' || event.key === '=') changeZoom(1.2);
    else if (event.key === '-') changeZoom(1 / 1.2);
    else if (event.key === '0' || event.key === 'Home') fitBounds(true);
    else if (event.key === 'PageDown') selectFromCanvas(Math.min(docs.length - 1, selected + 1));
    else if (event.key === 'PageUp') selectFromCanvas(Math.max(0, selected - 1));
    else return;
    event.preventDefault();
  });

  function resize() {
    const bounds = canvas.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    width = bounds.width;
    height = bounds.height;
    density = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * density);
    canvas.height = Math.round(height * density);
    fitBounds();
  }
  new ResizeObserver(resize).observe(canvas);
  theme.addEventListener('change', redraw);
  orbit?.addEventListener('click', () => {
    orbitEnabled = !orbitEnabled;
    orbit.textContent = orbitEnabled ? 'Drag to orbit' : 'Drag to pan';
    orbit.setAttribute('aria-pressed', String(orbitEnabled));
  });
  if (spin) {
    spin.addEventListener('click', () => { spinEnabled = !spinEnabled; updateSpin(); });
    new IntersectionObserver(([entry]) => {
      onScreen = entry.isIntersecting && entry.intersectionRatio >= 0.05;
      scheduleSpin();
    }, { threshold:[0, 0.05] }).observe(canvas);
    document.addEventListener('visibilitychange', scheduleSpin);
    motion.addEventListener('change', () => { if (motion.matches) pauseSpin(); });
    updateSpin();
  }
  resize();

  return {
    load({ documents, counts: bookCounts = [], links }) {
      const changed = documents.length !== docs.length || documents.some((doc, index) => doc.title !== docs[index]?.title);
      docs = documents;
      counts = documents.map((_, index) => positiveCount(bookCounts[index]));
      connections = sharedDocumentLinks(counts, links);
      maximum = counts.reduce((max, count) => Math.max(max, count), 1);
      groups = new Map();
      for (const doc of docs) if (!groups.has(doc.group)) groups.set(doc.group, groups.size);
      if (changed) {
        selected = -1;
        hideHover();
        fitBounds(true);
      } else redraw();
      updateSpin();
    },
    select,
    setLayout(preset, { spread:spacing, depth:separation }) {
      if (layout === preset && spread === spacing * 100 && depth === separation * 100) return;
      layout = preset;
      spread = spacing * 100;
      depth = separation * 100;
      fitBounds();
      updateSpin();
    },
    setViewSettings({ line, speed, points }) {
      lineVisibility = line;
      pointScale = points;
      rotationSpeed = speed * 2;
      updateSpin();
      redraw();
    },
    rotate(yaw, pitch) {
      pauseSpin();
      setPose({ yaw:pose.yaw + yaw, pitch:clamp(pose.pitch + pitch, -Math.PI / 2, Math.PI / 2) });
    },
    front() { pauseSpin(); setPose(frontPose); },
    top() { pauseSpin(); setPose({ yaw:0, pitch:-Math.PI / 2 }); },
    side() { pauseSpin(); setPose({ yaw:Math.PI / 2, pitch:0 }); },
    spatialView() { setPose(spatialPose); },
    frameSelection() {
      if (selected < 0) return;
      pauseSpin();
      const { x, y } = geometry()[selected].middle;
      magnification = 2;
      panX = (centerX - x) * scale * magnification;
      panY = (centerY - y) * scale * magnification;
      redraw();
    },
    pauseSpin,
    zoom(factor) { if (factor > 0 && Number.isFinite(factor)) changeZoom(factor); },
    fit() { fitBounds(true); },
  };
}
