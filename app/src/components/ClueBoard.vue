<script setup>
// 首页：侦探线索图板（完整复刻 mms.inherited.band 首页效果/交互，DOM/CSS 实现）。
//
// 画面：一整块暗色软木板铺满首屏。中央是主人格（THE SUBJECT）档案卡 =「案卷纸堆」，
// 红绳从它散向四张副人格卡（Romantics / Idealist / Advocate / Observer）—— 副人格
// 各代表一个 Echoes 分类；12 张档案线索（每人格 3 张 echo 证据印相）单独钉在板上，
// 各系短绳回所属人格。板上另有两张装饰海报钉片。手电光斑跟着鼠标走，整页压
// grain/dust 双层胶片颗粒。
//
// 交互（对齐参考站 UI/UX）：
// - 入场：黑暗中手电 rough 闪烁点亮（1.75s）→ 前景（绳/钉）淡入 → 纸片从散位落板
//   （2.75s 起随机 power3.inOut）→ 「Drag and Tap」提示层（10s/首触消失）。
// - 板面：按住拖拽平移（速度平滑 25 / 摩擦 5 / 边缘阻尼，grab/grabbing 光标）；
//   点线索进文章；点副人格开 POI 聚焦弹层（暗部 0→1、前景淡出）；点中央案卷开游戏。
// - 配对游戏：12 张证据飞散铺板（相机推近、绳钉淡出、边界收紧），点选同人格的 3 张
//   配对；跨组 → 失误（闪烁 + 镜头 shake）；成组 → 聚拢中心 → 飞向镜头 →
//   成功层（逐词 stagger + PLAY THE FILE）→ 该组卡从板上消失；4 组全完成 →
//   Identity Confirmed 完成层。破案进度会让人格照片去码（像素审查 → 显真容）。
// - 音频（useBoardAudio）：WebAudio 合成，首次手势启用；背景 drone、whoosh（拖拽
//   每 0.35 距离）、纸张点击/悬停、手电闪烁、失误 buzz、成功/完成和弦。
//
// 入场时序接品牌遮罩：等遮罩真正揭开（visible 变 false）再播 —— entered 翻转时
// 遮罩还盖着屏幕 1.3 秒，那时候播等于白播。动画统一动 cb-slot 层（它没有 CSS
// 过渡，不会把 GSAP 的逐帧 transform 拖影），hover 抬起在里层、互不干扰。
// 切走再回来（keep-alive）不重播。
//
// 头部"切换背景封面"开关（useWallPref 的 wallHidden）在这里控制软木纹底、
// 红绳和装饰海报的显隐 —— 关掉就是纯暗底 + 纸片。
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch, reactive } from 'vue';
import gsap from 'gsap';
import { useBrandOverlay } from '../composables/useBrandOverlay.js';
import { useBoardAudio } from '../composables/useBoardAudio.js';
import { useWallPref } from '../composables/useWallPref.js';
import { LOCAL_ASSETS } from '../data/assets.js';
import { blogPosts } from '../data/blogPosts.js';

const { entered: brandEntered, visible: brandVisible, wordmarkOn } = useBrandOverlay();
const { wallHidden } = useWallPref();
const audio = useBoardAudio();

const REDUCED = typeof window !== 'undefined'
  && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

// ── 内容表：中央主人格 + 四张副人格卡 ─────────────────────────────────────
// 副人格与 Echoes 分类一一对应（同 CMS 的文章 category）；fragment 是该人格的
// 代表作，echoes 是同分类的其他几篇（按发布时间倒序取最新），more 跳分类全集。
// x/y 是纸片中心在板面上的百分比坐标（拖拽/桌面布局用）。
function echoesOf(category, excludeSlug, n = 3) {
  return blogPosts
    .filter((p) => String(p.category || '').toUpperCase() === category
      && p.slug !== excludeSlug && p.image && p.image.src)
    .slice(0, n);
}

function firstPara(post) {
  const body = post && post.body;
  const plain = (t) => String(t).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  if (typeof body === 'string') return plain(body).slice(0, 170);
  if (Array.isArray(body)) {
    for (const b of body) {
      const t = typeof b === 'string' ? b : (b && (b.text || b.content)) || '';
      if (plain(t)) return plain(t).slice(0, 170);
    }
  }
  return (post && post.title) || '';
}

const PERSONAS = [
  {
    id: 'romantics', name: 'ROMANTICS', category: 'ROMANTIC',
    fragment: 'romanticist-fragment-i',
    img: '/me/personas/romanticist.jpg',
    x: 20, y: 31, rot: -2.6,
    clueSpots: [{ x: 8, y: 13, rot: -4 }, { x: 33, y: 11, rot: 3 }, { x: 7, y: 46, rot: 2.5 }],
  },
  {
    id: 'idealist', name: 'IDEALIST', category: 'IDEALIST',
    fragment: 'idealist-fragment-ii',
    img: '/me/personas/idealist.jpg',
    x: 80, y: 31, rot: 2.4,
    clueSpots: [{ x: 92, y: 13, rot: 3.5 }, { x: 67, y: 11, rot: -3 }, { x: 93, y: 46, rot: -2.5 }],
  },
  {
    id: 'advocate', name: 'ADVOCATE', category: 'ADVOCATE',
    fragment: 'advocate-fragment-iii',
    img: '/me/personas/advocate.jpg',
    x: 20, y: 69, rot: 2.6,
    clueSpots: [{ x: 33, y: 56, rot: -3 }, { x: 8, y: 87, rot: 3 }, { x: 32, y: 88, rot: -2.5 }],
  },
  {
    id: 'observer', name: 'OBSERVER', category: 'OBSERVER',
    fragment: 'observer-fragment-iv',
    img: '/me/personas/observer.jpg',
    x: 80, y: 69, rot: -2.8,
    clueSpots: [{ x: 67, y: 56, rot: 3 }, { x: 92, y: 87, rot: -3.5 }, { x: 68, y: 88, rot: 2.5 }],
  },
].map((p) => {
  const frag = blogPosts.find((x) => x.slug === p.fragment);
  return {
    ...p,
    poiDesc: firstPara(frag),
    echoes: echoesOf(p.category, p.fragment, 3),
    total: blogPosts.filter((x) => String(x.category || '').toUpperCase() === p.category).length,
  };
});

// 游戏布局（参考站 §4.9 的 em 散位，取 12 个映射到板面百分比；世界坐标 x/z
// ×16/×18 放大铺开，部分卡初始出画 —— 需要拖拽找齐，与参考一致）。
const EM_SPOTS = [
  [0.3, -1.66], [0.385, -0.095], [-2.415, 1.9], // romantics（对应 evd-btk-01..03）
  [0.23, -0.75], [2.2, 1.055], [2.5, -1.2], // idealist（evd-dn-01..03）
  [-1, -0.6], [1.25, -0.5], [0.65, 1.45], // advocate（evd-tb-01-01..03）
  [-0.75, 0.2], [-2.47, -0.6], [2.8, 1.605], // observer（evd-tb-02-01..03）
];

// 档案线索：每个 echo 一张独立的证据印相（单独的档案线索），钉在所属人格卡
// 周围的板面上；不写文字说明，点照片进对应文章。游戏态用 gx/gy 散位。
const CLUES = PERSONAS.flatMap((p, pi) => p.echoes.map((e, i) => {
  const s = p.clueSpots[i] || p.clueSpots[p.clueSpots.length - 1];
  const em = EM_SPOTS[pi * 3 + i] || [0, 0];
  return {
    id: `${p.id}-${i}`,
    group: p.id,
    slug: e.slug,
    img: e.image.src,
    x: s.x, y: s.y, rot: s.rot,
    gx: 50 + em[0] * 16,
    gy: 50 + em[1] * 18,
  };
}));

// 装饰海报（本地静态资源，构建时随 copy-static 进 dist）：
// 档案式文献钉片 —— 直边纸 + 照片印相，钉在板面边缘做氛围，不写字。
// 初始视口只露出一角（拖过去才看全），纯装饰，不承载点击。
const POSTERS = [
  { src: '/me/posters/dead_poets_society.jpg', x: 9, y: 52, rot: -5.5, w: 128 },
  { src: '/me/posters/ok_computer.jpg', x: 91, y: 48, rot: 4.5, w: 128 },
];

// 红绳连线：主人格 → 四张副人格（主线索），两组对角交叉（侦探板的经典走线）；
// 每张档案线索卡再各系一根短绳到所属人格的图钉 —— 每条线索各自独立，
// 不做串链。端点坐标在 layoutStrings() 里按图钉实际位置量出来。
const STRINGS = [
  ['identity', 'romantics'], ['identity', 'idealist'],
  ['identity', 'advocate'], ['identity', 'observer'],
  ['romantics', 'observer'], ['idealist', 'advocate'],
];
for (const c of CLUES) {
  STRINGS.push([c.group, `clue-${c.id}`]);
}

const rootEl = ref(null);
const viewportEl = ref(null);
const planeEl = ref(null);
const shakeEl = ref(null);
const darknessEl = ref(null);
const stringPaths = ref([]);

// ── 游戏/提示/POI 状态 ─────────────────────────────────────────────────────
// mode: board（拖拽浏览）| game（配对中）。phase: idle | playing | success | complete。
const mode = ref('board');
const phase = ref('idle');
const found = reactive(new Set()); // 已配对的人格 id（→ 照片去码）
const goneIds = reactive(new Set()); // 成功返回后从游戏板消失的线索
const selection = ref([]); // 当前选中的线索 id
const activeGroup = ref(null); // 成功层展示的人格
const poiPersona = ref(null); // POI 弹层目标
const tipKind = ref(null); // 'nav' | 'game' | null
let tipTimer = 0;
let gameTipShown = false;

const isGame = computed(() => mode.value === 'game');

function showTip(kind, seconds) {
  tipKind.value = kind;
  clearTimeout(tipTimer);
  tipTimer = setTimeout(() => { tipKind.value = null; }, seconds * 1000);
}

function hideTip() {
  if (!tipKind.value) return;
  clearTimeout(tipTimer);
  tipKind.value = null;
}

// 遮罩揭开才算可演（entered 翻转后遮罩还盖着屏幕 1.3 秒）
const introReady = computed(() => brandEntered.value && !brandVisible.value);

// ── 手电光斑：低分辨率 canvas 画径向光，交给合成器拉伸铺满 ────────────────
// 旧实现是全屏 radial-gradient + CSS 变量定位：指针每动一下都要重绘整屏渐变
// （1440×900@2x ≈ 500 万像素/帧），高刷鼠标下直接掉帧。改成 1/3 分辨率的
// canvas 只画光斑本体（~14 万像素/帧），放大后的模糊正好是柔光。
// canvas 常驻 fixed 铺满视口 —— 屏幕空间效果，坐标就是 clientX/Y，无需换算。
// 事件只记**最新**指针坐标、每个显示帧画一次（rAF 跟着刷新率走，120Hz+ 满帧）；
// 旧写法一帧内只取首个坐标，事件密集时会明显滞后。
const lightCanvas = ref(null);
let lightCtx = null;
let lightW = 0;
let lightH = 0;
let lightRaf = 0;
let lightX = 0; // 目标光心（屏幕 px，最新值）
let lightY = 0;

function sizeLight() {
  const cv = lightCanvas.value;
  if (!cv) return;
  lightW = Math.max(2, Math.round(window.innerWidth / 3));
  lightH = Math.max(2, Math.round(window.innerHeight / 3));
  cv.width = lightW;
  cv.height = lightH;
  lightCtx = cv.getContext('2d');
  // 首帧落在屏幕中上（手机高些），指针进来后就归它接管
  if (!lightX && !lightY) {
    lightX = window.innerWidth * 0.5;
    lightY = window.innerHeight * (window.innerWidth <= 768 ? 0.26 : 0.42);
  }
  paintLight();
}

function paintLight() {
  const ctx = lightCtx;
  if (!ctx) return;
  const s = lightW / Math.max(1, window.innerWidth);
  const x = lightX * s;
  const y = lightY * s;
  const r = 0.42 * Math.max(window.innerWidth, window.innerHeight) * s;
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, 'rgba(255, 236, 194, 0.12)');
  g.addColorStop(0.34, 'rgba(19, 15, 8, 0.15)');
  g.addColorStop(0.62, 'rgba(12, 10, 7, 0.62)');
  g.addColorStop(1, 'rgba(10, 9, 9, 0.88)');
  ctx.clearRect(0, 0, lightW, lightH);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, lightW, lightH);
}

function updateFlashlight(x, y) {
  lightX = x;
  lightY = y;
  if (lightRaf) return;
  lightRaf = requestAnimationFrame(() => {
    lightRaf = 0;
    paintLight();
  });
}

function onPointerMove(e) {
  if (e.pointerType === 'touch') return;
  updateFlashlight(e.clientX, e.clientY);
  if (dragging) dragMove(e);
}

// ── 拖拽平移（参照参考站 DragHead 物理：速度平滑 25 / 摩擦 5 / 边缘阻尼） ──
// pan/limits 用普通对象而不是 ref：拖拽期间每帧都在写，不需要 Vue 响应式
// 通知（模板不读它们，写入只走 applyPan 内联 transform）。
const DRAG_SMOOTHING = 25; // 拖拽速度平滑（参考站 dragSmoothing）
const DRAG_FRICTION = 5; // 松手后速度衰减（dragFriction）
const EDGE_MARGIN = 90; // px，边界阻尼带（dragEdgeMargin 0.75 世界单位的近似）
const WHOOSH_DISTANCE = 62; // px，每拖这么远播一次 whoosh（dragSoundDistance 0.35）
const pan = { x: 0, y: 0 };
const limits = { board: { x: 0, y: 0 }, game: { x: 0, y: 0 } };
let dragging = false;
let dragMoved = false;
let suppressClick = false;
let startX = 0; let startY = 0; let panX0 = 0; let panY0 = 0;
let lastX = 0; let lastY = 0; let lastT = 0;
let velX = 0; let velY = 0; // px/s
let dragDist = 0;
let lastWhoosh = 0;
let inertiaRaf = 0;

const zoom = { v: 1 }; // 游戏推近（focusGamePush 的 2D 近似）

const dragEnabled = computed(() => {
  if (typeof window === 'undefined') return false;
  return window.matchMedia('(min-width: 769px) and (pointer: fine)').matches;
});

function activeLimits() {
  return isGame.value ? limits.game : limits.board;
}

function clampPan() {
  const L = activeLimits();
  pan.x = Math.max(-L.x, Math.min(L.x, pan.x));
  pan.y = Math.max(-L.y, Math.min(L.y, pan.y));
}

function applyPan() {
  const el = planeEl.value;
  if (!el) return;
  // 直接写 transform：走 GPU 合成，不动样式表。
  // （旧写法是 --pan-x/--pan-y CSS 变量 → 每帧整棵子树 style recalc，拖拽必卡）
  el.style.transform = `translate3d(calc(-50% + ${pan.x}px), calc(-50% + ${pan.y}px), 0) scale(${zoom.v})`;
}

function measureLimits() {
  const plane = planeEl.value;
  const vp = viewportEl.value;
  if (!plane || !vp) return;
  limits.board.x = Math.max(0, (plane.offsetWidth - vp.clientWidth) / 2);
  limits.board.y = Math.max(0, (plane.offsetHeight - vp.clientHeight) / 2);
  // 游戏边界收紧（参考站游戏拖拽边界比板面包围盒小得多）
  limits.game.x = limits.board.x * 0.62;
  limits.game.y = limits.board.y * 0.58;
  clampPan();
  applyPan();
  layoutStrings();
}

// 边界阻尼：最后 EDGE_MARGIN 内线性减速，避免硬撞边
function edgeDamp(v, limit) {
  const d = limit - Math.abs(v);
  if (d >= EDGE_MARGIN) return 1;
  return 0.15 + 0.85 * Math.max(0, d / EDGE_MARGIN);
}

function dragStart(e) {
  if (!dragEnabled.value || e.button > 0) return;
  dragging = true;
  dragMoved = false;
  suppressClick = false; // 上一轮拖拽可能没派生 click（pointercancel），别吞到这一轮
  startX = e.clientX; startY = e.clientY;
  panX0 = pan.x; panY0 = pan.y;
  lastX = e.clientX; lastY = e.clientY; lastT = performance.now();
  velX = 0; velY = 0; dragDist = 0;
  cancelAnimationFrame(inertiaRaf);
  // ⚠ setPointerCapture 挪到**过了拖拽阈值**再设：pointerdown 当下就捕获的话，
  // 普通点击的 pointerup/click 派发目标会被重定向，点卡片行为发虚。
}

function dragMove(e) {
  const dx = e.clientX - startX;
  const dy = e.clientY - startY;
  if (!dragMoved && Math.hypot(dx, dy) > window.innerWidth * 0.02) {
    // 阈值 0.02 屏宽（参考站 dragActivationThreshold，1440px ≈ 29px）
    dragMoved = true;
    document.body.classList.add('is-dragging');
    // 捕获指针：拖出视口也继续收 move/up，松手一定回到我们手上
    viewportEl.value?.setPointerCapture?.(e.pointerId);
    hideTip();
  }
  if (!dragMoved) return;
  const now = performance.now();
  const dt = Math.min(Math.max(now - lastT, 1), 50) / 1000;
  const mdx = e.clientX - lastX;
  const mdy = e.clientY - lastY;
  const dampX = edgeDamp(pan.x, activeLimits().x);
  const dampY = edgeDamp(pan.y, activeLimits().y);
  pan.x += mdx * dampX;
  pan.y += mdy * dampY;
  clampPan();
  // 速度平滑：向瞬时速度指数靠拢（lerp 系数 1-exp(-smoothing*dt)）
  const k = 1 - Math.exp(-DRAG_SMOOTHING * dt);
  velX += ((mdx / dt) * dampX - velX) * k;
  velY += ((mdy / dt) * dampY - velY) * k;
  dragDist += Math.hypot(mdx, mdy);
  const speed = Math.hypot(mdx / dt, mdy / dt);
  if (dragDist > WHOOSH_DISTANCE && speed > 90 && now - lastWhoosh > 100) {
    dragDist = 0;
    lastWhoosh = now;
    audio.whoosh();
  }
  lastX = e.clientX; lastY = e.clientY; lastT = now;
  schedulePan();
}

// 拖拽/惯性共用的 rAF 节流：一帧最多落一次 transform
let panRaf = 0;
function schedulePan() {
  if (panRaf) return;
  panRaf = requestAnimationFrame(() => {
    panRaf = 0;
    applyPan();
  });
}

function dragEnd() {
  if (!dragging) return;
  dragging = false;
  document.body.classList.remove('is-dragging');
  if (dragMoved) {
    suppressClick = true;
    if (!REDUCED) startInertia();
  }
  dragMoved = false;
}

// 松手后的惯性：速度按 exp(-friction*dt) 衰减，撞边即停
function startInertia() {
  let prev = performance.now();
  const step = () => {
    const now = performance.now();
    const dt = Math.min((now - prev) / 1000, 0.05);
    prev = now;
    pan.x += velX * dt * edgeDamp(pan.x, activeLimits().x);
    pan.y += velY * dt * edgeDamp(pan.y, activeLimits().y);
    velX *= Math.exp(-DRAG_FRICTION * dt);
    velY *= Math.exp(-DRAG_FRICTION * dt);
    clampPan();
    applyPan();
    if (Math.hypot(velX, velY) > 8) {
      inertiaRaf = requestAnimationFrame(step);
    }
  };
  inertiaRaf = requestAnimationFrame(step);
}

// 拖拽结束后的那一次 click 要吞掉，否则松手就跳页。
// 线索点击也在捕获阶段截胡：RouterLink 的 navigate 是 <a> 的第一个 click
// handler（先于模板 @click 跑），到目标阶段再 preventDefault 已经晚了 ——
// 游戏点选会被导航打断。捕获阶段 stopPropagation 可以让它根本到不了 <a>。
function onClickCapture(e) {
  const skip = suppressClick;
  suppressClick = false;
  if (skip) {
    e.preventDefault();
    e.stopPropagation();
    return;
  }
  const anchor = e.target && e.target.closest ? e.target.closest('.cb-clue') : null;
  if (!anchor) return;
  if (isGame.value) {
    const slot = anchor.closest('[data-clue-id]');
    const c = slot && CLUES.find((x) => x.id === slot.dataset.clueId);
    e.preventDefault();
    e.stopPropagation();
    if (c) interact(c);
  } else {
    audio.paperClick(); // 板面模式：放行 RouterLink 导航，只补纸张声
  }
}

function onPointerDownAny() {
  audio.unlock();
  hideTip();
}

// ── 红绳：按图钉实际位置生成 SVG 路径（带一点垂坠的二次曲线） ───────────────
function layoutStrings() {
  const plane = planeEl.value;
  if (!plane || window.innerWidth <= 768) {
    stringPaths.value = [];
    return;
  }
  const pr = plane.getBoundingClientRect();
  const pts = {};
  plane.querySelectorAll('[data-pin]').forEach((el) => {
    const r = el.getBoundingClientRect();
    pts[el.dataset.pin] = {
      x: r.left + r.width / 2 - pr.left,
      y: r.top + r.height / 2 - pr.top,
    };
  });
  const paths = [];
  for (const [a, b] of STRINGS) {
    const pa = pts[a];
    const pb = pts[b];
    if (!pa || !pb) continue;
    const mx = (pa.x + pb.x) / 2;
    const my = (pa.y + pb.y) / 2 + Math.hypot(pb.x - pa.x, pb.y - pa.y) * 0.06;
    paths.push(`M ${pa.x.toFixed(1)} ${pa.y.toFixed(1)} Q ${mx.toFixed(1)} ${my.toFixed(1)} ${pb.x.toFixed(1)} ${pb.y.toFixed(1)}`);
  }
  stringPaths.value = paths;
}

// ── 入场（参考站 §3.2/§6 时序） ─────────────────────────────────────────────
// 0.5s whoosh + 暗部 1→0（2.5s power2.in）；1.75s 前景（绳/钉）0.3s 淡入 +
// 手电 rough 闪烁点亮（0.5s 抖动 + 稳定）+ 闪烁声；2.75s 起纸片从散位落板
// （随机时长 power3.inOut）；落完清内联样式，交回 CSS/响应式。
let introPlayed = false;
function playIntro() {
  if (introPlayed || !introReady.value) return;
  const root = rootEl.value;
  if (!root) return; // 还没挂载：onMounted 会补一次
  introPlayed = true;
  if (REDUCED) {
    showTip('nav', 10);
    return;
  }
  const light = root.querySelector('.cb-flashlight');
  const strings = root.querySelector('.cb-strings');
  const darkness = darknessEl.value;
  const cards = [...root.querySelectorAll('.cb-slot:not(.cb-slot--polaroid)')];
  const photos = root.querySelectorAll('.cb-slot--polaroid');
  const tl = gsap.timeline();
  // 开场全暗：暗部盖板，手电/前景/纸片都藏起来
  tl.set(darkness, { opacity: 1 }, 0)
    .set(light, { opacity: 0 }, 0)
    .set(strings, { opacity: 0 }, 0)
    .set([...cards, ...photos], { opacity: 0 }, 0);
  // 0.5s：暗部缓慢亮起（power2.in 先慢后快），配 whoosh
  tl.to(darkness, { opacity: 0, duration: 2.5, ease: 'power2.in' }, 0.5)
    .call(() => audio.whoosh(), null, 0.5);
  // 1.75s：前景淡入 0.3s；手电 rough 闪烁点亮
  // ⚠ strings 动完必须 clearProps：留内联 opacity 会永远压过
  //   .is-foreground-off 的类规则（进游戏绳子不淡出的元凶）
  tl.to(strings, { opacity: 1, duration: 0.3, clearProps: 'opacity' }, 1.75);
  tl.to(light, {
    keyframes: { opacity: [0, 0.35, 0.08, 0.6, 0.18, 1], ease: 'none' },
    duration: 0.5,
  }, 1.75)
    .call(() => audio.flicker(), null, 1.75);
  // 2.75s 起：纸片从散位落板（随机时长 power3.inOut）
  const land = (els, spreadY, spreadRot) => {
    tl.fromTo(els,
      { opacity: 0, y: (i) => spreadY * (i % 2 ? 1 : -1), rotation: (i) => spreadRot * (i % 2 ? 1 : -1) },
      {
        opacity: 1, y: 0, rotation: 0,
        duration: () => 0.5 + Math.random() * 0.5,
        stagger: { each: 0.06, from: 'random' },
        ease: 'power3.inOut',
        clearProps: 'transform,opacity',
      }, 2.75);
  };
  land(photos, 40, 7);
  land(cards, 64, 9);
  // 落板后出「Drag and Tap」导航提示（10s 或首触消失）
  tl.call(() => showTip('nav', 10), null, 4.3);
}

watch(introReady, (v) => {
  if (v) playIntro();
}, { immediate: true });

watch(wallHidden, () => {
  nextTick(layoutStrings);
});

// ── 照片去码（像素审查，参考站 censor shader：14 块 / 4fps / morph 0.35） ──
// 小 canvas 降到 14 块宽再像素化放大；每 250ms 用随机源偏移重绘制造"审查块
// 抖动"。组配对成功 → is-off 淡出，真容显影（破案进度改变板面，参考站叙事）。
const censorTimer = { id: 0 };
const censorDraws = new Map(); // canvas -> draw()

function paintCensor(cv, img) {
  if (!cv || !img || !img.naturalWidth) return;
  const blocks = 14;
  const h = Math.max(8, Math.round(blocks * (img.naturalHeight / img.naturalWidth)));
  cv.width = blocks;
  cv.height = h;
  const ctx = cv.getContext('2d');
  const draw = () => {
    const ox = (Math.random() - 0.5) * 2.2;
    const oy = (Math.random() - 0.5) * 2.2;
    ctx.clearRect(0, 0, blocks, h);
    ctx.drawImage(img, ox, oy, img.naturalWidth, img.naturalHeight, 0, 0, blocks, h);
    // 随机挪动约 10% 的块（censorMorph）
    const n = Math.floor(blocks * h * 0.1);
    for (let i = 0; i < n; i++) {
      const sx = Math.floor(Math.random() * blocks);
      const sy = Math.floor(Math.random() * h);
      const dx = Math.floor(Math.random() * blocks);
      const dy = Math.floor(Math.random() * h);
      ctx.drawImage(cv, sx, sy, 1, 1, dx, dy, 1, 1);
    }
  };
  censorDraws.set(cv, draw);
  draw();
}

function initCensors() {
  const root = rootEl.value;
  if (!root) return;
  root.querySelectorAll('canvas.cb-censor').forEach((cv) => {
    const img = cv.parentElement && cv.parentElement.querySelector('img');
    if (img && img.complete) paintCensor(cv, img);
    else if (img) img.addEventListener('load', () => paintCensor(cv, img), { once: true });
  });
  if (!REDUCED && !censorTimer.id) {
    censorTimer.id = setInterval(() => {
      const active = document.querySelectorAll('.cb-poi.is-visible canvas.cb-censor, .cb-paper__shot canvas.cb-censor:not(.is-off)');
      active.forEach((cv) => {
        const draw = censorDraws.get(cv);
        if (draw && cv.width > 2) draw();
      });
    }, 250);
  }
}

// ── 配对游戏状态机（参考站 §4.6/§4.7） ─────────────────────────────────────
function openGame() {
  if (mode.value !== 'board' || poiPersona.value) return;
  audio.unlock();
  audio.uiClick();
  mode.value = 'game';
  phase.value = 'playing';
  selection.value = [];
  hideTip();
  if (!REDUCED) {
    // 相机推近（focusGamePush 的 2D 近似）
    gsap.to(zoom, { v: 1.12, duration: 1.2, ease: 'power4.out', onUpdate: applyPan });
  } else {
    zoom.v = 1.12;
    applyPan();
  }
  clampPan();
  schedulePan();
  if (window.innerWidth > 768) moveClues(true);
  if (!gameTipShown) {
    gameTipShown = true;
    setTimeout(() => showTip('game', 15), 350);
  }
}

function closeGame() {
  if (mode.value !== 'game') return;
  mode.value = 'board';
  phase.value = 'idle';
  selection.value = [];
  hideTip();
  gsap.to(zoom, { v: 1, duration: 0.9, ease: 'power3.out', onUpdate: applyPan });
  if (window.innerWidth > 768) moveClues(false);
  clampPan();
  schedulePan();
}

// 线索卡在板面位/游戏散位之间 FLIP 迁移。位置必须走**响应式绑定**：
// Vue 的 patchStyle 在每次重渲染都会无条件重写 :style 的键，直接改
// slot.style 会被状态更新（mode/selection/…）触发的重渲染冲掉。
// 先量旧位 → 切 gameLayout → nextTick 后量新位 → 里层从旧位滑回去。
const gameLayout = ref(false); // false = 板面位，true = 游戏散位

function moveClues(toGame) {
  const root = rootEl.value;
  if (!root) return;
  const slots = [...root.querySelectorAll('.cb-slot--clue')];
  const before = new Map();
  for (const s of slots) {
    before.set(s.dataset.clueId, s.firstElementChild && s.firstElementChild.getBoundingClientRect());
  }
  gameLayout.value = toGame;
  nextTick(() => {
    for (const s of slots) {
      const inner = s.firstElementChild;
      const b = before.get(s.dataset.clueId);
      if (!inner || !b) continue;
      const a = inner.getBoundingClientRect();
      inner.classList.add('is-anim');
      if (REDUCED) {
        inner.classList.remove('is-anim');
        continue;
      }
      gsap.fromTo(inner,
        { x: b.left - a.left, y: b.top - a.top },
        {
          x: 0, y: 0,
          duration: toGame ? 1.5 + Math.random() * 0.5 : 1.1,
          ease: toGame ? 'power4.out' : 'power3.inOut',
          overwrite: 'auto',
          onComplete() {
            inner.classList.remove('is-anim');
            gsap.set(inner, { clearProps: 'x,y' });
          },
        });
    }
  });
}

function groupOf(id) {
  return id.split('-')[0];
}

function groupSize(group) {
  return CLUES.filter((c) => c.group === group).length;
}

function clueEl(id) {
  return rootEl.value && rootEl.value.querySelector(`[data-clue-id="${id}"] .cb-clue`);
}

function interact(c) {
  hideTip();
  if (phase.value !== 'playing' || goneIds.has(c.id)) return;
  const grp = groupOf(c.id);
  if (found.has(grp)) return; // 已破解的组锁定（参考站整组成功后不可再选）
  const i = selection.value.indexOf(c.id);
  if (i >= 0) {
    selection.value.splice(i, 1);
    audio.paperClick();
    return;
  }
  selection.value = [...selection.value, c.id];
  audio.paperClick();
  // 校验：已选全部属于同一个组，否则失误
  const valid = selection.value.every((id) => groupOf(id) === grp);
  if (!valid) {
    handleMistake();
    return;
  }
  if (selection.value.length === groupSize(grp)) handleSuccess(grp);
}

function handleMistake() {
  const els = selection.value.map(clueEl).filter(Boolean);
  selection.value = [];
  audio.mistake();
  if (REDUCED) return;
  // 自发光抖动（emissiveFlicker 1→0.5，6 次随机 wiggle）
  els.forEach((el) => {
    const glow = el.querySelector('.cb-clue__glow');
    if (glow) {
      gsap.fromTo(glow, { opacity: 0.9 }, {
        opacity: 0.25, duration: 0.08, repeat: 5, yoyo: true,
        ease: 'steps(1)', overwrite: 'auto',
      });
    }
  });
  // 镜头 shake（x 16 次 / y 14 次 wiggle，幅度 ~3px）+ 手电闪烁
  const sh = shakeEl.value;
  if (sh) {
    gsap.fromTo(sh, { x: -3 }, { x: 3, duration: 0.047, repeat: 15, yoyo: true, ease: 'none', overwrite: 'auto' });
    gsap.fromTo(sh, { y: -2 }, { y: 2, duration: 0.053, repeat: 13, yoyo: true, ease: 'none', overwrite: 'auto' });
    gsap.to(sh, { x: 0, y: 0, duration: 0.2, delay: 0.78, overwrite: 'auto' });
  }
  const light = lightCanvas.value;
  if (light) {
    gsap.fromTo(light, { opacity: 1 }, {
      opacity: 0.5, duration: 0.09, repeat: 5, yoyo: true, ease: 'none', overwrite: 'auto',
    });
    gsap.to(light, { opacity: 1, duration: 0.25, delay: 0.55, overwrite: 'auto', clearProps: 'opacity' });
  }
}

function handleSuccess(grp) {
  const p = PERSONAS.find((x) => x.id === grp);
  if (!p) return;
  found.add(grp); // 海报去码：进度立刻反映到板面
  activeGroup.value = p;
  phase.value = 'success';
  audio.duck();
  const els = selection.value.map(clueEl).filter(Boolean);
  const slots = selection.value
    .map((id) => rootEl.value && rootEl.value.querySelector(`[data-clue-id="${id}"]`))
    .filter(Boolean);
  const mobile = window.innerWidth <= 768;
  if (REDUCED) {
    els.forEach((el) => { el.style.opacity = '0'; });
    showSuccessContent();
    return;
  }
  if (mobile) {
    // 手机：不散位不聚拢，就地放大淡出
    els.forEach((el) => {
      el.classList.add('is-anim');
      gsap.to(el, {
        scale: 1.25, opacity: 0, duration: 0.8, ease: 'power2.in', overwrite: 'auto',
        onComplete() { el.classList.remove('is-anim'); },
      });
    });
    gsap.delayedCall(1.0, showSuccessContent);
    return;
  }
  // 桌面：槽位上弹（back.out(2)）→ 里层聚拢中心（power4.inOut）→ 飞向镜头（expo.in）
  const centers = slots.map((s) => ({ x: s.offsetLeft, y: s.offsetTop }));
  const tx = centers.reduce((s, c) => s + c.x, 0) / centers.length;
  const ty = centers.reduce((s, c) => s + c.y, 0) / centers.length;
  slots.forEach((slot, i) => {
    const el = slot.firstElementChild;
    if (!el) return;
    el.classList.add('is-anim');
    // 弹起动槽位的 transform（translate 居中不受影响），聚拢动里层，互不抢
    gsap.to(slot, { y: -26, duration: 0.75, ease: 'back.out(2)', overwrite: 'auto' });
    gsap.to(slot, { y: 0, duration: 0.4, delay: 1.9, overwrite: 'auto', clearProps: 'transform' });
    gsap.to(el, {
      x: tx - centers[i].x, y: ty - centers[i].y, rotation: 0,
      duration: 1.2 + Math.random() * 0.5,
      ease: 'power4.inOut',
      overwrite: 'auto',
    }, 0.25);
    gsap.to(el, {
      scale: 3.2, opacity: 0,
      duration: 1.5, delay: 1.8, ease: 'expo.in', overwrite: 'auto',
      onComplete() {
        el.classList.remove('is-anim');
        gsap.set(el, { clearProps: 'transform,opacity' });
      },
    });
    const glow = el.querySelector('.cb-clue__glow');
    if (glow) gsap.to(glow, { opacity: 0.55, duration: 1, delay: 0.25, ease: 'power2.out', overwrite: 'auto' });
  });
  audio.whoosh();
  // 成功层内容在聚拢飞出后出现（参考站 ~2.95s）
  gsap.delayedCall(2.95, showSuccessContent);
}

function showSuccessContent() {
  audio.success();
  nextTick(() => {
    const root = rootEl.value;
    if (!root) return;
    const chars = root.querySelectorAll('.cb-success .cb-ch');
    const small = root.querySelector('.cb-success .cb-success__kicker');
    if (small) {
      gsap.fromTo(small, { opacity: 0 }, { opacity: 1, duration: 0.4, ease: 'power2.out' });
    }
    if (chars.length && !REDUCED) {
      gsap.set(chars, { opacity: 0.25, stagger: { each: 0.025 } });
      gsap.to(chars, { opacity: 1, stagger: { each: 0.025 }, duration: 1.25, ease: 'power2.out' });
    }
  });
}

// 成功层返回：该组卡从游戏板消失（越玩越空）；4 组齐 → 完成层
function successContinue() {
  audio.uiClick();
  selection.value.forEach((id) => goneIds.add(id));
  selection.value = [];
  audio.unduck();
  if (found.size >= PERSONAS.length) {
    phase.value = 'success-done';
    gsap.delayedCall(0.75, () => {
      // 期间可能已经用 × 退出游戏，别再弹完成层
      if (mode.value === 'game' && phase.value === 'success-done') {
        phase.value = 'complete';
        audio.complete();
      }
    });
    return;
  }
  phase.value = 'playing';
}

// 从完成层/游戏关闭回板面：进度保留（去码状态），卡回板位可再玩
function exitToBoard() {
  audio.uiClick();
  selection.value = [];
  goneIds.clear();
  phase.value = 'idle';
  audio.unduck();
  closeGame();
}

const splitChars = (text) => [...String(text || '')];

// ── POI 聚焦弹层（参考站 §4.7/§4.8：暗部 0→1、前景淡出、弹层） ─────────────
function openPoi(p) {
  if (isGame.value) return;
  audio.unlock();
  audio.uiClick();
  poiPersona.value = p;
  hideTip();
  nextTick(() => {
    const root = rootEl.value;
    if (!root) return;
    const cv = root.querySelector('.cb-poi canvas.cb-censor');
    const img = root.querySelector('.cb-poi img');
    if (cv && img) {
      if (img.complete) paintCensor(cv, img);
      else img.addEventListener('load', () => paintCensor(cv, img), { once: true });
    }
  });
}

function closePoi() {
  if (!poiPersona.value) return;
  audio.uiClick();
  poiPersona.value = null;
}

// POI 聚焦的暗部动画（focusDarknessFactor 0→1 / 退场 1→0）
watch(poiPersona, (p, prev) => {
  const darkness = darknessEl.value;
  if (!darkness || REDUCED) return;
  if (p && !prev) {
    gsap.to(darkness, { opacity: 0.78, duration: 0.3, ease: 'power3.out', overwrite: 'auto' });
    gsap.to(lightCanvas.value, { opacity: 0.3, duration: 0.3, ease: 'power3.out', overwrite: 'auto' });
  } else if (!p && prev) {
    gsap.to(darkness, { opacity: 0, duration: 1, ease: 'power3.out', overwrite: 'auto' });
    gsap.to(lightCanvas.value, { opacity: 1, duration: 1, ease: 'power3.out', overwrite: 'auto', clearProps: 'opacity' });
  }
});

// 完成层文字动画
watch(phase, (p) => {
  if (p !== 'complete') return;
  nextTick(() => {
    const root = rootEl.value;
    if (!root) return;
    const chars = root.querySelectorAll('.cb-complete .cb-ch');
    if (chars.length && !REDUCED) {
      gsap.set(chars, { opacity: 0.25, stagger: { each: 0.025 } });
      gsap.to(chars, { opacity: 1, stagger: { each: 0.025 }, duration: 1.25, ease: 'power2.out' });
    }
  });
});

// ── 生命周期 ───────────────────────────────────────────────────────────────
let resizeTimer = 0;
function onResize() {
  sizeLight();
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(measureLimits, 150);
}

onMounted(() => {
  playIntro(); // immediate watch 触发时还没挂载，这里补一次
  sizeLight();
  measureLimits();
  initCensors();
  window.addEventListener('resize', onResize);
  const vp = viewportEl.value;
  vp?.addEventListener('pointermove', onPointerMove);
  vp?.addEventListener('pointerdown', dragStart);
  vp?.addEventListener('pointerdown', onPointerDownAny);
  vp?.addEventListener('pointerup', dragEnd);
  vp?.addEventListener('pointercancel', dragEnd);
  vp?.addEventListener('click', onClickCapture, true);
  // 图片解码会改变拍立得占位高度，等一帧再量一次红绳
  window.addEventListener('load', onResize, { once: true });
});

onBeforeUnmount(() => {
  cancelAnimationFrame(inertiaRaf);
  cancelAnimationFrame(lightRaf);
  cancelAnimationFrame(panRaf);
  clearTimeout(resizeTimer);
  clearTimeout(tipTimer);
  clearInterval(censorTimer.id);
  document.body.classList.remove('is-dragging');
  window.removeEventListener('resize', onResize);
  const vp = viewportEl.value;
  vp?.removeEventListener('pointermove', onPointerMove);
  vp?.removeEventListener('pointerdown', dragStart);
  vp?.removeEventListener('pointerdown', onPointerDownAny);
  vp?.removeEventListener('pointerup', dragEnd);
  vp?.removeEventListener('pointercancel', dragEnd);
  vp?.removeEventListener('click', onClickCapture, true);
});

const cardStyle = (card) => ({
  left: `${card.x}%`,
  top: `${card.y}%`,
});

const clueStyle = (c) => ({
  left: `${gameLayout.value ? c.gx : c.x}%`,
  top: `${gameLayout.value ? c.gy : c.y}%`,
});

const photoStyle = (photo) => ({
  left: `${photo.x}%`,
  top: `${photo.y}%`,
  width: `${photo.w}px`,
  '--rot': `${photo.rot}deg`,
});
</script>

<template>
  <section
    ref="rootEl"
    class="clue-board"
    :class="{
      'is-on': introReady,
      'is-wall-off': wallHidden,
      'is-game': isGame,
      'is-foreground-off': isGame || !!poiPersona,
    }"
  >
    <!-- 板面视口：固定一屏高，里面的大平面可拖拽平移 -->
    <div ref="viewportEl" class="cb-viewport">
      <div ref="shakeEl" class="cb-shake">
        <div ref="planeEl" class="cb-plane">
          <!-- 软木纹底 + 红绳（都在平面里，跟着平移） -->
          <div class="cb-board-bg" aria-hidden="true" />
          <svg class="cb-strings" aria-hidden="true">
            <path v-for="(d, i) in stringPaths" :key="i" :d="d" />
          </svg>

          <!-- 装饰海报 -->
          <div
            v-for="poster in POSTERS"
            :key="poster.src"
            class="cb-slot cb-slot--polaroid"
            :style="photoStyle(poster)"
            aria-hidden="true"
          >
            <div class="cb-photo">
              <div class="cb-photo__polaroid">
                <img :src="poster.src" alt="" loading="lazy" decoding="async" draggable="false">
              </div>
            </div>
          </div>

          <!-- 中央主人格卡 = 案卷纸堆：点开配对游戏（参考站点击中央证据堆） -->
          <div
            class="cb-slot cb-slot--identity"
            :style="{ left: '50%', top: '46%' }"
            role="button"
            tabindex="0"
            aria-label="Open the case"
            @click="openGame"
            @keydown.enter="openGame"
          >
            <div class="cb-card" style="--rot: -1.2deg">
              <span class="cb-pin" data-pin="identity" aria-hidden="true" />
              <div class="cb-paper cb-paper--identity">
                <div class="cb-paper__shot">
                  <img
                    :src="LOCAL_ASSETS.individuationPhoto"
                    alt=""
                    width="960"
                    height="1280"
                    loading="eager"
                    decoding="async"
                    draggable="false"
                  >
                </div>
                <div class="cb-paper__body">
                  <span class="cb-wordmark" :class="{ 'is-on': wordmarkOn }">LIVEINPASSION</span>
                  <div class="cb-paper__links">
                    <RouterLink class="cb-paper__open" to="/me" @click.stop>OPEN PROFILE →</RouterLink>
                    <span class="cb-paper__open cb-paper__open--case">OPEN THE CASE →</span>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <!-- 四张副人格卡：点开 POI 聚焦弹层（游戏态禁点） -->
          <div
            v-for="p in PERSONAS"
            :key="p.id"
            class="cb-slot"
            :class="`cb-slot--${p.id}`"
            :style="cardStyle(p)"
            role="button"
            tabindex="0"
            :aria-label="`Open ${p.name} file`"
            @click="openPoi(p)"
            @keydown.enter="openPoi(p)"
          >
            <div class="cb-card" :style="{ '--rot': `${p.rot}deg` }">
              <span class="cb-pin" :data-pin="p.id" aria-hidden="true" />
              <div class="cb-paper cb-paper--persona">
                <div class="cb-paper__shot">
                  <img class="cb-persona__photo" :src="p.img" alt="" loading="lazy" decoding="async" draggable="false">
                  <!-- 像素审查层：配对成功前盖住真容 -->
                  <canvas class="cb-censor" :class="{ 'is-off': found.has(p.id) }" aria-hidden="true" />
                </div>
                <div class="cb-paper__body">
                  <h2 class="cb-persona__name">{{ p.name }}</h2>
                  <span class="cb-paper__open">ALL {{ p.total }} ECHOES →</span>
                </div>
              </div>
            </div>
          </div>

          <!-- 档案线索：每个 echo 一张独立的证据印相；板面点进文章，游戏态点选配对 -->
          <div
            v-for="(c, i) in CLUES"
            :key="c.id"
            class="cb-slot cb-slot--clue"
            :class="{ 'cb-slot--alt': i % 2 === 1 }"
            :data-clue-id="c.id"
            :style="clueStyle(c)"
          >
            <RouterLink
              class="cb-clue"
              :class="{
                'is-sel': selection.includes(c.id),
                'is-gone': goneIds.has(c.id),
              }"
              :to="`/echoes/${c.slug}`"
              :style="{ '--rot': `${c.rot}deg` }"
              @mouseenter="audio.hoverTick()"
            >
              <span class="cb-pin cb-pin--sm" :data-pin="`clue-${c.id}`" aria-hidden="true" />
              <span class="cb-clue__glow" aria-hidden="true" />
              <img :src="c.img" alt="" loading="lazy" decoding="async" draggable="false">
            </RouterLink>
          </div>
        </div>
      </div>

      <!-- 手电遮罩：低分辨率 canvas 画径向光，合成器拉伸铺满（见 paintLight） -->
      <canvas ref="lightCanvas" class="cb-flashlight" aria-hidden="true" />
      <!-- 入场暗部 + POI 聚焦暗部（GSAP 动 opacity） -->
      <div ref="darknessEl" class="cb-darkness" aria-hidden="true" />
      <div class="cb-vignette" aria-hidden="true" />
      <!-- Film Grain：细颗粒 + 尘点两层，参考站后处理的 grain/dust（固定视口，整页覆盖） -->
      <div class="cb-grain" aria-hidden="true" />
      <div class="cb-dust" aria-hidden="true" />
    </div>

    <!-- 游戏关闭按钮（参考站 game-modal__close） -->
    <button
      v-if="isGame"
      class="cb-game-close"
      type="button"
      aria-label="Back to the board"
      @click="exitToBoard"
    >
      <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
        <path d="M5 5 L19 19 M19 5 L5 19" stroke="currentColor" stroke-width="1.6" fill="none" />
      </svg>
    </button>

    <!-- 提示层（参考站 tips-overlay：底部渐变 + 1:1 图标 + 等宽大写标签） -->
    <div class="cb-tips" :class="{ 'is-visible': !!tipKind }" aria-hidden="true">
      <div class="cb-tips__bg" />
      <div class="cb-tips__layer" :class="{ 'is-visible': !!tipKind }">
        <svg v-if="tipKind === 'nav'" class="cb-tips__icon" viewBox="0 0 64 64">
          <g class="cb-tips__drag">
            <circle cx="32" cy="32" r="5.5" fill="#fffdf6" />
            <path d="M16 32 H24 M40 32 H48" stroke="#fffdf6" stroke-width="2" stroke-linecap="round" />
            <path d="M20 27 L15 32 L20 37 M44 27 L49 32 L44 37" stroke="#fffdf6" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round" />
          </g>
        </svg>
        <svg v-else-if="tipKind === 'game'" class="cb-tips__icon" viewBox="0 0 64 64">
          <circle cx="17" cy="42" r="5" fill="#fffdf6" />
          <circle cx="47" cy="22" r="5" fill="#fffdf6" />
          <path class="cb-tips__tie" d="M21 39 Q33 32 43 25" stroke="#7e211d" stroke-width="2.4" fill="none" stroke-linecap="round" />
        </svg>
        <p class="cb-tips__text">
          <span v-if="tipKind === 'nav'">Drag and Tap</span>
          <span v-else>Drag to explore and tap the pieces of evidence to connect them. Find every match to complete the case.</span>
        </p>
      </div>
    </div>

    <!-- 成功层（参考站 success-layer：上块 37.5lvh 底对齐 + 下块 25lvh 间隔） -->
    <div
      class="cb-success"
      :class="{ 'is-visible': phase === 'success' && !!activeGroup }"
      :aria-hidden="phase !== 'success'"
    >
      <div class="cb-success__content">
        <div class="cb-success__top">
          <div class="cb-success__kicker label-small">Identity Confirmed</div>
          <h3 class="cb-success__title">
            <span v-for="(ch, i) in splitChars(activeGroup && activeGroup.name)" :key="i" class="cb-ch">{{ ch === ' ' ? ' ' : ch }}</span>
          </h3>
        </div>
        <div class="cb-success__bottom">
          <p class="cb-success__desc">
            <span v-for="(ch, i) in splitChars('You\'ve matched every clue. Now read the case from the other side.')" :key="i" class="cb-ch">{{ ch === ' ' ? ' ' : ch }}</span>
          </p>
          <RouterLink
            class="cb-success__cta"
            :to="{ path: '/echoes', query: { cat: activeGroup && activeGroup.category } }"
            @click="successContinue"
          >
            PLAY THE FILE
          </RouterLink>
          <button class="cb-success__back" type="button" @click="successContinue">BACK TO THE BOARD</button>
        </div>
      </div>
    </div>

    <!-- 完成层（参考站 complete-layer：title + message + 图标位 + tips） -->
    <div class="cb-complete" :class="{ 'is-visible': phase === 'complete' }" :aria-hidden="phase !== 'complete'">
      <div class="cb-complete__content">
        <h3 class="cb-complete__title">
          <span v-for="(ch, i) in splitChars('Identity Confirmed')" :key="i" class="cb-ch">{{ ch === ' ' ? ' ' : ch }}</span>
        </h3>
        <p class="cb-complete__text">The board has been fully resolved. All faces have been identified. Every piece of evidence is now in place.</p>
        <div class="cb-complete__stamp" aria-hidden="true">CASE CLOSED</div>
        <p class="cb-complete__text cb-complete__text--tips">Explore the board to discover what's been revealed.</p>
        <button class="cb-success__back" type="button" @click="exitToBoard">BACK TO THE BOARD</button>
      </div>
    </div>

    <!-- POI 弹层（参考站 poi-modal：桌面双栏 / 手机图片置顶 + 渐变） -->
    <div class="cb-poi" :class="{ 'is-visible': !!poiPersona }" :aria-hidden="!poiPersona">
      <button class="cb-poi__close" type="button" aria-label="Close" @click="closePoi">
        <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
          <path d="M5 5 L19 19 M19 5 L5 19" stroke="currentColor" stroke-width="1.6" fill="none" />
        </svg>
      </button>
      <div v-if="poiPersona" class="cb-poi__content">
        <div class="cb-poi__image">
          <img :src="poiPersona.img" alt="" draggable="false">
          <canvas class="cb-censor" :class="{ 'is-off': found.has(poiPersona.id) }" aria-hidden="true" />
          <div class="cb-poi__gradient" aria-hidden="true" />
        </div>
        <div class="cb-poi__text">
          <div class="cb-poi__label">PERSON OF INTEREST // {{ found.has(poiPersona.id) ? 'IDENTIFIED' : 'SEALED' }}</div>
          <h2 class="cb-poi__title">{{ poiPersona.name }}</h2>
          <p class="cb-poi__desc">{{ poiPersona.poiDesc }}</p>
          <div class="cb-poi__separator" aria-hidden="true" />
          <div class="cb-poi__links">
            <RouterLink class="cb-poi__cta" :to="`/echoes/${poiPersona.fragment}`" @click="closePoi">READ THE FRAGMENT →</RouterLink>
            <RouterLink class="cb-poi__cta" :to="{ path: '/echoes', query: { cat: poiPersona.category } }" @click="closePoi">
              ALL {{ poiPersona.total }} ECHOES →
            </RouterLink>
          </div>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.clue-board {
  position: relative;
  min-height: 100vh;
  min-height: 100svh;
  background: #0a0909;
  overflow: hidden;
  /* 暗房调子是这块板自带的，不跟站点明暗主题走（同 PROJECTION 整屏黑场） */
  color: #fffdf6;
  /* 整板禁选：拖拽从这里起手，选区锚点落在板内就会整页拉出文本选择 */
  user-select: none;
  -webkit-user-select: none;
}

.cb-viewport {
  position: relative;
  width: 100%;
  height: 100vh;
  height: 100svh;
  overflow: hidden;
  cursor: grab;
  touch-action: pan-y;
}

.is-dragging .cb-viewport,
.cb-viewport:active {
  cursor: grabbing;
}

/* shake 层：失误时镜头抖动（GSAP x/y wiggle），不和平移 transform 抢 */
.cb-shake {
  position: absolute;
  inset: 0;
}

/* 大平面：比视口大一圈，才有得拖。定位由 applyPan 写内联 transform
   （GPU 合成路径），这里的 transform 只是 JS 落第一帧前的默认值 */
.cb-plane {
  position: absolute;
  left: 50%;
  top: 50%;
  width: max(130vw, 1560px);
  height: max(124vh, 1040px);
  transform: translate3d(-50%, -50%, 0);
  will-change: transform;
}

.cb-board-bg {
  position: absolute;
  inset: 0;
  opacity: 1;
  transition: opacity 0.5s ease;
  background-color: #2a2723;
  background-image:
    radial-gradient(ellipse 70% 55% at 28% 18%, rgba(255, 238, 200, 0.07), transparent 65%),
    radial-gradient(ellipse 60% 50% at 78% 82%, rgba(0, 0, 0, 0.35), transparent 70%),
    repeating-linear-gradient(91deg, rgba(0, 0, 0, 0.16) 0 2px, transparent 2px 9px),
    repeating-linear-gradient(3deg, rgba(255, 255, 255, 0.022) 0 1px, transparent 1px 6px),
    repeating-linear-gradient(178deg, rgba(0, 0, 0, 0.1) 0 3px, transparent 3px 14px);
}

.is-wall-off .cb-board-bg {
  opacity: 0;
}

/* ── 红绳 ──────────────────────────────────────────────────────────── */
/* z-index 4：绳子压在纸片之上（参考站红绳从证据纸堆上跨过），
   这样卡内 echoes 之间的线索连线才看得见；pointer-events 不挡点击 */
.cb-strings {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  overflow: visible;
  pointer-events: none;
  z-index: 4;
  opacity: 1;
  transition: opacity 0.3s ease;
}

/* 进游戏/POI：前景（绳/钉）整体淡出（参考站 0.1s 出 0.3s 回） */
.is-foreground-off .cb-strings {
  opacity: 0;
  transition-duration: 0.1s;
}

.cb-strings path {
  fill: none;
  stroke: #7e211d;
  stroke-width: 2.2;
  stroke-linecap: round;
  filter: drop-shadow(0 2px 3px rgba(0, 0, 0, 0.55));
  opacity: 0.9;
}

.is-wall-off .cb-strings {
  opacity: 0;
}

/* ── 装饰海报：档案式文献钉片（直边纸 + 照片印相 + 打字机题注） ────── */
.cb-photo {
  transform: rotate(var(--rot, 0deg));
  pointer-events: none;
  transition: opacity 0.5s ease;
}

.is-wall-off .cb-photo {
  opacity: 0 !important;
}

.cb-photo__polaroid {
  padding: 8px;
  background:
    radial-gradient(ellipse 95% 75% at 22% 10%, rgba(255, 252, 240, 0.45), transparent 62%),
    linear-gradient(158deg, #f2ebd8 0%, #e9e0c5 60%, #ddd2b2 100%);
  border: 1px solid rgba(38, 33, 26, 0.55);
  box-shadow:
    inset 0 0 0 4px #f2ebd8,
    inset 0 0 0 5px rgba(38, 33, 26, 0.26),
    0 12px 20px rgba(0, 0, 0, 0.5);
}

.cb-photo__polaroid img {
  display: block;
  width: 100%;
  aspect-ratio: 3 / 4;
  object-fit: cover;
  border: 1px solid rgba(38, 33, 26, 0.45);
  filter: grayscale(1) contrast(1.18) brightness(0.9) sepia(0.16);
}


/* ── 档案纸片 ──────────────────────────────────────────────────────── */
/* 定位统一放 cb-slot（绝对定位 + left/top 百分比）。
   ⚠ 居中用独立的 translate 属性、不是 transform：GSAP 入场动画写的是
   transform，两者互不覆盖 —— 若居中也放 transform，动画期间纸片会整体
   偏出半个身位。hover 抬起在里层 cb-card 上，同样不冲突。 */
.cb-slot {
  position: absolute;
  width: clamp(230px, 19vw, 300px);
  translate: -50% -50%;
  z-index: 1;
}

/* 线索卡比人格卡小一圈（证据印相的体量） */
.cb-slot--clue {
  width: clamp(112px, 9.5vw, 150px);
}

.cb-slot--identity {
  width: clamp(240px, 21vw, 320px);
  z-index: 2;
  cursor: pointer;
}

.cb-slot:has(.cb-card:hover),
.cb-slot:has(.cb-card:focus-visible) {
  z-index: 3;
}

.cb-card {
  display: block;
  text-decoration: none;
  color: inherit;
  transform: rotate(var(--rot, 0deg));
  /* 只过渡 transform（GPU 合成）。阴影由 .cb-paper 的 box-shadow 承担 ——
     不再用 filter: drop-shadow：带 filter 的元素一旦有子内容重绘就要整张
     重栅格化，逐帧做就是 hover 卡顿的元凶。 */
  transition: transform 0.45s cubic-bezier(0.22, 1, 0.36, 1);
  outline-offset: 6px;
}

.cb-card:hover,
.cb-card:focus-visible {
  transform: rotate(calc(var(--rot, 0deg) * 0.35)) translateY(-10px);
}

.cb-card:hover .cb-paper,
.cb-card:focus-visible .cb-paper {
  box-shadow:
    inset 0 0 0 4px #f3ecd8,
    inset 0 0 0 5px rgba(38, 33, 26, 0.35),
    0 26px 34px rgba(0, 0, 0, 0.62);
}

/* 金色图钉 */
.cb-pin {
  position: absolute;
  left: 50%;
  top: -7px;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  transform: translateX(-50%);
  background:
    radial-gradient(circle at 34% 28%, #f8e7b2 0%, #d3a94f 42%, #8e6c22 74%, #6a4c14 100%);
  box-shadow:
    0 2px 3px rgba(0, 0, 0, 0.55),
    0 7px 12px rgba(0, 0, 0, 0.4);
  z-index: 2;
  transition: opacity 0.3s ease;
}

.is-foreground-off .cb-pin {
  opacity: 0;
  transition-duration: 0.1s;
}

.cb-card:hover .cb-pin {
  background:
    radial-gradient(circle at 34% 28%, #fff3cd 0%, #e2bd66 42%, #9a7727 74%, #6a4c14 100%);
}

/* 纸身：参考站的档案卷宗样式 —— 直边文档纸（不做皱纸/撕边），
   石墨调照片作为"贴档照片"嵌在纸面上部，深墨打字机字排在下面。
   双线文档框（外框 + 内细线）是卷宗/档案纸的典型装帧。 */
.cb-paper {
  position: relative;
  display: flex;
  flex-direction: column;
  background:
    radial-gradient(ellipse 95% 75% at 22% 10%, rgba(255, 252, 240, 0.5), transparent 62%),
    linear-gradient(158deg, #f3ecd8 0%, #eae0c6 58%, #ded2b2 100%);
  border: 1px solid rgba(38, 33, 26, 0.55);
  box-shadow:
    inset 0 0 0 4px #f3ecd8,
    inset 0 0 0 5px rgba(38, 33, 26, 0.35),
    0 14px 22px rgba(0, 0, 0, 0.55);
  color: #26211a;
}

.cb-paper__shot {
  position: relative;
  overflow: hidden;
  margin: 16px 18px 4px;
  background: #c9bda0;
  border: 1px solid rgba(38, 33, 26, 0.55);
  box-shadow: 0 3px 8px rgba(0, 0, 0, 0.25);
}

.cb-paper__shot img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: 50% 42%;
  /* 肖像往铅笔画方向推：去色、提对比提亮、微暖调，落在米色纸上像石墨 */
  filter: grayscale(1) contrast(1.15) brightness(1.22) sepia(0.12);
}

/* 像素审查层（参考站 censor shader）：14 块像素化的抖动马赛克，
   组配对成功后淡出显真容。滤镜与底层照片一致，免得审查块白得突兀 */
.cb-censor {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  image-rendering: pixelated;
  image-rendering: crisp-edges;
  filter: grayscale(1) contrast(1.12) brightness(1.02) sepia(0.12);
  opacity: 1;
  transition: opacity 0.6s ease;
  pointer-events: none;
}

.cb-censor.is-off {
  opacity: 0;
}

.cb-paper__body {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 12px 18px 16px;
}

.cb-paper--persona .cb-paper__shot {
  aspect-ratio: 4 / 3;
}

.cb-paper--identity .cb-paper__shot {
  aspect-ratio: 5 / 6;
}

.cb-paper--identity .cb-paper__shot img {
  object-position: 50% 38%;
}

.cb-persona__name {
  margin: 0;
  font-family: 'Oswald', sans-serif;
  font-weight: 600;
  font-size: clamp(21px, 1.8vw, 27px);
  line-height: 1.02;
  letter-spacing: 0.05em;
  text-transform: uppercase;
}

.cb-paper__links {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 18px;
  margin-top: auto;
  padding-top: 12px;
  border-top: 1px solid rgba(38, 33, 26, 0.22);
}

/* 档案线索：每个 echo 一张独立的证据印相（单独钉在板上，不嵌在人格卡里）。
   直边照片印相 + 小图钉，红绳线头钉在图钉上；hover 瞬时提亮 + 抬起，
   提亮不加过渡避免逐帧重绘。 */
.cb-clue {
  display: block;
  position: relative;
  transform: rotate(var(--rot, 0deg));
  transition: transform 0.45s cubic-bezier(0.22, 1, 0.36, 1);
  background: #f2ebd8;
  padding: 6px 6px 10px;
  border: 1px solid rgba(38, 33, 26, 0.55);
  box-shadow:
    inset 0 0 0 3px #f2ebd8,
    inset 0 0 0 4px rgba(38, 33, 26, 0.26),
    0 12px 20px rgba(0, 0, 0, 0.5);
}

/* GSAP 迁移/聚拢期间禁 transform 过渡，避免逐帧追影 */
.cb-clue.is-anim {
  transition: none;
}

.cb-clue:hover,
.cb-clue:focus-visible {
  transform: rotate(calc(var(--rot, 0deg) * 0.3)) translateY(-8px);
}

.cb-clue img {
  display: block;
  width: 100%;
  aspect-ratio: 3 / 4;
  object-fit: cover;
  border: 1px solid rgba(38, 33, 26, 0.45);
  filter: grayscale(1) contrast(1.12) brightness(1.02) sepia(0.12);
}

.cb-clue:hover img,
.cb-clue:focus-visible img {
  filter: grayscale(1) contrast(1.12) brightness(1.18) sepia(0.12);
}

/* 自发光层（参考站 emissiveIntensity 0/0.4/0.5 的 2D 近似）：
   hover 0.4、选中 0.5，失误闪烁由 GSAP 摆 opacity */
.cb-clue__glow {
  position: absolute;
  inset: -2px;
  pointer-events: none;
  opacity: 0;
  background: radial-gradient(ellipse 90% 80% at 50% 45%, rgba(255, 226, 160, 0.55), rgba(255, 200, 120, 0.12) 70%, transparent);
  mix-blend-mode: screen;
  transition: opacity 0.45s ease;
}

.is-game .cb-clue:hover .cb-clue__glow {
  opacity: 0.4;
}

.is-game .cb-clue.is-sel .cb-clue__glow {
  opacity: 0.5;
  transition-duration: 0.2s;
}

.is-game .cb-clue.is-gone {
  opacity: 0;
  pointer-events: none;
}

/* 线索卡上的小图钉（比主图钉小一号）：红绳线头钉在这里 */
.cb-pin--sm {
  width: 12px;
  height: 12px;
  top: -5px;
}

.cb-paper__open {
  display: inline-block;
  padding-top: 0;
  font-family: 'JetBrains Mono', monospace;
  font-size: 10px;
  letter-spacing: 0.22em;
  color: #26211a;
  text-decoration: none;
}

.cb-paper__open:hover,
.cb-paper__open:focus-visible {
  color: #a5372c;
}

.cb-paper__open--case {
  cursor: pointer;
}

/* 中央身份卡 */
.cb-wordmark {
  font-family: 'Oswald', sans-serif;
  font-weight: 700;
  font-size: clamp(22px, 1.9vw, 28px);
  letter-spacing: 0.12em;
  color: #26211a;
  opacity: 0;
  transform: translateY(6px);
  transition: opacity 0.9s ease, transform 0.9s ease;
}

.cb-wordmark.is-on {
  opacity: 1;
  transform: none;
}

/* ── 手电 + 暗部 + 暗角 + 颗粒 ─────────────────────────────────────── */
/* 手电是 1/3 分辨率的 canvas（见 paintLight），常驻 fixed 屏幕空间铺满：
   光斑是跟着指针的屏幕效果，不跟板面滚。显隐：未入场 0；.is-on 后 1
  （reduced-motion 直接停在这里）。有动效时闪烁由 GSAP 写内联 opacity
   盖过类 —— 所以这里**不能**加 opacity 过渡，否则闪烁会被平滑掉。 */
.cb-flashlight {
  position: fixed;
  inset: 0;
  width: 100vw;
  height: 100vh;
  height: 100svh;
  pointer-events: none;
  z-index: 4;
  opacity: 0;
}

.is-on .cb-flashlight {
  opacity: 1;
}

/* 入场暗部（darknessFactor 1→0）+ POI 聚焦暗部（0→0.78） */
.cb-darkness {
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: 3;
  background: #0a0909;
  opacity: 0;
}

.cb-vignette {
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: 5;
  /* 参考站 vignette #1a170a / radius 0.4 / softness 1 / strength 0.9 */
  background:
    radial-gradient(ellipse 120% 105% at 50% 45%, transparent 46%, rgba(26, 23, 10, 0.5) 78%, rgba(10, 9, 9, 0.9) 100%);
}

.cb-grain {
  position: fixed;
  inset: -80px;
  pointer-events: none;
  z-index: 6;
  opacity: 0.115;
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='240' height='240'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.82' numOctaves='2' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='240' height='240' filter='url(%23n)'/%3E%3C/svg%3E");
  /* 抖动频率 ~30Hz（参考站 dustFps=30）：高刷屏上是连续颗粒闪烁而不是
     慢速跳帧。translate3d 全程走 GPU 合成，不产生重绘。 */
  animation: cb-grain-shift 0.5s steps(1) infinite;
  will-change: transform;
}

/* 尘点层：稀疏的小斑点慢速漂移，叠在细颗粒上模拟胶片灰尘（参考站 uDust*）。
   baseFrequency 高（细点）+ 强对比矩阵（只留极少数亮斑），整体透明度压得很低 */
.cb-dust {
  position: fixed;
  inset: -120px;
  pointer-events: none;
  z-index: 7;
  opacity: 0.05;
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='520' height='520'%3E%3Cfilter id='d'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.52' numOctaves='1' stitchTiles='stitch'/%3E%3CfeColorMatrix type='matrix' values='0 0 0 0 1 0 0 0 0 1 0 0 0 0 1 0 0 0 42 -34'/%3E%3C/filter%3E%3Crect width='520' height='520' filter='url(%23d)'/%3E%3C/svg%3E");
  animation: cb-dust-drift 2.4s steps(6) infinite;
  will-change: transform;
}

@keyframes cb-grain-shift {
  0% { transform: translate3d(0, 0, 0); }
  25% { transform: translate3d(-28px, 16px, 0); }
  50% { transform: translate3d(18px, -24px, 0); }
  75% { transform: translate3d(-12px, -8px, 0); }
  100% { transform: translate3d(0, 0, 0); }
}

@keyframes cb-dust-drift {
  0% { transform: translate3d(0, 0, 0) scale(1); }
  20% { transform: translate3d(-46px, 30px, 0) scale(1.04); }
  40% { transform: translate3d(32px, -52px, 0) scale(0.98); }
  60% { transform: translate3d(-20px, -18px, 0) scale(1.03); }
  80% { transform: translate3d(54px, 26px, 0) scale(0.97); }
  100% { transform: translate3d(0, 0, 0) scale(1); }
}

/* ── 游戏关闭按钮（参考站 game-modal__close） ───────────────────────── */
.cb-game-close {
  position: fixed;
  top: 20px;
  right: 16px;
  z-index: 30;
  display: grid;
  place-items: center;
  width: 40px;
  height: 40px;
  padding: 0;
  border: 1px solid rgba(255, 253, 246, 0.35);
  border-radius: 50%;
  background: rgba(10, 9, 9, 0.55);
  color: #fffdf6;
  cursor: pointer;
  transition: border-color 0.2s ease, background 0.2s ease;
}

.cb-game-close:hover,
.cb-game-close:focus-visible {
  border-color: rgba(255, 253, 246, 0.8);
  background: rgba(10, 9, 9, 0.85);
}

@media (min-width: 64em) {
  .cb-game-close {
    top: 30px;
    right: 24px;
  }
}

/* ── 提示层（参考站 tips-overlay） ─────────────────────────────────── */
.cb-tips {
  position: fixed;
  inset: 0;
  z-index: 600;
  pointer-events: none;
  display: flex;
  justify-content: center;
  align-items: flex-end;
}

.cb-tips__bg {
  position: absolute;
  inset: 0;
  opacity: 0;
  background: linear-gradient(#0000 -25%, #0a0909bf);
  transition: opacity 0.5s cubic-bezier(0.215, 0.61, 0.355, 1);
}

.cb-tips.is-visible .cb-tips__bg {
  opacity: 1;
}

.cb-tips__layer {
  position: absolute;
  bottom: 6.25rem;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2rem;
  opacity: 0;
  transition: opacity 0.5s cubic-bezier(0.215, 0.61, 0.355, 1);
}

.cb-tips__layer.is-visible {
  opacity: 1;
  transition-delay: 0.2s;
}

@media (min-width: 64em) {
  .cb-tips__layer {
    bottom: 12.5rem;
  }
}

.cb-tips__icon {
  width: 6rem;
  height: 6rem;
  display: block;
}

@media (min-width: 64em) {
  .cb-tips__icon {
    width: 8rem;
    height: 8rem;
  }
}

.cb-tips__drag {
  animation: cb-tips-drag 1.6s ease-in-out infinite;
}

.cb-tips__tie {
  stroke-dasharray: 40;
  stroke-dashoffset: 40;
  animation: cb-tips-tie 1.8s ease-in-out infinite;
}

@keyframes cb-tips-drag {
  0%, 100% { transform: translateX(-5px); }
  50% { transform: translateX(5px); }
}

@keyframes cb-tips-tie {
  0% { stroke-dashoffset: 40; }
  55%, 80% { stroke-dashoffset: 0; }
  100% { stroke-dashoffset: -40; }
}

.cb-tips__text {
  margin: 0;
  max-width: 18.75rem;
  text-align: center;
  font-family: 'JetBrains Mono', monospace;
  font-size: 12px;
  line-height: 1.6;
  letter-spacing: 0.14em;
  color: rgba(255, 253, 246, 0.82);
}

/* ── 成功层 / 完成层（参考站 success-layer / complete-layer） ───────── */
.cb-success,
.cb-complete {
  position: fixed;
  inset: 0;
  z-index: 20;
  display: flex;
  justify-content: center;
  align-items: center;
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.3s cubic-bezier(0.25, 0.46, 0.45, 0.94);
  /* 衬底：板面卡片多，弹层文字需要一层柔和暗幕才读得清 */
  background: radial-gradient(ellipse 92% 82% at 50% 50%, rgba(10, 9, 9, 0.68), rgba(10, 9, 9, 0.32) 76%, rgba(10, 9, 9, 0.12));
}

.cb-complete {
  z-index: 22;
}

.cb-success.is-visible,
.cb-complete.is-visible {
  opacity: 1;
  pointer-events: auto;
}

.cb-success__content {
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: center;
  width: 100%;
}

.cb-success__top {
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
  align-items: center;
  height: 20lvh;
  text-align: center;
}

@media (min-width: 64em) {
  .cb-success__top {
    height: 37.5lvh;
  }
}

.cb-success__bottom {
  display: flex;
  flex-direction: column;
  justify-content: flex-start;
  align-items: center;
  height: 37.5lvh;
  margin-top: 25lvh;
  text-align: center;
}

.cb-success__kicker {
  font-family: 'JetBrains Mono', monospace;
  font-size: 10.5px;
  letter-spacing: 0.32em;
  color: rgba(255, 253, 246, 0.65);
}

.cb-success__title {
  margin: 12px 0 0;
  font-family: 'Oswald', sans-serif;
  font-weight: 600;
  font-size: clamp(30px, 3.4vw, 42px);
  line-height: 1.05;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: #fffdf6;
}

.cb-success__desc {
  margin: 0;
  max-width: 34rem;
  font-family: 'JetBrains Mono', monospace;
  font-size: 13px;
  line-height: 1.75;
  letter-spacing: 0.06em;
  color: rgba(255, 253, 246, 0.75);
}

.cb-success__cta {
  display: inline-block;
  margin-top: 28px;
  padding: 12px 22px;
  font-family: 'JetBrains Mono', monospace;
  font-size: 11px;
  letter-spacing: 0.3em;
  text-transform: uppercase;
  color: #fffdf6;
  text-decoration: none;
  border: 1px solid rgba(255, 253, 246, 0.4);
  cursor: pointer;
  transition: background 0.2s ease, border-color 0.2s ease;
}

.cb-success__cta:hover,
.cb-success__cta:focus-visible {
  background: rgba(255, 253, 246, 0.1);
  border-color: rgba(255, 253, 246, 0.85);
}

.cb-success__back {
  margin-top: 18px;
  padding: 8px 4px;
  background: none;
  border: none;
  font-family: 'JetBrains Mono', monospace;
  font-size: 10px;
  letter-spacing: 0.3em;
  text-transform: uppercase;
  color: rgba(255, 253, 246, 0.55);
  cursor: pointer;
}

.cb-success__back:hover,
.cb-success__back:focus-visible {
  color: #fffdf6;
}

.cb-complete__content {
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: center;
  width: min(42rem, 86vw);
  text-align: center;
}

.cb-complete__title {
  margin: 0;
  padding: 0 16px;
  font-family: 'Oswald', sans-serif;
  font-weight: 600;
  font-size: clamp(32px, 4vw, 52px);
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: #fffdf6;
}

.cb-complete__text {
  margin: 40px 0 0;
  font-family: 'JetBrains Mono', monospace;
  font-size: 13px;
  line-height: 1.85;
  letter-spacing: 0.05em;
  color: rgba(255, 253, 246, 0.72);
}

.cb-complete__text--tips {
  margin-top: 32px;
  color: rgba(255, 253, 246, 0.5);
}

/* 完成层图标位（参考站是 3D 视频，我们用闪烁的结案印章） */
.cb-complete__stamp {
  margin-top: 32px;
  padding: 14px 26px;
  border: 3px double rgba(165, 55, 44, 0.9);
  border-radius: 4px;
  font-family: 'Oswald', sans-serif;
  font-size: 22px;
  letter-spacing: 0.24em;
  color: rgba(165, 55, 44, 0.95);
  transform: rotate(-6deg);
  animation: cb-stamp-flicker 2.2s steps(1) infinite;
}

@keyframes cb-stamp-flicker {
  0%, 100% { opacity: 1; }
  7% { opacity: 0.55; }
  11% { opacity: 1; }
  46% { opacity: 1; }
  50% { opacity: 0.7; }
  53% { opacity: 1; }
}

/* ── POI 弹层（参考站 poi-modal） ─────────────────────────────────── */
.cb-poi {
  position: fixed;
  inset: 0;
  z-index: 24;
  background-color: #0a0909;
  opacity: 0;
  pointer-events: none;
  overflow-y: auto;
  transition: opacity 0.2s cubic-bezier(0.25, 0.46, 0.45, 0.94);
}

.cb-poi.is-visible {
  opacity: 1;
  pointer-events: auto;
}

@media (min-width: 64em) {
  .cb-poi {
    overflow-y: initial;
    background-color: transparent;
  }
}

.cb-poi__close {
  position: fixed;
  top: 20px;
  right: 16px;
  z-index: 30;
  display: grid;
  place-items: center;
  width: 40px;
  height: 40px;
  padding: 0;
  border: 1px solid rgba(255, 253, 246, 0.35);
  border-radius: 50%;
  background: rgba(10, 9, 9, 0.55);
  color: #fffdf6;
  cursor: pointer;
}

@media (min-width: 64em) {
  .cb-poi__close {
    top: 30px;
    right: 24px;
  }
}

.cb-poi__content {
  position: relative;
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: flex-start;
  min-height: 100%;
  padding: calc(10svh + min(80vw, 60lvh) * 0.8 + 3rem) 24px 20lvh;
  box-sizing: border-box;
}

@media (min-width: 64em) {
  .cb-poi__content {
    flex-direction: row;
    align-items: center;
    gap: 6vw;
    height: 100%;
    padding: 4rem 8vw;
  }
}

.cb-poi__image {
  position: fixed;
  top: 10svh;
  left: 0;
  z-index: 10;
  width: 100%;
  pointer-events: none;
}

@media (min-width: 64em) {
  .cb-poi__image {
    position: relative;
    top: auto;
    left: auto;
    width: min(34vw, 420px);
    flex: none;
    pointer-events: auto;
  }
}

.cb-poi__image img {
  display: block;
  width: min(80vw, 60lvh * 0.8);
  aspect-ratio: 4 / 5;
  object-fit: cover;
  margin: 0 auto;
  filter: grayscale(1) contrast(1.12) brightness(0.95) sepia(0.12);
  border: 1px solid rgba(255, 253, 246, 0.18);
}

@media (min-width: 64em) {
  .cb-poi__image img {
    width: 100%;
  }
}

.cb-poi__image .cb-censor {
  /* 与 img 同框：用绝对定位覆盖在图上 */
  left: 50%;
  top: 0;
  width: min(80vw, 60lvh * 0.8);
  height: auto;
  aspect-ratio: 4 / 5;
  transform: translateX(-50%);
}

@media (min-width: 64em) {
  .cb-poi__image .cb-censor {
    left: 0;
    width: 100%;
    transform: none;
  }
}

.cb-poi__gradient {
  position: absolute;
  bottom: -1px;
  left: -1px;
  width: calc(100% + 2px);
  height: 55%;
  background: linear-gradient(#0000 0%, #0a0909 80%);
}

@media (min-width: 64em) {
  .cb-poi__gradient {
    display: none;
  }
}

.cb-poi__text {
  position: relative;
  z-index: 20;
  max-width: 34rem;
}

.cb-poi__label {
  font-family: 'JetBrains Mono', monospace;
  font-size: 10px;
  letter-spacing: 0.3em;
  text-transform: uppercase;
  color: rgba(255, 253, 246, 0.5);
}

.cb-poi__title {
  margin: 12px 0 0;
  font-family: 'Oswald', sans-serif;
  font-weight: 600;
  font-size: clamp(30px, 3.2vw, 44px);
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: #fffdf6;
}

.cb-poi__desc {
  margin: 30px 0 0;
  font-family: 'JetBrains Mono', monospace;
  font-size: 13px;
  line-height: 1.85;
  letter-spacing: 0.05em;
  color: rgba(255, 253, 246, 0.72);
}

.cb-poi__separator {
  width: 100%;
  height: 1px;
  margin: 30px 0 20px;
  background: rgba(255, 253, 246, 0.15);
}

@media (min-width: 64em) {
  .cb-poi__separator {
    margin: 48px 0 28px;
  }
}

.cb-poi__links {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 18px;
}

.cb-poi__cta {
  font-family: 'JetBrains Mono', monospace;
  font-size: 11px;
  letter-spacing: 0.28em;
  text-transform: uppercase;
  color: #fffdf6;
  text-decoration: none;
  border-bottom: 1px solid rgba(255, 253, 246, 0.35);
  padding-bottom: 6px;
}

.cb-poi__cta:hover,
.cb-poi__cta:focus-visible {
  border-color: #fffdf6;
}

/* ── 手机：取消拖拽，纸片纵向流式，手电固定上方 ─────────────────────── */
@media (max-width: 768px) {
  .clue-board {
    overflow: visible;
  }

  .cb-viewport {
    height: auto;
    overflow: visible;
    cursor: auto;
  }

  .cb-plane {
    position: relative;
    left: auto;
    top: auto;
    width: 100%;
    height: auto;
    min-height: 100svh;
    transform: none !important;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 34px;
    padding: 96px 20px 88px;
    box-sizing: border-box;
  }

  .cb-board-bg {
    position: fixed;
  }

  .cb-strings,
  .cb-slot--polaroid {
    display: none;
  }

  .cb-slot,
  .cb-slot--identity {
    position: relative;
    left: auto !important;
    top: auto !important;
    width: min(82vw, 320px);
    translate: none;
  }

  /* 线索卡窄一档、左右交错排，像沿绳钉下来的一串证据 */
  .cb-slot--clue {
    width: min(58vw, 240px);
    align-self: flex-start;
    margin-left: 5vw;
  }

  .cb-slot--clue.cb-slot--alt {
    align-self: flex-end;
    margin-right: 5vw;
    margin-left: 0;
  }

  .cb-card {
    transform: rotate(var(--rot, 0deg));
  }

  .cb-card:hover,
  .cb-card:focus-visible {
    transform: rotate(calc(var(--rot, 0deg) * 0.35)) translateY(-6px);
  }

  .cb-vignette {
    position: fixed;
  }

  .cb-tips__layer {
    bottom: 6.25rem;
    gap: 1.4rem;
  }

  .cb-tips__text {
    font-size: 10px;
    letter-spacing: 0.22em;
    padding: 0 24px;
    box-sizing: border-box;
  }
}

@media (prefers-reduced-motion: reduce) {
  .cb-grain,
  .cb-dust,
  .cb-complete__stamp,
  .cb-tips__drag,
  .cb-tips__tie {
    animation: none;
  }

  .cb-card {
    transition: none;
  }
}
</style>
