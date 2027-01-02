<script setup>
import { siteDarkBackground } from '../composables/useTheme.js';
// ECHOES：直接照搬 hmongouachon.com 的 WebGL 画廊排版与切换动画。
// 4 个槽位固定各自排版：01 Carousel(H)  02 Grid(G)  03 Stack(V)  04 Index(L)。
// 哪个人格站在哪个槽位由 PERSONA_ORDER 决定，站在该槽位就使用该槽位的排版。
// ALL / UNFILED 在右上角：只换分类筛选，保留当前排版。
import { computed, nextTick, onActivated, onDeactivated, onMounted, onUnmounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { gsap } from 'gsap';
import { blogPosts } from '../data/blogPosts.js';
import { skipNextPageTransition, sharedFlight } from '../composables/usePageTransition.js';
import { EchoesGalleryEngine } from '../utils/echoesGalleryEngine.js';
import { echoEngineRef, markGalleryOpen } from '../composables/useEchoesEngine.js';

const route = useRoute();
const router = useRouter();

// 固定 4 个位置的排版（位置不动，排版不动）
const SLOT_LAYOUTS = [
  { code: 'H', layoutName: 'Carousel' },
  { code: 'G', layoutName: 'Grid' },
  { code: 'V', layoutName: 'Stack' },
  { code: 'L', layoutName: 'Index' },
];
// 人格在这 4 个位置上的顺序：每次进入 Echoes 页面随机洗牌，
// 站在哪个位置就用哪个位置的排版（例如 OBSERVER 随机到第 2 位就用 Grid）。
const PERSONA_KEYS = ['ROMANTIC', 'IDEALIST', 'ADVOCATE', 'OBSERVER'];
const PERSONA_ORDER = (() => {
  const arr = [...PERSONA_KEYS];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
})();

const LAYOUT_TABS = SLOT_LAYOUTS.map((slot, i) => {
  const key = PERSONA_ORDER[i];
  return { key, label: key, code: slot.code, layoutName: slot.layoutName };
});
const codeForCategory = (cat) => LAYOUT_TABS.find((t) => t.key === cat)?.code || null;

// 默认选中第 1 个槽位（Carousel H）上的人格
const activeCategory = ref(LAYOUT_TABS[0].key);
const layoutCode = ref('H');

const categoryTabs = computed(() => {
  const set = new Set();
  for (const p of blogPosts) {
    const c = String(p.category || 'UNFILED').toUpperCase();
    if (c) set.add(c);
  }
  return [...set].sort();
});
const auxTabs = computed(() => [
  'ALL',
  'UNFILED',
  ...categoryTabs.value.filter((c) => c !== 'UNFILED' && !PERSONA_KEYS.includes(c)),
]);

// ── 作品数据规整 ─────────────────────────────────────────────────────────
function yearOf(dateStr) {
  const m = String(dateStr || '').match(/(\d{4})/);
  return m ? m[1] : '';
}
function toWork(p, idx) {
  return {
    ...p,
    category: String(p.category || 'UNFILED').toUpperCase(),
    cardTitle: p.cardTitle || p.title || p.slug,
    title: p.title || p.cardTitle || p.slug,
    globalIndex: idx,
    year: yearOf(p.cardDate || p.date),
    imageSrc: p.image?.src || '',
    fullSrc: p.image?.fullSrc || p.image?.src || '',
  };
}
const allWorks = blogPosts.map((p, i) => toWork(p, i));
function worksForCategory(cat) {
  return cat === 'ALL' ? allWorks.slice() : allWorks.filter((w) => w.category === cat);
}

// ── DOM 引用与 Ao 风格 DOM 覆盖层控制（与原站 Ao 方法逐行对应）──────────────
const stageRef = ref(null);
const canvasRef = ref(null);
const progressRef = ref(null);
const countElRef = ref(null);
const totalElRef = ref(null);
const barFillRef = ref(null);
const titleElRef = ref(null);
const listNavRef = ref(null);
const listUlRef = ref(null);
const focusWrapRef = ref(null);
const dateInnerRef = ref(null);
const typeInnerRef = ref(null);
const detailsRef = ref(null);

const listRows = computed(() => worksForCategory(activeCategory.value));

let engine = null;
let active = false;
let activatedOnce = false;
let opening = false;
let switchLockUntil = 0;
let warmGeneration = 0;
let warmTimer = 0;
let listMode = false;
let gridMode = false;
let focusVisible = false;
let focusIndex = -1;
let infoIndex = -1;
let titleChars = [];
let placeCall = null;
let listInfoCall = null;
let countIndex = -1;
let currentHighlightWork = null;

const pad2 = (i) => String(i + 1).padStart(2, '0');
const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

function metaEls() {
  return [dateInnerRef.value, typeInnerRef.value, detailsRef.value].filter(Boolean);
}
function listTitleEls() {
  return listUlRef.value ? [...listUlRef.value.querySelectorAll('.hl-t')] : [];
}
function listLiEls() {
  return listUlRef.value ? [...listUlRef.value.querySelectorAll('li.hl')] : [];
}

function listOverflow() {
  const ul = listUlRef.value;
  const nav = listNavRef.value;
  if (!ul || !nav) return 0;
  return window.innerWidth <= 820
    ? Math.max(ul.scrollHeight - nav.clientHeight + 24, 0)
    : Math.max(ul.scrollHeight - window.innerHeight * 0.62, 0);
}

function setCount(i, len) {
  const total = len ?? listRows.value.length;
  if (!total) return;
  if (i !== countIndex) {
    countIndex = i;
    if (countElRef.value) countElRef.value.textContent = pad2(i);
    if (barFillRef.value) barFillRef.value.style.transform = `scaleX(${(i + 1) / total})`;
  }
  if (totalElRef.value) totalElRef.value.textContent = pad2(total - 1);
}

function dateLabel(work) {
  const raw = String(work.cardDate || work.date || '');
  const d = raw.split('·')[0].trim();
  return d ? `${d}.` : '';
}

function fillInfo(work) {
  if (!work) return;
  if (dateInnerRef.value) dateInnerRef.value.textContent = dateLabel(work);
  if (typeInnerRef.value) typeInnerRef.value.textContent = work.category || '';
}

function markCurrent(e) {
  listLiEls().forEach((li, i) => li.classList.toggle('is-current', i === e));
}

function buildTitleChars(text) {
  const el = titleElRef.value;
  if (!el) return;
  el.textContent = '';
  const words = String(text || '').toUpperCase().split(/[.\s]+/).filter(Boolean);
  words.forEach((word, wi) => {
    if (wi > 0) el.appendChild(document.createElement('br'));
    const chars = [...word];
    chars.forEach((c, ci) => {
      const span = document.createElement('span');
      span.className = ci === chars.length - 1 ? 'ch is-end' : 'ch';
      span.textContent = c === ' ' ? ' ' : c;
      el.appendChild(span);
    });
  });
  titleChars = [...el.querySelectorAll('.ch')];
}

function revealList(delay = 0.35, fast = false) {
  const els = listTitleEls();
  if (!els.length) return;
  const nav = listNavRef.value;
  nav?.classList.add('is-anim');
  gsap.fromTo(els,
    fast ? { xPercent: 105, yPercent: 0, opacity: 1 } : { yPercent: 110, opacity: 1 },
    {
      xPercent: 0, yPercent: 0,
      duration: fast ? 1.5 : 0.9,
      ease: fast ? 'expo.out' : 'power2.out',
      stagger: fast ? 0.06 : 0.05,
      delay: reducedMotion() ? 0 : delay,
      overwrite: true,
      onComplete: () => {
        nav?.classList.remove('is-anim');
        gsap.set(els, { clearProps: 'transform,opacity' });
      },
    });
}

function concealList() {
  const els = listTitleEls();
  if (!els.length) return;
  listNavRef.value?.classList.add('is-anim');
  gsap.to(els, { yPercent: -110, duration: 0.35, ease: 'power2.in', stagger: 0.02, overwrite: true });
}

function showListInfo(e) {
  const list = listRows.value;
  if (!list.length) return;
  const idx = Math.max(0, Math.min(list.length - 1, e));
  markCurrent(idx);
  if (infoIndex !== idx) {
    infoIndex = idx;
    fillInfo(list[idx]);
    gsap.fromTo(metaEls(), { yPercent: 150 }, {
      yPercent: 0, duration: reducedMotion() ? 0 : 0.55, ease: 'power2.out', delay: 0.15, stagger: 0.05, overwrite: true,
    });
  }
}

function hideListInfo() {
  infoIndex = -1;
  gsap.to(metaEls(), { yPercent: -150, duration: 0.3, ease: 'power2.in', stagger: 0.02, overwrite: true });
}

function setProgressVisible(visible, dur = 0.5, delay = 0) {
  if (!progressRef.value) return;
  gsap.to(progressRef.value, { autoAlpha: visible ? 1 : 0, duration: dur, delay, overwrite: true });
}

function showFocus(e) {
  const list = listRows.value;
  const work = list[e];
  if (!work || !titleElRef.value) return;
  if (focusVisible && focusIndex === e) return;
  focusIndex = e;
  focusVisible = true;
  currentHighlightWork = work;
  buildTitleChars(work.cardTitle || work.title);
  const cs = parseFloat(getComputedStyle(titleElRef.value).lineHeight) || 100;
  const lines = Math.max(1, Math.round(titleElRef.value.offsetHeight / cs));
  stageRef.value?.style.setProperty('--title-lines', lines);
  fillInfo(work);
  setCount(e, list.length);
  const metas = metaEls();
  if (reducedMotion()) {
    gsap.set([...titleChars, ...metas], { opacity: 1, rotateY: 0, yPercent: 0 });
    return;
  }
  gsap.fromTo(titleChars, { opacity: 0, rotateY: 90, transformPerspective: 800 }, {
    opacity: 1, rotateY: 0, duration: 0.75, ease: 'power2.out', stagger: 0.022, overwrite: true,
  });
  gsap.fromTo(metas, { yPercent: 150 }, {
    yPercent: 0, duration: 0.6, ease: 'power2.out', delay: 0.25, stagger: 0.07, overwrite: true,
  });
}

function flipOut(onDone) {
  if (!titleChars.length) { onDone?.(); return; }
  gsap.to(titleChars, {
    opacity: 0, rotateY: 90, yPercent: -18, duration: reducedMotion() ? 0 : 0.45,
    ease: 'power2.in', stagger: 0.02, overwrite: true, onComplete: onDone,
  });
  gsap.to(metaEls(), { yPercent: -150, duration: reducedMotion() ? 0 : 0.4, ease: 'power2.in', stagger: 0.04, overwrite: true });
}

function transitionOutFocus(onDone) {
  focusVisible = false;
  focusIndex = -1;
  flipOut(onDone);
}

function hideFocus(mode = false) {
  if (!focusVisible) return;
  focusVisible = false;
  focusIndex = -1;
  currentHighlightWork = null;
  if (mode === 'close') { flipOut(); return; }
  const t = mode ? 0.25 : 0.4;
  if (titleChars.length) {
    gsap.to(titleChars, { opacity: 0, rotateY: -60, duration: reducedMotion() ? 0 : t, ease: 'power2.in', stagger: 0.008, overwrite: true });
  }
  gsap.to(metaEls(), { yPercent: -150, duration: reducedMotion() ? 0 : t * 0.8, ease: 'power2.in', stagger: 0.03, overwrite: true });
}

function setGridMode(e) {
  gridMode = e;
  setProgressVisible(!(e || listMode), 0.5);
  if (e) hideFocus(true);
}

function setListMode(e, t = true) {
  const s = listMode;
  listMode = e;
  const o = t && e !== s && (s || focusVisible);
  if (placeCall) placeCall.kill();
  const place = () => {
    const view = stageRef.value;
    if (!view) return;
    view.classList.toggle('is-list', e);
    view.classList.remove('is-list-out');
  };
  if (o && !reducedMotion()) placeCall = gsap.delayedCall(e ? 0.4 : 0.7, place);
  else place();
  setProgressVisible(!(e || gridMode), 0.5);
  if (e) {
    hideFocus(true);
    infoIndex = -1;
    markCurrent(0);
    revealList(0.35);
  } else if (s) {
    if (o) stageRef.value?.classList.add('is-list-out');
    concealList();
    hideListInfo();
  }
}

// Qt()：L 排版下列表悬停同步 + 底部元信息更新
function syncListHoverInfo() {
  if (!engine || layoutCode.value !== 'L') return;
  const hovered = listLiEls().findIndex((li) => li.matches(':hover'));
  if (hovered >= 0) engine.setListHover(hovered, false);
  else if (engine.listHover < 0) engine.setListHover(0, true);
  showListInfo(engine.listHover >= 0 ? engine.listHover : 0);
}

function onTintChange({ bg, ink, displayInk }) {
  const el = stageRef.value;
  const root = document.documentElement;
  root.style.setProperty('--echo-paper', bg);
  root.style.setProperty('--echo-ink', ink);
  root.style.setProperty('--echo-display-ink', displayInk || ink);
  if (!el) return;
  el.style.setProperty('--echo-paper', bg);
  el.style.setProperty('--echo-ink', ink);
  el.style.setProperty('--echo-display-ink', displayInk || ink);
}

function onSelectionChange(i, work, meta = {}) {
  if (layoutCode.value === 'L') return;
  if (i < 0 || !work) { hideFocus('close'); return; }
  if (meta.switching) {
    transitionOutFocus(() => {
      if (engine && engine.selected === i) showFocus(i);
    });
    return;
  }
  hideFocus(true);
  gsap.delayedCall(reducedMotion() ? 0 : (layoutCode.value === 'G' ? 0.15 : 0.5), () => {
    if (engine && engine.selected === i) showFocus(i);
  });
}

// ── 详情跳转（通知共享引擎：主图走原站 open() 飞行手接动画飞入详情 hero 位）────
function openPost(work) {
  if (!work || opening) return;
  opening = true;
  if (window.innerWidth > 1024 && !reducedMotion()) engine?.prepareDetail(work);
  markGalleryOpen();
  skipNextPageTransition();
  router
    .push({ name: 'echo-detail', params: { slug: work.slug } })
    .catch(() => {})
    .finally(() => {
      opening = false;
      if (route.name !== 'echo-detail' || route.params.slug !== work.slug) engine?.cancelPreparedDetail();
    });
}

function postHref(work) {
  return work ? router.resolve({ name: 'echo-detail', params: { slug: work.slug } }).fullPath : '#';
}
function onRowHover(i) {
  if (layoutCode.value !== 'L' || !active) return;
  engine?.setListHover(i, false);
  showListInfo(i);
}
function detailsTarget() {
  if (layoutCode.value === 'L') {
    const idx = engine && engine.listHover >= 0 ? engine.listHover : 0;
    return listRows.value[idx] || listRows.value[0] || null;
  }
  return currentHighlightWork || listRows.value[Math.max(0, focusIndex)] || null;
}
function onDetailsClick(e) {
  e.preventDefault();
  openPost(detailsTarget());
}

function onListClick(e, work, idx) {
  e.preventDefault();
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.button > 0) return;
  if (engine && (engine.scroll.dragging || performance.now() - engine.scroll._lastDragEndAt < 150)) return;
  openPost(work);
}

// ── 01–04 与 ALL / UNFILED 切换（原站 mt 流程）────────────────────────────
function updateUrlCat(cat) {
  try {
    const url = new URL(window.location.href);
    if (!cat || cat === 'ALL') url.searchParams.delete('cat');
    else url.searchParams.set('cat', cat);
    window.history.replaceState(window.history.state, '', url);
  } catch { /* 隐私模式 */ }
}

async function applySwitch(nextCode, nextCat, { animate = true, forceLayout = false } = {}) {
  const prevCode = layoutCode.value;
  const prevCat = activeCategory.value;
  activeCategory.value = nextCat;
  layoutCode.value = nextCode;
  updateUrlCat(nextCat);
  await nextTick();
  setGridMode(nextCode === 'G');
  setListMode(nextCode === 'L', animate);
  if (listInfoCall) listInfoCall.kill();

  if (engine) {
    if (!forceLayout && prevCode === nextCode && prevCat === nextCat) {
      // 同排版同分类且只是重复触发：仅确保 L 信息就位
      engine.refreshListBounds();
    } else {
      engine.transitionTo(nextCode, worksForCategory(nextCat), { animate });
      if (nextCode === 'L') {
        listInfoCall = gsap.delayedCall(animate && !reducedMotion() ? 1 : 0.05, () => syncListHoverInfo());
      }
    }
    nextTick(() => engine?.refreshListBounds());
    warmNextPersona();
  }
}

function warmNextPersona() {
  const generation = ++warmGeneration;
  clearTimeout(warmTimer);
  const current = engine;
  const i = LAYOUT_TABS.findIndex(t => t.code === layoutCode.value);
  const next = LAYOUT_TABS[(i + 1) % LAYOUT_TABS.length];
  if (!current || !next) return;
  // Warm the likely next wall progressively, at rest. Demand loading in
  // syncItems remains immediate and coalesces with any in-flight warm load.
  const works = worksForCategory(next.key);
  const urls = works.map(work => work.imageSrc || work.fullSrc).filter(Boolean);
  warmTimer = window.setTimeout(async () => {
    for (const url of urls) {
      while (sharedFlight.value && generation === warmGeneration && engine === current && active && !opening) await new Promise(resolve => setTimeout(resolve, 100));
      if (generation !== warmGeneration || engine !== current || !active || opening) break;
      if (current.cache.map.get(url)?.status === 'ready') continue;
      await new Promise(resolve => {
        if (typeof requestIdleCallback === 'function') requestIdleCallback(resolve, { timeout: 500 });
        else setTimeout(resolve, 50);
      });
      if (generation !== warmGeneration || engine !== current || !active || opening) break;
      await current.cache.load(url, -2);
    }
  }, 650);
}

function selectPersona(tab) {
  if (route.name !== 'echoes') return;
  if (performance.now() < switchLockUntil) return;
  if (activeCategory.value === tab.key && layoutCode.value === tab.code) return;
  switchLockUntil = performance.now() + 1000;
  applySwitch(tab.code, tab.key, { animate: true });
}

function selectAux(cat) {
  if (route.name !== 'echoes') return;
  if (performance.now() < switchLockUntil) return;
  if (activeCategory.value === cat) return;
  switchLockUntil = performance.now() + 1000;
  applySwitch(layoutCode.value, cat, { animate: true });
}

function syncCategoryFromUrl() {
  try {
    const raw = new URLSearchParams(window.location.search).get('cat');
    if (!raw) return;
    const cat = raw.toUpperCase();
    if (cat !== 'ALL' && !categoryTabs.value.includes(cat)) return;
    const code = codeForCategory(cat) || layoutCode.value || 'H';
    if (cat !== activeCategory.value || code !== layoutCode.value) {
      applySwitch(code, cat, { animate: activatedOnce });
    }
  } catch { /* ignore */ }
}

// ── 顶部头部高度让位（01–04 放在全局 #header 下方，不与其重叠）─────────────
let headerObs = null;
let headerTimer = 0;
let lastNavTop = -1;
function syncHeaderOffset() {
  const el = stageRef.value;
  if (!el) return;
  const header = document.getElementById('header');
  let bottom = 0;
  if (header) {
    const cs = getComputedStyle(header);
    if (cs.display !== 'none' && cs.visibility !== 'hidden' && Number(cs.opacity) > 0.05) {
      bottom = header.getBoundingClientRect().bottom;
    }
  }
  const px = Math.round(Math.max(bottom + 8, 22));
  if (px !== lastNavTop) {
    lastNavTop = px;
    el.style.setProperty('--echo-nav-top', `${px}px`);
  }
}

// ── 键盘交互（Esc 取消高亮；Enter 打开当前高亮作品）────────────────────────
function onKeyDown(e) {
  if (!active || route.name !== 'echoes') return;
  if (e.key === 'Escape') {
    engine?.clearHighlight();
  } else if (e.key === 'Enter') {
    const tag = document.activeElement?.tagName;
    if (tag === 'BUTTON' || tag === 'A' || tag === 'INPUT') return;
    if (engine && engine.selected >= 0 && performance.now() >= engine.keTime) {
      engine.openWork(engine.items[engine.selected]);
    }
  }
}

// ── 生命周期 ─────────────────────────────────────────────────────────────
let htmlObserver = null;
let resizeObs = null;

function mountEngine() {
  if (engine || !canvasRef.value || !stageRef.value) return;
  const initialCat = (() => {
    try { return (new URLSearchParams(window.location.search).get('cat') || '').toUpperCase(); }
    catch { return ''; }
  })();
  if (initialCat && (initialCat === 'ALL' || categoryTabs.value.includes(initialCat))) {
    activeCategory.value = initialCat;
    layoutCode.value = codeForCategory(initialCat) || 'H';
  }

  engine = new EchoesGalleryEngine({
    canvas: canvasRef.value,
    getContainer: () => stageRef.value,
    getBg: () => (document.documentElement.classList.contains('dark') ? siteDarkBackground() : '#f6f6f6'),
    getInk: () => (document.documentElement.classList.contains('dark') ? '#f1efea' : '#131311'),
    getListEl: () => listUlRef.value,
    getListOverflow: () => listOverflow(),
    getTopInset: () => (lastNavTop > 0 ? lastNavTop + (window.innerWidth <= 820 ? 68 : 34) : 84),
    onCountChange: (i, len) => setCount(i, len),
    onSelectionChange: (i, w, meta) => onSelectionChange(i, w, meta),
    onTintChange: (t) => onTintChange(t),
    onOpenItem: (w) => openPost(w),
  });

  const initialItems = worksForCategory(activeCategory.value);
  listMode = layoutCode.value === 'L';
  gridMode = layoutCode.value === 'G';
  stageRef.value.dataset.layout = layoutCode.value;
  stageRef.value.classList.toggle('is-list', listMode);

  // 先无动画就位，再播首次丝带入场 intro()
  engine.transitionTo(layoutCode.value, initialItems, { animate: false });
  engine.intro();
  onTintChange({
    bg: document.documentElement.classList.contains('dark') ? siteDarkBackground() : '#f6f6f6',
    ink: document.documentElement.classList.contains('dark') ? '#f1efea' : '#131311',
    displayInk: document.documentElement.classList.contains('dark') ? '#f1efea' : '#131311',
  });
  gsap.set(metaEls(), { yPercent: 150 });
  setProgressVisible(layoutCode.value === 'H' || layoutCode.value === 'V', 0.6, 0.7);
  if (layoutCode.value === 'L') {
    listInfoCall = gsap.delayedCall(0.7, () => syncListHoverInfo());
  }
  setCount(0, initialItems.length);

  engine.setPaused(route.name !== 'echoes' && route.name !== 'echo-detail');
  echoEngineRef.value = engine;
  active = route.name === 'echoes';
  activatedOnce = true;
  warmNextPersona();
}

function onResize() {
  syncHeaderOffset();
  engine?.handleResize();
  engine?.refreshListBounds();
}

onMounted(() => {
  document.documentElement.classList.add('blogs-lookback');
  document.documentElement.classList.add('echoes-locked');
  document.documentElement.classList.remove('blog-detail-open');
  window.scrollTo(0, 0);
  mountEngine();

  syncHeaderOffset();
  headerTimer = window.setInterval(syncHeaderOffset, 450);
  window.addEventListener('resize', onResize);
  window.addEventListener('keydown', onKeyDown);

  const header = document.getElementById('header');
  if (header && window.ResizeObserver) {
    headerObs = new ResizeObserver(() => syncHeaderOffset());
    headerObs.observe(header);
  }
  resizeObs = new ResizeObserver(() => onResize());
  if (stageRef.value) resizeObs.observe(stageRef.value);

  htmlObserver = new MutationObserver((records) => {
    for (const r of records) {
      if (r.attributeName !== 'class') continue;
      engine?.syncTheme();
      break;
    }
  });
  htmlObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });

  if (import.meta.env.DEV) window.__echoesEngine = engine; // dev 下调试探测用
});

onActivated(() => {
  document.documentElement.classList.add('blogs-lookback');
  document.documentElement.classList.add('echoes-locked');
  document.documentElement.classList.remove('blog-detail-open');
  active = route.name === 'echoes';
  if (!engine) mountEngine();
  engine?.setPaused(route.name !== 'echoes' && route.name !== 'echo-detail');
  if (engine) echoEngineRef.value = engine;
  if (active) {
    syncCategoryFromUrl();
    nextTick(() => {
      engine?.handleResize();
      engine?.refreshListBounds();
      syncHeaderOffset();
    });
  }
});

onDeactivated(() => {
  active = false;
  document.documentElement.classList.remove('blogs-lookback');
  document.documentElement.classList.remove('echoes-locked');
  placeCall?.kill();
  listInfoCall?.kill();
  engine?.setPaused(true);
});

// 详情打开时画布保持渲染（引擎切到 single 模式让 hero 平面飞入详情主图位），画廊 UI 覆盖层通过 .is-detail 隐去；
// 详情关闭回 /echoes 时 closeDetail 把主图飞回原位、其余卡升回原透明度。
watch(
  () => route.name,
  (name) => {
    const isEchoes = name === 'echoes';
    if (!engine) return;
    if (isEchoes) {
      active = true;
      engine.setPaused(false);
      nextTick(() => {
        if (!engine || route.name !== 'echoes' || engine.mode !== 'layout') return;
        // 若 URL 带了 cat（例如从详情点 tag / 浏览器后退），以 URL 分类为准走正规 applySwitch
        syncCategoryFromUrl();
        // openDetail 已不改动 engine.items，这里只做兜底对齐（走 transitionTo 官方接口）
        const want = worksForCategory(activeCategory.value);
        if (engine.items.length !== want.length || want.some((w, i) => engine.items[i]?.slug !== w.slug)) {
          engine.transitionTo(layoutCode.value, want, { animate: false });
        }
        engine.handleResize();
        engine.refreshListBounds();
        engine.updateListScrollDom();
        if (layoutCode.value === 'L') syncListHoverInfo();
      });
    } else if (name === 'echo-detail') {
      active = false;
      engine.setPaused(false);
      hideFocus(true);
    } else {
      engine.setPaused(true);
    }
  },
);

function cleanup() {
  active = false;
  ++warmGeneration; clearTimeout(warmTimer);
  clearInterval(headerTimer);
  window.removeEventListener('resize', onResize);
  window.removeEventListener('keydown', onKeyDown);
  headerObs?.disconnect(); headerObs = null;
  resizeObs?.disconnect(); resizeObs = null;
  htmlObserver?.disconnect(); htmlObserver = null;
  placeCall?.kill();
  listInfoCall?.kill();
  const dead = engine;
  engine?.destroy();
  engine = null;
  if (echoEngineRef.value === dead) echoEngineRef.value = null;
  document.documentElement.classList.remove('blogs-lookback');
  document.documentElement.classList.remove('echoes-locked');
  document.documentElement.style.removeProperty('--echo-paper');
  document.documentElement.style.removeProperty('--echo-ink');
  document.documentElement.style.removeProperty('--echo-display-ink');
  if (window.__echoesEngine) delete window.__echoesEngine;
}
onUnmounted(cleanup);

// 同页内 query 变化（如外部 router.replace 到 ?cat=ROMANTIC）
watch(
  () => route.query.cat,
  () => {
    if (route.name === 'echoes' && active) syncCategoryFromUrl();
  },
);
</script>

<template>
  <section
    ref="stageRef"
    class="echo-stage view--home"
    :class="{ 'is-detail': route.name === 'echo-detail' }"
    :data-layout="layoutCode"
    aria-label="Echoes gallery"
  >
    <canvas ref="canvasRef" class="echo-gl" aria-hidden="true"></canvas>

    <!-- 顶部人格排版切换（直接以人格名称表示，放在全局头部下方居中） -->
    <nav class="echo-nav__layouts" aria-label="Gallery layouts" @pointerdown.stop>
      <button
        v-for="t in LAYOUT_TABS"
        :key="t.key"
        class="lay"
        :class="{ 'is-active': layoutCode === t.code && activeCategory === t.key }"
        :aria-pressed="layoutCode === t.code && activeCategory === t.key"
        :aria-label="`${t.label} (${t.layoutName})`"
        type="button"
        @click="selectPersona(t)"
      >
        <span class="lay__name">{{ t.label }}</span>
      </button>
    </nav>

    <!-- 右上角分类：ALL / UNFILED（+ 其他非人格分类），只换筛选不换排版 -->
    <nav class="echo-nav__aux" aria-label="Categories" @pointerdown.stop>
      <button
        v-for="c in auxTabs"
        :key="c"
        class="aux-btn"
        :class="{ 'is-active': activeCategory === c }"
        :aria-pressed="activeCategory === c"
        type="button"
        @click="selectAux(c)"
      >{{ c }}</button>
    </nav>

    <!-- 高光标题（点击卡片后展开大字标题，字母 rotateY 翻入） -->
    <div ref="titleElRef" class="home__title" aria-hidden="true" translate="no"></div>

    <!-- Index 大字列表（04 L 排版） -->
    <nav ref="listNavRef" class="home__list" aria-label="Projects index">
      <ul ref="listUlRef">
        <li
          v-for="(work, i) in listRows"
          :key="work.slug"
          class="hl"
          :class="`hl--${i % 3}`"
          :data-i="i"
          @mouseenter="onRowHover(i)"
          @focusin="onRowHover(i)"
        >
          <a
            class="hl-t"
            :href="postHref(work)"
            translate="no"
            @click="onListClick($event, work, i)"
          >{{ (work.cardTitle || work.title).toUpperCase().replace('.', ' ') }}</a>
        </li>
      </ul>
    </nav>

    <!-- 元信息行：高光模式在高光大字下方；Index 模式在左下角 -->
    <div ref="focusWrapRef" class="home__focus" @pointerdown.stop>
      <div class="home__meta meta">
        <span class="home__m"><span ref="dateInnerRef"></span></span>
        <span class="home__m"><span ref="typeInnerRef"></span></span>
        <span class="home__m">
          <a
            ref="detailsRef"
            :href="postHref(detailsTarget())"
            class="cta home__details"
            @click.prevent="onDetailsClick"
          ><span>Details</span><i class="arr">↗</i></a>
        </span>
      </div>
    </div>

    <!-- 左下角进度计数（H / V 显示，G / L 隐藏） -->
    <div ref="progressRef" class="home__progress meta" aria-hidden="true">
      <span ref="countElRef">01</span>
      <span class="home__bar"><i ref="barFillRef"></i></span>
      <span ref="totalElRef">00</span>
    </div>
  </section>
</template>

<style>
/* ── ECHOES 全屏舞台（照搬 hmongouachon.com 的排版与 DOM 覆盖层样式）───────── */
:root,
html.blogs-lookback {
  --jb-bg: #fafafa;
  --jb-fg: #16161a;
  --jb-dim: #4b5563;
  --jb-line: #d1d5db;
}
html.dark.blogs-lookback {
  --jb-bg: var(--site-dark-bg);
  --jb-fg: #f2f2f2;
  --jb-dim: #8a8a8f;
  --jb-line: #26262a;
}
html.echoes-locked,
html.echoes-locked body {
  overflow: hidden;
}
html.blogs-lookback,
html.blogs-lookback body {
  background: var(--jb-bg);
}
html.blogs-lookback #header {
  --bg: var(--jb-bg);
  --text-primary: var(--jb-fg);
  --text-secondary: var(--jb-dim);
  --border: var(--jb-line);
  --border-color: var(--jb-line);
  --nav-surface: color-mix(in oklab, var(--jb-bg) 68%, transparent);
  --nav-border-color: var(--jb-line);
  --nav-item-color: var(--jb-dim);
  --nav-item-active: var(--jb-fg);
  --nav-curtain-bg: var(--jb-bg);
  --nav-curtain-line: var(--jb-line);
  --nav-curtain-ink: var(--jb-fg);
  --nav-curtain-muted: var(--jb-dim);
}

.echo-stage {
  --echo-paper: #f6f6f6; /* Legacy warm paper: #f1efea; retain for future palette archive. */
  --echo-ink: #131311;
  --echo-display-ink: #131311;
  --paper: var(--echo-paper);
  --ink: var(--echo-ink);
  --display-ink: var(--echo-display-ink);
  --mute: color-mix(in srgb, var(--echo-ink) 62%, transparent);
  --hair: color-mix(in srgb, var(--echo-ink) 14%, transparent);
  --display: clamp(3rem, 10.5vw, 12rem);
  --display-ls: -.03em;
  --gutter: clamp(22px, 3.8vw, 76px);
  --ease: cubic-bezier(.25, .46, .45, .94);
  --meta-size: clamp(12px, .833vw, 14px);
  --meta-weight: 500;
  --meta-ls: .16em;
  --font-ref: 'Poppins', 'Helvetica Neue', Arial, sans-serif;
  --echo-nav-top: 72px;

  position: fixed;
  inset: 0;
  z-index: 52;
  overflow: hidden;
  background-color: var(--echo-paper);
  color: var(--echo-ink);
  font-family: var(--font-ref);
  transition: background-color .9s var(--ease), color .9s var(--ease);
  touch-action: none;
  user-select: none;
  -webkit-user-select: none;
}
html.dark .echo-stage {
  --echo-paper: var(--site-dark-bg);
  --echo-ink: #f1efea;
  --echo-display-ink: #f1efea;
}
.echo-gl {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  display: block;
}
.echo-stage .meta {
  font-size: var(--meta-size);
  font-weight: var(--meta-weight);
  letter-spacing: var(--meta-ls);
  text-transform: uppercase;
  line-height: 1.6;
}

/* 顶部人格排版切换（位于全局 #header 下方居中；字体与下划线用我们原来的 .ba-cats__btn 风格） */
.echo-nav__layouts {
  position: absolute;
  top: calc(var(--echo-nav-top) + 4px);
  left: 50%;
  transform: translateX(-50%);
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 8px 20px;
  align-items: baseline;
  z-index: 10;
  font-family: 'JetBrains Mono', 'Space Mono', ui-monospace, monospace;
  font-size: 10px;
  font-weight: 400;
  letter-spacing: .14em;
  text-transform: uppercase;
  line-height: 1.6;
  color: var(--echo-ink);
  transition: opacity .3s var(--ease), color .9s var(--ease);
  white-space: nowrap;
}
.echo-stage .lay {
  position: relative;
  display: inline-flex;
  align-items: baseline;
  padding: 0 0 4px;
  margin: 0;
  border: 0;
  border-bottom: 1px solid transparent;
  border-radius: 0;
  background: transparent;
  font: inherit;
  letter-spacing: inherit;
  text-transform: inherit;
  cursor: pointer;
  color: color-mix(in srgb, var(--echo-ink) 52%, transparent);
  transition: color .18s ease, border-color .18s ease;
}
.echo-stage .lay:hover,
.echo-stage .lay:focus-visible { color: var(--echo-ink); }
.echo-stage .lay.is-active { color: var(--echo-ink); border-bottom-color: currentColor; }
.echo-stage .lay__name { white-space: nowrap; }

/* 详情打开时隐去画廊铬件，让画布与详情覆盖层接管画面 */
.echo-stage.is-detail .echo-nav__layouts,
.echo-stage.is-detail .echo-nav__aux,
.echo-stage.is-detail .home__progress,
.echo-stage.is-detail .home__focus {
  opacity: 0 !important;
  pointer-events: none !important;
}
.echo-stage.is-detail .home__list,
.echo-stage.is-detail .home__title {
  opacity: 0 !important;
  pointer-events: none !important;
  transition: opacity .3s var(--ease);
}

/* 右上角 ALL / UNFILED：与中间人格导航同一水平线，字体/按钮样式完全沿用 .lay */
.echo-nav__aux {
  position: absolute;
  top: calc(var(--echo-nav-top) + 4px);
  right: var(--gutter);
  display: flex;
  align-items: baseline;
  gap: 18px;
  z-index: 10;
  font-family: 'JetBrains Mono', 'Space Mono', ui-monospace, monospace;
  font-size: 10px;
  font-weight: 400;
  letter-spacing: .14em;
  text-transform: uppercase;
  line-height: 1.6;
  color: var(--echo-ink);
  transition: color .9s var(--ease);
  white-space: nowrap;
}
.echo-stage .aux-btn {
  position: relative;
  display: inline-flex;
  align-items: baseline;
  border: 0;
  border-bottom: 1px solid transparent;
  border-radius: 0;
  background: transparent;
  padding: 0 0 4px;
  margin: 0;
  font: inherit;
  color: color-mix(in srgb, var(--echo-ink) 52%, transparent);
  letter-spacing: inherit;
  text-transform: inherit;
  cursor: pointer;
  transition: color .18s ease, border-color .18s ease;
}
.echo-stage .aux-btn:hover,
.echo-stage .aux-btn:focus-visible { color: var(--echo-ink); }
.echo-stage .aux-btn.is-active { color: var(--echo-ink); border-bottom-color: currentColor; }

/* 高光标题与元信息 */
.echo-stage .home__title {
  color: var(--display-ink, var(--ink));
  position: absolute;
  left: 12.5vw;
  top: 50%;
  transform: translateY(-50%);
  width: 78vw;
  font-size: var(--display);
  font-weight: 700;
  letter-spacing: var(--display-ls);
  line-height: 1.08;
  text-transform: uppercase;
  pointer-events: none;
  z-index: 3;
  transition: color .9s var(--ease);
}
.echo-stage .home__title .ch {
  display: inline-block;
  position: relative;
  margin-right: 3.25vw;
  transform-style: preserve-3d;
  will-change: transform, opacity;
  opacity: 0;
}
.echo-stage .home__title .ch.is-end { margin-right: 0; }

.echo-stage .home__focus {
  position: absolute;
  left: 18vw;
  top: calc(50% + (var(--title-lines, 2) * .54 + .11) * var(--display));
  text-align: left;
  z-index: 4;
  color: var(--ink);
}
.echo-stage .home__meta { display: flex; flex-direction: row; align-items: baseline; gap: 2.5vw; }
.echo-stage .home__m { overflow: hidden; display: inline-block; }
.echo-stage .home__m > span { display: inline-block; padding: 0; vertical-align: bottom; white-space: nowrap; }
.echo-stage .home__m .cta { margin-top: 8px; }
.echo-stage .cta {
  display: inline-flex;
  align-items: center;
  gap: 9px;
  position: relative;
  padding: 0 0 4px;
  font-size: var(--meta-size);
  font-weight: var(--meta-weight);
  letter-spacing: var(--meta-ls);
  text-transform: uppercase;
  color: var(--ink);
  text-decoration: none;
  white-space: nowrap;
}
.echo-stage .cta::after {
  content: '';
  position: absolute;
  left: 0;
  bottom: 0;
  width: 100%;
  height: 1px;
  background: currentColor;
  opacity: .35;
}
.echo-stage .cta .arr {
  font-style: normal;
  display: inline-block;
  font-size: 1.55em;
  line-height: .6;
  transform: translateY(-1px);
  transition: transform .45s var(--ease);
}
.echo-stage .cta:hover .arr { transform: translate(3px, -4px); }

/* 左下角进度条 */
.echo-stage .home__progress {
  position: absolute;
  left: var(--gutter);
  bottom: var(--gutter);
  display: flex;
  align-items: center;
  gap: 14px;
  color: var(--mute);
  font-variant-numeric: tabular-nums;
  z-index: 4;
  opacity: 0;
  visibility: hidden;
  pointer-events: none;
  transition: color .9s var(--ease);
}
.echo-stage .home__progress > span:first-child { color: var(--ink); }
.echo-stage .home__bar { position: relative; width: clamp(60px, 9vw, 140px); height: 1px; background: var(--hair); }
.echo-stage .home__bar i {
  position: absolute;
  inset: 0;
  background: var(--ink);
  transform-origin: left;
  transform: scaleX(0);
  transition: transform .9s var(--ease), background-color .9s var(--ease);
}

/* Index（04 L）列表：错落右缩进 .hl--0/1/2 */
.echo-stage .home__list {
  display: none;
  position: absolute;
  top: 0;
  right: var(--gutter);
  bottom: 0;
  z-index: 3;
  text-align: right;
  pointer-events: none;
}
.echo-stage.view--home[data-layout='L'] .home__list,
.echo-stage.view--home.is-list-out .home__list { display: block; }
.echo-stage.view--home.is-list .home__title { display: none; }
.echo-stage.view--home.is-list .home__focus {
  left: var(--gutter);
  bottom: var(--gutter);
  top: auto;
  text-align: left;
}
.echo-stage.view--home.is-list .home__meta { align-items: baseline; }
.echo-stage.view--home.is-list .home__m .cta { margin-top: 0; }
.echo-stage .home__list ul { list-style: none; margin: 0; padding: 20vh 0 0; will-change: transform; }
.echo-stage .home__list li {
  overflow: hidden;
  cursor: pointer;
  padding-left: 3vw;
  margin-left: -3vw;
  pointer-events: auto;
}
.echo-stage .hl-t {
  color: var(--display-ink, var(--ink));
  display: inline-block;
  font-size: clamp(2rem, 4.8vw, 5.4rem);
  font-weight: 700;
  letter-spacing: var(--display-ls);
  line-height: 1;
  text-transform: uppercase;
  text-decoration: none;
  opacity: .5;
  transition: transform .55s var(--ease), opacity .4s var(--ease), letter-spacing .55s var(--ease), color .9s var(--ease);
}
.echo-stage .hl--1 .hl-t { margin-right: 7vw; }
.echo-stage .hl--2 .hl-t { margin-right: 2.8vw; }
.echo-stage .home__list li.is-current .hl-t,
.echo-stage .home__list li:hover .hl-t {
  opacity: 1;
  transform: translate(-.7vw);
  letter-spacing: .005em;
}
.echo-stage .home__list.is-anim .hl-t { transition: letter-spacing .55s var(--ease); }

@media (max-width: 1180px) {
  .echo-nav__aux {
    right: var(--gutter);
    gap: 14px;
  }
}

@media (max-width: 820px) {
  .echo-stage {
    --display: clamp(2.4rem, 11vw, 3.6rem);
    --gutter: 20px;
  }
  .echo-nav__layouts { gap: 8px 12px; letter-spacing: .12em; font-size: 9px; }
  .echo-nav__aux { gap: 12px; letter-spacing: .12em; font-size: 9px; }
  .echo-stage .home__title {
    left: 5vw;
    width: 90vw;
    top: auto;
    bottom: calc(74% + 24px);
    transform: none;
    text-align: center;
    line-height: 1.05;
  }
  .echo-stage .home__title .ch { margin-right: 1.4vw; }
  .echo-stage .home__title .ch.is-end { margin-right: 0; }
  .echo-stage .home__focus {
    left: 0;
    right: 0;
    top: calc(74% + 30px);
    bottom: auto;
    transform: none;
    text-align: center;
  }
  .echo-stage .home__meta { flex-wrap: wrap; gap: 10px 18px; justify-content: center; }
  .echo-stage .home__bar { width: 56px; }
  .echo-stage .hl-t { font-size: clamp(1.5rem, 7.5vw, 2.4rem); }
  .echo-stage.view--home[data-layout='L'] .home__list {
    top: calc(max(var(--echo-nav-top) + 28px, 8.5vh) + 42.5vw + 24px);
    bottom: 26vh;
    overflow: hidden;
    -webkit-mask-image: linear-gradient(to bottom, transparent, #000 22px, #000 calc(100% - 22px), transparent);
    mask-image: linear-gradient(to bottom, transparent, #000 22px, #000 calc(100% - 22px), transparent);
  }
  .echo-stage.view--home[data-layout='L'] .home__list ul { padding-top: 22px; }
  .echo-stage.view--home.is-list .home__focus {
    left: 8vw;
    right: auto;
    top: auto;
    bottom: 15vh;
    text-align: left;
  }
  .echo-stage.view--home.is-list .home__meta { justify-content: flex-start; }
}
</style>
