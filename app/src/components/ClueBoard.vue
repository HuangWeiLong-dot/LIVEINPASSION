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
// x/y 是纸片中心在板面上的百分比坐标（拖拽/桌面布局用）。
function echoesOf(category, excludeSlug, n = 3) {
  return blogPosts
    .filter((p) => String(p.category || '').toUpperCase() === category && p.slug !== excludeSlug)
    .slice(0, n);
}

const PERSONAS = [
  {
    id: 'romantics', no: '01', name: 'ROMANTICS', category: 'ROMANTIC',
    fragment: 'romanticist-fragment-i', fragmentLabel: 'FRAGMENT I · ROMANTICIST',
    img: '/me/personas/romanticist.jpg',
    x: 20, y: 27, rot: -2.6, stamp: 'IDENTIFIED',
  },
  {
    id: 'idealist', no: '02', name: 'IDEALIST', category: 'IDEALIST',
    fragment: 'idealist-fragment-ii', fragmentLabel: 'FRAGMENT II · IDEALIST',
    img: '/me/personas/idealist.jpg',
    x: 80, y: 25, rot: 2.4, stamp: 'IDENTIFIED',
  },
  {
    id: 'advocate', no: '03', name: 'ADVOCATE', category: 'ADVOCATE',
    fragment: 'advocate-fragment-iii', fragmentLabel: 'FRAGMENT III · ADVOCATE',
    img: '/me/personas/advocate.jpg',
    x: 20, y: 72, rot: 2.6, stamp: 'IDENTIFIED',
  },
  {
    id: 'observer', no: '04', name: 'OBSERVER', category: 'OBSERVER',
    fragment: 'observer-fragment-iv', fragmentLabel: 'FRAGMENT IV · OBSERVER',
    img: '/me/personas/observer.jpg',
    x: 80, y: 70, rot: -2.8, stamp: 'IDENTIFIED',
  },
].map((p) => ({
  ...p,
  echoes: echoesOf(p.category, p.fragment, 3),
  total: blogPosts.filter((x) => String(x.category || '').toUpperCase() === p.category).length,
}));

// 装饰海报（本地静态资源，构建时随 copy-static 进 dist）：
// 钉在板面边缘做氛围（初始视口只露出一角，拖过去才看全），纯装饰，不承载点击。
const POSTERS = [
  { src: '/me/posters/dead_poets_society.jpg', x: 9, y: 52, rot: -5.5, w: 128 },
  { src: '/me/posters/ok_computer.jpg', x: 91, y: 48, rot: 4.5, w: 128 },
];

// 红绳连线：主人格 → 四张副人格（主线索），两组对角交叉（侦探板的经典走线）。
// 端点坐标在 layoutStrings() 里按图钉实际位置量出来。
const STRINGS = [
  ['identity', 'romantics'], ['identity', 'idealist'],
  ['identity', 'advocate'], ['identity', 'observer'],
  ['romantics', 'observer'], ['idealist', 'advocate'],
];

const rootEl = ref(null);
const viewportEl = ref(null);
const planeEl = ref(null);
const stringPaths = ref([]);
const hintDone = ref(false);

// 遮罩揭开才算可演（entered 翻转后遮罩还盖着屏幕 1.3 秒）
const introReady = computed(() => brandEntered.value && !brandVisible.value);

// ── 手电光斑：指针位置写成 CSS 变量，遮罩层用 radial-gradient 画 ───────────
// 坐标按视口元素的矩形换算（不是 clientX/Y），页面滚下去后光斑仍贴着指针
let rafFlash = 0;
function updateFlashlight(x, y) {
  const el = viewportEl.value;
  if (!el) return;
  if (rafFlash) return;
  rafFlash = requestAnimationFrame(() => {
    rafFlash = 0;
    const rect = el.getBoundingClientRect();
    el.style.setProperty('--fx', `${x - rect.left}px`);
    el.style.setProperty('--fy', `${y - rect.top}px`);
  });
}

function onPointerMove(e) {
  if (e.pointerType === 'touch') return;
  updateFlashlight(e.clientX, e.clientY);
  if (dragging) dragMove(e);
}

// ── 拖拽平移：直接挪板面，松手按速度衰减（参照 DragHead 的摩擦模型） ──────
const DRAG_THRESHOLD = 12; // px，超过才算拖拽，避免点卡片误触发
const pan = ref({ x: 0, y: 0 });
const panLimits = ref({ x: 0, y: 0 });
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
  pan.value.x = Math.max(-panLimits.value.x, Math.min(panLimits.value.x, pan.value.x));
  pan.value.y = Math.max(-panLimits.value.y, Math.min(panLimits.value.y, pan.value.y));
}

function applyPan() {
  const el = planeEl.value;
  if (!el) return;
  el.style.setProperty('--pan-x', `${pan.value.x}px`);
  el.style.setProperty('--pan-y', `${pan.value.y}px`);
}

function measureLimits() {
  const plane = planeEl.value;
  const vp = viewportEl.value;
  if (!plane || !vp) return;
  panLimits.value.x = Math.max(0, (plane.offsetWidth - vp.clientWidth) / 2);
  panLimits.value.y = Math.max(0, (plane.offsetHeight - vp.clientHeight) / 2);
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
  panX0 = pan.value.x; panY0 = pan.value.y;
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
  pan.value.x = panX0 + dx;
  pan.value.y = panY0 + dy;
  clampPan();
  const now = performance.now();
  const dt = Math.max(now - lastT, 1);
  velX = (e.clientX - lastX) / dt;
  velY = (e.clientY - lastY) / dt;
  lastX = e.clientX; lastY = e.clientY; lastT = now;
  applyPan();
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
    pan.value.x += velX * 1000 * dt * 0.12;
    pan.value.y += velY * 1000 * dt * 0.12;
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
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(measureLimits, 150);
}

onMounted(() => {
  playIntro(); // immediate watch 触发时还没挂载，这里补一次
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
  cancelAnimationFrame(rafFlash);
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
        <div class="cb-slot cb-slot--identity" :style="{ left: '50%', top: '44%' }">
          <RouterLink class="cb-card" to="/me" style="--rot: -1.2deg">
            <span class="cb-pin" data-pin="identity" aria-hidden="true" />
            <div class="cb-paper cb-paper--identity">
              <div class="cb-id__photo">
                <img
                  :src="LOCAL_ASSETS.authorAvatar"
                  alt=""
                  width="960"
                  height="1280"
                  loading="eager"
                  decoding="async"
                  draggable="false"
                >
              </div>
              <span class="cb-paper__no">CASE FILE — 00 · THE SUBJECT</span>
              <span class="cb-wordmark" :class="{ 'is-on': wordmarkOn }">LIVEINPASSION</span>
              <span class="cb-paper__sub">FOUR PERSONAS · ONE SUBJECT</span>
              <span class="cb-paper__open">OPEN PROFILE →</span>
            </div>
          </RouterLink>
        </div>

        <!-- 四张副人格卡：各代表一个 Echoes 分类，卡上钉着该分类的 echoes 链接 -->
        <div
          v-for="(p, i) in PERSONAS"
          :key="p.id"
          class="cb-slot"
          :class="`cb-slot--${p.id}`"
          :style="cardStyle(p)"
        >
          <div class="cb-card" :style="{ '--rot': `${p.rot}deg` }">
            <span class="cb-pin" :data-pin="p.id" aria-hidden="true" />
            <div class="cb-paper cb-paper--persona" :class="`cb-paper--tear${(i % 3) + 1}`">
              <span class="cb-paper__no">PERSONA — {{ p.no }} · {{ p.category }}</span>
              <div class="cb-persona__head">
                <img class="cb-persona__photo" :src="p.img" alt="" loading="lazy" decoding="async" draggable="false">
                <div class="cb-persona__id">
                  <h2 class="cb-persona__name"><RouterLink :to="`/echoes/${p.fragment}`">{{ p.name }}</RouterLink></h2>
                  <span class="cb-paper__sub">{{ p.fragmentLabel }}</span>
                </div>
              </div>
              <span class="cb-stamp">{{ p.stamp }}</span>
              <ul class="cb-echoes">
                <li v-for="e in p.echoes" :key="e.slug">
                  <RouterLink class="cb-echoes__link" :to="`/echoes/${e.slug}`">{{ e.cardTitle }}</RouterLink>
                </li>
              </ul>
              <RouterLink class="cb-paper__open" :to="{ path: '/echoes', query: { cat: p.category } }">
                ALL {{ p.total }} ECHOES →
              </RouterLink>
            </div>
          </div>
        </div>
      </div>

      <!-- 手电遮罩：光斑之外压暗，跟着指针走（手机端固定上方） -->
      <div class="cb-flashlight" aria-hidden="true" />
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
}

.cb-viewport {
  position: relative;
  width: 100%;
  height: 100vh;
  height: 100svh;
  overflow: hidden;
  cursor: grab;
  --fx: 50%;
  --fy: 42%;
  touch-action: pan-y;
}

.is-dragging .cb-viewport,
.cb-viewport:active {
  cursor: grabbing;
}

/* 大平面：比视口大一圈，才有得拖 */
.cb-plane {
  position: absolute;
  left: 50%;
  top: 50%;
  width: max(130vw, 1560px);
  height: max(124vh, 1040px);
  transform: translate(calc(-50% + var(--pan-x, 0px)), calc(-50% + var(--pan-y, 0px)));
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
.cb-strings {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  overflow: visible;
  pointer-events: none;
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

/* ── 拍立得装饰照 ──────────────────────────────────────────────────── */
.cb-photo {
  transform: rotate(var(--rot, 0deg));
  pointer-events: none;
  transition: opacity 0.5s ease;
}

.is-wall-off .cb-photo {
  opacity: 0 !important;
}

.cb-photo__polaroid {
  padding: 6px 6px 20px;
  background: #f3eee2;
  box-shadow: 0 12px 22px rgba(0, 0, 0, 0.55);
}

.cb-photo__polaroid img {
  display: block;
  width: 100%;
  aspect-ratio: 3 / 4;
  object-fit: cover;
  filter: grayscale(0.85) contrast(1.05) brightness(0.82) sepia(0.18);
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
  transition: transform 0.45s cubic-bezier(0.22, 1, 0.36, 1), filter 0.45s ease;
  filter: drop-shadow(0 14px 22px rgba(0, 0, 0, 0.55));
  outline-offset: 6px;
}

.cb-card:hover,
.cb-card:focus-visible {
  transform: rotate(calc(var(--rot, 0deg) * 0.35)) translateY(-10px);
  filter: drop-shadow(0 26px 34px rgba(0, 0, 0, 0.62));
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

/* 纸身：撕边用 clip-path 多边形（三套变体轮换） */
.cb-paper {
  position: relative;
  padding: 26px 22px 20px;
  background:
    radial-gradient(ellipse 90% 70% at 20% 12%, rgba(255, 255, 255, 0.55), transparent 60%),
    linear-gradient(163deg, #fffdf6 0%, #f4eddc 62%, #eae1cc 100%);
  color: #24211c;
  display: flex;
  flex-direction: column;
  gap: 7px;
  min-height: 168px;
}

.cb-paper--tear1 {
  clip-path: polygon(1.5% 1.2%, 13% 0.2%, 27% 1.6%, 41% 0.3%, 55% 1.4%, 69% 0.2%, 82% 1.5%, 94% 0.4%, 99% 1.8%, 98.2% 13%, 99.5% 27%, 98.3% 41%, 99.6% 55%, 98.4% 69%, 99.5% 83%, 98.6% 98.5%, 86% 99.5%, 72% 98.3%, 58% 99.6%, 44% 98.4%, 30% 99.5%, 17% 98.3%, 6% 99.4%, 1% 98.2%, 1.8% 85%, 0.4% 71%, 1.6% 57%, 0.3% 43%, 1.5% 29%, 0.3% 15%);
}

.cb-paper--tear2 {
  clip-path: polygon(0.8% 2%, 11% 0.6%, 24% 1.8%, 38% 0.2%, 52% 1.6%, 66% 0.4%, 80% 1.8%, 93% 0.6%, 99.4% 2.4%, 98.4% 15%, 99.6% 29%, 98.2% 43%, 99.4% 57%, 98.4% 71%, 99.6% 85%, 98.4% 99%, 85% 98.2%, 71% 99.6%, 57% 98.2%, 43% 99.4%, 29% 98.4%, 15% 99.6%, 4% 98.6%, 0.6% 97.4%, 1.8% 84%, 0.4% 70%, 1.6% 56%, 0.6% 42%, 1.8% 28%, 0.4% 14%);
}

.cb-paper--tear3 {
  clip-path: polygon(1.2% 0.8%, 14% 1.8%, 28% 0.3%, 42% 1.5%, 56% 0.2%, 70% 1.6%, 84% 0.3%, 97% 1.4%, 98.8% 14%, 99.6% 28%, 98.2% 42%, 99.4% 56%, 98.2% 70%, 99.6% 84%, 98.4% 98.8%, 84% 99.6%, 70% 98.2%, 56% 99.4%, 42% 98.2%, 28% 99.6%, 14% 98.4%, 2% 99.2%, 1.4% 86%, 0.2% 72%, 1.5% 58%, 0.3% 44%, 1.4% 30%, 0.2% 16%);
}

.cb-paper--identity {
  clip-path: polygon(1% 1.4%, 16% 0.3%, 33% 1.5%, 50% 0.2%, 67% 1.6%, 84% 0.3%, 99% 1.2%, 98.4% 17%, 99.6% 33%, 98.3% 50%, 99.6% 67%, 98.4% 83%, 99% 98.8%, 83% 99.6%, 66% 98.3%, 50% 99.6%, 33% 98.3%, 16% 99.6%, 2% 98.6%, 1.5% 82%, 0.3% 66%, 1.6% 50%, 0.3% 34%, 1.5% 18%);
  min-height: 0;
  padding: 18px 18px 16px;
  gap: 5px;
}

/* 副人格卡：照片 + 身份 + 该分类的 echoes 链接 */
.cb-paper--persona {
  padding: 18px 18px 16px;
  gap: 9px;
}

.cb-persona__head {
  display: flex;
  gap: 12px;
  align-items: flex-start;
}

.cb-persona__photo {
  flex: 0 0 74px;
  width: 74px;
  aspect-ratio: 3 / 4;
  object-fit: cover;
  filter: grayscale(1) contrast(1.1) brightness(0.92) sepia(0.16);
  box-shadow: 0 4px 10px rgba(0, 0, 0, 0.3);
}

.cb-persona__id {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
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
  color: #201c17;
  text-decoration: none;
  transition: color 0.25s ease;
}

.cb-persona__name a:hover,
.cb-persona__name a:focus-visible {
  color: #a5372c;
}

/* 该分类的 echoes 链接（打字机小字，像卷宗附件清单） */
.cb-echoes {
  margin: 2px 0 0;
  padding: 8px 0 0;
  list-style: none;
  border-top: 1px solid rgba(36, 33, 28, 0.16);
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.cb-echoes li {
  display: flex;
  gap: 7px;
  min-width: 0;
}

.cb-echoes li::before {
  content: '·';
  color: #a5372c;
  font-family: 'JetBrains Mono', monospace;
  flex: 0 0 auto;
}

.cb-echoes__link {
  font-family: 'JetBrains Mono', monospace;
  font-size: 10px;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: #6d6252;
  text-decoration: none;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  transition: color 0.25s ease;
}

.cb-echoes__link:hover,
.cb-echoes__link:focus-visible {
  color: #a5372c;
}

.cb-paper__no {
  font-family: 'JetBrains Mono', monospace;
  font-size: 10px;
  letter-spacing: 0.16em;
  color: #8a7f6c;
}

.cb-paper__sub {
  font-family: 'JetBrains Mono', monospace;
  font-size: 10.5px;
  line-height: 1.55;
  letter-spacing: 0.11em;
  text-transform: uppercase;
  color: #6d6252;
}

.cb-paper__open {
  margin-top: auto;
  padding-top: 12px;
  font-family: 'JetBrains Mono', monospace;
  font-size: 10px;
  letter-spacing: 0.22em;
  color: #a5372c;
  border-top: 1px solid rgba(36, 33, 28, 0.16);
}

/* 红色橡皮章 */
.cb-stamp {
  position: absolute;
  right: 14px;
  top: 40px;
  padding: 3px 8px 2px;
  border: 2px solid rgba(179, 36, 31, 0.55);
  color: rgba(179, 36, 31, 0.62);
  font-family: 'JetBrains Mono', monospace;
  font-size: 10px;
  letter-spacing: 0.2em;
  transform: rotate(-11deg);
  pointer-events: none;
}

/* 人格卡上让开头部，压到 echoes 区右下（橡皮章压着字反而像真的） */
.cb-paper--persona .cb-stamp {
  top: auto;
  bottom: 44px;
  right: 12px;
}

/* 中央身份卡 */
.cb-id__photo {
  margin-bottom: 6px;
  overflow: hidden;
}

.cb-id__photo img {
  display: block;
  width: 100%;
  height: auto; /* 不写这条的话 HTML height 属性会顶掉 aspect-ratio，照片撑成原图高 */
  aspect-ratio: 4 / 3;
  object-fit: cover;
  object-position: 50% 22%;
  filter: grayscale(1) contrast(1.12) brightness(0.9) sepia(0.14);
}

.cb-wordmark {
  font-family: 'Oswald', sans-serif;
  font-weight: 700;
  font-size: clamp(22px, 1.9vw, 28px);
  letter-spacing: 0.12em;
  color: #201c17;
  opacity: 0;
  transform: translateY(6px);
  transition: opacity 0.9s ease, transform 0.9s ease;
}

.cb-wordmark.is-on {
  opacity: 1;
  transform: none;
}

/* ── 手电 + 暗角 + 颗粒 ────────────────────────────────────────────── */
/* 显隐：未入场 0；.is-on 后 1（reduced-motion 直接停在这里）。
   有动效时闪烁由 GSAP 写内联 opacity 盖过类 —— 所以这里**不能**加
   opacity 过渡，否则闪烁会被平滑掉。 */
.cb-flashlight {
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: 4;
  opacity: 0;
  background:
    radial-gradient(
      circle 42vmax at var(--fx) var(--fy),
      rgba(255, 236, 194, 0.12) 0%,
      rgba(19, 15, 8, 0.15) 34%,
      rgba(12, 10, 7, 0.62) 62%,
      rgba(10, 9, 9, 0.88) 100%
    );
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
  animation: cb-grain-shift 0.9s steps(3) infinite;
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
}

@keyframes cb-grain-shift {
  0% { transform: translate(0, 0); }
  33% { transform: translate(-28px, 16px); }
  66% { transform: translate(18px, -24px); }
  100% { transform: translate(0, 0); }
}

@keyframes cb-dust-drift {
  0% { transform: translate(0, 0) scale(1); }
  20% { transform: translate(-46px, 30px) scale(1.04); }
  40% { transform: translate(32px, -52px) scale(0.98); }
  60% { transform: translate(-20px, -18px) scale(1.03); }
  80% { transform: translate(54px, 26px) scale(0.97); }
  100% { transform: translate(0, 0) scale(1); }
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
    --fx: 50%;
    --fy: 26%;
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

  .cb-card {
    transform: rotate(var(--rot, 0deg));
  }

  .cb-card:hover,
  .cb-card:focus-visible {
    transform: rotate(calc(var(--rot, 0deg) * 0.35)) translateY(-6px);
  }

  .cb-flashlight {
    position: fixed;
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
