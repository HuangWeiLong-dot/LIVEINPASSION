// WebGL2 无限拼贴网格 worker —— 移植自 dianedesclaux.com 逆向产物
//   _reference/reverse-engineering/dianedesclaux.com/source/formatted/grid.worker-1BQx6xo6.js
// 布局/惯性/吸附/lens 玻璃的全部常量都保持原值（README §四、§三）。
// 协议（主线程 → worker）：
//   init{canvas,clear,dpr,supersample,width,height} resize{width,height}
//   pattern{columns,rows,cells:[{src,slug}],centre,fade,reducedMotion}
//   entrance{scatter,fade} focus{slug} active{active} pointerDown{touch} drag{dx,dy}
//   pointerUp{impulse?:{x,y,maxViewports,lerp}} wheel{dx,dy}
//   refreshRate{rate} lens{bar:{left,top,width,height}|null} snap scrollTo{x,y} dispose
// 反向上行：ready / loaded{src} scroll{x,y} error{message}

const ASPECT = 0.7616375206694393; // tileW / tileH（竖版格子）
const GUTTER = 64 / 216;           // gutter 占一个列宽的比例
function columnsFor(w) { return w < 640 ? 3 : w < 1024 ? 5 : 7; }
function layoutFor(width) {
  const columns = columnsFor(width);
  const pitchX = width / columns;
  const gutter = pitchX * GUTTER;
  const tileW = Math.round(pitchX - gutter);
  const tileH = Math.round(tileW / ASPECT);
  return { columns, pitchX, pitchY: tileH + gutter, gutter, tileW, tileH };
}

// lens 玻璃常量（README §四）：折射 -30、边缘 12、模糊 4、饱和 1.7、压亮 0.9
const BEND = -30, RIM = 12, BLUR = 4, SATURATE = 1.7, BRIGHTNESS = 0.9;
const EMPTY_LAYER = 255, MAX_LAYERS = 128;

const VS_GRID = `#version 300 es
in vec2 aCorner;
uniform vec2 uViewport;
uniform float uDpr;
uniform vec2 uOrigin;
uniform vec2 uPitch;
uniform vec2 uTile;
uniform float uZoom;
uniform int uSlotsX;
uniform ivec2 uOffset;
uniform ivec2 uPattern;
uniform highp sampler2D uPatternMap;
uniform ivec2 uFirst;
uniform int uFilterMode;
uniform float uFilterTime;
uniform float uFilterSeed;
uniform vec2 uFilterTiming;
uniform float uGather;
uniform ivec2 uFocusCell;
uniform bool uFocusMasked;
out vec2 vUv;
flat out int vLayer;
flat out float vFilter;
flat out float vGather;

void main() {
  int sx = gl_InstanceID % uSlotsX;
  int sy = gl_InstanceID / uSlotsX;
  ivec2 cell = ivec2((uOffset.x + sx) % uPattern.x, (uOffset.y + sy) % uPattern.y);
  vLayer = int(texelFetch(uPatternMap, cell, 0).r * 255.0 + 0.5);

  // 位置绝不吸附到像素格：慢速滑行会露出半像素台阶（原注释）
  vec2 centre = uOrigin + vec2(float(sx), float(sy)) * uPitch * uZoom;
  vec2 px = centre + (aCorner - 0.5) * uTile * uZoom;

  // Roberts' R2 序列：过滤切换时按“格子位置”错峰，重复图案不会整屏同闪
  vec2 place = vec2(uFirst + ivec2(sx, sy));
  float order = fract(place.x * 0.7548776662 + place.y * 0.5698402910 + uFilterSeed);
  float t = clamp((uFilterTime - order * uFilterTiming.x) / uFilterTiming.y, 0.0, 1.0);
  // mode 3 = 首次进场的逐格淡入：只动 alpha，位置保持最终位置不动
  vFilter = uFilterMode == 1 ? 1.0 - t * t
    : uFilterMode == 2 ? 0.5 - 0.5 * cos(3.14159265 * t)
    : uFilterMode == 3 ? t * t * (3.0 - 2.0 * t)
    : 1.0;

  // 收束：每张照片按自己的顺序延迟，从当前位置汇向屏幕正中并缩小。
  // 0.68 的错峰让它们不是整屏一起缩，而是一张接一张被吸进去。
  // Ordered, direct contraction into a single photograph stack.
  // The outer rings release first; every card remains axis-aligned and
  // reaches the exact same center and dimensions. No rotation or orbit.
  vec2 gatherTarget = uViewport * 0.5;
  vec2 delta = centre - gatherTarget;
  float radius = clamp(length(delta / max(uViewport, vec2(1.0))) * 1.5, 0.0, 1.0);
  float delay = 0.26 * (1.0 - radius);
  float gT = clamp((uGather - delay) / (1.0 - delay), 0.0, 1.0);
  float gEase = gT * gT * (3.0 - 2.0 * gT);
  bool isFocus = sx == uFocusCell.x && sy == uFocusCell.y;
  float amount = isFocus ? smoothstep(0.0, 0.55, uGather) : gEase;
  centre = mix(centre, gatherTarget, amount);
  px = centre + (aCorner - 0.5) * uTile * uZoom;
  // All surrounding cards remain fully opaque until almost entirely
  // concealed by the matching central photo physically above the stack.
  vGather = isFocus ? (uFocusMasked ? 0.0 : 1.0 - smoothstep(0.0, 0.08, uGather))
    : 1.0 - smoothstep(0.96, 1.0, gT);

  gl_Position = vec4(px.x / uViewport.x * 2.0 - 1.0, 1.0 - px.y / uViewport.y * 2.0, 0.0, 1.0);
  vUv = aCorner;
}
`;

const FS_GRID = `#version 300 es
precision highp float;
precision highp sampler2DArray;
uniform sampler2DArray uLayers;
uniform float uAlpha[${MAX_LAYERS}];
uniform float uMono[${MAX_LAYERS}];
in vec2 vUv;
flat in int vLayer;
flat in float vFilter;
flat in float vGather;
out vec4 color;

void main() {
  float alpha = vLayer < ${MAX_LAYERS} ? uAlpha[vLayer] * vFilter * vGather : 0.0;
  if (alpha <= 0.0) discard;
  vec3 c = texture(uLayers, vec3(vUv, float(vLayer))).rgb;
  // CMS 的黑白开关：按图层逐张应用，不影响同屏其它彩色照片
  float grey = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(c, vec3(grey), uMono[vLayer]);
  color = vec4(c, alpha);
}
`;

const VS_FULL = `#version 300 es
in vec2 aPosition;
void main() { gl_Position = vec4(aPosition, 0.0, 1.0); }
`;

// 低配模糊：黄金角 12 采样；高配：128 次螺旋采样 + exp(-r²·2) 权重
const BLUR_LOW = `
  vec3 sum = sampleAt(at) * 2.0;
  float weight = 2.0;
  for (int i = 0; i < 12; i++) {
    float angle = float(i) * 0.5235988;
    bool outer = (i % 2) == 0;
    float radius = outer ? uBlur : uBlur * 0.5;
    float w = outer ? 0.6 : 1.0;
    sum += sampleAt(at + vec2(cos(angle), sin(angle)) * radius) * w;
    weight += w;
  }
  vec3 c = sum / weight;
`;
const BLUR_HIGH = `
  vec3 sum = vec3(0.0);
  float weight = 0.0;
  for (int i = 0; i < 128; i++) {
    float distance01 = sqrt((float(i) + 0.5) / 128.0);
    float angle = float(i) * 2.3999632;
    float w = exp(-distance01 * distance01 * 2.0);
    sum += sampleAt(at + vec2(cos(angle), sin(angle)) * distance01 * uBlur) * w;
    weight += w;
  }
  vec3 c = sum / weight;
`;

const FS_LENS = (blur) => `#version 300 es
precision highp float;
uniform sampler2D uPatchTexture;
uniform vec4 uPatch;
uniform vec4 uRect;
uniform float uBend;
uniform float uRim;
uniform float uBlur;
uniform float uSaturate;
uniform float uBrightness;
out vec4 color;

vec3 sampleAt(vec2 px) {
  return texture(uPatchTexture, (px - uPatch.xy) / uPatch.zw).rgb;
}

void main() {
  vec2 local = gl_FragCoord.xy - uRect.xy;
  float edgeDistance = min(min(local.x, uRect.z - local.x), min(local.y, uRect.w - local.y));
  float rim = 1.0 - smoothstep(0.0, uRim, edgeDistance);
  vec2 at = gl_FragCoord.xy + uBend * (local / uRect.zw - 0.5) * rim;

  ${blur}
  float grey = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(vec3(grey), c, uSaturate) * uBrightness;
  color = vec4(clamp(c, 0.0, 1.0), 1.0);
}
`;

function makeProgram(gl, vs, fs) {
  const p = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader');
    gl.attachShader(p, s);
  }
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? 'link');
  return p;
}
const uniforms = (gl, program, names) => Object.fromEntries(names.map((n) => [n, gl.getUniformLocation(program, n)]));

class Renderer {
  gl; canvas; dpr = 1;
  gridProgram; gridUniforms; gridVao;
  layers = null; layerWidth = 0; layerHeight = 0; layerDepth = 0; mipmapsDirty = false; mipmapped = false;
  patternMap; patternColumns = 1; patternRows = 1;
  alphas = new Float32Array(MAX_LAYERS);
  monos = new Float32Array(MAX_LAYERS);
  lensProgram; lensUniforms; lensVao;
  patchTexture = null; patchWidth = 0; patchHeight = 0;
  staging = null;

  constructor(canvas, clear, highQualityBlur) {
    const gl = canvas.getContext('webgl2', { alpha: false, antialias: true, depth: false, stencil: false, premultipliedAlpha: false });
    if (!gl) throw new Error('WebGL2 unavailable');
    this.gl = gl;
    this.canvas = canvas;
    this.clearCss = `rgb(${clear.map((v) => Math.round(Math.max(0, Math.min(1, v)) * 255)).join(',')})`;
    gl.clearColor(clear[0], clear[1], clear[2], 1);
    gl.disable(gl.DEPTH_TEST);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);

    this.gridProgram = makeProgram(gl, VS_GRID, FS_GRID);
    this.gridUniforms = uniforms(gl, this.gridProgram, ['uViewport', 'uDpr', 'uOrigin', 'uPitch', 'uTile', 'uZoom', 'uSlotsX', 'uOffset', 'uPattern', 'uPatternMap', 'uLayers', 'uAlpha', 'uMono', 'uFirst', 'uFilterMode', 'uFilterTime', 'uFilterSeed', 'uFilterTiming', 'uGather', 'uFocusCell', 'uFocusMasked']);
    this.gridVao = gl.createVertexArray();
    gl.bindVertexArray(this.gridVao);
    const corner = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, corner);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    const aCorner = gl.getAttribLocation(this.gridProgram, 'aCorner');
    gl.enableVertexAttribArray(aCorner);
    gl.vertexAttribPointer(aCorner, 2, gl.FLOAT, false, 0, 0);

    this.lensProgram = makeProgram(gl, VS_FULL, FS_LENS(highQualityBlur ? BLUR_HIGH : BLUR_LOW));
    this.lensUniforms = uniforms(gl, this.lensProgram, ['uPatchTexture', 'uPatch', 'uRect', 'uBend', 'uRim', 'uBlur', 'uSaturate', 'uBrightness']);
    this.lensVao = gl.createVertexArray();
    gl.bindVertexArray(this.lensVao);
    const quad = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const aPos = gl.getAttribLocation(this.lensProgram, 'aPosition');
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);

    this.patternMap = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.patternMap);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 1, 1, 0, gl.RED, gl.UNSIGNED_BYTE, new Uint8Array([EMPTY_LAYER]));
  }

  resize(w, h, dpr) {
    this.dpr = dpr;
    const width = Math.round(w * dpr), height = Math.round(h * dpr);
    if (this.canvas.width === width && this.canvas.height === height) return;
    this.canvas.width = width;
    this.canvas.height = height;
  }

  setPattern(columns, rows, bytes) {
    const gl = this.gl;
    this.patternColumns = Math.max(columns, 1);
    this.patternRows = Math.max(rows, 1);
    gl.bindTexture(gl.TEXTURE_2D, this.patternMap);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, this.patternColumns, this.patternRows, 0, gl.RED, gl.UNSIGNED_BYTE, bytes);
  }

  ensureLayers(w, h, depth) {
    const gl = this.gl;
    const need = Math.min(Math.max(depth, 1), MAX_LAYERS);
    if (this.layers && w === this.layerWidth && h === this.layerHeight && need <= this.layerDepth) return false;
    if (this.layers) gl.deleteTexture(this.layers);
    this.layerWidth = w;
    this.layerHeight = h;
    this.layerDepth = Math.min(Math.ceil(need / 8) * 8, MAX_LAYERS);
    this.layers = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.layers);
    const levels = Math.floor(Math.log2(Math.max(w, h))) + 1;
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, levels, gl.RGBA8, w, h, this.layerDepth);
    this.mipmapsDirty = true;
    this.mipmapped = false;
    this.setMipmapped(false);
    this.alphas.fill(0);
    this.monos.fill(0);
    return true;
  }

  setMipmapped(enabled) {
    if (this.mipmapped === enabled) return;
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.layers);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, enabled ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    this.mipmapped = enabled;
  }

  finalizeMipmaps() {
    if (!this.layers || !this.mipmapsDirty) return;
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.layers);
    gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
    this.mipmapsDirty = false;
    this.setMipmapped(true);
  }

  uploadLayer(index, bitmap) {
    if (!this.layers || index >= this.layerDepth) return;
    const w = this.layerWidth, h = this.layerHeight;
    if (!this.staging) this.staging = new OffscreenCanvas(w, h);
    const canvas = this.staging;
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const nw = bitmap.width, nh = bitmap.height;
    const scale = Math.max(w / nw, h / nh); // cover 裁切
    const sw = w / scale, sh = h / scale;
    ctx.imageSmoothingQuality = 'high';
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = this.clearCss;
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(bitmap, (nw - sw) / 2, (nh - sh) / 2, sw, sh, 0, 0, w, h);
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.layers);
    gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, index, w, h, 1, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
    this.mipmapsDirty = true;
    this.setMipmapped(false);
  }

  setAlpha(index, v) { if (index < MAX_LAYERS) this.alphas[index] = v; }
  setMono(index, v) { if (index < MAX_LAYERS) this.monos[index] = v ? 1 : 0; }

  drawGrid(o) {
    const gl = this.gl, u = this.gridUniforms;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clear(gl.COLOR_BUFFER_BIT);
    if (!this.layers) return;
    gl.useProgram(this.gridProgram);
    gl.bindVertexArray(this.gridVao);
    gl.enable(gl.BLEND);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.layers);
    if (this.mipmapsDirty) this.setMipmapped(false);
    gl.uniform1i(u.uLayers, 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.patternMap);
    gl.uniform1i(u.uPatternMap, 1);
    gl.uniform2f(u.uViewport, o.width, o.height);
    gl.uniform1f(u.uDpr, this.dpr);
    gl.uniform2f(u.uOrigin, o.originX, o.originY);
    gl.uniform2f(u.uPitch, o.pitchX, o.pitchY);
    gl.uniform2f(u.uTile, o.tileW, o.tileH);
    gl.uniform1f(u.uZoom, o.zoom);
    gl.uniform1i(u.uSlotsX, o.slotsX);
    gl.uniform2i(u.uOffset, o.offsetColumn, o.offsetRow);
    gl.uniform2i(u.uPattern, this.patternColumns, this.patternRows);
    gl.uniform1fv(u.uAlpha, this.alphas);
    gl.uniform1fv(u.uMono, this.monos);
    gl.uniform2i(u.uFirst, o.firstColumn, o.firstRow);
    const f = o.filter;
    gl.uniform1i(u.uFilterMode, f?.mode ?? 0);
    gl.uniform1f(u.uFilterTime, f?.time ?? 0);
    gl.uniform1f(u.uFilterSeed, f?.seed ?? 0);
    gl.uniform2f(u.uFilterTiming, f?.scatter ?? 0, Math.max(f?.fade ?? 1, 1e-3));
    gl.uniform1f(u.uGather, o.gather ?? 0);
    const scaledPitchX = o.pitchX * o.zoom;
    const scaledPitchY = o.pitchY * o.zoom;
    const focusX = o.gatherFocus ? o.gatherFocus.col - o.firstColumn
      : Math.max(0, Math.min(o.slotsX - 1, Math.round((o.width * 0.5 - o.originX) / scaledPitchX)));
    const focusY = o.gatherFocus ? o.gatherFocus.row - o.firstRow
      : Math.max(0, Math.min(o.slotsY - 1, Math.round((o.height * 0.5 - o.originY) / scaledPitchY)));
    gl.uniform2i(u.uFocusCell, focusX, focusY);
    gl.uniform1i(u.uFocusMasked,o.focusMasked?1:0);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, o.slotsX * o.slotsY);
    gl.disable(gl.BLEND);
    gl.bindVertexArray(null);
  }

  drawLens(rect) {
    const gl = this.gl;
    const pad = Math.ceil(rect.blur + Math.abs(rect.bend) * 0.5 + 2);
    const x0 = Math.max(Math.floor(rect.x) - pad, 0);
    const y0 = Math.max(Math.floor(rect.y) - pad, 0);
    const x1 = Math.min(Math.ceil(rect.x + rect.width) + pad, this.canvas.width);
    const y1 = Math.min(Math.ceil(rect.y + rect.height) + pad, this.canvas.height);
    const w = x1 - x0, h = y1 - y0;
    if (w <= 0 || h <= 0) return;
    if (!this.patchTexture || this.patchWidth < w || this.patchHeight < h) {
      if (this.patchTexture) gl.deleteTexture(this.patchTexture);
      this.patchWidth = Math.max(w, this.patchWidth);
      this.patchHeight = Math.max(h, this.patchHeight);
      this.patchTexture = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, this.patchTexture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGB8, this.patchWidth, this.patchHeight);
    }
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.patchTexture);
    gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, 0, 0, x0, y0, w, h);
    const u = this.lensUniforms;
    gl.useProgram(this.lensProgram);
    gl.bindVertexArray(this.lensVao);
    gl.uniform1i(u.uPatchTexture, 0);
    gl.uniform4f(u.uPatch, x0, y0, this.patchWidth, this.patchHeight);
    gl.uniform4f(u.uRect, rect.x, rect.y, rect.width, rect.height);
    gl.uniform1f(u.uBend, rect.bend);
    gl.uniform1f(u.uRim, rect.rim);
    gl.uniform1f(u.uBlur, rect.blur);
    gl.uniform1f(u.uSaturate, rect.saturate);
    gl.uniform1f(u.uBrightness, rect.brightness);
    const sx0 = Math.max(Math.floor(rect.x), 0), sy0 = Math.max(Math.floor(rect.y), 0);
    const sx1 = Math.min(Math.ceil(rect.x + rect.width), this.canvas.width);
    const sy1 = Math.min(Math.ceil(rect.y + rect.height), this.canvas.height);
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(sx0, sy0, Math.max(0, sx1 - sx0), Math.max(0, sy1 - sy0));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.disable(gl.SCISSOR_TEST);
    gl.bindVertexArray(null);
  }

  dispose() {
    const gl = this.gl;
    if (this.layers) gl.deleteTexture(this.layers);
    if (this.patchTexture) gl.deleteTexture(this.patchTexture);
    gl.deleteTexture(this.patternMap);
    gl.deleteProgram(this.gridProgram);
    gl.deleteProgram(this.lensProgram);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}

// ── 滚动引擎（README §四 的常量原样保留）───────────────────────────────
const SNAP_MS = 380;            // H：snap 到位时长
const FOCUS_BUDGET = 750;       // k
const FOCUS_SPEED = 1.5;        // z
const LERP_DRAG = 0.075;        // y：鼠标拖/程序惯性
const LERP_TOUCH = 0.15;        // Q：触屏与滚轮
const FADE_S = 0.8;             // q：纹理淡入秒数
const THROW_MUL = 14;           // w：速度→惯性乘数
const THROW_VP = 1.2;           // K：默认最多滑过 1.2 屏
const EPS = 0.05;               // A：贴齐阈值
const FILTER_OUT = { scatter: 0.45, fade: 0.6 };  // $
const FILTER_IN = { scatter: 0.8, fade: 1.4 };    // j
const FILTER_GAP = 0.3;                            // J
const FILTER_GAP_MIN = FOCUS_BUDGET / FOCUS_SPEED / 1e3; // Z
const FILTER_OUT_REDUCED = { scatter: 0, fade: 0.15 };   // tt
const FILTER_IN_REDUCED = { scatter: 0, fade: 0.2 };     // et
const UPLOAD_IDLE = 4;          // it：空闲帧上传张数
const UPLOAD_DRAG = 1;          // st：拖拽中
const UPLOAD_BUDGET = 4;        // rt：帧内上传时间预算 ms
// 首屏一次并发拉 6 张：强制刷新（浏览器缓存被绕过）时 26 张压缩图只靠 worker
// 自己下，并发 3 会让拼贴空白很久；6 能明显缩短首帧等待，内存也还稳。
const MAX_TEXTURE_LOADS = 6;
// 拼贴纹理的二级缓存。**强制刷新会绕过 HTTP 缓存，但不会清 Cache Storage**：
// 第一次打开后把图片存进来，之后 Ctrl+F5 也能立即拿到纹理，而不是空白等网络。
const TEXTURE_CACHE = 'lip-grid-textures-v1';
const TEXTURE_DECODE_MAX = 1024;
const REBUILD_DELAY = 80;
const BAR_SETTLE = 50;          // T
const ADAPT_FAST_MS = 50;       // 降采样前持续高速移动的时间
const ADAPT_SLOW_MS = 200;      // 恢复全分辨率前持续低速的时间
const SCALE_DOWN = 0.75;        // ot
const easeOutCubic = (x) => 1 - (1 - x) ** 3;
const clamp01 = (x) => easeOutCubic(Math.min(Math.max(x, 0), 1));
const mod = (a, n) => (a % n + n) % n;
const FRAME_MS = 1000 / 60;
let nextFrameAt = 0;
const raf = (cb, interval = FRAME_MS) => {
  const now = performance.now();
  const delay = Math.max(0, nextFrameAt - now);
  nextFrameAt = now + delay + interval;
  return setTimeout(() => cb(performance.now()), delay);
};
const caf = (h) => clearTimeout(h);

class Engine {
  renderer = null; post;
  viewport = { width: 0, height: 0 };
  dpr = 1; supersample = 1; scale = 1; frameMs = FRAME_MS;
  fastMs = 0; slowMs = 0; lastUploadAt = 0;
  layout = { tileW: 0, tileH: 0, pitchX: 0, pitchY: 0 };
  pattern = null; cellEntries = [];
  textures = new Map(); uploadQueue = []; textureQueue = []; textureLoads = 0; textureGeneration = 0;
  focusSlug = null; lastFocusedSlug = null; focusEntry = null;
  scroll = { x: 0, y: 0, targetX: 0, targetY: 0, velX: 0, velY: 0 };
  lerp = LERP_DRAG; dragging = false;
  zoom = 1; targetZoom = 1;
  gather = 0; gatherFrom = 0; gatherStart = 0; gatherDuration = 0;
  gatherFocus = null;
  pageFocalRequest = null;
  focusPaintRequest = null;
  focusRevealRequest = null;
  focusMasked = false;
  filterPhase = null;
  bar = null; barAt = 0; barVelocity = null; barSettle = null;
  snap = null;
  active = true; running = false; frame = 0; lastFrame = 0; renderRequested = false; rebuildTimer = null; filterTimer = null;
  announcedReady = false; lastPostedScroll = { x: NaN, y: NaN };
  reducedMotion = false;

  constructor(post) { this.post = post; }

  handle(msg) {
    switch (msg.type) {
      case 'init': return this.init(msg);
      case 'resize': return this.resize(msg.width, msg.height);
      case 'pattern': return this.onPattern(msg);
      case 'focus':
        // 显式 focus（详情退场）必须**每次**重新对中：用户可能在两次进入之间
        // 拖过网格，同一张照片也需要重新回到视口中心，否则退场飞行会落空到邻图上。
        this.focusSlug = msg.slug;
        this.focusPaintRequest = msg.paintId != null ? {id:msg.paintId,slug:msg.slug} : null;
        this.focusMasked=msg.paintId!=null;
        this.focusRevealRequest=null;
        if (msg.slug) this.applyFocus(true);
        else { this.lastFocusedSlug = null; this.focusEntry = null; }
        return;
      case 'page-focal':
        this.pageFocalRequest={id:msg.id,chosen:null,started:performance.now()};
        return this.invalidate();
      case 'reveal-focus':
        this.focusMasked=false;
        this.focusRevealRequest=msg.id;
        return this.invalidate();
      case 'active':
        this.active = msg.active;
        if (msg.active) this.invalidate();
        else { this.running = false; caf(this.frame); }
        return;
      case 'entrance': {
        // 首次进场：mode 3 = 逐格随机错峰的淡入（原位，不位移，见 VS_GRID）
        this.filterPhase = {
          mode: 3,
          start: performance.now(),
          seed: Math.random(),
          scatter: Math.max(0, Number(msg.scatter) || 1.0),
          fade: Math.max(0.01, Number(msg.fade) || 0.8),
          reduced: !!msg.reduced,
        };
        return this.invalidate();
      }
      case 'reducedMotion':
        this.reducedMotion = !!msg.reduced;
        return;
      case 'clear':
        if (this.renderer && msg.clear) {
          this.renderer.gl.clearColor(msg.clear[0], msg.clear[1], msg.clear[2], 1);
          this.invalidate();
        }
        return;
      case 'pick': {
        const { pitchX, pitchY, tileW, tileH } = this.layout;
        const { width, height } = this.viewport;
        const sx = this.scroll.x, sy = this.scroll.y, zoom = this.zoom;
        const col = Math.round((msg.x - width / 2 - sx) / (pitchX * zoom));
        const row = Math.round((msg.y - height / 2 + sy) / (pitchY * zoom));
        const w = tileW * zoom, h = tileH * zoom;
        const hit = (c, r) => {
          if (!this.pattern) return null;
          const i = mod(r, this.pattern.rows) * this.pattern.columns + mod(c, this.pattern.columns);
          const cell = this.pattern.cells[i], entry = this.cellEntries[i];
          if (!cell || !entry?.loaded || !entry.blob || entry.alpha <= 0) return null;
          const cx = width / 2 + c * pitchX * zoom + sx;
          const cy = height / 2 + r * pitchY * zoom - sy;
          return { col:c, row:r, cell, blob:entry.blob, cx, cy,
            rect:{left:cx-w/2,top:cy-h/2,width:w,height:h} };
        };
        let picked = hit(col,row);
        if (msg.atlas) {
          // A never-loaded center cannot become the atlas subject. If a
          // neighboring tile is already visible, carry the closest one instead.
          if (!picked) {
            let best = Infinity;
            const rx = Math.ceil(width / (pitchX * zoom) / 2) + 1;
            const ry = Math.ceil(height / (pitchY * zoom) / 2) + 1;
            for (let r = row - ry; r <= row + ry; r++) for (let c = col - rx; c <= col + rx; c++) {
              const p = hit(c,r);
              if (!p || p.cx < -w/2 || p.cx > width+w/2 || p.cy < -h/2 || p.cy > height+h/2) continue;
              const d = Math.hypot(p.cx-width/2,p.cy-height/2);
              if (d < best) { best=d; picked=p; }
            }
          }
          this.gatherFocus = picked ? {col:picked.col,row:picked.row} : null;
        } else if (picked && (Math.abs(msg.x-picked.cx)>w/2 || Math.abs(msg.y-picked.cy)>h/2)) {
          picked=null;
        }
        this.snap = null;
        this.dragging = false;
        this.scroll.targetX = sx;
        this.scroll.targetY = sy;
        this.targetZoom = zoom;
        this.post({ type:'picked', id:msg.id, atlas:!!msg.atlas, zoom, x:sx,y:sy,
          cell:picked?.cell || null, blob:picked?.blob || null, rect:picked?.rect || null });
        return this.invalidate();
      }
      case 'pointerDown':
        this.snap = null;
        this.scroll.targetX = this.scroll.x;
        this.scroll.targetY = this.scroll.y;
        this.lerp = msg.touch ? LERP_TOUCH : LERP_DRAG;
        this.dragging = true;
        return;
      case 'drag':
        this.scroll.targetX += msg.dx;
        this.scroll.targetY -= msg.dy;
        return this.invalidate();
      case 'pointerUp': {
        this.dragging = false;
        if (msg.impulse) {
          this.lerp = msg.impulse.lerp;
          this.throwTarget(msg.impulse.x, msg.impulse.y, msg.impulse.maxViewports);
        } else {
          this.throwTarget(this.scroll.velX * THROW_MUL / 60, this.scroll.velY * THROW_MUL / 60, THROW_VP);
        }
        return this.invalidate();
      }
      case 'wheel':
        this.lerp = LERP_TOUCH;
        this.scroll.targetX -= msg.dx;
        this.scroll.targetY += msg.dy;
        return this.invalidate();
      case 'zoom':
        this.targetZoom = Math.max(0.6, Math.min(1.25, Number(msg.zoom) || 1));
        if (msg.immediate) {
          this.setZoom(this.targetZoom);
          this.lastPostedZoom = this.zoom;
          this.post({ type: 'frameState', zoom: this.zoom, x: this.scroll.x, y: this.scroll.y });
        }
        return this.invalidate();
      case 'gather': {
        const p = Number(msg.progress);
        if (Number.isFinite(p)) {
          // 归零/直接设值：回墙前复位。
          this.gather = Math.max(0, Math.min(1, p));
          if (this.gather === 0) this.gatherFocus = null;
          this.gatherStart = 0;
        } else {
          // 收束在 worker 自己的帧循环里跑，主线程只发一次，避免 60 条消息/秒的卡顿。
          this.gatherFrom = this.gather;
          this.gatherStart = performance.now();
          this.gatherDuration = Math.max(16, Number(msg.duration) || 650);
        }
        return this.invalidate();
      }
      case 'refreshRate': {
        const rate = Math.max(30, Math.min(240, Number(msg.rate) || 60));
        const frameMs = 1000 / rate;
        if (Math.abs(frameMs - this.frameMs) < 0.01) return;
        this.frameMs = frameMs;
        this.fastMs = 0;
        this.slowMs = 0;
        if (this.running) {
          caf(this.frame);
          this.running = false;
        }
        return this.invalidate();
      }
      case 'lens': {
        const now = performance.now();
        const prev = this.bar, bar = msg.bar, dt = now - this.barAt;
        this.barVelocity = prev && bar && dt > 0 && dt < BAR_SETTLE
          ? { left: (bar.left - prev.left) / dt, top: (bar.top - prev.top) / dt, width: (bar.width - prev.width) / dt, height: (bar.height - prev.height) / dt }
          : null;
        this.bar = bar;
        this.barAt = now;
        if (this.barSettle) clearTimeout(this.barSettle);
        this.barSettle = setTimeout(() => { this.barSettle = null; this.barVelocity = null; this.invalidate(); }, BAR_SETTLE);
        return this.invalidate();
      }
      case 'scrollTo':
        this.scroll.x = this.scroll.targetX = msg.x;
        this.scroll.y = this.scroll.targetY = msg.y;
        return this.invalidate();
      case 'snap': {
        const pitchX = this.layout.pitchX * this.zoom;
        const pitchY = this.layout.pitchY * this.zoom;
        const col = Math.round(-this.scroll.targetX / pitchX);
        const row = Math.round(this.scroll.targetY / pitchY);
        const toX = -col * pitchX;
        const toY = row * pitchY;
        this.scroll.targetX = toX;
        this.scroll.targetY = toY;
        this.snap = { fromX: this.scroll.x, fromY: this.scroll.y, toX, toY, start: performance.now() };
        return this.invalidate();
      }
      case 'dispose': return this.dispose();
    }
  }

  init(msg) {
    try {
      this.renderer = new Renderer(msg.canvas, msg.clear ?? [0.98, 0.98, 0.97], true);
    } catch (e) {
      this.post({ type: 'error', message: e instanceof Error ? e.message : String(e) });
      return;
    }
    this.dpr = msg.dpr;
    this.supersample = msg.supersample ?? 1;
    this.reducedMotion = !!msg.reducedMotion;
    this.resize(msg.width, msg.height);
    this.post({ type: 'init-ok' });
  }

  resize(width, height) {
    if (!this.renderer || !width || !height) return;
    if (width === this.viewport.width && height === this.viewport.height) return;
    this.viewport = { width, height };
    this.renderer.resize(width, height, this.dpr * this.scale);
    const { pitchX, pitchY, tileW, tileH } = layoutFor(width);
    const tileChanged = tileW !== this.layout.tileW || tileH !== this.layout.tileH;
    // 换列数时保持“看的是第几格”，而不是死像素位置。位置按当前 zoom 折算，
    // 否则缩放过再 resize 会把视野挪到别的格。
    const col = this.layout.pitchX ? -this.scroll.x / (this.layout.pitchX * this.zoom) : 0;
    const row = this.layout.pitchY ? this.scroll.y / (this.layout.pitchY * this.zoom) : 0;
    this.layout = { tileW, tileH, pitchX, pitchY };
    this.scroll.x = this.scroll.targetX = -col * pitchX * this.zoom;
    this.scroll.y = this.scroll.targetY = row * pitchY * this.zoom;
    if (this.pattern && (tileChanged || !this.cellEntries.length)) {
      if (!this.cellEntries.length) this.buildPattern(true);
      else {
        if (this.rebuildTimer) clearTimeout(this.rebuildTimer);
        this.rebuildTimer = setTimeout(() => {
          this.rebuildTimer = null;
          if (this.renderer && this.pattern) this.buildPattern(false);
        }, REBUILD_DELAY);
      }
    }
    this.invalidate();
  }

  onPattern(msg) {
    const fresh = !this.pattern || !this.cellEntries.length;
    this.pattern = { columns: msg.columns, rows: msg.rows, cells: msg.cells, centre: msg.centre };
    if (fresh || !msg.fade) { this.buildPattern(fresh); return; }
    if (this.filterPhase?.mode === 1) return;
    if (this.filterPhase?.mode === 2 && performance.now() < this.filterPhase.start) { this.buildPattern(true); return; }
    const reduced = !!msg.reducedMotion || this.reducedMotion;
    this.filterPhase = { mode: 1, start: performance.now(), seed: Math.random(), ...(reduced ? FILTER_OUT_REDUCED : FILTER_OUT), reduced };
    this.invalidate();
  }

  stepFilter(now) {
    const phase = this.filterPhase;
    if (!phase) return false;
    const t = (now - phase.start) / 1e3;
    if (phase.mode === 3) {
      // 逐格错峰进场：最后一格（scatter + fade）完成后收尾
      if (now - phase.start < (phase.scatter + phase.fade) * 1e3) return true;
      this.filterPhase = null;
      return true;
    }
    if (phase.mode === 2) {
      if (now < phase.start) {
        if (this.filterTimer) clearTimeout(this.filterTimer);
        this.filterTimer = setTimeout(() => {
          this.filterTimer = null;
          this.invalidate();
        }, phase.start - now);
        return false;
      }
      if (this.filterTimer) { clearTimeout(this.filterTimer); this.filterTimer = null; }
      this.filterPhase = null;
      return true;
    }
    if (t < phase.scatter + phase.fade) return true;
    this.buildPattern(true);
    for (const entry of this.textures.values()) if (entry.loaded) { entry.alpha = 1; this.renderer?.setAlpha(entry.layer, 1); }
    const gap = phase.reduced ? 0 : Math.max(FILTER_GAP, FILTER_GAP_MIN - t);
    this.filterPhase = { mode: 2, start: now + gap * 1e3, seed: Math.random(), ...(phase.reduced ? FILTER_IN_REDUCED : FILTER_IN), reduced: phase.reduced };
    return gap <= 0;
  }

  buildPattern(centerFresh) {
    const renderer = this.renderer, pattern = this.pattern;
    if (!renderer || !pattern || !pattern.cells.length || !this.layout.tileW) return;
    this.cellEntries = pattern.cells.map((cell) => {
      if (!cell.src) return null;
      // 同一张图可能在不同格子设了不同黑白开关，纹理槽要按 (src, mono) 分开缓存
      const key = `${cell.src}|${cell.mono ? 1 : 0}`;
      let entry = this.textures.get(key);
      if (!entry) {
        entry = { src: cell.src, mono: cell.mono ? 1 : 0, layer: -1, loaded: 0, alpha: 0, requested: false, distance: Infinity, disposed: false };
        this.textures.set(key, entry);
      }
      return entry;
    });
    const live = new Set(this.cellEntries.filter(Boolean));
    const w = Math.round(this.layout.tileW * this.dpr * this.supersample);
    const h = Math.round(this.layout.tileH * this.dpr * this.supersample);
    if (renderer.ensureLayers(w, h, this.textures.size)) {
      this.textureGeneration += 1;
      this.textureQueue.length = 0;
      for (const [src, entry] of this.textures) if (!live.has(entry)) { entry.disposed = true; this.textures.delete(src); }
      for (const { image } of this.uploadQueue) image.close();
      this.uploadQueue.length = 0;
      let layer = 0;
      for (const entry of this.textures.values()) { entry.layer = layer++; entry.loaded = 0; entry.alpha = 0; entry.requested = false; entry.failed=false; }
    } else {
      let layer = 0;
      for (const entry of this.textures.values()) layer = Math.max(layer, entry.layer + 1);
      for (const entry of this.textures.values()) if (entry.layer < 0) entry.layer = layer++;
    }
    for (const entry of this.textures.values()) renderer.setMono(entry.layer, entry.mono);
    const map = new Uint8Array(pattern.columns * pattern.rows).fill(EMPTY_LAYER);
    this.cellEntries.forEach((entry, i) => { if (entry) map[i] = entry.layer; });
    renderer.setPattern(pattern.columns, pattern.rows, map);
    for (const entry of this.textures.values()) renderer.setAlpha(entry.layer, clamp01(entry.alpha * entry.loaded));
    if (!this.applyFocus() && centerFresh) {
      const col = Math.min(pattern.centre.column, pattern.columns - 1);
      const row = Math.min(pattern.centre.row, pattern.rows - 1);
      this.centreOnCell(col, row);
    }
    this.requestTextures();
    this.invalidate();
  }

  cellCentre(column, row) {
    return {
      x: this.viewport.width / 2 + column * this.layout.pitchX * this.zoom + this.scroll.x,
      y: this.viewport.height / 2 + row * this.layout.pitchY * this.zoom - this.scroll.y,
    };
  }

  nearestCell(column, row) {
    const { columns, rows } = this.pattern;
    const baseCol = Math.round(-this.scroll.x / (this.layout.pitchX * this.zoom));
    const baseRow = Math.round(this.scroll.y / (this.layout.pitchY * this.zoom));
    const c = mod(column - baseCol, columns);
    const r = mod(row - baseRow, rows);
    let best = { column: baseCol + c, row: baseRow + r, distance: Infinity };
    for (const cc of [baseCol + c, baseCol + c - columns]) for (const rr of [baseRow + r, baseRow + r - rows]) {
      const { x, y } = this.cellCentre(cc, rr);
      const d = Math.hypot(x - this.viewport.width / 2, y - this.viewport.height / 2);
      if (d < best.distance) best = { column: cc, row: rr, distance: d };
    }
    return best;
  }

  centreOnCell(column, row) {
    // 与 cellCentre 必须同解：格子实际间距是 pitch × zoom。
    this.scroll.x = this.scroll.targetX = -column * this.layout.pitchX * this.zoom;
    this.scroll.y = this.scroll.targetY = row * this.layout.pitchY * this.zoom;
    this.invalidate();
  }

  applyFocus(force = false) {
    const pattern = this.pattern;
    if (!pattern || !this.focusSlug || !this.cellEntries.length) return false;
    // 非显式调用（pattern 重建）才允许跳过：已经对中过就不打扰用户当前视野
    if (!force && this.focusSlug === this.lastFocusedSlug) return false;
    let best = null;
    pattern.cells.forEach((cell, i) => {
      if (cell.slug !== this.focusSlug) return;
      const hit = this.nearestCell(i % pattern.columns, Math.floor(i / pattern.columns));
      if (!best || hit.distance < best.distance) best = { ...hit, index: i };
    });
    if (!best) return false;
    this.lastFocusedSlug = this.focusSlug;
    this.centreOnCell(best.column, best.row);
    const entry = this.cellEntries[best.index] ?? null;
    if (entry) { entry.alpha = 1; this.renderer?.setAlpha(entry.layer, entry.loaded); }
    this.focusEntry = entry;
    return true;
  }

  throwTarget(vx, vy, viewports) {
    const max = Math.max(this.viewport.width, this.viewport.height) * viewports;
    const mag = Math.hypot(vx, vy);
    const r = mag > max && mag > 0 ? max / mag : 1;
    this.scroll.targetX += vx * r;
    this.scroll.targetY += vy * r;
  }

  requestTextures() {
    const pattern = this.pattern;
    if (!pattern) return;
    const visible = new Set();
    for (const entry of this.textures.values()) entry.distance = Infinity;
    pattern.cells.forEach((cell, i) => {
      const entry = this.cellEntries[i];
      if (!entry) return;
      const hit = this.nearestCell(i % pattern.columns, Math.floor(i / pattern.columns));
      entry.distance = Math.min(entry.distance, hit.distance);
      const { x, y } = this.cellCentre(hit.column, hit.row);
      if (Math.abs(x - this.viewport.width / 2) <= this.viewport.width / 2 + this.layout.tileW * this.zoom / 2
        && Math.abs(y - this.viewport.height / 2) <= this.viewport.height / 2 + this.layout.tileH * this.zoom / 2) visible.add(entry);
    });
    const pending = [...this.textures.values()].filter((e) => !e.requested && !e.disposed);
    pending.sort((a, b) => {
      if (a === this.focusEntry) return -1;
      if (b === this.focusEntry) return 1;
      return a.distance - b.distance;
    });
    for (const entry of pending) this.textureQueue.push({ entry, priority: visible.has(entry) ? 'high' : 'low' });
    this.pumpTextureLoads();
  }

  pumpTextureLoads() {
    if (!this.active || !this.renderer) return;
    while (this.textureLoads < MAX_TEXTURE_LOADS && this.textureQueue.length) {
      const { entry, priority } = this.textureQueue.shift();
      if (entry.disposed || entry.requested) continue;
      this.textureLoads += 1;
      this.loadTexture(entry, priority).finally(() => {
        this.textureLoads -= 1;
        this.pumpTextureLoads();
      });
    }
  }

  async loadTexture(entry, priority) {
    entry.requested = true;
    const generation = this.textureGeneration;
    entry.failed=false;
    const fail=()=>{if(!entry.disposed&&generation===this.textureGeneration){entry.failed=true;this.invalidate();}};
    let blob = null;
    // 先查 Cache Storage：硬刷新（绕过 HTTP 缓存）时这里还能命中上次的纹理
    try {
      const store = typeof caches !== 'undefined' ? await caches.open(TEXTURE_CACHE) : null;
      const hit = store ? await store.match(entry.src) : null;
      if (hit) blob = await hit.blob();
    } catch {
      blob = null;
    }
    if (!blob) {
      try {
        const res = await fetch(entry.src, { priority });
        if (!res.ok) {fail();return;}
        if (typeof caches !== 'undefined') {
          // ⚠ clone 必须**先**做：等 blob() 读完再 clone 会因 body 已 disturbed 而抛错。
          const copy = res.clone();
          caches.open(TEXTURE_CACHE)
            .then((store) => store.put(entry.src, copy))
            .catch(() => {});
        }
        blob = await res.blob();
      } catch {
        fail();return;
      }
    }
    let bitmap = null;
    try {
      // 只解码到格子纹理的两倍边长，避免 9MP 原图全部驻留 Worker。
      const decodeWidth = Math.min(TEXTURE_DECODE_MAX, Math.ceil(Math.max(this.layout.tileW, this.layout.tileH) * this.dpr * this.supersample * 2));
      try {
        bitmap = await createImageBitmap(blob, { resizeWidth: decodeWidth, resizeQuality: 'medium' });
      } catch {
        bitmap = await createImageBitmap(blob);
      }
    } catch {
      fail();return;
    }
    if (entry.disposed || generation !== this.textureGeneration) { bitmap?.close(); return; }
    // Preserve the exact compressed bytes underlying the visible GPU layer.
    // Selected transitions transfer this Blob instead of repeating an HTTP/CORS request.
    entry.blob = blob;
    this.uploadQueue.push({ entry, image: bitmap });
    this.invalidate();
  }

  drainUploads() {
    const renderer = this.renderer;
    if (!renderer) return false;
    const moving = this.dragging || this.scroll.x !== this.scroll.targetX || this.scroll.y !== this.scroll.targetY;
    if (moving && performance.now() - this.lastUploadAt < FRAME_MS) return false;
    const budget = moving ? UPLOAD_DRAG : UPLOAD_IDLE;
    const started = performance.now();
    let uploaded = false;
    for (let i = 0; i < budget; i += 1) {
      if (!this.uploadQueue.length || performance.now() - started > UPLOAD_BUDGET) return uploaded;
      let pick = 0;
      for (let j = 1; j < this.uploadQueue.length; j += 1) {
        const entry = this.uploadQueue[j].entry;
        if (entry === this.focusEntry) { pick = j; break; }
        if (entry.distance < this.uploadQueue[pick].entry.distance) pick = j;
      }
      const item = this.uploadQueue.splice(pick, 1)[0];
      if (!item) return;
      const { entry, image } = item;
      if (!entry.disposed && entry.layer >= 0) {
        renderer.uploadLayer(entry.layer, image);
        entry.loaded = 1;
        renderer.setAlpha(entry.layer, clamp01(entry.alpha));
        this.post({ type: 'loaded', src: entry.src });
        uploaded = true;
        this.lastUploadAt = performance.now();
      }
      image.close();
    }
    return uploaded;
  }

  announceReady() {
    if (this.announcedReady || this.uploadQueue.length || !this.textures.size) return;
    for (const entry of this.textures.values()) if (!entry.loaded) return;
    this.announcedReady = true;
    this.post({ type: 'ready' });
  }

  invalidate() {
    this.renderRequested = true;
    if (this.running || !this.active || !this.renderer) return;
    this.running = true;
    const now = performance.now();
    this.lastFrame = now - this.frameMs;
    nextFrameAt = now;
    this.frame = raf((t) => this.update(t), this.frameMs);
  }

  // 自适应分辨率按时间累计，120Hz 下不能把 3 帧误当成 60Hz 的 50ms。
  adaptResolution(settled, elapsedMs) {
    const speed = Math.hypot(this.scroll.velX, this.scroll.velY) / 60;
    if (!settled && speed > 8) { this.fastMs += elapsedMs; this.slowMs = 0; }
    else if (settled || speed < 2) { this.slowMs += elapsedMs; this.fastMs = 0; }
    else { this.fastMs = 0; this.slowMs = 0; }
    let scale = this.scale;
    if (this.scale === 1 && this.fastMs >= ADAPT_FAST_MS) scale = SCALE_DOWN;
    else if (this.scale !== 1 && (settled || this.slowMs >= ADAPT_SLOW_MS)) scale = 1;
    if (scale === this.scale) return false;
    this.scale = scale;
    this.renderer?.resize(this.viewport.width, this.viewport.height, this.dpr * scale);
    return true;
  }

  setZoom(next) {
    // Preserve the photograph at the viewport center while the lattice scales.
    const ratio = next / Math.max(this.zoom, 0.001);
    this.scroll.x *= ratio; this.scroll.y *= ratio;
    this.scroll.targetX *= ratio; this.scroll.targetY *= ratio;
    this.zoom = next;
  }

  reportPageFocal(now) {
    const request=this.pageFocalRequest;
    if(!request||!this.pattern||this.gather||this.filterPhase)return;
    const {width,height}=this.viewport,{tileW,tileH,pitchX,pitchY}=this.layout;
    const w=tileW*this.zoom,h=tileH*this.zoom,px=pitchX*this.zoom,py=pitchY*this.zoom;
    if(!px||!py)return;
    const cx=Math.round(-this.scroll.x/px),cy=Math.round(this.scroll.y/py);
    const candidates=[];
    for(let row=cy-Math.ceil(height/py);row<=cy+Math.ceil(height/py);row++){
      for(let col=cx-Math.ceil(width/px);col<=cx+Math.ceil(width/px);col++){
        const i=mod(row,this.pattern.rows)*this.pattern.columns+mod(col,this.pattern.columns);
        const cell=this.pattern.cells[i],entry=this.cellEntries[i];
        const center=this.cellCentre(col,row),left=center.x-w/2,top=center.y-h/2;
        if(!cell||!entry||left<0||top<0||left+w>width||top+h>height)continue;
        candidates.push({cell,entry,col,row,rect:{left,top,width:w,height:h}});
      }
    }
    if(!candidates.length)return;
    const healthy=candidates.filter(c=>!c.entry.failed);
    if(!healthy.length){
      this.pageFocalRequest=null;this.post({type:'page-focal',id:request.id,unavailable:true});return;
    }
    let chosen=candidates.find(c=>c.col===request.chosen?.col&&c.row===request.chosen?.row&&c.cell.slug===request.chosen?.slug);
    if(!chosen||chosen.entry.failed){
      chosen=healthy[Math.floor(Math.random()*healthy.length)];
      request.chosen={col:chosen.col,row:chosen.row,slug:chosen.cell.slug};
      // Give the randomly selected visible image priority over offscreen work.
      this.textureQueue.sort((a,b)=>Number(b.entry===chosen.entry)-Number(a.entry===chosen.entry));
    }
    if((!chosen.entry.loaded||chosen.entry.alpha<.98)&&now-request.started>12000){
      const available=candidates.filter(c=>c.entry.loaded&&c.entry.alpha>=.98);
      if(available.length)chosen=available[Math.floor(Math.random()*available.length)];
    }
    if(!chosen.entry.loaded||chosen.entry.alpha<.98)return;
    this.pageFocalRequest=null;
    this.post({type:'page-focal',id:request.id,slug:chosen.cell.slug,rect:chosen.rect,width,height});
  }

  update(now) {
    const renderer = this.renderer;
    if (!renderer || !this.pattern) { this.running = false; return; }
    const dt = Math.min(Math.max((now - this.lastFrame) / 1e3, 1 / 240), 0.1);
    this.lastFrame = now;
    const uploaded = this.drainUploads();
    this.announceReady();
    const filtering = this.stepFilter(now);
    if (this.gatherStart) {
      const t = Math.min(1, (now - this.gatherStart) / this.gatherDuration);
      this.gather = this.gatherFrom + (1 - this.gatherFrom) * t;
      this.renderRequested = true;
      if (t >= 1) {
        this.gatherStart = 0;
        this.post({ type: 'gather-complete' });
      }
    }
    const requested = this.renderRequested;
    this.renderRequested = false;
    const s = this.scroll;
    const prevX = s.x, prevY = s.y;
    const k = 1 - (1 - this.lerp) ** (dt * 60);
    if (this.snap) {
      const t = Math.min((now - this.snap.start) / SNAP_MS, 1);
      const e = easeOutCubic(Math.max(t, 0));
      s.x = this.snap.fromX + (this.snap.toX - this.snap.fromX) * e;
      s.y = this.snap.fromY + (this.snap.toY - this.snap.fromY) * e;
      if (t >= 1) this.snap = null;
    } else {
      s.x += (s.targetX - s.x) * k;
      s.y += (s.targetY - s.y) * k;
    }
    const nextZoom = this.zoom + (this.targetZoom - this.zoom) * k;
    this.setZoom(Math.abs(this.targetZoom - nextZoom) < 0.0005 ? this.targetZoom : nextZoom);
    if (Math.abs(s.targetX - s.x) < EPS) s.x = s.targetX;
    if (Math.abs(s.targetY - s.y) < EPS) s.y = s.targetY;
    s.velX = (s.x - prevX) / dt;
    s.velY = (s.y - prevY) / dt;
    let fading = false;
    for (const entry of this.textures.values()) {
      if (!entry.loaded || entry.alpha >= 1) continue;
      entry.alpha = Math.min(entry.alpha + dt / FADE_S, 1);
      renderer.setAlpha(entry.layer, clamp01(entry.alpha));
      fading = true;
    }
    const moving = s.x !== s.targetX || s.y !== s.targetY || this.zoom !== this.targetZoom;
    const resized = this.adaptResolution(!moving && !this.dragging, dt * 1000);
    if (!moving && !this.dragging && !this.uploadQueue.length) renderer.finalizeMipmaps();
    const barAnimating = !!this.barVelocity && now - this.barAt < BAR_SETTLE + this.frameMs;
    if (requested || uploaded || resized || moving || fading || filtering || barAnimating) {
      this.render();
      this.reportPageFocal(now);
      // Atlas return may expose the wall only after this exact centered
      // source is actually drawn, not merely after receiving a focus message.
      if (this.focusPaintRequest && this.focusEntry?.loaded && this.gather === 0 && !this.filterPhase) {
        const {id,slug}=this.focusPaintRequest;
        this.focusPaintRequest=null;
        const w=this.layout.tileW*this.zoom,h=this.layout.tileH*this.zoom;
        this.post({type:'focus-prepared',id,slug,blob:this.focusEntry.blob,
          rect:{left:(this.viewport.width-w)/2,top:(this.viewport.height-h)/2,width:w,height:h}});
      }
      if (this.focusRevealRequest!=null) {
        this.post({type:'focus-revealed',id:this.focusRevealRequest});
        this.focusRevealRequest=null;
      }
    }
    if (s.x !== this.lastPostedScroll.x || s.y !== this.lastPostedScroll.y || this.zoom !== this.lastPostedZoom) {
      this.lastPostedScroll = { x: s.x, y: s.y };
      this.lastPostedZoom = this.zoom;
      this.post({ type: 'frameState', x: s.x, y: s.y, zoom: this.zoom });
    }
    if (moving || fading || filtering || this.uploadQueue.length || barAnimating || this.gatherStart) this.frame = raf((t) => this.update(t), this.frameMs);
    else this.running = false;
  }

  render() {
    const { width, height } = this.viewport;
    const { pitchX, pitchY, tileW, tileH } = this.layout;
    const scaledPitchX = pitchX * this.zoom;
    const scaledPitchY = pitchY * this.zoom;
    const { columns, rows } = this.pattern;
    const firstCol = Math.floor((-this.scroll.x - width / 2) / scaledPitchX) - 1;
    const firstRow = Math.floor((this.scroll.y - height / 2) / scaledPitchY) - 1;
    const origin = this.cellCentre(firstCol, firstRow);
    this.renderer.drawGrid({
      width, height,
      originX: origin.x, originY: origin.y,
      offsetColumn: mod(firstCol, columns), offsetRow: mod(firstRow, rows),
      slotsX: Math.ceil(width / scaledPitchX) + 4, slotsY: Math.ceil(height / scaledPitchY) + 4,
      pitchX, pitchY, tileW, tileH,
      zoom: this.zoom,
      gather: this.gather,
      gatherFocus: this.gatherFocus,
      focusMasked:this.focusMasked,
      firstColumn: firstCol, firstRow,
      filter: this.filterPhase && {
        mode: this.filterPhase.mode,
        time: (this.lastFrame - this.filterPhase.start) / 1e3,
        seed: this.filterPhase.seed,
        scatter: this.filterPhase.scatter,
        fade: this.filterPhase.fade,
      },
    });

    const bar = this.leadingBar();
    if (!bar || !bar.width || bar.left + bar.width <= 0 || bar.left >= width || bar.top + bar.height <= 0 || bar.top >= height) return;
    const p = this.dpr * this.scale;
    this.renderer.drawLens({
      x: bar.left * p,
      y: (height - bar.top - bar.height) * p, // GL 原点左下
      width: bar.width * p,
      height: bar.height * p,
      bend: BEND * p, rim: RIM * p, blur: BLUR * p,
      saturate: SATURATE, brightness: BRIGHTNESS,
    });
  }

  // 导航条移动时折射带拖尾（barVelocity）
  leadingBar() {
    const bar = this.bar, vel = this.barVelocity;
    if (!bar || !vel) return bar;
    const t = Math.min(performance.now() - this.barAt + this.frameMs, BAR_SETTLE);
    return {
      left: bar.left + vel.left * t,
      top: bar.top + vel.top * t,
      width: Math.max(0, bar.width + vel.width * t),
      height: Math.max(0, bar.height + vel.height * t),
    };
  }

  dispose() {
    this.active = false;
    this.running = false;
    this.textureGeneration += 1;
    this.textureQueue.length = 0;
    caf(this.frame);
    if (this.rebuildTimer) clearTimeout(this.rebuildTimer);
    if (this.filterTimer) clearTimeout(this.filterTimer);
    if (this.barSettle) clearTimeout(this.barSettle);
    this.rebuildTimer = this.filterTimer = this.barSettle = null;
    for (const { image } of this.uploadQueue) image.close();
    this.uploadQueue.length = 0;
    for (const entry of this.textures.values()) entry.disposed = true;
    this.renderer?.dispose();
    this.renderer = null;
  }
}

const engine = new Engine((msg) => self.postMessage(msg));
self.addEventListener('message', (e) => engine.handle(e.data));
