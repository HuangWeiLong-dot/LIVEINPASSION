<script setup>
// 首页：侦探线索图板（视觉参照 mms.inherited.band 的 evidence board，DOM/CSS 实现）。
//
// 画面：一整块暗色软木板铺满首屏。中央是主人格（THE SUBJECT）档案卡，红绳从它
// 散向四张副人格卡（Romantics / Idealist / Advocate / Observer）—— 副人格各代表
// 一个 Echoes 分类，卡上钉着该分类最新几篇 echoes 的链接和"全部"入口。
// 板上另有两张电影/专辑海报钉片做氛围。一束"手电"光斑跟着鼠标走，整页压一层
// 参考站同款 Film Grain（fine grain + dust 尘点）。
//
// 交互：按住拖拽平移板面（带惯性），点纸片/链接进对应路由。手机端取消拖拽，
// 纸片改纵向流式排布，手电固定在上方。
//
// 入场时序接品牌遮罩：等遮罩真正揭开（visible 变 false）再播 —— entered 翻转时
// 遮罩还盖着屏幕 1.3 秒，那时候播等于白播。动画统一动 cb-slot 层（它没有 CSS
// 过渡，不会把 GSAP 的逐帧 transform 拖影），hover 抬起在里层、互不干扰。
// 切走再回来（keep-alive）不重播。
//
// 头部"切换背景封面"开关（useWallPref 的 wallHidden）在这里控制软木纹底、
// 红绳和装饰海报的显隐 —— 关掉就是纯暗底 + 纸片。
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import gsap from 'gsap';
import { useBrandOverlay } from '../composables/useBrandOverlay.js';
import { useWallPref } from '../composables/useWallPref.js';
import { LOCAL_ASSETS } from '../data/assets.js';
import { blogPosts } from '../data/blogPosts.js';

const { entered: brandEntered, visible: brandVisible, wordmarkOn } = useBrandOverlay();
const { wallHidden } = useWallPref();

const REDUCED = typeof window !== 'undefined'
  && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

// ── 内容表：中央主人格 + 四张副人格卡 ─────────────────────────────────────
// 副人格与 Echoes 分类一一对应（同 CMS 的文章 category）；fragment 是该人格的
// 代表作，echoes 是同分类的其他几篇（按发布时间倒序取最新），more 跳分类全集。
// 卡面不写文字说明 —— echoes 一律用封面图展示（无图的跳过），点图进对应文章。
// x/y 是纸片中心在板面上的百分比坐标（拖拽/桌面布局用）。
function echoesOf(category, excludeSlug, n = 4) {
  return blogPosts
    .filter((p) => String(p.category || '').toUpperCase() === category
      && p.slug !== excludeSlug && p.image && p.image.src)
    .slice(0, n);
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
].map((p) => ({
  ...p,
  echoes: echoesOf(p.category, p.fragment, 3),
  total: blogPosts.filter((x) => String(x.category || '').toUpperCase() === p.category).length,
}));

// 档案线索：每个 echo 一张独立的证据印相（单独的档案线索），钉在所属人格卡
// 周围的板面上；不写文字说明，点照片进对应文章。
const CLUES = PERSONAS.flatMap((p) => p.echoes.map((e, i) => {
  const s = p.clueSpots[i] || p.clueSpots[p.clueSpots.length - 1];
  return { id: `${p.id}-${i}`, slug: e.slug, img: e.image.src, x: s.x, y: s.y, rot: s.rot };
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
  STRINGS.push([c.id.split('-')[0], `clue-${c.id}`]);
}

const rootEl = ref(null);
const viewportEl = ref(null);
const planeEl = ref(null);
const stringPaths = ref([]);
const hintDone = ref(false);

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

// ── 拖拽平移：直接挪板面，松手按速度衰减（参照 DragHead 的摩擦模型） ──────
// pan/limits 用普通对象而不是 ref：拖拽期间每帧都在写，不需要 Vue 响应式
// 通知（模板不读它们，写入只走 applyPan 内联 transform）。
const DRAG_THRESHOLD = 12; // px，超过才算拖拽，避免点卡片误触发
const pan = { x: 0, y: 0 };
const panLimits = { x: 0, y: 0 };
let dragging = false;
let dragMoved = false;
let suppressClick = false;
let startX = 0; let startY = 0; let panX0 = 0; let panY0 = 0;
let lastX = 0; let lastY = 0; let lastT = 0;
let velX = 0; let velY = 0;
let inertiaRaf = 0;

const dragEnabled = computed(() => {
  if (typeof window === 'undefined') return false;
  return window.matchMedia('(min-width: 769px) and (pointer: fine)').matches;
});

function clampPan() {
  pan.x = Math.max(-panLimits.x, Math.min(panLimits.x, pan.x));
  pan.y = Math.max(-panLimits.y, Math.min(panLimits.y, pan.y));
}

function applyPan() {
  const el = planeEl.value;
  if (!el) return;
  // 直接写 transform：走 GPU 合成，不动样式表。
  // （旧写法是 --pan-x/--pan-y CSS 变量 → 每帧整棵子树 style recalc，拖拽必卡）
  el.style.transform = `translate3d(calc(-50% + ${pan.x}px), calc(-50% + ${pan.y}px), 0)`;
}

function measureLimits() {
  const plane = planeEl.value;
  const vp = viewportEl.value;
  if (!plane || !vp) return;
  panLimits.x = Math.max(0, (plane.offsetWidth - vp.clientWidth) / 2);
  panLimits.y = Math.max(0, (plane.offsetHeight - vp.clientHeight) / 2);
  clampPan();
  applyPan();
  layoutStrings();
}

function dragStart(e) {
  if (!dragEnabled.value || e.button > 0) return;
  dragging = true;
  dragMoved = false;
  suppressClick = false; // 上一轮拖拽可能没派生 click（pointercancel），别吞到这一轮
  startX = e.clientX; startY = e.clientY;
  panX0 = pan.x; panY0 = pan.y;
  lastX = e.clientX; lastY = e.clientY; lastT = performance.now();
  velX = 0; velY = 0;
  cancelAnimationFrame(inertiaRaf);
  // ⚠ setPointerCapture 挪到**过了拖拽阈值**再设：pointerdown 当下就捕获的话，
  // 普通点击的 pointerup/click 派发目标会被重定向，点卡片行为发虚。
}

function dragMove(e) {
  const dx = e.clientX - startX;
  const dy = e.clientY - startY;
  if (!dragMoved && Math.hypot(dx, dy) > DRAG_THRESHOLD) {
    dragMoved = true;
    document.body.classList.add('is-dragging');
    // 捕获指针：拖出视口也继续收 move/up，松手一定回到我们手上
    viewportEl.value?.setPointerCapture?.(e.pointerId);
    if (!hintDone.value) hintDone.value = true;
  }
  if (!dragMoved) return;
  pan.x = panX0 + dx;
  pan.y = panY0 + dy;
  clampPan();
  const now = performance.now();
  const dt = Math.max(now - lastT, 1);
  velX = (e.clientX - lastX) / dt;
  velY = (e.clientY - lastY) / dt;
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

// 松手后的惯性：速度按指数衰减滑一小段，撞边即停
function startInertia() {
  const FRICTION = 3.2;
  let prev = performance.now();
  const step = () => {
    const now = performance.now();
    const dt = Math.min((now - prev) / 1000, 0.05);
    prev = now;
    velX *= Math.exp(-FRICTION * dt);
    velY *= Math.exp(-FRICTION * dt);
    pan.x += velX * 1000 * dt * 0.12;
    pan.y += velY * 1000 * dt * 0.12;
    clampPan();
    applyPan();
    if (Math.hypot(velX, velY) > 0.02) {
      inertiaRaf = requestAnimationFrame(step);
    }
  };
  inertiaRaf = requestAnimationFrame(step);
}

// 拖拽结束后的那一次 click 要吞掉，否则松手就跳页。
// 不管这次 click 吞没吞，都把标记清掉 —— 免得残留到后面某次正常点击上。
function onClickCapture(e) {
  const skip = suppressClick;
  suppressClick = false;
  if (skip) {
    e.preventDefault();
    e.stopPropagation();
  }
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

// ── 入场：手电闪烁点亮 → 纸片/拍立得落板（参照 §6 动效清单收紧时长） ────────
// 红绳和提示条不进时间线：它们靠 .is-on 的 CSS 过渡淡入（带延迟），省得和
// GSAP 抢同一个 opacity。动画动 cb-slot 层（无 CSS 过渡）：slot 的居中是
// 独立的 translate 属性，GSAP 的 transform 完全碰不到；hover 抬起在里层
// cb-card 上，同样互不干扰。落完 clearProps 把内联样式清干净。
let introPlayed = false;
function playIntro() {
  if (introPlayed || !introReady.value) return;
  const root = rootEl.value;
  if (!root) return; // 还没挂载：onMounted 会补一次
  introPlayed = true;
  if (REDUCED) return;
  const light = root.querySelector('.cb-flashlight');
  const cards = root.querySelectorAll('.cb-slot:not(.cb-slot--polaroid)');
  const photos = root.querySelectorAll('.cb-slot--polaroid');
  const tl = gsap.timeline();
  // 手电点亮：暗 → 亮、闪两下 → 稳定
  tl.set(light, { opacity: 0 }, 0)
    .to(light, { opacity: 0.9, duration: 0.12 }, 0)
    .to(light, { opacity: 0.22, duration: 0.1 }, 0.12)
    .to(light, { opacity: 1, duration: 0.33 }, 0.22);
  tl.fromTo(photos,
    { opacity: 0, y: -36, rotation: (i) => (i % 2 ? 7 : -7) },
    {
      opacity: 1, y: 0, rotation: 0,
      duration: 0.9, stagger: 0.1, ease: 'power3.out',
      onComplete() {
        gsap.set(photos, { clearProps: 'transform,opacity' });
      },
    }, 0.4);
  tl.fromTo(cards,
    { opacity: 0, y: -64, rotation: (i) => (i % 2 ? 9 : -9) },
    {
      opacity: 1, y: 0, rotation: 0,
      duration: 1.05, stagger: 0.11,
      ease: 'power3.inOut',
      onComplete() {
        // 落板后把 transform 还回 CSS（translate(-50%,-50%) 居中）
        gsap.set(cards, { clearProps: 'transform,opacity' });
      },
    }, 0.55);
}

watch(introReady, (v) => {
  if (v) playIntro();
}, { immediate: true });

watch(wallHidden, () => {
  nextTick(layoutStrings);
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
  window.addEventListener('resize', onResize);
  const vp = viewportEl.value;
  vp?.addEventListener('pointermove', onPointerMove);
  vp?.addEventListener('pointerdown', dragStart);
  vp?.addEventListener('pointerup', dragEnd);
  vp?.addEventListener('pointercancel', dragEnd);
  vp?.addEventListener('click', onClickCapture, true);
  // 图片解码会改变拍立得占位高度，等一帧再量一次红绳
  window.addEventListener('load', onResize, { once: true });
});

onBeforeUnmount(() => {
  cancelAnimationFrame(inertiaRaf);
  cancelAnimationFrame(lightRaf);
  clearTimeout(resizeTimer);
  document.body.classList.remove('is-dragging');
  window.removeEventListener('resize', onResize);
  const vp = viewportEl.value;
  vp?.removeEventListener('pointermove', onPointerMove);
  vp?.removeEventListener('pointerdown', dragStart);
  vp?.removeEventListener('pointerup', dragEnd);
  vp?.removeEventListener('pointercancel', dragEnd);
  vp?.removeEventListener('click', onClickCapture, true);
});

const cardStyle = (card) => ({
  left: `${card.x}%`,
  top: `${card.y}%`,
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
    :class="{ 'is-on': introReady, 'is-wall-off': wallHidden }"
  >
    <!-- 板面视口：固定一屏高，里面的大平面可拖拽平移 -->
    <div ref="viewportEl" class="cb-viewport">
      <div ref="planeEl" class="cb-plane">
        <!-- 软木纹底 + 红绳（都在平面里，跟着平移） -->
        <div class="cb-board-bg" aria-hidden="true" />
        <svg class="cb-strings" aria-hidden="true">
          <path v-for="(d, i) in stringPaths" :key="i" :d="d" />
        </svg>

        <!-- 装饰海报 -->
        <div
          v-for="(poster, i) in POSTERS"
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

        <!-- 中央主人格卡 -->
        <div class="cb-slot cb-slot--identity" :style="{ left: '50%', top: '46%' }">
          <RouterLink class="cb-card" to="/me" style="--rot: -1.2deg">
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
                <span class="cb-paper__open">OPEN PROFILE →</span>
              </div>
            </div>
          </RouterLink>
        </div>

        <!-- 四张副人格卡：各代表一个 Echoes 分类，钉着所属档案线索的红绳 -->
        <div
          v-for="p in PERSONAS"
          :key="p.id"
          class="cb-slot"
          :class="`cb-slot--${p.id}`"
          :style="cardStyle(p)"
        >
          <div class="cb-card" :style="{ '--rot': `${p.rot}deg` }">
            <span class="cb-pin" :data-pin="p.id" aria-hidden="true" />
            <div class="cb-paper cb-paper--persona">
              <div class="cb-paper__shot">
                <img class="cb-persona__photo" :src="p.img" alt="" loading="lazy" decoding="async" draggable="false">
              </div>
              <div class="cb-paper__body">
                <h2 class="cb-persona__name"><RouterLink :to="`/echoes/${p.fragment}`">{{ p.name }}</RouterLink></h2>
                <RouterLink class="cb-paper__open" :to="{ path: '/echoes', query: { cat: p.category } }">
                  ALL {{ p.total }} ECHOES →
                </RouterLink>
              </div>
            </div>
          </div>
        </div>

        <!-- 档案线索：每个 echo 一张独立的证据印相，单独钉在板上，各系短绳回人格 -->
        <div
          v-for="(c, i) in CLUES"
          :key="c.id"
          class="cb-slot cb-slot--clue"
          :class="{ 'cb-slot--alt': i % 2 === 1 }"
          :style="cardStyle(c)"
        >
          <RouterLink class="cb-clue" :to="`/echoes/${c.slug}`" :style="{ '--rot': `${c.rot}deg` }">
            <span class="cb-pin cb-pin--sm" :data-pin="`clue-${c.id}`" aria-hidden="true" />
            <img :src="c.img" alt="" loading="lazy" decoding="async" draggable="false">
          </RouterLink>
        </div>
      </div>

      <!-- 手电遮罩：低分辨率 canvas 画径向光，合成器拉伸铺满（见 paintLight） -->
      <canvas ref="lightCanvas" class="cb-flashlight" aria-hidden="true" />
      <div class="cb-vignette" aria-hidden="true" />
      <!-- Film Grain：细颗粒 + 尘点两层，参考站后处理的 grain/dust（固定视口，整页覆盖） -->
      <div class="cb-grain" aria-hidden="true" />
      <div class="cb-dust" aria-hidden="true" />
    </div>

    <p class="cb-hint" :class="{ 'is-done': hintDone }" aria-hidden="true">
      <span class="cb-hint__desktop">DRAG TO EXPLORE · TAP A CLUE</span>
      <span class="cb-hint__mobile">TAP A CLUE</span>
    </p>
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
  /* 入场淡入也走 CSS（带延迟），不进 GSAP 时间线 */
  opacity: 0;
  transition: opacity 0.5s ease 0.35s;
}

.is-on .cb-strings {
  opacity: 1;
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
  transition-delay: 0s;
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

.cb-persona__name a {
  color: #26211a;
  text-decoration: none;
}

.cb-persona__name a:hover,
.cb-persona__name a:focus-visible {
  color: #a5372c;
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

/* 线索卡上的小图钉（比主图钉小一号）：红绳线头钉在这里 */
.cb-pin--sm {
  width: 12px;
  height: 12px;
  top: -5px;
}

.cb-paper__open {
  margin-top: auto;
  padding-top: 12px;
  font-family: 'JetBrains Mono', monospace;
  font-size: 10px;
  letter-spacing: 0.22em;
  color: #26211a;
  border-top: 1px solid rgba(38, 33, 26, 0.22);
}

.cb-paper__open:hover,
.cb-paper__open:focus-visible {
  color: #a5372c;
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

/* ── 手电 + 暗角 + 颗粒 ────────────────────────────────────────────── */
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

.cb-vignette {
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: 5;
  background:
    radial-gradient(ellipse 120% 105% at 50% 45%, transparent 52%, rgba(10, 9, 9, 0.55) 100%);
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

/* ── 底部提示 ──────────────────────────────────────────────────────── */
.cb-hint {
  position: absolute;
  left: 50%;
  bottom: 34px;
  transform: translateX(-50%);
  margin: 0;
  z-index: 8;
  font-family: 'JetBrains Mono', monospace;
  font-size: 10.5px;
  letter-spacing: 0.32em;
  color: rgba(255, 253, 246, 0.5);
  opacity: 0;
  /* 等纸片落板（约 1.6s）再浮现 */
  transition: opacity 0.8s ease 1.6s;
  pointer-events: none;
  white-space: nowrap;
}

.is-on .cb-hint {
  opacity: 1;
}

.cb-hint.is-done {
  opacity: 0;
  transition-delay: 0s;
}

.cb-hint__mobile {
  display: none;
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

  .cb-hint {
    bottom: 22px;
    font-size: 9.5px;
    letter-spacing: 0.22em;
  }

  .cb-hint__desktop {
    display: none;
  }

  .cb-hint__mobile {
    display: inline;
  }
}

@media (prefers-reduced-motion: reduce) {
  .cb-grain {
    animation: none;
  }

  .cb-card {
    transition: none;
  }
}
</style>
