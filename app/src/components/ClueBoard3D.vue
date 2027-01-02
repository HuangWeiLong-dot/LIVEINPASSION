<script setup>
import { siteDarkBackground } from '../composables/useTheme.js';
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
import DeskRoom from './DeskRoom.vue';
import RoomSurfaces from './RoomSurfaces.vue';
import { useRouter } from 'vue-router';
import { useBrandOverlay } from '../composables/useBrandOverlay.js';
import { useBoardAudio } from '../composables/useBoardAudio.js';
import { useTheme } from '../composables/useTheme.js';
import { setBlockCursorHot, clearBlockCursorHot } from '../composables/useBlockCursor.js';
import { LOCAL_ASSETS } from '../data/assets.js';
import { BRAND_QUESTIONS } from '../data/brandQuestions.js';
import { createMemoryFragments, identityGrid } from '../data/boardFragments.js';
import { prepareSharedGeometry } from '../composables/usePageTransition.js';
import {
  PERSONAS, shuffled, makeClues, IDENTITY, ARCHIVE_POSTERS, ARCHIVE_BY_NODE, PAGE_FILES,
} from '../data/homeBoard.js';

const boardItems=ref(createMemoryFragments());
const router = useRouter();
const { entered: brandEntered, visible: brandVisible } = useBrandOverlay();
const audio = useBoardAudio();
const { isDark } = useTheme();
const focused = ref(false);
const surfaces = ref(null);
const workspaceActive = ref(false);
const workspaceReady = ref(false);
const workspaceLens = { progress: 0 };
let workspaceClosing = false;
function openWorkspace() {
  if (workspaceActive.value || focused.value || lens.closeUp > .001 || fragmentFlight || poiItem.value) return;
  workspaceActive.value = true;
  workspaceClosing = false;
  const px=memoryParallax.x,py=memoryParallax.y;velocity.x=velocity.y=0;hovering=false;lastPointer=null;pointerDirty=false;
  clearBlockCursorHot();
  updateHover(null);
  gsap.to(workspaceLens, {
    progress: 1, duration: REDUCED ? 0 : 1.28, ease: 'power2.inOut', overwrite: true,
    onUpdate: () => {memoryParallax.x=lerp(px,0,workspaceLens.progress);memoryParallax.y=lerp(py,0,workspaceLens.progress);surfaces.value?.travelDesk(workspaceLens.progress);},
    onComplete: () => { workspaceReady.value = true; },
  });
}
function closeWorkspace() {
  if (!workspaceActive.value || workspaceClosing) return;
  workspaceClosing = true;
  workspaceReady.value = false;
  gsap.to(workspaceLens, {
    progress: 0, duration: REDUCED ? 0 : 1.18, ease: 'power2.inOut', overwrite: true,
    onUpdate: () => surfaces.value?.travelDesk(workspaceLens.progress),
    onComplete: resetWorkspace,
  });
}
function resetWorkspace() {
  gsap.killTweensOf(workspaceLens);
  workspaceLens.progress = 0;
  workspaceActive.value = false;
  workspaceReady.value = false;
  workspaceClosing = false;
  surfaces.value?.travelDesk(0);
}
const lens = { closeUp: 0 };
let boardClosing = false;
let boardTraveling = false;
let magnification = 1;
let hovering = false;
let lastPointer;
const memoryParallax={x:0,y:0};
let beam = 0;

function focusBoard(open) {
  if (!ready.value || !introReady.value || workspaceActive.value || boardClosing || poiItem.value || failed.value || focused.value===open) return;
  const start={closeUp:Math.max(.001,lens.closeUp),zoom:magnification,x:boardPan.x,y:boardPan.y,px:memoryParallax.x,py:memoryParallax.y};
  const restX=identityMesh?.position.x||0,restY=identityMesh?.position.y||0;
  boardTraveling=true;velocity.x=velocity.y=0;pointerDirty=false;updateHover(null);
  if(open){
    focused.value = true;
    canvasEl.value?.focus({preventScroll:true});
  }
  else{
    boardClosing = true;
    canvasEl.value?.blur();
    pointerDown=null;dragActive=false;dragDelta.x=dragDelta.y=0;
    document.body.classList.remove('is-dragging');
    velocity.x=velocity.y=0;
    lightHold=true;clearBlockCursorHot();updateHover(null);
  }
  gsap.to(lens, {
    closeUp: open ? 1 : 0, duration: REDUCED ? 0 : 1.06,
    ease: 'power2.inOut', overwrite: true,
    onUpdate: () => {
      if(open){const t=clamp(lens.closeUp,0,1);memoryParallax.x=lerp(start.px,0,t);memoryParallax.y=lerp(start.py,0,t);}
      else{
        const t=clamp(1-lens.closeUp/start.closeUp,0,1);
        magnification=lerp(start.zoom,1,t);
        boardPan.x=lerp(start.x,restX,t);boardPan.y=lerp(start.y,restY,t);
        memoryParallax.x=lerp(start.px,0,t);memoryParallax.y=lerp(start.py,0,t);
      }
      surfaces.value?.travel(lens.closeUp);
      updateLens();
      // Do not feed changing projected rectangles back into mouse parallax.
    },
    onComplete:()=>{
      if(!open){magnification=1;boardPan.x=restX;boardPan.y=restY;memoryParallax.x=memoryParallax.y=0;lens.closeUp=0;surfaces.value?.travel(0);focused.value=false;boardClosing=false;}
      boardTraveling=false;hovering=false;lastPointer=null;pointerDirty=false;
    },
  });
}
function exitArchive(){
  if(!focused.value||boardClosing||fragmentFlight||poiItem.value)return;
  focusBoard(false);audio.boardClick();
}

function updateLens() {
  if (!camera || !boardBox) return;
  const height = 2 * Math.tan(FOV * Math.PI / 360) * camera.position.z;
  const fit=Math.max(boardBox.max.y,boardBox.max.x/camera.aspect);
  const wide=height/(2.015*fit*(1+.19*lens.closeUp));
  camera.zoom = wide * magnification;
  camera.updateProjectionMatrix();
  computeView();
  computeLimits();
}

function zoomBoard(factor, event) {
  if(boardClosing || boardTraveling || workspaceActive.value)return;
  if (!interactive || poiItem.value || cineCam) return;
  updateNdc(event);
  const old = viewSize;
  magnification = clamp(magnification * factor, .92, 4.5);
  updateLens();
  velocity.x = velocity.y = 0;
  boardPan.x = clamp(boardPan.x + ptr.x * (old.w - viewSize.w) / 2, dragLimits.min.x, dragLimits.max.x);
  boardPan.y = clamp(boardPan.y + ptr.y * (old.h - viewSize.h) / 2, dragLimits.min.y, dragLimits.max.y);
  pointerDirty = true;
}
function onWheel(e) {
  zoomBoard(Math.exp(-clamp(e.deltaY * (e.deltaMode ? 16 : 1), -150, 150) * .0025), e);
}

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
    get bg() { return siteDarkBackground(); }, paper: '#000000', ink: '#ffffff',
    pin: '#0b0b0b', rope: '#e8e8e8',
  },
};
const themeOf = () => (isDark.value ? THEME.dark : THEME.light);
function paperInk(alpha = 1) {
  return `rgba(0,0,0,${alpha})`;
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
let boardDisposed=false;
const failed = ref(false);
const canvasEpoch=ref(0);
let boardContextLost=false,boardRecovering=false,restoreTimer=0,environmentTarget=null;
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
    let timer;
    const fin = (v) => { if (!done) { done = true; clearTimeout(timer); img.onload=img.onerror=null; resolve(v); } };
    img.onload = async () => {
      try { await img.decode(); fin(img); } catch { fin(null); }
    };
    img.onerror = () => fin(null);
    timer=setTimeout(() => fin(null),12000);
    img.src = url;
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
  ctx.fillStyle = '#fbfbfa';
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
  // Bake the neutral stock once. The board material controls its exposure.
  const surface = makePaperSurface(false);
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
  const ink = (a) => `rgba(24,21,17,${a})`;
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
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = "rgba(255,255,255,.85)";
  ctx.fillText(text, W / 2, H / 2, maxW);
  return canvas;
}

// 主档案（菜单入口）：竖版纸，只写菜单按钮名与一句描述
function makePageFileCanvas(file) {
  const W = 320; const H = 512;
  const canvas = makeCanvas(W, H);
  const ctx = canvas.getContext('2d');
  drawPaper(ctx, W, H);
  const ink = (a) => `rgba(24,21,17,${a})`;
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
  const ink = (a) => `rgba(24,21,17,${a})`;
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

function makeIdentityCanvas(img,ratio=1.42) {
  const W=768,H=Math.round(W*ratio),c=makeCanvas(W,H),ctx=c.getContext('2d');
  ctx.fillStyle='#111';ctx.fillRect(0,0,W,H);
  if(img){ctx.save();ctx.filter='grayscale(1) contrast(1.04)';drawCover(ctx,img,0,0,W,H);ctx.restore();}
  return c;
}
function drawLines(ctx,content,x,y,w,lineH,maxLines){
  let count=0;
  for(const paragraph of String(content||'').split(/\n/)){
    const lines=paragraph.trim()?wrapLines(ctx,paragraph.trim(),w):[''];
    for(const line of lines){if(count++>=maxLines)return y;ctx.fillText(line,x,y);y+=lineH;}
  }
  return y;
}
function drawContactImage(ctx,img,x,y,w,h,sx,sy,sw,sh){
  if(!img||!sw||!sh)return;
  const scale=Math.max(w/sw,h/sh);
  const cw=w/scale,ch=h/scale;
  ctx.drawImage(img,sx+(sw-cw)/2,sy+(sh-ch)/2,cw,ch,x,y,w,h);
}
function makeMemoryCanvas(item,img=null,extra=[]){
  const W=768,H=Math.max(90,Math.round(W*item.ratio)),c=makeCanvas(W,H),ctx=c.getContext('2d');
  // White glyphs on an alpha canvas, tinted by the theme on the Three.js
  // material. Text has no card/background/border; photographic tiles bleed.
  const pad=Math.max(10,Math.min(W,H)*.065);
  ctx.textAlign='left';ctx.textBaseline='alphabetic';
  const isText=item.kind==='type'||item.kind==='essay';
  if(!isText){
    ctx.fillStyle='#151515';ctx.fillRect(0,0,W,H);
    ctx.save();ctx.filter='grayscale(1) contrast(1.04)';
    if(item.kind==='film'&&img){
      const iw=img.naturalWidth/3,ih=img.naturalHeight,gap=5,tile=(W-gap*2)/3;
      for(let j=0;j<3;j++)drawContactImage(ctx,img,j*(tile+gap),0,tile,H,iw*j,0,iw,ih);
    }else if(item.kind==='contact'){
      const gap=5,n=Math.max(1,extra.length),tile=(W-gap*(n-1))/n;
      extra.forEach((im,i)=>{if(im)drawCover(ctx,im,i*(tile+gap),0,tile,H);});
    }else if(img){drawCover(ctx,img,0,0,W,H);}
    ctx.restore();
    if(item.kind==='persona'){
      const h=Math.min(H*.23,170),grad=ctx.createLinearGradient(0,H-h,0,H);grad.addColorStop(0,'transparent');grad.addColorStop(1,'rgba(0,0,0,.78)');
      ctx.fillStyle=grad;ctx.fillRect(0,H-h,W,h);
      ctx.font='400 '+Math.min(48,H*.10)+'px "Poppins", sans-serif';ctx.fillStyle='rgba(255,255,255,.86)';
      ctx.fillText(item.title,pad,H-pad*.65,W-pad*2);
    }
    return c;
  }
  ctx.fillStyle='#fff';
  // Glyphs share the physical grid edges. Bottom-row labels align their
  // last baseline to the lower edge; top-row labels align their first glyph
  // to the upper edge, without an extra inset.
  const x=0,textW=W;
  if(item.kind==='type'){
    const lines=item.lines||[],big=item.title==='BIG FIVE';
    const titleSize=Math.min(big?72:135,H*(big?.23:.42));
    const titleFont='400 '+titleSize+'px "Poppins", sans-serif';
    ctx.font=titleFont;
    const titleAscent=ctx.measureText(item.title).actualBoundingBoxAscent+1;
    const lineH=Math.min(big?48:53,(H-titleAscent)/Math.max(1,lines.length+.15));
    const bodySize=Math.max(14,Math.min(big?40:42,lineH*.77));
    const bodyFont='400 '+bodySize+'px "Poppins", sans-serif';
    ctx.font=bodyFont;
    const lastDescent=ctx.measureText(lines.at(-1)||item.title).actualBoundingBoxDescent;
    let y=item.alignBottom?Math.max(titleAscent,H-lastDescent-1-lineH*lines.length):titleAscent;
    ctx.font=titleFont;ctx.fillText(item.title,x,y,textW);
    ctx.font=bodyFont;
    for(const line of lines){y+=lineH;ctx.fillText(line,x,y,textW);}
  }else{
    const titleSize=Math.min(66,H*.20),bodySize=Math.max(24,Math.min(36,H*.089));
    const titleFont='400 '+titleSize+'px Georgia, serif',bodyFont='400 '+bodySize+'px Georgia, serif';
    ctx.font=titleFont;
    const titleAscent=ctx.measureText(item.title).actualBoundingBoxAscent+1;
    const lineH=bodySize*1.21;
    ctx.font=bodyFont;
    const maxLines=Math.max(1,Math.floor((H-titleAscent-bodySize*1.40-bodySize*.25)/lineH)+1);
    let actualLines=0;
    for(const para of String(item.text||'').split(/\n/))actualLines+=para.trim()?wrapLines(ctx,para.trim(),textW).length:1;
    const visibleLines=Math.min(maxLines,actualLines);
    const bottom=titleAscent+bodySize*1.40+Math.max(0,visibleLines-1)*lineH+bodySize*.25;
    let y=titleAscent+(item.alignBottom?Math.max(0,H-bottom-1):0);
    ctx.font=titleFont;ctx.fillText(item.title,x,y,textW);
    y+=bodySize*1.40;
    ctx.font=bodyFont;drawLines(ctx,item.text,x,y,textW,lineH,maxLines);
  }
  return c;
}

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
  spotLight.visible = false;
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

  const aspect=stageEl.value.clientWidth/Math.max(1,stageEl.value.clientHeight);
  const vh=2*Math.tan((FOV*Math.PI)/360)*camZ;
  const portrait=isMobile();
  const boardH=vh*1.14,boardW=boardH*aspect;
  const fgMats=[];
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

  // Uniform grid gutters; irregular aspect ratios come from cell spans,
  // not rotation, backing sheets, white borders or random offsets.
  const columns=portrait?12:24,rows=portrait?16:12;
  const margin=Math.min(boardW,boardH)*.025,gutter=Math.min(boardW,boardH)*.012;
  const cellW=(boardW-margin*2+gutter)/columns,cellH=(boardH-margin*2+gutter)/rows;
  const allocation=spec=>{
    const [col,row,cw,rh]=portrait?spec.mobileGrid:spec.grid;
    const w=cw*cellW-gutter,h=rh*cellH-gutter;
    return {w,h,x:-boardW/2+margin+col*cellW+w/2,y:boardH/2-margin-row*cellH-h/2,ratio:h/w};
  };
  const makeTile=(id,shape,map,text=false)=>{
    const mat=new T.MeshBasicMaterial({map,transparent:true,opacity:1,depthWrite:false,depthTest:false,toneMapped:false,color:text?(isDark.value?0xffffff:0x171717):0xffffff});
    mat.userData.archiveText=text;
    const mesh=new T.Mesh(new T.PlaneGeometry(shape.w,shape.h),mat);
    mesh.name=id;mesh.position.set(shape.x,shape.y,.043);mesh.renderOrder=3;boardGroup.add(mesh);
    return {mesh,mat,w:shape.w,h:shape.h};
  };
  const center=allocation(identityGrid),idCard=makeTile('identity',center,canvasTex(makeIdentityCanvas(null,center.ratio),true,true));
  identityMesh=idCard.mesh;identityMesh.userData.identity=true;
  pinPositions.clear();pinMeshes.clear();ropeMeshes.clear();
  // Select the random content drawn for this instance. Portrait slots
  // never participate in random placement.
  for(const source of boardItems.value){
    const placement={grid:source.grid,mobileGrid:source.mobileGrid};
    const shape=allocation(placement);
    const [,row,,rh]=portrait?source.mobileGrid:source.grid;
    const item={...source,ratio:shape.ratio,alignBottom:row+rh===rows};
    const text=item.kind==='type'||item.kind==='essay';
    const map=canvasTex(makeMemoryCanvas(item),true,true);
    const tile=makeTile(item.id,shape,map,text);
    const entry={kind:'poster',node:item.id,item,mesh:tile.mesh,mat:tile.mat,w:tile.w,h:tile.h,
      basePos:tile.mesh.position.clone(),baseRot:tile.mesh.rotation.clone()};
    posts.push(entry);if(item.to)postByNode.set(item.id,entry);
  }
  // Restore the classic twelve prompts around the archive, not inside it.
  const questions=shuffled(BRAND_QUESTIONS.slice(0,12));
  const qh=Math.min(boardH*.072,boardW*.06),qw=qh*(380/110);
  const questionSpots=[];
  for(const n of [-.33,0,.33]){
    questionSpots.push([n,.545,0],[n,-.545,0],[-.545,n,Math.PI/2],[.545,n,-Math.PI/2]);
  }
  questionSpots.forEach(([x,y,rot],i)=>{
    const question=questions[i];
    const mat=new T.MeshBasicMaterial({
      map:canvasTex(makeQuestionCanvas(question),true,true),transparent:true,
      depthWrite:false,depthTest:false,toneMapped:false,opacity:.92,
    });
    const mesh=new T.Mesh(new T.PlaneGeometry(qw,qh),mat);
    mesh.name='question-'+i;mesh.renderOrder=3;
    mesh.position.set(x*boardW,y*boardH,.04);mesh.rotation.z=rot;
    boardGroup.add(mesh);
    scatterPapers.push({mesh,question,basePos:mesh.position.clone(),baseRot:mesh.rotation.clone()});
  });
  menuHubPos=null;menuZoneBox=null;
  return { foregroundMats: fgMats, foregroundMeshes: fgMeshes };
}

// Start decoding the exact randomized selection as soon as this scene mounts.
function prepareMemoryMedia(){
  const resolveMedia=async spec=>{
    const [img,...extra]=await Promise.all([loadImage(spec.image),...(spec.images||[]).map(loadImage)]);
    return {img,extra};
  };
  const matches=(spec,result)=>spec.kind==='contact'
    ?result.extra.length>0&&result.extra.every(Boolean):!!result.img;
  let timer;
  const deadline=new Promise(resolve=>{timer=setTimeout(()=>resolve(null),2500);});
  const identity=loadImage(IDENTITY.image);
  const tiles=Promise.all(boardItems.value.map(async item=>{
    if(item.kind==='type'||item.kind==='essay')return {item,img:null,extra:[]};
    // Fixed portraits are local and never replaced by a different person.
    if(item.kind==='persona'){
      const result=await resolveMedia(item);
      if(!matches(item,result))throw new Error('Missing archive portrait: '+item.id);
      return {item,...result};
    }
    const backup=item.fallback;
    const local=backup?resolveMedia(backup):Promise.resolve(null);
    const result=await Promise.race([resolveMedia(item),deadline]);
    if(result&&matches(item,result))return {item,...result};
    const fallback=await local;
    if(fallback&&matches(backup,fallback))return {item:backup,...fallback};
    // No empty photo placeholders on a failed network request: retain the
    // actual selected title/link as an aligned text tile.
    return {item:{...item,kind:'type',lines:[]},img:null,extra:[]};
  }));
  return Promise.all([identity,tiles]).then(([img,entries])=>{
    if(!img)throw new Error('Missing archive identity portrait');
    return {identity:img,entries:new Map(entries.map(entry=>[entry.item.id,entry]))};
  }).finally(()=>clearTimeout(timer));
}

async function patchContent(media) {
  try { await document.fonts?.load('400 40px Poppins'); } catch { /* fallback font */ }
  if(boardDisposed)return;
  const setMap = (entry, canvas, srgb = true) => {
    if (!T || !canvas) return null;
    const t = canvasTex(canvas, srgb, true);
    const old = entry.mat.map;
    entry.mat.map = t;
    if(entry.mat.isMeshStandardMaterial) entry.mat.emissiveMap = t;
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
      if(entry.mat.isMeshStandardMaterial) entry.mat.emissiveMap = bwTex;
      entry.mat.needsUpdate = true;
      if (oldBW) oldBW.dispose?.();
      if (oldColor && oldColor !== oldBW) oldColor.dispose?.();
    })());
  }

  // 页面档案：子档案带照片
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
      if(entry.mat.isMeshStandardMaterial) entry.mat.emissiveMap = t;
      entry.mat.needsUpdate = true;
      if (old) old.dispose?.();
    })());
  }

  // 海报
  for (const entry of posts.filter(p=>p.kind!=='persona')) {
    const prepared=media.entries.get(entry.item.id);
    if(!prepared)continue;
    const item={...prepared.item,ratio:entry.item.ratio,alignBottom:entry.item.alignBottom};
    const isText=item.kind==='type'||item.kind==='essay';
    entry.mat.userData.archiveText=isText;
    entry.mat.color.set(isText?(isDark.value?0xffffff:0x171717):0xffffff);
    setMap(entry,makeMemoryCanvas(item,prepared.img,prepared.extra));
    entry.item=item;
    const slotIndex=boardItems.value.findIndex(p=>p.id===item.id);
    if(slotIndex>=0)boardItems.value[slotIndex]=item;
  }

  // 身份
  jobs.push((async () => {
    const idImg = media.identity;
    if (idImg && identityMesh) {
      const c = makeIdentityCanvas(idImg,identityMesh.geometry.parameters.height/identityMesh.geometry.parameters.width);
      const t = canvasTex(c, true, true);
      identityMesh.material.map?.dispose();
      identityMesh.material.map = t;
      if(identityMesh.material.isMeshStandardMaterial) identityMesh.material.emissiveMap = t;
      identityMesh.material.needsUpdate = true;
    }
  })());

  // 字体就绪后生成一次白色字形，颜色由材质控制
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
  renderer.setClearColor(scene?.background ?? themeOf().bg, 1);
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
    const environment=new RoomEnvironment();
    const rt=pmrem.fromScene(environment,.04);environment.dispose();
    environmentTarget?.dispose();environmentTarget=rt;
    scene.environment=rt.texture;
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
  return { ambient: dark?.27:.47, moon: .39, spot: dark?7:3.5, env: .26 };
}
function lightValues() {
  return lightsDim ? dimLightValues() : brightLightValues();
}

let exposure = Number(isDark.value);
let fadeStart = exposure;
let fadeTarget = exposure;
let fadeTime = 0;

function setExposure(t) {
  exposure = t;
  // The actual displayed exposure drives the matte frame and both shadow layers.
  rootEl.value?.style.setProperty('--archive-day', String(1 - t));
  // The same texture stays resident on the GPU in both lighting conditions.
  const paper = lerp(1, .006, t);
  boardMesh?.material.color.setScalar(paper);
  backdropMesh?.material.color.setScalar(paper);
  scene.background?.setScalar(1 - t);
  const ink = lerp(.009, .91, t);
  for(const e of posts)if(e.mat.userData.archiveText)e.mat.color.setScalar(ink);
  for (const { mesh } of scatterPapers) mesh.material.color.setScalar(ink);
  for (const m of pinMats) m.color?.setScalar(lerp(1, .0034, t));
  for (const m of ropeMats) {
    m.color.setScalar(lerp(.008, .807, t));
    if (m.emissive?.getHex() === 0xffffff) m.emissiveIntensity = lerp(.003, .46, t);
  }
  const ringTone = lerp(.0056, 1, t);
  identityPinRing?.material?.color.setScalar(ringTone);
  hubPinRing?.material?.color.setScalar(ringTone);
  for (const ring of parentPinRings.values()) ring.material?.color.setScalar(ringTone);
  if (!lightsDim && !introRunning) {
    ambientLight.intensity = lerp(.55, .23, t);
    moonLight.intensity = lerp(.65, .48, t);
    spotLight.intensity = lerp(1.4, 6, t);
    scene.environmentIntensity = lerp(.42, .32, t);
  }
}

function applyThemeColors() {
  if (!T || !scene) return;
  fadeTime = 0;
  fadeTarget = Number(isDark.value);
  setExposure(fadeTarget);
  const lv = lightValues();
  if (ambientLight) ambientLight.intensity = lv.ambient;
  if (moonLight) moonLight.intensity = lv.moon;
  if (spotLight) spotLight.intensity = lv.spot;
  scene.environmentIntensity = lv.env;
}
let lastBoardBuffer=null;
function resize() {
  if(!renderer||!stageEl.value||boardContextLost)return;
  const parent=stageEl.value;
  const w=Math.max(1,parent.clientWidth),h=Math.max(1,parent.clientHeight);
  const base=Math.max(1.5,window.devicePixelRatio||1);
  const scale=Math.min(innerWidth*.9/w,innerHeight*.8/h);
  const ratio=Math.min(3.5,Math.max(1,scale)*base);
  const changed=!lastBoardBuffer||lastBoardBuffer.w!==w||lastBoardBuffer.h!==h||Math.abs(lastBoardBuffer.ratio-ratio)>.005;
  if(changed){
    // setPixelRatio + setSize used to clear the drawing buffer twice. One
    // allocation plus synchronous rendering in this same callback prevents
    // a blank frame at the close-up/room handoff.
    renderer.setDrawingBufferSize(w,h,ratio);
    lastBoardBuffer={w,h,ratio};
  }
  camera.aspect=w/h;
  updateLens();
  if(changed&&ready.value&&running){
    rig.position.set(boardPan.x+shake.x+memoryParallax.x,boardPan.y+shake.y+memoryParallax.y,0);
    camera.updateMatrixWorld();render();
  }
}

function computeView() {
  const h = 2 * Math.tan((FOV * Math.PI) / 360) * camera.position.z;
  viewSize = { h: h / camera.zoom, w: h * camera.aspect / camera.zoom };
}

function computeLimits() {
  const box = inMenuZone && menuZoneBox ? menuZoneBox : boardBox;
  if (!box) return;
  // Bound the visible rectangle, including the four question strips.
  const axis = (lo, hi, span) => {
    const center = (lo + hi) / 2;
    const radius = Math.max(0, ((hi - lo) * (inMenuZone ? 1.06 : 1.19) - span) / 2);
    return [center - radius, center + radius];
  };
  const [left, right] = axis(box.min.x, box.max.x, viewSize.w);
  const [bottom, top] = axis(box.min.y, box.max.y, viewSize.h);
  dragLimits = { min: { x: left, y: bottom }, max: { x: right, y: top } };
}
function damp(pos, sign, min, max) {
  if (DRAG.edgeMargin <= 0 || sign === 0) return 1;
  const d = sign > 0 ? max - pos : pos - min;
  return clamp(d / DRAG.edgeMargin, 0, 1);
}

// ── 主循环 ─────────────────────────────────────────────────────────────────
function update(dt) {
  if (!renderer) return;
  if (fadeTime) {
    const p = clamp((performance.now() - fadeTime) / 1500, 0, 1);
    const eased = p * p * (3 - 2 * p);
    setExposure(lerp(fadeStart, fadeTarget, eased));
    if (p === 1) fadeTime = 0;
  }
  if (lightsDim && !introRunning) {
    beam = 0;
    ambientLight.intensity = lerp(lerp(.92, .51, exposure), .24, beam);
    moonLight.intensity = lerp(.72, .21, beam);
    spotLight.intensity = lerp(.9, lerp(5.6, 9, exposure), beam);
    spotLight.angle = Math.atan(Math.min(viewSize.w, viewSize.h) * .52 / 6);
    scene.environmentIntensity = lerp(.35, .17, beam);
  }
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
  if (!introCam && !cineCam && !boardClosing && !boardTraveling && !workspaceActive.value) {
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

  const drift=interactive&&hovering&&!cineCam&&!dragActive&&!pointerDown&&!REDUCED&&!boardTraveling&&!workspaceActive.value;
  const pBlend=1-Math.exp(-6*dt);
  if(!boardClosing&&!boardTraveling&&!workspaceActive.value){
    memoryParallax.x=lerp(memoryParallax.x,drift?ptr.x*viewSize.w*.016:0,pBlend);
    memoryParallax.y=lerp(memoryParallax.y,drift?ptr.y*viewSize.h*.018:0,pBlend);
  }
  rig.position.set(boardPan.x+shake.x+memoryParallax.x,boardPan.y+shake.y+memoryParallax.y,0);
  camera.updateMatrixWorld();


  // 聚光灯跟随镜头中心；入场结束后改为跟随鼠标
  if (spotLight?.visible && spotTarget) {
    const k = 1 - Math.exp(-24 * dt);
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

  if (interactive && pointerDirty && !dragActive && !pointerDown && !boardTraveling && !workspaceActive.value) {
    pointerDirty = false;
    updateHover(pick());
  }
}

function tick(time,deltaMs) {
  if (!running || (brandVisible.value && !brandEntered.value)) return;
  const dt=Math.min(50,Math.max(1,deltaMs||16))/1000;
  update(dt);
  // The shared GSAP ticker runs the camera timeline before this renderer.
  render();
}

function render() {
  if (!renderer || !camera) return;
  renderer.setRenderTarget(null);
  renderer.setClearColor(scene?.background ?? themeOf().bg, 1);
  renderer.clear();
  renderer.render(scene, camera);
}

function startLoop() {
  if (raf) return;
  running=true;raf=1;gsap.ticker.add(tick);
}
function stopLoop() {
  running=false;gsap.ticker.remove(tick);raf=0;
}

// ── 指针 / 拖拽 / 命中 ─────────────────────────────────────────────────────
function updateNdc(e) {
  lastPointer = { clientX: e.clientX, clientY: e.clientY };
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
    identityMesh,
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
    if (h.object === identityMesh) return { type: 'identity' };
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
  if (!entry?.mat?.isMeshStandardMaterial) return;
  gsap.to(entry.mat, { emissiveIntensity: v, duration: dur, ease: 'power2.out', overwrite: 'auto' });
}

function setClueColor(entry, on) {
  if (!entry || entry.kind !== 'clue' || !entry.mapColor) return;
  const next = on ? entry.mapColor : entry.mapBW;
  if (!next || entry.mat.map === next) return;
  entry.mat.map = next;
  if(entry.mat.isMeshStandardMaterial) entry.mat.emissiveMap = next;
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
    // Match handleTap: any point on the resting board opens it; once
    // focused, only linked fragments (or the empty area to return) respond.
    const actionable = hovering && interactive && !boardClosing && !pointerDown && !fragmentFlight
      && (!focused.value ? lens.closeUp <= .001
        : lens.closeUp >= .999 && (!hit || hit.type === 'identity'
          || (hit.type === 'poster' && !!hit.entry.item.to)));
    canvasEl.value.style.cursor = actionable ? 'pointer' : 'grab';
    setBlockCursorHot(canvasEl.value, actionable);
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
  if(boardClosing || boardTraveling || workspaceActive.value)return;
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
  if(boardTraveling||workspaceActive.value)return;
  hovering=true;
  if (touchPoints.has(e.pointerId) && touchPoints.size === 2) {
    const other = [...touchPoints].find(([id]) => id !== e.pointerId)[1];
    const prev = touchPoints.get(e.pointerId);
    const distance = (x,y) => Math.max(1, Math.hypot(x-other.x,y-other.y));
    zoomBoard(distance(e.clientX,e.clientY) / distance(prev.x,prev.y), {
      clientX: (e.clientX+other.x)/2, clientY: (e.clientY+other.y)/2,
    });
    touchPoints.set(e.pointerId, { x: e.clientX, y: e.clientY });
    return;
  }
  updateNdc(e);
  pointerDirty = true;
  lightHold = false;
  touchLight = e.pointerType === 'touch';
  if (suppressTap) return;
  if (!pointerDown) return;
  const total = Math.hypot(e.clientX - pointerDown.x, e.clientY - pointerDown.y);
  if (!dragActive && total > 7) {
    dragActive = true;
    clearTimeout(longPressTimer);
    if (longPressActive) {
      longPressActive = false;
      setFastForward(false);
    }
    document.body.classList.add('is-dragging');
  }
  if (!dragActive) return;
  const dx = (e.clientX - lastClient.x) / Math.max(1, canvasEl.value.getBoundingClientRect().width);
  const dy = (e.clientY - lastClient.y) / Math.max(1, canvasEl.value.getBoundingClientRect().height);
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
  if (wasDrag || wasLongPress || e.type === 'pointercancel') return;
  updateNdc(e);
  handleTap();
}

function onPointerLeave() {
  hovering = false;
  lastPointer = null;
  clearTimeout(longPressTimer);
  if (longPressActive) {
    longPressActive = false;
    setFastForward(false);
  }
  if (pointerDown) return;
  lightHold = true;
  updateHover(null);
}

let fragmentFlight=null;
function projectedCardRect(mesh){
  const r=canvasEl.value.getBoundingClientRect(),w=mesh.geometry.parameters.width,h=mesh.geometry.parameters.height;
  mesh.updateWorldMatrix(true,false);camera.updateMatrixWorld();
  const corners=[[-w/2,-h/2],[w/2,-h/2],[w/2,h/2],[-w/2,h/2]].map(([x,y])=>mesh.localToWorld(new T.Vector3(x,y,0)).project(camera));
  const xs=corners.map(p=>r.left+(p.x+1)*r.width/2),ys=corners.map(p=>r.top+(1-p.y)*r.height/2);
  return {x:Math.min(...xs),y:Math.min(...ys),width:Math.max(...xs)-Math.min(...xs),height:Math.max(...ys)-Math.min(...ys)};
}
function resetMemoryView(){
  fragmentFlight=null;cineCam=false;interactive=true;boardClosing=false;boardTraveling=false;focused.value=false;magnification=1;lens.closeUp=0;
  surfaces.value?.travel(0);boardPan.x=identityMesh?.position.x||0;boardPan.y=identityMesh?.position.y||0;
  lightFocusOn=false;lightHold=true;velocity.x=velocity.y=0;updateLens();
}
function openMemoryFragment(mesh,to){
  if(!mesh||!to||!interactive||fragmentFlight)return;
  audio.paperClick();updateHover(null);
  if(!/^https?:/i.test(to)){
    for(const record of router.resolve(to).matched){
      const load=record.components?.default;
      if(typeof load==='function'&&!load.render&&!load.setup){try{Promise.resolve(load()).catch(()=>{});}catch{}}
    }
  }
  if(!focused.value)focusBoard(true);
  interactive=false;cineCam=true;velocity.x=velocity.y=0;
  const target=mesh.getWorldPosition(new T.Vector3()),zoom={value:magnification};
  focusLightAt(target.x,target.y);
  fragmentFlight=gsap.timeline({onComplete:()=>{
    const rect=projectedCardRect(mesh);
    if(/^https?:/i.test(to)){window.location.assign(to);return;}
    prepareSharedGeometry(rect);
    router.push(to).finally(()=>resetMemoryView());
  }});
  trackCine(fragmentFlight);
  fragmentFlight.to(boardPan,{x:target.x,y:target.y,duration:REDUCED?0:.78,ease:'power3.inOut'},0)
    .to(zoom,{value:Math.min(3.2,Math.max(magnification,2.2)),duration:REDUCED?0:.78,ease:'power3.inOut',
      onUpdate:()=>{magnification=zoom.value;updateLens();}},0);
}
function handleTap(){
  if(!interactive||boardClosing||fragmentFlight)return;
  // The room's first click opens the archive itself, regardless of which
  // fragment was hit. Navigation is available only once the close-up settles.
  if(!focused.value){if(lens.closeUp>.001)return;focusBoard(true);audio.boardClick();return;}
  if(lens.closeUp<.999)return;
  const hit=pick();
  if(!hit){exitArchive();return;}
  if(hit.type==='identity'){openMemoryFragment(identityMesh,'/individuation');return;}
  if(hit.type==='poster'&&hit.entry.item.to){openMemoryFragment(hit.entry.mesh,hit.entry.item.to);}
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
    if (e.mat.isMeshStandardMaterial) e.mat.emissiveIntensity = 0;
  }
  for (const e of papers) {
    e.mesh.visible = false;
    e.mat.opacity = 0;
    if (e.mat.isMeshStandardMaterial) e.mat.emissiveIntensity = 0;
  }
  for (const e of pageFiles) {
    e.mesh.visible = false;
    e.mat.opacity = 0;
    if (e.mat.isMeshStandardMaterial) e.mat.emissiveIntensity = 0;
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
  if (identityPinRing) identityPinRing.material.opacity = 0.16;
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
    if (e.mat.isMeshStandardMaterial) e.mat.emissiveIntensity = 0;
  }
  for (const e of papers) {
    e.mesh.visible = true;
    e.mat.opacity = 1;
    if (e.mat.isMeshStandardMaterial) e.mat.emissiveIntensity = 0;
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
      lightHold = !hovering;
      computeLimits();
      boardPan.x = clamp(boardPan.x, dragLimits.min.x, dragLimits.max.x);
      boardPan.y = clamp(boardPan.y, dragLimits.min.y, dragLimits.max.y);
    },
  });
  trackCine(tl);

  tl.timeScale(1.85);
  tl.to(boardPan, { x: pin.x, y: pin.y, duration: .55, ease: 'power2.inOut' }, 0);

  // 2. 树干更长：镜头跟着绳头一路缓缓上升
  tl.call(() => { menuStem.mesh.visible = true; }, null, .55);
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
  }, .55);

  // 3. 绳头抵达树干顶端，打下一枚锚钉
  tl.call(() => {
    if (!hubPin) return;
    hubPin.visible = true;
    hubPin.scale.setScalar(0.001);
    gsap.to(hubPin.scale, { x: 2, y: 2, z: 2, duration: 0.45, ease: 'back.out(2)' });
    audio.paperClick();
    focusLightAt(menuHubPos.x, menuHubPos.y);
  }, null, 3.6);

  // 停在分叉图钉，沿线拖动探索。
  pageParents.forEach((entry, i) => {
    const at = 3.8 + i * 0.1;
    revealCardOn(tl, entry, at, 0.4);
    revealPinOn(tl, entry.node, at + 0.05);
  });
  menuBranches.forEach((b, i) => {
    const at = 4.05 + i * 0.1;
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
      lightHold = !hovering;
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
      lightHold = !hovering;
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

  const revealOrder=[...posts].sort((a,b)=>a.basePos.distanceTo(identityMesh.position)-b.basePos.distanceTo(identityMesh.position));
  revealOrder.forEach((entry,index)=>{
    const at=.16+index*.075;
    revealCardOn(tl,entry,at,.50);
    revealPinOn(tl,'poster-'+entry.node,at+.15);
  });

  for(const [i,entry] of scatterPapers.entries()) tl.to(entry.mesh.material,{opacity:.92,duration:.4,ease:'sine.out'},.65+i*.035);

  const dimv = dimLightValues();
  const dimAt = 0.38;
  const dimDur = 1.15;
  tl.to(ambientLight, { intensity: dimv.ambient, duration: dimDur, ease: 'sine.inOut' }, dimAt);
  tl.to(moonLight, { intensity: dimv.moon, duration: dimDur, ease: 'sine.inOut' }, dimAt);
  tl.to(spotLight, { intensity: dimv.spot, duration: dimDur, ease: 'sine.inOut' }, dimAt);
  tl.to(scene, { environmentIntensity: dimv.env, duration: dimDur, ease: 'sine.inOut' }, dimAt);
  tl.call(() => { lightsDim = true; }, null, dimAt + dimDur);

  tl.call(() => audio.whoosh(), null, 0.55);
  tl.timeScale(1.15);
}

function tryPlayIntro() {
  if (!ready.value) { pendingIntro = true; return; }
  if (introReady.value) playIntro();
}
watch(introReady, (v) => { if (v) tryPlayIntro(); }, { immediate: true });
watch(isDark, (dark) => {
  if (!T || !scene || !boardMesh) return;
  if (REDUCED || !running) {
    applyThemeColors();
    return;
  }
  // Reverse from the displayed shade if the lamp is clicked mid-fade.
  fadeStart = exposure;
  fadeTarget = Number(dark);
  fadeTime = performance.now();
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
  if(!homeActive||e.key!=='Escape'||document.documentElement.classList.contains('nav-curtain-open'))return;
  if(workspaceActive.value){e.preventDefault();e.stopPropagation();closeWorkspace();return;}
  if(!focused.value&&!fragmentFlight&&!poiItem.value)return;
  e.preventDefault();e.stopPropagation();
  if(fragmentFlight){fragmentFlight.kill();resetMemoryView();return;}
  if(poiItem.value){closePoi();return;}
  exitArchive();
}

async function boot() {
  if (T) return;
  const pendingMedia=prepareMemoryMedia();
  // Attach a rejection handler immediately while the renderer initializes.
  pendingMedia.catch(()=>{});
  T = await import('three');
  tex = await loadStyleTextures();
  if(boardDisposed)return;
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
  resize();
  setIntroState();
  const media=await pendingMedia;
  if(boardDisposed)return;
  await patchContent(media);
  if(boardDisposed)return;
  // Upload final textures even if the entrance animation has hidden the tiles.
  for(const mesh of [identityMesh,...posts.map(p=>p.mesh),...scatterPapers.map(p=>p.mesh)]){
    if(mesh?.material?.map)renderer.initTexture(mesh.material.map);
  }
  // The first exposed frame already has its decoded textures.
  // Keep the existing card reveal, but never expose a loading placeholder.
  resize();
  applyThemeColors();
  render();
  ready.value = true;
  if(homeActive)startLoop();
  if (pendingIntro || introReady.value) { pendingIntro = false; playIntro(); }
  if (new URLSearchParams(window.location.search).has('debug')) {
    const screenPoint = (v) => {
      const rect = canvasEl.value.getBoundingClientRect();
      return {
        x: Math.round(rect.left + (v.x * .5 + .5) * rect.width),
        y: Math.round(rect.top + (.5 - v.y * .5) * rect.height),
      };
    };
    window.__cb3debug = {
      state: () => ({
        pan: { x: +boardPan.x.toFixed(3), y: +boardPan.y.toFixed(3), z: 0 },
        zoom: camera.zoom,
        questions:scatterPapers.map(e=>({text:e.question,opacity:e.mesh.material.opacity,...screenPoint(e.mesh.position.clone().project(camera))})),
        tiles: posts.map(e=>({id:e.node,title:e.item.title,kind:e.item.kind,to:e.item.to,image:e.item.image,images:e.item.images,grid:e.item.grid,visible:e.mesh.visible,opacity:e.mat.opacity,material:e.mat.type,texture:!!e.mat.map})),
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
        return screenPoint(v);
      },
      setPan: (x, y) => {
        boardPan.x = x;
        boardPan.y = y;
        computeLimits();
        boardPan.x = clamp(boardPan.x, dragLimits.min.x, dragLimits.max.x);
        boardPan.y = clamp(boardPan.y, dragLimits.min.y, dragLimits.max.y);
      },
      memories: () => posts.filter(e=>e.item.to).map(e=>({node:e.node,to:e.item.to,...screenPoint(e.mesh.getWorldPosition(new T.Vector3()).project(camera))})),
      files: () => pageFiles.map((e) => {
        const p = e.mesh.getWorldPosition(new T.Vector3()).project(camera);
        return {
          node: e.node,
          ...screenPoint(p),
        };
      }),
    };
  }
}

function bindBoardCanvas(cv){
  if(!cv)return;
  cv.addEventListener('pointerdown',onPointerDown);
  cv.addEventListener('pointermove',onPointerMove);
  cv.addEventListener('pointerup',onPointerUp);
  cv.addEventListener('pointercancel',onPointerUp);
  cv.addEventListener('pointerleave',onPointerLeave);
  cv.addEventListener('webglcontextlost',boardLost);
  cv.addEventListener('webglcontextrestored',boardRestored);
}
function unbindBoardCanvas(cv){
  if(!cv)return;
  cv.removeEventListener('pointerdown',onPointerDown);
  cv.removeEventListener('pointermove',onPointerMove);
  cv.removeEventListener('pointerup',onPointerUp);
  cv.removeEventListener('pointercancel',onPointerUp);
  cv.removeEventListener('pointerleave',onPointerLeave);
  cv.removeEventListener('webglcontextlost',boardLost);
  cv.removeEventListener('webglcontextrestored',boardRestored);
}
function boardLost(event){
  event.preventDefault();boardContextLost=true;stopLoop();
  if(homeActive)requestBoardRecovery();
}
function boardRestored(){
  boardContextLost=false;clearTimeout(restoreTimer);
  // Three's own restored handler must reinitialize its GL internals first.
  requestAnimationFrame(async()=>{
    if(!homeActive||boardContextLost||boardRecovering)return;
    lastBoardBuffer=null;await initEnvironment();
    if(homeActive&&!boardContextLost){failed.value=false;resize();startLoop();render();}
  });
}
function requestBoardRecovery(){
  if(!ready.value||!homeActive||boardRecovering||!scene||!camera)return;
  clearTimeout(restoreTimer);
  if(renderer&&!boardContextLost&&!renderer.getContext()?.isContextLost()){
    failed.value=false;startLoop();return;
  }
  try{renderer?.forceContextRestore();}catch{}
  restoreTimer=setTimeout(async()=>{
    if(!homeActive||(!boardContextLost&&renderer)||boardRecovering)return;
    boardRecovering=true;
    try{
      unbindBoardCanvas(canvasEl.value);renderer?.dispose();renderer=null;lastBoardBuffer=null;
      canvasEpoch.value++;await nextTick();
      if(!homeActive){boardRecovering=false;return;}
      bindBoardCanvas(canvasEl.value);initRenderer();boardContextLost=false;
      await initEnvironment();failed.value=false;resize();startLoop();render();
    }catch(error){console.warn('Archive context recovery failed',error);failed.value=true;}
    finally{boardRecovering=false;}
  },700);
}
function onResize() {
  if (!renderer) return;
  resize();
}

onMounted(() => {
  rootEl.value.style.setProperty('--film-grain', `url(${makeGrainTile()})`);
  homeActive = true;
  document.documentElement.classList.add('home-board');
  window.addEventListener('keydown', onKey, true);
  // 品牌遮罩的 ENTER 不在画布上；在 document 上补一次解锁，
  // 这样入场音效不会因为没有首次手势而被静音。
  const unlockAudio = () => {
    audio.unlock();
    window.removeEventListener('pointerdown', unlockAudio);
    window.removeEventListener('keydown', unlockAudio);
  };
  window.addEventListener('pointerdown', unlockAudio, { once: true });
  window.addEventListener('keydown', unlockAudio, { once: true });
  bindBoardCanvas(canvasEl.value);
  resizeObs = new ResizeObserver(onResize);
  if (stageEl.value) resizeObs.observe(stageEl.value);
  window.addEventListener('resize', onResize);
  const vis = () => { if (document.hidden) stopLoop(); else if(homeActive)requestBoardRecovery(); };
  document.addEventListener('visibilitychange', vis);
  onUnmountedCleanup.push(() => document.removeEventListener('visibilitychange', vis));
  boot().catch((err) => { if(!boardDisposed){console.error('[ClueBoard3D] boot failed', err); failed.value = true;} });
});

onActivated(() => {
  homeActive = true;
  document.documentElement.classList.add('home-board');
  if(ready.value&&T){if(boardContextLost||!renderer||renderer.getContext()?.isContextLost())requestBoardRecovery();else if(!raf){resize();render();startLoop();}}
});

onDeactivated(() => {
  if(workspaceActive.value) resetWorkspace();
  homeActive = false;
  document.documentElement.classList.remove('home-board');
  clearTimeout(restoreTimer);stopLoop();
  clearBlockCursorHot();
  document.body.classList.remove('is-dragging');
});

const onUnmountedCleanup = [];
onBeforeUnmount(() => {
  boardDisposed=true;
  gsap.killTweensOf(lens);
  gsap.killTweensOf(workspaceLens);
  homeActive = false;
  document.documentElement.classList.remove('home-board');
  stopLoop();
  window.removeEventListener('keydown', onKey, true);
  window.removeEventListener('resize', onResize);
  resizeObs?.disconnect();
  for (const f of onUnmountedCleanup) f();
  clearTimeout(restoreTimer);unbindBoardCanvas(canvasEl.value);environmentTarget?.dispose();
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
      'is-ready': ready && introReady,
      'is-focused': focused,
      'is-workstation': workspaceActive,
      'is-failed': failed,
      'is-poi': !!poiItem,
      'is-dark': isDark,
      'is-light': !isDark,
    }"
  >
    <RoomSurfaces ref="surfaces" />
    <DeskRoom :inert="focused" :workspace-active="workspaceActive" :workspace-ready="workspaceReady" @open-workspace="openWorkspace" @close-workspace="closeWorkspace" />
    <button v-if="focused" type="button" class="board-exit-layer" tabindex="-1" aria-label="Return to room" @click.stop="exitArchive" />
    <div class="wall-frame" :inert="workspaceActive || !ready || !introReady">
      <div class="archive-frame-trim" aria-hidden="true" />
      <div ref="stageEl" class="cb3-stage">
        <canvas :key="canvasEpoch" ref="canvasEl" class="cb3-canvas" @wheel.prevent="onWheel" @pointerenter="hovering = true" tabindex="0" aria-label="Interactive archive. Enter to zoom, Escape to return." @keydown.enter.prevent="focusBoard(!focused)" />
        <div class="cb3-grain" aria-hidden="true"></div>
      </div>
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
    <nav class="cb3-sr" aria-label="Fragments of a Life">
      <RouterLink to="/individuation">Vincent's portrait and identity</RouterLink>
      <template v-for="item in boardItems" :key="item.id">
        <a v-if="item.to?.startsWith('https://')" :href="item.to">{{ item.title }}</a>
        <RouterLink v-else-if="item.to" :to="item.to">{{ item.title }}</RouterLink>
      </template>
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
  --room-fade:1.5s cubic-bezier(.45,0,.25,1);
  --c-black: var(--site-dark-bg);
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
  /* The daylight surface itself fades over this constant dark ground. */
  background: var(--site-dark-bg);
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

/* A single matte frame, flush-mounted on the wall. Its thickness and
   ambient contact shadow provide depth; no ornamental lines or textures. */
.board-exit-layer{
  position:fixed;inset:0;z-index:2;width:100%;height:100%;
  border:0;padding:0;background:transparent;cursor:inherit;touch-action:manipulation;
}
.is-workstation .cb3-stage { pointer-events:none; }
.cb3 :deep(.room .wall),.cb3 :deep(.room .props){will-change:transform;backface-visibility:hidden}
.wall-frame {
  position:fixed;inset:0;z-index:3;pointer-events:none;transform:var(--wall-view);will-change:transform;backface-visibility:hidden;
  --board-top:8%;--board-side:max(23%,50vw - 39svh);--board-bottom:52%;
  --frame-depth:clamp(5px,.65vw,11px);
  opacity:0;visibility:hidden;
}
.cb3.is-ready .wall-frame {opacity:1;visibility:visible;transition:opacity .54s ease;}
@media(prefers-reduced-motion:reduce){.cb3.is-ready .wall-frame{transition:none;}}
.archive-frame-trim {
  position:absolute;
  inset:calc(var(--board-top) - var(--frame-depth)) calc(var(--board-side) - var(--frame-depth)) calc(var(--board-bottom) - var(--frame-depth));
  border-radius:0;
  background:#252525;
  isolation:isolate;
  --frame-light:var(--archive-day,0);
}
.is-light .archive-frame-trim { --frame-light:var(--archive-day,1); }
/* Keep both shadow silhouettes resident. Fade only their opacity from the
   same exposure used by the archive canvas, including interrupted fades. */
.archive-frame-trim::before,.archive-frame-trim::after {
  content:'';position:absolute;inset:0;pointer-events:none;
}
.archive-frame-trim::before {
  opacity:calc(1 - var(--frame-light));
  box-shadow:0 2px 2px #0009,0 5px 6px #0007,3px 12px 20px #0006,
    inset 0 1px 0 #ffffff12,inset 0 -2px 1px #0004;
}
.archive-frame-trim::after {
  opacity:var(--frame-light);background:#d1d1d1;
  box-shadow:0 2px 2px #0003,0 5px 6px #0002,3px 12px 20px #0002,
    inset 0 1px 0 #ffffff50,inset 0 -2px 1px #0002;
}
.cb3-stage {
  position:absolute;pointer-events:auto;
  inset:var(--board-top) var(--board-side) var(--board-bottom);
  z-index:1;overflow:hidden;background:#28231e;border-radius:0;
  filter:grayscale(1);
}
.cb3-stage::before {
  content:'';position:absolute;inset:0;z-index:2;pointer-events:none;
  box-shadow:inset 1px 2px 5px rgb(0 0 0 / calc(.44 - .19 * var(--archive-day,0)));
}
@media(max-aspect-ratio:1/1){.wall-frame{--board-top:12%;--board-side:14%;--board-bottom:55%;}}
@media(max-height:550px){.wall-frame{--board-top:16%;}}
.cb3-stage:focus-within:has(:focus-visible) { outline: 2px solid currentColor; outline-offset: 8px; }
@media (prefers-reduced-motion: reduce) {
  .cb3-stage,.archive-frame-trim { transition: none; }
}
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
  opacity:calc(1 - .68 * var(--archive-day,0));
}
/* Match the board exposure; only the pre-WebGL fallback differs by theme. */
.is-light .cb3-stage::after { opacity:calc(1 - .68 * var(--archive-day,1)); }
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

