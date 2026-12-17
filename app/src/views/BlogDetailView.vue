<script setup>
// 博客详情：桌面「二等分」—— 左半（50vw）是常驻的 ECHOES 列表（BlogsView），
// 右半（50vw）是这一页的正文面板。点列表封面 → 列表收进左半区、正文在右半区淡入；
// 退出 → 正文档淡出、列表展开回整屏。
// ⚠ 窄屏（≤1024px）保留整屏封面背景 + 正文压在上面的阅读布局。
//
// 版面与参照关系：
//   · 正文面板入场/退场用 GSAP 控制面板透明度；逐行浮现由 startTyping() 负责。
//   · 详情页没有可见的翻篇控件，只保留键盘 ←/→ 与触摸横滑。
import { computed, nextTick, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { gsap } from 'gsap';
import { blogPosts, blogBySlug } from '../data/blogPosts.js';
import { loadImage } from '../composables/useImageLoader.js';
import { useLightbox } from '../composables/useLightbox.js';
import { setCoverCurtain } from '../composables/useCoverHandoff.js';
import { skipNextPageTransition } from '../composables/usePageTransition.js';
import AppFooter from '../components/AppFooter.vue';
import BlogBook from '../components/BlogBook.vue';

const T_FADE = 0.35;   // 交叉淡（换篇）
// 桌面二等分入场：右半正文面板淡入 / 开始逐行浮现的节拍
const SPLIT_PANEL = 0.5;
const SPLIT_TYPE_AT = 0.2;
const SPLIT_CURTAIN_AT = 0.08;

const route = useRoute();
const router = useRouter();

const panelRef = ref(null);
const scrollRef = ref(null);
const bodyRef = ref(null);
const infoRef = ref(null);
const titleRef = ref(null);
const bookRef = ref(null);
const outRef = ref(null);
const coverWrapRef = ref(null);

// 现查而不是 ref：封面元素在换篇时会被 :key 重建（见 loadFeatured 的注释）
const coverMediaEl = () => coverWrapRef.value?.querySelector('.bd-media') || null;
const coverInnerEl = () => coverWrapRef.value?.querySelector('.bd-media__inner') || null;


// 封面盒子的比例 = 图自身的比例（盒子的高度是 aspect-ratio 撑的）。
// 解码前先给个 4/5 兜底，免得盒子塌成 0。
// tags 来自 CMS 快照：只接受数组，统一大写；缺字段就是空。
function safeTags(raw) {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw.map((t) => String(t).toUpperCase());
  return [];
}

const ratio = ref('4 / 5');
// 花体模式：默认开；点正文页脚的 LIVEINPASSION 在花体 / 原字体之间切换
const floral = ref(true);
function toggleFloral() {
  floral.value = !floral.value;
}

const post = computed(() => blogBySlug[route.params.slug] || null);

// 封面来源：有的封面是别人的作品，作者会在 CMS 里写一句说明 / 原书链接。
// 只写了链接时，标签就用域名兜底（不把整条 URL 铺在标题下面）。
const coverCredit = computed(() => {
  const p = post.value;
  const note = String(p?.coverCredit || '').trim();
  const url = String(p?.coverCreditUrl || '').trim();
  if (!note && !url) return null;
  let label = note;
  if (!label && url) {
    try {
      label = new URL(url).hostname.replace(/^www\./, '');
    } catch {
      label = 'SOURCE';
    }
  }
  return { label, url };
});
const index = computed(() => blogPosts.findIndex((p) => p.slug === route.params.slug));
const prevPost = computed(() => (index.value > 0 ? blogPosts[index.value - 1] : null));
const nextPost = computed(() => (
  index.value >= 0 && index.value < blogPosts.length - 1 ? blogPosts[index.value + 1] : null
));
// 页边竖排编号：ECHO 07 / 24 — NOV 19。日期从 post.date（如 "NOVEMBER 19, 2026 · …"）里
// 取月份缩写 + 日，长度适合竖排一列；取不到就只留编号。
const marginNote = computed(() => {
  const p = post.value;
  if (!p) return '';
  const cur = String((index.value >= 0 ? index.value : 0) + 1).padStart(2, '0');
  const total = String(blogPosts.length).padStart(2, '0');
  const m = /^([A-Za-z]+)\s+(\d{1,2})/.exec(String(p.date || ''));
  const day = m ? `${m[1].slice(0, 3).toUpperCase()} ${m[2].padStart(2, '0')}` : '';
  return day ? `ECHO ${cur} / ${total} — ${day}` : `ECHO ${cur} / ${total}`;
});

let timeline = null;
let leaving = false;
let touchStartPt = null;
// ⚠ keep-alive 组件**首次挂载时 onMounted 与 onActivated 会各触发一次**，
// 不设防的话 scheduleEnter 会跑两遍、入场动画就播两遍（图片加载失败时两遍的时序
// 还会错开，表现成"正文先出来、alt 飞过去、再触发一次动画"）。
let enterArmed = false;
const switching = ref(false);
const outgoing = ref(null);   // { post, scrollTop } —— 换篇期间旧正文的替身（两段才能真的交叉淡）

// ── 墙角视图 ────────────────────────────────────────────────────────────
// 列表里卡片右下角那颗按钮会带 `?view=corner` 过来：同一份内容、同一个组件，
// 只是把"正文 / 封面"两块绕着中间那条共用的竖边折起来 —— 整个画面因此是 3D 的，
// 像站在墙角里。夹角可自定（见下面的控件），180° 就是原来的平铺。
const CORNER_KEY = 'lip:corner-angle';
// 房间整体缩放 / 俯视角度（同样是可调的，控件在下面那条栏里）
const ROOM_ZOOM_KEY = 'lip:corner-zoom';
const ROOM_PITCH_KEY = 'lip:corner-pitch';
// 视角上下：把整个"墙组"在垂直方向挪一挪（等于把机位抬高/放低）。
// 单位是**房间高度的百分比**，所以窗口一变也跟着等比走。
const ROOM_SHIFT_KEY = 'lip:corner-shift';
// 封面视图里"标题"的位置（水平用 vw、垂直用 vh，窗口变了也跟着走）
const CV_X_KEY = 'lip:cover-title-x';
const CV_Y_KEY = 'lip:cover-title-y';
// 封面视图里标题用的字形。站内只加载了这三套（都是设计里已经在用的），
// 所以"切换字体"就切这三套，不引新字体、不动首屏字节。
const CV_FONT_KEY = 'lip:cover-title-font';
const CV_FONTS = [
  { id: 'oswald', label: 'OSWALD', css: "'Oswald', sans-serif", spacing: '0.02em', transform: 'uppercase' },
  { id: 'poppins', label: 'POPPINS', css: "'Poppins', sans-serif", spacing: '-0.01em', transform: 'none' },
  { id: 'mono', label: 'MONO', css: "'JetBrains Mono', ui-monospace, monospace", spacing: '0.02em', transform: 'none' },
];
// ⚠ 窄屏（响应式设备）上这两种模式**不生效**：它们整套版面（3D 夹角 / 放大封面 +
//   错位标题）是为宽屏做的，手机上封面本来就是左侧抽屉那一套。所以直接叠一个
//   `!isNarrow` —— 带 ?view=... 直接打开也只按普通详情渲染。
const isCorner = computed(() => route.query.view === 'corner' && !isNarrow.value);
// 桌面分栏布局（左 ECHOES 列表 / 右详情诗笺）：≥1025px 且不在墙角 / 封面视图。
// 和样式里那段 @media (min-width: 1025px) 的边界保持一致。
function splitDesktop() {
  return !isNarrow.value && !isCorner.value && !isCoverView.value
    && typeof window !== 'undefined'
    && window.matchMedia('(min-width: 1025px)').matches;
}
// 「封面视图」：只把封面放大到屏幕中间、标题错位压在它斜上方（见下面那段样式）。
// 和墙角是并列的两种模式，靠同一个 query 切换。
const isCoverView = computed(() => route.query.view === 'cover' && !isNarrow.value);
const anyView = computed(() => isCorner.value || isCoverView.value);
function goView(v) {
  router.replace({ name: 'echo-detail', params: route.params, query: v ? { view: v } : {} });
}
const cornerAngle = ref(153); // 默认每堵墙折起 13.5°（用户要的 13~14 那一档）
const roomZoom = ref(0.78);   // 整个房间的缩放：调小 → 两堵墙都进画面，看到全貌
const roomPitch = ref(7);     // 俯视角度（deg）：越大越像从上方看进一个房间
const roomShift = ref(0);     // 视角上下（%）：正 = 画面整体下移（机位抬高）
const cvTitleX = ref(6);      // 封面视图：标题的水平位置（vw）
const cvTitleY = ref(15);     // 封面视图：标题的垂直位置（vh）
const cvFont = ref('oswald'); // 封面视图：标题字形（见 CV_FONTS）
const cvFontCss = computed(() => (CV_FONTS.find((f) => f.id === cvFont.value) || CV_FONTS[0]));
if (typeof window !== 'undefined') {
  try {
    const l = window.localStorage;
    // ⚠ 必须先判"键在不在"：`Number(null)` 是 0，而 0 正好落在俯仰的合法区间里 ——
    //   首次进来会把默认的 7° 直接冲成 0°（实测就是这么变成"俯视 0°"的）。
    const read = (k, min, max, into) => {
      const raw = l.getItem(k);
      if (raw === null) return;
      const v = Number(raw);
      if (Number.isFinite(v) && v >= min && v <= max) into(v);
    };
    read(CORNER_KEY, 60, 180, (v) => { cornerAngle.value = v; });
    read(ROOM_ZOOM_KEY, 0.4, 1.2, (v) => { roomZoom.value = v; });
    read(ROOM_PITCH_KEY, 0, 24, (v) => { roomPitch.value = v; });
    read(ROOM_SHIFT_KEY, -40, 40, (v) => { roomShift.value = v; });
    read(CV_X_KEY, -10, 70, (v) => { cvTitleX.value = v; });
    read(CV_Y_KEY, 2, 80, (v) => { cvTitleY.value = v; });
    try {
      const f = l.getItem(CV_FONT_KEY);
      if (f && CV_FONTS.some((x) => x.id === f)) cvFont.value = f;
    } catch { /* 隐私模式 */ }
  } catch { /* 隐私模式 */ }
}
// 三个数一起存：只存其中一个的话，下次进来另外两个会退回默认值（看起来就是"设置没生效"）
watch([cornerAngle, roomZoom, roomPitch, roomShift, cvTitleX, cvTitleY, cvFont], ([a, z, p, s2, tx, ty, ft]) => {
  try {
    const l = window.localStorage;
    l.setItem(CORNER_KEY, String(a));
    l.setItem(ROOM_ZOOM_KEY, String(z));
    l.setItem(ROOM_PITCH_KEY, String(p));
    l.setItem(ROOM_SHIFT_KEY, String(s2));
    l.setItem(CV_X_KEY, String(tx));
    l.setItem(CV_Y_KEY, String(ty));
    l.setItem(CV_FONT_KEY, String(ft));
  } catch { /* 同上 */ }
});
// 摊平 = 回到普通详情（replace，别往历史里堆）
function exitCorner() {
  router.replace({ name: 'echo-detail', params: route.params });
}

const reducedMotion = typeof window !== 'undefined'
  && typeof window.matchMedia === 'function'
  && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// ── 窄屏：封面就是整屏背景 ──────────────────────────────────────────────
// 断点和移动版汉堡一致。窄屏上进详情**直接给完整正文**，
// 封面铺成固定不滚的整屏背景（上面一层固定暗幕、正文切浅色字，见样式里那段），
// 左边缘那颗键只负责"背景开/关"（用户定的：背景常驻 + 一个开关）。
// 桌面那套"左正文右封面 + 封面从列表飞过来"一行不动 —— 这里只走窄屏这一支。
const narrowMql = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
  ? window.matchMedia('(max-width: 1024px)')
  : null;
const isNarrow = ref(narrowMql ? narrowMql.matches : false);
function syncNarrow(e) {
  isNarrow.value = e.matches;
}

// 分页书需要足够的纸高：窗口矮于 820px 时退回连续正文（仍保留左右两栏），
// 否则一页正文会被可用高度切成一堆碎片。
const shortMql = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
  ? window.matchMedia('(max-height: 820px)')
  : null;
const isShort = ref(shortMql ? shortMql.matches : false);
function syncShort(e) {
  isShort.value = e.matches;
}

// ── 分页 / 书页模式 ─────────────────────────────────────────────────────
// CMS 正文里的 <div class="page-break"></div> 就是页分隔；前台按它切页。
// 只有"宽屏 + 平铺视图 + 至少两页"才进书页；窄屏、墙角、封面视图继续用整篇流式正文，
// 页分隔直接拿掉，不打断阅读。
const PAGE_BREAK_RE = /<div[^>]*class="[^"]*page-break[^"]*"[^>]*>\s*<\/div>/gi;
function splitHtmlPages(html) {
  if (!html) return [''];
  const re = new RegExp(PAGE_BREAK_RE.source, 'gi');
  const parts = html.split(re).map((s) => s.trim()).filter(Boolean);
  return parts.length ? parts : [html];
}
const pages = computed(() => splitHtmlPages(post.value?.body || ''));
const bookMode = computed(
  () => pages.value.length > 1 && !isNarrow.value && !isShort.value && !anyView.value
);
// 书页模式下正文由 BlogBook 自己按页渲染；其余模式把页拼回一整篇
const bodyHtml = computed(() => {
  if (bookMode.value) return '';
  return pages.value.length > 1 ? pages.value.join('') : (post.value?.body || '');
});

const detailRef = ref(null);      // 挂 .is-bg-off 的那一层
// 封面背景开着没有。**只有窄屏读它** —— 宽屏那份样式里没有任何 .is-bg-off 规则。
// 初值开；每次重新进详情也回到开（见 onActivated / onDeactivated）：
// 进一篇就是"看到照片"，要安静读书自己点一下那颗键。
const bgOn = ref(true);
function toggleBg() {
  bgOn.value = !bgOn.value;
}

// 窄屏左侧那两枚键（背景开关 / 看完整封面）：默认隐藏，手指点按或指针贴近
// 左缘时才浮出，几秒没有操作自动收起 —— 不再常驻压在照片上。
const keysVisible = ref(false);
let keysHideTimer = 0;
function revealKeys() {
  if (!isNarrow.value) return;
  keysVisible.value = true;
  clearTimeout(keysHideTimer);
  keysHideTimer = window.setTimeout(() => { keysVisible.value = false; }, 4000);
}
function hideKeys() {
  clearTimeout(keysHideTimer);
  keysVisible.value = false;
}
function onKeysProbe(e) {
  if (!isNarrow.value) return;
  const nearEdge = e.clientX <= 64 || e.target?.closest?.('.bd-keys');
  if (nearEdge) revealKeys();
  else hideKeys();
}
function onKeysHoverProbe(e) {
  if (!isNarrow.value || reducedMotion) return;
  if (e.pointerType !== 'touch' && e.clientX <= 40) revealKeys();
}

// 窄屏那颗"看完整封面"：开**站内灯箱**（App.vue 里那个全局 Lightbox，z-index 1000
// 压在详情覆盖层之上）—— 全屏、完整不裁剪、点空白 / Esc 关，和站内看别的照片同一套。
// ⚠ 送进去的是**压缩图**（就是背景那一张，缓存命中、基本瞬开），不是 fullSrc 原图：
//   压缩图 1920px 宽，在任何手机屏上都是超采样；而原图有几篇是十几 MB 的 PNG ——
//   为"看一眼完整封面"去冷启动下十几 MB 不值当（详情页当初从原图退回压缩图也是这个理由）。
//   真要原图：把 fullSrc 一起带上即可（灯箱优先取 fullSrc）。
const { open: openLightbox, isOpen: lightboxOpen } = useLightbox();
function openFullCover() {
  const src = post.value?.image?.src;
  if (src) openLightbox([{ src }], 0);
}

// ── 图片 ────────────────────────────────────────────────────────────────
// 封面**只用压缩图**（data-src），不拉原图。
//
// 之前这里是"先压缩图、再静默升级成原图"（沿用旧版详情页"这张才是原图"的设定）。
// 那条路在真实网络下很糟：列表卡片从来只拉压缩图，原图（fullSrc）是**另一个 URL**，
// 详情一打开就得冷启动下载一张原图 —— 24 篇里有 9 篇是 PNG，原图动辄十几 MB，
// 表现就是"封面半天出不来"，而同一张图的卡片在列表里是早就缓存好的、秒出。
//
// 而新版面里封面最宽也就右列那点宽度（1440 视口下 478px，即使 4K 宽屏也就 ~1460px），
// 压缩图是 1920px 宽 —— 超采样 3～4 倍，换成原图在屏幕上**看不出区别**，
// 纯粹是多花几十倍字节。所以这里就停在压缩图上（也就是列表缓存里那张，基本是瞬时的）。
// 真要用原图：把 :data-full-src 改成 loadImage 的取值来源即可（img 上两个属性都还在）。
// 比例要和"当前这一篇的图"绑定，而且要跟着**每一次 load** 走：
//   · 换篇时 <img> 是按 :key 重建的，旧元素的 load 还可能晚到，所以每次都要
//     先确认"这仍然是当前这篇的图"，否则它会把上一张的比例写进新一篇
//     （实测到过：盒子按上一张 664×1000 的比例撑，图却是 794×1000）。
// 监听只挂一次、且不加 once：同一张图后面还可能因为别的 src 变更再 load。
function syncRatio(img) {
  const want = post.value?.image?.src;
  if (!img || !want) return;
  const apply = () => {
    if (!img.isConnected || img.dataset.src !== want) return;
    if (img.naturalWidth && img.naturalHeight) {
      ratio.value = `${img.naturalWidth} / ${img.naturalHeight}`;
    }
  };
  if (img.dataset.bdRatioBound !== '1') {
    img.dataset.bdRatioBound = '1';
    img.addEventListener('load', apply);
  }
  apply();
}

function loadFeatured() {
  const img = coverMediaEl()?.querySelector('img');
  if (!img) return;
  syncRatio(img);
  // 封面加载失败时，别让 alt 文字（以及 loadImage 塞进来的 "Loading Failed"）
  // 跟着一起飞过去：把图藏掉、把那段提示清掉，盒子留空就行 ——
  // 飞行本身照常发生，出场顺序（卡先过去、字再落）也就不会乱。
  // ⚠ 清理要放到下一帧：loadImage 的 onerror 是在我这条之后才注册的，
  // 同一轮事件里先清、后加，等于没清。
  img.addEventListener('error', () => {
    img.style.display = 'none';
    requestAnimationFrame(() => {
      coverMediaEl()?.querySelectorAll('.load-error-msg').forEach((n) => n.remove());
    });
  }, { once: true });
  loadImage(img);
}

// ── 打字机 ──────────────────────────────────────────────────────────────
// 左侧的文字逐个"敲"出来，带一个跟着走的光标。
//
// 为什么是"把字符包成 span、再逐个点亮"，而不是逐帧改 textContent：
// 后者每加一个字，这一行后面的字都要往右挪 —— 打到行尾时整段都在抖。
// 包成 span 之后，**版面从第一帧就是最终状态**，被"敲"出来的只是可见性，
// 一个像素都不会动。
//
// 顺带解决了"文字出现两次"：之前是"面板整体淡入"和"每行再各淡一次"两套叠着演，
// 读起来就是同一段文字亮了两次。现在只有一套 —— 容器亮一次（0.25s），
// 字一个个敲出来，图跟着它所在的块出现。
const TW_MIN = 70;      // 字符/秒（下限：短文也别慢悠悠）
const TW_MAX = 260;     // 上限：长文快打成一片，别让人等
const TW_TARGET = 3.2;  // 目标总时长（秒），据此反推速度
const caretRef = ref(null);
const typing = ref(false);
let typeTimer = 0;
let typeSafety = 0;
let infoSafety = 0; // 入场没跑到打字那一步时的兜底（见 scheduleEnter）

// 拆字/敲字这一套的"代次"：每次 stopTyping 就 +1，正在分批拆字的那条循环
// 一看代次变了就收工（换篇、退场、停用时都靠它，别让半套 span 继续往 DOM 里塞）。
let typeRun = 0;

function stopTyping() {
  typeRun += 1;
  if (typeTimer) {
    clearInterval(typeTimer);
    typeTimer = 0;
  }
  typing.value = false;
}

// 逐行浮现的打包：按块容器把内容按 <br> 切成一行一个的 **block 级** .tw-line
// （行块里的 <strong>/<em> 等内联标签原样保留在行内），行块自带 transform 过渡，
// 也避免内联原子盒在段落里造成排版错乱。
// 已经包装过（keep-alive 再激活 / 重复 startTyping）就直接复用现有行。
function wrapLineNodes(root) {
  if (!root) return [];
  if (root.nodeType === Node.ELEMENT_NODE && root.querySelector('.tw-line')) {
    const existing = [...root.querySelectorAll('.tw-line')];
    existing.forEach((l) => l.classList.remove('is-on'));
    [...root.children].forEach((el) => el.classList.remove('is-on'));
    return existing;
  }
  if (root.nodeType === Node.TEXT_NODE) {
    if (!root.nodeValue || !root.nodeValue.trim()) return [];
    const span = document.createElement('span');
    span.className = 'tw-line';
    span.textContent = root.nodeValue;
    root.parentNode.replaceChild(span, root);
    return [span];
  }
  const lines = [];
  const containers = [];
  const walk = (el) => {
    if (el.classList?.contains('tw-line')) return;
    const hasDirectText = [...el.childNodes].some(
      (n) => n.nodeType === Node.TEXT_NODE && n.nodeValue && n.nodeValue.trim()
    );
    if (hasDirectText) {
      containers.push(el);
      return; // 这个块自己就是行容器；内联子元素跟着行一起保留
    }
    [...el.children].forEach((c) => {
      if (c.tagName === 'BR' || c.tagName === 'IMG' || c.tagName === 'VIDEO' || c.tagName === 'SVG') return;
      if (c.classList?.contains('tw-line')) return;
      walk(c);
    });
  };
  [...root.children].forEach((c) => {
    if (c.tagName === 'IMG' || c.tagName === 'SVG') return;
    walk(c);
  });

  containers.forEach((el) => {
    const kids = [...el.childNodes];
    el.textContent = '';
    let line = null;
    let sawLine = false;
    const flush = () => {
      if (!line) return;
      if ((line.textContent || '').trim().length > 0) {
        el.appendChild(line);
        lines.push(line);
        sawLine = true;
      }
      line = null;
    };
    kids.forEach((node) => {
      if (node.nodeType === Node.ELEMENT_NODE && node.tagName === 'BR') {
        if (line) {
          flush();
        } else if (sawLine) {
          // 连续 <br>：诗句之间的空行，用零宽占位保住一个行高
          const ghost = document.createElement('span');
          ghost.className = 'tw-line is-gap';
          ghost.textContent = '\u200B';
          el.appendChild(ghost);
        }
        return;
      }
      if (!line) {
        line = document.createElement('span');
        line.className = 'tw-line';
      }
      line.appendChild(node);
    });
    flush();
  });
  return lines;
}

// 光标：贴着"刚敲出来的那个字"的右上角。用 fixed + 视口坐标，字滚出面板就藏起来。
function moveCaret(el) {
  const caret = caretRef.value;
  if (!caret || !el) return;
  const r = el.getBoundingClientRect();
  const panel = panelRef.value?.getBoundingClientRect();
  if (!panel || r.bottom < panel.top || r.top > panel.bottom) {
    caret.style.visibility = 'hidden';
    return;
  }
  caret.style.visibility = '';
  caret.style.height = `${Math.round(r.height)}px`;
  caret.style.transform = `translate3d(${Math.round(r.right)}px, ${Math.round(r.top)}px, 0)`;
}

// ── 暗房显影：正文图片在被"敲"出来的那一刻开始等，滚进视口后从
//    模糊 + 偏暗 + 缩微里慢慢显影（CSS 在 main.css 的 img.bd-dev）。
//    不挂 IntersectionObserver 的浏览器 / reduced-motion：直接原样显示。 ──
const developObserver = typeof window !== 'undefined' && typeof IntersectionObserver === 'function'
  ? new IntersectionObserver((entries) => {
    for (const en of entries) {
      if (!en.isIntersecting) continue;
      en.target.classList.add('is-in');
      developObserver.unobserve(en.target);
    }
  }, { rootMargin: '0px 0px -6% 0px', threshold: 0.12 })
  : null;

function armDevelop(root) {
  if (!root || reducedMotion || !developObserver) return;
  root.querySelectorAll('img').forEach((img) => {
    if (img.classList.contains('bd-dev')) return;
    img.classList.add('bd-dev');
    developObserver.observe(img);
  });
}

function startTyping() {
  stopTyping();
  developObserver?.disconnect(); // 上一篇的图节点已随 v-html 换掉，观察一并作废
  const run = typeRun; // 这一代的编号（stopTyping 刚 +1）
  const title = titleRef.value;
  const body = bodyRef.value;
  const info = infoRef.value;
  // 书页模式下没有可浮现的正文节点（body 为 null），只走标题；书页自己已经在场
  if (!title || !info) return;

  if (body) info.classList.add('is-typing');
  const titleLines = wrapLineNodes(title);
  if (body) {
    wrapLineNodes(body); // 正文按块容器切成一行一个的 .tw-line（一行一步）
  }

  // 行级顺序：标题行 → 正文按块依次（块的第一行出现时整块放出来，图块自己单独成步）。
  const steps = titleLines.map((l) => ({ line: l }));
  if (body) {
    [...body.children].forEach((el) => {
      const lines = [...el.querySelectorAll('.tw-line')];
      if (!lines.length) {
        steps.push({ block: el });
        return;
      }
      lines.forEach((l) => steps.push({ line: l, block: el }));
    });
  }

  const revealAll = () => {
    titleLines.forEach((l) => l.classList.add('is-on'));
    if (body) {
      body.querySelectorAll('.tw-line').forEach((l) => l.classList.add('is-on'));
      [...body.children].forEach((el) => {
        el.classList.add('is-on');
        armDevelop(el);
      });
      info.classList.remove('is-typing');
      armDevelop(body); // 兜底：排版之外的图也挂上显影
    }
  };

  if (reducedMotion || !steps.length) {
    revealAll();
    gsap.set(info, { opacity: 1 });
    return;
  }

  // 节奏：整篇大约 3.2s 走完，行与行之间夹在 55–180ms 之间 ——
  // 短诗是一行一行慢慢浮，长文也不至于让人干等。
  const gap = Math.min(180, Math.max(55, 3200 / steps.length));
  let si = 0;
  // 容器只亮这一次（0.25s），行自己负责浮现，避免"整块淡入 + 逐行淡入"叠成闪两次
  gsap.fromTo(info, { opacity: 0 }, { opacity: 1, duration: 0.25, ease: 'power1', overwrite: true });

  const tickStep = () => {
    if (run !== typeRun) return; // 已经被换篇/退场顶掉
    const s = steps[si];
    si += 1;
    if (s.block && !s.block.classList.contains('is-on')) {
      s.block.classList.add('is-on');
      armDevelop(s.block); // 块第一次露面时给它的图挂上暗房显影
    }
    s.line?.classList.add('is-on');
    if (si >= steps.length) {
      revealAll();
      stopTyping();
      return;
    }
    typeTimer = window.setTimeout(tickStep, gap);
  };
  tickStep();

  // 兜底：万一这套没跑起来（异常 / 被打断），把全部行放出来，别留一页空白。
  // 时长按实际节奏放宽 —— 长文排 30 多行也来得及，不会被兜底截断。
  clearTimeout(typeSafety);
  typeSafety = window.setTimeout(() => {
    revealAll();
    gsap.set(info, { opacity: 1 });
  }, 2500 + steps.length * gap);
}

// ── 进入 ────────────────────────────────────────────────────────────────
// 桌面二等分：没有封面飞行。列表收进左半区的同时，右半正文面板淡入、
// 逐行浮现；窄屏 / 墙角 / 封面视图只做静态落位。
function playSplitEnter() {
  const panel = panelRef.value;
  const info = infoRef.value;
  if (!panel) return;
  timeline?.kill();
  if (reducedMotion) {
    gsap.set(panel, { opacity: 1 });
    if (info) gsap.set(info, { opacity: 1 });
    setCoverCurtain(false);
    startTyping();
    return;
  }
  timeline = gsap.timeline();
  timeline.to(panel, { opacity: 1, duration: SPLIT_PANEL, ease: 'power2.out' }, 0);
  timeline.add(() => { setCoverCurtain(false); }, SPLIT_CURTAIN_AT);
  timeline.call(() => { startTyping(); }, null, SPLIT_TYPE_AT);
}

function playEnter() {
  const inner = coverInnerEl();
  const panel = panelRef.value;
  const mediaEl = coverMediaEl();
  if (mediaEl) gsap.set(mediaEl, { opacity: 1 });
  if (inner) {
    inner.classList.remove('is-measuring', 'is-flipping');
    gsap.set(inner, {
      clearProps: 'position,left,top,right,bottom,margin,width,height,transform',
      opacity: 1,
    });
    const img = inner.querySelector('img');
    if (img) gsap.set(img, { clearProps: 'width,height,maxWidth,maxHeight' });
  }
  if (panel) gsap.set(panel, { opacity: 1 });
  setCoverCurtain(false);
  document.querySelectorAll('.jb-card.is-flying, .ba-frame.is-flying, .is-flight-source')
    .forEach((el) => el.classList.remove('is-flying', 'is-flight-source'));
  startTyping();
}

// ── 换篇（只有键盘 ←/→ 与触摸横滑；页面上没有可见的翻篇控件）─────────────
// 面板**不动**：旧正文整块淡出、新的从 0.35s 起淡入（两段同时存在才叫交叉淡）；
// 封面交叉淡一下换成新图。
async function go(dir) {
  if (switching.value) return;
  const target = blogPosts[index.value + dir];
  if (!target) return;
  switching.value = true;

  const live = infoRef.value;
  if (live && !reducedMotion) {
    outgoing.value = { post: post.value, scrollTop: scrollRef.value?.scrollTop || 0 };
    await nextTick();
    if (outRef.value) gsap.to(outRef.value, { opacity: 0, duration: T_FADE, ease: 'power1' });
    gsap.set(live, { opacity: 0 }); // 新正文先藏着：旧的那段（.bd-out）淡完，新的再敲出来
    stopTyping();
  }

  // ⚠ 必须 await：不 await 的话下面这个 nextTick 等到的还是**旧**的标题词节点 ——
  // 动画演在旧节点上，随后 Vue 换掉它们，新词就静止不动。
  // 用 replace 不是 push：翻篇是"在同一个面板里换内容"，不该往历史里堆一摞文章。
  // 还要跳过站点的通用转场（黑场滑块），详情页这条路由自己就是一套转场。
  skipNextPageTransition();
  await router.replace({ name: 'echo-detail', params: { slug: target.slug } });
  await nextTick();
  scrollRef.value?.scrollTo({ top: 0, behavior: 'instant' });
  loadFeatured();

  // 新正文等旧的淡得差不多了再开始敲（startTyping 自己会把容器亮起来）
  window.setTimeout(() => startTyping(), reducedMotion ? 0 : T_FADE * 1000);

  window.setTimeout(() => {
    outgoing.value = null;
    switching.value = false;
  }, reducedMotion ? 0 : (T_FADE + T_FADE) * 1000);
}

// ── 退出 ────────────────────────────────────────────────────────────────
// 正文淡出、封面缩回列表里那一格 —— 起点终点与进入互为反向，所以位置天然对得上。
function close() {
  if (leaving) return;
  leaving = true;
  stopTyping();
  clearTimeout(typeSafety);
  clearTimeout(infoSafety);
  // ── 后退的目标不是 ECHOES 列表时，走"左上角 Back"那条普通路 ──────────────
  const backPath = String(window.history.state?.back || '');
  let backName = '';
  if (backPath) {
    try { backName = String(router.resolve(backPath).name || ''); } catch { backName = ''; }
  }
  const goingToList = !backPath || backName === 'echoes';
  if (!goingToList) {
    setCoverCurtain(false);
    timeline?.kill();
    if (window.history.state && window.history.state.back) router.back();
    else router.push('/');
    return;
  }

  timeline?.kill();
  const panel = panelRef.value;
  const dur = reducedMotion ? 0 : (isNarrow.value ? 0.45 : 0.3);
  const finish = () => {
    // 记下返回前 ARCHIVE 各可见元素的屏幕矩形，返回整屏时逐个 FLIP，
    // 避免分栏 → 整屏切换时标题 / 角标 / 邻居闪一下才复位。
    const rectOf = (el) => {
      const r = el?.getBoundingClientRect();
      return r && r.width && r.height
        ? { left: r.left, top: r.top, width: r.width, height: r.height }
        : null;
    };
    const frames = {};
    document.querySelectorAll('.ba-frame').forEach((el) => {
      const slug = el.dataset.slug;
      const rect = rectOf(el);
      if (slug && rect) frames[slug] = rect;
    });
    window.dispatchEvent(new CustomEvent('echoes-before-return', {
      detail: {
        rect: rectOf(document.querySelector('.ba-frame.is-active img')),
        caption: rectOf(document.querySelector('.ba-caption')),
        cats: rectOf(document.querySelector('.ba-cats')),
        frames,
      },
    }));
    setCoverCurtain(false);
    skipNextPageTransition();
    if (window.history.state && window.history.state.back) router.back();
    else router.push('/echoes');
  };
  if (!panel || dur === 0) {
    finish();
    return;
  }
  gsap.to(panel, {
    opacity: 0,
    duration: dur,
    ease: 'power1',
    onComplete: finish,
  });
}

// ── 键盘 / 触摸 ─────────────────────────────────────────────────────────
function onKeydown(e) {
  // ⚠ 灯箱开着时键盘整个归它管（Esc 关灯箱、←/→ 翻图）：这里不挡的话，按一下 Esc
  //   会**一边关灯箱、一边把这一篇也退掉**（两处 keydown 都挂在 document 上，
  //   谁也拦不住谁）；←/→ 更糟 —— 灯箱盖着，背后的文章却在偷偷翻篇。
  if (lightboxOpen.value) return;
  // 书页模式：←/→ 先翻页，翻到头才换成"上一篇 / 下一篇"。
  // 以前这里直接 go()，所以文章里按 → 会直接跳走，而不是翻到下一页。
  if (bookMode.value && bookRef.value?.handleKey(e)) {
    e.preventDefault();
    return;
  }
  if (e.key === 'Escape') {
    // 窄屏上不再有"先收抽屉"这一拍（封面就是背景，没有可收的东西）——
    // Esc 一个动作：离开这一篇。
    close();
  } else if (e.key === 'ArrowLeft') go(-1);
  else if (e.key === 'ArrowRight') go(1);
}

function onTouchStart(e) {
  // 从左边缘那一列小键上起手的是"切背景 / 看完整封面"，不是"翻篇"：
  // 记个 null 让下面那一拍直接跳过（整列一起判，省得加一颗键就得回来补一条）。
  if (isNarrow.value && e.target.closest?.('.bd-keys')) {
    touchStartPt = null;
    return;
  }
  touchStartPt = { x: e.touches[0].clientX, y: e.touches[0].clientY };
}

function onTouchEnd(e) {
  if (!touchStartPt) return;
  const dx = e.changedTouches[0].clientX - touchStartPt.x;
  const dy = e.changedTouches[0].clientY - touchStartPt.y;
  touchStartPt = null;
  // 书页模式：翻页由 BlogBook 自己的 pointer 拖拽处理，这里别再插一手（会翻两页）
  if (bookMode.value) return;
  if (Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy)) return;
  go(dx < 0 ? 1 : -1);
}

// ── 生命周期 ────────────────────────────────────────────────────────────
// 开动画要满足两个条件，缺一个位置就会错：
//   ① 覆盖层已经过布局（否则 getBoundingClientRect 是 0，FLIP 会飞到左上角）。
//   ② 题图已解码 —— 终点尺寸是量那个盒子得到的，而盒子的比例来自图。
function scheduleEnter() {
  if (enterArmed) return; // 首挂载会来两次（见 enterArmed 的注释）
  enterArmed = true;

  // 正文先藏起来（CSS 初值也是 0）：桌面分栏与窄屏都由 GSAP 接管淡入
  gsap.set(panelRef.value, { opacity: 0 });
  gsap.set(infoRef.value, { opacity: 0 });
  // 兜底：入场被打断（立刻返回 / 换篇）时，别让正文永远停在透明
  clearTimeout(infoSafety);
  infoSafety = window.setTimeout(() => {
    if (!typing.value) gsap.set(infoRef.value, { opacity: 1 });
  }, 3000);

  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (leaving) return;
    if (splitDesktop()) {
      playSplitEnter();
      return;
    }
    // 窄屏 / 墙角 / 封面视图：封面不参与分栏运输，直接落位并开始打字
    playEnter();
  }));
}

// 详情页打开 / 关闭时给 <html> 挂 blog-detail-open。
// 导航已经变成常驻的悬浮玻璃条（正文从它下面滚过也压得住），这个类现在只负责
// 左下角 Ava 塔在详情页里的显隐（见 main.css 的 html.blog-detail-open 规则）。
function solidifyHeader(on) {
  document.documentElement.classList.toggle('blog-detail-open', on);
}

// 覆盖层是 fixed 的：底下的列表页不该跟着滚。⚠ 这一页是 keep-alive 缓存的，
// 离开时 onBeforeUnmount 不会跑 —— 锁必须在 onDeactivated 里放掉，
// 否则切到任何别的页面后整站都滚不动（html 上的行内 overflow 会一直在）。
function lockPageScroll(on) {
  document.documentElement.style.overflow = on ? 'hidden' : '';
}

// ⚠ 原来这里有一条"抽屉拉开时收起底部 Dock"的 watch（往 <html> 挂 bd-cover-open）。
//   封面改成整屏背景之后**没有这一条了**：背景什么时候都在，底部那条 Dock 也就不该
//   跟着谁隐身 —— 那只会变成"菜单莫名消失"。那个类全文只有这一页用过，
//   所以两处引用（这里 + 样式里那条 .dock 规则）删掉就干净了，别处不用找。

onMounted(() => {
  document.addEventListener('keydown', onKeydown);
  lockPageScroll(true);
  narrowMql?.addEventListener('change', syncNarrow);
  syncNarrow(narrowMql || { matches: false });
  shortMql?.addEventListener('change', syncShort);
  syncShort(shortMql || { matches: false });
  solidifyHeader(true);
  loadFeatured();
  scheduleEnter();
});

// keep-alive 复用时 onMounted 不会重跑，但每次进来都要重播一遍进入动画
onActivated(() => {
  leaving = false;
  lockPageScroll(true);
  solidifyHeader(true);
  bgOn.value = true;  // 每次进来都是"看到照片"那一档；要安静读书自己点那颗键
  gsap.set(panelRef.value, { clearProps: 'opacity' });
  scheduleEnter();
});

onDeactivated(() => {
  lockPageScroll(false);
  solidifyHeader(false);
  bgOn.value = true;  // 同上：留给下一次进来的是默认那一档，不是上次点过的状态
  stopTyping();
  clearTimeout(typeSafety);
  clearTimeout(infoSafety);
  hideKeys();
  // 复位封面内层（可能残留上一趟的过渡行内样式）
  const inner = coverInnerEl();
  if (inner) {
    inner.classList.remove('is-flipping', 'is-measuring');
    gsap.set(inner, { clearProps: 'position,left,top,right,bottom,margin,width,height,transform' });
    const img = inner.querySelector('img');
    if (img) gsap.set(img, { clearProps: 'width,height,maxWidth,maxHeight' });
  }
  const deactMedia = coverMediaEl();
  if (deactMedia) gsap.set(deactMedia, { clearProps: 'opacity' });
  // ⚠ 必须复位：这个 guard 只负责"首挂载时 onMounted 与 onActivated 各来一次"，
  // 留着不放的话**第二次进详情就再也不会播入场动画**（面板的 CSS 初值是 opacity: 0，
  // 于是整页只剩一个看不见的封面）。实测踩过。
  enterArmed = false;
});

onBeforeUnmount(() => {
  hideKeys();
  document.removeEventListener('keydown', onKeydown);
  narrowMql?.removeEventListener('change', syncNarrow);
  shortMql?.removeEventListener('change', syncShort);
  lockPageScroll(false);
  solidifyHeader(false);
  timeline?.kill();
  stopTyping();
  clearTimeout(typeSafety);
  clearTimeout(infoSafety);
});

watch(() => route.params.slug, async (slug) => {
  // 详情里用 ←/→ 换篇 / 分栏左栏直接点另一篇时，同步 ARCHIVE 的焦点与被抽走项。
  window.dispatchEvent(new CustomEvent('echoes-detail-slug', {
    detail: { slug: route.params.slug },
  }));
  // 分栏左栏直接点另一篇：详情是 keep-alive 的单实例，切 slug 不会重新挂载 ——
  // 手动把二等分的入场序（列表收拢 + 右半正文淡入）重跑一遍。
  if (splitDesktop() && !switching.value) {
    stopTyping();
    timeline?.kill();
    enterArmed = false;
    leaving = false;
    gsap.set(panelRef.value, { opacity: 0 });
    gsap.set(infoRef.value, { opacity: 0 });
    requestAnimationFrame(() => requestAnimationFrame(() => scheduleEnter()));
  }
  await nextTick();
});

// 题图换了就重新加载 —— 这条**不能省**：详情是 keep-alive 的，从列表再点**另一篇**
// 时组件不会重新挂载，而 <img> 是按 :key 重建的，新建出来那个是空的、没人给它赋 src。
// 漏掉它的表现就是"第二次进来只看得见 alt"（实测踩过）。
watch(
  () => post.value?.image?.src,
  async () => {
    await nextTick();
    loadFeatured();
  },
  { immediate: true }
);

// 联调探针：tools/blog-shots.mjs 用它绕开输入层直接翻篇 / 关闭
if (typeof window !== 'undefined') {
  window.__bd = {
    go,
    close,
    // 书页状态：自动化断言用（翻页 / 重排后页数）
    book: () => bookRef.value?.pageState() || null,
    // 窄屏封面背景：自动化断言用（tools/blog-shots.mjs 那一路）
    bg: () => ({ on: bgOn.value, narrow: isNarrow.value }),
    setBg: (v) => { bgOn.value = !!v; },
    state: () => ({
      route: route.params.slug,
      prev: prevPost.value?.slug || null,
      next: nextPost.value?.slug || null,
      switching: switching.value,
      leaving,
    }),
  };
}
</script>

<template>
  <main
    class="page active blog-detail-page"
    :class="{ 'is-split': !isNarrow && !isCorner && !isCoverView }"
  >
    <section
      v-if="post"
      ref="detailRef"
      class="blog-detail"
      :class="{ 'is-bg-off': !bgOn, 'is-corner': isCorner, 'is-coverview': isCoverView, 'is-floral': floral }"
      :style="{
        '--corner': `${cornerAngle}deg`,
        '--room-zoom': `${roomZoom}`,
        '--room-pitch': `${roomPitch}deg`,
        '--room-shift': `${roomShift}%`,
        '--cv-title-x': `${cvTitleX}vw`,
        '--cv-title-y': `${cvTitleY}vh`,
        '--cv-font': cvFontCss.css,
        '--cv-font-spacing': cvFontCss.spacing,
        '--cv-font-transform': cvFontCss.transform,
      }"
      @touchstart.passive="onTouchStart"
      @touchend.passive="onTouchEnd"
      @pointerdown="onKeysProbe"
      @pointermove="onKeysHoverProbe"
    >
      <!-- 墙角视图的控件：夹角 + 摊平。只在墙角模式下出现，压在最下面一行。 -->
      <div v-if="anyView" class="bd-corner-ctl">
        <button
          class="bd-corner-flat"
          type="button"
          :disabled="!isCorner"
          @click="goView('cover')"
        >COVER</button>

        <!-- 封面视图：这里是"标题位置"的两根；墙角那四根（夹角/缩放/上下/俯仰）只在墙角模式下有意义 -->
        <template v-if="isCoverView">
          <span class="bd-corner-lbl">TEXT X</span>
          <input
            v-model.number="cvTitleX"
            class="bd-corner-range is-cv"
            type="range"
            min="-10"
            max="70"
            step="0.5"
            aria-label="标题水平位置"
          >
          <span class="bd-corner-val">{{ cvTitleX }}vw</span>
          <span class="bd-corner-lbl">TEXT Y</span>
          <input
            v-model.number="cvTitleY"
            class="bd-corner-range is-cv"
            type="range"
            min="2"
            max="80"
            step="0.5"
            aria-label="标题垂直位置"
          >
          <span class="bd-corner-val">{{ cvTitleY }}vh</span>

          <!-- 字形：站内已加载的三套，点一下就换（直角、hairline，和别的控件同一套语言） -->
          <span class="bd-corner-lbl">FONT</span>
          <span class="bd-fonts">
            <button
              v-for="f in CV_FONTS"
              :key="f.id"
              class="bd-font"
              type="button"
              :class="{ 'is-on': cvFont === f.id }"
              :style="{ fontFamily: f.css }"
              @click="cvFont = f.id"
            >{{ f.label }}</button>
          </span>
        </template>

        <template v-if="!isCoverView">
        <span class="bd-corner-lbl">CORNER</span>
        <input
          v-model.number="cornerAngle"
          class="bd-corner-range"
          type="range"
          min="60"
          max="180"
          step="1"
          aria-label="夹角"
        >
        <span class="bd-corner-val">{{ cornerAngle }}°</span>

        <span class="bd-corner-lbl">ROOM</span>
        <input
          v-model.number="roomZoom"
          class="bd-corner-range is-room"
          type="range"
          min="0.4"
          max="1.2"
          step="0.01"
          aria-label="整体缩放"
        >
        <span class="bd-corner-val">{{ Math.round(roomZoom * 100) }}%</span>

        <span class="bd-corner-lbl">SHIFT</span>
        <input
          v-model.number="roomShift"
          class="bd-corner-range is-shift"
          type="range"
          min="-40"
          max="40"
          step="1"
          aria-label="视角上下"
        >
        <span class="bd-corner-val">{{ roomShift }}%</span>

        <span class="bd-corner-lbl">PITCH</span>
        <input
          v-model.number="roomPitch"
          class="bd-corner-range is-pitch"
          type="range"
          min="0"
          max="24"
          step="1"
          aria-label="俯视角度"
        >
        <span class="bd-corner-val">{{ roomPitch }}°</span>
        </template>

        <button class="bd-corner-flat" type="button" @click="goView(null)">FLAT</button>
      </div>

      <!-- 墙组：房间（.blog-detail）铺满视口、不动；**缩放与俯仰作用在这一层**，
           所以调小的是"里面的两堵墙"，房间那个空间本身一直是满的。
           平铺模式下它就是一层普通容器（网格布局挂在它身上，和原来一模一样）。 -->
      <div class="bd-room">
      <!-- ── 左：正文面板（换篇时它整块交叉淡，位置不动）────────────────── -->
      <div ref="panelRef" class="bd-panel" :class="{ 'is-book': bookMode }">
        <!-- 页边竖排编号（书的侧边那种小字）：只在常规详情里出现 -->
        <span
          v-if="marginNote && !isCorner && !isCoverView"
          class="bd-margin"
          aria-hidden="true"
        >{{ marginNote }}</span>
        <div ref="scrollRef" class="bd-panel-inner" :class="{ 'is-book': bookMode }">
          <div ref="infoRef" class="bd-info" :class="{ 'is-book': bookMode }">
            <!-- 没有 Close 按钮（已按需求删掉）：退出的路是 —— 点封面以外的空白、Esc、
                 浏览器返回。阅读时长并进日期那一行，不再单独占一条。 -->
            <div class="blog-meta">
              <span class="blog-date">{{ post.date }}</span>
              <span class="bd-tag">{{ post.readTime }}</span>
              <span
                v-if="post.category && post.category !== 'UNFILED'"
                class="bd-tag bd-category"
              >{{ post.category }}</span>
              <a
                v-if="coverCredit"
                class="bd-tag bd-cover-credit"
                :class="{ 'is-link': !!coverCredit.url }"
                :href="coverCredit.url || null"
                :target="coverCredit.url ? '_blank' : null"
                :rel="coverCredit.url ? 'noopener noreferrer' : null"
                :title="coverCredit.url || null"
              >
                <span class="bd-cover-credit__label">Cover</span>
                <span class="bd-cover-credit__text">{{ coverCredit.label }}</span>
                <span v-if="coverCredit.url" class="bd-cover-credit__arrow" aria-hidden="true">↗</span>
              </a>
            </div>
            <!-- 标题与正文都由 startTyping() 逐字敲出来（不要在模板里拆字：
                 换篇时 v-html 会把正文整个换掉，拆字必须在那之后做） -->
            <h1 ref="titleRef" class="blog-detail-title">{{ post.title }}</h1>
            <div v-if="!bookMode" ref="bodyRef" class="blog-detail-content" v-html="bodyHtml"></div>
            <BlogBook v-else ref="bookRef" :pages="pages">
              <!-- 分页书的最后一页挂经典网站页脚；非分页模式继续用下面那条 compact 页脚 -->
              <template #last-page>
                <AppFooter compact @wordmark-click="toggleFloral" />
              </template>
            </BlogBook>
            <!-- 标签放在正文最下方：书页模式下紧接书页，平铺模式下接在正文之后。
                 点击标签仍跳到 ECHOES 的 ARCHIVE 并挂上筛选。 -->
            <div v-if="safeTags(post.tags).length" class="blog-tags blog-tags--foot">
              <span class="blog-tags__label">TAGS</span>
              <div class="blog-tags__list">
                <button
                  v-for="tag in safeTags(post.tags).slice(0, 12)"
                  :key="tag"
                  type="button"
                  class="blog-tag"
                  :aria-label="`查看带标签 ${tag} 的文章`"
                  @click="openTag(tag)"
                >{{ tag }}</button>
              </div>
            </div>
          </div>
          <!-- 文章滚到底才看得到的页脚；书页模式下没有滚动，且底部要给翻页控件让位 -->
          <AppFooter v-if="!bookMode" compact @wordmark-click="toggleFloral" />
        </div>

        <!-- 打字机光标：fixed 定位，位置由 moveCaret() 每帧写；打完自己收起来 -->
        <span ref="caretRef" class="tw-caret" :class="{ 'is-on': typing }" aria-hidden="true"></span>

        <!-- 旧正文的替身：和新的那段重叠 0.35s，两段一起才叫交叉淡 -->
        <div v-if="outgoing" ref="outRef" class="bd-out" aria-hidden="true">
          <div class="bd-out-inner" :style="{ transform: `translate3d(0, ${-outgoing.scrollTop}px, 0)` }">
            <div class="blog-meta"><span class="blog-date">{{ outgoing.post.date }}</span></div>
            <h1 class="blog-detail-title">{{ outgoing.post.title }}</h1>
            <div class="blog-detail-content" v-html="outgoing.post.body"></div>
          </div>
        </div>
      </div>

      <!-- ── 右：封面。点列表里那张卡，它就从那一格飞到这里、完整铺开。 ────
           封面以外的空白是"点一下返回列表"的热区（之前那个跟随鼠标的 Close 标签
           已按需求去掉：退出的路是"点空白 / Esc / 浏览器返回"）。
           ⚠ 窄屏上这一块**换身份**：同一份 DOM 铺成整屏背景（见样式里那一段），
             那个"点空白返回"的热区在窄屏是 display: none（整屏都是背景，没有"空白"）。 -->
      <!-- 窄屏：压在封面背景之上、正文之下的那层压暗幕（它就是"可读性"，
           固定强度、纯装饰，不吃点击）。桌面隐藏。 -->
      <div
        class="bd-scrim"
        :class="{ 'is-on': bgOn }"
        aria-hidden="true"
      />

      <div class="bd-right">
        <!-- 封面以外的空白是"点一下返回列表"的热区。⚠ 窄屏上它是死的：
             整屏都是背景（正文面板压在上面、不透），这里由样式直接 display: none。 -->
        <div class="bd-closezone" @click="close()"></div>

        <div ref="coverWrapRef" class="bd-cover">
          <figure
            class="bd-media"
            :style="{ '--ratio': ratio }"
          >
            <!-- 这里**不放 skeleton-loader**：封面就是列表里那张已经解码好的图
                 （同一个 URL、缓存命中，实测第一帧就 ready），骨架屏纯属多余；
                 而且全局那条 .skeleton-loader 自带的 ::after 流光，只把底色改透明
                 是盖不掉的 —— 会看到一层一直在扫的光。 -->
            <div class="bd-media__inner">
              <!-- :key=slug：换篇时把 <img> 整个换掉（沿用旧版的做法），
                   否则 loadImage 会因为 .loaded 的守卫直接跳过新图 -->
              <img
                :key="post.slug"
                :data-src="post.image.src"
                :data-full-src="post.image.fullSrc"
                :alt="post.title"
                crossorigin="anonymous"
                fetchpriority="high"
                draggable="false"
                decoding="async"
              >
            </div>

          </figure>
        </div>
      </div>

      <!-- 窄屏：左边缘那一列小键（宽屏整列隐藏）。
           上面那颗 = 封面背景开/关；下面那颗 = 把完整封面开进站内灯箱。
           两枚装在同一个容器里，**整列竖着居中** —— 各自 fixed 定位的话，
           以后再加一颗就得重算一遍 translateY（这里踩过）。位置/尺寸/材质
           沿用原来那颗抽屉把手：正文左侧那 46px 内边距就是给这一列让位的。 -->
      <div class="bd-keys" :class="{ 'is-revealed': keysVisible }">
        <button
          class="bd-handle"
          type="button"
          aria-label="封面背景"
          :aria-pressed="bgOn"
          @click="toggleBg"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"
               stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <rect x="3.5" y="3.5" width="17" height="17" rx="2.5" />
            <path d="M3.5 3.5h8.5v17H3.5z" fill="currentColor" stroke="none" />
          </svg>
        </button>

        <!-- 完整封面：背景那张是 cover 裁切过的，想看整张（灯箱里完整不裁剪）点这颗 -->
        <button
          class="bd-full"
          type="button"
          aria-label="查看完整封面"
          @click="openFullCover"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"
               stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M16 4h4v4" />
            <path d="M14 10l6-6" />
            <path d="M8 20H4v-4" />
            <path d="M4 20l6-6" />
            <path d="M16 20h4v-4" />
            <path d="M14 14l6 6" />
            <path d="M8 4H4v4" />
            <path d="M4 4l6 6" />
          </svg>
        </button>

      </div>
      </div><!-- /.bd-room -->
    </section>

    <section v-else class="blog-detail blog-detail--missing">
      <h1 class="blog-detail-title">POST NOT FOUND</h1>
      <div class="blog-detail-content">
        <p>没有这篇：{{ route.params.slug }}</p>
        <p><router-link to="/echoes">← 回到 ECHOES</router-link></p>
      </div>
    </section>
  </main>
</template>

<style scoped>
/* ── "点下去之后，除这张卡片之外全部隐去" ──────────────────────────────────
   点击那一刻 BlogsView 给 <html> 与 .shell 各挂一份 .bd-taking-cover
   （setCoverCurtain，见 useCoverHandoff），卡片落地后由 playEnter 的收尾摘掉；
   退场那一趟由 close() 再挂一次（见那里的注释）。
   列表本身在详情挂上来的时候就被 keep-alive 从文档里摘走了（所以背后不会看到它），
   这里管的是**列表自己那几个块** —— 飞行途中只该看见那张正在变大的照片。
   ⚠ 站点 header / 主题键 / 作者区 / 播放器键**不在这里**：它们挂在 .shell 下，
   会被 App.vue 的 `.shell.is-ready > …`（1,3,0）以权重压掉 —— 那几条写在下面
   一样是死规则。真正生效的那份在 App.vue，别搬回来。 */
:global(html.bd-taking-cover .jb-wordmark),
:global(html.bd-taking-cover .jb-rail),
:global(html.bd-taking-cover .jb-end),
:global(html.bd-taking-cover .music-player),
/* 轨道上"其余那些卡片"一起淡出。被点的那张带 .is-flying，不在这条规则里 ——
   它要一直亮着，等详情页那张封面从同一个矩形接手，否则中间会空一帧。
   ⚠ 时长要和 BlogsView 里那一拍的等待（TAKEOVER_MS = 240ms）对齐：路由会在
   那一拍结束时换页、列表随之被摘出文档，淡出必须在这之前演完。
   （站点 header 那几件的淡出在 App.vue —— 它们被那边的 .shell.is-ready 规则
     以权重压住，写在这里一样输，见那里的注释。） */
:global(html.bd-taking-cover .jb-card:not(.is-flying)) {
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.24s ease;
}

/* 导航现在是通栏实心条，详情页不再需要单独压一层底色覆盖。 */

/* ⚠ 这里原来有一条 `html.bd-cover-open .dock { opacity: 0 }`（拉开封面抽屉时把底部
   那条 Dock 收起来）。封面改成整屏常驻背景之后**没有这个状态了** —— 背景一直都在，
   Dock 没有任何理由跟着隐身。那个类全文只有这一页挂过，所以随 JS 一起删干净了。 */

/* ══ 覆盖层 ══════════════════════════════════════════════════════════════
   ⚠ 覆盖层整体**不设背景**：动画开始时列表要能透出来（封面就是从那里长过来的）。
   ⚠ main.css 里有一条全局的 .blog-detail（140px 内边距 / max-width 900px），
   这里用 scoped 的同名规则（属性选择器提权）盖掉。 */
.blog-detail {
  /* 站点 header 是 fixed 的（实测高 88px，见 main.css 的 header 规则）。
     两级内容都要从它下面开始，否则会和 HOME BLOGS STATS 叠在一起
     （header 是透明的，两层字会直接糊住）。 */
  --bd-top: 88px;
  /* 正文两侧的呼吸位，以及**版心**（.bd-info 的 max-width）。
     ⚠ 版心刻意保持 46rem − 两侧呼吸位 = 624px：这是改之前实测的行宽，
     这次只挪位置、不改行长（要调行宽就改这一个数，别去动 .bd-info 的算式）。 */
  --bd-gutter: 56px;
  --bd-measure: calc(46rem - var(--bd-gutter) * 2);
  position: fixed;
  inset: 0;
  z-index: 60; /* 头部是 100，面板从它下面滑过 */
  display: block;
  padding: 0;
  max-width: none;
  margin: 0;
  background: transparent;
  /* 纸页可以翻出面板边界，但不能翻出屏幕：裁在覆盖层这里，
     既保留"整张纸飞起来"的效果，又不让文档产生横向溢出/滚动条。 */
  overflow: hidden;
  overflow: clip;
}

/* ══ 墙角视图 ══════════════════════════════════════════════════════════
   同一份内容换个摆法：正文与封面各绕**中间那条共用的竖边**折起来，
   夹角由 --corner 控制（180° = 原来的平铺，越小越"墙"）。
   ⚠ 方向：两块都朝**远处**折 —— 共用那条边离观众最近、两侧往外退开，
     就是"站在房间里看墙角"（凹）。反过来折是站在墙角**外面**看（凸），那不是要的效果。
   · transform-origin 必须取那条共用的边（正文取右缘、封面取左缘），两块才拼得上、不留缝；
   · 折起来之后整个画面就是 3D 的（perspective 挂在容器上）；
   · ⚠ 生效期间父级有 transform —— 所以这一模式下不做封面的 FLIP（见 playEnter）。
   夹角的可调范围 60°～180°，默认 120°。 */
.blog-detail.is-corner {
  /* 「房间」：底色跟着主题走 —— 暗色是黑、亮色是白，空间里只剩那两块墙。
     （不是新颜色，就是站点的 --bg，所以主题一换它跟着换。） */
  background: var(--bg);
  perspective: 1900px;
  perspective-origin: 50% 44%;
  /* 两堵墙折起来之后会越过视口边界，一是顶出屏幕、二是撑出滚动条 —— 直接裁掉。
     ⚠ 房间本身**不缩放**：它是那个"空间"，铺满视口一直不动。 */
  overflow: hidden;
  /* 当前夹角就是滑杆给的那个（不再叠鼠标偏移） */
  --corner-now: var(--corner, 153deg);
}

/* 封面那一列/它的盒子也不许出现滚动条（有些环境里"列比图宽"会把内容撑出滚动条）。
   ⚠ 宁可裁掉也不要滚动条：这一列是展示用的，不是滚动区。 */
.blog-detail.is-corner .bd-right,
.blog-detail.is-corner .bd-cover {
  scrollbar-width: none;
  -ms-overflow-style: none;
  overflow: hidden;
}

.blog-detail.is-corner .bd-right::-webkit-scrollbar,
.blog-detail.is-corner .bd-cover::-webkit-scrollbar {
  width: 0;
  height: 0;
  display: none;
}

/* 右侧封面那一列（以及它里面的盒子）**任何模式下都不许有滚动条**：
   它是展示用的，不是滚动区；一旦被撑出滚动溢出，那条滚动条会直接压在封面上。
   宁可裁掉，也不要它。 */
.bd-right,
.bd-cover {
  scrollbar-width: none;
  -ms-overflow-style: none;
  overflow: hidden;
}

.bd-right::-webkit-scrollbar,
.bd-cover::-webkit-scrollbar {
  width: 0;
  height: 0;
  display: none;
}

/* 墙角模式下**不许有滚动条**：正文那一列自己滚，滚动条藏起来（和普通详情同一套），
   另外整个房间 overflow: hidden（上面），所以页面上不会冒出任何一条。
   （`html`/`body` 的 overflow 在进入详情时就锁成 hidden 了，这里是双保险。） */
.blog-detail.is-corner .bd-panel-inner {
  scrollbar-width: none;
  -ms-overflow-style: none;
}

.blog-detail.is-corner .bd-panel-inner::-webkit-scrollbar {
  width: 0;
  height: 0;
  display: none;
}

/* 缩放 / 俯视都作用在**墙组**上：调小看到的是"里面的两块墙变小了"，
   房间那个空间本身不变。preserve-3d 是为了让两堵墙各自的 rotateY
   仍然在房间的透视里（否则会被这一层压平、看起来就不立体了）。 */
.blog-detail.is-corner .bd-room {
  transform-origin: 50% 50%;
  transform-style: preserve-3d;
  /* 顺序：先把机位挪到位（上下 + 左右），再俯仰、再缩放。
     ⚠ 左右那一档不是凑数：两堵墙**布局上**是居中的，但"可见内容"并不居中 ——
     正文那列内容填满（左侧只留 56px 内边距），封面那列里图比列窄、两侧还有余量，
     于是实测左边距 60px、右边距 175px（差近三倍），看着就是"右边空一大块"。
     默认 4% ≈ 把差值的一半补回来，两边各落到 ~117px。 */
  transform: translate(var(--room-shift-x, 3%), var(--room-shift, 0%))
             rotateX(var(--room-pitch, 7deg)) scale(var(--room-zoom, 0.78));

  /* ── 两块墙各自按**内容**高低，不再硬撑满高 ──────────────────────────
     正文短的时候，撑满高就是一大片留白；封面那一侧同理（列很高、图只占中间一段）。
     做法：墙组高度 auto（上限 100%），网格行按内容、两块垂直居中；
     正文太长时由 max-height 封顶，滚动交给面板内部（和普通详情一样）。 */
  /* ── 两堵墙的**宽度也按内容来** ──────────────────────────────────────
   正文有它自己的版心（约 41em），而网格给这一列的是视口的 59% —— 比版心宽出一百多
   像素，右侧就空着一条。墙角模式下改成"列宽 = 版心 + 这一列自己的内边距"，
   封面那一列同理收一档，于是墙角是两块贴着内容的板，空间留在房间四周（那是故意的）。 */
.blog-detail.is-corner .bd-room {
  /* 两列都按内容：正文是"收缩到最多 46rem"，封面是"恰好包住图" */
  grid-template-columns: fit-content(46rem) max-content;
  justify-content: center;
}

/* ⚠ 宽度必须把**这一列自己的内边距**算进去：`.bd-panel-inner` 是 `… 56px …`，
   正文版心约 737px —— 只写 46rem(736px) 的话内容比墙还宽，两侧会被裁掉
   （实测：面板 725 / 内容 733，左右都被切，看起来就是"文字跑到屏幕外、左右不持平"）。
   53rem ≈ 版心 737 + 左右各 56。 */
.blog-detail.is-corner .bd-panel {
  width: var(--corner-text-w, 53rem);
}

.blog-detail.is-corner .bd-right {
  /* 列宽**由内容决定**（见下面的 .bd-media）：这样封面四周不会留出"列比图宽"的空档 */
  width: max-content;
  max-width: var(--corner-cover-w, 34rem);
}

/* ⚠ 封面在墙角模式下改成**按高度定尺寸**：`height` 给定、宽高比反推宽度。
   原来写的是"宽度吃满这一列 + 高度上限"，图一被上限压住，宽度就收窄，
   列里剩下的那一圈就成了右侧那块空白（顺带还会撑出滚动条）。 */
.blog-detail.is-corner .bd-media {
  height: min(66vh, 30rem);
  width: auto;
  max-height: 100%;
}

.blog-detail.is-corner .bd-media__inner img {
  width: 100%;
  height: 100%;
  object-fit: contain;
}

/* ⚠ 高度必须**确定**（100%），不能写 auto：子级的 `max-height: 100%` 是相对
     父级高度算的，父级 auto 时那个百分比直接失效 —— 正文会长到几千像素被房间裁掉
     （实测 3671px），反而看不全。这里给满高 + align-items:center，
     两块墙各自按内容高度、在房间里垂直居中；太长的那块由 max-height 封顶、内部滚动。 */
  height: 100%;
  align-items: center;
}

.blog-detail.is-corner .bd-panel,
.blog-detail.is-corner .bd-right {
  height: auto;
  max-height: 100%;
}

/* ⚠ inner 才是滚动容器，而这堵墙的高度是"按内容"的（auto）——
   百分比上限对着 auto 父级会**直接失效**（基类那句 height:100% 也一起失效），
   结果就是 inner 长到内容那么高、被面板裁掉且滚不动（实测面板 896 / inner 3671）。
   所以这里给它一个**确定**的上限：视口高 − 面板的上下内边距（--bd-top + 96）＝
   这堵墙真正能用的高度。短正文还是按内容（不封顶就不会有留白感）。 */
.blog-detail.is-corner .bd-panel-inner {
  max-height: calc(100vh - var(--bd-top, 88px) - 96px);
}

/* ⚠ 墙角模式下**不做**"正文块收缩 + 居中"：那一堵墙的宽度是刻意定死的 53rem
   （= 正文版心 + 两侧各 56，见上），正文就该去吃满它。套上 .bd-info 那套之后，
   文字会缩回 --bd-measure(624)、墙却还是 53rem —— 墙里两侧空出一条，
   而且上面那段算式注释就全对不上了。 */
.blog-detail.is-corner .bd-info,
.blog-detail.is-corner .bd-out-inner {
  width: auto;
  max-width: none;
  margin-inline: 0;
}

/* 封面列不再占满高：高度由图片自己的比例定（图的宽度仍吃满这一列） */
.blog-detail.is-corner .bd-cover {
  height: auto;
  max-height: 100%;
}

/* 角度只由滑杆改：给一点阻尼，拖滑杆时两堵墙是"转过去"而不是跳过去 */
.blog-detail.is-corner .bd-panel,
.blog-detail.is-corner .bd-right {
  transition: transform 0.18s ease-out;
}

.blog-detail.is-corner .bd-panel {
  transform-origin: 100% 50%;
  transform: rotateY(calc((180deg - var(--corner-now)) / 2));
}

.blog-detail.is-corner .bd-right {
  transform-origin: 0% 50%;
  transform: rotateY(calc((180deg - var(--corner-now)) / -2));
}

/* ══ 封面视图 ══════════════════════════════════════════════════════════
   只留封面：放大到屏幕中间（高度占八成视口，宽度按图自身的比例），
   标题**错位**压在它的斜上方（不是正中）—— 标题偏左、封面略偏右下，
   再给封面一点倾角与投影，读起来就是"照片浮在标题前面"，立体感来自这个错位。
   ⚠ 倾角同样是父级 transform：这一模式下不做 FLIP（见 playEnter 里的判断）。 */
.blog-detail.is-coverview {
  display: block;
  background: var(--bg);
  overflow: hidden;
  perspective: 2000px;
}

.blog-detail.is-coverview .bd-right {
  position: absolute;
  inset: 0;
  width: auto;
  padding: 0;
  display: flex;
  align-items: center;
  justify-content: center;
}

/* 封面整体往右下让一点，和标题错开 */
.blog-detail.is-coverview .bd-cover {
  width: auto;
  height: auto;
  max-height: none;
  transform: translate(4%, 3%);
}

.blog-detail.is-coverview .bd-media {
  height: 82vh;
  width: auto;
  max-width: 78vw;
  max-height: none;
  /* 一点倾角 + 投影：照片"立"起来一点，和标题形成前后关系 */
  transform: rotateY(-7deg) rotateX(2.5deg);
  transform-origin: 50% 50%;
  box-shadow: 0 4rem 6rem color-mix(in srgb, var(--jb-shadow, #000) 45%, transparent);
  border-radius: 2px;
}

/* 标题层：只留标题，压在封面斜上方 */
.blog-detail.is-coverview .bd-panel {
  position: absolute;
  inset: auto;
  /* 位置由下面那两根滑杆驱动（见控件条） */
  left: var(--cv-title-x, 6vw);
  top: var(--cv-title-y, 15vh);
  z-index: 2;
  width: auto;
  height: auto;
  background: none;
  border: 0;
  pointer-events: none;
}

.blog-detail.is-coverview .bd-panel-inner {
  height: auto;
  max-height: none;
  padding: 0;
  overflow: visible;
}

/* 封面视图里这一层只剩标题，位置由滑杆给（left/top），所以同样不做收缩 + 居中 ——
   不然标题会被 --bd-measure 那 624px 卡一刀，和滑杆的定位搅在一起。 */
.blog-detail.is-coverview .bd-info,
.blog-detail.is-coverview .bd-out-inner {
  width: auto;
  max-width: none;
  margin-inline: 0;
}

/* 标题以外的正文/日期先收掉（这一模式只讲"标题 + 封面"） */
.blog-detail.is-coverview .bd-panel .blog-meta,
.blog-detail.is-coverview .bd-panel .blog-detail-content {
  display: none;
}

.blog-detail.is-coverview .blog-detail-title {
  font-family: var(--cv-font, 'Oswald', sans-serif);
  letter-spacing: var(--cv-font-spacing, 0.02em);
  text-transform: var(--cv-font-transform, uppercase);
  font-size: clamp(2.2rem, 4.6vw, 4.6rem);
  line-height: 1.05;
  max-width: 46vw;
}

/* 字形切换：三个小方钮，当前那个反白 */
.bd-fonts {
  display: inline-flex;
  gap: 0.35rem;
}

.bd-font {
  padding: 0.18rem 0.5rem;
  border: 1px solid var(--border);
  background: transparent;
  color: var(--text-secondary);
  font-size: 0.6rem;
  font-weight: 500;
  letter-spacing: 0.12em;
  cursor: pointer;
  transition: color 0.25s ease, border-color 0.25s ease, background 0.25s ease;
}

.bd-font:hover {
  color: var(--text-primary);
  border-color: var(--text-secondary);
}

.bd-font.is-on {
  background: var(--text-primary);
  border-color: var(--text-primary);
  color: var(--bg);
}

/* ── 墙角视图的控件：一条极简的滑杆 + 摊平 ────────────────────────────── */
/* 打字机光标是 position: fixed 的：墙角模式下父级带 transform，它会跑到奇怪的
   位置（实测在封面那一侧冒出一个小方块）。这一模式下直接不显示 —— 字还在照常敲。 */
.blog-detail.is-corner .tw-caret {
  display: none;
}

.bd-corner-ctl {
  position: fixed;
  left: 50%;
  bottom: 1.4rem;
  z-index: 5;
  display: inline-flex;
  align-items: center;
  gap: 0.9rem;
  padding: 0.5rem 0.9rem;
  /* 直角 + 一条 hairline：和站内其余 mono 小标签同一套语言 */
  border: 1px solid var(--border);
  background: color-mix(in srgb, var(--bg) 86%, transparent);
  backdrop-filter: blur(8px);
  transform: translateX(-50%);
  font-family: 'JetBrains Mono', ui-monospace, monospace;
  font-size: 0.62rem;
  font-weight: 500;
  letter-spacing: 0.16em;
  text-transform: uppercase;
  color: var(--text-secondary);
}

/* 标签里的空格不许折行："TEXT X" 被挤成两行就难看了（它们没有各自的样式，
   全靠从控件条继承，所以这条得单独写） */
.bd-corner-lbl,
.bd-corner-val {
  white-space: nowrap;
}

.bd-corner-range {
  width: 6.5rem;
  accent-color: var(--text-primary);
}

.bd-corner-range.is-room {
  width: 4.5rem;
}

.bd-corner-range.is-pitch {
  width: 3.5rem;
}

.bd-corner-range.is-shift {
  width: 4rem;
}

.bd-corner-range.is-cv {
  width: 5rem;
}

.bd-corner-ctl .bd-corner-lbl + .bd-corner-val {
  min-width: 2.9rem;
}

/* 窄屏：这一排会太长，让它能换行 */
@media (max-width: 900px) {
  .bd-corner-ctl {
    flex-wrap: wrap;
    justify-content: center;
    max-width: min(92vw, 30rem);
  }
}

.bd-corner-val {
  min-width: 2.6rem;
  text-align: right;
  color: var(--text-primary);
}

.bd-corner-flat {
  padding: 0;
  border: 0;
  background: none;
  color: var(--text-secondary);
  font: inherit;
  letter-spacing: inherit;
  text-transform: inherit;
  cursor: pointer;
}

.bd-corner-flat:hover {
  color: var(--text-primary);
}

/* 墙组：平铺模式下它就是原来的那个网格；墙角模式下它是被缩放/俯仰的那一层。
   ⚠ 左右这一道内收边距是**两种模式共用**的：正文与封面都从这里往里收，
   于是"内容距左边缘"和"内容距右边缘"天然相等（这是用户要的"左右持平"）。 */
.bd-room {
  position: relative;
  width: 100%;
  height: 100%;
  box-sizing: border-box;
  padding-inline: var(--bd-side, 3vw);
  display: grid;
  /* 左列 = **max(46rem, 一半)**：宽屏上"正文那一堵墙"就是屏幕左半边（分割线正落在
     中线），1440 及以下退回 46rem。
     ⚠ 从 `fit-content(46rem)` 改过来的（用户要求"正文在左侧区域里居中"）：
     原来那一列**跟着内容收缩** —— 短诗（硬换行）会把面板收到只有最长那一行宽、
     整块贴死在屏幕左缘，右边空一大片。（当初用 fit-content 是为了不让短内容背后
     空出一大片，但它只把空白甩到了面板右侧、把文字顶到屏幕最左边。）
     现在定宽 + 内容自己在列内居中，见 .bd-info。 */
  grid-template-columns: minmax(46rem, 1fr) minmax(0, 1fr);
  align-items: stretch;
}

/* ── 左：正文面板 ───────────────────────────────────────────────────── */
.bd-panel {
  position: relative;
  height: 100%;
  min-width: 0;
  overflow: hidden;
  background: var(--bg);
  border-right: 1px solid var(--border);
  /* ⚠ 初值就是透明：出场顺序是"卡先过去、字再落"，而 scheduleEnter 要等两帧才跑 ——
     不写在 CSS 里的话，那两帧里正文会按默认值先亮一下（实测到过，
     看起来就是"点下去正文比封面先出来"）。GSAP 在后面把它补到 1。 */
  opacity: 0;
}

/* ── 纸面质感：极淡的噪点 + 暗角，垫在正文下面当"纸" ─────────────────────
   两层分开写：噪点用 SVG feTurbulence（本文件内嵌、零请求），暗角用
   radial-gradient；都压在 .bd-panel-inner（z-index: 1）之下。 */
.bd-panel::before {
  content: '';
  position: absolute;
  inset: 0;
  z-index: 0;
  pointer-events: none;
  opacity: 0.05;
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='140' height='140'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='2' stitchTiles='stitch'/%3E%3CfeColorMatrix type='saturate' values='0'/%3E%3C/filter%3E%3Crect width='140' height='140' filter='url(%23n)' opacity='0.6'/%3E%3C/svg%3E");
  background-size: 140px 140px;
}

.bd-panel::after {
  content: '';
  position: absolute;
  inset: 0;
  z-index: 0;
  pointer-events: none;
  background: radial-gradient(ellipse 120% 90% at 50% 36%, transparent 52%, rgba(0, 0, 0, 0.3) 100%);
}

/* ── 页边竖排编号：像书的侧边小字，压在左侧呼吸位里 ─────────────────── */
.bd-margin {
  position: absolute;
  z-index: 1;
  left: 18px;
  top: calc(var(--bd-top) + 6px);
  writing-mode: vertical-rl;
  font-family: 'JetBrains Mono', ui-monospace, monospace;
  font-size: 9px;
  letter-spacing: 0.34em;
  text-transform: uppercase;
  color: var(--text-secondary);
  opacity: 0.5;
  pointer-events: none;
  user-select: none;
  white-space: nowrap;
}

.bd-panel-inner {
  position: relative;
  z-index: 1; /* 压在地纸面噪点（.bd-panel::after）之上，字才不会被噪点糊 */
  height: 100%;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: var(--bd-top) var(--bd-gutter) 96px;
  /* 滚动条藏掉：这一页是"整屏覆盖层"，右边的滚动条一露出来就破了整个版面 */
  scrollbar-width: none;
  -ms-overflow-style: none;
}

.bd-panel-inner::-webkit-scrollbar {
  display: none;
}

.bd-tag {
  font-family: 'JetBrains Mono', ui-monospace, monospace;
  font-size: 0.66rem;
  letter-spacing: 0.16em;
  text-transform: uppercase;
  color: var(--text-secondary);
}

/* 标题下的分类 / 标签：阅读器里常驻可见，不再藏在文末 */
.bd-category {
  padding-left: 14px;
  border-left: 1px solid var(--border);
}

/* 封面来源：和日期 / 阅读时长 / 分类同一行。说明可能很长，所以允许整行换行，
   文字用省略号收尾；有链接时整枚可点，箭头提示会开新标签页。 */
.bd-info .blog-meta {
  flex-wrap: wrap;
  row-gap: 12px;
}
.bd-cover-credit {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  max-width: 100%;
  padding-left: 14px;
  border-left: 1px solid var(--border);
  text-decoration: none;
  color: var(--text-secondary);
}
.bd-cover-credit__label { opacity: 0.55; }
.bd-cover-credit__text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.bd-cover-credit.is-link:hover { color: var(--text-primary); }
.bd-cover-credit.is-link:hover .bd-cover-credit__text {
  text-decoration: underline;
  text-underline-offset: 3px;
}
.blog-tags {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 8px 16px;
  justify-content: center;
}
.blog-tags--foot {
  margin-top: 24px;
  padding-top: 16px;
  border-top: 1px solid var(--border);
  justify-content: center;
}
.bd-info.is-book > .blog-tags--foot {
  flex-shrink: 0;
  margin-top: 10px;
  padding-top: 10px;
}
.blog-tags__label {
  font-family: 'Space Mono', ui-monospace, monospace;
  font-size: 9px;
  letter-spacing: 0.22em;
  text-transform: uppercase;
  color: var(--text-secondary);
  white-space: nowrap;
}
.blog-tags__list {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 6px;
}
.blog-tag {
  font-family: 'Space Mono', ui-monospace, monospace;
  font-size: 9px;
  letter-spacing: 0.16em;
  text-transform: uppercase;
  background: transparent;
  border: 1px solid var(--border);
  color: var(--text-secondary);
  padding: 4px 10px;
  cursor: pointer;
  border-radius: 0;
  transition: border-color 0.18s ease, color 0.18s ease, background-color 0.18s ease;
}
.blog-tag:hover,
.blog-tag:focus-visible {
  border-color: var(--text-primary);
  color: var(--bg);
  background: var(--text-primary);
  outline: none;
}

/* ── 标题：逐词揭幕 ─────────────────────────────────────────────────────
   每个词外面套一层 overflow: clip 的盒子，内层从下方滑上来。
   词间距用 gap 补回 inline-block 吃掉的空格。 */
/* 标题：普通一级标题。字是 startTyping() 逐个敲出来的，模板里不拆字。 */
.blog-detail-title {
  display: block;
  margin-top: 0;
}

/* ── 换篇时旧正文的替身 ─────────────────────────────────────────────── */
.bd-out {
  position: absolute;
  inset: 0;
  z-index: 3;
  overflow: hidden;
  pointer-events: none;
  padding: 0 var(--bd-gutter);
  background: var(--bg);
}

/* ⚠ 收敛 + 居中的那三条必须和 .bd-info 一模一样：这两段是**重叠 0.35s 的交叉淡**，
   差一个像素都会看到旧文字"横跳"一下再消失。 */
.bd-out-inner {
  padding-top: calc(var(--bd-top) + 26px); /* 和面板里正文起始位置对齐 */
  width: fit-content;
  max-width: var(--bd-measure);
  margin-inline: auto;
  will-change: transform;
}

/* ══ 打字机 ══════════════════════════════════════════════════════════════
   正文容器**从第一帧就是透明的**：打字要等面板亮到差不多才开始（TYPE_AT ≈ 0.78s），
   而"包字符"这件事也在 startTyping 里做 —— 不在这儿先藏起来的话，那 0.78 秒里
   整篇文字是原样完整显示着的，然后才突然变成逐字敲（用户看到的"先完整显示一秒"）。
   ⚠ 和 .bd-panel 一样是"初值"，之后由 GSAP 写行内 opacity 接管。 */
.bd-info {
  opacity: 0;
  /* ── 正文块在左列里水平居中 ────────────────────────────────────────────
     `width: fit-content` 是这里的关键：块按**自身最宽那一行**收缩，再靠 auto
     外边距在中线左右对称 —— 短诗（硬换行）因此不再贴屏幕左缘，而是左右留白相等；
     长散文的 max-content 远超版心，照旧停在 --bd-measure（一行都不会变长）。
     只写 `max-width` 而不收缩块宽的话，诗句仍然左对齐在块里、右侧一片空白，
     看起来一点没居中（试过）。 */
  width: fit-content;
  max-width: var(--bd-measure);
  margin-inline: auto;
}

/* 书页模式：标题/日期在上，书页吃掉剩下的高度；超高内容在纸内滚，不推整体版面 */
.bd-info.is-book {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  max-width: var(--bd-measure);
  margin-inline: auto;
}
.bd-info.is-book > .blog-meta,
.bd-info.is-book > .blog-detail-title { flex-shrink: 0; }

/* 书页模式是"读"的模式：标题收一档、日期靠近标题，把高度让给正文。
   窗口矮的时候这一点直接决定一页能不能完整放下（1280×720 差这 30px）。 */
/* 阅读模式整体居中（用户要求：不靠左）：
   日期/时长、标题、书页正文、文末标签都在中线上。 */
.bd-info.is-book > .blog-meta {
  margin-bottom: 16px;
  justify-content: center;
}
.bd-info.is-book > .blog-detail-title {
  font-size: clamp(1.5rem, 2.6vw, 2.35rem);
  line-height: 1.1;
  letter-spacing: 0.005em;
  margin-bottom: 18px;
  text-align: center;
}

/* 书页模式：纸要能翻出面板/滚动容器的边界，不能被裁成"框内翻"。
   z-index 让翻起来的纸压在右侧封面之上。 */
.bd-panel.is-book {
  overflow: visible;
  z-index: 20;
}
.bd-panel-inner.is-book { overflow: visible; }

/* 被"敲"出来的字符：版面一开始就是最终状态，只有可见性在变（见 startTyping）。

   ⚠ 这几条**必须走 :deep()**：正文是 v-html 出来的、字符 span 是 JS 现插的，
   两者都没有 Vue 的 scoped 属性 —— 写成普通的 `.tw-ch` / `> *.is-on`，
   scoped 编译器会给它们加上 `[data-v-xxx]`，于是整条规则匹配不到任何人：
   表现就是"块一直是 opacity: 0"（实测：正文从头到尾不出现，直到打完才被兜底放出来）。 */
:deep(.tw-ch) {
  opacity: 0;
}

:deep(.tw-ch.is-on) {
  opacity: 1;
}

/* ── 逐行浮现（现在的正文出场）：每行从雾里浮上来 ─────────────────────
   行 = 按 <br> 切出来的 block 级行块（见 wrapLineNodes）。必须是块级：
   ① transform / filter 才能作用；② 行盒会环绕首字下沉的浮动首字
   （inline-block 的内联原子盒会困住浮动、导致后续行不对齐）。 */
:deep(.tw-line) {
  display: block;
  opacity: 0;
  transform: translate3d(0, 0.4em, 0);
  filter: blur(6px);
  transition:
    opacity 0.75s ease,
    transform 0.9s cubic-bezier(0.22, 1, 0.36, 1),
    filter 0.9s ease;
}

:deep(.tw-line.is-on) {
  opacity: 1;
  transform: none;
  filter: none;
}

/* 正文里的块（段落、图文块）整块先藏着，敲到它才放出来 ——
   否则缝在正文里的图会抢在文字前面出现。 */
.bd-info.is-typing :deep(.blog-detail-content > *) {
  opacity: 0;
}

.bd-info.is-typing :deep(.blog-detail-content > *.is-on) {
  opacity: 1;
}

/* 光标：贴着刚敲出来的那个字。位置每帧由 moveCaret() 写（fixed + 视口坐标）。 */
.tw-caret {
  position: fixed;
  top: 0;
  left: 0;
  width: 2px;
  background: var(--text-primary);
  pointer-events: none;
  visibility: hidden;
  z-index: 5;
  animation: tw-blink 0.9s steps(1, end) infinite;
}

.tw-caret.is-on {
  visibility: visible;
}

@keyframes tw-blink {
  0%,
  49% {
    opacity: 1;
  }
  50%,
  100% {
    opacity: 0;
  }
}

/* ── 右：封面 ───────────────────────────────────────────────────────── */
/* 窄屏那套"封面背景 + 左边缘那一列小键"在宽屏根本不存在（宽屏走的是右列封面 +
   从列表那一格飞过来，封面本来就是完整显示的），所以这里先整体关掉，
   样式全在下面的窄屏块里。 */
.bd-scrim,
.bd-keys {
  display: none;
}

.bd-right {
  position: relative;
  min-width: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: var(--bd-top) 56px 56px;
}

.bd-closezone {
  position: absolute;
  inset: 0;
  cursor: pointer;
}

.bd-cover {
  position: relative;
  z-index: 1; /* 压在热区之上：封面本身不关闭 */
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: none; /* 点封面不该被热区吃掉，也不该穿透到列表 */
}

/* 媒体盒：宽度占满，高度由 aspect-ratio（= 图的比例）撑出来，两头都被 max-height
   兜住；图自身 object-fit: contain —— **宁可留白也不裁剪**，右侧展示的就是完整封面。 */
.bd-media {
  position: relative;
  width: 100%;
  aspect-ratio: var(--ratio, 4 / 5);
  max-height: 100%;
  overflow: hidden; /* 补间期间按起点那一格的尺寸裁切，读起来才是"同一张图在长大" */
  pointer-events: auto;
}

.bd-media__inner {
  position: absolute;
  inset: 0;
  /* 先透明：GSAP 接管之前它若按 CSS 的最终位置摆着，会先在终点闪一帧。
     注意这只是"接管的瞬间之前"的状态，不是渐显 —— 上一帧是 0、下一帧就是 1，
     中间没有补间（见 stageCover / playEnter 里的 gsap.set）。 */
  opacity: 0;
}

.bd-media__inner img {
  display: block;
  width: 100%;
  height: 100%;
  max-width: 100%;
  max-height: 100%;
  object-fit: contain;
}

/* 飞进/缩回的**途中**改成 cover：
   容器的比例是从"列表里那一格"（定宽定高的裁切框）渐变到"照片自己的比例"的，
   飞行途中若用 contain，会看到照片缩在框里两侧留一条白 —— 不丝滑。
   用 cover 则整段都是"照片在长"，而且收尾那一刻容器的比例正好等于图的比例，
   cover 与 contain 完全等价 —— 所以摘掉这个类是看不出来的一帧。
   （参考站也是这个路子：源和目标都是 media-fill。） */
.bd-media__inner.is-flipping img,
.bd-media__inner.is-measuring img {
  object-fit: cover;
}

/* 测量态：按终点尺寸钉住但完全透明（见 stageCover） */
.bd-media__inner.is-measuring {
  position: fixed;
  left: 0;
  top: 0;
  right: auto;
  bottom: auto;
  margin: 0;
  transform-origin: 0 0;
}

/* ══ 窄屏：正文压在**封面背景**上 ════════════════════════════════════════
   和宽屏那套"左正文 / 右封面 + 封面从列表飞过来"是两条独立的路：
   窄屏先给完整正文，封面铺成**固定不滚的整屏背景**，上面压一层固定强度的暗幕、
   正文切成浅色字（用户定的"固定压暗 + 浅色字"），左边缘那颗键只负责"背景开/关"。
   JS 那边按同一个断点走 isNarrow 分支（playEnter / close / stageCover）。
   ⚠ 这套是**替换**掉原来的"左侧抽屉 + 边缘把手（点/拖拉出来）"那一套的：
     凡是还写着 --cover-open / --cover-w / is-cover-open / is-cover-dragging 的地方
     都已经跟着删干净了，别只把某一条改回去 —— 那套的驱动量已经不存在了。 */
/* ── 桌面二等分：左 ECHOES 列表（50vw）/ 右详情正文（50vw）──────────────
   列表在路由切换后仍挂载在下面（App.vue 的 echoFamily），覆盖层整层透明、
   且**不吃左栏的指针事件** —— 左半边露出来的 ARCHIVE 可以直接交互（滚轮、
   点另一篇直接切过来）。墙角 / 封面视图 / 窄屏走它们自己的布局。 */
@media (min-width: 1025px) {
  /* 这一页的"纸"只属于右半区：外层整页透明、脱离文档流，
     左侧露出下面还挂着的 ECHOES 列表（见 App.vue 的 echoFamily）。 */
  .blog-detail-page.is-split {
    position: fixed;
    inset: 0;
    min-height: 0;
    background: transparent;
    pointer-events: none; /* 左栏的事件穿透给下面的 ECHOES 总览 */
  }

  .blog-detail:not(.is-corner):not(.is-coverview) {
    background: transparent;
    pointer-events: none;
  }

  /* 详情占右半区 50vw：正文面板铺满，不再有最右侧的梦境/封面列 */
  .blog-detail:not(.is-corner):not(.is-coverview) .bd-room {
    display: flex;
    flex-direction: row;
    width: 50vw;
    margin-left: auto;
    padding-inline: 0;
    background: var(--jb-bg, var(--bg));
    border: 0;
    box-shadow: none;
    pointer-events: auto;
  }

  .blog-detail:not(.is-corner):not(.is-coverview) .bd-right {
    display: none;
  }

  .blog-detail:not(.is-corner):not(.is-coverview) .bd-panel-inner {
    padding: var(--bd-top) 40px 96px;
  }

  .blog-detail:not(.is-corner):not(.is-coverview) .bd-panel {
    flex: 1 1 auto;
    min-width: 0;
    width: 100%;
    height: 100%;
    min-height: 0;
    background: var(--jb-bg, var(--bg));
    border-right: 0;
  }

  /* 换篇交叉淡的旧正文替身：底色与内边距和正文面板对齐 */
  .blog-detail:not(.is-corner):not(.is-coverview) .bd-out {
    padding: 0 40px;
    background: var(--jb-bg, var(--bg));
  }

  /* 纸面噪点 / 暗角关掉，左右就是同一块纯底色（--jb-bg） */
  .blog-detail:not(.is-corner):not(.is-coverview) .bd-panel::before,
  .blog-detail:not(.is-corner):not(.is-coverview) .bd-panel::after {
    display: none;
  }

  /* 书页阅读模式的"纸"也是正文背景：统一成同一块底色，纸边线去掉 */
  .blog-detail:not(.is-corner):not(.is-coverview) :deep(.bd-book__paper),
  .blog-detail:not(.is-corner):not(.is-coverview) :deep(.bd-book__under),
  .blog-detail:not(.is-corner):not(.is-coverview) :deep(.bd-book__leaf) {
    background: var(--jb-bg, var(--bg));
  }

  .blog-detail:not(.is-corner):not(.is-coverview) :deep(.bd-book__paper) {
    border-color: transparent;
  }
}

/* ── 花体模式（默认开）───────────────────────────────────────────────
   正文 / 日期(meta) / 标签 / 详情页脚全部用 Dancing Script。 */
.blog-detail.is-floral :deep(.blog-detail-content) {
  font-family: 'Dancing Script', var(--font-body);
  font-size: 1.4rem;
  line-height: 1.72;
}

/* 标题也在花体范围内（Oswald → Dancing Script）；封面视图 / 墙角视图除外
   （那两个模式标题有自己的字体切换/排版）。Dancing Script 字高较饱满，比 Pinyon 收一档。 */
.blog-detail.is-floral:not(.is-coverview):not(.is-corner) .blog-detail-title {
  font-family: 'Dancing Script', var(--font-body);
  font-size: clamp(2.3rem, 4.6vw, 4rem);
  font-weight: 400;
  line-height: 1.15;
  letter-spacing: 0.01em;
}

.blog-detail.is-floral:not(.is-coverview):not(.is-corner) .bd-info.is-book > .blog-detail-title {
  font-size: clamp(1.7rem, 2.9vw, 2.5rem);
  line-height: 1.15;
}

.blog-detail.is-floral .blog-meta .blog-date,
.blog-detail.is-floral .blog-meta .bd-tag,
.blog-detail.is-floral .blog-meta .bd-cover-credit {
  font-family: 'Dancing Script', var(--font-body);
  font-size: 0.95rem;
  letter-spacing: 0.03em;
}

.blog-detail.is-floral .blog-meta .bd-cover-credit__arrow {
  font-family: var(--font-body);
}

.blog-detail.is-floral .blog-tags__label,
.blog-detail.is-floral .blog-tag {
  font-family: 'Dancing Script', var(--font-body);
  font-size: 1.05rem;
  letter-spacing: 0.03em;
}

/* 详情页底部的 compact 页脚（AppFooter）也在花体范围内 */
.blog-detail.is-floral .bd-panel-inner :deep(.site-footer__wordmark),
.blog-detail.is-floral .bd-panel-inner :deep(.site-footer__slogan),
.blog-detail.is-floral .bd-panel-inner :deep(.site-footer__legal) {
  font-family: 'Dancing Script', var(--font-body);
  letter-spacing: 0.04em;
  text-transform: none;
}

.blog-detail.is-floral .bd-panel-inner :deep(.site-footer__wordmark) {
  font-size: 1.35rem;
}

.blog-detail.is-floral .bd-panel-inner :deep(.site-footer__slogan),
.blog-detail.is-floral .bd-panel-inner :deep(.site-footer__legal) {
  font-size: 0.95rem;
}

/* 统一花体：详情里其它零星的文字件（页边竖排编号、书页模式的页码与翻页键、
   正文里若有的小标题 / 引用）也一并换成 Dancing Script，不再夹杂 mono 字体。 */
.blog-detail.is-floral .bd-margin {
  font-family: 'Dancing Script', var(--font-body);
  font-size: 0.95rem;
  letter-spacing: 0.18em;
}

.blog-detail.is-floral :deep(.bd-book__stamp),
.blog-detail.is-floral :deep(.bd-book__btn) {
  font-family: 'Dancing Script', var(--font-body);
  letter-spacing: 0.06em;
}

.blog-detail.is-floral :deep(.bd-book__stamp) {
  font-size: 0.85rem;
  letter-spacing: 0.1em;
}

.blog-detail.is-floral :deep(.bd-book__btn) {
  font-size: 0.95rem;
}

.blog-detail.is-floral :deep(.blog-detail-content h2),
.blog-detail.is-floral :deep(.blog-detail-content blockquote) {
  font-family: 'Dancing Script', var(--font-body);
}

@media (max-width: 1024px) {
  .blog-detail {
    --bd-top: 0px;
    /* 背景照片上的压暗层强度。**固定值、不跟主题走** —— 因为这一档的字色也
       一起钉成浅色（见下）。要调"照片看得清 / 字看得清"的档位就改这一个数。 */
    --bd-photo-scrim: rgba(0, 0, 0, 0.55);
    display: block; /* 不再分"封面上 / 正文下"两行 */
    /* 这一页自己的底色：背景照片关掉（.is-bg-off）时露出来的就是它 */
    background: var(--bg);
  }

  /* ── 压在照片上读正文：字色**固定浅色**（不管主题）──────────────────────
     ⚠ 两条都得写：变量管的是显式写 var(--text-*) 的那些（日期、正文、引用线、
       打字光标），color 管的是**继承**来的那些 —— 标题自己没有 color 规则，
       直接继承 body，只改变量的话它在亮色主题下还是深色，压在照片上就是一团糊。 */
  .blog-detail:not(.is-bg-off) .bd-panel {
    --text-primary: #fff;
    --text-secondary: rgba(255, 255, 255, 0.76);
    color: var(--text-primary);
  }

  /* 正文这一层铺满整屏，而且**透明**：照片在它底下（关掉背景时露出的才是 --bg） */
  .bd-panel {
    position: absolute;
    inset: 0;
    z-index: 3;
    border-right: 0;
    background: transparent;
  }

  /* 顶部要让开站点 header（fixed，88px），底部要让开那条"空格键"Dock（68px）——
     正文是这一个滚动容器里的内容，Dock 直接压在它上面。
     左边额外让出 46px：左边缘那一列小键是 fixed、竖着居中，正文按 24px 排的话
     中间那几行会被它压住字头。46 = 键 28 + 18 的间隙。 */
  .bd-panel-inner {
    padding: 104px 24px 96px 46px;
  }

  /* 窄屏左缘是固定的小键列，放不下竖排编号 */
  .bd-margin {
    display: none;
  }

  .bd-out {
    /* 左内边距和上面 .bd-panel-inner 对齐，交叉淡的时候两段字才在同一条线上。
       底色必须透明：宽屏那份给的是 var(--bg)，压在照片上就是"整屏忽然黑一下"。 */
    padding: 0 24px 0 46px;
    background: transparent;
  }

  .bd-out-inner {
    padding-top: 130px; /* 和上面正文的起始位置对齐 */
  }

  /* 窄屏不吃"收缩 + 居中"那一套：这一档没有左右两列，正文就该吃满可用宽度
     （套上版心 624 会让散文/图片块在平板上反而变窄）。 */
  .bd-info,
  .bd-out-inner {
    width: auto;
    max-width: none;
    margin-inline: 0;
  }

  /* ── 封面 = 整屏背景（固定不滚）────────────────────────────────────────
     固定而不是随内容滚：长文滚到中段时照片还在后面；随滚的话"背景"只在开头
     那一屏看得到。object-fit: cover 铺满、裁掉多余部分（不再是"完整显示封面"）。
     关掉背景整层淡出（露出来的就是上面那个 --bg），而不是 display: none ——
     淡出读起来才是"背景关掉了"，硬切会闪一下。 */
  .bd-right {
    position: fixed;
    inset: 0;
    width: auto;
    z-index: 1;
    padding: 0;
    border: 0;
    background: #000; /* 图还没解码出来那几帧是黑的，不是站点底色 */
    box-shadow: none;
    transform: none;
    pointer-events: none; /* 背景只是背景：不参与点击（正文那一层在它上面） */
    transition: opacity 0.3s ease;
  }

  .blog-detail.is-bg-off .bd-right {
    opacity: 0;
  }

  /* 整屏都是背景，"点封面以外的空白返回列表"这个热区在窄屏没有意义 */
  .bd-closezone {
    display: none;
  }

  .bd-cover {
    width: 100%;
    height: 100%;
  }

  .bd-media {
    width: 100%;
    height: 100%;
    aspect-ratio: auto;
    max-height: none;
  }

  .bd-media__inner img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  /* 窄屏上封面是**可见**的（宽屏那套由 GSAP 逐帧写 opacity，初值是 0） */
  .bd-media__inner {
    opacity: 1;
  }

  /* ── 暗幕：照片之上、正文之下。固定强度、纯装饰（不吃点击）───────────── */
  .bd-scrim {
    display: block;
    position: fixed;
    inset: 0;
    z-index: 2;
    background: var(--bd-photo-scrim);
    opacity: 0;
    visibility: hidden;
    pointer-events: none;
    transition: opacity 0.3s ease, visibility 0.3s ease;
  }

  .bd-scrim.is-on {
    opacity: 1;
    visibility: visible;
  }

  /* ── 左边缘那一列小键（上：背景开/关；下：看完整封面）──────────────────
     整列竖着居中，定位挂在**容器**上、不挂在按钮上 —— 每颗各自 fixed 的话，
     加一颗就得重算一次 translateY。
     位置/宽度/毛玻璃沿用原来那颗抽屉把手（正文左侧留的 46px 就是给这一列让位的）。
     压在照片上时改成浅色 hairline + 深玻璃：亮色主题下用主题色的话，
     它会在照片上变成一条看不见的白线。 */
  .bd-keys {
    display: flex;
    flex-direction: column;
    gap: 8px;
    position: fixed;
    left: 0;
    top: 50%;
    z-index: 9;
    /* 默认隐藏：手指没碰到这片区域前不露出来 */
    opacity: 0;
    pointer-events: none;
    transform: translate(-10px, -50%);
    transition: opacity 0.3s ease, transform 0.3s ease;
  }

  .bd-keys.is-revealed {
    opacity: 1;
    pointer-events: auto;
    transform: translate(0, -50%);
  }

  /* 两颗键共用这一套外观（只有高度不同）；48px 高也是触摸下点得中的下限 */
  .bd-keys button {
    width: 28px;
    height: 48px;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 0;
    border: 1px solid var(--border);
    border-left: 0;
    border-radius: 0;
    background: color-mix(in srgb, var(--bg) 58%, transparent);
    backdrop-filter: blur(14px) saturate(1.1);
    color: var(--text-primary);
    cursor: pointer;
    -webkit-tap-highlight-color: transparent;
    transition: background 0.2s ease, border-color 0.2s ease, color 0.2s ease;
  }

  .blog-detail:not(.is-bg-off) .bd-keys button {
    color: #fff;
    border-color: rgba(255, 255, 255, 0.3);
    background: rgba(0, 0, 0, 0.3);
  }

  .bd-keys svg {
    width: 17px;
    height: 17px;
  }
}

.blog-detail--missing {
  position: relative;
  inset: auto;
  display: block;
  padding: 140px 64px;
  max-width: 900px;
  margin: 0 auto;
  background: var(--bg);
}

@media (prefers-reduced-motion: reduce) {
  /* 减少动态效果下不敲字（startTyping 里直接全放出来），光标也不该闪 */
  .tw-caret {
    animation: none;
  }
}

</style>
