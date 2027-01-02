// 品牌遮罩：只管**首屏进入**了。
//
// 时序（用户定的）：
//   1. 首屏：LIVEINPASSION 正常显示（实心字），下面一个 ENTER
//   2. 点 Enter：字**从屏幕中间滑到上方**
//   3. 再**从上方滑回屏幕正中** —— 冲上去再落回来，同时淡成背景字的浓度
//   4. 主体和 4 个人格照常播它们自己的动画（这套不动）
//   5. 遮罩撤掉，字交接给 Hero 里那层位置、浓度都一致的背景字（也在正中）
//   6. 其余 UI（头部 / 悬浮按钮 / 播放器）最后逐个浮出来
//
// 之前那套"溶解成离子再重组"整个去掉了 —— 用户不要了。开场就是那一行字在动，
// 没有粒子。通用转场挪去了 composables/usePageTransition.js，主题切换也走它 ——
// 于是全站只有一套转场，不再有第二份实现。
import { ref } from 'vue';
import { useTheme } from './useTheme.js';
import { preloadSiteImages } from './useSitePreload.js';
import { runPageTransition, beginInitialPageReveal, revealInitialPage } from './usePageTransition.js';
import { pickBrandQuestion } from '../data/brandQuestions.js';


const visible = ref(true);    // 首屏默认就盖着
const phase = ref('idle');    // 'idle' | 'lift' | 'drop' | 'leave'
const showEnter = ref(false); // 站点就绪之后才让点
const entered = ref(false);   // Hero 的内容开始它的入场（也用来放开 Hero 的动画）
const wordmarkOn = ref(false);// Hero 底部那层背景字接手
const uiReady = ref(false);   // 最后浮出来的那批 UI（头部、页脚、播放器等）
const bg = ref('dark');       // 首屏遮罩的底色

// 首屏那个小小的"LIVE IN PASSION / NOT LIVE IN PASSION"选择：
// 前者点 ENTER 时预载**全站图片**（进度条画在首屏字上），后者不预载。
// 默认 NOT：几百张图的全量下载不该强加给每个第一次来的访客；选过一次 LIVE
// 会记在 localStorage，之后一直保留。
// v2：默认 LIVE；LIVE 下再分 QUICK（首屏优先，默认）/ FULL（全站）。
const PRELOAD_KEY = 'lip:first-screen-preload-v2';
const PRELOAD_SCOPE_KEY = 'lip:first-screen-preload-mode-v2';
const preloadOn = ref(true);
const preloadScope = ref('quick');
try {
  if (localStorage.getItem(PRELOAD_KEY) === 'none') preloadOn.value = false;
  if (localStorage.getItem(PRELOAD_SCOPE_KEY) === 'full') preloadScope.value = 'full';
} catch { /* 隐私模式：默认 LIVE + QUICK */ }

// ── 首次访问 vs 刷新 ─────────────────────────────────────────────────────
// 第一次进站：LIVEINPASSION + ENTER（现在的首屏）。
// 之后每次刷新：不再要 ENTER，随机显示一个大写问题，走同一套字的上浮/回落
// 动画后自动进站 —— 相当于把首屏变成一个会随机提问的过场。
const VISITED_KEY = 'lip:visited';
// 同名 cookie 作为兜底：某些浏览器/设置会在强刷（Ctrl+Shift+R）时清掉
// localStorage 那一档，但 cookie 还在。两者任一为 1 都算"来过"。
const VISITED_COOKIE = 'lip_visited';

function readVisited() {
  try {
    if (localStorage.getItem(VISITED_KEY) === '1') return true;
  } catch { /* ignore */ }
  try {
    return document.cookie.split('; ').some((c) => c.startsWith(`${VISITED_COOKIE}=1`));
  } catch {
    return false;
  }
}

function markVisited() {
  try {
    localStorage.setItem(VISITED_KEY, '1');
  } catch { /* ignore */ }
  try {
    document.cookie = `${VISITED_COOKIE}=1; Max-Age=31536000; Path=/; SameSite=Lax`;
  } catch { /* ignore */ }
}

// A local design-review link can replay the first-visit gate without deleting preferences.
const wasVisited = readVisited() && !(import.meta.env.DEV && new URLSearchParams(location.search).get('intro') === '1');
const refreshMode = ref(wasVisited);

/** 首屏那行大字：首次是 LIVEINPASSION；刷新是一个随机问题 */
const wordmarkText = ref(wasVisited ? pickBrandQuestion() : 'LIVEINPASSION');

function setPreload(on) {
  preloadOn.value = Boolean(on);
  try {
    localStorage.setItem(PRELOAD_KEY, preloadOn.value ? 'live' : 'none');
  } catch { /* ignore */ }
}

function setPreloadScope(scope) {
  preloadScope.value = scope === 'full' ? 'full' : 'quick';
  try {
    localStorage.setItem(PRELOAD_SCOPE_KEY, preloadScope.value);
  } catch { /* ignore */ }
}


export function useBrandOverlay() {
  /** 应用挂载完、可以进入时调用 */
  function markReady() {
    showEnter.value = true;
  }

  /** 首屏的 Enter */
  async function enter(routeName,beforeReveal) {
    if (phase.value !== 'idle' || !showEnter.value) return;
    bg.value = 'dark';

    // 首次进站完成之后，之后刷新都走"随机问题"的自动过场
    if (!refreshMode.value) markVisited();

    // 选了 LIVE IN PASSION：先把全站图片拉下来，进度条画在首屏那行字上。
    // 这一步**挡在入场动画之前** —— 用户要的就是"下完再进"，避免浏览时逐张卡。
    // 刷新过场是自动的、没有用户选择，不再预载（缓存通常也已经有了）。
    // 强制刷新绕过缓存时，靠 worker 自己加大并发把拼贴拉起来（见 grid.worker.js）。
    if (!refreshMode.value && preloadOn.value) {
      phase.value = 'loading';
      try {
        await preloadSiteImages(preloadScope.value);
      } catch {
        /* 预载失败也照常进站 */
      }
    }

    // The destination is mounted behind a black veil before the old entry
    // screen is removed. Its actual wordmark/element is already at its final
    // coordinates when the aperture opens.
    if(typeof beforeReveal==='function'){phase.value='closing';await beforeReveal();}
    if(!refreshMode.value && routeName==='home')wordmarkText.value=pickBrandQuestion();
    const id=beginInitialPageReveal(routeName);
    phase.value='reveal';
    entered.value=true;
    wordmarkOn.value=true;
    uiReady.value=true;
    document.body.classList.add('ui-ready');
    visible.value=false;
    await revealInitialPage(id,routeName);
    phase.value='idle';
    document.body.classList.remove('no-scroll');
  }

  /**
   * 主题切换。走通用转场（画面放大模糊冲过去 → 换主题 → 从放大态缩回），
   * 所以用户永远看不到颜色硬切。
   */
  async function switchTheme() {
    const { isDark, toggle } = useTheme();
    // 还没进首屏、首屏动画没播完、或者遮罩还盖着：普通切，别把用户卡在动画里
    if (!entered.value || phase.value !== 'idle' || visible.value) {
      toggle();
      return;
    }
    // 目标主题交给覆盖层 —— 它得用**新**底色把屏幕盖满，绽开时才接得上
    if (/^\/(?:threshold|home)?\/?$/.test(location.pathname)) { toggle(); return; }
    await runPageTransition(() => toggle());
  }

  return {
    visible, phase, showEnter, entered, wordmarkOn, uiReady, bg,
    refreshMode, wordmarkText,
    preloadOn, setPreload, preloadScope, setPreloadScope,
    markReady, enter, switchTheme,
  };
}
