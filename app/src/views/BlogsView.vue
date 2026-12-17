<script setup>
// ECHOES 列表页：只保留 ARCHIVE「作品卷轴」视图。
// 中间一张封面，左栏是序号索引，右栏是这一篇的元信息，下方标题随封面切换做动效。
// 页面锁死一屏，滚轮 / 方向键 / 触屏上下滑动只负责换篇。
import { computed, nextTick, onActivated, onDeactivated, onMounted, onUnmounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { gsap } from 'gsap';
import { blogPosts } from '../data/blogPosts.js';
import { skipNextPageTransition } from '../composables/usePageTransition.js';

const route = useRoute();
const router = useRouter();

const opening = ref(false);
// 从详情按 Esc 返回时：从旧址 FLIP 回整屏居中，左右两栏淡入
const returningFromDetail = ref(false);
let returnTimer = 0;
let pendingReturn = null;
// 返回 FLIP 用一张 fixed 的临时封面：它不受 reel / frame 的 overflow 裁切，
// 也不会把上下相邻作品顶出来。其余元素（标题 / 分类 / 邻居）用 WAAPI 补间
// CSS 的独立 translate/scale，保留它们原有的 transform 排版。
let flyClone = null;
let flyActiveImg = null;
let flyTween = null;
let returnAnims = [];

function cleanupReturnFly() {
  flyTween?.kill();
  flyTween = null;
  returnAnims.forEach((a) => { try { a.cancel(); } catch {} });
  returnAnims = [];
  if (flyClone) {
    flyClone.remove();
    flyClone = null;
  }
  if (flyActiveImg) {
    flyActiveImg.style.visibility = '';
    flyActiveImg = null;
  }
}

// ── ARCHIVE：east64films 式「作品卷轴」───────────────────────────────────
function yearOf(dateStr) {
  const m = String(dateStr || '').match(/(\d{4})/);
  return m ? m[1] : '';
}

function normalizeArchiveEntry(p, globalIndex) {
  return {
    ...p,
    category: String(p.category || 'UNFILED').toUpperCase(),
    tags: Array.isArray(p.tags) ? p.tags.map((t) => String(t).toUpperCase()) : [],
    // 全站时间序号：最早发布 = 01，最新 = 最大。筛选/滚动都不能改变这个号。
    globalIndex,
    year: yearOf(p.cardDate || p.date),
  };
}

// 分类来自 CMS 的每篇文章，不写死白名单：新增/改名/删掉某分类的文章之后，
// 重建一次，这一排 tab 会跟着变。
const activeCategory = ref('ALL');
const categoryTabs = computed(() => {
  const set = new Set();
  for (const p of blogPosts) {
    const c = String(p.category || 'UNFILED').toUpperCase();
    if (c) set.add(c);
  }
  return [...set].sort();
});
const categoryNav = computed(() => ['ALL', ...categoryTabs.value]);

// 从链接带 ?cat= 进来时定位到对应分类。keep-alive 下 setup 只跑一次，
// 从首页人格卡换着分类点进来时要靠 onActivated 再同步一次。
function syncCategoryFromUrl() {
  try {
    const c = new URLSearchParams(window.location.search).get('cat');
    if (!c) return;
    const cat = c.toUpperCase();
    if ((cat === 'ALL' || categoryTabs.value.includes(cat)) && cat !== activeCategory.value) {
      activeCategory.value = cat;
      archiveIndex.value = 0;
      archiveDir.value = 1;
    }
  } catch {
    /* 隐私模式 */
  }
}

function setCategory(c) {
  const cat = String(c || 'ALL').toUpperCase();
  if (cat === activeCategory.value) return;
  activeCategory.value = cat;
  archiveIndex.value = 0;
  archiveDir.value = 1;
  try {
    const url = new URL(window.location.href);
    if (cat === 'ALL') url.searchParams.delete('cat');
    else url.searchParams.set('cat', cat);
    window.history.replaceState(window.history.state, '', url);
  } catch {
    /* 隐私模式 */
  }
}

// 扁平作品列表，保留发布时间顺序（desc）；按左上角分类筛选。
const archiveWorks = computed(() => {
  const list = blogPosts.map((p, i) => normalizeArchiveEntry(p, i));
  if (activeCategory.value === 'ALL') return list;
  return list.filter((p) => p.category === activeCategory.value);
});

const initialSlug = route.name === 'echo-detail' ? String(route.params.slug || '') : '';
const initialIndex = blogPosts.findIndex((p) => p.slug === initialSlug);
const archiveIndex = ref(initialIndex >= 0 ? initialIndex : 0);

// 导航的焦点下标：封面始终留在列表里，不因打开详情而被抽走。
function navCenterIndex() {
  const list = archiveWorks.value;
  if (!list.length) return 0;
  return Math.max(0, Math.min(list.length - 1, archiveIndex.value));
}

// 当前项上下的邻居：做成竖向预览框（中图上下会露出前后作品）。
// 只渲染 active 前后各 2 篇。
const archiveFrames = computed(() => {
  const list = archiveWorks.value;
  const n = list.length;
  if (!n) return [];
  const center = navCenterIndex();
  const out = [];
  for (let i = center - 1; i >= 0 && center - i <= 2; i -= 1) {
    out.unshift({ work: list[i], no: i, d: -(center - i) });
  }
  out.push({ work: list[center], no: center, d: 0 });
  for (let i = center + 1; i < n && i - center <= 2; i += 1) {
    out.push({ work: list[i], no: i, d: i - center });
  }
  return out;
});

const activeWork = computed(() => archiveWorks.value[navCenterIndex()] || null);

// 当前是往上翻还是往下翻：左右两栏的信息跟着这个方向滚，而不是原地换字。
const archiveDir = ref(1);

// 左栏：以当前篇为中心的序号 + 文章名，只铺前后各 10 行。
const archiveIndexWindow = computed(() => {
  const list = archiveWorks.value;
  const n = list.length;
  if (!n) return [];
  const center = navCenterIndex();
  const out = [];
  for (let i = center - 1; i >= 0 && center - i <= 10; i -= 1) {
    out.unshift({ work: list[i], no: i, d: -(center - i) });
  }
  out.push({ work: list[center], no: center, d: 0 });
  for (let i = center + 1; i < n && i - center <= 10; i += 1) {
    out.push({ work: list[i], no: i, d: i - center });
  }
  return out;
});

// 进度读数（右下角）
const archiveProgress = computed(() => {
  const list = archiveWorks.value;
  const center = navCenterIndex();
  return { cur: center + 1, total: list.length };
});

// 离中心越远越淡；中心那一行全亮。
function railOpacity(d) {
  if (d === 0) return 1;
  return Math.max(0.1, 0.46 - Math.abs(d) * 0.05);
}

function setArchiveIndex(i) {
  const list = archiveWorks.value;
  const n = list.length;
  if (!n) return;
  const next = Math.max(0, Math.min(n - 1, i));
  if (next === archiveIndex.value) return;
  archiveDir.value = next > archiveIndex.value ? 1 : -1;
  archiveIndex.value = next;
}

function stepArchive(dir) {
  setArchiveIndex(navCenterIndex() + dir);
}

// 滚轮翻页。窗口已经锁死不能滚动，滚轮在这里只负责换上一篇/下一篇；
// 用一道短锁避免一次滚动惯性连翻好几篇。
let archiveWheelLock = false;
function onArchiveWheel(e) {
  const dy = e.deltaY || 0;
  if (!dy) return;
  e.preventDefault();
  if (archiveWheelLock || Math.abs(dy) < 8) return;
  archiveWheelLock = true;
  stepArchive(dy > 0 ? 1 : -1);
  window.setTimeout(() => { archiveWheelLock = false; }, 380);
}

// 键盘：↑↓ / PageUp PageDown 换篇。
function onArchiveKey(e) {
  if (route.name !== 'echoes' && route.name !== 'echo-detail') return;
  if (e.key === 'ArrowDown' || e.key === 'PageDown') {
    e.preventDefault();
    stepArchive(1);
  } else if (e.key === 'ArrowUp' || e.key === 'PageUp') {
    e.preventDefault();
    stepArchive(-1);
  }
}

// 触屏竖向滑动换篇（窗口锁死后，滑动不会再滚页面）。
let archiveTouchY = null;
function onArchiveTouchStart(e) {
  archiveTouchY = e.touches?.[0]?.clientY ?? null;
}
function onArchiveTouchEnd(e) {
  if (archiveTouchY == null) return;
  const endY = e.changedTouches?.[0]?.clientY ?? archiveTouchY;
  const dy = archiveTouchY - endY;
  archiveTouchY = null;
  if (Math.abs(dy) >= 44) stepArchive(dy > 0 ? 1 : -1);
}

// 量一下固定导航的实际高度，分类区从这条线往下排，避免和导航重叠。
function syncHeaderOffset() {
  const header = document.getElementById('header') || document.querySelector('header');
  const h = header ? (header.offsetHeight || header.getBoundingClientRect().height) : 84;
  document.documentElement.style.setProperty('--ba-nav-bottom', `${Math.max(56, Math.round(h))}px`);
}

function bindArchiveControls() {
  window.addEventListener('keydown', onArchiveKey);
  window.addEventListener('resize', syncHeaderOffset);
  syncHeaderOffset();
  window.requestAnimationFrame(syncHeaderOffset);
  window.setTimeout(syncHeaderOffset, 260);
  window.setTimeout(syncHeaderOffset, 800);
  document.fonts?.ready?.then(syncHeaderOffset).catch(() => {});
}
function unbindArchiveControls() {
  window.removeEventListener('keydown', onArchiveKey);
  window.removeEventListener('resize', syncHeaderOffset);
}

// 序号补零：列表按最新在上排，但编号是时间顺序 —— 最早发布 = 01，最新 = 最大号。
function pad(n) {
  return String(blogPosts.length - n).padStart(2, '0');
}

// "OCTOBER 10, 2026 · 11:55 PM" → "OCT 10, 2026"。取不到就返回空串，模板里 v-if 兜住。
function monthOf(dateStr) {
  const m = String(dateStr || '').match(/^([A-Za-z]{3})[A-Za-z]*\s+(\d{1,2}),\s*(\d{4})/);
  return m ? `${m[1].toUpperCase()} ${m[2]}, ${m[3]}` : '';
}

// ── 点封面 → 右侧详情（两等分：左半列表 / 右半正文）───────────────────────
// 直接跳转：被点的封面继续留在列表里（不抽走、不渐隐）。
function openPost(post, query = null) {
  if (opening.value || !post) return;
  opening.value = true;
  skipNextPageTransition();
  router
    .push({ name: 'echo-detail', params: { slug: post.slug }, ...(query ? { query } : {}) })
    .catch(() => {})
    .finally(() => { opening.value = false; });
}

function onArchiveOpen(work) {
  if (!work) return;
  const post = blogPosts.find((p) => p.slug === work.slug) || work;
  openPost(post);
}

// 详情里换篇时把 ARCHIVE 的焦点同步过去（事件从 BlogDetailView 发）。
function onDetailSlug(event) {
  const slug = event?.detail?.slug;
  if (!slug) return;
  const idx = blogPosts.findIndex((p) => p.slug === slug);
  if (idx >= 0 && archiveIndex.value !== idx) archiveIndex.value = idx;
}

// 详情退出前（close 里）先把左半区可见元素的屏幕矩形记下来，回来时做 FLIP 起点
function onBeforeReturn(event) {
  pendingReturn = event?.detail || null;
}

function activate() {
  document.documentElement.classList.add('blogs-lookback');
  document.documentElement.classList.add('echoes-locked');
  document.documentElement.classList.remove('blog-detail-open');
  window.scrollTo(0, 0);
  bindArchiveControls();
}

function deactivate() {
  document.documentElement.classList.remove('blogs-lookback');
  document.documentElement.classList.remove('echoes-locked');
  clearTimeout(returnTimer);
  returningFromDetail.value = false;
  cleanupReturnFly();
  unbindArchiveControls();
}

// 详情 → 列表：把当前封面从分栏位置 FLIP 回整屏中心，随后两侧栏淡入。
watch(
  () => route.name,
  async (name, oldName) => {
    if (name !== 'echoes') {
      clearTimeout(returnTimer);
      returningFromDetail.value = false;
      cleanupReturnFly();
      if (name !== 'echo-detail') pendingReturn = null;
      return;
    }
    if (oldName !== 'echo-detail') {
      pendingReturn = null;
      return;
    }
    // 从详情按 Esc 回来时，焦点还留在之前点开的封面上（键盘模态会触发
    // :focus-visible 描边），翻页后那个框被 reel 裁成上下两条白边 —— 清掉它。
    const focused = document.activeElement;
    if (focused && typeof focused.closest === 'function' && focused.closest('.ba-frame')) {
      focused.blur();
    }
    const snapshot = pendingReturn;
    pendingReturn = null;
    returningFromDetail.value = true;
    clearTimeout(returnTimer);
    returnTimer = window.setTimeout(() => { returningFromDetail.value = false; }, 1050);
    const from = snapshot?.rect;
    if (!from || !from.width || !from.height || typeof window.matchMedia !== 'function'
      || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    await nextTick();
    const img = document.querySelector('.ba-frame.is-active img');
    const to = img?.getBoundingClientRect();
    if (!img || !to || !to.width || !to.height) return;
    cleanupReturnFly();

    // 同一个缓动补间标题 / 分类栏 / 上下邻居，避免布局切换时闪一下
    const EASE = 'cubic-bezier(0.77, 0, 0.175, 1)';
    const DUR = 720;
    // WAAPI 的 scale 绕元素中心，所以按「中心对齐」算位移；只平移的元素也走同一函数
    const flip = (el, oldRect, withScale = true) => {
      if (!el || !oldRect || !oldRect.width || !oldRect.height) return;
      const now = el.getBoundingClientRect();
      if (!now.width || !now.height) return;
      const sx = withScale ? oldRect.width / now.width : 1;
      const sy = withScale ? oldRect.height / now.height : 1;
      const dx = withScale
        ? (oldRect.left + oldRect.width / 2) - (now.left + now.width / 2)
        : oldRect.left - now.left;
      const dy = withScale
        ? (oldRect.top + oldRect.height / 2) - (now.top + now.height / 2)
        : oldRect.top - now.top;
      if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5
        && Math.abs(sx - 1) < 0.002 && Math.abs(sy - 1) < 0.002) return;
      const anim = el.animate(
        [
          { translate: `${dx}px ${dy}px`, scale: `${sx} ${sy}` },
          { translate: '0px 0px', scale: '1 1' },
        ],
        { duration: DUR, easing: EASE, fill: 'both' }
      );
      returnAnims.push(anim);
      anim.onfinish = () => { anim.cancel(); };
    };

    flip(document.querySelector('.ba-caption'), snapshot.caption);
    // 分类栏是撑满整行的容器，宽度从分栏的 676 变成整屏的 1328；只平移内容起点
    flip(document.querySelector('.ba-cats'), snapshot.cats, false);
    document.querySelectorAll('.ba-frame:not(.is-active)').forEach((el) => {
      flip(el, snapshot.frames?.[el.dataset.slug]);
    });

    const clone = document.createElement('img');
    clone.src = img.currentSrc || img.src;
    clone.alt = '';
    clone.decoding = 'sync';
    Object.assign(clone.style, {
      position: 'fixed',
      left: `${to.left}px`,
      top: `${to.top}px`,
      width: `${to.width}px`,
      height: `${to.height}px`,
      zIndex: '80',
      objectFit: 'contain',
      pointerEvents: 'none',
      userSelect: 'none',
      display: 'block',
      margin: '0',
      maxWidth: 'none',
      maxHeight: 'none',
      transformOrigin: 'top left',
      willChange: 'transform',
    });
    document.body.appendChild(clone);
    img.style.visibility = 'hidden';
    flyClone = clone;
    flyActiveImg = img;
    flyTween = gsap.fromTo(
      clone,
      {
        x: from.left - to.left,
        y: from.top - to.top,
        scaleX: from.width / to.width,
        scaleY: from.height / to.height,
      },
      {
        x: 0,
        y: 0,
        scaleX: 1,
        scaleY: 1,
        duration: 0.72,
        ease: 'power3.inOut',
        onComplete: cleanupReturnFly,
      }
    );
  }
);

onMounted(() => {
  activate();
  window.addEventListener('echoes-detail-slug', onDetailSlug);
  window.addEventListener('echoes-before-return', onBeforeReturn);
});

onActivated(() => {
  syncCategoryFromUrl();
  activate();
});

onDeactivated(() => {
  deactivate();
});

onUnmounted(() => {
  deactivate();
  window.removeEventListener('echoes-detail-slug', onDetailSlug);
  window.removeEventListener('echoes-before-return', onBeforeReturn);
});

// 联调探针：只暴露函数，不参与渲染。
if (typeof window !== 'undefined') {
  window.__jb = {
    open: openPost,
    openAt: (i) => openPost(blogPosts[i]),
    state: () => ({
      opening: opening.value,
      route: router.currentRoute.value.fullPath,
    }),
  };
}
</script>

<template>
  <main
    class="page active blogs-lookback-page is-archive"
    :class="{ 'is-returning-detail': returningFromDetail }"
  >
    <!-- ARCHIVE：窗口锁死的作品卷轴 —— 中图、上下预览、左序号、右信息、下方标题动效 -->
    <section
      class="ba-archive"
      role="region"
      aria-label="Echo archive"
      @wheel="onArchiveWheel"
      @touchstart.passive="onArchiveTouchStart"
      @touchend.passive="onArchiveTouchEnd"
    >
      <div class="ba-stage">
        <nav class="ba-cats" aria-label="Categories">
          <span class="ba-cats__label">CATEGORY</span>
          <button
            v-for="c in categoryNav"
            :key="c"
            type="button"
            class="ba-cats__btn"
            :class="{ 'is-active': activeCategory === c }"
            :aria-pressed="activeCategory === c"
            @click="setCategory(c)"
          >{{ c }}</button>
        </nav>

        <div v-if="activeWork" class="ba-slug">
          <!-- 左栏：序号 + 文章名，整列跟着中间的卷轴一起上下滚 -->
          <aside class="ba-idx" aria-label="Index">
            <button
              v-for="row in archiveIndexWindow"
              :key="row.work.slug"
              type="button"
              class="ba-idx__row"
              :class="{ 'is-active': row.d === 0 }"
              :style="{ '--d': String(row.d), opacity: railOpacity(row.d) }"
              :aria-current="row.d === 0 ? 'true' : undefined"
              @click="setArchiveIndex(row.no)"
            >
              <span class="ba-idx__no">{{ pad(row.work.globalIndex) }}</span>
              <span class="ba-idx__title">{{ row.work.cardTitle }}</span>
            </button>
          </aside>

          <!-- 中间：主图与上下预览 + 下方大标题 -->
          <div class="ba-center">
            <div class="ba-reel">
              <button
                v-for="f in archiveFrames"
                :key="f.work.slug"
                type="button"
                class="ba-frame"
                :class="{
                  'is-active': f.d === 0,
                }"
                :data-slug="f.work.slug"
                :style="{ '--d': String(f.d), '--s': f.d === 0 ? 1 : 0.86, zIndex: 10 - Math.abs(f.d) }"
                :aria-label="f.d === 0 ? `打开 ${f.work.cardTitle}` : `切换到 ${f.work.cardTitle}`"
                @click="f.d === 0 ? onArchiveOpen(f.work) : setArchiveIndex(f.no)"
              >
                <img
                  v-if="f.work.image?.src || f.work.image?.fullSrc"
                  :src="f.work.image.src || f.work.image.fullSrc"
                  :alt="f.work.cardTitle"
                  :loading="Math.abs(f.d) <= 1 ? 'eager' : 'lazy'"
                  decoding="async"
                  crossorigin="anonymous"
                />
                <span v-else class="ba-frame__blank">{{ pad(f.work.globalIndex) }}</span>
              </button>
            </div>

            <div class="ba-caption">
              <Transition :name="archiveDir < 0 ? 'ba-roll-up' : 'ba-roll-down'" mode="out-in">
                <div :key="activeWork.slug" class="ba-caption__inner">
                  <!-- 图片下方只留大标题 -->
                  <h2 class="ba-caption__title">{{ activeWork.cardTitle }}</h2>
                </div>
              </Transition>
            </div>
          </div>

          <!-- 右栏：这一篇的元信息；同样按翻页方向滚进滚出 -->
          <aside class="ba-info" aria-label="Entry information">
            <Transition :name="archiveDir < 0 ? 'ba-roll-up' : 'ba-roll-down'" mode="out-in">
              <div :key="activeWork.slug" class="ba-info__inner">
                <div class="ba-info__col">
                  <span class="ba-info__k">CATEGORY</span>
                  <span class="ba-info__v">{{ activeWork.category }}</span>
                </div>
                <div class="ba-info__col">
                  <span class="ba-info__k">DATE</span>
                  <span class="ba-info__v">{{ monthOf(activeWork.cardDate) }}</span>
                </div>
                <div class="ba-info__col">
                  <span class="ba-info__k">READ</span>
                  <span class="ba-info__v">{{ activeWork.readTime || '—' }}</span>
                </div>
                <div v-if="activeWork.tags.length" class="ba-info__tags">
                  <span class="ba-info__k">TAGS</span>
                  <div class="ba-info__taglist">
                    <span v-for="tag in activeWork.tags" :key="tag" class="ba-tag">{{ tag }}</span>
                  </div>
                </div>
              </div>
            </Transition>
          </aside>
        </div>

        <p v-else class="ba-empty">No entries match.</p>

        <!-- 右下：进度 -->
        <div v-if="archiveProgress.total" class="ba-progress">
          {{ String(archiveProgress.cur).padStart(2, '0') }}
          <span>/</span>
          {{ String(archiveProgress.total).padStart(2, '0') }}
        </div>
      </div>
    </section>
  </main>
</template>

<style scoped>
/* ── 页面底层：把 .page 的纵向滚动关掉，这一页锁死一屏 ─────────────────── */
.blogs-lookback-page {
  overflow: hidden;
  height: 100vh;
}
/* 锁住 ARCHIVE 时连浏览器根滚动的默认滚动条一起去掉 */
:global(html.echoes-locked),
:global(html.echoes-locked body) {
  overflow: hidden;
}

/* ── 这一页自己的调色板（亮/暗两套）────────────────────────────────────── */
:global(html.blogs-lookback) {
  --jb-bg: #fafafa;
  --jb-fg: #16161a;
  --jb-dim: #4b5563;
  --jb-line: #d1d5db;
  --jb-faint: #8b8f96;
  background: var(--jb-bg);
}
:global(html.dark.blogs-lookback) {
  --jb-bg: #0b0b0c;
  --jb-fg: #f2f2f2;
  --jb-dim: #8a8a8f;
  --jb-line: #26262a;
  --jb-faint: #4a4a4f;
}
:global(html.blogs-lookback body) {
  background: var(--jb-bg);
}
/* header 是 fixed 的：把这页的调色板映射到它的变量上，两者才同色。 */
:global(html.blogs-lookback #header) {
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
:global(html.dark.blogs-lookback #header) {
  --nav-surface: color-mix(in oklab, var(--jb-bg) 62%, transparent);
}

/* ── 详情打开时：列表收进左半区（两等分：左 50vw 列表 / 右 50vw 正文）────
   过渡只写在"进入分栏"的状态上：去程平滑收拢，返程宽度瞬间还原。 */
.blogs-lookback-page .ba-archive {
  right: auto;
  width: 100vw;
}

@media (min-width: 1025px) {
  main.blogs-lookback-page.is-under-split {
    position: fixed;
    left: 0;
    top: 0;
    bottom: 0;
    width: 50vw;
    min-height: 0;
    overflow: hidden;
    transition: width 0.85s cubic-bezier(0.22, 1, 0.36, 1);
  }

  main.blogs-lookback-page.is-under-split .ba-archive {
    left: 0;
    right: auto;
    width: 50vw;
    transition: width 0.85s cubic-bezier(0.22, 1, 0.36, 1);
  }

  /* 左半区只留中间那一列封面（序号列与右信息栏都收掉） */
  main.blogs-lookback-page.is-under-split .ba-slug {
    grid-template-columns: minmax(0, 1fr);
    gap: 0;
  }

  main.blogs-lookback-page.is-under-split .ba-idx,
  main.blogs-lookback-page.is-under-split .ba-info {
    display: none;
  }

  main.blogs-lookback-page.is-under-split .ba-stage {
    padding: max(88px, calc(var(--ba-nav-bottom, 84px) + 14px)) 22px 26px;
  }
}

/* ── 从详情返回整屏：临时封面由 fixed 图层 FLIP 回整屏居中，
   随后两侧栏 / 标题 / 邻居淡入（reel 始终裁切，不放出相邻作品） */
main.blogs-lookback-page.is-returning-detail .ba-idx {
  animation: ba-return-fade 0.45s ease 0.16s both;
}
main.blogs-lookback-page.is-returning-detail .ba-info__inner {
  animation: ba-return-side 0.5s cubic-bezier(0.22, 1, 0.36, 1) 0.12s both;
}

@keyframes ba-return-fade {
  from { opacity: 0; }
  to { opacity: 1; }
}
@keyframes ba-return-side {
  from { opacity: 0; transform: translateX(18px); }
  to { opacity: 1; transform: none; }
}

/* ── 作品卷轴 ─────────────────────────────────────────────────────────── */
.ba-archive {
  position: fixed;
  inset: 0;
  z-index: 2;
  background: var(--jb-bg, #0b0b0c);
  color: var(--jb-fg, #f5f5f5);
  overscroll-behavior: none;
}
.ba-cats {
  flex: 0 0 auto;
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 8px 18px;
  margin-bottom: 18px;
}
.ba-cats__label {
  font-family: 'Space Mono', ui-monospace, monospace;
  font-size: 8px;
  letter-spacing: 0.24em;
  text-transform: uppercase;
  color: var(--jb-faint);
  margin-right: 4px;
}
.ba-cats__btn {
  padding: 0 0 4px;
  border: 0;
  border-bottom: 1px solid transparent;
  border-radius: 0;
  background: transparent;
  color: var(--jb-dim);
  font-family: 'Space Mono', ui-monospace, monospace;
  font-size: 9px;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  cursor: pointer;
  transition: color 0.18s ease, border-color 0.18s ease;
}
.ba-cats__btn:hover { color: var(--jb-fg); }
.ba-cats__btn.is-active {
  color: var(--jb-fg);
  border-color: var(--jb-fg);
}
.ba-cats__btn:focus-visible {
  outline: none;
  color: var(--jb-fg);
  border-color: var(--jb-fg);
}

.ba-stage {
  height: 100%;
  display: flex;
  flex-direction: column;
  /* 从导航实际高度往下排；另设一个下限，测量失败也不会压到导航上 */
  padding: max(128px, calc(var(--ba-nav-bottom, 84px) + 36px)) 56px 40px;
  box-sizing: border-box;
  overflow: hidden;
}

/* 三栏：左索引 / 中封面 / 右信息 */
.ba-slug {
  flex: 1 1 auto;
  min-height: 0;
  display: grid;
  grid-template-columns: minmax(120px, 1fr) minmax(0, 46vw) minmax(120px, 1fr);
  align-items: center;
  gap: 32px;
  /* 上短评槽(46+16) / 下标题槽(116+16)：主图中心比整栏中心低 35px */
  --ba-offset: 35px;
}

/* 左：跟着卷轴滚动的“序号 + 文章名”列表 */
.ba-idx {
  position: relative;
  align-self: stretch;
  height: 100%;
  overflow: hidden;
}
/* 左下角 Ava 塔固定在 32px 高处：归档索引的底部留出 112px，
   最后几行不会被头像压住。 */
.blogs-lookback-page.is-archive .ba-idx {
  height: calc(100% - 112px);
}
.ba-idx__row {
  position: absolute;
  left: 0;
  top: calc(50% + var(--ba-offset));
  display: flex;
  align-items: baseline;
  gap: 12px;
  max-width: 100%;
  padding: 0;
  border: none;
  background: transparent;
  cursor: pointer;
  color: color-mix(in srgb, var(--jb-fg) 55%, transparent);
  transform: translateY(calc(-50% + var(--d) * 32px));
  transition:
    transform 0.55s cubic-bezier(0.2, 0.8, 0.2, 1),
    color 0.25s ease,
    opacity 0.4s ease;
  white-space: nowrap;
}
.ba-idx__row.is-active,
.ba-idx__row:hover { color: var(--jb-fg); }
.ba-idx__no {
  font-family: 'Space Mono', ui-monospace, monospace;
  font-size: 10px;
  letter-spacing: 0.16em;
  font-variant-numeric: tabular-nums;
  flex: 0 0 auto;
}
.ba-idx__title {
  font-family: 'Oswald', 'Helvetica Neue', Arial, sans-serif;
  font-weight: 400;
  font-size: 12px;
  letter-spacing: 0.05em;
  text-transform: uppercase;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
}
.ba-idx__row.is-active .ba-idx__title { font-weight: 500; }

/* 中：主图卷轴 + 下方大标题（固定槽） */
.ba-center {
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-width: 0;
  height: 100%;
}
/* 卷轴窗口：上下各露出前后作品，超出部分裁掉 */
.ba-reel {
  position: relative;
  flex: 1 1 auto;
  min-height: 0;
  width: 100%;
  max-width: 760px;
  margin: 0 auto;
  overflow: hidden;
  contain: layout paint;
}
.ba-frame {
  position: absolute;
  left: 50%;
  top: 50%;
  width: 100%;
  height: 82%;
  padding: 0;
  border: none;
  background: transparent;
  overflow: hidden;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  transform: translate3d(-50%, calc(-50% + var(--d) * 94%), 0) scale(var(--s, 0.86));
  opacity: 0.38;
  z-index: 1;
  backface-visibility: hidden;
  will-change: transform, opacity;
  transition:
    transform 0.5s cubic-bezier(0.2, 0.8, 0.2, 1),
    opacity 0.35s ease;
}
/* 图片元素本身就按原始比例撑开（不铺满框、不裁切） */
.ba-frame img {
  position: static;
  width: auto;
  height: auto;
  max-width: 100%;
  max-height: 100%;
  display: block;
  object-fit: contain;
}
.ba-frame__blank {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  font-family: 'Oswald', 'Helvetica Neue', Arial, sans-serif;
  font-weight: 500;
  font-size: clamp(48px, 7vw, 96px);
  color: color-mix(in srgb, var(--jb-fg) 22%, transparent);
}
.ba-frame.is-active {
  opacity: 1;
  cursor: zoom-in;
}
/* 封面本身就是唯一焦点目标：不要浏览器/自定义描边。
   按钮框比图宽、高度又与图齐平，任何 outline 都会被 reel / frame 裁成边线。 */
.ba-frame:focus-visible,
.ba-frame.is-active:focus-visible img {
  outline: none;
}

/* 下方大标题：固定高度槽，高度不随文字动画变化 */
.ba-caption {
  flex: 0 0 116px;
  height: 116px;
  width: 100%;
  max-width: 760px;
  margin: 0 auto;
  display: flex;
  align-items: center;
  justify-content: center;
  text-align: center;
  overflow: visible;
}
.ba-caption__inner {
  width: 100%;
}
.ba-caption__title {
  font-family: 'Oswald', 'Helvetica Neue', Arial, sans-serif;
  font-weight: 500;
  font-size: clamp(28px, 3vw, 48px);
  line-height: 1.05;
  letter-spacing: 0.02em;
  text-transform: uppercase;
  margin: 0;
}

/* 右：元信息（整块按翻页方向滚进滚出） */
.ba-info {
  justify-self: end;
  align-self: center;
  max-width: 300px;
  transform: translateY(var(--ba-offset));
}
.ba-info__inner {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 22px 28px;
}
.ba-info__col {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.ba-info__tags {
  grid-column: 1 / -1;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.ba-info__taglist {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.ba-tag {
  padding: 4px 8px;
  border: 1px solid var(--jb-line);
  color: var(--jb-dim);
  font-family: 'Space Mono', ui-monospace, monospace;
  font-size: 8px;
  letter-spacing: 0.12em;
  line-height: 1;
  text-transform: uppercase;
}
.ba-info__k {
  font-family: 'Space Mono', ui-monospace, monospace;
  font-size: 8px;
  letter-spacing: 0.26em;
  color: var(--jb-faint);
}
.ba-info__v {
  font-family: 'Space Mono', ui-monospace, monospace;
  font-size: 10px;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  color: color-mix(in srgb, var(--jb-fg) 88%, transparent);
}

/* 右下角进度 */
.ba-progress {
  position: absolute;
  right: 56px;
  bottom: 32px;
  font-family: 'Space Mono', ui-monospace, monospace;
  font-size: 9px;
  letter-spacing: 0.2em;
  color: var(--jb-faint);
  font-variant-numeric: tabular-nums;
}
.ba-progress span {
  margin: 0 4px;
  color: color-mix(in srgb, var(--jb-fg) 30%, transparent);
}

/* 空状态 */
.ba-empty {
  flex: 1 1 auto;
  display: flex;
  align-items: center;
  justify-content: center;
  font-family: 'Space Mono', ui-monospace, monospace;
  font-size: 11px;
  letter-spacing: 0.18em;
  text-transform: uppercase;
  color: var(--jb-faint);
}

/* 切换动效：标题与右栏信息都按翻页方向滚进滚出 */
.ba-roll-down-enter-active,
.ba-roll-down-leave-active,
.ba-roll-up-enter-active,
.ba-roll-up-leave-active {
  transition:
    opacity 0.26s ease,
    transform 0.3s cubic-bezier(0.2, 0.8, 0.2, 1);
}
.ba-roll-down-enter-from { opacity: 0; transform: translateY(22px); }
.ba-roll-down-leave-to { opacity: 0; transform: translateY(-22px); }
.ba-roll-up-enter-from { opacity: 0; transform: translateY(-22px); }
.ba-roll-up-leave-to { opacity: 0; transform: translateY(22px); }

/* ── 响应式 ─────────────────────────────────────────────────────────────── */
@media (max-width: 1100px) {
  .ba-stage { padding: max(118px, calc(var(--ba-nav-bottom, 84px) + 32px)) 32px 32px; }
  .ba-slug { grid-template-columns: 64px minmax(0, 1fr); gap: 20px; }
  .ba-info { display: none; }
}
@media (max-width: 720px) {
  .ba-cats {
    flex-wrap: nowrap;
    overflow-x: auto;
    scrollbar-width: none;
    -ms-overflow-style: none;
  }
  .ba-cats::-webkit-scrollbar { display: none; }
  .ba-cats__btn { flex: 0 0 auto; }
  .ba-stage { padding: max(108px, calc(var(--ba-nav-bottom, 84px) + 26px)) 20px 24px; }
  .ba-slug { grid-template-columns: 1fr; }
  .ba-idx { display: none; }
  .ba-frame { height: 76%; }
  .ba-caption { flex-basis: 96px; height: 96px; }
  .ba-caption__title { font-size: clamp(22px, 6.4vw, 32px); }
  .ba-progress { right: 20px; bottom: 16px; }
}

@media (prefers-reduced-motion: reduce) {
  .ba-roll-down-enter-active,
  .ba-roll-down-leave-active,
  .ba-roll-up-enter-active,
  .ba-roll-up-leave-active { transition: none; }
  .ba-frame,
  .ba-idx__row { transition: none; }
  main.blogs-lookback-page.is-returning-detail .ba-idx,
  main.blogs-lookback-page.is-returning-detail .ba-info__inner {
    animation: none;
  }
}
</style>
