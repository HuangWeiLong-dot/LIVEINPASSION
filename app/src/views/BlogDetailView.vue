<script setup>
// ECHO Detail
//  · 桌面（>1024px）：左右 50/50 均分 —— 左半区 WebGL 主图，右半区 Detail 文章
//    （标题 + metadata + 正文 + TAGS + 页脚在同一滚动流里，Prev/Next 固定在栏底不进滚动流）。
//    颜色保持本站黑白基调（默认纸色 / 墨色，不用作品调色盘染色）；
//    字体用我们自己的（Oswald 标题逐字翻入 + Poppins 正文 + JetBrains Mono meta，不再用花体）；
//    文章末尾保留原来的标签块 + <AppFooter compact /> 页脚（滚到文章底部才看到）。
//  · 窄屏响应式（≤1024px）：完整保留原来的 detail 页面（整屏封面背景 + 压暗幕 + 正文面板 +
//    左侧背景开关/看原图小键 + 滑动翻篇 + compact 页脚），由 BlogDetailNarrow 原样实现。
import { computed, nextTick, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { gsap } from 'gsap';
import { blogPosts, blogBySlug } from '../data/blogPosts.js';
import { skipNextPageTransition, sharedFlight } from '../composables/usePageTransition.js';
import { echoEngineRef, consumeGalleryOpen } from '../composables/useEchoesEngine.js';
import AppFooter from '../components/AppFooter.vue';
import BlogDetailNarrow from '../components/BlogDetailNarrow.vue';

const route = useRoute();
const router = useRouter();

const narrowMql = typeof window !== 'undefined' && window.matchMedia
  ? window.matchMedia('(max-width: 1024px)')
  : null;
const isNarrow = ref(narrowMql ? narrowMql.matches : false);
function onNarrowChange(e) { isNarrow.value = e.matches; }

const rootRef = ref(null);
const numRef = ref(null);
const titleElRef = ref(null);
const headRef = ref(null);
const metaUlRef = ref(null);
const metaTagsRef = ref(null);
const bodyWrapRef = ref(null);
const contentRef = ref(null);
const actionsRef = ref(null);
const closeBtnRef = ref(null);

const post = computed(() => blogBySlug[route.params.slug] || null);
const indexInAll = computed(() => blogPosts.findIndex((p) => p.slug === post.value?.slug));
const prevPost = computed(() => {
  const i = indexInAll.value;
  return i > 0 ? blogPosts[i - 1] : null;
});
const nextPost = computed(() => {
  const i = indexInAll.value;
  return i >= 0 && i < blogPosts.length - 1 ? blogPosts[i + 1] : null;
});
const numLabel = computed(() => {
  const i = Math.max(0, indexInAll.value);
  return `${String(i + 1).padStart(2, '0')} / ${String(blogPosts.length).padStart(2, '0')}`;
});
const postTags = computed(() => {
  const raw = post.value?.tags;
  return Array.isArray(raw) ? raw.map((t) => String(t).toUpperCase()).filter(Boolean).slice(0, 12) : [];
});

function cleanDate(p) {
  return String(p?.date || p?.cardDate || '').split('·')[0].trim();
}
const metaRows = computed(() => {
  const p = post.value;
  if (!p) return [];
  return [
    ['DATE', cleanDate(p)],
    ['CATEGORY', String(p.category || 'UNFILED').toUpperCase()],
    ['READ', p.readTime || (p.readingMinutes ? `${p.readingMinutes} MIN READ` : '')],
  ].filter(([, v]) => Boolean(v));
});

let titleChars = [];
let closing = false;
let disposed = false;
let instanceActive = false;
let closeTimer = null;
let numL = -1;
let numT = -1;

const reducedMotion = () => Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

function toEngineWork(p) {
  return {
    ...p,
    imageSrc: p?.image?.src || '',
    fullSrc: p?.image?.fullSrc || p?.image?.src || '',
    category: String(p?.category || 'UNFILED').toUpperCase(),
  };
}
function safeTags(raw) {
  return Array.isArray(raw) ? raw.map((t) => String(t).toUpperCase()) : [];
}
function openTag() {
  skipNextPageTransition();
  router.push({ name: 'echoes', query: { cat: 'ALL' } });
}

// ── 标题拆 .wl 行与 .ch 字，按列宽收缩字号 ─────────────────────────────────
function splitTitleLines(text) {
  const clean = String(text || '').trim();
  if (!clean) return [''];
  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length <= 1) return [clean];
  const totalLen = clean.length;
  if (totalLen <= 12) return [clean];
  const targetLines = totalLen > 38 ? 3 : totalLen > 16 ? 2 : 1;
  if (targetLines === 1 || words.length < targetLines) return [clean];
  const targetLen = totalLen / targetLines;
  const lines = [];
  let cur = '';
  words.forEach((w) => {
    if (cur && lines.length < targetLines - 1 && cur.length + 1 + w.length > targetLen * 1.18) {
      lines.push(cur);
      cur = w;
    } else {
      cur = cur ? `${cur} ${w}` : w;
    }
  });
  if (cur) lines.push(cur);
  return lines;
}

function buildTitleDom() {
  const el = titleElRef.value;
  if (!el) return;
  el.textContent = '';
  titleChars = [];
  const lines = splitTitleLines(post.value?.title || post.value?.cardTitle || '');
  const frag = document.createDocumentFragment();
  lines.forEach((line) => {
    const wl = document.createElement('span');
    wl.className = 'wl';
    for (const ch of line) {
      if (ch === ' ') wl.appendChild(document.createTextNode(' '));
      else {
        const s = document.createElement('span');
        s.className = 'ch';
        s.textContent = ch;
        wl.appendChild(s);
      }
    }
    frag.appendChild(wl);
  });
  el.appendChild(frag);
  titleChars = [...el.querySelectorAll('.ch')];
  fitTitle();
}

function fitTitle() {
  if (isNarrow.value) return;
  const el = titleElRef.value;
  const head = headRef.value;
  if (!el || !head) return;
  el.style.fontSize = '';
  let maxW = 0;
  el.querySelectorAll('.wl').forEach((r) => { maxW = Math.max(maxW, r.scrollWidth); });
  const avail = head.clientWidth;
  if (maxW > avail && avail > 0) {
    const base = parseFloat(getComputedStyle(el).fontSize);
    el.style.fontSize = `${Math.max(24, Math.floor((base * avail / maxW) * 0.96))}px`;
  }
}

// ── Po.enter / Po.leave 原样动画 ──────────────────────────────────────────────
function enter(delay = 0.65) {
  const root = rootRef.value;
  if (!root || !post.value) return;
  root.classList.add('is-active');
  closeBtnRef.value?.classList.add('is-visible');
  buildTitleDom();
  if (bodyWrapRef.value) bodyWrapRef.value.scrollTop = 0;

  const chars = titleChars;
  const metaSpans = metaUlRef.value ? [...metaUlRef.value.querySelectorAll('li span')] : [];
  const fadeEls = [numRef.value, metaTagsRef.value, contentRef.value].filter(Boolean);
  if (reducedMotion()) {
    gsap.set([...chars, ...metaSpans, ...fadeEls, actionsRef.value].filter(Boolean), { clearProps: 'all', opacity: 1 });
    return;
  }
  gsap.fromTo(chars,
    { opacity: 0, rotateY: -90, yPercent: 30, transformPerspective: 900 },
    { opacity: 1, rotateY: 0, yPercent: 0, duration: 0.75, ease: 'power2.out', delay, stagger: 0.025, overwrite: true });
  gsap.fromTo(metaSpans,
    { yPercent: 120, opacity: 1 },
    { yPercent: 0, duration: 0.6, ease: 'power2.out', delay: delay + 0.15, stagger: 0.06, overwrite: true });
  gsap.fromTo(fadeEls, { opacity: 0 }, { opacity: 1, duration: 0.6, delay: delay + 0.3, overwrite: true });
  if (actionsRef.value) {
    gsap.fromTo(actionsRef.value, { opacity: 0 }, { opacity: 1, duration: 0.6, delay: delay + 0.4, overwrite: true });
  }
}

function leave(cb) {
  const chars = titleChars;
  const metaSpans = metaUlRef.value ? [...metaUlRef.value.querySelectorAll('li span')] : [];
  const fadeEls = [numRef.value, metaTagsRef.value, contentRef.value, actionsRef.value].filter(Boolean);
  gsap.to(chars, { opacity: 0, yPercent: -30, duration: 0.35, ease: 'power2.in', stagger: 0.012, overwrite: true });
  gsap.to(metaSpans, { yPercent: -120, duration: 0.4, ease: 'power2.in', stagger: 0.03, overwrite: true });
  gsap.to(fadeEls, { opacity: 0, duration: 0.3, overwrite: true });
  const t = 0.35 + 0.012 * Math.max(0, chars.length - 1);
  const waitMs = reducedMotion() ? 0 : (Math.max(0.4, t) + 0.02) * 1000;
  closeTimer = window.setTimeout(() => {
    rootRef.value?.classList.remove('is-active');
    closeBtnRef.value?.classList.remove('is-visible');
    cb && cb();
  }, waitMs);
}

// ── syncHeroDom：编号贴主图左上角；右栏 50% 由 CSS 固定，上下界对齐主图 ─────────
function syncHeroDom() {
  if (disposed || !instanceActive || isNarrow.value || route.name !== 'echo-detail') return;
  const engine = echoEngineRef.value;
  if (!engine || engine.mode !== 'single') return;
  const p = engine.heroPlane || (engine.openIndex >= 0 ? engine.planes[engine.openIndex] : null);
  if (!p) return;
  const root = rootRef.value;
  if (!p || !root) return;

  const zr = engine.heroRect();
  root.style.setProperty('--zt', `${Math.round(zr.y - zr.h / 2)}px`);
  root.style.setProperty('--zb', `${Math.round(zr.y + zr.h / 2)}px`);
  root.style.setProperty('--hero-a', engine._heroAspect().toFixed(4));

  if (numRef.value) {
    const l = Math.round(p.rect.x - p.rect.w / 2);
    const t = Math.round(p.rect.y - p.rect.h / 2 - 26);
    if (l !== numL || t !== numT) {
      numL = l; numT = t;
      numRef.value.style.left = `${l}px`;
      numRef.value.style.top = `${t}px`;
    }
  }
}

// ── 进入 / 换篇 / 关闭（桌面分支）─────────────────────────────────────────────
function openForCurrentPost({ immediate = false, delay = 0.65 } = {}) {
  if (isNarrow.value || !post.value) return;
  const engine = echoEngineRef.value;
  if (engine) {
    engine.setPaused(false);
    engine.openDetail(toEngineWork(post.value), { immediate, handoff: sharedFlight.value?.name === 'echo-detail' });
  }
  enter(delay);
}

async function ensureEngineAndOpen(fromGallery) {
  for (let i = 0; i < 24 && !echoEngineRef.value; i += 1) {
    await new Promise((r) => requestAnimationFrame(r));
  }
  if (disposed || !instanceActive || isNarrow.value || route.name !== 'echo-detail') return;
  openForCurrentPost({ immediate: !fromGallery, delay: fromGallery ? 0.65 : 0.55 });
}

function closeDetail() {
  if (closing || isNarrow.value) return;
  closing = true;
  skipNextPageTransition();
  echoEngineRef.value?.closeDetail({ animate: true });
  leave(() => {
    router.push({ name: 'echoes' }).catch(() => {});
  });
}

function goToPost(p) {
  if (!p || closing || isNarrow.value || p.slug === route.params.slug) return;
  skipNextPageTransition();
  router.push({ name: 'echo-detail', params: { slug: p.slug } }).catch(() => {});
}

function onKeyDown(e) {
  if (!instanceActive || isNarrow.value || route.name !== 'echo-detail' || closing) return;
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === 'Escape') { e.preventDefault(); closeDetail(); }
  else if (e.key === 'ArrowLeft') { e.preventDefault(); goToPost(prevPost.value); }
  else if (e.key === 'ArrowRight') { e.preventDefault(); goToPost(nextPost.value); }
}

function activateDesktop() {
  if (instanceActive || disposed || isNarrow.value) return;
  instanceActive = true;
  closing = false;
  document.documentElement.classList.add('blogs-lookback');
  document.documentElement.classList.add('echoes-locked');
  document.documentElement.classList.add('blog-detail-open');
  const fromGallery = consumeGalleryOpen();
  ensureEngineAndOpen(fromGallery);
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('resize', fitTitle);
  gsap.ticker.add(syncHeroDom);
  if (import.meta.env.DEV) window.__echoDetail = { close: closeDetail };
}

function deactivateDesktop() {
  if (!instanceActive) return;
  instanceActive = false;
  clearTimeout(closeTimer);
  window.removeEventListener('keydown', onKeyDown);
  window.removeEventListener('resize', fitTitle);
  gsap.ticker.remove(syncHeroDom);
  document.documentElement.classList.remove('blog-detail-open');
  if (!closing && echoEngineRef.value?.mode === 'single') {
    echoEngineRef.value.closeDetail({ animate: true });
  }
  if (titleElRef.value) gsap.killTweensOf(titleElRef.value.querySelectorAll('.ch'));
  if (metaUlRef.value) gsap.killTweensOf(metaUlRef.value.querySelectorAll('li span'));
  [numRef.value, metaTagsRef.value, contentRef.value, actionsRef.value].filter(Boolean).forEach((el) => gsap.killTweensOf(el));
  rootRef.value?.classList.remove('is-active');
  closeBtnRef.value?.classList.remove('is-visible');
  if (import.meta.env.DEV) delete window.__echoDetail;
}

onMounted(() => {
  narrowMql?.addEventListener('change', onNarrowChange);
  activateDesktop();
});
onActivated(activateDesktop);
onDeactivated(deactivateDesktop);
onBeforeUnmount(() => {
  narrowMql?.removeEventListener('change', onNarrowChange);
  deactivateDesktop();
  disposed = true;
});

watch(isNarrow, (n) => {
  if (n) {
    if (echoEngineRef.value?.mode === 'single') echoEngineRef.value.closeDetail({ animate: false });
    deactivateDesktop();
  } else {
    activateDesktop();
  }
});

watch(() => route.params.slug, (next, prev) => {
  if (!instanceActive || isNarrow.value || !next || next === prev || closing || route.name !== 'echo-detail') return;
  nextTick(() => { if (instanceActive && !closing) openForCurrentPost({ immediate: true, delay: 0.55 }); });
});
</script>

<template>
  <!-- 响应式窄屏：完整保留原来的 detail 页面（宿主抬到 WebGL 画布 z-index:52 之上） -->
  <div v-if="isNarrow" class="bd-narrow-wrap" style="position: relative; z-index: 60;">
    <BlogDetailNarrow />
  </div>

  <!-- 桌面：左 50% 主图 / 右 50% Detail（标题+meta 在正文滚动流内，Prev/Next 固定在栏底） -->
  <section
    v-else
    ref="rootRef"
    class="view view--work bd-work"
    data-view="work"
    aria-label="Echo detail"
    :data-slug="post?.slug || ''"
  >
    <p ref="numRef" class="work__num">{{ numLabel }}</p>

    <div class="work__col">
      <div ref="bodyWrapRef" class="work__body">
        <template v-if="post">
          <div ref="headRef" class="work__head">
            <h1 ref="titleElRef" class="work__title">{{ post?.title || '' }}</h1>
          </div>

          <div class="work__metabar">
            <ul ref="metaUlRef" class="work__meta">
              <li v-for="r in metaRows" :key="r[0]"><span><b>{{ r[0] }}</b><i>{{ r[1] }}</i></span></li>
            </ul>
            <div v-if="safeTags(post.tags).length" ref="metaTagsRef" class="work__meta-tags">
              <button
                v-for="tag in safeTags(post.tags).slice(0, 12)"
                :key="tag"
                type="button"
                class="blog-tag"
                :aria-label="`查看标签 ${tag}`"
                @click="openTag(tag)"
              >{{ tag }}</button>
            </div>
          </div>

          <div ref="contentRef" class="work__article">
            <div class="work__content" v-html="post.body"></div>

            <!-- 文章末尾原来的页脚（滚到正文底部才看到） -->
            <div class="work__foot">
              <AppFooter compact />
            </div>
          </div>
        </template>
      </div>

      <div ref="actionsRef" class="work__actions">
        <button v-if="prevPost" type="button" class="work__nav-btn" @click="goToPost(prevPost)">← Prev</button>
        <button v-if="nextPost" type="button" class="work__nav-btn" @click="goToPost(nextPost)">Next →</button>
        <button type="button" class="work__nav-btn is-back" @click="closeDetail">All echoes</button>
      </div>
    </div>

    <button ref="closeBtnRef" class="close bd-close" type="button" @click="closeDetail">
      <span>Close</span>
    </button>
  </section>
</template>

<style scoped>
.bd-work {
  --gutter: clamp(22px, 3.8vw, 76px);
  --ease: cubic-bezier(.25, .46, .45, .94);
  --zt: 136px;
  --zb: 728px;
  position: fixed;
  inset: 0;
  z-index: 60;
  visibility: hidden;
  pointer-events: none;
  background: transparent;
  color: var(--echo-ink, #f1efea);
  font-family: 'Poppins', 'Helvetica Neue', Arial, sans-serif;
  overflow: hidden;
  overscroll-behavior: contain;
}
.bd-work.is-active { visibility: visible; }

/* 编号：贴主图左上角上方 */
.work__num {
  position: absolute;
  left: 0;
  top: 0;
  margin: 0;
  font-family: 'JetBrains Mono', ui-monospace, monospace;
  font-size: 10px;
  font-weight: 500;
  letter-spacing: .14em;
  text-transform: uppercase;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  color: var(--echo-ink, inherit);
  pointer-events: none;
}

/* 右半区 50%：内部左右各留 gutter，与左半主图均分整屏 */
.work__col {
  position: absolute;
  left: 50%;
  width: 50%;
  box-sizing: border-box;
  padding: 0 var(--gutter);
  top: var(--zt, 136px);
  height: calc(var(--zb, 728px) - var(--zt, 136px));
  display: flex;
  flex-direction: column;
  pointer-events: auto;
}
.work__head { max-width: none; margin-bottom: 18px; }

.work__title {
  margin: 0;
  color: var(--echo-ink, inherit);
  font-family: 'Oswald', sans-serif;
  font-weight: 600;
  font-size: clamp(2.4rem, 4.4vw, 4.8rem);
  letter-spacing: .01em;
  line-height: 1.04;
  text-transform: uppercase;
}
.work__title :deep(.wl) {
  display: block;
  white-space: nowrap;
  padding-bottom: .04em;
}
.work__title :deep(.ch) {
  display: inline-block;
  transform-style: preserve-3d;
  will-change: transform, opacity;
}

/* 正文滚动区：标题 + metadata + 正文 + 标签 + 原站 compact 页脚（同一篇文档一起滚） */
.work__body {
  margin: 0;
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  scrollbar-width: none;
  overscroll-behavior: contain;
  padding-right: 10px;
  color: var(--echo-ink, inherit);
}
.work__body::-webkit-scrollbar { display: none; }

.work__content {
  font-family: 'Poppins', var(--font-body, sans-serif);
  font-size: 0.92rem;
  line-height: 1.72;
  letter-spacing: .01em;
  color: var(--echo-ink, inherit);
}
.work__content :deep(p) { margin: 0 0 .9em; }
.work__content :deep(p:last-child) { margin-bottom: 0; }
.work__content :deep(h2),
.work__content :deep(h3) { font-family: 'Oswald', var(--font-body, sans-serif); font-weight: 600; margin: 1.1em 0 .5em; font-size: 1.25em; text-transform: uppercase; letter-spacing: .02em; }
.work__content :deep(blockquote) {
  margin: .9em 0;
  padding-left: .8em;
  border-left: 2px solid color-mix(in srgb, var(--echo-ink, currentColor) 30%, transparent);
}
.work__content :deep(img) {
  display: block;
  max-width: 100%;
  height: auto;
  margin: .9em 0;
}
.work__content :deep(a) { color: inherit; text-decoration: underline; text-underline-offset: 3px; }

/* tag 本身（跟在 metadata 后面，无 TAGS 前缀文字、无框，只显示 tag 文本） */
.blog-tag {
  font-family: 'JetBrains Mono', ui-monospace, monospace;
  font-size: 10px;
  letter-spacing: .1em;
  text-transform: uppercase;
  background: transparent;
  border: 0;
  border-bottom: 1px solid transparent;
  color: color-mix(in srgb, var(--echo-ink, currentColor) 76%, transparent);
  padding: 0 0 1px;
  cursor: pointer;
  border-radius: 0;
  transition: border-color .18s ease, color .18s ease;
}
.blog-tag:hover,
.blog-tag:focus-visible {
  border-bottom-color: currentColor;
  color: var(--echo-ink);
  background: transparent;
  outline: none;
}

/* 页脚容器：紧凑 + 居中，与原版 compact 一致 */
.work__foot {
  margin-top: 20px;
  padding-top: 14px;
  padding-bottom: 6px;
  border-top: 1px solid color-mix(in srgb, var(--echo-ink, currentColor) 12%, transparent);
}
.work__foot :deep(.site-footer.is-compact) {
  color: var(--echo-ink, inherit);
}
.work__foot :deep(.site-footer__wordmark--inline) {
  color: var(--echo-ink, inherit);
  font-size: clamp(1.4rem, 2.6vw, 1.9rem);
}
.work__foot :deep(.site-footer__slogan),
.work__foot :deep(.site-footer__legal) {
  color: color-mix(in srgb, var(--echo-ink, currentColor) 64%, transparent);
}
.work__foot :deep(.site-footer__wordmark) {
  font-family: 'Oswald', var(--font-body, sans-serif);
}
.work__foot :deep(.site-footer__slogan),
.work__foot :deep(.site-footer__legal) {
  font-family: 'Poppins', var(--font-body, sans-serif);
}

/* meta + tag 一字排开在同一行（紧跟标题下方，随正文一起滚动；过窄才换行） */
.work__metabar {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 6px 24px;
  margin: 0 0 24px;
  padding: 12px 0;
  border-top: 1px solid color-mix(in srgb, var(--echo-ink, currentColor) 16%, transparent);
  border-bottom: 1px solid color-mix(in srgb, var(--echo-ink, currentColor) 16%, transparent);
}
.work__meta {
  list-style: none;
  display: flex;
  flex-wrap: nowrap;
  align-items: baseline;
  gap: 6px 22px;
  margin: 0;
  padding: 0;
  font-family: 'JetBrains Mono', ui-monospace, monospace;
  font-size: 10px;
  font-weight: 400;
  letter-spacing: .1em;
  text-transform: uppercase;
  color: var(--echo-ink, inherit);
}
.work__meta li { overflow: hidden; line-height: 1.85; white-space: nowrap; }
.work__meta li span { display: inline-block; }
.work__meta li b {
  font-weight: 600;
  display: inline-block;
  min-width: 0;
  margin-right: 7px;
  color: color-mix(in srgb, var(--echo-ink, currentColor) 68%, transparent);
}
.work__meta li i { font-style: normal; }

.work__meta-tags {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 6px 16px;
}

/* 翻篇/返回操作：固定在右半区底部，不进正文滚动流 */
.work__actions {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 22px;
  margin-top: 14px;
  padding-top: 14px;
  border-top: 1px solid color-mix(in srgb, var(--echo-ink, currentColor) 14%, transparent);
}
.work__nav-btn {
  border: 0;
  border-bottom: 1px solid transparent;
  padding: 0 0 2px;
  background: transparent;
  font-family: 'JetBrains Mono', ui-monospace, monospace;
  font-size: 10px;
  font-weight: 500;
  letter-spacing: .12em;
  text-transform: uppercase;
  color: color-mix(in srgb, var(--echo-ink, currentColor) 62%, transparent);
  cursor: pointer;
  transition: color .2s ease, border-color .2s ease;
}
.work__nav-btn:hover { color: var(--echo-ink); border-bottom-color: currentColor; }
.work__nav-btn.is-back { color: var(--echo-ink); }

/* CLOSE（原站 .close.is-visible：延迟 .3s 淡入） */
.close {
  position: fixed;
  top: 22px;
  right: var(--gutter);
  z-index: 65;
  padding: 5px 0;
  border: 0;
  border-bottom: 1px solid transparent;
  background: transparent;
  font-family: 'JetBrains Mono', ui-monospace, monospace;
  font-size: 10px;
  font-weight: 500;
  letter-spacing: .16em;
  text-transform: uppercase;
  color: var(--echo-ink);
  opacity: 0;
  pointer-events: none;
  cursor: pointer;
  transition: opacity .3s var(--ease), color .3s ease;
}
.close.is-visible {
  opacity: 1;
  pointer-events: auto;
  transition: opacity .5s var(--ease) .3s, color .3s ease;
}
.close:hover { border-bottom-color: currentColor; }
</style>
