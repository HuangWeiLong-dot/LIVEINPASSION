<script setup>
// 首页：Three.js 程序化软木板线索板。
//
// 板面、纸纹、图钉与细绳全部在运行时生成，不依赖外部 GLB：
// - 纸张底使用当前主题的 Paper 0002 纹理；
// - 四张人格海报周围各钉三张 echo 印相，共 12 条线索；
// - 左右两张装饰海报；
// - 点击线索进入 /echoes/:slug，点击人格/海报打开 POI；
// - 板面可拖拽，亮/暗主题切换，入场镜头与前景淡入。
//
// 技术要点：
// - three 动态 import：首页首屏才下载。
// - renderer 直接渲染 scene 到屏幕，sRGB 输出，无后期处理。
// - 前景层（绳/钉）单独分组，入场时淡入。
// - 拖拽移动的是「相机所在的 rig」，板子不动。
// - 音频走 useBoardAudio（WebAudio 合成，无外部资产），首次手势解锁。
import {
  computed, nextTick, onActivated, onBeforeUnmount, onDeactivated, onMounted, reactive, ref, watch,
} from 'vue';
import gsap from 'gsap';
import { useRouter } from 'vue-router';
import { useBrandOverlay } from '../composables/useBrandOverlay.js';
import { useBoardAudio } from '../composables/useBoardAudio.js';
import { useTheme } from '../composables/useTheme.js';
import { setBlockCursorHot, clearBlockCursorHot } from '../composables/useBlockCursor.js';
import { LOCAL_ASSETS } from '../data/assets.js';
import { BRAND_QUESTIONS } from '../data/brandQuestions.js';
import {
  PERSONAS, shuffled, makeClues, IDENTITY, ARCHIVE_POSTERS, ARCHIVE_BY_NODE, PAGE_FILES,
} from '../data/homeBoard.js';

const router = useRouter();
const { entered: brandEntered, visible: brandVisible } = useBrandOverlay();
const audio = useBoardAudio();
const { isDark } = useTheme();

const REDUCED = typeof window !== 'undefined'
  && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const isMobile = () => window.innerWidth <= 768;

// ── 主题纸张 ────────────────────────────────────────────────────────────────
const THEME = {
  light: {
    bg: 0xffffff, paper: '#ffffff', ink: '#000000',
    pin: '#ffffff', rope: '#161616',
  },
  dark: {
    bg: 0x000000, paper: '#000000', ink: '#ffffff',
    pin: '#0b0b0b', rope: '#e8e8e8',
  },
};
const themeOf = () => (isDark.value ? THEME.dark : THEME.light);
function paperInk(alpha = 1) {
  return isDark.value ? `rgba(255,255,255,${alpha})` : `rgba(0,0,0,${alpha})`;
}

// ── 资产路径 ────────────────────────────────────────────────────────────────
const A = {
  paperColor: '/me/mms/textures/paper/paper_0002_color_2k.webp',
  paperNormal: '/me/mms/textures/paper/paper_0002_normal_opengl_2k.webp',
  paperRough: '/me/mms/textures/paper/paper_0002_roughness_2k.webp',
};

// ── 常量 ────────────────────────────────────────────────────────────────────
const FOV = 50;
const CAM_Z = { desktop: 5, mobile: 8 };
const CLUES = makeClues();
const FIXED_DISTANCE = isMobile() ? 0.5 : 0.58;
const CARD_SCALE = isMobile() ? 0.7 : 0.5;

const DRAG = {
  speed: 1, friction: 5, smoothing: 25, edgeMargin: 0.75,
  soundDistance: 0.35, soundMinSpeed: 0.5, soundInterval: 0.1,
};
const POSTER_LAYOUT = shuffled(['poster-dead-poets', 'poster-ok-computer']).map((node, i) => ({
  node, x: i ? 89 + Math.random() * 5 : 6 + Math.random() * 5,
  y: 46 + Math.random() * 8, rot: Math.random() * 14 - 7,
}));

// ── UI 状态 ─────────────────────────────────────────────────────────────────
const rootEl = ref(null);
const stageEl = ref(null);
const canvasEl = ref(null);
const ready = ref(false);
const failed = ref(false);
const poiItem = ref(null);
const posterUrls = reactive({});
const introReady = computed(() => brandEntered.value && !brandVisible.value);
const poiImage = computed(() => {
  const it = poiItem.value;
  if (!it) return '';
  if (it.kind === 'persona') return it.persona.img;
  return posterUrls[it.node] || it.image || '';
});
const poiLabel = computed(() => {
  const it = poiItem.value;
  if (!it) return '';
  if (it.kind === 'persona') return 'PERSON OF INTEREST';
  return it.type || '';
});

// ── Three 变量 ──────────────────────────────────────────────────────────────
let T = null; // 动态 import('three')
let scene = null;
let boardGroup = null;
let rig = null;
let camera = null;
let renderer = null;
let boardMesh = null;
let backdropMesh = null;
let boardBox = null;
let identityMesh = null;
let hitPlane = null;
let moonLight = null;
let ambientLight = null;
let spotLight = null;
let spotTarget = null;
let lightFocusX = 0;
let lightFocusY = 0;
let lightFocusOn = false;
let lightHold = false;
// 运镜期间让聚光灯直接追当前生长/聚焦的物件，而不是回到镜头中心
function focusLightAt(x, y) {
  lightFocusX = x;
  lightFocusY = y;
  lightFocusOn = true;
}
let lightsDim = false;
let raycaster = null;
const pinMats = [];
const ropeMats = [];
const pinPositions = new Map();
const pinMeshes = new Map();
const ropeMeshes = new Map();
let introCam = false;
let cineCam = false;
// 菜单枢纽：主板与画框上方独立菜单区域，两区互不重叠
let hubPin = null;
let hubPinHit = null;
let hubPinRing = null;
let identityPinHit = null;
let identityPinRing = null;
let hotPin = null; // 当前悬浮的钉子：'identity' 或 'menu-hub'
let menuStem = null;
const menuBranches = []; // 锚钉 → 7 块父档案
const menuSubAnchors = new Map(); // 父档案 → 自己的子锚点与子档案连线
const openedParents = new Set(); // 已经展开过子档案的父档案
const pageParents = []; // 菜单区域的父档案
const parentPinHits = new Map(); // 主档案钉子热区 → node
const parentPinRings = new Map(); // 主档案钉子高亮圆环
const cineTimelines = new Set(); // 可以长按加速的运镜 timeline
let longPressTimer = 0;
let longPressActive = false;
let menuHubPos = null;
let menuZoneBox = null;
let menuHubOpen = false;
let menuAnimating = false;
let inMenuZone = false;

let tex = null; // 真实纹理集合
let boardPan = { x: 0, y: 0 };
let velocity = { x: 0, y: 0 };
let dragDelta = { x: 0, y: 0 };
let dragSoundTraveled = 0;
let dragSoundCooldown = 0;
let dragLimits = { min: { x: 0, y: 0 }, max: { x: 0, y: 0 } };
let shake = { x: 0, y: 0 };
let camZ = CAM_Z.desktop;
let viewSize = { w: 0, h: 0 };
const ptr = { x: 0, y: 0 }; // NDC 最近一次
let interactive = false;
let introPlayed = false;
let introRunning = false;
let pendingIntro = false;
let isFocused = false;
let focusItem = null;
let poiSave = null;
let raf = 0;
let running = false;
let homeActive = true;
let lastT = 0;
let eager = typeof window !== 'undefined' && window.innerWidth > 768;
let resizeObs = null;
let pointerDown = null;
let dragActive = false;
let suppressTap = false;
const touchPoints = new Map();
let touchLight = false;
let hovered = null;
let pointerDirty = false;

const posts = []; // 海报实体
const papers = []; // 证据实体
const pageFiles = []; // 导航页面档案实体
const scatterPapers = []; // 板外散落的问题纸
const personaByNode = new Map();
const paperByNode = new Map();
const postByNode = new Map();
const pageFileByNode = new Map();
// 菜单区域档案的图钉，入场结束时不能跟着主板图钉一起亮出来
const menuPinIds = new Set();

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const rand = (a, b) => a + Math.random() * (b - a);
const lerp = (a, b, t) => a + (b - a) * t;

// ── 图片 / Canvas 文本工具 ──────────────────────────────────────────────────
const imgCache = new Map();
function loadImage(url) {
  if (!url) return Promise.resolve(null);
  if (imgCache.has(url)) return imgCache.get(url);
  const p = new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    let done = false;
    const fin = (v) => { if (!done) { done = true; resolve(v); } };
    img.onload = () => fin(img);
    img.onerror = () => fin(null);
    img.src = url;
    setTimeout(() => fin(img && img.complete && img.naturalWidth ? img : null), 12000);
  });
  imgCache.set(url, p);
  return p;
}

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}
// 只生成一次单色底片，放映时移动平铺偏移，避免逐帧写全屏像素。
function makeGrainTile() {
  const tile = makeCanvas(256, 256);
  const ctx = tile.getContext('2d');
  const frame = ctx.createImageData(256, 256);
  for (let i = 0; i < frame.data.length; i += 4) {
    const value = (Math.random() + Math.random()) * 127.5;
    frame.data[i] = frame.data[i + 1] = frame.data[i + 2] = value;
    frame.data[i + 3] = 255;
  }
  ctx.putImageData(frame, 0, 0);
  return tile.toDataURL();
}

function drawCover(ctx, img, x, y, w, h) {
  const iw = img.naturalWidth || img.width;
  const ih = img.naturalHeight || img.height;
  let sw = iw; let sh = ih; let sx = 0; let sy = 0;
  if (iw / ih > w / h) { sw = ih * (w / h); sx = (iw - sw) / 2; } else { sh = iw * (h / w); sy = (ih - sh) / 2; }
  ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h);
}

// 纸张底：直接用当前主题的 Paper 0002 纸面
function drawPaper(ctx, w, h) {
  if (themePaperCanvas) {
    ctx.drawImage(themePaperCanvas, 0, 0, themePaperCanvas.width, themePaperCanvas.height, 0, 0, w, h);
    return;
  }
  const dark = isDark.value;
  ctx.fillStyle = dark ? '#060606' : '#fbfbfa';
  ctx.fillRect(0, 0, w, h);
}
function drawStamp(ctx, x, y, text) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(-0.07);
  ctx.strokeStyle = 'rgba(152,48,36,0.75)';
  ctx.lineWidth = 2;
  ctx.strokeRect(0, 0, 76, 28);
  ctx.fillStyle = 'rgba(152,48,36,0.78)';
  ctx.font = '400 13px "JetBrains Mono", monospace';
  ctx.fillText(text, 8, 19);
  ctx.restore();
}
function canvasTex(canvas, srgb = true, flipY = false) {
  const t = new T.CanvasTexture(canvas);
  t.flipY = flipY;
  t.wrapS = T.ClampToEdgeWrapping;
  t.wrapT = T.ClampToEdgeWrapping;
  t.colorSpace = srgb ? T.SRGBColorSpace : T.NoColorSpace;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

// ── 主题纸纹（TextureCan Paper 0002 · CC0，亮白 / 暗黑两套） ────────────────
let boardPaperTex = null;
let boardPaperNormal = null;
let boardPaperRough = null;
let paperBaseTex = null;
let paperNormalTex = null;
let paperRoughTex = null;
let themePaperCanvas = null;
let paperNormalCanvas = null;
let paperRoughCanvas = null;
const paperMats = [];
const paperSurfaceCache = new Map();

function preparePaperCanvases() {
  const toCanvas = (img, size) => {
    if (!img) return null;
    const c = makeCanvas(size, size);
    c.getContext('2d').drawImage(img, 0, 0, size, size);
    return c;
  };
  paperNormalCanvas = toCanvas(tex?.paperNormal, 2048);
  paperRoughCanvas = toCanvas(tex?.paperRough, 1024);
}

function makePaperFromImages(dark) {
  const N = 2048;
  const c = makeCanvas(N, N);
  const ctx = c.getContext('2d');
  ctx.fillStyle = dark ? '#000000' : '#ffffff';
  ctx.fillRect(0, 0, N, N);
  const normalData = paperNormalCanvas
    ? paperNormalCanvas.getContext('2d').getImageData(0, 0, N, N).data
    : null;
  let colorData = null;
  if (tex?.paperColor) {
    const tc = makeCanvas(N, N);
    const tctx = tc.getContext('2d');
    tctx.drawImage(tex.paperColor, 0, 0, N, N);
    colorData = tctx.getImageData(0, 0, N, N).data;
  }
  // 固定方向的虚拟光，把 Paper 0002 的法线烘进颜色里：
  // 背景保持纯白/纯黑，同时能看到纸张的折痕与微凹凸。
  const lx = 0.42; const ly = 0.5; const lz = 0.76;
  const img = ctx.getImageData(0, 0, N, N);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    let t = 0.5;
    if (normalData) {
      const nx = normalData[i] / 127.5 - 1;
      const ny = normalData[i + 1] / 127.5 - 1;
      const nz = normalData[i + 2] / 127.5 - 1;
      const dot = nx * lx + ny * ly + nz * lz;
      t = clamp((dot - 0.58) / 0.32, 0, 1);
    }
    let lum = 0.72;
    if (colorData) {
      lum = (colorData[i] * 0.2126 + colorData[i + 1] * 0.7152 + colorData[i + 2] * 0.0722) / 255;
    }
    let v = dark
      ? t * 26 + (lum - 0.5) * 2
      : 230 + t * 25 + (lum - 0.5) * 3;
    v = clamp(Math.round(v), 0, 255);
    d[i] = v;
    d[i + 1] = v;
    d[i + 2] = v;
    d[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return { map: c };
}

function makePaperSurface(dark) {
  if (paperSurfaceCache.has(dark)) return paperSurfaceCache.get(dark);
  const result = paperNormalCanvas
    ? makePaperFromImages(dark)
    : makeProceduralPaperSurface(dark);
  paperSurfaceCache.set(dark, result);
  return result;
}

function makeProceduralPaperSurface(dark) {
  const H = 1024;
  const N = 2048;
  const hash = (x, y) => {
    let h = x * 374761393 + y * 668265263;
    h = (h ^ (h >> 13)) * 1274126177;
    return ((h ^ (h >> 16)) >>> 0) / 4294967295;
  };
  const vnoise = (x, y) => {
    const xi = Math.floor(x); const yi = Math.floor(y);
    const xf = x - xi; const yf = y - yi;
    const u = xf * xf * (3 - 2 * xf);
    const v = yf * yf * (3 - 2 * yf);
    const a = hash(xi, yi); const b = hash(xi + 1, yi);
    const c = hash(xi, yi + 1); const d = hash(xi + 1, yi + 1);
    const top = a + (b - a) * u;
    const bot = c + (d - c) * u;
    return top + (bot - top) * v;
  };
  const fbm = (x, y) => {
    let s = 0; let amp = 0.5; let f = 1;
    for (let o = 0; o < 4; o += 1) {
      s += amp * vnoise(x * f, y * f);
      f *= 2.03; amp *= 0.5;
    }
    return s / 0.9375;
  };

  // 1) 多尺度高度场
  const height = new Float32Array(H * H);
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < H; x += 1) {
      const nx = x / H; const ny = y / H;
      let h = 0.55 * fbm(nx * 6, ny * 6)
        + 0.25 * fbm(nx * 22, ny * 22)
        + 0.14 * fbm(nx * 80, ny * 80)
        + 0.06 * fbm(nx * 240, ny * 240);
      h = 0.5 + (h - 0.5) * 0.85 + (Math.random() - 0.5) * 0.025;
      height[y * H + x] = clamp(h, 0, 1);
    }
  }
  const hc = makeCanvas(H, H);
  const hctx = hc.getContext('2d');
  const himg = hctx.createImageData(H, H);
  for (let i = 0; i < H * H; i += 1) {
    const v = Math.round(height[i] * 255);
    himg.data[i * 4] = v;
    himg.data[i * 4 + 1] = v;
    himg.data[i * 4 + 2] = v;
    himg.data[i * 4 + 3] = 255;
  }
  hctx.putImageData(himg, 0, 0);
  // 纸纤维：极细的短线，织进高度场
  hctx.lineWidth = 1;
  for (let i = 0; i < 2200; i += 1) {
    const x = Math.random() * H;
    const y = Math.random() * H;
    const len = 5 + Math.random() * 26;
    const ang = (Math.random() - 0.5) * 0.6;
    const a = 0.03 + Math.random() * 0.06;
    hctx.strokeStyle = dark ? `rgba(255,255,255,${a})` : `rgba(0,0,0,${a})`;
    hctx.beginPath();
    hctx.moveTo(x, y);
    hctx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
    hctx.stroke();
  }
  const hdata = hctx.getImageData(0, 0, H, H).data;
  for (let i = 0; i < H * H; i += 1) height[i] = hdata[i * 4] / 255;

  // 2) 颜色：纯白 / 纯黑，只带极细的深浅颗粒
  const ac = makeCanvas(N, N);
  const actx = ac.getContext('2d');
  const aimg = actx.createImageData(N, N);
  const base = dark ? 6 : 250;
  const spread = dark ? 18 : 14;
  for (let y = 0; y < N; y += 1) {
    for (let x = 0; x < N; x += 1) {
      const h = height[(y >> 1) * H + (x >> 1)];
      const grain = Math.random() - 0.5;
      let v = base + (h - 0.5) * spread + grain * (dark ? 8 : 5);
      v = clamp(Math.round(v), 0, 255);
      const i = (y * N + x) * 4;
      aimg.data[i] = v;
      aimg.data[i + 1] = v;
      aimg.data[i + 2] = v;
      aimg.data[i + 3] = 255;
    }
  }
  actx.putImageData(aimg, 0, 0);
  // 颜色层再补一层极细纤维
  actx.lineWidth = 1;
  for (let i = 0; i < 2600; i += 1) {
    const x = Math.random() * N;
    const y = Math.random() * N;
    const len = 8 + Math.random() * 40;
    const ang = (Math.random() - 0.5) * 0.5;
    const a = dark ? 0.02 + Math.random() * 0.04 : 0.012 + Math.random() * 0.03;
    actx.strokeStyle = dark ? `rgba(255,255,255,${a})` : `rgba(0,0,0,${a})`;
    actx.beginPath();
    actx.moveTo(x, y);
    actx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
    actx.stroke();
  }

  // 3) 法线贴图
  const nc = makeCanvas(H, H);
  const nctx = nc.getContext('2d');
  const nimg = nctx.createImageData(H, H);
  const strength = 2.2;
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < H; x += 1) {
      const xl = height[y * H + (x > 0 ? x - 1 : x)];
      const xr = height[y * H + (x < H - 1 ? x + 1 : x)];
      const yu = height[(y > 0 ? y - 1 : y) * H + x];
      const yd = height[(y < H - 1 ? y + 1 : y) * H + x];
      let nx = (xl - xr) * strength;
      let ny = (yu - yd) * strength;
      const inv = 1 / Math.sqrt(nx * nx + ny * ny + 1);
      nx *= inv; ny *= inv;
      const nz = inv;
      const i = (y * H + x) * 4;
      nimg.data[i] = Math.round((nx * 0.5 + 0.5) * 255);
      nimg.data[i + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      nimg.data[i + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      nimg.data[i + 3] = 255;
    }
  }
  nctx.putImageData(nimg, 0, 0);
  const result = { map: ac, normal: nc };
  return result;
}

function refreshPaperTextures() {
  if (!T) return;
  const surface = makePaperSurface(isDark.value);
  const normalCanvas = surface.normal || paperNormalCanvas;
  const roughCanvas = surface.rough || paperRoughCanvas;
  const nextMap = canvasTex(surface.map, true);
  const nextNormal = normalCanvas ? canvasTex(normalCanvas, false, true) : null;
  const nextRough = roughCanvas ? canvasTex(roughCanvas, false, true) : null;
  nextMap.anisotropy = 8;
  if (nextNormal) nextNormal.anisotropy = 8;
  if (nextRough) nextRough.anisotropy = 8;
  const oldMap = boardPaperTex;
  const oldNormal = boardPaperNormal;
  const oldRough = boardPaperRough;
  const oldBase = paperBaseTex;
  const oldPaperNormal = paperNormalTex;
  const oldPaperRough = paperRoughTex;
  themePaperCanvas = surface.map;
  boardPaperTex = nextMap;
  boardPaperNormal = nextNormal;
  boardPaperRough = nextRough;
  const bc = makeCanvas(256, 256);
  bc.getContext('2d').drawImage(surface.map, 0, 0, 256, 256);
  paperBaseTex = canvasTex(bc, true);
  paperNormalTex = nextNormal;
  paperRoughTex = nextRough;
  if (tex) {
    tex.boardPaper = boardPaperTex;
    tex.boardNormal = boardPaperNormal;
    tex.boardRough = boardPaperRough;
    tex.paperBase = paperBaseTex;
    tex.paperNormal = paperNormalTex;
    tex.paperRough = paperRoughTex;
  }
  if (boardMesh?.material) {
    boardMesh.material.map = boardPaperTex;
    if (boardMesh.material.normalMap !== undefined) boardMesh.material.normalMap = boardPaperNormal;
    if (boardMesh.material.roughnessMap !== undefined) boardMesh.material.roughnessMap = boardPaperRough;
    boardMesh.material.needsUpdate = true;
  }
  if (backdropMesh?.material) {
    backdropMesh.material.map = boardPaperTex;
    if (backdropMesh.material.normalMap !== undefined) backdropMesh.material.normalMap = boardPaperNormal;
    if (backdropMesh.material.roughnessMap !== undefined) backdropMesh.material.roughnessMap = boardPaperRough;
    backdropMesh.material.needsUpdate = true;
  }
  for (const m of paperMats) {
    m.normalMap = paperNormalTex;
    m.roughnessMap = paperRoughTex;
    m.needsUpdate = true;
  }
  oldMap?.dispose?.();
  oldNormal?.dispose?.();
  oldRough?.dispose?.();
  oldBase?.dispose?.();
  oldPaperNormal?.dispose?.();
  oldPaperRough?.dispose?.();
}

// ── 内容纹理生成 ────────────────────────────────────────────────────────────
// 线索按参考站做成撕下来的证据纸片：不规则撕边 + 黑白冲印 + 纸纹叠印。
function hashStr(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
function mulberry32(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
// 线索纸片高度按 node 固定错开，避免 12 张完全一样
function cluePaperHeight(clue) {
  const r = mulberry32(hashStr(String(clue?.node || clue?.slug || 'clue')))();
  return Math.round(512 * (1.16 + r * 0.32));
}
// 图1那种打字机文件纸：标题 / 日期 / 正文节选排成两栏
function wrapLines(ctx, text, maxWidth) {
  const words = String(text || '').toUpperCase().split(/\s+/).filter(Boolean);
  const lines = [];
  let line = '';
  for (const w of words) {
    const t = line ? `${line} ${w}` : w;
    if (line && ctx.measureText(t).width > maxWidth) {
      lines.push(line);
      line = w;
    } else {
      line = t;
    }
  }
  if (line) lines.push(line);
  return lines;
}
function drawDocumentPaper(ctx, clue, W, H) {
  const ink = (a) => (isDark.value ? `rgba(244,242,236,${a})` : `rgba(24,21,17,${a})`);
  const m = 42;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = ink(0.58);
  ctx.font = '400 12px "JetBrains Mono", monospace';
  ctx.fillText(`${String(clue.group || '').toUpperCase()} / ECHO FILE`, m, 58);
  ctx.fillStyle = ink(0.96);
  ctx.font = '500 25px "Oswald", sans-serif';
  const titleLines = wrapLines(ctx, clue.title, W - m * 2);
  let y = 92;
  for (const l of titleLines.slice(0, 2)) {
    ctx.fillText(l, m, y);
    y += 30;
  }
  ctx.fillStyle = ink(0.5);
  ctx.font = '400 10.5px "JetBrains Mono", monospace';
  ctx.fillText(String(clue.date || '').toUpperCase(), m, y + 2);
  y += 20;
  // 仅有文字的档案：正文两栏直接铺满页面
  const bodyY = y + 16;
  const gutter = 24;
  const colW = (W - m * 2 - gutter) / 2;
  const lineH = 18;
  const maxLines = Math.max(3, Math.floor((H - m - bodyY) / lineH));
  ctx.fillStyle = ink(0.86);
  ctx.font = '400 11px "JetBrains Mono", monospace';
  const lines = wrapLines(ctx, clue.excerpt || clue.title, colW);
  const use = Math.min(lines.length, maxLines * 2);
  const perCol = Math.min(maxLines, Math.ceil(use / 2));
  let idx = 0;
  for (let c = 0; c < 2 && idx < use; c += 1) {
    const x = m + c * (colW + gutter);
    for (let r = 0; r < perCol && idx < use; r += 1) {
      ctx.fillText(lines[idx], x, bodyY + r * lineH);
      idx += 1;
    }
  }
}
function makeClueDocCanvas(clue) {
  const W = 512; const H = cluePaperHeight(clue);
  const canvas = makeCanvas(W, H);
  const ctx = canvas.getContext('2d');
  drawPaper(ctx, W, H);
  drawDocumentPaper(ctx, clue, W, H);
  return canvas;
}
// 实际的图片：单独一张满幅做旧照片，默认黑白、悬浮换彩色
function makeCluePhotoCanvas(clue, img, color = false) {
  const W = 512; const H = cluePaperHeight(clue);
  const canvas = makeCanvas(W, H);
  const ctx = canvas.getContext('2d');
  drawPaper(ctx, W, H);
  drawAgedPhoto(ctx, img, W, H, color);
  return canvas;
}
// 板外问题：不换行，一条问题始终排成一行（太长就缩字号）
function makeQuestionCanvas(question) {
  const W = 380; const H = 110;
  const text = String(question || '').toUpperCase();
  const canvas = makeCanvas(W, H);
  const ctx = canvas.getContext('2d');
  const maxW = W - 28;
  ctx.font = '500 34px "Oswald", sans-serif';
  const width = ctx.measureText(text).width;
  if (width > maxW) {
    const size = Math.max(19, Math.floor(34 * maxW / width));
    ctx.font = `500 ${size}px "Oswald", sans-serif`;
  }
  const ink = (a) => (isDark.value ? `rgba(244,242,236,${a})` : `rgba(24,21,17,${a})`);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = ink(0.85);
  ctx.fillText(text, W / 2, H / 2, maxW);
  return canvas;
}

// 主档案（菜单入口）：竖版纸，只写菜单按钮名与一句描述
function makePageFileCanvas(file) {
  const W = 320; const H = 512;
  const canvas = makeCanvas(W, H);
  const ctx = canvas.getContext('2d');
  drawPaper(ctx, W, H);
  const ink = (a) => (isDark.value ? `rgba(244,242,236,${a})` : `rgba(24,21,17,${a})`);
  const m = 30;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = ink(0.96);
  ctx.font = '500 46px "Oswald", sans-serif';
  ctx.fillText(file.title, m, 92);
  ctx.strokeStyle = ink(0.3);
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(m, 112);
  ctx.lineTo(W - m, 112);
  ctx.stroke();
  if (file.description) {
    ctx.fillStyle = ink(0.72);
    ctx.font = '400 11.5px "JetBrains Mono", monospace';
    const lines = wrapLines(ctx, file.description, W - m * 2);
    let y = 144;
    for (const l of lines.slice(0, 12)) {
      ctx.fillText(l, m, y);
      y += 18;
    }
  }
  return canvas;
}

// 子档案：更小的照片卡，只有照片 + 名字，不加描述
function makeChildFileCanvas(file, img = null) {
  const W = 320; const H = 400;
  const canvas = makeCanvas(W, H);
  const ctx = canvas.getContext('2d');
  drawPaper(ctx, W, H);
  const ink = (a) => (isDark.value ? `rgba(244,242,236,${a})` : `rgba(24,21,17,${a})`);
  const photoH = img ? 286 : 0;
  if (img) {
    drawAgedPhoto(ctx, img, W, photoH, false);
    ctx.strokeStyle = ink(0.2);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(18, photoH + 14);
    ctx.lineTo(W - 18, photoH + 14);
    ctx.stroke();
  }
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = ink(img ? 0.95 : 0.85);
  ctx.font = '500 26px "Oswald", sans-serif';
  ctx.fillText(file.title, W / 2, img ? H - 52 : H / 2);
  return canvas;
}

// 人格照片：满幅做旧黑白，保留纸纹和暗角，不加白边/相框
function drawAgedPhoto(ctx, img, W, H, color = false) {
  if (!img) return;
  ctx.save();
  ctx.filter = color ? 'contrast(1.02) brightness(1.0)' : 'grayscale(1) contrast(1.08) brightness(0.98)';
  drawCover(ctx, img, 0, 0, W, H);
  ctx.filter = 'none';
  if (themePaperCanvas) {
    ctx.globalCompositeOperation = 'overlay';
    ctx.globalAlpha = isDark.value ? 0.18 : 0.12;
    ctx.drawImage(themePaperCanvas, 0, 0, W, H);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }
  const vg = ctx.createRadialGradient(
    W / 2, H / 2, Math.min(W, H) * 0.34,
    W / 2, H / 2, Math.max(W, H) * 0.72,
  );
  vg.addColorStop(0, 'rgba(0,0,0,0)');
  vg.addColorStop(1, isDark.value ? 'rgba(0,0,0,0.42)' : 'rgba(30,24,18,0.22)');
  ctx.fillStyle = vg;
  ctx.fillRect(0, 0, W, H);
  ctx.restore();
}
// 人格名称放在照片下方，不用底部色块
function drawPersonaLabel(ctx, text, W, H, size = 38) {
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.font = `500 ${size}px "Oswald", sans-serif`;
  ctx.fillStyle = 'rgba(244,238,226,0.94)';
  ctx.shadowColor = 'rgba(0,0,0,0.55)';
  ctx.shadowBlur = 10;
  ctx.shadowOffsetY = 2;
  ctx.fillText(String(text || '').toUpperCase(), W / 2, H - 62, W * 0.92);
  ctx.restore();
}
function makePersonaCanvas(p, img) {
  const W = 768; const H = 1024;
  const c = makeCanvas(W, H);
  const ctx = c.getContext('2d');
  drawPaper(ctx, W, H);
  drawAgedPhoto(ctx, img, W, H);
  drawPersonaLabel(ctx, p.name, W, H, isMobile() ? 92 : 56);
  return c;
}

function makePosterCanvas(item, img, altImg) {
  const W = 768; const H = 1024;
  const c = makeCanvas(W, H);
  const ctx = c.getContext('2d');
  drawPaper(ctx, W, H);
  if (item.kind === 'photo' && img) {
    ctx.save();
    ctx.filter = 'grayscale(1) contrast(1.12) brightness(0.92)';
    drawCover(ctx, img, 0, 0, W, H);
    ctx.restore();
  } else if (item.kind === 'decor' && img) {
    // 电影/专辑海报只留画面，不再写标题和类型描述
    ctx.save();
    ctx.filter = 'grayscale(1) contrast(1.15) brightness(0.9)';
    drawCover(ctx, img, 0, 0, W, H);
    ctx.restore();
  } else if (item.kind === 'doc') {
    // 打字机卷宗：类型标签 + 标题 + 摘录/制作名单
    ctx.fillStyle = paperInk(0.72);
    ctx.font = '400 19px "JetBrains Mono", monospace';
    ctx.textAlign = 'left';
    ctx.fillText(String(item.type || 'RECOVERED DOCUMENT').toUpperCase(), 54, 96);
    ctx.fillStyle = paperInk(1);
    ctx.font = '500 54px "Oswald", sans-serif';
    const title = String(item.title || '').toUpperCase().split(' ');
    let ty = 178;
    let line = '';
    for (const w of title) {
      const test = line ? `${line} ${w}` : w;
      if (ctx.measureText(test).width > W - 108) { ctx.fillText(line, 54, ty); ty += 58; line = w; } else line = test;
    }
    if (line) { ctx.fillText(line, 54, ty); ty += 58; }
    ctx.fillStyle = paperInk(0.78);
    ctx.font = '400 21px "JetBrains Mono", monospace';
    const body = String(item.description || '').toUpperCase();
    const words = body.split(' ');
    let line2 = '';
    let by = ty + 54;
    for (const w of words) {
      const t2 = line2 ? `${line2} ${w}` : w;
      if (ctx.measureText(t2).width > W - 108) { ctx.fillText(line2, 54, by); by += 30; line2 = w; } else line2 = t2;
      if (by > H - 220) break;
    }
    if (line2) ctx.fillText(line2, 54, by);
    if (item.credits) {
      let cy = H - 300;
      for (const [k, v] of item.credits) {
        ctx.fillStyle = paperInk(0.55);
        ctx.font = '400 15px "JetBrains Mono", monospace';
        ctx.fillText(k, 54, cy);
        ctx.fillStyle = paperInk(0.9);
        ctx.fillText(v, 280, cy);
        cy += 30;
      }
    }
    drawStamp(ctx, W - 150, H - 146, 'FILE');
  }
  if (item.kind === 'doc') {
    ctx.strokeStyle = isDark.value ? 'rgba(255,255,255,0.08)' : 'rgba(26,23,19,0.12)';
    ctx.strokeRect(6.5, 6.5, W - 13, H - 13);
  }
  return c;
}

function makeIdentityCanvas(img) {
  const W = 640; const H = 900;
  const c = makeCanvas(W, H);
  const ctx = c.getContext('2d');
  drawPaper(ctx, W, H);
  drawAgedPhoto(ctx, img, W, H);
  drawPersonaLabel(ctx, 'I N D I V I D U A T I O N', W, H);
  return c;
}

// ── 纹理加载（Paper 0002） ──────────────────────────────────────────────────
async function loadStyleTextures() {
  const [paperColor, paperNormal, paperRough] = await Promise.all([
    loadImage(A.paperColor),
    loadImage(A.paperNormal),
    loadImage(A.paperRough),
  ]);
  return { paperColor, paperNormal, paperRough };
}

// ── 场景构建 ────────────────────────────────────────────────────────────────
function initScene() {
  scene = new T.Scene();
  scene.background = new T.Color(themeOf().bg);
  rig = new T.Group();
  scene.add(rig);
  camera = new T.PerspectiveCamera(FOV, 1, 0.1, 1000);
  camZ = isMobile() ? CAM_Z.mobile : CAM_Z.desktop;
  camera.position.set(0, 0, camZ * FIXED_DISTANCE);
  camera.lookAt(0, 0, 0);
  rig.add(camera);
  raycaster = new T.Raycaster();
}

function initLights() {
  moonLight = new T.DirectionalLight(0xffffff, 0.1);
  moonLight.position.set(-3, 4, 6);
  moonLight.target.position.set(0, 0, 0);
  moonLight.castShadow = false;
  moonLight.shadow.mapSize.set(1024, 1024);
  moonLight.shadow.camera.near = 1;
  moonLight.shadow.camera.far = 7;
  moonLight.shadow.camera.left = -9;
  moonLight.shadow.camera.right = 9;
  moonLight.shadow.camera.top = 9;
  moonLight.shadow.camera.bottom = -9;
  moonLight.shadow.bias = -1e-4;
  moonLight.shadow.autoUpdate = false;
  moonLight.shadow.needsUpdate = true;
  scene.add(moonLight);
  scene.add(moonLight.target);

  ambientLight = new T.AmbientLight(0xffffff, 0.55);
  scene.add(ambientLight);

  // 真实聚光灯：跟随镜头中心/鼠标，照亮一小块纸面
  spotTarget = new T.Object3D();
  spotTarget.position.set(0, 0, 0);
  scene.add(spotTarget);
  spotLight = new T.SpotLight(0xffffff, 9, 30, isMobile() ? 0.15 : 0.145, 0.72, 1.2);
  spotLight.position.set(0, 0.6, 6);
  spotLight.target = spotTarget;
  spotLight.castShadow = false;
  scene.add(spotLight);
}

function makePaperMaterial(mapTex, { alpha = 1 } = {}) {
  const mat = new T.MeshStandardMaterial({
    map: mapTex,
    normalMap: tex.paperNormal,
    normalScale: new T.Vector2(0.55, 0.55),
    roughnessMap: tex.paperRough,
    metalness: 0,
    roughness: 1,
    emissive: new T.Color(0xffffff),
    emissiveMap: mapTex,
    emissiveIntensity: 0,
    transparent: true,
    opacity: alpha,
    side: T.FrontSide,
  });
  mat.shadowSide = 0;
  paperMats.push(mat);
  mat.needsUpdate = true;
  return mat;
}

// ── 程序化重建线索板 ────────────────────────────────────────────────────────
function buildProceduralBoard() {
  boardGroup = new T.Group();
  scene.add(boardGroup);

  const aspect = window.innerWidth / Math.max(1, window.innerHeight);
  const vh = 2 * Math.tan((FOV * Math.PI) / 360) * camZ;
  const vw = vh * aspect;
  const portrait = aspect < 0.85;
  const boardW = Math.min(vw * (portrait ? 1.14 : 1.24), vh * 2.45);
  // 手机竖屏：压缩纵向跨度，避免整块板被拉得过长、卡片稀疏散落
  const boardH = vh * (portrait ? 1.04 : 1.28);
  const unit = boardW / 100;
  const px = (p) => (p / 100 - 0.5) * boardW;
  const py = (p) => (0.5 - p / 100) * boardH;
  const fgMats = [];
  const fgMeshes = [];

  // 纸面
  const plane = new T.Mesh(
    new T.PlaneGeometry(boardW, boardH),
    new T.MeshStandardMaterial({
      map: tex.boardPaper,
      normalMap: tex.boardNormal,
      normalScale: new T.Vector2(0.35, 0.35),
      roughnessMap: tex.boardRough,
      roughness: 1,
      metalness: 0,
    }),
  );
  plane.position.z = -0.02;
  boardGroup.add(plane);
  boardMesh = plane;
  boardBox = new T.Box3(
    new T.Vector3(-boardW / 2, -boardH / 2, -0.02),
    new T.Vector3(boardW / 2, boardH / 2, -0.02),
  );

  // 边框外的墙面：和板面同材质向外延伸，聚光灯可以照到画框之外
  const backdrop = new T.Mesh(
    new T.PlaneGeometry(boardW * 3.4, boardH * 5.2),
    new T.MeshStandardMaterial({
      map: tex.boardPaper,
      normalMap: tex.boardNormal,
      normalScale: new T.Vector2(0.35, 0.35),
      roughnessMap: tex.boardRough,
      roughness: 1,
      metalness: 0,
    }),
  );
  backdrop.position.z = -0.06;
  boardGroup.add(backdrop);
  backdropMesh = backdrop;

  const makeCard = (node, wPct, ratio, xPct, yPct, rot, z, mapTex) => {
    const w = unit * wPct;
    const h = w * ratio;
    const mesh = new T.Mesh(new T.PlaneGeometry(w, h), makePaperMaterial(mapTex || tex.paperBase));
    mesh.name = node;
    mesh.position.set(px(xPct), py(yPct), z);
    mesh.rotation.z = (rot || 0) * (Math.PI / 180);
    boardGroup.add(mesh);
    return { w, h, mesh, mat: mesh.material };
  };

  // 按纸面宽度取景，限制横屏下的高度；避让计算与实际卡片共用尺寸。
  const portraitWidth = Math.min(portrait ? 28 : 21, 30 * vh / boardW);
  const personaWidth = Math.min(portrait ? 16 : 13, 16 * vh / boardW);
  const center = IDENTITY;
  const idCard = makeCard('identity', portraitWidth, 900 / 640, center.x, center.y, center.rot, 0.08);
  identityMesh = idCard.mesh;
  identityMesh.userData.identity = true;

  // 每个象限保留一组线索，洗牌身份并在区域内随机落点。
  const layout = shuffled(PERSONAS).map((p, i) => ({
    p, width: personaWidth * (0.88 + Math.random() * 0.22),
    x: (i % 2 ? 70 : 16) + Math.random() * 14,
    y: (i < 2 ? 17 : 67) + Math.random() * 15,
    rot: Math.random() * 16 - 8,
  }));
  for (const { p, width, x, y, rot } of layout) {
    const c = makeCard(p.id, width, 1024 / 768, x, y, rot, 0.06);
    const entry = {
      kind: 'persona', node: p.id, persona: p, mesh: c.mesh, mat: c.mat,
      basePos: c.mesh.position.clone(), baseRot: c.mesh.rotation.clone(),
      w: c.w, h: c.h,
    };
    posts.push(entry);
    personaByNode.set(p.id, entry);
  }

  // 12 条 echo：文字档案 / 实际图片 / 图片+档案；随机散开，避开彼此、人格和海报
  const clueW = 7.3 * CARD_SCALE;
  const GAP = 0.18; // 卡片之间的最小世界间距
  const occupied = [];
  const rectAt = (xPct, yPct, wPct, ratio, rot) => {
    const w = (wPct / 100) * boardW;
    const h = w * ratio;
    const cx = (xPct / 100 - 0.5) * boardW;
    const cy = (0.5 - yPct / 100) * boardH;
    const a = Math.abs((rot || 0) * (Math.PI / 180));
    return {
      cx,
      cy,
      ex: Math.abs(Math.cos(a)) * w * 0.5 + Math.abs(Math.sin(a)) * h * 0.5,
      ey: Math.abs(Math.sin(a)) * w * 0.5 + Math.abs(Math.cos(a)) * h * 0.5,
    };
  };
  const hits = (r, list = occupied) => list.some((o) => (
    Math.abs(r.cx - o.cx) < r.ex + o.ex + GAP
    && Math.abs(r.cy - o.cy) < r.ey + o.ey + GAP
  ));
  const findSpot = (rnd, bx, by, brot, wPct, ratio, zoneX, zoneY) => {
    // 先在原位置附近随机找一个完全不重叠的落点
    for (let k = 0; k < 90; k += 1) {
      const x = clamp(bx + (rnd() * 2 - 1) * zoneX, 4, 96);
      const y = clamp(by + (rnd() * 2 - 1) * zoneY, 5, 95);
      const rot = brot + (rnd() * 2 - 1) * 8;
      if (!hits(rectAt(x, y, wPct, ratio, rot))) return { x, y, rot };
    }
    // 局部找不到就全板扫描，按离原位的距离由近到远，保证不重叠
    const cells = [];
    for (let x = 5; x <= 95; x += 2.5) {
      for (let y = 6; y <= 94; y += 2.5) {
        cells.push({ x, y, d: (x - bx) ** 2 + (y - by) ** 2 });
      }
    }
    cells.sort((a, b) => a.d - b.d);
    for (const cell of cells) {
      const rot = brot + (rnd() * 2 - 1) * 8;
      if (!hits(rectAt(cell.x, cell.y, wPct, ratio, rot))) {
        return { x: cell.x, y: cell.y, rot };
      }
    }
    return { x: bx, y: by, rot: brot };
  };
  occupied.push(rectAt(center.x, center.y, portraitWidth, 900 / 640, center.rot));
  for (const p of layout) occupied.push(rectAt(p.x, p.y, p.width, 1024 / 768, p.rot));
  for (const pl of POSTER_LAYOUT) occupied.push(rectAt(pl.x, pl.y, 6.8 * CARD_SCALE, 1024 / 768, pl.rot));

  for (let i = 0; i < CLUES.length; i += 1) {
    const c = CLUES[i];
    const mode = i % 3; // 0 文字档案，1 实际图片，2 图片 + 档案
    const clueZ = 0.04 + i * 0.0005;
    const rnd = Math.random;
    const group = layout.find(({ p }) => p.id === c.group);
    const ratio = cluePaperHeight(c) / 512;
    let docPos = null;
    if (mode !== 1) {
      docPos = findSpot(rnd, group.x, group.y, c.rot, clueW, ratio, 23, 21);
      const map = canvasTex(makeClueDocCanvas(c), true, true);
      const card = makeCard(`${c.node}-doc`, clueW, ratio, docPos.x, docPos.y, docPos.rot, clueZ, map);
      occupied.push(rectAt(docPos.x, docPos.y, clueW, ratio, docPos.rot));
      const entry = {
        kind: 'clue', artifact: 'doc', node: `${c.node}-doc`, clue: c,
        mesh: card.mesh, mat: card.mat,
        basePos: card.mesh.position.clone(), baseRot: card.mesh.rotation.clone(),
        isCentral: true, w: card.w, h: card.h, mapBW: map, mapColor: null,
        link: true,
      };
      papers.push(entry);
      paperByNode.set(entry.node, entry);
    }
    if (mode !== 0) {
      let pos = null;
      if (mode === 2) {
        // 图片和档案是一组，但也不允许压住彼此，只尽量挨着
        for (let k = 0; k < 60; k += 1) {
          const ang = rnd() * Math.PI * 2;
          const dist = 4.8 + rnd() * 3.2;
          const x = clamp(docPos.x + Math.cos(ang) * dist, 4, 96);
          const y = clamp(docPos.y + Math.sin(ang) * dist * 0.65, 5, 95);
          const rot = docPos.rot + (rnd() * 2 - 1) * 10;
          if (!hits(rectAt(x, y, clueW, ratio, rot))) {
            pos = { x, y, rot };
            break;
          }
        }
        if (!pos) pos = findSpot(rnd, docPos.x, docPos.y, docPos.rot, clueW, ratio, 5, 4);
      } else {
        pos = findSpot(rnd, group.x, group.y, c.rot, clueW, ratio, 23, 21);
      }
      const map = canvasTex(makeCluePhotoCanvas(c, null), true, true);
      const card = makeCard(`${c.node}-img`, clueW, ratio, pos.x, pos.y, pos.rot, clueZ + 0.002, map);
      occupied.push(rectAt(pos.x, pos.y, clueW, ratio, pos.rot));
      const entry = {
        kind: 'clue', artifact: 'img', node: `${c.node}-img`, clue: c,
        mesh: card.mesh, mat: card.mat,
        basePos: card.mesh.position.clone(), baseRot: card.mesh.rotation.clone(),
        isCentral: true, w: card.w, h: card.h, mapBW: map, mapColor: null,
        link: mode === 1,
      };
      papers.push(entry);
      paperByNode.set(entry.node, entry);
    }
  }

  // 两张装饰海报
  for (const pl of POSTER_LAYOUT) {
    const item = ARCHIVE_BY_NODE[pl.node];
    if (!item) continue;
    const c = makeCard(pl.node, 6.8 * CARD_SCALE, 1024 / 768, pl.x, pl.y, pl.rot, 0.03);
    const entry = {
      kind: 'poster', node: pl.node, item, mesh: c.mesh, mat: c.mat,
      basePos: c.mesh.position.clone(), baseRot: c.mesh.rotation.clone(),
      w: c.w, h: c.h,
    };
    posts.push(entry);
    postByNode.set(pl.node, entry);
  }

  // ── 画框上方的独立菜单区域：向上生长的树形档案板 ──
  const phone = isMobile();
  // 档案组按实际纸张高度分配空间，避免展开后压住相邻的组。
  const PAGE_FILE_W = Math.min(17, 12 * boardH / boardW);
  const PAGE_FILE_RATIO = 512 / 320;
  const CHILD_FILE_W = PAGE_FILE_W * 0.62;
  const CHILD_FILE_RATIO = 400 / 320;
  const zoneGap = boardH * 0.3;
  const zoneW = boardW;
  const zoneH = boardH * 1.6;
  const zoneBottom = boardH / 2 + zoneGap;
  const zoneTop = zoneBottom + zoneH;
  menuZoneBox = new T.Box3(
    new T.Vector3(-zoneW / 2, zoneBottom, 0),
    new T.Vector3(zoneW / 2, zoneTop, 0),
  );
  const hubWorldY = zoneBottom + boardH * 0.1;
  menuHubPos = new T.Vector3(0, hubWorldY, 0.12);
  const hubPctY = 50 - (hubWorldY / boardH) * 100;
  const fileHeight = PAGE_FILE_W * PAGE_FILE_RATIO * boardW / boardH;
  const childHeight = CHILD_FILE_W * CHILD_FILE_RATIO * boardW / boardH;
  shuffled(PAGE_FILES).forEach((f, i) => {
    const rowSize = Math.min(3, PAGE_FILES.length - i + i % 3);
    const x = 50 + (i % 3 - (rowSize - 1) / 2) * 32 + Math.random() * 8 - 4;
    const y = hubPctY - 14 - Math.floor(i / 3) * 70 - Math.random() * 12;
    const rot = Math.random() * 12 - 6;
    const map = canvasTex(makePageFileCanvas(f), true, true);
    const card = makeCard(f.node, PAGE_FILE_W, PAGE_FILE_RATIO, x, y, rot, 0.055, map);
    card.mesh.visible = false;
    card.mat.opacity = 0;
    const entry = {
      kind: 'pagefile', node: f.node, file: f, parent: true, children: [],
      mesh: card.mesh, mat: card.mat,
      basePos: card.mesh.position.clone(), baseRot: card.mesh.rotation.clone(),
      w: card.w, h: card.h, mapBW: map,
      anchorId: `${f.node}-anchor`,
      parentX: x,
      parentY: y,
    };
    pageFiles.push(entry);
    pageParents.push(entry);
    pageFileByNode.set(f.node, entry);
  });

  pageParents.forEach((entry) => {
    const ax = entry.parentX + Math.random() * 2 - 1;
    const ay = entry.parentY - fileHeight / 2 - 3;
    entry.anchorPct = { x: ax, y: ay };
    entry.anchorPos = new T.Vector3((ax / 100 - 0.5) * boardW, (0.5 - ay / 100) * boardH, 0.12);
  });

  pageParents.forEach((parent) => {
    const { x: ax, y: ay } = parent.anchorPct;
    const kids = shuffled(parent.file.children || []);
    kids.forEach((ch, ci) => {
      const node = `${parent.node}-c${ci}`;
      const childFile = {
        node, title: ch.title, to: ch.to ?? null, img: ch.img || null, child: true,
      };
      const single = ci % 2 === 0 && ci === kids.length - 1;
      const dx = single ? 0 : (ci % 2 ? 1 : -1) * CHILD_FILE_W * 0.61;
      const x = ax + dx + Math.random() - 0.5;
      const y = ay - 3 - childHeight / 2 - Math.floor(ci / 2) * (childHeight + 3) - Math.random();
      const rot = Math.random() * 8 - 4;
      const cmap = canvasTex(makeChildFileCanvas(childFile), true, true);
      const ccard = makeCard(node, CHILD_FILE_W, CHILD_FILE_RATIO, x, y, rot, 0.05, cmap);
      ccard.mesh.visible = false;
      ccard.mat.opacity = 0;
      const centry = {
        kind: 'pagefile', node, file: childFile, parentNode: parent.node,
        mesh: ccard.mesh, mat: ccard.mat,
        basePos: ccard.mesh.position.clone(), baseRot: ccard.mesh.rotation.clone(),
        w: ccard.w, h: ccard.h, mapBW: cmap,
      };
      pageFiles.push(centry);
      pageFileByNode.set(node, centry);
      parent.children.push(centry);
    });
  });

  // 程序化图钉
  const pinGeo = new T.SphereGeometry(0.045 * CARD_SCALE, 14, 12);
  // 手机没有 hover，钉子热区放大到手指能稳定点中
  const hitR = phone ? 0.16 : 0.1;
  const pinMat = new T.MeshStandardMaterial({
    color: themeOf().pin, metalness: 0.45, roughness: 0.32, transparent: true,
  });
  pinMats.push(pinMat);
  fgMats.push(pinMat);
  pinPositions.clear();
  pinMeshes.clear();
  ropeMeshes.clear();
  const addPin = (id, x, y, z) => {
    const pin = new T.Mesh(pinGeo, pinMat);
    pin.position.set(x, y, z);
    boardGroup.add(pin);
    pinPositions.set(id, pin.position.clone());
    pinMeshes.set(id, pin);
    fgMeshes.push(pin);
  };
  addPin('identity', idCard.mesh.position.x, idCard.mesh.position.y + idCard.h / 2 - 0.02, 0.12);
  for (const p of PERSONAS) {
    const e = personaByNode.get(p.id);
    addPin(p.id, e.mesh.position.x, e.mesh.position.y + e.h / 2 - 0.02, 0.1);
  }
  for (const pl of POSTER_LAYOUT) {
    const e = postByNode.get(pl.node);
    if (e) addPin(`poster-${pl.node}`, e.mesh.position.x, e.mesh.position.y + e.h / 2 - 0.02, 0.08);
  }
  // 每条线索纸片自己的一枚小图钉（避开撕掉的纸角）
  for (const e of papers) {
    if (e.kind !== 'clue') continue;
    addPin(`clue-${e.node}`, e.mesh.position.x, e.mesh.position.y + e.h * 0.5 - e.h * 0.08, 0.09);
  }
  // 页面档案同样钉在板上（但属于画框上方的菜单区域，先隐藏）
  for (const e of pageFiles) {
    addPin(e.node, e.mesh.position.x, e.mesh.position.y + e.h * 0.5 - e.h * 0.08, 0.09);
    const pin = pinMeshes.get(e.node);
    if (pin) { pin.visible = false; pin.scale.setScalar(0.001); }
    menuPinIds.add(e.node);
  }
  // 每块父档案在下方自己的子锚点（展开该父档案时才出现）
  for (const parent of pageParents) {
    if (!parent.anchorPos) continue;
    addPin(parent.anchorId, parent.anchorPos.x, parent.anchorPos.y, 0.11);
    const pin = pinMeshes.get(parent.anchorId);
    if (pin) { pin.visible = false; pin.scale.setScalar(0.001); }
    menuPinIds.add(parent.anchorId);
  }
  // 主档案钉子的悬浮热区与高亮圆环
  parentPinHits.clear();
  parentPinRings.clear();
  for (const parent of pageParents) {
    const pos = pinPositions.get(parent.node);
    if (!pos) continue;
    const hit = new T.Mesh(
      new T.SphereGeometry(hitR, 12, 10),
      new T.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }),
    );
    hit.position.copy(pos);
    boardGroup.add(hit);
    parentPinHits.set(hit, parent.node);
    const ring = new T.Mesh(
      new T.RingGeometry(0.062, 0.08, 32),
      new T.MeshBasicMaterial({
        color: isDark.value ? 0xffffff : 0x111111,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        side: T.DoubleSide,
      }),
    );
    ring.position.copy(pos);
    ring.position.z += 0.01;
    boardGroup.add(ring);
    parentPinRings.set(parent.node, ring);
  }

  // 程序化细绳
  const addString = (a, b, radius = 0.006 * CARD_SCALE) => {
    const s = pinPositions.get(a); const e = pinPositions.get(b);
    if (!s || !e) return;
    const mid = s.clone().add(e).multiplyScalar(0.5);
    mid.y -= Math.abs(s.x - e.x) * (0.16 * CARD_SCALE) + 0.12 * CARD_SCALE;
    // 竖幅下两根长线从肖像两侧绕开，避开眼睛。
    if (portrait && a === 'identity' && e.y < s.y) {
      mid.x += Math.sign(e.x - s.x) * idCard.w * 0.38;
    }
    mid.z = Math.max(s.z, e.z) + 0.005;
    const curve = new T.QuadraticBezierCurve3(s, mid, e);
    const mat = new T.MeshStandardMaterial({
      color: themeOf().rope, roughness: 0.85, metalness: 0, transparent: true, opacity: 0.92,
    });
    ropeMats.push(mat);
    fgMats.push(mat);
    const rope = new T.Mesh(new T.TubeGeometry(curve, 24, radius, 5, false), mat);
    boardGroup.add(rope);
    fgMeshes.push(rope);
    const count = rope.geometry.index?.count || 0;
    rope.geometry.setDrawRange(0, count);
    ropeMeshes.set(`${a}->${b}`, { mesh: rope, geo: rope.geometry, count });
  };
  ['romantics', 'idealist', 'advocate', 'observer'].forEach((g) => addString('identity', g));
  // 根据本次落点连接同侧人格，避免长线横穿中央肖像。
  for (const poster of POSTER_LAYOUT) {
    poster.groups = layout.filter(({ x }) => (x < 50) === (poster.x < 50)).map(({ p }) => p.id);
    for (const group of poster.groups) addString(`poster-${poster.node}`, group);
  }
  // 每篇 echo 有一根线：从人格钉头延伸到它的主档案（图片+档案时连档案那张）
  for (const e of papers) {
    if (e.kind === 'clue' && e.link) addString(e.clue.group, `clue-${e.node}`, 0.004 * CARD_SCALE);
  }

  // ── 菜单枢纽：主板与画框上方独立菜单区域的连接点 ──
  const idPinPos = pinPositions.get('identity');
  if (idPinPos && menuHubPos) {
    const hubMat = new T.MeshStandardMaterial({
      color: themeOf().pin, metalness: 0.45, roughness: 0.32,
      emissive: 0xffffff, emissiveIntensity: 0.025,
    });
    pinMats.push(hubMat);
    hubPin = new T.Mesh(pinGeo, hubMat);
    hubPin.position.copy(menuHubPos);
    hubPin.scale.setScalar(2);
    hubPin.visible = false;
    boardGroup.add(hubPin);

    // 枢纽分支用的绳子：默认藏起来，等点击主人格钉子后再逐根长出来
    const makeMenuRope = (from, to, radius) => {
      const mid = from.clone().add(to).multiplyScalar(0.5);
      mid.y -= Math.abs(from.x - to.x) * (0.16 * CARD_SCALE) + 0.12 * CARD_SCALE;
      mid.z = Math.max(from.z, to.z) + 0.005;
      const curve = new T.QuadraticBezierCurve3(from.clone(), mid, to.clone());
      const mat = new T.MeshStandardMaterial({
        color: themeOf().rope, roughness: 0.85, metalness: 0, transparent: true, opacity: 0.92,
        emissive: 0xffffff, emissiveIntensity: 0.003,
      });
      ropeMats.push(mat);
      fgMats.push(mat);
      const rope = new T.Mesh(new T.TubeGeometry(curve, 32, radius, 5, false), mat);
      // 档案压在线上，图钉仍落在纸面前方。
      rope.renderOrder = -1;
      mat.depthWrite = false;
      boardGroup.add(rope);
      fgMeshes.push(rope);
      const count = rope.geometry.index?.count || 0;
      rope.geometry.setDrawRange(0, 0);
      rope.visible = false;
      return { mesh: rope, geo: rope.geometry, count };
    };

    menuStem = makeMenuRope(idPinPos, menuHubPos, 0.004);
    // 锚钉 → 父档案
    for (const e of pageParents) {
      const target = pinPositions.get(e.node);
      if (target) {
        const branch = makeMenuRope(menuHubPos, target, 0.0035);
        branch.entry = e;
        menuBranches.push(branch);
      }
    }
    // 父档案 → 自己的子锚点 → 各自的子档案（默认隐藏，点击父档案后才展开）
    for (const parent of pageParents) {
      const from = pinPositions.get(parent.node);
      const anchor = pinPositions.get(parent.anchorId);
      if (!from || !anchor) continue;
      const anchorRope = makeMenuRope(from, anchor, 0.0035);
      anchorRope.entry = parent;
      const childRopes = [];
      for (const child of parent.children) {
        const to = pinPositions.get(child.node);
        if (!to) continue;
        const rope = makeMenuRope(anchor, to, 0.003);
        rope.entry = child;
        childRopes.push(rope);
      }
      menuSubAnchors.set(parent.node, { anchorRope, childRopes });
    }

    // 钉子悬浮热区 + 高亮圆环
    identityPinHit = new T.Mesh(
      new T.SphereGeometry(hitR, 12, 10),
      new T.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }),
    );
    identityPinHit.position.copy(idPinPos);
    boardGroup.add(identityPinHit);

    identityPinRing = new T.Mesh(
      new T.RingGeometry(0.062, 0.08, 32),
      new T.MeshBasicMaterial({
        color: isDark.value ? 0xffffff : 0x111111,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        side: T.DoubleSide,
      }),
    );
    identityPinRing.position.copy(idPinPos);
    identityPinRing.position.z += 0.01;
    boardGroup.add(identityPinRing);

    // 菜单区域入口钉同样的悬浮热区与圆环
    hubPinHit = new T.Mesh(
      new T.SphereGeometry(phone ? 0.24 : 0.16, 12, 10),
      new T.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }),
    );
    hubPinHit.position.copy(menuHubPos);
    boardGroup.add(hubPinHit);

    hubPinRing = new T.Mesh(
      new T.RingGeometry(0.09, 0.115, 32),
      new T.MeshBasicMaterial({
        color: isDark.value ? 0xffffff : 0x111111,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        side: T.DoubleSide,
      }),
    );
    hubPinRing.position.copy(menuHubPos);
    hubPinRing.position.z += 0.01;
    boardGroup.add(hubPinRing);
  }

  // 板外问题可从四个方向拖入光圈。
  // 尺寸同时受板高与板宽约束：窄屏（竖屏）时按板宽收窄，避免四张并排互相压字
  const qh = Math.min(boardH * 0.072, boardW * 0.06);
  const qw = qh * (380 / 110);
  const questionSpots = [
    // 上、下各 4 条
    [-0.38, 0.545, 0], [-0.13, 0.545, 0], [0.13, 0.545, 0], [0.38, 0.545, 0],
    [-0.38, -0.545, 0], [-0.13, -0.545, 0], [0.13, -0.545, 0], [0.38, -0.545, 0],
    // 左、右各 4 条竖排
    [-0.545, 0.42, Math.PI / 2], [-0.545, 0.14, Math.PI / 2],
    [-0.545, -0.14, Math.PI / 2], [-0.545, -0.42, Math.PI / 2],
    [0.545, 0.42, -Math.PI / 2], [0.545, 0.14, -Math.PI / 2],
    [0.545, -0.14, -Math.PI / 2], [0.545, -0.42, -Math.PI / 2],
  ];
  // 每次建板只洗牌一次，保留品牌遮罩与转场共用的原始顺序。
  const questions = shuffled(BRAND_QUESTIONS);
  questionSpots.forEach(([sx, sy, rot], i) => {
    const q = questions[i % questions.length];
    const mesh = new T.Mesh(
      new T.PlaneGeometry(qw, qh),
      // 和纸面一样受光：入场结束关灯后，问题文字也跟着沉进黑暗
      new T.MeshStandardMaterial({
        map: canvasTex(makeQuestionCanvas(q), true, true),
        transparent: true,
        depthWrite: false,
        roughness: 1,
        metalness: 0,
      }),
    );
    mesh.name = `question-${i}`;
    mesh.position.set(sx * boardW, sy * boardH, 0.02);
    mesh.rotation.z = rot;
    mesh.material.opacity = 0.92;
    boardGroup.add(mesh);
    scatterPapers.push({
      mesh,
      question: q,
      basePos: mesh.position.clone(),
      baseRot: mesh.rotation.clone(),
    });
  });

  return { foregroundMats: fgMats, foregroundMeshes: fgMeshes };
}

// 内容纹理异步补齐（先占位，图片回来原地换 map）
async function patchContent() {
  try { await document.fonts?.ready; } catch (err) { /* noop */ }
  const setMap = (entry, canvas, srgb = true) => {
    if (!T || !canvas) return null;
    const t = canvasTex(canvas, srgb, true);
    const old = entry.mat.map;
    entry.mat.map = t;
    entry.mat.emissiveMap = t;
    entry.mat.needsUpdate = true;
    old?.dispose?.();
    return t;
  };

  const jobs = [];

  // 人格
  for (const entry of posts.filter((p) => p.kind === 'persona')) {
    jobs.push((async () => {
      const img = await loadImage(entry.persona.img);
      const canvas = makePersonaCanvas(entry.persona, img);
      setMap(entry, canvas);
    })());
  }

  // 证据：文字档案只重画文本；图片档案生成黑白 + 彩色两张
  for (const entry of papers) {
    jobs.push((async () => {
      const clue = entry.clue;
      let bwTex;
      let colorTex = null;
      if (entry.artifact === 'doc') {
        bwTex = canvasTex(makeClueDocCanvas(clue), true, true);
      } else {
        const img = await loadImage(clue.image);
        bwTex = canvasTex(makeCluePhotoCanvas(clue, img, false), true, true);
        colorTex = img ? canvasTex(makeCluePhotoCanvas(clue, img, true), true, true) : bwTex;
      }
      const oldBW = entry.mapBW;
      const oldColor = entry.mapColor;
      entry.mapBW = bwTex;
      entry.mapColor = colorTex;
      entry.mat.map = bwTex;
      entry.mat.emissiveMap = bwTex;
      entry.mat.needsUpdate = true;
      if (oldBW) oldBW.dispose?.();
      if (oldColor && oldColor !== oldBW) oldColor.dispose?.();
    })());
  }

  // 页面档案：主题切换时按当前纸色重画；子档案带照片
  for (const entry of pageFiles) {
    jobs.push((async () => {
      const isChild = !!entry.parentNode;
      const img = isChild && entry.file.img ? await loadImage(entry.file.img) : null;
      const canvas = isChild
        ? makeChildFileCanvas(entry.file, img)
        : makePageFileCanvas(entry.file);
      const t = canvasTex(canvas, true, true);
      const old = entry.mapBW;
      entry.mapBW = t;
      entry.mat.map = t;
      entry.mat.emissiveMap = t;
      entry.mat.needsUpdate = true;
      if (old) old.dispose?.();
    })());
  }

  // 海报
  for (const entry of posts.filter((p) => p.kind !== 'persona')) {
    jobs.push((async () => {
      const item = entry.item;
      const img = item.image ? await loadImage(item.image) : null;
      const alt = item.altImage ? await loadImage(item.altImage) : null;
      const canvas = makePosterCanvas(item, img, alt);
      setMap(entry, canvas);
      posterUrls[entry.node] = canvas.toDataURL('image/jpeg', 0.82);
      entry.mat.needsUpdate = true;
    })());
  }

  // 身份
  jobs.push((async () => {
    const idImg = await loadImage(IDENTITY.image);
    if (idImg && identityMesh) {
      const c = makeIdentityCanvas(idImg);
      const t = canvasTex(c, true, true);
      identityMesh.material.map = t;
      identityMesh.material.emissiveMap = t;
      identityMesh.material.needsUpdate = true;
    }
  })());

  // 板外问题文字跟随主题重画
  for (const s of scatterPapers) {
    const t = canvasTex(makeQuestionCanvas(s.question), true, true);
    const old = s.mesh.material.map;
    s.mesh.material.map = t;
    s.mesh.material.needsUpdate = true;
    old?.dispose?.();
  }

  await Promise.all(jobs);
}

// ── 后处理 / 渲染 ───────────────────────────────────────────────────────────
function initRenderer() {
  renderer = new T.WebGLRenderer({
    canvas: canvasEl.value,
    antialias: false,
    stencil: false,
    depth: true,
    alpha: false,
    powerPreference: 'high-performance',
  });
  renderer.outputColorSpace = T.SRGBColorSpace;
  renderer.toneMapping = T.NoToneMapping;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setClearColor(themeOf().bg, 1);
  renderer.shadowMap.enabled = false;
  renderer.shadowMap.type = T.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false;
}

// 程序化环境反射：让钉子、纸张有真实的 3D 高光
async function initEnvironment() {
  if (!T || !renderer || !scene) return;
  try {
    const { RoomEnvironment } = await import('three/addons/environments/RoomEnvironment.js');
    const pmrem = new T.PMREMGenerator(renderer);
    const rt = pmrem.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = rt.texture;
    scene.environmentIntensity = 0.35;
    pmrem.dispose();
  } catch (err) {
    console.warn('[ClueBoard3D] environment init failed', err);
  }
}

// 灯光目标值：入场时明亮，镜头结束后进入 dim light
function brightLightValues() {
  const dark = isDark.value;
  return {
    ambient: dark ? 0.23 : 0.55,
    moon: dark ? 0.48 : 0.65,
    spot: dark ? 6 : 1.4,
    env: dark ? 0.32 : 0.42,
  };
}
function dimLightValues() {
  const dark = isDark.value;
  return { ambient: 0.004, moon: 0.006, spot: dark ? 12 : 6, env: 0.002 };
}
function lightValues() {
  return lightsDim ? dimLightValues() : brightLightValues();
}

function applyThemeColors() {
  if (!T || !scene) return;
  const th = themeOf();
  const lv = lightValues();
  scene.background?.set(th.bg);
  renderer?.setClearColor(th.bg, 1);
  if (ambientLight) ambientLight.intensity = lv.ambient;
  if (moonLight) moonLight.intensity = lv.moon;
  if (spotLight) spotLight.intensity = lv.spot;
  scene.environmentIntensity = lv.env;
  for (const m of pinMats) m.color?.set(th.pin);
  for (const m of ropeMats) m.color?.set(th.rope);
  if (identityPinRing?.material) {
    identityPinRing.material.color.set(isDark.value ? 0xffffff : 0x111111);
  }
  if (hubPinRing?.material) {
    hubPinRing.material.color.set(isDark.value ? 0xffffff : 0x111111);
  }
  for (const ring of parentPinRings.values()) {
    ring.material?.color.set(isDark.value ? 0xffffff : 0x111111);
  }
}

function resize() {
  if (!renderer) return;
  const parent = stageEl.value?.parentElement || stageEl.value;
  const w = Math.max(1, parent?.clientWidth || window.innerWidth);
  const h = Math.max(1, parent?.clientHeight || window.innerHeight);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  computeView();
  computeLimits();
}

function computeView() {
  const h = 2 * Math.tan((FOV * Math.PI) / 360) * camera.position.z;
  viewSize = { h, w: h * camera.aspect };
}

function computeLimits() {
  const box = inMenuZone && menuZoneBox ? menuZoneBox : boardBox;
  if (!box) return;
  // 限制的是镜头中心。主板可越过边缘，把四周的问句移到光束中央。
  const padX = inMenuZone ? 0 : (box.max.x - box.min.x) * 0.085;
  const padY = inMenuZone ? 0 : (box.max.y - box.min.y) * 0.085;
  dragLimits = {
    min: { x: box.min.x - padX, y: box.min.y - padY },
    max: { x: box.max.x + padX, y: box.max.y + padY },
  };
}

function damp(pos, sign, min, max) {
  if (DRAG.edgeMargin <= 0 || sign === 0) return 1;
  const d = sign > 0 ? max - pos : pos - min;
  return clamp(d / DRAG.edgeMargin, 0, 1);
}

// ── 主循环 ─────────────────────────────────────────────────────────────────
function update(dt) {
  if (!renderer) return;
  // 拖拽物理
  const lim = dragLimits;
  if (dragActive) {
    const ex = damp(boardPan.x, Math.sign(dragDelta.x), lim.min.x, lim.max.x);
    const ey = damp(boardPan.y, Math.sign(dragDelta.y), lim.min.y, lim.max.y);
    boardPan.x += dragDelta.x * DRAG.speed * ex;
    boardPan.y += dragDelta.y * DRAG.speed * ey;
    const k = 1 - Math.exp(-DRAG.smoothing * dt);
    velocity.x = lerp(velocity.x, (dragDelta.x * DRAG.speed) / Math.max(dt, 1e-4) * ex, k);
    velocity.y = lerp(velocity.y, (dragDelta.y * DRAG.speed) / Math.max(dt, 1e-4) * ey, k);
    dragDelta.x = 0; dragDelta.y = 0;
  } else {
    const ex = damp(boardPan.x, Math.sign(velocity.x), lim.min.x, lim.max.x);
    const ey = damp(boardPan.y, Math.sign(velocity.y), lim.min.y, lim.max.y);
    boardPan.x += velocity.x * ex * dt;
    boardPan.y += velocity.y * ey * dt;
    velocity.x *= Math.exp(-DRAG.friction * dt);
    velocity.y *= Math.exp(-DRAG.friction * dt);
    if (velocity.x * velocity.x + velocity.y * velocity.y < 1e-6) { velocity.x = 0; velocity.y = 0; }
  }
  if (!introCam && !cineCam) {
    boardPan.x = clamp(boardPan.x, lim.min.x, lim.max.x);
    boardPan.y = clamp(boardPan.y, lim.min.y, lim.max.y);
  }
  // 拖拽 whoosh：每 0.35 距离、速度过阈值、冷却 0.1s
  dragSoundCooldown = Math.max(0, dragSoundCooldown - dt);
  const dragSpeed = Math.hypot(velocity.x, velocity.y);
  if (dragSpeed >= DRAG.soundMinSpeed) {
    dragSoundTraveled += dragSpeed * dt;
    if (dragSoundTraveled >= DRAG.soundDistance && dragSoundCooldown <= 0) {
      audio.whoosh();
      dragSoundTraveled = 0;
      dragSoundCooldown = DRAG.soundInterval;
    }
  }

  rig.position.set(boardPan.x + shake.x, boardPan.y + shake.y, 0);
  camera.updateMatrixWorld();


  // 聚光灯跟随镜头中心；入场结束后改为跟随鼠标
  if (spotLight && spotTarget) {
    const k = 1 - Math.exp(-7 * dt);
    let tx;
    let ty;
    if (interactive && (touchLight || lightHold || poiItem.value)) {
      tx = boardPan.x;
      ty = boardPan.y;
      lightFocusOn = false;
    } else if (interactive) {
      tx = boardPan.x + ptr.x * viewSize.w * 0.5;
      ty = boardPan.y + ptr.y * viewSize.h * 0.5;
      lightFocusOn = false;
    } else if (lightFocusOn) {
      tx = lightFocusX;
      ty = lightFocusY;
    } else {
      tx = boardPan.x;
      ty = boardPan.y;
    }
    spotTarget.position.x += (tx - spotTarget.position.x) * k;
    spotTarget.position.y += (ty - spotTarget.position.y) * k;
    spotTarget.position.z = 0;
    spotTarget.updateMatrixWorld();
    spotLight.position.set(spotTarget.position.x - 1.1, spotTarget.position.y + 1.5, 6);
  }

  if (interactive && pointerDirty && !dragActive && !pointerDown) {
    pointerDirty = false;
    updateHover(pick());
  }
}

function tick(now) {
  raf = requestAnimationFrame(tick);
  if (!running) return;
  const dt = Math.min(50, Math.max(1, now - lastT || 16)) / 1000;
  lastT = now;
  update(dt);
  render();
}

function render() {
  if (!renderer || !camera) return;
  renderer.setRenderTarget(null);
  renderer.setClearColor(themeOf().bg, 1);
  renderer.clear();
  renderer.render(scene, camera);
}

function startLoop() {
  if (raf) return;
  running = true;
  lastT = performance.now();
  raf = requestAnimationFrame(tick);
}
function stopLoop() {
  running = false;
  cancelAnimationFrame(raf);
  raf = 0;
}

// ── 指针 / 拖拽 / 命中 ─────────────────────────────────────────────────────
function updateNdc(e) {
  const r = canvasEl.value.getBoundingClientRect();
  ptr.x = ((e.clientX - r.left) / Math.max(1, r.width)) * 2 - 1;
  ptr.y = -((e.clientY - r.top) / Math.max(1, r.height)) * 2 + 1;
}
function localNdc() {
  // 桌面与手机都用真实指针位置，手机上也不能只命中屏幕中心
  return { x: ptr.x, y: ptr.y };
}

function pick() {
  if (!raycaster || !camera) return null;
  const p = localNdc();
  raycaster.setFromCamera(p, camera);
  const targets = [
    ...posts.map((p2) => p2.mesh),
    ...papers.filter((p2) => p2.mesh.visible).map((p2) => p2.mesh),
    ...pageFiles.filter((p2) => p2.mesh.visible).map((p2) => p2.mesh),
    ...(identityPinHit ? [identityPinHit] : []),
    ...(hubPinHit ? [hubPinHit] : []),
    ...parentPinHits.keys(),
  ];
  const hits = raycaster.intersectObjects(targets, false);
  for (const h of hits) {
    if (h.object === identityPinHit) return { type: 'pin', id: 'identity' };
    if (h.object === hubPinHit) return { type: 'pin', id: 'menu-hub' };
    const parentNode = parentPinHits.get(h.object);
    if (parentNode) {
      if (pinMeshes.get(parentNode)?.visible) return { type: 'pin', id: `p:${parentNode}` };
      continue;
    }
    const persona = personaByNode.get(h.object.name);
    if (persona) return { type: 'persona', entry: persona };
    const post = postByNode.get(h.object.name);
    if (post) return { type: 'poster', entry: post };
    const clue = paperByNode.get(h.object.name);
    if (clue) return { type: 'clue', entry: clue };
    const pageFile = pageFileByNode.get(h.object.name);
    if (pageFile) return { type: 'pagefile', entry: pageFile };
  }
  return null;
}

function tweenGlow(entry, v, dur = 0.55) {
  if (!entry?.mat) return;
  gsap.to(entry.mat, { emissiveIntensity: v, duration: dur, ease: 'power2.out', overwrite: 'auto' });
}

function setClueColor(entry, on) {
  if (!entry || entry.kind !== 'clue' || !entry.mapColor) return;
  const next = on ? entry.mapColor : entry.mapBW;
  if (!next || entry.mat.map === next) return;
  entry.mat.map = next;
  entry.mat.emissiveMap = next;
  entry.mat.needsUpdate = true;
}

function setPinHover(id, on) {
  if (id === 'identity') {
    const pin = pinMeshes.get('identity');
    if (pin) {
      gsap.to(pin.scale, {
        x: on ? 1.7 : 1, y: on ? 1.7 : 1, z: on ? 1.7 : 1,
        duration: 0.28, ease: 'power2.out', overwrite: 'auto',
      });
    }
    if (identityPinRing) {
      gsap.to(identityPinRing.material, {
        opacity: on ? 0.85 : 0.16, duration: 0.25, ease: 'power2.out', overwrite: 'auto',
      });
      gsap.to(identityPinRing.scale, {
        x: on ? 1.5 : 1, y: on ? 1.5 : 1, duration: 0.35, ease: 'power2.out', overwrite: 'auto',
      });
    }
  } else if (id === 'menu-hub') {
    if (hubPin) {
      const s = on ? 2.6 : 2;
      gsap.to(hubPin.scale, { x: s, y: s, z: s, duration: 0.28, ease: 'power2.out', overwrite: 'auto' });
    }
    if (hubPinRing) {
      gsap.to(hubPinRing.material, {
        opacity: on ? 0.9 : 0, duration: 0.25, ease: 'power2.out', overwrite: 'auto',
      });
      gsap.to(hubPinRing.scale, {
        x: on ? 1.35 : 1, y: on ? 1.35 : 1, duration: 0.35, ease: 'power2.out', overwrite: 'auto',
      });
    }
  } else if (id.startsWith('p:')) {
    const node = id.slice(2);
    const pin = pinMeshes.get(node);
    if (pin) {
      gsap.to(pin.scale, {
        x: on ? 1.6 : 1, y: on ? 1.6 : 1, z: on ? 1.6 : 1,
        duration: 0.28, ease: 'power2.out', overwrite: 'auto',
      });
    }
    const ring = parentPinRings.get(node);
    if (ring) {
      gsap.to(ring.material, {
        opacity: on ? 0.85 : 0, duration: 0.25, ease: 'power2.out', overwrite: 'auto',
      });
      gsap.to(ring.scale, {
        x: on ? 1.45 : 1, y: on ? 1.45 : 1, duration: 0.35, ease: 'power2.out', overwrite: 'auto',
      });
    }
  }
}

function updateHover(hit) {
  const pinId = hit?.type === 'pin' ? hit.id : null;
  if (pinId !== hotPin) {
    if (hotPin) setPinHover(hotPin, false);
    if (pinId) setPinHover(pinId, true);
    hotPin = pinId;
  }
  if (hovered && (!hit || hovered.entry !== hit.entry)) {
    tweenGlow(hovered.entry, 0, 0.25);
    setClueColor(hovered.entry, false);
  }
  hovered = hit;
  if (hit) {
    tweenGlow(hit.entry, 0.4, 0.75);
    setClueColor(hit.entry, true);
  }
  if (canvasEl.value) {
    canvasEl.value.style.cursor = hit ? 'pointer' : 'grab';
    setBlockCursorHot(canvasEl.value, !!hit);
  }
}

function trackCine(tl) {
  if (tl) cineTimelines.add(tl);
}
// 长按屏幕：临时把运镜 timeline 调到 3 倍速
function setFastForward(on) {
  for (const tl of [...cineTimelines]) {
    if (!tl || !tl.isActive()) { cineTimelines.delete(tl); continue; }
    tl.timeScale((introRunning ? 1.8 : 1) * (on ? 3 : 1));
  }
}

function onPointerDown(e) {
  audio.unlock();
  if (e.button > 0) return;
  if (poiItem.value) return;
  touchLight = e.pointerType === 'touch';
  lightHold = false;
  // 多指只取消当前拖动，不改变相机距离。
  if (e.pointerType && e.pointerType !== 'mouse') {
    touchPoints.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (touchPoints.size >= 2 && interactive) {
      suppressTap = true;
      clearTimeout(longPressTimer);
      if (longPressActive) {
        longPressActive = false;
        setFastForward(false);
      }
      pointerDown = null;
      dragActive = false;
      document.body.classList.remove('is-dragging');
      if (canvasEl.value) canvasEl.value.style.cursor = 'grab';
      return;
    }
  }
  // 长按加速：按住不动 300ms 后开启，松开恢复；运镜期间也有效
  clearTimeout(longPressTimer);
  longPressActive = false;
  longPressTimer = window.setTimeout(() => {
    if (dragActive || poiItem.value) return;
    let active = false;
    for (const tl of cineTimelines) if (tl?.isActive()) { active = true; break; }
    if (!active) return;
    longPressActive = true;
    setFastForward(true);
  }, 300);
  if (!interactive) return;
  updateNdc(e);
  pointerDown = { x: e.clientX, y: e.clientY, id: e.pointerId, t: performance.now() };
  dragActive = false;
  dragDelta.x = 0; dragDelta.y = 0;
  velocity.x = 0; velocity.y = 0;
  lastClient = { x: e.clientX, y: e.clientY };
  try { canvasEl.value.setPointerCapture?.(e.pointerId); } catch (err) { /* noop */ }
  canvasEl.value.style.cursor = 'grabbing';
}

let lastClient = { x: 0, y: 0 };

function onPointerMove(e) {
  updateNdc(e);
  pointerDirty = true;
  lightHold = false;
  touchLight = e.pointerType === 'touch';
  if (suppressTap) return;
  if (!pointerDown) return;
  const total = Math.hypot(e.clientX - pointerDown.x, e.clientY - pointerDown.y);
  if (!dragActive && total > Math.min(window.innerWidth, window.innerHeight) * 0.02) {
    dragActive = true;
    clearTimeout(longPressTimer);
    if (longPressActive) {
      longPressActive = false;
      setFastForward(false);
    }
    document.body.classList.add('is-dragging');
  }
  if (!dragActive) return;
  const dx = (e.clientX - lastClient.x) / Math.max(1, window.innerWidth);
  const dy = (e.clientY - lastClient.y) / Math.max(1, window.innerHeight);
  dragDelta.x -= dx * viewSize.w;
  dragDelta.y += dy * viewSize.h;
  lastClient = { x: e.clientX, y: e.clientY };
}

function onPointerUp(e) {
  clearTimeout(longPressTimer);
  if (touchPoints.has(e.pointerId)) touchPoints.delete(e.pointerId);
  if (suppressTap) {
    if (touchPoints.size === 0) suppressTap = false;
    return;
  }
  const wasLongPress = longPressActive;
  longPressActive = false;
  if (wasLongPress) setFastForward(false);
  if (!pointerDown) return;
  const wasDrag = dragActive;
  pointerDown = null;
  dragActive = false;
  document.body.classList.remove('is-dragging');
  canvasEl.value.style.cursor = 'grab';
  if (wasDrag || wasLongPress) return;
  updateNdc(e);
  handleTap();
}

function onPointerLeave() {
  clearTimeout(longPressTimer);
  if (longPressActive) {
    longPressActive = false;
    setFastForward(false);
  }
  if (pointerDown) return;
  lightHold = true;
  updateHover(null);
}

function handleTap() {
  if (!interactive) return;
  const hit = pick();
  if (!hit) {
    audio.boardClick();
    return;
  }
  if (hit.type === 'pin') {
    if (menuAnimating) return;
    if (hit.id === 'identity') {
      if (menuHubOpen) goToMenuZone();
      else playMenuNetwork();
    } else if (hit.id === 'menu-hub' && inMenuZone) {
      goToBoard();
    } else if (hit.id.startsWith('p:')) {
      const node = hit.id.slice(2);
      const entry = pageFileByNode.get(node);
      if (entry) {
        if (!openedParents.has(node)) expandParent(entry);
        else if (entry.file.to) router.push(entry.file.to);
      }
    }
    return;
  }
  if (hit.type === 'clue') {
    audio.paperClick();
    router.push(`/echoes/${hit.entry.clue.slug}`);
  } else if (hit.type === 'pagefile') {
    const entry = hit.entry;
    if (entry.parent && !openedParents.has(entry.node)) {
      expandParent(entry);
    } else {
      audio.paperClick();
      if (entry.file.to) router.push(entry.file.to);
    }
  } else if (hit.type === 'persona') {
    openPoi({ kind: 'persona', entry: hit.entry });
  } else if (hit.type === 'poster') {
    openPoi({ kind: 'poster', entry: hit.entry });
  }
}

// ── 前景 ───────────────────────────────────────────────────────────────────
function fadeForeground(v, dur) {
  for (const m of foregroundMats) gsap.to(m, { opacity: v, duration: dur, ease: 'power2.out', overwrite: 'auto' });
  for (const m of foregroundMeshes) m.visible = v > 0;
}
let foregroundMats = [];
let foregroundMeshes = [];

// 开场和返回都对准主人格，探索过程中只平移。
function setIntroState() {
  introCam = true;
  interactive = false;
  lightsDim = false;
  if (T && scene) applyThemeColors();
  shake.x = 0; shake.y = 0;
  const id = identityMesh.position;
  boardPan.x = id.x;
  boardPan.y = id.y;
  if (identityMesh) {
    identityMesh.visible = true;
    identityMesh.material.opacity = 0;
  }
  for (const e of posts) {
    e.mesh.visible = false;
    e.mat.opacity = 0;
    e.mat.emissiveIntensity = 0;
  }
  for (const e of papers) {
    e.mesh.visible = false;
    e.mat.opacity = 0;
    e.mat.emissiveIntensity = 0;
  }
  for (const e of pageFiles) {
    e.mesh.visible = false;
    e.mat.opacity = 0;
    e.mat.emissiveIntensity = 0;
  }
  for (const r of ropeMeshes.values()) {
    r.mesh.visible = false;
    r.geo.setDrawRange(0, 0);
  }
  for (const m of pinMeshes.values()) {
    m.visible = false;
    m.scale.setScalar(0.001);
  }
  // 板外问题文字先藏起来，等入场结束再恢复，避免出现在镜头边缘
  for (const s of scatterPapers) {
    s.mesh.position.copy(s.basePos);
    s.mesh.rotation.copy(s.baseRot);
    s.mesh.material.opacity = 0;
  }
}

function applyFinalState() {
  identityPinRing.material.opacity = 0.16;
  introRunning = false;
  introCam = false;
  interactive = true;
  boardPan.x = identityMesh.position.x;
  boardPan.y = identityMesh.position.y;
  lightHold = true;
  if (identityMesh) {
    identityMesh.visible = true;
    identityMesh.material.opacity = 1;
  }
  for (const e of posts) {
    e.mesh.visible = true;
    e.mat.opacity = 1;
    e.mat.emissiveIntensity = 0;
  }
  for (const e of papers) {
    e.mesh.visible = true;
    e.mat.opacity = 1;
    e.mat.emissiveIntensity = 0;
    e.mesh.position.copy(e.basePos);
    e.mesh.rotation.copy(e.baseRot);
  }
  // 菜单区域的档案与图钉不参与入场收尾，等从主人格钉子过去时才出现
  for (const r of ropeMeshes.values()) {
    r.mesh.visible = true;
    r.geo.setDrawRange(0, r.count);
  }
  for (const [id, m] of pinMeshes) {
    if (menuPinIds.has(id)) continue;
    m.visible = true;
    m.scale.setScalar(1);
  }
  for (const s of scatterPapers) {
    s.mesh.position.copy(s.basePos);
    s.mesh.rotation.copy(s.baseRot);
    s.mesh.material.opacity = 0.92;
  }
  computeView();
  computeLimits();
  boardPan.x = clamp(boardPan.x, dragLimits.min.x, dragLimits.max.x);
  boardPan.y = clamp(boardPan.y, dragLimits.min.y, dragLimits.max.y);
}

function revealCardOn(tl, entry, at, dur = 0.45) {
  if (!entry) return;
  tl.call(() => { entry.mesh.visible = true; }, null, at);
  tl.fromTo(entry.mat, { opacity: 0 }, { opacity: 1, duration: dur, ease: 'power1.out' }, at);
}

function revealPinOn(tl, id, at) {
  const m = pinMeshes.get(id);
  if (!m) return;
  tl.call(() => {
    m.visible = true;
    m.scale.setScalar(0.001);
    gsap.to(m.scale, { x: 1, y: 1, z: 1, duration: 0.35, ease: 'back.out(2)' });
  }, null, at);
}

function growRopeOn(tl, from, to, at, dur = 0.5) {
  const r = ropeMeshes.get(`${from}->${to}`);
  if (!r) return;
  const proxy = { v: 0 };
  tl.call(() => {
    r.mesh.visible = true;
    r.geo.setDrawRange(0, 0);
  }, null, at);
  tl.to(proxy, {
    v: 1,
    duration: dur,
    ease: 'sine.inOut',
    onUpdate() { r.geo.setDrawRange(0, Math.floor(r.count * proxy.v)); },
  }, at);
}

// ── 点击主人格钉子：聚焦钉子 → 顺着绳子升到画框上方的独立菜单区域 ──
function playMenuNetwork() {
  if (menuAnimating || menuHubOpen || !interactive) return;
  const pin = pinPositions.get('identity');
  if (!pin || !menuHubPos || !menuStem) return;
  menuAnimating = true;
  interactive = false;
  cineCam = true;
  updateHover(null);
  setPinHover('identity', false);
  audio.paperClick();
  focusLightAt(pin.x, pin.y);

  const stemState = { v: 0 };

  const tl = gsap.timeline({
    onComplete: () => {
      cineCam = false;
      menuHubOpen = true;
      inMenuZone = true;
      menuAnimating = false;
      interactive = true;
      lightHold = true;
      computeLimits();
      boardPan.x = clamp(boardPan.x, dragLimits.min.x, dragLimits.max.x);
      boardPan.y = clamp(boardPan.y, dragLimits.min.y, dragLimits.max.y);
    },
  });
  trackCine(tl);

  tl.to(boardPan, { x: pin.x, y: pin.y, duration: 1.7, ease: 'power2.inOut' }, 0);

  // 2. 树干更长：镜头跟着绳头一路缓缓上升
  tl.call(() => { menuStem.mesh.visible = true; }, null, 1.7);
  tl.to(stemState, {
    v: 1,
    duration: 3,
    ease: 'sine.inOut',
    onUpdate() {
      const v = stemState.v;
      const tipY = pin.y + (menuHubPos.y - pin.y) * v;
      const tipX = pin.x + (menuHubPos.x - pin.x) * v;
      focusLightAt(tipX, tipY);
      const viewH = viewSize.h;
      boardPan.x = tipX;
      boardPan.y = tipY - viewH * 0.12 * Math.sin(Math.PI * v);
      menuStem.geo.setDrawRange(0, Math.floor(menuStem.count * v));
    },
  }, 1.7);

  // 3. 绳头抵达树干顶端，打下一枚锚钉
  tl.call(() => {
    if (!hubPin) return;
    hubPin.visible = true;
    hubPin.scale.setScalar(0.001);
    gsap.to(hubPin.scale, { x: 2, y: 2, z: 2, duration: 0.45, ease: 'back.out(2)' });
    audio.paperClick();
    focusLightAt(menuHubPos.x, menuHubPos.y);
  }, null, 4.75);

  // 停在分叉图钉，沿线拖动探索。
  pageParents.forEach((entry, i) => {
    const at = 4.95 + i * 0.1;
    revealCardOn(tl, entry, at, 0.4);
    revealPinOn(tl, entry.node, at + 0.05);
  });
  menuBranches.forEach((b, i) => {
    const at = 5.2 + i * 0.1;
    const st = { v: 0 };
    tl.call(() => { b.mesh.visible = true; }, null, at);
    tl.to(st, {
      v: 1,
      duration: 0.55,
      ease: 'sine.inOut',
      onUpdate() { b.geo.setDrawRange(0, Math.floor(b.count * st.v)); },
    }, at);
    tl.call(() => {
      const e = b.entry;
      if (!e) return;
      const pinEl = pinMeshes.get(e.node);
      if (pinEl) {
        gsap.to(pinEl.scale, { x: 1.4, y: 1.4, z: 1.4, duration: 0.3, ease: 'back.out(2)' });
      }
    }, null, at + 0.5);
  });
}

// 点击主入口：镜头放大主档案 → 顺着线过渡到子锚点 → 停在子档案群的长焦上
function expandParent(entry) {
  if (menuAnimating || !inMenuZone || !interactive) return;
  const focusPos = entry.mesh.position;
  const parentPin = pinPositions.get(entry.node);
  const sub = menuSubAnchors.get(entry.node);
  const anchorPos = entry.anchorPos;
  if (!focusPos || !sub || !anchorPos) return;
  openedParents.add(entry.node);
  menuAnimating = true;
  interactive = false;
  cineCam = true;
  updateHover(null);
  audio.paperClick();
  focusLightAt(focusPos.x, focusPos.y);

  const ropeState = { v: 0 };
  let cx = 0; let cy = 0; let cn = 0;
  for (const child of entry.children) {
    cx += child.mesh.position.x;
    cy += child.mesh.position.y;
    cn += 1;
  }
  cx = cn ? cx / cn : anchorPos.x;
  cy = cn ? cy / cn : anchorPos.y;
  const endX = clamp(cx, dragLimits.min.x, dragLimits.max.x);
  const endY = clamp(cy, dragLimits.min.y, dragLimits.max.y);

  const tl = gsap.timeline({
    onComplete: () => {
      cineCam = false;
      menuAnimating = false;
      interactive = true;
      lightHold = true;
      computeLimits();
      boardPan.x = clamp(boardPan.x, dragLimits.min.x, dragLimits.max.x);
      boardPan.y = clamp(boardPan.y, dragLimits.min.y, dragLimits.max.y);
    },
  });
  trackCine(tl);

  tl.to(boardPan, { x: focusPos.x, y: focusPos.y, duration: 1.2, ease: 'power2.inOut' }, 0);

  // 2. 顺着长出的线，镜头跟到子锚点（不再抽回）
  tl.call(() => { sub.anchorRope.mesh.visible = true; }, null, 1.2);
  tl.to(ropeState, {
    v: 1,
    duration: 1.4,
    ease: 'sine.inOut',
    onUpdate() {
      const v = ropeState.v;
      sub.anchorRope.geo.setDrawRange(0, Math.floor(sub.anchorRope.count * v));
      boardPan.x = focusPos.x + (anchorPos.x - focusPos.x) * v;
      boardPan.y = focusPos.y + (anchorPos.y - focusPos.y) * v;
      if (parentPin) {
        focusLightAt(
          parentPin.x + (anchorPos.x - parentPin.x) * v,
          parentPin.y + (anchorPos.y - parentPin.y) * v,
        );
      }
    },
  }, 1.2);

  // 3. 打下子锚点；镜头平滑过渡到子档案群中心，并留在长焦上
  tl.call(() => {
    const pin = pinMeshes.get(entry.anchorId);
    if (!pin) return;
    pin.visible = true;
    pin.scale.setScalar(0.001);
    gsap.to(pin.scale, { x: 1.45, y: 1.45, z: 1.45, duration: 0.4, ease: 'back.out(2)' });
    audio.paperClick();
    focusLightAt(cx, cy);
  }, null, 2.6);
  tl.to(boardPan, { x: endX, y: endY, duration: 1.0, ease: 'power2.inOut' }, 2.65);

  // 4. 这块主入口的子档案依次散开，线从子锚点延伸到各自图钉
  entry.children.forEach((child, i) => {
    const at = 2.8 + i * 0.14;
    revealCardOn(tl, child, at, 0.4);
    revealPinOn(tl, child.node, at + 0.05);
  });
  sub.childRopes.forEach((r, i) => {
    const at = 2.95 + i * 0.14;
    const st = { v: 0 };
    tl.call(() => { r.mesh.visible = true; }, null, at);
    tl.to(st, {
      v: 1,
      duration: 0.55,
      ease: 'sine.inOut',
      onUpdate() { r.geo.setDrawRange(0, Math.floor(r.count * st.v)); },
    }, at);
    tl.call(() => {
      const e = r.entry;
      if (!e) return;
      const pinEl = pinMeshes.get(e.node);
      if (pinEl) {
        gsap.to(pinEl.scale, { x: 1.35, y: 1.35, z: 1.35, duration: 0.3, ease: 'back.out(2)' });
      }
    }, null, at + 0.45);
  });
}

// 区域切换：主板 ⇄ 画框上方的菜单区域，只能通过锚钉触发
function travelCamera(target, zone, dur) {
  menuAnimating = true;
  interactive = false;
  cineCam = true;
  updateHover(null);
  audio.paperClick();
  // 灯光从当前位置顺着线一起移动，不直接落到目标板块中心
  const startLX = lightFocusOn ? lightFocusX : (spotTarget ? spotTarget.position.x : 0);
  const startLY = lightFocusOn ? lightFocusY : (spotTarget ? spotTarget.position.y : 0);
  lightFocusOn = true;
  const travel = { v: 0 };
  const tl = gsap.timeline({
    onComplete: () => {
      cineCam = false;
      menuAnimating = false;
      interactive = true;
      inMenuZone = zone;
      lightHold = true;
      computeLimits();
      boardPan.x = clamp(boardPan.x, dragLimits.min.x, dragLimits.max.x);
      boardPan.y = clamp(boardPan.y, dragLimits.min.y, dragLimits.max.y);
    },
  });
  trackCine(tl);
  tl.to(boardPan, { x: target.x, y: target.y, duration: dur, ease: 'power2.inOut' }, 0);
  tl.to(travel, {
    v: 1,
    duration: dur,
    ease: 'power2.inOut',
    onUpdate() {
      lightFocusX = lerp(startLX, target.x, travel.v);
      lightFocusY = lerp(startLY, target.y, travel.v);
    },
  }, 0);
}

function goToMenuZone() {
  if (menuAnimating || inMenuZone || !interactive) return;
  travelCamera(menuHubPos, true, 1.5);
}

function goToBoard() {
  if (menuAnimating || !inMenuZone || !interactive) return;
  travelCamera(identityMesh.position, false, 1.5);
}

function playIntro() {
  if (introPlayed) return;
  introPlayed = true;
  introRunning = true;
  if (REDUCED) {
    lightsDim = true;
    applyThemeColors();
    applyFinalState();
    return;
  }
  setIntroState();

  const tl = gsap.timeline({ onComplete: applyFinalState });
  trackCine(tl);
  const idEntry = { mesh: identityMesh, mat: identityMesh.material };
  revealCardOn(tl, idEntry, 0, 0.38);
  revealPinOn(tl, 'identity', 0.18);

  const revealGroup = (group, clue, at) => {
    const primary = papers.find((e) => e.clue === clue && e.link);
    if (primary) growRopeOn(tl, group, `clue-${primary.node}`, at, 0.55);
    for (const e of papers.filter((x) => x.clue === clue)) {
      revealCardOn(tl, e, at + 0.12, 0.4);
      revealPinOn(tl, `clue-${e.node}`, at + 0.2);
    }
  };
  PERSONAS.forEach((p, j) => {
    const base = 0.42 + j * 0.19;
    growRopeOn(tl, 'identity', p.id, base, 0.86);
    revealCardOn(tl, personaByNode.get(p.id), base + 0.58, 0.48);
    revealPinOn(tl, p.id, base + 0.72);
    CLUES.filter((c) => c.group === p.id).forEach((clue, k) => {
      revealGroup(p.id, clue, base + 0.96 + k * 0.18);
    });
  });

  POSTER_LAYOUT.forEach((pl, k) => {
    const at = 2.18 + k * 0.14;
    revealCardOn(tl, postByNode.get(pl.node), at, 0.5);
    revealPinOn(tl, `poster-${pl.node}`, at + 0.08);
    pl.groups.forEach((g, li) => growRopeOn(tl, `poster-${pl.node}`, g, at + 0.15 + li * 0.18, 0.6));
  });

  const dimv = dimLightValues();
  const dimAt = 0.38;
  const dimDur = 1.15;
  tl.to(ambientLight, { intensity: dimv.ambient, duration: dimDur, ease: 'sine.inOut' }, dimAt);
  tl.to(moonLight, { intensity: dimv.moon, duration: dimDur, ease: 'sine.inOut' }, dimAt);
  tl.to(spotLight, { intensity: dimv.spot, duration: dimDur, ease: 'sine.inOut' }, dimAt);
  tl.to(scene, { environmentIntensity: dimv.env, duration: dimDur, ease: 'sine.inOut' }, dimAt);
  tl.call(() => { lightsDim = true; }, null, dimAt + dimDur);

  tl.call(() => audio.whoosh(), null, 0.55);
  tl.timeScale(1.8);
}

function tryPlayIntro() {
  if (!ready.value) { pendingIntro = true; return; }
  if (introReady.value) playIntro();
}
watch(introReady, (v) => { if (v) tryPlayIntro(); }, { immediate: true });
watch(isDark, () => {
  if (!T || !scene) return;
  refreshPaperTextures();
  applyThemeColors();
  patchContent().catch((err) => console.warn('[ClueBoard3D] theme content patch failed', err));
});

// ── POI ────────────────────────────────────────────────────────────────────
function poiData(hit) {
  if (hit.kind === 'persona') {
    const p = hit.entry.persona;
    return {
      kind: 'persona', persona: p, node: p.id,
      title: p.name,
      type: 'PERSON OF INTEREST',
      description: 'A file from the archive. Follow the thread into the echoes.',
      links: [
        { label: 'READ THE FRAGMENT', url: `/echoes/${p.fragment}` },
        { label: `ALL ${p.total} ECHOES`, url: `/echoes?cat=${p.category}` },
      ],
      image: p.img,
    };
  }
  const item = hit.entry.item;
  return {
    kind: 'poster', node: item.node,
    title: item.title, type: item.type, description: item.description,
    links: item.links || [], image: posterUrls[item.node] || item.image || '',
  };
}

function openPoi(hit) {
  if (poiItem.value) return;
  audio.unlock();
  audio.uiClick();
  const data = poiData(hit);
  poiItem.value = data;
  const entry = hit.entry;
  focusItem = entry;
  isFocused = true;
  tweenGlow(entry, 0.4, 0.5);
  poiSave = { x: boardPan.x, y: boardPan.y };
  const target = new T.Vector3();
  entry.mesh.getWorldPosition(target);
  gsap.to(boardPan, { x: target.x, y: target.y, duration: 1, ease: 'power4.out' });
  gsap.to(moonLight.shadow, { intensity: 0, duration: 0.3, ease: 'power3.out' });
  fadeForeground(0, 0.1);
  if (!isMobile()) {
    const size2 = renderer.getDrawingBufferSize(new T.Vector2());
    camera.setViewOffset(size2.x, size2.y, 0.125 * size2.x, 0, size2.x, size2.y);
  }
}

function closePoi() {
  if (!poiItem.value) return;
  audio.uiClick();
  poiItem.value = null;
  isFocused = false;
  if (focusItem) tweenGlow(focusItem, 0, 0.5);
  focusItem = null;
  camera.clearViewOffset();
  if (poiSave) gsap.to(boardPan, { ...poiSave, duration: 0.5, overwrite: 'auto' });
  gsap.to(moonLight.shadow, { intensity: 1, duration: 0.5, delay: 0.5, ease: 'power3.out' });
  fadeForeground(1, 0.3);
  poiSave = null;
}

// ── 键盘 / 生命周期 ────────────────────────────────────────────────────────
function onKey(e) {
  if (e.key === 'Escape' && poiItem.value) closePoi();
}

async function boot() {
  if (T) return;
  loadImage(IDENTITY.image);
  T = await import('three');
  tex = await loadStyleTextures();
  preparePaperCanvases();
  refreshPaperTextures();
  initScene();
  initLights();
  initRenderer();
  await initEnvironment();
  const fg = buildProceduralBoard();
  foregroundMats = fg.foregroundMats;
  foregroundMeshes = fg.foregroundMeshes;
  applyThemeColors();
  // 占位纹理由 buildProceduralBoard 已设置；真图异步补
  resize();
  setIntroState();
  ready.value = true;
  startLoop();
  if (pendingIntro || introReady.value) { pendingIntro = false; playIntro(); }
  patchContent().catch((err) => console.warn('[ClueBoard3D] content patch failed', err));
  if (new URLSearchParams(window.location.search).has('debug')) {
    window.__cb3debug = {
      state: () => ({
        pan: { x: +boardPan.x.toFixed(3), y: +boardPan.y.toFixed(3), z: 0 },
        zoom: FIXED_DISTANCE,
        hover: hovered ? {
          node: hovered.node,
          color: hovered.entry?.mat?.map === hovered.entry?.mapColor,
        } : null,
        lights: {
          dim: lightsDim,
          ambient: ambientLight?.intensity,
          moon: moonLight?.intensity,
          spot: spotLight?.intensity,
          env: scene?.environmentIntensity,
          spotAt: spotTarget ? {
            x: +spotTarget.position.x.toFixed(3),
            y: +spotTarget.position.y.toFixed(3),
          } : null,
          focusOn: lightFocusOn,
          hold: lightHold,
        },
      }),
      poiNode: (node) => {
        const e = postByNode.get(node);
        if (e) openPoi({ kind: 'poster', entry: e });
      },
      closePoi: () => closePoi(),
      goBoard: () => goToBoard(),
      goMenu: () => goToMenuZone(),
      pins: () => Object.fromEntries([...pinPositions.entries()].map(([k, v]) => [k, {
        x: +v.x.toFixed(2), y: +v.y.toFixed(2),
      }])),
      screenOf: (x, y) => {
        const v = new T.Vector3(x, y, 0).project(camera);
        return {
          x: Math.round((v.x * 0.5 + 0.5) * window.innerWidth),
          y: Math.round((-v.y * 0.5 + 0.5) * window.innerHeight),
        };
      },
      setPan: (x, y) => {
        boardPan.x = x;
        boardPan.y = y;
        computeLimits();
        boardPan.x = clamp(boardPan.x, dragLimits.min.x, dragLimits.max.x);
        boardPan.y = clamp(boardPan.y, dragLimits.min.y, dragLimits.max.y);
      },
      files: () => pageFiles.map((e) => {
        const p = e.mesh.getWorldPosition(new T.Vector3()).project(camera);
        return {
          node: e.node,
          x: Math.round((p.x * 0.5 + 0.5) * window.innerWidth),
          y: Math.round((-p.y * 0.5 + 0.5) * window.innerHeight),
        };
      }),
    };
  }
}

function onResize() {
  if (!renderer) return;
  resize();
}

onMounted(() => {
  rootEl.value.style.setProperty('--film-grain', `url(${makeGrainTile()})`);
  homeActive = true;
  document.documentElement.classList.add('home-board');
  window.addEventListener('keydown', onKey);
  // 品牌遮罩的 ENTER 不在画布上；在 document 上补一次解锁，
  // 这样入场音效不会因为没有首次手势而被静音。
  const unlockAudio = () => {
    audio.unlock();
    window.removeEventListener('pointerdown', unlockAudio);
    window.removeEventListener('keydown', unlockAudio);
  };
  window.addEventListener('pointerdown', unlockAudio, { once: true });
  window.addEventListener('keydown', unlockAudio, { once: true });
  const cv = canvasEl.value;
  cv.addEventListener('pointerdown', onPointerDown);
  cv.addEventListener('pointermove', onPointerMove);
  cv.addEventListener('pointerup', onPointerUp);
  cv.addEventListener('pointercancel', onPointerUp);
  cv.addEventListener('pointerleave', onPointerLeave);
  cv.addEventListener('webglcontextlost', (e) => { e.preventDefault(); failed.value = true; stopLoop(); });
  resizeObs = new ResizeObserver(onResize);
  if (stageEl.value) resizeObs.observe(stageEl.value);
  window.addEventListener('resize', onResize);
  const vis = () => { if (document.hidden) stopLoop(); else if (homeActive) startLoop(); };
  document.addEventListener('visibilitychange', vis);
  onUnmountedCleanup.push(() => document.removeEventListener('visibilitychange', vis));
  boot().catch((err) => { console.error('[ClueBoard3D] boot failed', err); failed.value = true; });
});

onActivated(() => {
  homeActive = true;
  document.documentElement.classList.add('home-board');
  if (T && !raf) startLoop();
});

onDeactivated(() => {
  homeActive = false;
  document.documentElement.classList.remove('home-board');
  stopLoop();
  clearBlockCursorHot();
  document.body.classList.remove('is-dragging');
});

const onUnmountedCleanup = [];
onBeforeUnmount(() => {
  homeActive = false;
  document.documentElement.classList.remove('home-board');
  stopLoop();
  window.removeEventListener('keydown', onKey);
  window.removeEventListener('resize', onResize);
  resizeObs?.disconnect();
  for (const f of onUnmountedCleanup) f();
  const cv = canvasEl.value;
  cv?.removeEventListener('pointerdown', onPointerDown);
  cv?.removeEventListener('pointermove', onPointerMove);
  cv?.removeEventListener('pointerup', onPointerUp);
  cv?.removeEventListener('pointercancel', onPointerUp);
  cv?.removeEventListener('pointerleave', onPointerLeave);
  try {
    scene?.traverse((o) => {
      o.geometry?.dispose?.();
      const ms = o.material ? [].concat(o.material) : [];
      for (const m of ms) { m.map?.dispose?.(); m.normalMap?.dispose?.(); m.dispose?.(); }
    });
    renderer?.dispose?.();
  } catch (err) { /* noop */ }
});

function reloadPage() { window.location.reload(); }
</script>

<template>
  <section
    ref="rootEl"
    class="cb3"
    :class="{
      'is-ready': ready,
      'is-failed': failed,
      'is-poi': !!poiItem,
      'is-dark': isDark,
      'is-light': !isDark,
    }"
  >
    <div ref="stageEl" class="cb3-stage">
      <canvas ref="canvasEl" class="cb3-canvas" aria-label="Interactive evidence board" />
      <div class="cb3-grain" aria-hidden="true"></div>
    </div>

    <!-- POI：桌面纯文字右栏；手机图片 fixed 10svh -->
    <div class="poi-modal" :class="{ 'is-visible': !!poiItem }" :aria-hidden="!poiItem" role="dialog" aria-modal="true">
      <button class="cta-close poi-modal__close" type="button" aria-label="Close Modal" @click="closePoi">
        <svg class="cta-close__icon" viewBox="0 0 43 43" aria-hidden="true">
          <path d="M5 5 L38 38 M38 5 L5 38" stroke="currentColor" stroke-width="1.5" fill="none" />
        </svg>
      </button>
      <div class="bottom-gradient" aria-hidden="true" />
      <div v-if="poiItem" class="poi-modal__content">
        <div class="poi-modal__image" :style="{ '--image-ratio': 0.75 }">
          <img v-if="poiImage" :src="poiImage" alt="" draggable="false">
          <div class="image-container__gradient" aria-hidden="true" />
        </div>
        <div class="poi-modal__text">
          <p class="poi-modal__eyebrow label">{{ poiLabel }}</p>
          <h2 class="poi-modal__title title-poi">{{ poiItem.title }}</h2>
          <p class="poi-modal__description text-content">{{ poiItem.description }}</p>
          <div class="poi-modal__separator" aria-hidden="true" />
          <div class="info-list">
            <div v-for="(l, i) in poiItem.links" :key="i" class="info-list-item">
              <span class="info-list-item__label label">{{ i === 0 ? 'FILE' : 'ARCHIVE' }}</span>
              <RouterLink class="info-list-item__value" :to="l.url">{{ l.label }}</RouterLink>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- 键盘 / 读屏等价入口 -->
    <nav class="cb3-sr" aria-label="Evidence board links">
      <RouterLink v-for="p in PERSONAS" :key="p.id" :to="`/echoes/${p.fragment}`">
        {{ p.name }} — read the fragment
      </RouterLink>
      <RouterLink v-for="c in CLUES" :key="c.id" :to="`/echoes/${c.slug}`">{{ c.title }}</RouterLink>
      <RouterLink v-for="p in ARCHIVE_POSTERS" :key="p.node" :to="p.links?.[0]?.url || '/'">
        {{ p.title }}
      </RouterLink>
    </nav>

    <div v-if="failed" class="cb3-fallback">
      <p class="title-game">The board could not be rendered.</p>
      <button type="button" class="cb3-fallback__cta" @click="reloadPage">RELOAD</button>
    </div>
  </section>
</template>

<style scoped>
.cb3 {
  --u: 16px;
  --c-black: #000000;
  --c-white: #ffffff;
  --c-white-50: #ffffff80;
  --c-white-40: #ffffff66;
  --c-white-15: #ffffff26;
  --c-dark-grey: #262424;
  --c-grey: #323030;
  --c-light-grey: #b4b4b4;
  position: relative;
  min-height: 100vh;
  min-height: 100svh;
  overflow: hidden;
  background: var(--c-black);
  color: var(--c-white);
  user-select: none;
  -webkit-user-select: none;
}
.cb3.is-light {
  --c-black: #ffffff;
  --c-white: #000000;
  --c-white-50: #00000080;
  --c-white-40: #00000066;
  --c-white-15: #00000026;
  --c-dark-grey: #d8d2c5;
  --c-grey: #c9c3b6;
  --c-light-grey: #6b675f;
}
@media (min-width: 64em) {
  .cb3 { --u: calc(clamp(1280px, 100vw, 1920px) / 120); }
}

.cb3-stage { position: fixed; inset: 0; z-index: 1; overflow: hidden; }
.cb3-grain {
  position: absolute;
  inset: -64px;
  pointer-events: none;
  background: var(--film-grain) repeat;
  background-size: 224px 224px;
  mix-blend-mode: overlay;
  opacity: 0.19;
}
@media (prefers-reduced-motion: no-preference) {
  .cb3-grain { animation: grain-shift 0.75s steps(1) infinite; }
}
@keyframes grain-shift {
  0% { transform: translate(0, 0); }
  11% { transform: translate(-37px, 19px); }
  22% { transform: translate(47px, -23px); }
  33% { transform: translate(-12px, -56px); }
  44% { transform: translate(31px, 38px); }
  55% { transform: translate(-58px, -17px); }
  66% { transform: translate(15px, -41px); }
  77% { transform: translate(-22px, 54px); }
  88% { transform: translate(56px, 7px); }
}
.cb3-stage::after {
  content: '';
  position: absolute;
  inset: 0;
  pointer-events: none;
  background: radial-gradient(ellipse 71% 75% at 48% 45%, transparent 34%, rgb(0 0 0 / 46%) 100%);
}
.is-light .cb3-stage::after { opacity: 0.32; }
.cb3-canvas { display: block; width: 100%; height: 100%; cursor: grab; touch-action: none; outline: none; }
body.is-dragging .cb3-canvas { cursor: grabbing; }

.title-game {
  color: var(--c-white);
  text-transform: uppercase;
  font-family: 'Oswald', sans-serif;
  font-weight: 500;
  font-size: calc(var(--u) * 2.375);
  line-height: calc(var(--u) * 2);
}
@media (min-width: 64em) {
  .title-game { font-size: calc(var(--u) * 3.375); line-height: calc(var(--u) * 2.5); }
}
.title-poi {
  color: var(--c-white);
  text-transform: uppercase;
  font-family: 'Oswald', sans-serif;
  font-weight: 500;
  font-size: calc(var(--u) * 2);
  line-height: calc(var(--u) * 2);
  margin: calc(var(--u) * 0.75) 0 0;
}
@media (min-width: 64em) {
  .title-poi { font-size: calc(var(--u) * 3); line-height: calc(var(--u) * 3); margin-top: calc(var(--u) * 3); }
}
.text-game {
  color: var(--c-white-50);
  text-align: justify;
  text-transform: uppercase;
  font-family: 'JetBrains Mono', monospace;
  font-size: calc(var(--u) * 0.9375);
  line-height: calc(var(--u) * 1.125);
}
@media (min-width: 64em) {
  .text-game { font-size: calc(var(--u) * 1.125); line-height: calc(var(--u) * 1.25); }
}
.text-content {
  color: var(--c-white);
  text-align: justify;
  text-transform: uppercase;
  font-family: 'JetBrains Mono', monospace;
  font-size: calc(var(--u) * 0.75);
  line-height: calc(var(--u) * 0.9375);
}
@media (min-width: 64em) {
  .text-content { font-size: calc(var(--u) * 0.9375); line-height: calc(var(--u) * 1.5); }
}
.label {
  color: var(--c-white);
  text-transform: uppercase;
  font-family: 'JetBrains Mono', monospace;
  font-size: calc(var(--u) * 0.75);
  line-height: calc(var(--u) * 0.75);
}
@media (min-width: 64em) {
  .label { font-size: calc(var(--u) * 0.9375); line-height: calc(var(--u) * 0.9375); }
}

.cta-close__icon { width: 100%; height: 100%; fill: currentColor; }

/* ── POI ── */
.poi-modal {
  z-index: 24;
  opacity: 0;
  pointer-events: none;
  background: var(--c-black);
  width: 100%;
  height: 100%;
  position: fixed;
  top: 0;
  left: 0;
  overflow-y: auto;
  transition: opacity 0.2s cubic-bezier(0.25, 0.46, 0.45, 0.94);
}
.poi-modal.is-visible { opacity: 1; pointer-events: auto; }
@media (min-width: 64em) { .poi-modal { overflow-y: initial; background: transparent; } }
.poi-modal__close {
  z-index: 30;
  position: fixed;
  top: 20px;
  right: 16px;
  width: calc(var(--u) * 3);
  height: calc(var(--u) * 3);
  padding: 0;
  border: 0;
  background: none;
  color: var(--c-white);
  cursor: pointer;
}
@media (min-width: 64em) { .poi-modal__close { top: 30px; right: 24px; } }
.poi-modal__content {
  z-index: 20;
  position: relative;
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: flex-start;
  padding: calc(10svh + min(80vw / 0.75, 60lvh) + 3rem) 24px 20lvh;
}
@media (min-width: 64em) {
  .poi-modal__content {
    width: calc((100vw - 48px) / 24 * 4);
    max-width: calc((100vw - 48px) / 24 * 4);
    margin-left: calc((100vw - 48px) / 24 * 14);
    height: 100%;
    padding: 4rem 0;
    justify-content: center;
  }
}
.poi-modal__image { position: fixed; top: 10svh; left: 0; width: 100%; pointer-events: none; }
@media (min-width: 64em) { .poi-modal__image { display: none; } }
.poi-modal__image img {
  display: block;
  width: min(80vw, 60lvh * 0.75);
  aspect-ratio: var(--image-ratio, 0.75);
  object-fit: cover;
  margin: 0 auto;
  filter: grayscale(1) contrast(1.06) brightness(0.94);
}
.image-container__gradient {
  position: absolute;
  bottom: -1px;
  left: -1px;
  width: calc(100% + 2px);
  height: 55%;
  background: linear-gradient(#0000 0%, var(--c-black) 80%);
}
.bottom-gradient {
  z-index: 30;
  pointer-events: none;
  background: linear-gradient(#0000 0%, var(--c-black) 75%);
  width: 100%;
  height: 25lvh;
  position: fixed;
  bottom: 0;
  left: 0;
}
@media (min-width: 64em) { .bottom-gradient { display: none; } }
.poi-modal__text { position: relative; z-index: 20; max-width: 34rem; }
.poi-modal__eyebrow { color: var(--c-white-50); margin: 0; }
.poi-modal__description { margin-top: calc(var(--u) * 3); }
@media (min-width: 64em) { .poi-modal__description { margin-top: calc(var(--u) * 6.25); } }
.poi-modal__separator { width: 100%; height: 1px; margin: calc(var(--u) * 3) 0 calc(var(--u) * 2); background: var(--c-white-15); }
@media (min-width: 64em) { .poi-modal__separator { margin: calc(var(--u) * 6.5) 0 calc(var(--u) * 2.5); } }
.info-list { display: flex; flex-direction: column; gap: calc(var(--u) * 2); }
.info-list-item { display: flex; }
.info-list-item__label { color: var(--c-white-40); width: calc(var(--u) * 7.5); min-width: calc(var(--u) * 7.5); }
@media (min-width: 64em) { .info-list-item__label { width: calc(var(--u) * 9.75); min-width: calc(var(--u) * 9.75); } }
.info-list-item__value { margin-left: calc(var(--u) * 1); color: var(--c-white); text-decoration: none; border-bottom: 1px solid var(--c-white-40); font-family: 'JetBrains Mono', monospace; font-size: calc(var(--u) * 0.75); letter-spacing: 0.12em; text-transform: uppercase; }

/* ── 兜底 / 无障碍 ── */
.cb3-fallback {
  position: fixed;
  inset: 0;
  z-index: 50;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2rem;
  background: var(--c-black);
  text-align: center;
}
.cb3-fallback__cta {
  color: var(--c-white);
  font-family: 'JetBrains Mono', monospace;
  font-size: calc(var(--u) * 0.75);
  letter-spacing: 0.18em;
  text-transform: uppercase;
  text-decoration: none;
  background: none;
  border: 0;
  border-bottom: 1px solid var(--c-white-40);
  padding-bottom: calc(var(--u) * 0.3);
  cursor: pointer;
}
.cb3-fallback__cta:hover { border-color: var(--c-white); }
.cb3-sr {
  position: absolute;
  width: 1px; height: 1px;
  margin: -1px; padding: 0;
  overflow: hidden;
  clip: rect(0 0 0 0);
  clip-path: inset(50%);
  white-space: nowrap;
  border: 0;
}

@media (prefers-reduced-motion: reduce) {
  .poi-modal { transition: none; }
}
</style>
