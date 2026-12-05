const viewDistance = 4.5;
const wordFrequencyScale = 2.6;
const darkColors = {
  wires: [0.58, 0.69, 0.91], bridges: [0.96, 0.55, 0.78], hubs: [0.88, 0.67, 0.42], words: [0.54, 0.86, 0.95],
  selected: [1, 0.81, 0.42], selectedBridges: [1, 0.62, 0.86],
};
const lightColors = {
  wires: [0.22, 0.34, 0.61], bridges: [0.61, 0.21, 0.56], hubs: [0.62, 0.36, 0.19], words: [0.11, 0.46, 0.55],
  selected: [0.67, 0.32, 0.12], selectedBridges: [0.65, 0.11, 0.52],
};

function viewParameters({ width, height, yaw = 0, pitch = 0, scale, panX = 0, panY = 0 }) {
  return { width, height, scale: scale ?? Math.min(width, height) * 0.43,
    x: width / 2 + panX, y: height / 2 + panY,
    cy: Math.cos(yaw), sy: Math.sin(yaw), cp: Math.cos(pitch), sp: Math.sin(pitch) };
}

/** Project a normalized position into CSS pixels for picking and labels. */
export function projectFullCollectionPoint(x, y, z, camera) {
  const view = viewParameters(camera);
  const rx = x * view.cy + z * view.sy;
  const rz = -x * view.sy + z * view.cy;
  const ry = y * view.cp - rz * view.sp;
  const depth = y * view.sp + rz * view.cp;
  const scale = view.scale * viewDistance / Math.max(0.4, viewDistance - depth);
  return [rx * scale + view.x, ry * scale + view.y, depth];
}

function wordPointSize(zoom, dpr) {
  return Math.max(1.5, dpr * Math.min(4.5, 1.3 + zoom * 0.48));
}

export function fullCollectionWordRadius(zoom, pointScale, frequency) {
  return wordPointSize(zoom, 1) * pointScale * (1 + wordFrequencyScale * frequency) / 2;
}

const geometryVertex = `#version 300 es
  precision highp float;
  layout(location = 0) in vec3 position;
  layout(location = 1) in float frequency;
  uniform vec2 yaw;
  uniform vec2 pitch;
  uniform vec3 camera;
  uniform vec2 viewport;
  uniform float size;
  uniform float frequencyScale;
  out float depth;

  void main() {
    float rx = position.x * yaw.x + position.z * yaw.y;
    float rz = -position.x * yaw.y + position.z * yaw.x;
    float ry = position.y * pitch.x - rz * pitch.y;
    depth = position.y * pitch.y + rz * pitch.x;
    float scale = camera.z * ${viewDistance} / max(0.4, ${viewDistance} - depth);
    vec2 screen = vec2(rx, ry) * scale + camera.xy;
    vec2 clip = screen / viewport * 2.0 - 1.0;
    gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);
    gl_PointSize = size * (1.0 + frequencyScale * frequency);
  }`;

const geometryFragment = `#version 300 es
  precision mediump float;
  uniform vec4 paint;
  uniform int style;
  in float depth;
  out vec4 color;

  void main() {
    float depthCue = clamp(1.0 + depth * 0.21, 0.67, 1.35);
    if (style >= 2) {
      color = style == 2 ? vec4(depthCue, 0.0, 0.0, 0.0) : vec4(0.0, depthCue, 0.0, 0.0);
      return;
    }
    float coverage = 1.0;
    if (style == 1) {
      float radius = length(gl_PointCoord - vec2(0.5));
      coverage = 1.0 - smoothstep(0.28, 0.5, radius);
    }
    color = vec4(paint.rgb, min(1.0, coverage * paint.a * depthCue));
  }`;

const compositeVertex = `#version 300 es
  precision highp float;
  void main() {
    vec2 point = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0);
    gl_Position = vec4(point, 0.0, 1.0);
  }`;

const compositeFragment = `#version 300 es
  precision highp float;
  uniform sampler2D density;
  uniform vec4 paint;
  uniform vec4 bridgePaint;
  uniform vec2 exposure;
  uniform vec2 outputSize;
  out vec4 color;

  void main() {
    vec2 counts = texture(density, gl_FragCoord.xy / outputSize).rg;
    vec2 opacity = vec2(paint.a, bridgePaint.a) * (vec2(1.0) - exp(-counts * exposure));
    vec4 spokes = vec4(paint.rgb, 1.0) * opacity.x;
    vec4 bridges = vec4(bridgePaint.rgb, 1.0) * opacity.y;
    color = bridges + spokes * (1.0 - opacity.y);
  }`;

function makeProgram(gl, vertexSource, fragmentSource) {
  const shaders = [];
  let program;
  try {
    for (const [type, source] of [[gl.VERTEX_SHADER, vertexSource], [gl.FRAGMENT_SHADER, fragmentSource]]) {
      const shader = gl.createShader(type);
      if (!shader) return null;
      shaders.push(shader);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return null;
    }
    program = gl.createProgram();
    if (!program) return null;
    for (const shader of shaders) gl.attachShader(program, shader);
    gl.linkProgram(program);
    if (gl.getProgramParameter(program, gl.LINK_STATUS)) return program;
    gl.deleteProgram(program);
    return null;
  } finally {
    for (const shader of shaders) gl.deleteShader(shader);
  }
}

function locations(gl, program, names) {
  return Object.fromEntries(names.map(name => [name, gl.getUniformLocation(program, name)]));
}

function makeResources(gl) {
  const program = makeProgram(gl, geometryVertex, geometryFragment);
  const array = gl.createVertexArray();
  const vertices = gl.createBuffer();
  const frequencies = gl.createBuffer();
  const indices = gl.createBuffer();
  const bridges = gl.createBuffer();
  const selectedIndices = gl.createBuffer();
  const selectedHubs = gl.createBuffer();
  const selectedBridges = gl.createBuffer();
  const buffers = { vertices, frequencies, indices, bridges, selectedIndices, selectedHubs, selectedBridges };
  if (!(program && array && Object.values(buffers).every(Boolean))) {
    if (program) gl.deleteProgram(program);
    if (array) gl.deleteVertexArray(array);
    for (const buffer of Object.values(buffers)) if (buffer) gl.deleteBuffer(buffer);
    return null;
  }
  const uniforms = locations(gl, program, ['yaw', 'pitch', 'camera', 'viewport', 'size', 'frequencyScale', 'paint', 'style']);
  const limit = gl.getParameter(gl.MAX_TEXTURE_SIZE);
  const floatTarget = gl.getExtension('EXT_color_buffer_float');
  const composite = floatTarget ? makeProgram(gl, compositeVertex, compositeFragment) : null;
  const compositeUniforms = composite ? locations(gl, composite, ['density', 'paint', 'bridgePaint', 'exposure', 'outputSize']) : null;
  gl.bindVertexArray(array);
  gl.bindBuffer(gl.ARRAY_BUFFER, vertices);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
  gl.bindBuffer(gl.ARRAY_BUFFER, frequencies);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 1, gl.UNSIGNED_BYTE, true, 0, 0);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indices);
  gl.bindVertexArray(null);
  gl.bindBuffer(gl.ARRAY_BUFFER, null);
  gl.clearColor(0, 0, 0, 0);
  return { program, array, buffers, uniforms, limit, composite, compositeUniforms,
    density: null, densityUnavailable: false, highlight: null };
}

function removeDensity(gl, resources) {
  if (!resources.density) return;
  gl.deleteFramebuffer(resources.density.framebuffer);
  gl.deleteTexture(resources.density.texture);
  resources.density = null;
}

function densityTarget(gl, resources, width, height, twoLayers) {
  if (!resources.composite || resources.densityUnavailable) return null;
  if (resources.density?.width === width && resources.density.height === height && resources.density.twoLayers === twoLayers) {
    return resources.density;
  }
  removeDensity(gl, resources);
  const framebuffer = gl.createFramebuffer();
  const texture = gl.createTexture();
  if (framebuffer && texture) {
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, twoLayers ? gl.RG16F : gl.R16F,
      width, height, 0, twoLayers ? gl.RG : gl.RED, gl.HALF_FLOAT, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    const complete = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, null);
    if (complete) {
      resources.density = { framebuffer, texture, width, height, twoLayers };
      return resources.density;
    }
  }
  if (framebuffer) gl.deleteFramebuffer(framebuffer);
  if (texture) gl.deleteTexture(texture);
  resources.densityUnavailable = true;
  return null;
}

function geometryValid(geometry) {
  if (!geometry) return false;
  const { positions, indices, bridges, nodes, frequencies } = geometry;
  return positions instanceof Float32Array && positions.length % 3 === 0 &&
    indices instanceof Uint32Array && indices.length % 2 === 0 &&
    (bridges === undefined || (bridges instanceof Uint32Array && bridges.length % 2 === 0)) &&
    (frequencies === undefined || (frequencies instanceof Uint8Array && frequencies.length === positions.length / 3)) &&
    Array.isArray(nodes) && nodes.length <= positions.length / 3;
}

function loadGeometry(gl, resources, geometry) {
  const { array, buffers } = resources;
  gl.bindVertexArray(array);
  gl.bindBuffer(gl.ARRAY_BUFFER, buffers.vertices);
  gl.bufferData(gl.ARRAY_BUFFER, geometry.positions, gl.STATIC_DRAW);
  gl.bindBuffer(gl.ARRAY_BUFFER, buffers.frequencies);
  gl.bufferData(gl.ARRAY_BUFFER, geometry.frequencies ?? new Uint8Array(geometry.positions.length / 3), gl.STATIC_DRAW);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buffers.indices);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, geometry.indices, gl.STATIC_DRAW);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buffers.bridges);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, geometry.bridges ?? 0, gl.STATIC_DRAW);
  gl.bindBuffer(gl.ARRAY_BUFFER, null);
  gl.bindVertexArray(null);
  resources.highlight = null;
  return gl.getError() === gl.NO_ERROR;
}

function alphaBlend(gl) {
  gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
}

function pass(gl, uniforms, style, rgb, opacity, size = 1, frequencyScale = 0) {
  gl.uniform1i(uniforms.style, style);
  gl.uniform1f(uniforms.size, size);
  gl.uniform1f(uniforms.frequencyScale, frequencyScale);
  gl.uniform4f(uniforms.paint, rgb[0], rgb[1], rgb[2], opacity);
}

/** Draw every indexed hub-to-member incidence and both vertex layers. */
export function createFullCollectionGL(canvas) {
  let gl;
  try {
    gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false,
      depth: false, stencil: false, powerPreference: 'high-performance' });
  } catch {
    return null;
  }
  if (!gl) return null;
  let resources = makeResources(gl);
  if (!resources) return null;
  let geometry;
  let ready = false;
  let previousView;
  let disposed = false;

  function setGeometry(next) {
    if (disposed || !geometryValid(next)) return false;
    geometry = next;
    ready = Boolean(resources && !gl.isContextLost() && loadGeometry(gl, resources, geometry));
    return ready;
  }

  function render(options) {
    if (!resources || !ready || gl.isContextLost()) return false;
    const view = viewParameters(options);
    if (!(view.width > 0 && view.height > 0 && view.scale > 0)) return false;
    previousView = options;
    const dpr = Math.min(options.dpr || 1, resources.limit / view.width, resources.limit / view.height);
    if (!(dpr > 0)) return false;
    const width = Math.max(1, Math.floor(view.width * dpr));
    const height = Math.max(1, Math.floor(view.height * dpr));
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    const colors = options.dark ? darkColors : lightColors;
    const opacity = Math.min(1, Math.max(0, options.opacity ?? 1));
    const bridgeOpacity = Math.min(1, Math.max(0, options.bridgeOpacity ?? opacity));
    const zoom = view.scale / (Math.min(view.width, view.height) * 0.43);
    const complexity = Math.max(1, Math.sqrt(geometry.indices.length / 120000) / Math.max(1, zoom));
    const bridgeCount = geometry.bridges?.length ?? 0;
    const bridgeComplexity = Math.max(1, Math.sqrt(bridgeCount / 120000) / Math.max(1, zoom));
    const outputWidth = gl.drawingBufferWidth;
    const outputHeight = gl.drawingBufferHeight;
    // The dense layer reaches full count at every frame. A smaller target
    // reduces raster work while preserving full-size point and highlight layers.
    const elements = geometry.indices.length + bridgeCount;
    const rasterScale = elements > 2_000_000 ? 0.55 : 1;
    const target = elements > 30000 ? densityTarget(gl, resources,
      Math.max(1, Math.round(outputWidth * rasterScale)), Math.max(1, Math.round(outputHeight * rasterScale)), bridgeCount > 0) : null;
    const { program, array, buffers, uniforms } = resources;
    gl.viewport(0, 0, target?.width ?? outputWidth, target?.height ?? outputHeight);
    gl.enable(gl.BLEND);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target?.framebuffer ?? null);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(program);
    gl.bindVertexArray(array);
    gl.uniform2f(uniforms.yaw, view.cy, view.sy);
    gl.uniform2f(uniforms.pitch, view.cp, view.sp);
    gl.uniform3f(uniforms.camera, view.x, view.y, view.scale);
    gl.uniform2f(uniforms.viewport, view.width, view.height);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buffers.indices);

    if (target) {
      gl.blendFunc(gl.ONE, gl.ONE);
      pass(gl, uniforms, 2, colors.wires, 1);
      gl.drawElements(gl.LINES, geometry.indices.length, gl.UNSIGNED_INT, 0);
      if (bridgeCount) {
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buffers.bridges);
        pass(gl, uniforms, 3, colors.bridges, 1);
        gl.drawElements(gl.LINES, bridgeCount, gl.UNSIGNED_INT, 0);
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, outputWidth, outputHeight);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.disable(gl.BLEND);
      gl.useProgram(resources.composite);
      gl.bindVertexArray(null);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, target.texture);
      const paint = colors.wires;
      const composite = resources.compositeUniforms;
      gl.uniform1i(composite.density, 0);
      const exposure = rasterScale * Math.sqrt(dpr);
      gl.uniform2f(composite.exposure, 0.13 * exposure / complexity, 0.29 * exposure / bridgeComplexity);
      gl.uniform4f(composite.paint, paint[0], paint[1], paint[2], opacity * 0.63);
      gl.uniform4f(composite.bridgePaint, ...colors.bridges, bridgeOpacity * 0.59);
      gl.uniform2f(composite.outputSize, outputWidth, outputHeight);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindTexture(gl.TEXTURE_2D, null);
      gl.useProgram(program);
      gl.bindVertexArray(array);
      gl.enable(gl.BLEND);
    } else {
      alphaBlend(gl);
      pass(gl, uniforms, 0, colors.wires, opacity * Math.max(0.006, 0.18 / complexity));
      gl.drawElements(gl.LINES, geometry.indices.length, gl.UNSIGNED_INT, 0);
      if (bridgeCount) {
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buffers.bridges);
        pass(gl, uniforms, 0, colors.bridges, bridgeOpacity * Math.max(0.006, 0.21 / bridgeComplexity));
        gl.drawElements(gl.LINES, bridgeCount, gl.UNSIGNED_INT, 0);
      }
    }

    alphaBlend(gl);
    const vertexCount = geometry.positions.length / 3;
    const wordCount = geometry.nodes.length;
    const pointScale = options.pointScale ?? 1;
    if (options.hubs !== false) {
      const size = pointScale * Math.max(1.4, dpr * Math.min(2.5, 1 + zoom * 0.23));
      pass(gl, uniforms, 1, colors.hubs, 0.12 / complexity, size, 1.7);
      gl.drawArrays(gl.POINTS, wordCount, vertexCount - wordCount);
    }
    pass(gl, uniforms, 1, colors.words, 0.66 / Math.sqrt(complexity), pointScale * wordPointSize(zoom, dpr), wordFrequencyScale);
    gl.drawArrays(gl.POINTS, 0, wordCount);

    const highlighted = options.highlighted;
    if (highlighted) drawHighlight(gl, resources, highlighted, colors, dpr);
    if (Number.isInteger(options.focus) && options.focus >= 0 && options.focus < vertexCount) {
      pass(gl, uniforms, 1, colors.selected, 1, Math.max(7, dpr * 8));
      gl.drawArrays(gl.POINTS, options.focus, 1);
    }
    gl.bindVertexArray(null);
    return true;
  }

  function loseContext(event) {
    event.preventDefault();
    resources = null;
    ready = false;
  }

  function restoreContext() {
    resources = makeResources(gl);
    if (geometry && resources && setGeometry(geometry) && previousView) render(previousView);
  }

  canvas.addEventListener('webglcontextlost', loseContext);
  canvas.addEventListener('webglcontextrestored', restoreContext);
  return { setGeometry, render, dispose() {
    if (disposed) return;
    disposed = true;
    canvas.removeEventListener('webglcontextlost', loseContext);
    canvas.removeEventListener('webglcontextrestored', restoreContext);
    if (resources) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.useProgram(null);
      removeDensity(gl, resources);
      gl.deleteVertexArray(resources.array);
      for (const buffer of Object.values(resources.buffers)) gl.deleteBuffer(buffer);
      gl.deleteProgram(resources.program);
      if (resources.composite) gl.deleteProgram(resources.composite);
    }
    resources = geometry = previousView = null;
    ready = false;
  } };
}

function drawHighlight(gl, resources, highlight, colors, dpr) {
  const { buffers, uniforms } = resources;
  for (const [key, buffer, primitive, rgb, size, opacity] of [
    ['indices', buffers.selectedIndices, gl.LINES, colors.selected, 1, 0.82],
    ['bridges', buffers.selectedBridges, gl.LINES, colors.selectedBridges, 1, 0.87],
    ['hubs', buffers.selectedHubs, gl.POINTS, colors.selected, Math.max(5, dpr * 5.5), 0.88],
  ]) {
    const values = highlight[key];
    if (!(values instanceof Uint32Array) || !values.length) continue;
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buffer);
    if (values !== resources.highlight?.[key]) gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, values, gl.DYNAMIC_DRAW);
    pass(gl, uniforms, primitive === gl.POINTS ? 1 : 0, rgb, opacity, size);
    gl.drawElements(primitive, values.length, gl.UNSIGNED_INT, 0);
  }
  resources.highlight = highlight;
}
