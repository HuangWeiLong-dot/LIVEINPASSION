// CoverFlight：整段"列表 → 详情 → 列表"里**唯一**那张会飞的封面。
//
// 为什么不再用两个页面各自的 <img> 交接：
//   · 列表那格和详情右列是两棵 DOM，交接只能靠 sessionStorage 里的一个旧矩形；
//     退出时也拿不到"现在的卡片在哪"，切篇 / 改窗口 / 无限轨道复位都会落偏；
//   · 路由换页那一帧是两个元素在换手，比例、object-fit、hover 缩放都可能变，
//     看起来就是一下"跳"。
//
// 现在：图片和飞行过程都归 App 层这一块 fixed 元素所有（Teleport 到 body，
// 没有 transform 祖先）。两个页面只负责：
//   · 列表：点下去时把封面交给它，并在返回时量出**当前**目标格的矩形；
//   · 详情：挂上来后量出右列的终点矩形，飞完再把图交还给详情自己的封面。
//
// 一次飞行的生命周期：
//   beginCoverFlight() → 可选 liftCoverFlightTo()（列表淡出的那 240ms 里先轻微起势，
//   避免"点下去先愣一下"）→ animateCoverFlightTo(dest, { onComplete })
//   → 调用方在同一帧 hideCoverFlight() 并显示自己的封面。
import { gsap } from 'gsap';
import { reactive } from 'vue';

/** 仅供调试 / 视图读取；动画本身直接操作 DOM，不走响应式 */
export const coverFlightState = reactive({
  active: false,
  mode: '',   // 'enter' | 'exit'
  slug: '',
});

let hostEl = null;
let imgEl = null;
let timeline = null;
let meta = {};
let safetyTimer = 0;

/** CoverFlight.vue 挂载时注册自己的两个节点 */
export function registerCoverFlight(host, img) {
  hostEl = host;
  imgEl = img;
}

export function isCoverFlightActive() {
  return coverFlightState.active;
}

export function getCoverFlightSlug() {
  return coverFlightState.slug;
}

export function getCoverFlightMode() {
  return coverFlightState.mode;
}

/** 飞行层的实际 DOM 节点（详情页的溶解补间直接演在它身上） */
export function getCoverFlightEl() {
  return hostEl;
}

/**
 * 接管：杀掉内部的起势/飞向补间，把元素交还给调用方自己排时间线
 * （ECHOES 入场的"浮到中央 → 化梦境 → 飞入详情"三幕动画）。
 */
export function takeCoverFlightOver() {
  timeline?.kill();
  timeline = null;
  // ⚠ 清掉 beginCoverFlight 里那条 2.5s 兜底隐藏：三幕入场（浮到中央 → 化梦境 →
  // 飞入详情）总时长超过 2.5s，不撤这条定时器的话飞机会在第三幕中途被硬收掉，
  // 看起来就是"封面突然直接出现在详情位置"。生命周期由接管方（落点交接 / 关闭）负责。
  clearTimeout(safetyTimer);
  safetyTimer = 0;
  return hostEl;
}

/**
 * 改这一次飞行的方向 / 归属（不重启动画）。
 * 入场飞到一半按 Esc 时，close() 会直接接管仍在飞的同一张图 —— 必须把 mode
 * 从 enter 改成 exit，否则导航守则会把它当成"被打断的入场"当场收掉，
 * 返回那一趟就没了。
 */
export function setCoverFlightMode(mode, slug = '') {
  if (!coverFlightState.active) return;
  if (mode) coverFlightState.mode = mode;
  if (slug) coverFlightState.slug = slug;
}

/** 当前飞行矩形的快照（被打断时用来接着飞） */
export function getCoverFlightRect() {
  return readRect();
}

export async function decodeCoverFlight() {
  const img = imgEl;
  if (!img?.decode) return { width: 0, height: 0 };
  await img.decode().catch(() => {});
  return { width: img.naturalWidth || 0, height: img.naturalHeight || 0 };
}

export function getCoverFlightMeta() {
  return { ...meta };
}

function readRect() {
  if (!hostEl) return null;
  const r = hostEl.getBoundingClientRect();
  return { left: r.left, top: r.top, width: r.width, height: r.height };
}

function applyRect(r) {
  hostEl.style.width = `${r.width}px`;
  hostEl.style.height = `${r.height}px`;
  // 用 GSAP 自己的 transform 缓存初始化起点，避免上一次飞行的 x/y 被带到下一次。
  gsap.set(hostEl, { x: r.left, y: r.top, force3D: true });
}

/**
 * 接管封面。
 *
 * @param {object} opts
 * @param {string} opts.src       封面图 URL（列表和详情用的是同一张压缩图）
 * @param {string} opts.slug      文章 slug
 * @param {'enter'|'exit'} opts.mode
 * @param {{left:number,top:number,width:number,height:number}} opts.rect 起始矩形
 * @param {number} [opts.naturalWidth]  源图的自然宽（详情用它先把媒体盒比例定下来）
 * @param {number} [opts.naturalHeight]
 * @param {string|null} [opts.stageBg]  列表页底色（详情第一帧顶着它，避免整屏亮/暗一档）
 * @param {Element|null} [opts.sourceEl] 被点的那一格（返回时用它现量落点）
 * @param {string} [opts.sourceSlug]    那一格对应的 slug
 * @param {boolean} [opts.dissolve]     入场时带"边缘雾化溶解"（ECHOES 详情专用）
 * @returns {boolean} 接管是否成功
 */
export function beginCoverFlight({
  src,
  slug,
  mode = 'enter',
  rect: startRect,
  naturalWidth = 0,
  naturalHeight = 0,
  stageBg = null,
  sourceEl = null,
  sourceSlug = '',
  dissolve = false,
} = {}) {
  if (!hostEl || !imgEl || !startRect || !startRect.width || !startRect.height) return false;

  timeline?.kill();
  timeline = null;
  clearTimeout(safetyTimer);
  meta = {
    src,
    naturalWidth,
    naturalHeight,
    stageBg,
    sourceEl,
    sourceSlug: sourceSlug || slug || '',
  };
  coverFlightState.active = true;
  coverFlightState.mode = mode;
  coverFlightState.slug = slug || '';

  if (imgEl.getAttribute('src') !== src) imgEl.src = src;
  imgEl.style.transform = 'none';
  imgEl.style.transformOrigin = '50% 50%';
  imgEl.style.opacity = '';
  const flightMirrorCanvas = hostEl.querySelector?.('.cover-flight__mirror');
  if (flightMirrorCanvas) flightMirrorCanvas.style.opacity = '0';

  hostEl.style.display = 'block';
  hostEl.style.visibility = 'visible';
  hostEl.style.opacity = '1';
  // 雾化溶解：只有发起方显式要求时挂类 —— 灯箱 / 摄影那几路飞行保持原样。
  // --fly-clear 是羽化半径（mask 的实心区边缘），起点给 155% = 完全清晰。
  hostEl.classList.toggle('is-dissolve', Boolean(dissolve));
  hostEl.classList.remove('is-dream');
  hostEl.style.setProperty('--fly-clear', '155%');
  hostEl.style.setProperty('--fly-radius', '0%');
  // 显式给 blur(0px) 起点：从 'none' 补间到 blur 字符串会跳而不是渐变。
  hostEl.style.filter = dissolve ? 'blur(0px)' : 'none';
  applyRect(startRect);

  // 兜底：任何一步没接上（路由失败、页面被强切）也不让图永远浮在页面上
  safetyTimer = setTimeout(() => {
    if (coverFlightState.active) hideCoverFlight();
  }, 2500);

  return true;
}

/**
 * 起势：列表淡出 / 详情退场面板淡出的那一小段时间里先轻微缩放，避免"愣住"。
 * 之后的 animateCoverFlightTo 会从当前矩形接着走，不会跳。
 */
export function liftCoverFlightTo(targetRect, { duration = 0.24, ease = 'power1.out' } = {}) {
  if (!coverFlightState.active || !hostEl || !targetRect) return;
  timeline?.kill();
  timeline = gsap.to(hostEl, {
    x: targetRect.left,
    y: targetRect.top,
    width: targetRect.width,
    height: targetRect.height,
    duration,
    ease,
    force3D: true,
    overwrite: true,
  });
}

/**
 * 飞向终点。
 * @param {{left:number,top:number,width:number,height:number}} targetRect
 * @param {{duration?:number, ease?:string, onComplete?:Function}} [opts]
 */
export function animateCoverFlightTo(targetRect, { duration = 0.8, ease = 'power2.inOut', opacity = 1, onComplete = null } = {}) {
  if (!coverFlightState.active || !hostEl || !targetRect) {
    onComplete?.();
    return;
  }
  timeline?.kill();
  timeline = gsap.to(hostEl, {
    x: targetRect.left,
    y: targetRect.top,
    width: targetRect.width,
    height: targetRect.height,
    // 归档里的非当前篇是 0.38 的预览：封面往那儿落的时候要跟着一起暗下来，
    // 否则落地那一帧会从全亮突然变暗。
    opacity,
    duration,
    ease,
    force3D: true,
    overwrite: true,
    onComplete: () => {
      timeline = null;
      onComplete?.();
    },
  });
}

/**
 * 挂到 router 上：在**导航确认之前**就判断这一次飞行还该不该继续。
 *
 * ⚠ 不能只靠组件里的 route watcher：转场守卫会把导航推迟 ~1.4s，等 route
 *   更新时飞行层已经压在转场板子上面一整段了（浏览器后退 / 点导航时看起来
 *   就是"飞行层死掉了"）。beforeEach 在守卫链最前面同步执行，能当场收掉。
 */
export function installCoverFlight(router) {
  router.beforeEach((to) => {
    if (!coverFlightState.active) return true;
    const mode = coverFlightState.mode;
    const slug = coverFlightState.slug;
    // 入场只允许跨到同一篇的详情；退场只允许跨回列表
    if (mode === 'enter'
      && to.name === 'echo-detail'
      && String(to.params?.slug || '') === slug) return true;
    // PHOTOGRAPHY：slug 形如 `<person>::<photoIndex>`，入场允许跨到同一个人的相册
    if (mode === 'enter'
      && to.name === 'photography-person'
      && String(slug || '').startsWith(`${to.params?.person}::`)) return true;
    // 用 route name 而不是 path：GitHub Pages 上是 /echoes/（带尾斜杠）。
    if (mode === 'exit' && (to.name === 'echoes' || to.name === 'photography')) return true;
    hideCoverFlight();
    return true;
  });
}

/**
 * 交接：参考站 cb().handOver() —— 飞行层 280ms 线性淡出，底下的页面同帧交还。
 * 调用方要在调这个之前一帧把自己的图亮出来（mask 解除）。
 */
export function handOverCoverFlight(durationMs = 280, onComplete = null) {
  if (!hostEl || !coverFlightState.active) {
    onComplete?.();
    return;
  }
  timeline?.kill();
  timeline = gsap.to(hostEl, {
    opacity: 0,
    duration: Math.max(durationMs, 1) / 1000,
    ease: 'none',
    overwrite: true,
    onComplete: () => { timeline = null; hideCoverFlight(); onComplete?.(); },
  });
}

/** 立刻收掉飞行层（不作动画；落地那一帧由调用方先显示自己的封面） */
export function hideCoverFlight() {
  clearTimeout(safetyTimer);
  safetyTimer = 0;
  timeline?.kill();
  timeline = null;
  coverFlightState.active = false;
  coverFlightState.mode = '';
  coverFlightState.slug = '';
  if (hostEl) {
    hostEl.style.display = 'none';
    hostEl.style.opacity = '0';
    hostEl.classList.remove('is-dissolve', 'is-dream');
    hostEl.style.removeProperty('--fly-clear');
    hostEl.style.removeProperty('--fly-radius');
    hostEl.style.filter = '';
    gsap.set(hostEl, { clearProps: 'transform' });
    hostEl.style.transform = 'none';
  }
  if (imgEl) {
    imgEl.style.transform = 'none';
    imgEl.style.opacity = '';
  }
  const flightMirrorCanvas = hostEl?.querySelector?.('.cover-flight__mirror');
  if (flightMirrorCanvas) flightMirrorCanvas.style.opacity = '0';
  meta = {};
}
