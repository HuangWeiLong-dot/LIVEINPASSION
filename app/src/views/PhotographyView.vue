<script setup>
// PHOTOGRAPHY —— 按 dianedesclaux.com 的逆向数据重建
// （_reference/reverse-engineering/dianedesclaux.com/README.md + source/formatted/）。
//
//   /photography           —— WebGL2 Worker 无限拼贴网格（README §四）：
//       · 布局：列数 3/5/7（640/1024 断点）、gutter = pitch×64/216、tile 宽高比 0.7616375206694393
//       · 拖拽/滚轮/惯性全在 worker 里算（lerp 0.075 / 触屏与滚轮 0.15 / 速度×14 / 上限 3 屏），
//         主线程只做命中测试与事件转发；自适应降采样（连续 3 帧快→0.75，连续 12 帧慢→1）
//       · 导航胶囊注册成 worker 的 lens 矩形 → 液态玻璃折射由 shader 画（README §三 B 管线）
//       · 悬停 150ms 预取展示图（压缩图，全站统一），再 150ms 预取相邻（README §四）
//       · 点图 → CoverFlight 1100ms --ease-glide + 280ms linear 交接（README §五 1)）
//       · WebGL 不可用 → 回退到同参数的 DOM 目录（保留 .ph-card__hit 供验收脚本与 SEO）
//   /photography/:person/:photo? —— 详情页空间网格（README §五 2)，D-oWXX9Y.js 常量原样）：
//       · 当前格 + 首页拼贴中实际上下左右邻图，五层 translate3d 连续平移
//       · 触摸：10px 锁轴（St）；越界橡皮筋 Ne(e,t,0.55)；100ms 速度窗（Pe）；
//         松手按 be=0.998 外推，|l|>0.5 且同向才提交；临界阻尼弹簧回位（Mt=0.45s）
//       · 键盘/边缘热区：900ms 五次方缓动（bt / Be(x)=1-(1-x)^5）
//       · 落定 400ms 后预取第二圈（Pt：±2 列、±1 行及其对角）
import { computed, nextTick, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, watch } from 'vue';
import { onBeforeRouteLeave, useRoute, useRouter } from 'vue-router';
import albumContent from '../data/content/albums.json';
import PhotographyMap from '../components/PhotographyMap.vue';
import { buildPhotoPattern } from '../data/photoPattern.js';
import { photoDate, photoName, uploadDate } from '../data/photoUtils.js';
import { useLightbox } from '../composables/useLightbox.js';
import { skipNextPageTransition, registerPageAnchor, sharedFlight } from '../composables/usePageTransition.js';
import { clearBlockCursorHot, setBlockCursorHot } from '../composables/useBlockCursor.js';
import { useBrandOverlay } from '../composables/useBrandOverlay.js';
import {
  animateCoverFlightTo,
  beginCoverFlight,
  decodeCoverFlight,
  getCoverFlightMeta,
  getCoverFlightMode,
  getCoverFlightRect,
  getCoverFlightSlug,
  handOverCoverFlight,
  hideCoverFlight,
  isCoverFlightActive,
} from '../composables/useCoverFlight.js';

// ── 参考站常量 ──────────────────────────────────────────────────────────
const FLIGHT_S = 1.1;              // cb(): fl = 1100ms
const FLIGHT_EASE = 'power4.out';  // ≈ --ease-glide cubic-bezier(0.22, 1, 0.36, 1)
const HANDOVER_MS = 280;           // dl：handOver 线性淡出
// worker 主线程侧只用到速度乘数与窗口（其余常量在 grid.worker.js）
const THROW_MUL = 14;              // w
const HOVER_PREFETCH = 150;        // xs
// 详情页（D-oWXX9Y.js）
const BT = 900;                    // bt：程序化平移时长
const PT_DEFER = 400;              // Pt：落定后延迟预取
const ST = 10;                     // St：锁轴阈值 px
const MOMENTUM = 0.998;            // be：动量外推衰减
const VEL_WINDOW = 100;            // Pe：速度采样窗口 ms
const MT = 0.45;                   // Mt：弹簧特征周期 s
const RUBBER = 0.55;               // Ne 的阻尼系数
const QUINTIC = (x) => 1 - (1 - x) ** 5; // Be()

// hidden：暗房页直接复用这套视图（同一个拼贴、同一套手势），只是整面加模糊。
// albumsSource：暗房照片来自运行时接口，不是构建期快照。
const props = defineProps({
  hidden: { type: Boolean, default: false },
  albumsSource: { type: Array, default: null },
});

const route = useRoute();
const router = useRouter();
const { open: openLightbox, isOpen: lightboxOpen } = useLightbox();
const { uiReady } = useBrandOverlay();

// 暗房包裹层负责 body 的 ph-immersive；这里别抢，否则 keep-alive 卸载顺序会把它摘掉。
function setImmersive(on) {
  if (props.hidden) return;
  // 摄影页 → 暗房：暗房包裹层自己会挂这个类，别在 deactivate 时又摘掉。
  if (!on && String(route.name || '').startsWith('photography-undeveloped')) return;
  document.body.classList.toggle('ph-immersive', on);
}

function reducedMotion() {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}
const mod = (a, n) => (a % n + n) % n;

// All photographers share a single collage and camera.
const albums = computed(() => {
  if (props.albumsSource) return props.albumsSource;
  return (albumContent.albums || []).filter((a) => (
    a.kind === 'photography'
    && a.photos?.length
  ));
});

function albumPerson(album) {
  return album.person || String(album.r2Prefix || '').replace(/^photography\//, '');
}

function albumByPerson(person) {
  return albums.value.find((a) => albumPerson(a) === person) || null;
}

const activePerson = computed(() => String(route.params.person || ''));
const activeAlbum = computed(() => albumByPerson(activePerson.value));
const isDetail = computed(() => Boolean(activePerson.value));

// 照片清单按人名缓存（详情页的邻格可能属于任何册）
const photoCache = new Map();
function albumPhotos(album) {
  if (!album) return [];
  const person = albumPerson(album);
  if (!photoCache.has(person)) {
    photoCache.set(person, album.photos.map((p, i) => ({
      filename: p.filename,
      author: album.name || person,
      src: p.src,
      fullSrc: p.fullSrc,
      // 上传日期是权威值（改名也不会变）；旧快照没有 createdAt 时退回文件名里的日期
      date: uploadDate(p.createdAt) || photoDate(p.filename),
      name: photoName(p.filename),
      index: i,
      mono: p.mono === 1 || p.mono === true ? 1 : 0,
      locationCountry: p.locationCountry || '',
      locationCountryName: p.locationCountryName || '',
      locationState: p.locationState || '',
      locationStateName: p.locationStateName || '',
      locationCity: p.locationCity || '',
      locationDistrict: p.locationDistrict || '',
      locationDistrictName: p.locationDistrictName || '',
      locationLatitude: p.locationLatitude,
      locationLongitude: p.locationLongitude,
    })));
  }
  return photoCache.get(person);
}
const detailPhotos = computed(() => albumPhotos(activeAlbum.value));
const photoSizes = ref(new Map());
const stageSrcOverride = ref({ key: '', src: '' });
// Each selected image is backed by the exact Blob already decoded/uploaded
// in the worker. Keep the URL for the life of this view to avoid a second
// network/CORS path during flight, detail handover or map projection.
const retainedPhotoSources = new Map();
function retainPhotoSource(person, index, blob) {
  const key = `${person}::${index}`;
  if (blob && !retainedPhotoSources.has(key)) retainedPhotoSources.set(key, URL.createObjectURL(blob));
  return retainedPhotoSources.get(key) || '';
}
function retainedPhotoSource(person, index) {
  return retainedPhotoSources.get(`${person}::${index}`) || '';
}
function releasePhotoSources() {
  for (const url of retainedPhotoSources.values()) URL.revokeObjectURL(url);
  retainedPhotoSources.clear();
}
async function decodeSource(src) {
  if (!src) return null;
  const image = new Image();
  image.src = src;
  try { await image.decode(); } catch { return null; }
  return image.naturalWidth && image.naturalHeight ? image : null;
}
const stageViewport = ref({ width: window.innerWidth, height: window.innerHeight });

function photoSizeKey(person, index) {
  return `${person}::${index}`;
}

function rememberPhotoSize(person, index, size) {
  const width = Number(size?.naturalWidth ?? size?.width) || 0;
  const height = Number(size?.naturalHeight ?? size?.height) || 0;
  if (!width || !height) return;
  const key = photoSizeKey(person, index);
  // 同一张图会从压缩图升级到缩略图/原图；保留首次自然尺寸，避免升级时比例微抖。
  if (photoSizes.value.has(key)) return;
  const next = new Map(photoSizes.value);
  next.set(key, { width, height });
  photoSizes.value = next;
}

function photoSize(person, index) {
  return photoSizes.value.get(photoSizeKey(person, index));
}

function photoStyle(person, index) {
  const size = photoSize(person, index);
  if (!size) return {};
  const maxWidth = Math.min(stageViewport.value.width * 0.8, 1500);
  const maxHeight = stageViewport.value.height * 0.88;
  const scale = Math.min(maxWidth / size.width, maxHeight / size.height, 1);
  return { width: `${size.width * scale}px`, height: `${size.height * scale}px` };
}

function stageSrc(cell) {
  if (cell.cur && stageSrcOverride.value.key === cell.key) return stageSrcOverride.value.src;
  return cellSrc(cell.person, cell.index);
}

const activePhotoName = computed(() => String(route.params.photo || ''));
const routePhotoIndex = computed(() => {
  if (!activePhotoName.value || !activeAlbum.value) return null;
  const index = detailPhotos.value.findIndex((p) => p.name === activePhotoName.value);
  return index >= 0 ? index : null;
});

function photoRoute(person, index) {
  const params = { person };
  const name = (photoCache.get(person) || [])[index]?.name;
  if (name) params.photo = name;
  return { name: props.hidden ? 'photography-undeveloped-person' : 'photography-person', params };
}

const indexRouteName = computed(() => (
  props.hidden ? 'photography-undeveloped' : 'photography'
));

// DOM 回退拼贴（参考站 §3.4：WebGL2 不可用时是 absolute inset-0 overflow-auto 的
// 同款几何图块网格，无文字说明；隐藏时也留在 DOM 里供 SEO / 验收脚本点击）
const fallbackTiles = ref([]);

function buildFallbackTiles() {
  const tiles = [];
  for (const album of albums.value) {
    const person = albumPerson(album);
    albumPhotos(album).forEach((p, i) => tiles.push({
      src: p.src, person, index: i, name: album.name, photoName: p.name,
    }));
  }
  for (let i = tiles.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [tiles[i], tiles[j]] = [tiles[j], tiles[i]];
  }
  fallbackTiles.value = tiles.slice(0, 90);
}

// 索引网格与详情邻图共用的 pattern（buildPattern 在下面，函数声明会提升；
// 数据本身必须在这里先声明，immediate watch 会立刻用到）
let patternCols = 0;
let patternRows = 0;
let patternCells = [];
const patternEpoch = ref(0); // pattern 重建时 +1，让 cells / zones 跟着重算
// 深链直接进详情时索引网格还没起过：先记下这张照片，等 worker 建好后
// 第一条 focus 就把它放到视口中心（否则回到目录是"随机"一格）。
let pendingFocusSlug = '';

// 详情页的上下左右邻图来自同一份无限拼贴 pattern。深链直接进详情时索引页
// 根本没挂载过（gridMode=false），以前会退化成有限 DOM 列表，边缘方向直接
// 没有邻居 —— 表现就是"上下左右总有一个方向切不动"。所以 pattern 在 setup
// 阶段就建好，和索引网格/worker 共用同一份。
function ensurePattern() {
  if (!patternCells.length && albums.value.length) buildPattern();
}

watch(albums, (list) => {
  list.forEach(albumPhotos);
  buildFallbackTiles();
  ensurePattern();
}, { immediate: true });

function openTile(t, event) {
  hideSharedPhotoOnWall();
  if (returnLocked.value || atlasEntering || props.hidden) return;
  if (atlasActive.value) resetGridZoom();
  const img = event?.currentTarget?.querySelector?.('img') || null;
  let rect = null;
  if (img) {
    const r = img.getBoundingClientRect();
    if (r.width > 1 && r.height > 1) rect = { left: r.left, top: r.top, width: r.width, height: r.height };
  }
  openAlbumFlight(t.person, t.index, rect);
}

// ── 图片缓存：压缩图（约 1920px、200KB 级）是详情的唯一展示源 ─────────────
// 原图 fullSrc 单张 5MB+，而详情最大只显示到 1500 CSS px；压缩图的分辨率足够，
// 且和预取用的是同一个 URL —— 切图时不会再有"缩略图 → 原图"的二次替换闪屏。
// 预取只做一件事：提前解码并记住原始尺寸，滑入前照片的大小就已定好。
const preloading = new Set();

function preloadPhoto(person, i) {
  const p = (photoCache.get(person) || [])[i];
  if (!p?.src) return;
  const key = photoSizeKey(person, i);
  if (photoSizes.value.has(key) || preloading.has(key)) return;
  preloading.add(key);
  const img = new Image();
  // 和舞台上那张 <img> 一样走 no-cors：预取命中同一份缓存，切图时不再发第二次请求
  img.decoding = 'async';
  const settle = () => {
    preloading.delete(key);
    rememberPhotoSize(person, i, img);
  };
  img.onload = () => {
    (typeof img.decode === 'function' ? img.decode() : Promise.resolve()).then(settle, settle);
  };
  img.onerror = () => preloading.delete(key);
  img.src = retainedPhotoSource(person, i) || p.src;
}

function schedulePhotoWarm(person, index) {
  const warm = () => {
    if (!viewActive || person !== activePerson.value || index !== viewIndex.value) return;
    preloadPhoto(person, index);
    for (const direction of DIRECTIONS) {
      const next = spatialNeighbor(direction.axis, direction.delta);
      if (next) preloadPhoto(next.person, next.index);
    }
  };
  if (typeof requestIdleCallback === 'function') requestIdleCallback(warm, { timeout: 600 });
  else setTimeout(warm, 160);
}

function cellSrc(person, i) {
  return retainedPhotoSource(person, i) || (photoCache.get(person) || [])[i]?.src || '';
}

// ════════════════════════════ 索引：WebGL 拼贴网格 ════════════════════════
const ASPECT = 0.7616375206694393;
const GUTTER_R = 64 / 216;
const columnsFor = (w) => (w < 640 ? 3 : w < 1024 ? 5 : 7);
function layoutFor(width) {
  const columns = columnsFor(width);
  const pitchX = width / columns;
  const gutter = pitchX * GUTTER_R;
  const tileW = Math.round(pitchX - gutter);
  const tileH = Math.round(tileW / ASPECT);
  return { columns, pitchX, pitchY: tileH + gutter, gutter, tileW, tileH };
}

const gridBox = ref(null);
const gridCanvas = ref(null);
const gridMode = ref(false);      // worker 接管成功（回退目录隐藏但仍留在 DOM）
const gridFailed = ref(false);
const gridCursor = ref('grab');
const gridZoom = ref(1);
const zoomTarget = ref(1);
const GRID_MIN_ZOOM = 0.6;
const GRID_MAX_ZOOM = 1.25;
// 回墙停在这个档位：必须高于地图入口阈值，否则一回来就又被判成“缩到最小”再进地图。
const GRID_RETURN_ZOOM = 0.65;
// 最小缩放从 18% 提到 60%：缩小幅度减半，缩到尽头不再是一整片密密麻麻。
// 地图入口贴着新的最小档，墙刚贴近最小就开始接手。
const ATLAS_ENTER_ZOOM = 0.605;
const ATLAS_EXIT_ZOOM = 0.68;
const atlasActive = ref(false);
const mapRef = ref(null);
const wallEntryTileHeight = ref(0);
const wallEntryTileWidth = ref(0);
const wallReturnTileHeight = ref(0);
const wallReturnTileWidth = ref(0);
let atlasEntering = false;
let atlasEnterToken = 0;
// 进入地图时摄影墙中心那张照片，决定地图先贴近哪个地点
const atlasFocusSlug = ref('');
const atlasFocusImage = ref(null);
const atlasPhotos = computed(() => albums.value.flatMap((album) => {
  const person = albumPerson(album);
  return albumPhotos(album).map((photo) => ({ ...photo, person }));
}));
const zoomPercent = computed(() => `${Math.round(gridZoom.value * 100)}%`);

let worker = null;
let transferred = false;
let gridLayout = layoutFor(1200);
const gridScroll = { x: 0, y: 0 };
let gridRo = null;
let wheelBound = null;
let lensScrollHandler = null;
let lensRaf = 0;
// lens 的矩形跟导航胶囊的入场/显隐一起走：入场那 0.9s 里胶囊带 transform 位移，
// 只量一次必然错位；X 键收 chrome / 品牌遮罩收尾时还要整体关掉。
let lensTrackRaf = 0;
let lensTrackUntil = 0;
let lensLastBar = '';
let lensHeaderObserver = null;
let lensPillRo = null;
let themeObserver = null;
let hoverTimers = [];
let hoverTile = null;
let drag = null;
let pickEpoch = 0;
let flightOpening = false;
let focusPaintEpoch=0;
let pendingFocusPaint=null;
let pendingFocusReveal=null;
const gridPointers = new Map();
let gridPinch = null;
let gridInputRaf = 0;
let hoverRaf = 0;
let hoverPoint = null;
let pendingDrag = null;
let pendingWheel = null;
let viewActive = true;
const pageActive = ref(true);
let refreshRate = 60;
let refreshRaf = 0;
let refreshTimer = 0;
let refreshLast = 0;
let refreshSamples = [];
const gridSize = { width: 0, height: 0 };
const returnLocked = ref(false);
const veilEl = ref(null);
let veilAnimation = null;
let veilPlaying = false;
let returnVeilStarted = 0;
// 进入详情时索引网格的淡出（与退场时纸色 veil 的淡入淡出对称）
const ENTRY_FADE_MS = 520;
const catalogEl = ref(null);
const catalogLeaving = ref(false);
let catalogFade = null;

function postToWorker(msg) {
  if (worker) worker.postMessage(msg);
}

function flushGridInput() {
  gridInputRaf = 0;
  if (returnLocked.value || !worker) {
    pendingDrag = null;
    pendingWheel = null;
    return;
  }
  if (pendingWheel) {
    postToWorker({ type: 'wheel', dx: pendingWheel.dx, dy: pendingWheel.dy });
    pendingWheel = null;
  }
  if (pendingDrag) {
    postToWorker({ type: 'drag', dx: pendingDrag.dx, dy: pendingDrag.dy });
    pendingDrag = null;
  }
}

function queueGridInput(type, dx, dy) {
  if (returnLocked.value || !gridMode.value) return;
  if (type === 'drag') {
    pendingDrag = pendingDrag
      ? { dx: pendingDrag.dx + dx, dy: pendingDrag.dy + dy }
      : { dx, dy };
  } else {
    pendingWheel = pendingWheel
      ? { dx: pendingWheel.dx + dx, dy: pendingWheel.dy + dy }
      : { dx, dy };
  }
  if (!gridInputRaf) gridInputRaf = requestAnimationFrame(flushGridInput);
}

function clearGridInput() {
  cancelAnimationFrame(gridInputRaf);
  gridInputRaf = 0;
  pendingDrag = null;
  pendingWheel = null;
  gridPointers.clear();
  gridPinch = null;
}

function measureRefreshRate() {
  if (refreshRaf || document.hidden) return;
  refreshSamples = [];
  refreshLast = 0;
  const step = (now) => {
    if (refreshLast) {
      const elapsed = now - refreshLast;
      if (elapsed >= 4 && elapsed <= 40) refreshSamples.push(elapsed);
    }
    refreshLast = now;
    if (refreshSamples.length < 24) {
      refreshRaf = requestAnimationFrame(step);
      return;
    }
    refreshRaf = 0;
    const sorted = [...refreshSamples].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    const nextRate = Math.max(30, Math.min(240, Math.round(1000 / median)));
    if (nextRate === refreshRate) return;
    refreshRate = nextRate;
    postToWorker({ type: 'refreshRate', rate: refreshRate });
  };
  refreshRaf = requestAnimationFrame(step);
}

function hideSharedPhotoOnWall() {
  if (!atlasActive.value && !atlasEntering && !returnLocked.value) mapRef.value?.hideSharedPhoto?.();
}

function updateWallTileSizes() {
  const width = gridBox.value?.clientWidth || window.innerWidth || 1200;
  const layout = layoutFor(width);
  wallEntryTileHeight.value = layout.tileH * gridZoom.value;
  wallEntryTileWidth.value = layout.tileW * gridZoom.value;
  wallReturnTileHeight.value = layout.tileH * GRID_RETURN_ZOOM;
  wallReturnTileWidth.value = layout.tileW * GRID_RETURN_ZOOM;
  return layout;
}

function scheduleRefreshMeasure() {
  hideSharedPhotoOnWall();
  updateWallTileSizes();
  stageViewport.value = { width: window.innerWidth, height: window.innerHeight };
  measureSoon();
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(measureRefreshRate, 250);
}

function onVisibilityChange() {
  if (document.hidden) {
    stopRefreshMeasure();
    postToWorker({ type: 'active', active: false });
  } else {
    postToWorker({ type: 'active', active: viewActive && !isDetail.value && !atlasActive.value });
    if (viewActive && !isDetail.value) scheduleRefreshMeasure();
  }
}

function stopRefreshMeasure() {
  cancelAnimationFrame(refreshRaf);
  clearTimeout(refreshTimer);
  refreshRaf = 0;
  refreshTimer = 0;
  refreshLast = 0;
  refreshSamples = [];
}

function resetReturnVeil() {
  veilAnimation?.cancel();
  veilAnimation = null;
  veilPlaying = false;
  returnVeilStarted = 0;
  if (veilEl.value) veilEl.value.style.opacity = '0';
}

function playReturnVeil() {
  if (reducedMotion() || !isCoverFlightActive() || getCoverFlightMode() !== 'exit' || veilPlaying) return;
  const el = veilEl.value;
  if (!el) return;
  veilPlaying = true;
  if (!returnVeilStarted) returnVeilStarted = performance.now();
  const elapsed = performance.now() - returnVeilStarted;
  el.style.opacity = '1';
  veilAnimation = el.animate(
    [{ opacity: 1 }, { opacity: 0 }],
    {
      delay: Math.max(0, 100 - elapsed),
      duration: Math.max(500, 980 - Math.max(0, elapsed - 100)),
      easing: 'cubic-bezier(0.4, 0, 0.2, 1)',
      fill: 'backwards',
    }
  );
  veilAnimation.finished.then(() => {
    el.style.opacity = '0';
    veilAnimation = null;
  }).catch(() => {});
}

// 点击照片进入详情：索引网格不是"啪"一下消失，而是作为固定覆层淡出到纸色。
// 结构上 v-show 仍保持显示（catalogLeaving），并临时改成 fixed 覆在详情舞台
// 之上（否则两页各 100dvh 会把文档撑高）。飞行层在更高层，照片照常飞。
function cancelCatalogFade() {
  catalogFade?.cancel();
  catalogFade = null;
  // 兜底：finish 后被置 null 的那条动画仍可能带着 fill:forwards 压在元素上，
  // 单靠 style.opacity='' 盖不过它 —— 必须把元素上残留的动画一起取消。
  if (catalogEl.value) {
    catalogEl.value.getAnimations?.().forEach((a) => a.cancel());
    catalogEl.value.style.opacity = '';
  }
  catalogLeaving.value = false;
}

function playEntryFade() {
  if (reducedMotion()) return;
  const el = catalogEl.value;
  if (!el || typeof el.animate !== 'function') return;
  cancelCatalogFade();
  catalogLeaving.value = true;
  nextTick(() => {
    const node = catalogEl.value;
    // 下一拍之前已经退回目录（或再次触发）：不要再开一条新的淡出
    if (!node || !catalogLeaving.value) {
      catalogLeaving.value = false;
      if (node) node.style.opacity = '';
      return;
    }
    node.style.opacity = '1';
    const animation = node.animate(
      [{ opacity: 1 }, { opacity: 0 }],
      { duration: ENTRY_FADE_MS, easing: 'cubic-bezier(0.4, 0, 0.2, 1)', fill: 'forwards' }
    );
    catalogFade = animation;
    animation.finished.then(() => {
      // ⚠ 必须 cancel：fill:forwards 会让网格永久停在 opacity 0，
      // 回归后 cancelCatalogFade 又找不到这条动画（已被置空），整页就"消失"了。
      animation.cancel();
      if (catalogFade === animation) catalogFade = null;
      catalogLeaving.value = false;
      if (catalogEl.value) catalogEl.value.style.opacity = '';
    }).catch(() => {});
  });
}

function readClearColor() {
  const el = gridBox.value;
  const probe = el || document.documentElement;
  let c = getComputedStyle(probe).backgroundColor;
  if (!c || c === 'rgba(0, 0, 0, 0)' || c === 'transparent') c = getComputedStyle(document.body).backgroundColor;
  const m = /rgba?\(([\d.]+)[ ,]+([\d.]+)[ ,]+([\d.]+)/.exec(c || '');
  if (m) return [Number(m[1]) / 255, Number(m[2]) / 255, Number(m[3]) / 255];
  return [0.98, 0.98, 0.97]; // paper
}

function buildPattern() {
  const tiles = [];
  for (const a of albums.value) {
    const person = albumPerson(a);
    for (const p of albumPhotos(a)) {
      tiles.push({ src: p.src, person, index: p.index, slug: `${person}::${p.index}`, mono: p.mono });
    }
  }
  if (!tiles.length) return false;
  const pattern = buildPhotoPattern(tiles);
  patternCols = pattern.columns;
  patternRows = pattern.rows;
  patternCells = pattern.cells;
  patternEpoch.value += 1;
  return true;
}

function onWorkerMessage(ev) {
  const msg = ev.data;
  switch (msg.type) {
    case 'init-ok':
      gridMode.value = true;
      if (pendingFocusSlug) {
        // pattern 消息先于 focus 入队，worker 收到时图案已经建好
        postToWorker({ type: 'focus', slug: pendingFocusSlug });
        pendingFocusSlug = '';
      }
      postToWorker({ type: 'zoom', zoom: zoomTarget.value, immediate: true });
      updateLensBar();
      trackLens(1600);
      if (uiReady.value) playGridEntrance();
      else entrancePending = true;
      break;
    case 'error':
      gridFailed.value = true;
      gridMode.value = false;
      teardownWorker();
      break;
    case 'page-focal':
      if(msg.id===pageFocalId)pageFocal=msg;
      break;
    case 'frameState':
      gridScroll.x = msg.x;
      gridScroll.y = msg.y;
      gridZoom.value = msg.zoom;
      if (atlasActive.value) {
        if (msg.zoom >= ATLAS_EXIT_ZOOM) {
          atlasActive.value = false;
          mapRef.value?.hideSharedPhoto?.();
        }
      } else if (!props.hidden && !flightOpening && !returnLocked.value && msg.zoom <= ATLAS_ENTER_ZOOM && zoomTarget.value <= ATLAS_ENTER_ZOOM) {
        // 墙缩到最小：先把中心那张照片在地图里预渲染好，再开始收墙；
        // 这样地图出现时不会先闪一下占位色/旧照片。
        requestAtlasPick();
      }
      break;
    case 'picked': {
      if (msg.id !== pickEpoch || !viewActive || isDetail.value || atlasActive.value) break;
      if (!msg.atlas && atlasEntering) break;
      gridScroll.x = msg.x;
      gridScroll.y = msg.y;
      gridZoom.value = zoomTarget.value = msg.zoom;
      const box = gridBox.value?.getBoundingClientRect();
      if (msg.cell && msg.rect && box) {
        const rect = { ...msg.rect, left: msg.rect.left + box.left, top: msg.rect.top + box.top };
        const src = retainPhotoSource(msg.cell.person, msg.cell.index, msg.blob);
        if (msg.atlas) void enterAtlas({ cell:msg.cell, rect, src });
        else selectTile({ cell:msg.cell, rect, src });
      } else if (msg.atlas) {
        atlasEntering = false;
        zoomTarget.value = GRID_RETURN_ZOOM;
        postToWorker({ type:'zoom', zoom:GRID_RETURN_ZOOM });
      }
      break;
    }
    case 'focus-prepared':
      if (pendingFocusPaint?.id===msg.id) {
        pendingFocusPaint.resolve(msg); pendingFocusPaint=null;
      }
      break;
    case 'focus-revealed':
      if(pendingFocusReveal?.id===msg.id){pendingFocusReveal.resolve(true);pendingFocusReveal=null;}
      break;
    case 'gather-complete':
      if (atlasActive.value) postToWorker({ type: 'active', active: false });
      break;
    default:
      break;
  }
}

// 首次进场：每一格照片按随机顺序**原位**淡入（worker 的 mode 3，只动 alpha，
// 位置不位移）。只在第一次访问时播；之后 reload 或再次进入都不再触发
// （localStorage 记一次）。直接打开 /photography 时网格会在品牌遮罩背后
// 初始化，所以等 uiReady（遮罩揭开）再开演，否则用户看不到。
const ENTRANCE_SEEN_KEY = 'lip:photography-entrance-v1';
let entrancePlayed = false;
let entrancePending = false;

function entranceSeen() {
  try { return localStorage.getItem(ENTRANCE_SEEN_KEY) === '1'; } catch { return false; }
}

function markEntranceSeen() {
  try { localStorage.setItem(ENTRANCE_SEEN_KEY, '1'); } catch { /* 隐私模式忽略 */ }
}

function playGridEntrance() {
  if (entrancePlayed || !worker || !gridMode.value || !viewActive || isDetail.value) return;
  entrancePlayed = true;
  entrancePending = false;
  if (entranceSeen()) return;
  markEntranceSeen();
  if (reducedMotion()) return;
  postToWorker({ type: 'entrance', scatter: 1.0, fade: 0.8 });
}

watch(uiReady, (ready) => {
  if (ready && entrancePending) playGridEntrance();
});

function startGrid() {
  if (worker || gridFailed.value) return;
  const canvas = gridCanvas.value;
  const box = gridBox.value;
  if (!canvas || !box) return;
  if (typeof OffscreenCanvas === 'undefined' || !canvas.transferControlToOffscreen) {
    gridFailed.value = true;
    return;
  }
  // 复用 setup 阶段建好的 pattern：详情页的邻图与 worker 画出来的必须是同一份，
  // 否则"点进 A、退回来 A 却在别处"。只有没建过时才现洗一次。
  if (!patternCells.length && !buildPattern()) {
    gridFailed.value = true;
    return;
  }
  try {
    worker = new Worker(new URL('../workers/grid.worker.js', import.meta.url), { type: 'module' });
  } catch {
    worker = null;
    gridFailed.value = true;
    return;
  }
  worker.onmessage = onWorkerMessage;
  worker.onerror = () => {
    gridFailed.value = true;
    gridMode.value = false;
    teardownWorker();
  };
  gridLayout = layoutFor(box.clientWidth || 1200);
  gridSize.width = box.clientWidth;
  gridSize.height = box.clientHeight;
  const off = canvas.transferControlToOffscreen();
  transferred = true;
  // canvas 必须走 transfer 列表：结构化克隆 OffscreenCanvas 会抛 DataCloneError
  // DPR（参考站 §4.3）：桌面 min(dpr,2)；粗指针且短边 <768 降到 min(dpr,1.5)
  const coarse = matchMedia('(pointer: coarse)').matches;
  const minSide = Math.min(window.innerWidth, window.innerHeight);
  worker.postMessage({
    type: 'init',
    canvas: off,
    clear: readClearColor(),
    dpr: Math.min(window.devicePixelRatio || 1, coarse && minSide < 768 ? 1.5 : 2),
    supersample: 1,
    width: box.clientWidth,
    height: box.clientHeight,
    reducedMotion: reducedMotion(),
  }, [off]);
  postToWorker({
    type: 'pattern',
    columns: patternCols,
    rows: patternRows,
    cells: patternCells,
    centre: { column: Math.floor(patternCols / 2), row: Math.floor(patternRows / 2) },
    fade: false,
    reducedMotion: reducedMotion(),
  });
  postToWorker({ type: 'refreshRate', rate: refreshRate });
  measureRefreshRate();

  gridRo = new ResizeObserver(() => {
    const b = gridBox.value;
    if (!b || !b.clientWidth) return;
    if (b.clientWidth === gridSize.width && b.clientHeight === gridSize.height) return;
    gridSize.width = b.clientWidth;
    gridSize.height = b.clientHeight;
    gridLayout = layoutFor(b.clientWidth);
    postToWorker({ type: 'resize', width: b.clientWidth, height: b.clientHeight });
    trackLens(200);
  });
  gridRo.observe(box);
  // wheel 必须 preventDefault（否则整页跟着滚），passive:false 只能手动挂
  box.addEventListener('wheel', onGridWheel, { passive: false });
  wheelBound = box;

  lensScrollHandler = () => {
    if (!lensRaf) lensRaf = requestAnimationFrame(() => { lensRaf = 0; updateLensBar(); });
  };
  window.addEventListener('scroll', lensScrollHandler, { passive: true });

  themeObserver = new MutationObserver(() => postToWorker({ type: 'clear', clear: readClearColor() }));
  themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
}

function teardownWorker() {
  clearGridInput();
  gridRo?.disconnect();
  gridRo = null;
  if (wheelBound) {
    wheelBound.removeEventListener('wheel', onGridWheel);
    wheelBound = null;
  }
  if (lensScrollHandler) window.removeEventListener('scroll', lensScrollHandler);
  lensScrollHandler = null;
  themeObserver?.disconnect();
  themeObserver = null;
  if (worker) {
    postToWorker({ type: 'dispose' });
    worker.terminate();
    worker = null;
  }
  transferred = false;
  gridMode.value = false;
  clearLens();
}

// 导航胶囊 → worker lens 矩形（README §三 B：canvas 就绪后关掉 CSS 玻璃）
function lensPillEl() {
  return document.querySelector('.nav-pill');
}

/** 胶囊真正可见的程度：胶囊自己的入场淡入 × 头部层的显隐
 *  （X 键收 chrome、品牌遮罩收尾都会把 #header 淡到 0）。 */
function lensVisibility(pill) {
  const header = pill.closest('#header');
  if (!header || !header.classList.contains('is-ready')) return 0;
  if (document.documentElement.classList.contains('is-chrome-hidden')) return 0;
  if (document.querySelector('.shell')?.classList.contains('bd-taking-cover')) return 0;
  const headerOpacity = Number.parseFloat(getComputedStyle(header).opacity) || 0;
  const pillOpacity = Number.parseFloat(getComputedStyle(pill).opacity) || 0;
  return headerOpacity * pillOpacity;
}

function postLensBar(bar) {
  const key = bar
    ? [bar.left, bar.top, bar.width, bar.height].map((v) => Math.round(v * 2) / 2).join('|')
    : '';
  if (key === lensLastBar) return;
  lensLastBar = key;
  postToWorker({ type: 'lens', bar });
}

/** 让 worker 的玻璃矩形和胶囊的实际位置/显隐一致。
 *  胶囊没真正露出来时宁可先不上 lens —— 否则会在胶囊飞入之前，
 *  在它"将来的位置"先画出一块折射色块。 */
function updateLensBar() {
  const pill = lensPillEl();
  if (!pill) return;
  const show = Boolean(worker) && gridMode.value && viewActive && !isDetail.value && !atlasActive.value
    && lensVisibility(pill) >= 0.95;
  pill.classList.toggle('ph-lens-on', show);
  if (!show) {
    if (worker) postLensBar(null);
    return;
  }
  const box = gridBox.value?.getBoundingClientRect();
  if (!box || !box.width || !box.height) {
    postLensBar(null);
    return;
  }
  const p = pill.getBoundingClientRect();
  postLensBar({
    left: p.left - box.left,
    top: p.top - box.top,
    width: p.width,
    height: p.height,
  });
}

/** 入场淡入/收 chrome 这类过渡期间逐帧跟一次，过渡结束就停。 */
function trackLens(ms = 1200) {
  if (!worker) return;
  lensTrackUntil = Math.max(lensTrackUntil, performance.now() + ms);
  if (lensTrackRaf) return;
  const tick = () => {
    lensTrackRaf = 0;
    updateLensBar();
    if (worker && performance.now() < lensTrackUntil) {
      lensTrackRaf = requestAnimationFrame(tick);
    }
  };
  lensTrackRaf = requestAnimationFrame(tick);
}

function clearLens() {
  cancelAnimationFrame(lensTrackRaf);
  lensTrackRaf = 0;
  lensTrackUntil = 0;
  lensLastBar = '';
  lensPillEl()?.classList.remove('ph-lens-on');
}

// 胶囊尺寸会变（当前板块标签、返回按钮、字体加载），头部/根节点的类会变
// （is-ready 入场、is-chrome-hidden、bd-taking-cover）—— 都重新对齐一次。
function setupLensWatchers() {
  const pill = lensPillEl();
  const header = pill?.closest('#header');
  const shell = document.querySelector('.shell');
  lensHeaderObserver?.disconnect();
  lensHeaderObserver = new MutationObserver(() => trackLens(1200));
  lensHeaderObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  if (header) lensHeaderObserver.observe(header, { attributes: true, attributeFilter: ['class'] });
  if (shell) lensHeaderObserver.observe(shell, { attributes: true, attributeFilter: ['class'] });

  lensPillRo?.disconnect();
  if (pill && typeof ResizeObserver !== 'undefined') {
    lensPillRo = new ResizeObserver(() => trackLens(200));
    lensPillRo.observe(pill);
  }
  if (document.fonts?.ready?.then) {
    document.fonts.ready.then(() => trackLens(400)).catch(() => {});
  }
}

// 命中测试（主线程，README §四）
function tileAt(clientX, clientY) {
  const box = gridBox.value?.getBoundingClientRect();
  if (!box || !patternCells.length) return null;
  const x = clientX - box.left;
  const y = clientY - box.top;
  if (x < 0 || y < 0 || x > box.width || y > box.height) return null;
  const pitchX = gridLayout.pitchX * gridZoom.value;
  const pitchY = gridLayout.pitchY * gridZoom.value;
  const tileW = gridLayout.tileW * gridZoom.value;
  const tileH = gridLayout.tileH * gridZoom.value;
  const col = Math.round((x - box.width / 2 - gridScroll.x) / pitchX);
  const row = Math.round((y - box.height / 2 + gridScroll.y) / pitchY);
  const tcx = box.width / 2 + col * pitchX + gridScroll.x;
  const tcy = box.height / 2 + row * pitchY - gridScroll.y;
  if (Math.abs(x - tcx) > tileW / 2 || Math.abs(y - tcy) > tileH / 2) return null;
  const cell = patternCells[mod(row, patternRows) * patternCols + mod(col, patternCols)];
  if (!cell) return null;
  return {
    cell,
    rect: { left: box.left + tcx - tileW / 2, top: box.top + tcy - tileH / 2, width: tileW, height: tileH },
  };
}

/** 视口正中那张拼贴照片的 slug：缩小进地图时用来决定初始镜头对准的地点。 */
function centerTileSlug() {
  const box = gridBox.value?.getBoundingClientRect();
  if (!box || !patternCells.length || !patternCols || !patternRows) return '';
  const pitchX = gridLayout.pitchX * gridZoom.value;
  const pitchY = gridLayout.pitchY * gridZoom.value;
  if (!pitchX || !pitchY) return '';
  // 与 worker 的 uFocusCell 保持同一算法：取离视口中心最近的那一格，
  // 即使中心点正好落在格间空隙里，也要有一张照片作为收束目标。
  const col = Math.round(-gridScroll.x / pitchX);
  const row = Math.round(gridScroll.y / pitchY);
  const cell = patternCells[mod(row, patternRows) * patternCols + mod(col, patternCols)];
  return cell?.slug || '';
}

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * 收墙前先把地图的封面照片真正画好。
 * 地图组件一直挂着，只是幕布没拉开；这里等它的焦点照片纹理就绪，
 * 然后才启动收墙和地图淡入，避免两边交接时闪一帧占位色。
 */
function requestAtlasPick() {
  if (atlasActive.value || atlasEntering || flightOpening || !worker) return;
  const box = gridBox.value?.getBoundingClientRect();
  if (!box) return;
  atlasEntering = true;
  clearGridInput();
  clearHover();
  postToWorker({ type:'pick', id:++pickEpoch, atlas:true, x:box.width/2, y:box.height/2 });
}

async function enterAtlas({cell,rect,src}) {
  if (atlasActive.value || !atlasEntering || !src) { atlasEntering=false; return; }
  const token = ++atlasEnterToken;
  const original = atlasPhotos.value.find(p => `${p.person}::${p.index}` === cell.slug);
  const photo = original ? {...original,src} : null;
  if (!photo) { atlasEntering=false; return; }
  atlasFocusSlug.value = cell.slug;
  atlasFocusImage.value = photo;
  updateWallTileSizes();
  updateLensBar();
  await nextTick();
  if (token !== atlasEnterToken || !viewActive) { atlasEntering=false; return; }
  const box = gridBox.value?.getBoundingClientRect();
  const targetRect = box ? {
    left:box.left+(box.width-rect.width)/2,top:box.top+(box.height-rect.height)/2,
    width:rect.width,height:rect.height
  } : rect;
  // Start the transition only after the very same Worker image is decoded and
  // painted by the next layer; a failed handoff must leave the wall intact.
  // Prime the expensive globe/representative texture while the wall is still
  // completely visible. This keeps initialization out of the gathering RAF.
  try { await Promise.race([mapRef.value?.whenCoverReady?.(),delay(950)]); } catch {}
  if (token !== atlasEnterToken || !viewActive) { atlasEntering=false; return; }
  const ready = await mapRef.value?.showSharedPhoto?.(photo,rect,targetRect);
  if (token !== atlasEnterToken || !viewActive || !ready) {
    atlasEntering=false;
    mapRef.value?.hideSharedPhoto?.();
    if (viewActive && !isDetail.value) {
      zoomTarget.value=GRID_RETURN_ZOOM;
      postToWorker({type:'zoom',zoom:GRID_RETURN_ZOOM});
    }
    return;
  }
  await new Promise(resolve => requestAnimationFrame(resolve));
  if (token !== atlasEnterToken || !viewActive) { atlasEntering=false; return; }
  // The photo overlay now owns the subject. The map camera can prepare behind
  // the still-visible wall, while its surrounding tiles contract into a stack.
  postToWorker({ type:'active', active:true });
  playGridGather(1800);
  atlasActive.value=true;
  atlasEntering=false;

}

function resetGridGather(active = false) {
  if (!worker) return;
  postToWorker({ type: 'gather', progress: 0 });
  postToWorker({ type: 'active', active });
}

/** 进地球之前：worker 自己按错峰顺序逐张汇向屏幕中心并缩小。 */
function playGridGather(duration = 1500) {
  if (!worker) return;
  if (reducedMotion()) {
    postToWorker({ type: 'gather', progress: 1 });
    postToWorker({ type: 'active', active: false });
    return;
  }
  postToWorker({ type: 'gather', duration });
}

function clearHover() {
  cancelAnimationFrame(hoverRaf);
  hoverRaf = 0;
  hoverPoint = null;
  hoverTimers.forEach(clearTimeout);
  hoverTimers = [];
  hoverTile = null;
  clearBlockCursorHot();
}

function onGridPointerDown(e) {
  hideSharedPhotoOnWall();
  if (returnLocked.value || flightOpening || atlasActive.value || atlasEntering || !gridMode.value || (e.button !== undefined && e.button !== 0)) return;
  if (e.pointerType !== 'mouse') {
    gridPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try { gridBox.value?.setPointerCapture?.(e.pointerId); } catch { /* ignore */ }
    if (gridPointers.size >= 2) {
      const [a, b] = [...gridPointers.values()];
      if (!gridPinch) {
        gridPinch = {
          dist: Math.max(20, Math.hypot(a.x - b.x, a.y - b.y)),
          zoom: zoomTarget.value,
        };
        flushGridInput();
        drag = null;
        postToWorker({ type: 'pointerUp' });
      }
      gridCursor.value = 'grab';
      return;
    }
  }
  drag = {
    id: e.pointerId,
    sx: e.clientX, sy: e.clientY,
    lastX: e.clientX, lastY: e.clientY,
    t: Date.now(), moved: 0,
    touch: e.pointerType !== 'mouse',
    samples: [],
  };
  try { gridBox.value?.setPointerCapture?.(e.pointerId); } catch { /* 合成事件没有真实指针，继续无捕获拖拽 */ }
  postToWorker({ type: 'pointerDown', touch: drag.touch });
  clearHover();
  gridCursor.value = 'grabbing';
}

function onGridPointerMove(e) {
  if (returnLocked.value || atlasEntering || atlasActive.value) {
    drag = null;
    gridCursor.value = 'grab';
    return;
  }
  if (gridPointers.has(e.pointerId)) {
    gridPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  }
  if (gridPinch && gridPointers.size >= 2) {
    const [a, b] = [...gridPointers.values()];
    const dist = Math.max(20, Math.hypot(a.x - b.x, a.y - b.y));
    zoomTarget.value = Math.max(
      GRID_MIN_ZOOM,
      Math.min(GRID_MAX_ZOOM, gridPinch.zoom * (dist / gridPinch.dist)),
    );
    postToWorker({ type: 'zoom', zoom: zoomTarget.value });
    return;
  }
  if (drag && e.pointerId === drag.id) {
    const events = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : [e];
    let dx = 0;
    let dy = 0;
    for (const ev of events) {
      dx += ev.clientX - drag.lastX;
      dy += ev.clientY - drag.lastY;
      drag.lastX = ev.clientX;
      drag.lastY = ev.clientY;
    }
    const factor = drag.touch ? 0.6 : 1;
    dx *= factor;
    dy *= factor;
    drag.moved = Math.max(drag.moved, Math.abs(e.clientX - drag.sx) + Math.abs(e.clientY - drag.sy));
    if (dx || dy) {
      queueGridInput('drag', dx, dy);
      const now = performance.now();
      drag.samples.push({ t: now, x: dx, y: dy });
      while (drag.samples.length > 1 && now - drag.samples[0].t > 80) drag.samples.shift();
    }
  } else if (gridMode.value) {
    hoverPoint = { x: e.clientX, y: e.clientY };
    if (!hoverRaf) {
      hoverRaf = requestAnimationFrame(() => {
        hoverRaf = 0;
        const point = hoverPoint;
        hoverPoint = null;
        if (point && !drag && !returnLocked.value) updateHover(point.x, point.y);
      });
    }
  }
}

function onGridPointerUp(e) {
  hideSharedPhotoOnWall();
  if (gridPointers.has(e.pointerId)) gridPointers.delete(e.pointerId);
  if (gridPinch) {
    if (gridPointers.size < 2) gridPinch = null;
    drag = null;
    gridCursor.value = 'grab';
    return;
  }
  if (returnLocked.value || atlasEntering || atlasActive.value) {
    drag = null;
    gridCursor.value = 'grab';
    return;
  }
  if (!drag || e.pointerId !== drag.id) return;
  const d = drag;
  drag = null;
  flushGridInput();
  gridCursor.value = 'grab';
  const elapsed = Date.now() - d.t;
  const isClick = e.type !== 'pointercancel' && d.moved < 8;
  let impulse = null;
  if (!isClick && d.samples.length >= 2) {
    const first = d.samples[0];
    const last = d.samples[d.samples.length - 1];
    const span = Math.max(last.t - first.t, 1);
    const vx = (last.x - first.x) / span; // px / ms
    const vy = (last.y - first.y) / span;
    impulse = {
      x: vx * THROW_MUL * (1000 / 60),
      y: -vy * THROW_MUL * (1000 / 60), // worker: targetY -= dy，惯性要同号延续
      maxViewports: 3,
      lerp: d.touch ? 0.15 : 0.075,
    };
  }
  if (isClick) {
    // Resolve against the worker's actual rendered lattice rather than a
    // potentially one-frame-old approximation on the UI thread.
    const box = gridBox.value?.getBoundingClientRect();
    if (box) postToWorker({ type: 'pick', id: ++pickEpoch, x: e.clientX - box.left, y: e.clientY - box.top });
    else postToWorker({ type: 'pointerUp', impulse });
  } else {
    postToWorker({ type: 'pointerUp', impulse });
  }
}

function onGridWheel(e) {
  hideSharedPhotoOnWall();
  if (!gridMode.value || flightOpening || atlasActive.value || atlasEntering || e.ctrlKey) return;
  e.preventDefault();
  if (returnLocked.value) return;
  const delta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
  zoomTarget.value = Math.max(GRID_MIN_ZOOM, Math.min(GRID_MAX_ZOOM, zoomTarget.value * Math.exp(-delta * 0.0018)));
  postToWorker({ type: 'zoom', zoom: zoomTarget.value });
}

function resetGridZoom() {
  gridZoom.value = 1;
  zoomTarget.value = 1;
  atlasActive.value = false;
  postToWorker({ type: 'zoom', zoom: 1, immediate: true });
  postToWorker({ type: 'active', active: viewActive && !isDetail.value });
  updateLensBar();
}

function openUnlocatedPhoto(photo) {
  if (!photo?.src) return;
  // Let the decoded flight assume ownership before hiding the map card.
  openAlbumFlight(photo.person, photo.index, photo.rect, photo.src);
}

async function returnFromAtlas(payload) {
  if (returnLocked.value || !atlasActive.value) return;
  const photo=payload?.photo;
  if (!photo?.src || !photo.person || !Number.isFinite(photo.index)) return;
  returnLocked.value=true;
  resetGridGather(true);
  zoomTarget.value=GRID_RETURN_ZOOM;
  const slug=`${photo.person}::${photo.index}`;
  postToWorker({type:'zoom',zoom:zoomTarget.value,immediate:true});
  const id=++focusPaintEpoch;
  const receipt=new Promise(resolve=>{pendingFocusPaint={id,resolve};});
  postToWorker({type:'focus',slug,paintId:id});
  const painted=await Promise.race([receipt,delay(3000).then(()=>null)]);
  if (pendingFocusPaint?.id===id) pendingFocusPaint=null;
  if (!viewActive || isDetail.value || id!==focusPaintEpoch) { returnLocked.value=false;return; }
  if (!painted?.rect) {
    // If a texture never painted, leave the map/photograph present instead of
    // replacing it with an empty grid at the end of the camera move.
    postToWorker({type:'reveal-focus',id});
    mapRef.value?.cancelReturn?.();
    returnLocked.value=false;
    return;
  }
  retainPhotoSource(photo.person,photo.index,painted.blob);
  const box=gridBox.value?.getBoundingClientRect();
  const target=box ? {...painted.rect,left:painted.rect.left+box.left,top:painted.rect.top+box.top} : painted.rect;
  // The destination image and its source are now both available. Awaken the
  // wall while the decoded map image slides into exactly the Worker rectangle.
  atlasActive.value=false;
  updateLensBar();
  await Promise.all([mapRef.value?.animateReturnPhoto?.(target),delay(reducedMotion()?0:850)]);
  if (viewActive && !isDetail.value && id===focusPaintEpoch) {
    // The destination remains masked until the same image has reached its
    // exact rectangle. Then reveal on the Worker frame and release ownership
    // from the shared image without a fade or duplicated visible border.
    const revealed=new Promise(resolve=>{pendingFocusReveal={id,resolve};});
    postToWorker({type:'reveal-focus',id});
    await Promise.race([revealed,delay(1200)]);
    if (pendingFocusReveal?.id===id) pendingFocusReveal=null;
    if (viewActive && !isDetail.value && id===focusPaintEpoch) {
      mapRef.value?.hideSharedPhoto?.();
      returnLocked.value=false;
    }
  }
}

function updateHover(cx, cy) {
  const hit = tileAt(cx, cy);
  const same = hit && hoverTile && hit.cell.slug === hoverTile.cell.slug
    && Math.round(hit.rect.top) === Math.round(hoverTile.rect.top);
  if (same) return;
  clearHover();
  hoverTile = hit;
  gridCursor.value = hit && !props.hidden ? 'zoom-in' : 'grab';
  if (!hit) return;
  setBlockCursorHot(gridBox.value, true);
  const cell = hit.cell;
  hoverTimers.push(setTimeout(() => { // 150ms：先把当前图备成详情可用的缩略图
    preloadPhoto(cell.person, cell.index);
  }, HOVER_PREFETCH));
  hoverTimers.push(setTimeout(() => { // 再 150ms：本册相邻的缩略
    const p = (photoCache.get(cell.person) || [])[cell.index];
    if (!p) return;
    preloadPhoto(cell.person, cell.index - 1);
    preloadPhoto(cell.person, cell.index + 1);
  }, HOVER_PREFETCH * 2));
}

function selectTile(hit) {
  if (props.hidden) return;
  openAlbumFlight(hit.cell.person, hit.cell.index, hit.rect, hit.src);
}

// 封面起飞（README §五 1)）：1100ms glide + 280ms 交接；reduced-motion 直接跳。
async function openAlbumFlight(person, index, rect, selectedSrc = '') {
  if (props.hidden || flightOpening || !photoCache.get(person)?.[index]) return;
  flightOpening = true;
  const token = ++openAlbumFlightToken;
  pendingEnterIndex = index;
  let flightStarted = false;
  const slug = `${person}::${index}`;
  if (!reducedMotion() && rect && rect.width && rect.height) {
    const list = photoCache.get(person) || [];
    const photoEntry = list[index] || {};
    const src = selectedSrc || retainedPhotoSource(person,index) || photoEntry.src || photoEntry.fullSrc || '';
    // The DOM flight must have an actual decoded image before revealing itself.
    // Visible Worker photographs use a local blob so this never needs HTTP.
    const decoded = await Promise.race([decodeSource(src),delay(1600).then(()=>null)]);
    if (token !== openAlbumFlightToken || !viewActive || isDetail.value) { flightOpening=false; return; }
    if (decoded) rememberPhotoSize(person,index,decoded);
    const knownSize = photoSize(person, index);
    flightStarted = Boolean(decoded) && beginCoverFlight({
      src,
      slug,
      mode: 'enter',
      rect,
      naturalWidth: knownSize?.width || 0,
      naturalHeight: knownSize?.height || 0,
      mono: Boolean(photoEntry.mono),
    });
    if (flightStarted) {
      const size = await decodeCoverFlight();
      if (token !== openAlbumFlightToken || !viewActive || isDetail.value) {
        if (getCoverFlightSlug() === slug) hideCoverFlight();
        flightOpening = false;
        return;
      }
      rememberPhotoSize(person, index, size);
      // 详情首帧直接使用飞行层这张图，避免缩略图/原图升级导致落点比例再次变化。
      stageSrcOverride.value = { key: slug, src };
    }
  }
  if (token !== openAlbumFlightToken) return;
  if (flightStarted && (!isCoverFlightActive() || getCoverFlightMode() !== 'enter' || getCoverFlightSlug() !== slug)) {
    // A failed/expired flight is visual only; it must never swallow the click.
    stageSrcOverride.value = { key: '', src: '' };
  }
  clearHover();
  skipNextPageTransition();
  try {
    await router.push(photoRoute(person, index));
  } finally {
    flightOpening = false;
  }
}

// DOM 回退拼贴：见文件头部 buildFallbackTiles / openTile

// 回归落点与参考站一致：worker 已在不可见时把最后选中的照片对准视口中心。
function landExitFlight() {
  if (!isCoverFlightActive() || getCoverFlightMode() !== 'exit') return;
  const finish = async () => {
    if (!isCoverFlightActive()) return;
    const box = gridBox.value?.getBoundingClientRect();
    if (!gridMode.value || !box) {
      hideCoverFlight();
      returnLocked.value = false;
      return;
    }
    await decodeCoverFlight();
    if (!isCoverFlightActive()) return;
    const img = stageImgEl.value;
    if (img) img.style.visibility = 'hidden';
    // 落点按当前盒子宽现算：停留详情期间窗口可能变过，缓存的 gridLayout 会过期。
    // 缩放过网格时，worker 画出来的格子也是按 zoom 缩放的，落点必须跟着乘同一个 zoom。
    const layout = layoutFor(box.width || window.innerWidth);
    const zoom = gridZoom.value;
    const tileW = layout.tileW * zoom;
    const tileH = layout.tileH * zoom;
    animateCoverFlightTo(
      {
        left: box.left + box.width / 2 - tileW / 2,
        top: box.top + box.height / 2 - tileH / 2,
        width: tileW,
        height: tileH,
      },
      {
        duration: FLIGHT_S,
        ease: FLIGHT_EASE,
        onComplete: () => handOverCoverFlight(HANDOVER_MS, () => { returnLocked.value = false; }),
      }
    );
  };
  requestAnimationFrame(finish);
}

// ════════════════════════════ 详情：空间网格 ════════════════════════════
const stageEl = ref(null);
const stageImgEl = ref(null);
const viewIndex = ref(0);
// 平移每帧直接写 transform，避免 Vue 为 3–5 个 cell 重跑组件更新。
const pan = { x: 0, y: 0 };
const flightMask = ref(false);
const coverBox = ref(null);
let pendingEnterIndex = 0;
let openAlbumFlightToken = 0;
let flightEnterToken = 0;
let flightPending = null;
let springRaf = 0;
let glideRaf = 0;
let measureRaf = 0;
let settleTimer = 0;
let suppressClick = false;
let dDrag = null;
let stageRo = null;

const photo = computed(() => detailPhotos.value[viewIndex.value] || null);

// 切图过程中说明文字的"提前量"：照片滑进来时名字/日期就跟着走，
// 而不是等 900ms 滑完、路由落定后才换 —— 后者看起来就像"加载完才更新"。
const captionOverride = ref(null);
const captionPhoto = computed(() => {
  const override = captionOverride.value;
  if (override) {
    const cached = (photoCache.get(override.person) || [])[override.index];
    if (cached) return cached;
  }
  return photo.value;
});

function captionTargetFor(axis, delta) {
  const next = spatialNeighbor(axis, delta);
  if (next) captionOverride.value = { person: next.person, index: next.index };
  return next;
}

watch([activePerson, viewIndex], ([person, index]) => {
  const override = captionOverride.value;
  if (override && override.person === person && override.index === index) captionOverride.value = null;
});

function syncDetailIndex() {
  if (!isDetail.value || !activeAlbum.value) return;
  const requested = routePhotoIndex.value ?? pendingEnterIndex ?? 0;
  const index = Math.max(0, Math.min(requested, detailPhotos.value.length - 1));
  viewIndex.value = index;
  pendingEnterIndex = 0;
  const name = detailPhotos.value[index]?.name;
  if (name && activePhotoName.value !== name) router.replace(photoRoute(activePerson.value, index));
}

const DIRECTIONS = [
  { axis: 'x', delta: -1, dc: -1, dr: 0 },
  { axis: 'x', delta: 1, dc: 1, dr: 0 },
  { axis: 'y', delta: -1, dc: 0, dr: -1 },
  { axis: 'y', delta: 1, dc: 0, dr: 1 },
];

function spatialNeighbor(axis, delta) {
  const person = activePerson.value;
  const index = viewIndex.value;
  const slug = `${person}::${index}`;
  // 始终优先用无限拼贴 pattern（四面环绕，任何方向都有邻图）。深链直接进详情、
  // WebGL 不可用时 pattern 也已在 setup 里建好；只有完全没有照片时才退回 DOM 列表。
  void patternEpoch.value;
  if (patternCells.length) {
    const at = patternCells.findIndex((cell) => cell.slug === slug);
    if (at < 0) return null;
    const col = at % patternCols;
    const row = Math.floor(at / patternCols);
    const next = patternCells[mod(row + (axis === 'y' ? delta : 0), patternRows) * patternCols
      + mod(col + (axis === 'x' ? delta : 0), patternCols)];
    if (!next || next.slug === slug) return null;
    return next;
  }

  const columns = columnsFor(window.innerWidth);
  const at = fallbackTiles.value.findIndex((tile) => tile.person === person && tile.index === index);
  if (at < 0) return null;
  const col = at % columns;
  const row = Math.floor(at / columns);
  const nextCol = col + (axis === 'x' ? delta : 0);
  const nextRow = row + (axis === 'y' ? delta : 0);
  if (nextCol < 0 || nextCol >= columns || nextRow < 0) return null;
  const next = fallbackTiles.value[nextRow * columns + nextCol];
  if (!next || (next.person === person && next.index === index)) return null;
  return next;
}

// 当前格 + 首页拼贴中实际位于上下左右的四张邻图。
const cells = computed(() => {
  if (!activeAlbum.value) return [];
  const out = [{
    key: `${activePerson.value}::${viewIndex.value}`,
    person: activePerson.value,
    index: viewIndex.value,
    dc: 0, dr: 0, cur: true,
  }];
  for (const direction of DIRECTIONS) {
    const next = spatialNeighbor(direction.axis, direction.delta);
    if (!next) continue;
    out.push({
      key: `${next.person}::${next.index}`,
      person: next.person,
      index: next.index,
      dc: direction.dc,
      dr: direction.dr,
    });
  }
  return out;
});

function cellStyle(c) {
  return {
    transform: `translate3d(${(c.dc + pan.x) * 100}%, ${(c.dr + pan.y) * 100}%, 0)`,
  };
}

function canStep(axis, delta) {
  return Boolean(activeAlbum.value && spatialNeighbor(axis, delta));
}

function neighborTitle(axis, delta) {
  const next = spatialNeighbor(axis, delta);
  if (!next) return '';
  return (photoCache.get(next.person) || [])[next.index]?.name || next.person;
}

function setPan(axis, p) {
  pan.x = axis === 'x' ? p : 0;
  pan.y = axis === 'y' ? p : 0;
  const plane = stageEl.value?.querySelector('.ph-plane');
  if (!plane) return;
  for (const el of plane.children) {
    if (!el.classList.contains('ph-cell')) continue;
    const dc = Number(el.dataset.dc) || 0;
    const dr = Number(el.dataset.dr) || 0;
    const x = ((dc + pan.x) * 100).toFixed(4);
    const y = ((dr + pan.y) * 100).toFixed(4);
    const transform = `translate3d(${x}%, ${y}%, 0)`;
    if (el.style.transform !== transform) el.style.transform = transform;
  }
}

function cancelAnims() {
  cancelAnimationFrame(springRaf);
  cancelAnimationFrame(glideRaf);
  cancelAnimationFrame(measureRaf);
  springRaf = 0;
  glideRaf = 0;
  measureRaf = 0;
}

// 橡皮筋（Ne(e, t, 0.55)：越界拖动渐近于 1 屏）
function rubberband(prog) {
  return (prog * 1 * RUBBER) / (1 + RUBBER * Math.abs(prog));
}

function commitPan(axis, delta) {
  const next = spatialNeighbor(axis, delta);
  if (!next) {
    setPan(axis, 0);
    return;
  }
  setPan(axis, 0);
  if (next.person === activePerson.value) {
    viewIndex.value = next.index;
  } else {
    pendingEnterIndex = next.index;
  }
  skipNextPageTransition();
  router.replace(photoRoute(next.person, next.index));
  scheduleRingPrefetch();
  measureSoon();
}

// 松手：临界阻尼弹簧（J()，ω = 2π/Mt，dt ≤ 1/30s，ε = 5e-4 / 0.01）
function springRelease(axis, target, vel0) {
  cancelAnims();
  if (reducedMotion()) {
    if (target !== 0) commitPan(axis, -Math.sign(target));
    else setPan(axis, 0);
    return;
  }
  const omega = (2 * Math.PI) / MT;
  let x = axis === 'x' ? pan.x : pan.y;
  let v = vel0;
  const start = x;
  let last = performance.now();
  const step = (now) => {
    const dt = Math.min((now - last) / 1000, 1 / 30);
    last = now;
    v += (-omega * omega * (x - target) - 2 * omega * v) * dt;
    x += v * dt;
    const reached = target !== 0
      ? x * target >= 1 || (Math.abs(x - target) < 5e-4 && Math.abs(v) < 0.01)
      : (start !== 0 && Math.sign(x) !== Math.sign(start) && x !== 0)
        || (Math.abs(x) < 5e-4 && Math.abs(v) < 0.01);
    if (reached) {
      springRaf = 0;
      if (target !== 0) commitPan(axis, -Math.sign(target));
      else setPan(axis, 0);
      return;
    }
    setPan(axis, x);
    springRaf = requestAnimationFrame(step);
  };
  springRaf = requestAnimationFrame(step);
}

// 键盘 / 热区：bt=900ms，五次方缓动 Be()（m()）
function glide(axis, delta) {
  if (!canStep(axis, delta)) return;
  if (flightMask.value) {
    flightPending = { axis, delta };
    return;
  }
  captionTargetFor(axis, delta);
  cancelAnims();
  const target = -delta;
  if (reducedMotion()) {
    commitPan(axis, delta);
    return;
  }
  const from = axis === 'x' ? pan.x : pan.y;
  const t0 = performance.now();
  const step = (now) => {
    const u = Math.min((now - t0) / BT, 1);
    setPan(axis, from + (target - from) * QUINTIC(u));
    if (u < 1) {
      glideRaf = requestAnimationFrame(step);
    } else {
      glideRaf = 0;
      commitPan(axis, delta);
    }
  };
  glideRaf = requestAnimationFrame(step);
}

// ── 拖拽（指针事件驱动平移，main 即 [touch-action:pinch-zoom]）───────────
function onStagePointerDown(e) {
  if (!isDetail.value || !activeAlbum.value) return;
  if (e.button !== undefined && e.button !== 0) return;
  suppressClick = false;
  if (flightMask.value) {
    // 用户先动了：立刻交还页面（参考站 we()：waiting 阶段收到输入就解除遮罩）
    flightMask.value = false;
    hideCoverFlight();
    if (flightPending) { const m = flightPending; flightPending = null; glide(m.axis, m.delta); }
  }
  cancelAnims();
  dDrag = {
    id: e.pointerId,
    sx: e.clientX, sy: e.clientY,
    moved: 0, axis: null, prog: 0,
    samples: [],
  };
  // 合成事件（测试/脚本派发）的 pointerId 不是活动指针，会抛 NotFoundError
  try { stageEl.value?.setPointerCapture?.(e.pointerId); } catch { /* 继续无捕获拖拽 */ }
}

function onStagePointerMove(e) {
  if (!dDrag || e.pointerId !== dDrag.id) return;
  const dx = e.clientX - dDrag.sx;
  const dy = e.clientY - dDrag.sy;
  dDrag.moved = Math.max(dDrag.moved, Math.hypot(dx, dy));
  if (!dDrag.axis) {
    if (dDrag.moved < ST) return; // St：10px 之内不算拖
    dDrag.axis = Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y';
  }
  const vp = dDrag.axis === 'x' ? window.innerWidth : window.innerHeight;
  let prog = (dDrag.axis === 'x' ? dx : dy) / vp;
  const delta = -Math.sign(prog);
  if (prog !== 0 && !canStep(dDrag.axis, delta)) prog = rubberband(prog);
  prog = Math.max(-1.15, Math.min(1.15, prog));
  dDrag.prog = prog;
  setPan(dDrag.axis, prog);
  const now = performance.now();
  dDrag.samples.push({ t: now, p: prog });
  while (dDrag.samples.length > 2 && now - dDrag.samples[0].t > VEL_WINDOW) dDrag.samples.shift();
}

function onStagePointerUp(e) {
  if (!dDrag || e.pointerId !== dDrag.id) return;
  const d = dDrag;
  dDrag = null;
  if (!d.axis || d.moved < ST) return; // 纯点击：交给 img 的 @click
  suppressClick = true;
  let vel = 0;
  if (d.samples.length >= 2) {
    const first = d.samples[0];
    const last = d.samples[d.samples.length - 1];
    const span = Math.max(last.t - first.t, 1);
    vel = ((last.p - first.p) / span) * 1000; // 视口/秒
  }
  // be=0.998 外推（He/J）：投影过 0.5 屏且同向、且方向有邻格，才提交
  const projected = d.prog + vel * (MOMENTUM / (1 - MOMENTUM)) / 1000;
  const delta = -Math.sign(d.prog || 0);
  const commit = d.prog !== 0
    && Math.abs(projected) > 0.5
    && Math.sign(projected) === Math.sign(d.prog)
    && canStep(d.axis, delta);
  // 拖拽松手决定要翻过去时，说明文字跟着已经露出来的那张走
  if (commit) captionTargetFor(d.axis, delta);
  springRelease(d.axis, commit ? Math.sign(d.prog) : 0, vel);
}

function onStageClick() {
  // 暗房整面是模糊的，灯箱会把图原样露出来——这一层交互在暗房里关掉。
  if (suppressClick || props.hidden) return;
  openInLightbox();
}

function openInLightbox() {
  const p = photo.value;
  if (!p) return;
  const list = detailPhotos.value.map(({ filename, src, fullSrc, date, name, mono }) => ({
    filename, src, fullSrc, date, name, mono,
  }));
  const el = stageImgEl.value;
  const r = el?.getBoundingClientRect?.();
  const from = r && r.width && r.height
    ? {
      rect: { left: r.left, top: r.top, width: r.width, height: r.height },
      src: el.currentSrc || el.src || '',
      aspect: el.naturalWidth && el.naturalHeight ? el.naturalWidth / el.naturalHeight : r.width / r.height,
      sourceEl: el,
    }
    : null;
  openLightbox(list, viewIndex.value, from);
}

// ── 边缘热区：围着当前格的实测矩形（README §五 2) 的 D 计算）─────────────
function measureCoverBox() {
  const img = stageImgEl.value;
  const stage = stageEl.value;
  if (!img || !stage || !img.getBoundingClientRect().width) return;
  const r = img.getBoundingClientRect();
  const s = stage.getBoundingClientRect();
  coverBox.value = {
    left: r.left - s.left,
    top: r.top - s.top,
    width: r.width,
    height: r.height,
    sw: s.width,
    sh: s.height,
  };
}

function measureSoon() {
  if (measureRaf) return;
  measureRaf = requestAnimationFrame(() => {
    measureRaf = requestAnimationFrame(() => {
      measureRaf = 0;
      measureCoverBox();
    });
  });
}

const zones = computed(() => {
  const b = coverBox.value;
  if (!b || isDetail.value !== true) return null;
  return {
    w: { left: '0px', top: '0px', width: `${Math.max(b.left, 0)}px`, bottom: '0px' },
    e: { left: `${b.left + b.width}px`, top: '0px', right: '0px', bottom: '0px' },
    n: { left: `${b.left}px`, top: '0px', width: `${b.width}px`, height: `${Math.max(b.top, 0)}px` },
    s: { left: `${b.left}px`, top: `${b.top + b.height}px`, width: `${b.width}px`, bottom: '0px' },
  };
});

// ── 落定 400ms 后预取第二圈（Pt：qe = ±2 与对角）────────────────────────
function scheduleRingPrefetch() {
  clearTimeout(settleTimer);
  const entering = isCoverFlightActive() && getCoverFlightMode() === 'enter';
  const delay = PT_DEFER + (entering ? FLIGHT_S * 1000 + HANDOVER_MS : 0);
  settleTimer = setTimeout(() => {
    const warm = () => {
      if (!viewActive || !isDetail.value) return;
      preloadPhoto(activePerson.value, viewIndex.value);
      for (const direction of DIRECTIONS) {
        const next = spatialNeighbor(direction.axis, direction.delta);
        if (next) preloadPhoto(next.person, next.index);
      }
    };
    if (typeof requestIdleCallback === 'function') requestIdleCallback(warm, { timeout: 600 });
    else warm();
  }, delay);
}

// ── 入场：飞行层接管（cb().start + he() 的 waiting 流程）────────────────
function scheduleFlightEnter() {
  if (!isCoverFlightActive()) return;
  if (getCoverFlightMode() !== 'enter') return;
  const token = ++flightEnterToken;
  const [p, idx] = String(getCoverFlightSlug() || '').split('::');
  if (p !== activePerson.value) {
    hideCoverFlight();
    return;
  }
  viewIndex.value = Number(idx) || 0;
  flightMask.value = true;
  nextTick(() => requestAnimationFrame(async () => {
    if (token !== flightEnterToken) return;
    const img = stageEl.value?.querySelector('.ph-cell--cur img') || stageImgEl.value;
    if (img?.decode) await Promise.race([img.decode().catch(() => {}), delay(600)]);
    if (token !== flightEnterToken) return;
    if (!isCoverFlightActive()) {
      stageSrcOverride.value = { key: '', src: '' };
      flightMask.value = false;
      return;
    }
    const el = stageEl.value?.querySelector('.ph-cell--cur img') || stageImgEl.value;
    if (!el) {
      hideCoverFlight();
      flightMask.value = false;
      return;
    }
    measureCoverBox();
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) {
      hideCoverFlight();
      flightMask.value = false;
      return;
    }
    animateCoverFlightTo(
      { left: r.left, top: r.top, width: r.width, height: r.height },
      {
        duration: FLIGHT_S,
        ease: FLIGHT_EASE,
        onComplete: () => {
          flightMask.value = false;
          handOverCoverFlight(HANDOVER_MS, () => {
            stageSrcOverride.value = { key: '', src: '' };
            schedulePhotoWarm(activePerson.value, viewIndex.value);
          });
          measureSoon();
          if (flightPending) {
            const m = flightPending;
            flightPending = null;
            glide(m.axis, m.delta);
          }
        },
      }
    );
  }));
}

// 退场飞行起手：把当前详情图交给飞行层，并让 worker 把同名格吸到视口中心。
// Esc / 返回按钮 / 浏览器后退（路由守卫）共用；解码完成后才换页，避免露出空白飞行层。
// 若是入场飞行途中被打断，直接以飞行层当前矩形续飞，避免画面跳一下。
async function startExitFlight() {
  if (isCoverFlightActive() && getCoverFlightMode() === 'exit') return true;
  returnVeilStarted = performance.now();
  const inFlight = isCoverFlightActive() ? getCoverFlightRect() : null;
  const img = stageImgEl.value;
  const r = inFlight || (img ? img.getBoundingClientRect() : null);
  const slug = `${activePerson.value}::${viewIndex.value}`;
  // 每次退场都重新对中（worker 侧 force focus）；网格还没起过就先记下来。
  // 先把还在缓动中的 zoom 一步落定：详情停留期间 worker 是停的，回来时如果
  // 继续缓动，飞行的终点格子会在 1.1s 里继续变大/变小，落点又对不上。
  if (gridMode.value) {
    if (Math.abs(gridZoom.value - zoomTarget.value) > 0.0005) {
      gridZoom.value = zoomTarget.value;
      postToWorker({ type: 'zoom', zoom: zoomTarget.value, immediate: true });
    }
    postToWorker({ type: 'focus', slug });
  } else pendingFocusSlug = slug;
  if (reducedMotion() || !r || !r.width || !r.height || !gridMode.value) return false;
  const photoEntry = (photoCache.get(activePerson.value) || [])[viewIndex.value] || {};
  const currentSrc = img?.currentSrc || img?.src || getCoverFlightMeta().src || '';
  const src = retainedPhotoSource(activePerson.value,viewIndex.value) || currentSrc || photoEntry.src;
  const started = beginCoverFlight({
    src,
    slug,
    mode: 'exit',
    mono: Boolean(photoEntry.mono),
    rect: { left: r.left, top: r.top, width: r.width, height: r.height },
  });
  if (!started) return false;
  returnLocked.value = true;
  await decodeCoverFlight();
  return isCoverFlightActive() && getCoverFlightMode() === 'exit';
}

async function backToIndex() {
  const started = await startExitFlight();
  if (!started && isCoverFlightActive()) hideCoverFlight();
  if (!started) returnLocked.value = false;
  skipNextPageTransition();
  router.push({ name: indexRouteName.value });
}

// 浏览器后退 / 导航胶囊回目录不走 backToIndex，也要有同一趟回归飞行（README §5.1）
onBeforeRouteLeave(async (to) => {
  mapRef.value?.hideSharedPhoto?.();
  if (isDetail.value && to.name === indexRouteName.value && !isCoverFlightActive()) {
    const started = await startExitFlight();
    if (!started && isCoverFlightActive()) hideCoverFlight();
    if (!started) returnLocked.value = false;
    skipNextPageTransition();
  }
  return true;
});

function onKeydown(e) {
  // 暗房只保留拖动与缩放，不做键盘翻页 / 退场。
  if (props.hidden) return;
  // 地图只能通过点击地点照片回墙；这里把索引的键盘操作让开，不做 Esc 退场。
  if (atlasActive.value) return;
  if (!isDetail.value || !activeAlbum.value) return;
  if (lightboxOpen.value) return;
  if (e.key === 'ArrowRight') { e.preventDefault(); glide('x', 1); }
  else if (e.key === 'ArrowLeft') { e.preventDefault(); glide('x', -1); }
  else if (e.key === 'ArrowDown') { e.preventDefault(); glide('y', 1); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); glide('y', -1); }
  else if (e.key === 'Escape') { e.preventDefault(); backToIndex(); }
}

// 邻格 / 当前张随时补热
watch(viewIndex, (i) => {
  const person = activePerson.value;
  if (!(isCoverFlightActive() && getCoverFlightMode() === 'enter')) schedulePhotoWarm(person, i);
  if (!dDrag) measureSoon();
});

watch(activePerson, () => {
  syncDetailIndex();
  for (let i = 0; i < Math.min(detailPhotos.value.length, 3); i += 1) preloadPhoto(activePerson.value, i);
  scheduleFlightEnter();
  scheduleRingPrefetch();
});

watch(activePhotoName, () => {
  if (!isDetail.value || !activeAlbum.value) return;
  syncDetailIndex();
  scheduleRingPrefetch();
});

watch(isDetail, (toDetail) => {
  if (toDetail) {
    mapRef.value?.hideSharedPhoto?.();
    if (atlasActive.value) { resetGridGather(true);resetGridZoom(); }
    resetReturnVeil();
    returnLocked.value = false;
    suppressClick = false; // 上一次手势的抑制不跨进出延续（keep-alive 缓存作用域）
    // 点封面进来时让索引网格淡出，而不是被 v-show 直接抽走
    if (isCoverFlightActive() && getCoverFlightMode() === 'enter') playEntryFade();
    postToWorker({ type: 'active', active: false });
    updateLensBar();
  } else {
    cancelCatalogFade();
    // 深链直接进详情再回来时索引网格还没建过：补建，init-ok 会把刚看的那张
    // 照片（pendingFocusSlug）放到视口中心。
    if (!worker && !gridFailed.value) nextTick(() => startGrid());
    postToWorker({ type: 'active', active: viewActive });
    updateLensBar();
    trackLens(400);
    playReturnVeil();
    landExitFlight();
    const img = stageImgEl.value;
    if (img) img.style.visibility = '';
  }
});

let releasePhotographyAnchor=null,pageFocalId=null,pageFocal=null;
function photographyAnchor(prepare=false){
  if(isDetail.value&&stageImgEl.value?.isConnected){
    const img=stageImgEl.value;
    if(!img.complete||!img.naturalWidth)return null;
    const r=img.getBoundingClientRect();return {x:r.left,y:r.top,width:r.width,height:r.height,kind:'photography-photo'};
  }
  const box=gridBox.value?.getBoundingClientRect();
  if(gridFailed.value){
    const candidates=[...document.querySelectorAll('.ph-grid:not([hidden]) .ph-card__img')].filter(img=>{
      const r=img.getBoundingClientRect();
      return img.complete&&img.naturalWidth&&r.width>1&&r.height>1&&r.left>=0&&r.top>=0&&r.right<=innerWidth&&r.bottom<=innerHeight;
    });
    const img=candidates[Math.floor(Math.random()*candidates.length)];
    if(!img)return null;
    const r=img.getBoundingClientRect();
    return {x:r.left,y:r.top,width:r.width,height:r.height,kind:'photography-photo',photo:img.closest('button')?.dataset.photoName};
  }
  if(!box||!box.width||!gridMode.value||!worker)return null;
  if(prepare){
    const id=sharedFlight.value?.id;
    if(id!=null&&(pageFocalId!==id||(pageFocal?.rect&&(pageFocal.width!==Math.round(box.width)||pageFocal.height!==Math.round(box.height))))){
      pageFocalId=id;pageFocal=null;postToWorker({type:'page-focal',id});
    }
  }
  if(pageFocal?.unavailable)return {x:box.left,y:box.top,width:box.width,height:box.height,kind:'photography-unavailable'};
  if(!pageFocal?.rect)return null;
  const r=pageFocal.rect;
  return {x:box.left+r.left,y:box.top+r.top,width:r.width,height:r.height,kind:'photography-photo',photo:pageFocal.slug};
}
function activatePhotographyAnchor(){if(!releasePhotographyAnchor)releasePhotographyAnchor=registerPageAnchor('photography',photographyAnchor);}
function deactivatePhotographyAnchor(){releasePhotographyAnchor?.();releasePhotographyAnchor=null;pageFocalId=null;pageFocal=null;}
onMounted(() => {
  activatePhotographyAnchor();
  window.addEventListener('keydown', onKeydown);
  window.addEventListener('resize', scheduleRefreshMeasure);
  document.addEventListener('visibilitychange', onVisibilityChange);
  setImmersive(true);
  setupLensWatchers();
  if (isDetail.value) {
    syncDetailIndex();
    for (let i = 0; i < Math.min(detailPhotos.value.length, 3); i += 1) preloadPhoto(activePerson.value, i);
    scheduleFlightEnter();
    scheduleRingPrefetch();
    stageRo = new ResizeObserver(measureSoon);
    if (stageEl.value) stageRo.observe(stageEl.value);
  } else {
    nextTick(() => startGrid());
  }
});

onActivated(() => {
  activatePhotographyAnchor();
  viewActive = true;
  pageActive.value = true;
  window.addEventListener('keydown', onKeydown);
  window.addEventListener('resize', scheduleRefreshMeasure);
  stageViewport.value = { width: window.innerWidth, height: window.innerHeight };
  measureSoon();
  setImmersive(true);
  if (isDetail.value) {
    for (let i = 0; i < Math.min(detailPhotos.value.length, 3); i += 1) preloadPhoto(activePerson.value, i);
    scheduleFlightEnter();
  } else {
    if (!worker && !gridFailed.value) nextTick(() => startGrid());
    measureRefreshRate();
    if (!isCoverFlightActive()) returnLocked.value = false;
    postToWorker({ type: 'active', active: !atlasActive.value });
    updateLensBar();
    trackLens(800);
    playReturnVeil();
    landExitFlight();
  }
});

onDeactivated(() => {
  deactivatePhotographyAnchor();
  viewActive = false;
  pageActive.value = false;
  atlasEnterToken += 1;
  openAlbumFlightToken += 1;
  focusPaintEpoch += 1;
  pendingFocusPaint?.resolve(null);
  pendingFocusPaint=null;
  pendingFocusReveal?.resolve(false);
  pendingFocusReveal=null;
  postToWorker({type:'reveal-focus',id:focusPaintEpoch});
  pickEpoch += 1;
  flightOpening = false;
  atlasEntering = false;
  mapRef.value?.hideSharedPhoto?.();
  resetGridGather(false);
  // 首次进场只属于“第一次看到这块网格”。离开时作废待播标记：
  // 否则遮罩曾在后台揭开、或用户进场后立刻换页，回来时会把 alpha 归零重播，
  // 上一帧还留在画布上的照片会先消失再淡入 —— 也就是“重新加载”。
  entrancePlayed = true;
  entrancePending = false;
  flightEnterToken += 1;
  resetReturnVeil();
  cancelCatalogFade();
  returnLocked.value = false;
  window.removeEventListener('keydown', onKeydown);
  setImmersive(false);
  stopRefreshMeasure();
  postToWorker({ type: 'active', active: false });
  updateLensBar();
  clearHover();
  cancelAnims();
  dDrag = null;
  setPan('x', 0);
  flightMask.value = false;
  captionOverride.value = null;
  stageSrcOverride.value = { key: '', src: '' };
  const img = stageImgEl.value;
  if (img) img.style.visibility = '';
});

onBeforeUnmount(() => {
  deactivatePhotographyAnchor();
  atlasEnterToken += 1;
  openAlbumFlightToken += 1;
  focusPaintEpoch += 1;
  pendingFocusPaint?.resolve(null);
  pendingFocusPaint=null;
  pendingFocusReveal?.resolve(false);
  pendingFocusReveal=null;
  postToWorker({type:'reveal-focus',id:focusPaintEpoch});
  pickEpoch += 1;
  flightOpening = false;
  atlasEntering = false;
  mapRef.value?.hideSharedPhoto?.();
  resetGridGather(false);
  resetReturnVeil();
  cancelCatalogFade();
  returnLocked.value = false;
  window.removeEventListener('keydown', onKeydown);
  window.removeEventListener('resize', scheduleRefreshMeasure);
  document.removeEventListener('visibilitychange', onVisibilityChange);
  setImmersive(false);
  stopRefreshMeasure();
  teardownWorker();
  releasePhotoSources();
  clearHover();
  cancelAnims();
  clearTimeout(settleTimer);
  stageRo?.disconnect();
  lensHeaderObserver?.disconnect();
  lensHeaderObserver = null;
  lensPillRo?.disconnect();
  lensPillRo = null;
  clearLens();
  clearBlockCursorHot();
});

const pad = (n) => String(n + 1).padStart(2, '0');
const coarsePointer = typeof window !== 'undefined'
  && (window.matchMedia?.('(pointer: coarse)').matches || (navigator.maxTouchPoints || 0) > 0);
const zoomHintLabel = coarsePointer ? 'PINCH TO ZOOM' : 'SCROLL TO ZOOM';
const counterText = computed(() =>
  `${pad(viewIndex.value)} / ${String(detailPhotos.value.length).padStart(2, '0')}`
);
</script>

<template>
  <main class="page active ph-no-scroll" :class="{ 'ph-hidden': hidden }">
    <!-- ══════════ 索引：全屏无限拼贴（参考站首页骨架 fixed inset-0 overflow-hidden bg-paper，无页面 chrome）══════════
         v-show（不是 v-if）：transferControlToOffscreen 之后 canvas 不能被卸载。
         进入详情时立即隐藏，飞行层独占纸面；回归时由纸色 veil 遮住网格重排。 -->
    <section
      ref="catalogEl"
      v-show="!isDetail || catalogLeaving"
      class="ph-catalog"
      :class="{ 'is-return-locked': returnLocked, 'is-fading': catalogLeaving }"
    >
      <!-- data-cursor-move：方块光标在这块面上显示四向箭头（可拖动拼贴） -->
      <div
        v-if="albums.length"
        ref="gridBox"
        class="ph-grid-box"
        data-cursor-move
        :class="{ 'is-live': gridMode, 'is-failed': gridFailed }"
        :style="{ cursor: gridMode ? gridCursor : undefined }"
        @pointerdown="onGridPointerDown"
        @pointermove="onGridPointerMove"
        @pointerup="onGridPointerUp"
        @pointercancel="onGridPointerUp"
      >
        <canvas v-show="!gridFailed" ref="gridCanvas" class="ph-grid-canvas" :class="{ 'is-live': gridMode }" aria-label="Photography collage grid" role="img"></canvas>
      </div>

      <PhotographyMap
        v-if="albums.length"
        ref="mapRef"
        class="ph-atlas-layer"
        :photos="atlasPhotos"
        :active="atlasActive && !isDetail && pageActive"
        :focus-slug="atlasFocusSlug"
        :focus-image="atlasFocusImage"
        :entry-tile-height="wallEntryTileHeight"
        :entry-tile-width="wallEntryTileWidth"
        :return-tile-height="wallReturnTileHeight"
        :return-tile-width="wallReturnTileWidth"
        @return="returnFromAtlas"
        @unlocated="openUnlocatedPhoto"
      />

      <div v-if="!isDetail && !atlasActive" class="ph-zoom-hint" aria-hidden="true">
        {{ zoomHintLabel }} <span>{{ zoomPercent }}</span>
      </div>

      <!-- DOM 回退拼贴：参考站 §3.4 降级分支（inset-0 overflow-auto 图块网格，无文字说明）；
           只在 WebGL 真正失败后才露面。初始化期间先藏住，否则浏览器缓存的回退图会先闪
           一下，再被 worker 接管成空白/重新淡入 —— 看起来就是照片消失后又重载。
           失败时仍留在 DOM 供 SEO / 验收脚本点击 -->
      <div v-if="albums.length" class="ph-grid" :hidden="!gridFailed">
        <figure v-for="t in fallbackTiles" :key="`${t.person}-${t.index}`" class="ph-card">
          <button class="ph-card__hit" type="button"
            :data-photo-person="t.person"
            :data-photo-index="t.index"
            :data-photo-name="t.photoName"
            :aria-label="`${t.name} — photograph ${t.index + 1}`"
            @click="openTile(t, $event)">
            <span class="ph-card__frame">
              <img
                class="ph-card__img"
                :class="{ 'is-mono': t.mono === 1 }"
                :src="t.src"
                :alt="`${t.name} — photograph ${t.index + 1}`"
                decoding="async"
                loading="lazy"
                draggable="false"
              >
            </span>
            <span class="ph-card__meta ph-sr">{{ t.name }} · photo {{ t.index + 1 }}</span>
          </button>
        </figure>
      </div>

      <div v-if="!albums.length" class="ph-empty">
        <span class="ph-empty__en">No Afterimage Yet</span>
        <span class="ph-empty__cn">Upload photos in CMS under the Photography kind</span>
      </div>

    </section>

    <div ref="veilEl" class="ph-return-veil" aria-hidden="true"></div>

    <!-- ══════════ 详情：五层空间网格 ══════════ -->
    <section
      v-if="isDetail && activeAlbum"
      ref="stageEl"
      class="ph-stage"
      :data-current-person="activePerson"
      :data-current-index="viewIndex"
      :data-current-photo="photo?.name"
      @pointerdown="onStagePointerDown"
      @pointermove="onStagePointerMove"
      @pointerup="onStagePointerUp"
      @pointercancel="onStagePointerUp"
    >
      <!-- 参考站详情无顶部 chrome：人名/计数/返回只保留给读屏与验收（sr-only） -->
      <header class="ph-topbar ph-sr">
        <button class="win-header__side" type="button" @click="backToIndex">← afterimage</button>
        <h1 class="ph-person">{{ activeAlbum.name }}</h1>
        <span class="ph-topbar__count">{{ counterText }}</span>
      </header>

      <div class="ph-plane">
        <div
          v-for="c in cells"
          :key="c.key"
          class="ph-cell"
          :class="{ 'ph-cell--cur': c.cur, 'is-masked': c.cur && flightMask }"
          :data-dc="c.dc"
          :data-dr="c.dr"
          :style="cellStyle(c)"
        >
          <!-- ⚠ 每格只用一个 <img>（不要 cur / 邻格两个分支）：
               邻格翻到当前格时同一元素被复用，不会重建解码、闪一帧空白。 -->
          <img
            :ref="(el) => { if (el && c.cur) stageImgEl = el; }"
            class="ph-photo"
            :class="{ 'is-mono': (photoCache.get(c.person) || [])[c.index]?.mono === 1 }"
            :src="stageSrc(c)"
            :style="photoStyle(c.person, c.index)"
            :width="photoSize(c.person, c.index)?.width"
            :height="photoSize(c.person, c.index)?.height"
            :alt="c.cur ? `${c.person} — ${(photoCache.get(c.person) || [])[c.index]?.name || ''}` : ''"
            :aria-hidden="c.cur ? null : 'true'"
            decoding="async"
            draggable="false"
            @click="c.cur && onStageClick()"
            @load="rememberPhotoSize(c.person, c.index, $event.target); measureSoon()"
          >
        </div>
      </div>

      <!-- 边缘热区：贴当前格的实测矩形，目标与首页拼贴的空间邻位一致 -->
      <template v-if="zones && !hidden">
        <button v-if="canStep('x', -1)" class="ph-zone ph-zone--w" type="button"
          :style="zones.w"
          :title="neighborTitle('x', -1)"
          :data-target-person="spatialNeighbor('x', -1)?.person"
          :data-target-index="spatialNeighbor('x', -1)?.index"
          data-cursor-direction="left"
          aria-label="Previous photo" aria-keyshortcuts="ArrowLeft"
          @pointerdown.stop
          @click="glide('x', -1)" />
        <button v-if="canStep('x', 1)" class="ph-zone ph-zone--e" type="button"
          :style="zones.e"
          :title="neighborTitle('x', 1)"
          :data-target-person="spatialNeighbor('x', 1)?.person"
          :data-target-index="spatialNeighbor('x', 1)?.index"
          data-cursor-direction="right"
          aria-label="Next photo" aria-keyshortcuts="ArrowRight"
          @pointerdown.stop
          @click="glide('x', 1)" />
        <button v-if="canStep('y', -1)" class="ph-zone ph-zone--n" type="button"
          :style="zones.n"
          :title="neighborTitle('y', -1)"
          :data-target-person="spatialNeighbor('y', -1)?.person"
          :data-target-index="spatialNeighbor('y', -1)?.index"
          data-cursor-direction="up"
          aria-label="Previous photo" aria-keyshortcuts="ArrowUp"
          @pointerdown.stop
          @click="glide('y', -1)" />
        <button v-if="canStep('y', 1)" class="ph-zone ph-zone--s" type="button"
          :style="zones.s"
          :title="neighborTitle('y', 1)"
          :data-target-person="spatialNeighbor('y', 1)?.person"
          :data-target-index="spatialNeighbor('y', 1)?.index"
          data-cursor-direction="down"
          aria-label="Next photo" aria-keyshortcuts="ArrowDown"
          @pointerdown.stop
          @click="glide('y', 1)" />
      </template>

      <footer class="ph-caption">
        <span class="ph-caption__name">{{ captionPhoto?.author }} · {{ captionPhoto?.name }}</span>
        <span v-if="captionPhoto?.date" class="ph-caption__date">{{ captionPhoto.date }}</span>
      </footer>
    </section>

    <!-- 空态 -->
    <section v-else-if="isDetail" class="win-page">
      <div class="ph-empty">
        <span class="ph-empty__en">Not Found</span>
        <span class="ph-empty__cn">No photography album for “{{ activePerson }}”</span>
        <button class="ph-empty__back" type="button" @click="router.push({ name: 'photography' })">
          ← back to afterimage
        </button>
      </div>
    </section>
  </main>

  <!-- 整页电影噪点：覆盖拼贴、地球地图、详情和地球交接的那张照片；
       Teleport 到 body、z-index 60，压在页面之上但低于固定头部（100），
       所以导航幕布 / 顶部胶囊永远不会被噪点或照片盖住。 -->
  <Teleport to="body">
    <div v-if="pageActive" class="ph-film-grain" aria-hidden="true"></div>
  </Teleport>
</template>

<style scoped>
/* ══ 索引 ═══════════════════════════════════════════════════════════════ */
/* 参考站首页骨架（§2/§3.4）：fixed inset-0 overflow-hidden bg-paper 的全屏画布，
   页面上没有任何 chrome——标题、导语、计数、提示文字全部不存在 */
.ph-catalog {
  position: relative;
  height: 100dvh;
  overflow: hidden;
  background: var(--bg);
}

/* 进入详情的那 ~0.5s：索引网格作为固定覆层叠在详情舞台上方淡出。
   详情舞台自己铺着纸色底，所以视觉上就是网格渐隐到纸面。 */
.ph-catalog.is-fading {
  position: fixed;
  inset: 0;
  z-index: 25;
  pointer-events: none;
  will-change: opacity;
}

.ph-return-veil {
  position: fixed;
  inset: 0;
  z-index: 30;
  pointer-events: none;
  background: var(--bg);
  opacity: 0;
}
.ph-catalog.is-return-locked .ph-grid-box,
.ph-catalog.is-return-locked .ph-grid {
  cursor: default !important;
  user-select: none;
}

/* 暗房：整面索引/详情只加一层模糊；拖拽、滚轮、镜头、飞行都还在，
   CSS filter 不改变命中测试，所以手势与命中仍和摄影主页一致。 */
.ph-no-scroll.ph-hidden .ph-catalog,
.ph-no-scroll.ph-hidden .ph-stage {
  filter: blur(18px) saturate(0.82) contrast(1.02);
}

/* 视觉隐藏但保留给读屏与验收脚本 */
.ph-sr {
  position: absolute !important;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
  border: 0;
}

.ph-grid-box {
  position: relative;
  height: 100dvh;
  overflow: hidden;
  background: var(--bg);
  touch-action: none;
  user-select: none;
  -webkit-user-select: none;
}

.ph-grid-box.is-live {
  cursor: grab;
}

.ph-grid-box.is-failed {
  height: 0;
}

/* 首次进场的逐格显现在 worker 的 shader 里做（mode 3），画布本身不做动画：
   索引进出详情靠 v-show 切换，画布一旦重显就会重播 CSS 动画。 */
.ph-grid-canvas {
  display: block;
  width: 100%;
  height: 100%;
}

.ph-atlas-layer {
  position: absolute;
  inset: 0;
}

.ph-zoom-hint {
  position: absolute;
  left: 36px;
  bottom: 24px;
  z-index: 6;
  display: flex;
  gap: 10px;
  font-family: 'JetBrains Mono', ui-monospace, monospace;
  font-size: 10px;
  letter-spacing: 0.12em;
  color: color-mix(in srgb, var(--text-primary) 30%, transparent);
  pointer-events: none;
}

.ph-zoom-hint span {
  color: var(--text-primary);
}

@media (max-width: 700px) {
  .ph-zoom-hint {
    left: 18px;
    bottom: 16px;
  }
}

/* DOM 回退拼贴：参考站 §3.4 降级分支——inset-0 overflow-auto 的同款几何图块网格 */
.ph-grid {
  --ph-cols: 7;
  --ph-gap: calc(100% * (64 / 216) / var(--ph-cols));
  position: absolute;
  inset: 0;
  overflow: auto;
  overscroll-behavior: none;
  padding: 84px 24px 24px;
  display: grid;
  grid-template-columns: repeat(var(--ph-cols), minmax(0, 1fr));
  gap: var(--ph-gap);
  align-content: start;
}

/* author 的 display:grid 优先级高于 UA 的 [hidden]{display:none}——
   不上这条，worker 接管后回退层会继续叠在 WebGL 画布下面露出第二套照片 */
.ph-grid[hidden] {
  display: none;
}

@media (max-width: 1023px) {
  .ph-grid { --ph-cols: 5; }
}

@media (max-width: 639px) {
  .ph-grid { --ph-cols: 3; }
}

.ph-card {
  margin: 0;
  min-width: 0;
}

.ph-card__hit {
  display: block;
  width: 100%;
  padding: 0;
  border: 0;
  background: none;
  color: inherit;
  text-align: left;
  cursor: zoom-in;
}

.ph-card__frame {
  display: block;
  width: 100%;
  aspect-ratio: 0.7616375206694393;
  overflow: hidden;
  background: color-mix(in srgb, var(--text-primary) 5%, var(--bg));
}

.ph-card__img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
  transition: transform 0.6s var(--ease-glide, cubic-bezier(0.22, 1, 0.36, 1));
}

.ph-card__img.is-mono,
.ph-photo.is-mono {
  filter: grayscale(1);
}

.ph-card__img--pending {
  opacity: 0;
}

/* 参考站降级网格的图块只有 zoom-in 光标，没有缩放/文字反馈（§3.4） */

@media (max-width: 560px) {
  .ph-grid {
    padding: 76px 12px 12px;
  }
}

/* ══ 详情：五层空间网格 ════════════════════════════════════════════════ */
.ph-no-scroll {
  overflow: hidden;
  height: 100dvh;
}

.ph-stage {
  position: relative;
  height: 100dvh;
  background: var(--bg);
  color: var(--text-primary);
  /* 参考站 main：[touch-action:pinch-zoom]，平移由 pointer 事件接管 */
  touch-action: pinch-zoom;
  user-select: none;
  -webkit-user-select: none;
}

/* 顶部 chrome 不存在（参考站 §3.5）：.ph-topbar 已挂 ph-sr，只留给读屏与验收 */

.ph-plane {
  position: absolute;
  inset: 0;
  overflow: hidden;
}

.ph-cell {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  will-change: transform;
}

.ph-cell--cur {
  z-index: 2;
}

.ph-cell.is-masked .ph-photo {
  visibility: hidden;
}

/* 参考站封面显示尺寸（§4.5 sizes 的显示侧对应）：尽量占 80vw×88dvh 内接框 */
.ph-photo {
  max-width: min(80vw, 1500px);
  max-height: 88dvh;
  width: auto;
  height: auto;
  object-fit: contain;
  cursor: zoom-in;
}

/* 四向热区：位置由当前格的实测矩形给出；光标是参考站那种方向箭头 */
.ph-zone {
  position: absolute;
  z-index: 20;
  border: 0;
  padding: 0;
  margin: 0;
  background: none;
  appearance: none;
  -webkit-appearance: none;
}

/* 系统光标是方块光标接管前的兜底；箭头颜色必须跟着主题走，
   否则深色主题下黑箭头压在黑底照片上看不见。 */
.ph-zone--w { cursor: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='28' height='28'%3E%3Cpath d='M17 5 8 14l9 9' fill='none' stroke='%23000' stroke-width='1.6'/%3E%3C/svg%3E") 14 14, w-resize; }
.ph-zone--e { cursor: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='28' height='28'%3E%3Cpath d='M11 5l9 9-9 9' fill='none' stroke='%23000' stroke-width='1.6'/%3E%3C/svg%3E") 14 14, e-resize; }
.ph-zone--n { cursor: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='28' height='28'%3E%3Cpath d='M5 17l9-9 9 9' fill='none' stroke='%23000' stroke-width='1.6'/%3E%3C/svg%3E") 14 14, n-resize; }
.ph-zone--s { cursor: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='28' height='28'%3E%3Cpath d='M5 11l9 9 9-9' fill='none' stroke='%23000' stroke-width='1.6'/%3E%3C/svg%3E") 14 14, s-resize; }

:global(html.dark) .ph-zone--w { cursor: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='28' height='28'%3E%3Cpath d='M17 5 8 14l9 9' fill='none' stroke='%23fff' stroke-width='1.6'/%3E%3C/svg%3E") 14 14, w-resize; }
:global(html.dark) .ph-zone--e { cursor: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='28' height='28'%3E%3Cpath d='M11 5l9 9-9 9' fill='none' stroke='%23fff' stroke-width='1.6'/%3E%3C/svg%3E") 14 14, e-resize; }
:global(html.dark) .ph-zone--n { cursor: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='28' height='28'%3E%3Cpath d='M5 17l9-9 9 9' fill='none' stroke='%23fff' stroke-width='1.6'/%3E%3C/svg%3E") 14 14, n-resize; }
:global(html.dark) .ph-zone--s { cursor: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='28' height='28'%3E%3Cpath d='M5 11l9 9 9-9' fill='none' stroke='%23fff' stroke-width='1.6'/%3E%3C/svg%3E") 14 14, s-resize; }

/* 参考站详情的说明文字：ink-30 小字固定在左下角（bottom-6 left-9，§3.5） */
.ph-caption {
  position: absolute;
  inset: auto auto 24px 36px;
  z-index: 25;
  display: flex;
  align-items: baseline;
  gap: 10px;
  pointer-events: none;
  /* 全局 footer{border-top;padding} 会漏进这个 <footer>，左下角因此多出一条横线 */
  padding: 0;
  border: 0;
  text-align: left;
}

.ph-caption__name {
  font-family: 'JetBrains Mono', ui-monospace, monospace;
  font-size: 11px;
  letter-spacing: 0.12em;
  color: color-mix(in srgb, var(--text-primary) 30%, transparent);
}

.ph-caption__date {
  font-family: 'JetBrains Mono', ui-monospace, monospace;
  font-size: 11px;
  letter-spacing: 0.12em;
  color: color-mix(in srgb, var(--text-primary) 30%, transparent);
}

@media (max-width: 700px) {
  .ph-caption { inset: auto auto 16px 18px; }
}

@media (prefers-reduced-motion: reduce) {
  .ph-card__img { transition: none; }
}

/* ── 空状态 ───────────────────────────────────────────────────────────── */
.ph-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  padding: 120px 16px;
  text-align: center;
}

.ph-empty__en {
  font-family: 'Oswald', sans-serif;
  font-size: 1.3rem;
  letter-spacing: 0.16em;
  text-transform: uppercase;
}

.ph-empty__cn {
  font-family: 'JetBrains Mono', ui-monospace, monospace;
  font-size: 11px;
  letter-spacing: 0.08em;
  color: var(--text-secondary);
}

.ph-empty__back {
  margin-top: 10px;
  border: 0;
  background: none;
  color: var(--text-primary);
  font-family: 'JetBrains Mono', ui-monospace, monospace;
  font-size: 11px;
  letter-spacing: 0.12em;
  cursor: pointer;
  text-decoration: underline;
  text-underline-offset: 4px;
}
</style>

<style>
/* PHOTOGRAPHY 路由（索引全屏拼贴 + 详情单屏空间网格）：整站页脚挂在 main 外面，
   会把文档撑出滚动条——参考站两种骨架都是固定视口，页脚必须让位。
   keep-alive 下 :has(.ph-catalog) 会泄漏到其他页面，所以用生命周期挂 body 类。 */
body.ph-immersive .site-footer {
  display: none;
}

/* 参考站骨架是纯净视口：左下头像塔在这里让位。
   音乐播放器（含进度条 / 展开遮罩）保留 —— 用户需要在摄影页也能控制音乐。 */
body.ph-immersive .author-tower {
  opacity: 0 !important;
  pointer-events: none !important;
  transition: opacity 0.6s ease;
}

/* 整页胶片颗粒：细颗粒贴图按 steps 抖动，不逐帧重画全屏像素。
   用 overlay 混合让明暗两端都吃到颗粒，不把照片整体压暗。 */
.ph-film-grain {
  position: fixed;
  inset: -64px;
  z-index: 60;
  pointer-events: none;
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='180' height='180'%3E%3Cfilter id='g'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.82' numOctaves='3' stitchTiles='stitch'/%3E%3CfeColorMatrix type='saturate' values='0'/%3E%3C/filter%3E%3Crect width='180' height='180' filter='url(%23g)'/%3E%3C/svg%3E");
  background-size: 180px 180px;
  mix-blend-mode: overlay;
  opacity: 0.2;
  will-change: transform;
}

@media (prefers-reduced-motion: no-preference) {
  .ph-film-grain { animation: ph-grain-shift 0.65s steps(1) infinite; }
}

@keyframes ph-grain-shift {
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

@media (prefers-reduced-motion: reduce) {
  .ph-film-grain { animation: none; }
}

/* 暗房里点封面飞向详情时，飞行层是 Teleport 到 body 的，页面自己的 filter 够不到它 */
body.ph-hidden-mode .cover-flight {
  filter: blur(18px) saturate(0.82) contrast(1.02);
}

/* lens 玻璃接管时（README §三 B）：WebGL canvas 就绪 → 关掉导航胶囊的 CSS 玻璃，
   折射由 worker 的 lens shader 画在同一块画面上。 */
.nav-pill.ph-lens-on {
  --nav-blur: none !important;
  background: transparent !important;
}
</style>
