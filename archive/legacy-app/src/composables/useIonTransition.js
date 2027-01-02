// 通用转场：整个画面化成离子 → 向中间聚拢 →（屏幕被完全盖住的那一刻切画面）
// → 再从汇聚点绽开成新画面。
//
// 挂在两处，共用同一个覆盖层（components/IonTransition.vue）：
//   1. 每次路由切换 —— installIonTransition(router) 在路由守卫里分两段 await
//   2. 主题切换 —— runIonTransition(() => toggle())，换主题发生在 t=1 那一刻
// "通用"是字面意思：全站只有这一套转场，主题切换只是它的一种用法（被换掉的东西不同）。
//
// 为什么不真去把画面光栅化成粒子：DOM 取不到像素（要引 html2canvas 之类，
// 还会被 CDN 的跨域图片卡住 —— canvas 一被污染，getImageData 就抛）。好在整站
// 本来就是黑白的，单色粒子场的观感一致。
//
// 唯一不走离子的是首页概念入口 → 博客详情那条：它有自己的一套共享元素过渡
// （封面从列表位形变到详情页顶部），走 navigateWithViewTransition()，
// 那边会置一次 skipNextIon() 让守卫跳过。
import { computed, nextTick, ref } from 'vue';

// 覆盖层的底色必须**逐字对上** main.css 里的 --bg：
// 聚拢到 t=1 时屏幕被它盖满，绽开时又直接露出同色的页面，两段才接得上；
// 差一点点（比如用 #000 而不是 #1a1a1a）在切换那一帧就能看见闪。
const BG = { dark: 'var(--site-dark-bg)', light: '#fafafa' };
// 粒子取盖色的反色 —— 深底上用白粒子，浅底上用近黑
const INK = { dark: 255, light: 17 };

export const IMPLODE_MS = 420; // 画面化开 → 聚成一团
export const EXPLODE_MS = 460; // 从汇聚点绽开成新画面

const active = ref(false); // 覆盖层是否在场
const t = ref(0); // 0 = 正常画面，1 = 完全聚拢 / 屏幕被盖满
const coverTheme = ref('light'); // 覆盖层的色调（主题切换时是**目标**主题）

let raf = 0;
let busy = false; // 有一次转场正在跑
let skipOnce = false; // 下一次路由切换跳过离子（共享元素过渡自己会演）

/** 系统"减少动态效果"下整段转场不做，只保留切换本身 */
export function prefersReducedMotion() {
  return typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** 当前主题：单一事实来源是 <html> 上的 class（和 useTheme 一致） */
function currentTheme() {
  return typeof document !== 'undefined' && document.documentElement.classList.contains('dark')
    ? 'dark'
    : 'light';
}

/** 等两帧：保证新视图已经真的画上屏幕，再开始绽开 */
function nextPaint() {
  return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
}

/** 把 t 推到 target（t 是响应式的，覆盖层 watch 它重画） */
function animateTo(target, duration) {
  return new Promise((resolve) => {
    const from = t.value;
    if (from === target) {
      resolve();
      return;
    }
    if (raf) cancelAnimationFrame(raf);
    const start = performance.now();
    const step = (now) => {
      const p = Math.min(1, (now - start) / duration);
      t.value = from + (target - from) * p;
      if (p < 1) {
        raf = requestAnimationFrame(step);
      } else {
        raf = 0;
        t.value = target;
        resolve();
      }
    };
    raf = requestAnimationFrame(step);
  });
}

/** 盖色浓度：故意比 t 慢一拍 —— 先让粒子把画面碎掉，底色最后才补满 */
const cover = computed(() => Math.pow(t.value, 1.4));

/**
 * 画面化开、向中间聚拢。resolve 时屏幕已被盖满，可以安全地切画面。
 * @param {{ theme?: 'dark' | 'light' }} [options] 覆盖层色调，默认当前主题
 */
export async function implode(options = {}) {
  coverTheme.value = options.theme ?? currentTheme();
  active.value = true;
  await animateTo(1, IMPLODE_MS);
}

/** 从汇聚点绽开成新画面。resolve 时覆盖层已经撤掉。 */
export async function explode() {
  await animateTo(0, EXPLODE_MS);
  active.value = false;
}

/**
 * 完整跑一遍：聚拢 → 切画面 → 绽开。主题切换走这里。
 *
 * @param {() => void | Promise<void>} swap 屏幕被盖满那一刻执行的切换动作
 * @param {{ theme?: 'dark' | 'light' }} [options]
 */
export async function runIonTransition(swap, options = {}) {
  // 减少动效、或已经有一次在跑：别把用户卡在动画上，直接切
  if (prefersReducedMotion() || busy) {
    await swap();
    return;
  }
  busy = true;
  try {
    await implode(options);
    await swap();
    await nextTick();
    await nextPaint();
    await explode();
  } finally {
    busy = false;
  }
}

/** 让紧接着的那一次路由切换跳过离子 */
export function skipNextIon() {
  skipOnce = true;
}

/**
 * 挂到 router 上：每次路由切换都演一遍。
 *
 * 拆成两段的原因：要"切画面"的就是导航本身。beforeEach 里 await 聚拢 ——
 * 导航被挡住不会推进，旧页面停在原地被盖住；afterEach 里等新视图画上屏幕再绽开。
 */
export function installIonTransition(router) {
  router.beforeEach(async (to, from) => {
    // 首屏那次导航没有 from（START_LOCATION）—— 那一段由品牌遮罩负责
    if (!from.name) return true;
    // 跳过标记必须在其它 early-return **之前**消耗，否则会漏到下一次导航
    if (skipOnce) {
      skipOnce = false;
      return true;
    }
    // 点同一个链接（含重复点当前页）：没有画面切换，别演
    if (to.fullPath === from.fullPath) return true;
    if (prefersReducedMotion()) return true;
    // 上一次还没跑完（用户连点）：不再叠一层。这里直接放行，
    // afterEach 看到 busy 仍是 true，会由它负责收尾绽开。
    if (busy) return true;
    busy = true;
    await implode();
    return true;
  });

  router.afterEach(async () => {
    if (!busy) return;
    await nextTick();
    await nextPaint();
    await explode();
    busy = false;
  });
}

export function useIonTransition() {
  return { active, t, cover, coverTheme, ink: INK, bg: BG };
}
