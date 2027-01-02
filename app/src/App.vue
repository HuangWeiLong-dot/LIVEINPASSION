<script setup>
// 全局外壳。这里的每个组件对应旧版"所有页面之外"的那部分 DOM：
// 头部、加载遮罩、灯箱、音乐播放器、主题按钮、作者区。
//
// 两个关键点：
//  1. <keep-alive> —— 旧版所有页面的 DOM 常驻、只切 .active，所以首页随机布局、
//     好友随机头像、ME 相册的月份缓存、"只创建一次"的三个 iframe 才能保持稳定。
//     不用 keep-alive 这些行为都会变。
//  2. 视图不按 fullPath 做 key —— 需要在同一个实例里切换内容的页面，
//     由视图内部自己 watch 路由参数。
import AppHeader from './components/AppHeader.vue';
import ContextNavigation from './components/ContextNavigation.vue';
import BrandOverlay from './components/BrandOverlay.vue';
import PageTransitionOverlay from './components/PageTransitionOverlay.vue';
import MusicPlayer from './components/MusicPlayer.vue';
import Lightbox from './components/Lightbox.vue';
import BlockCursor from './components/BlockCursor.vue';
import RouteProgress from './components/RouteProgress.vue';
import CoverFlight from './components/CoverFlight.vue';
import AppFooter from './components/AppFooter.vue';
import BlogsView from './views/BlogsView.vue';
import BlogDetailView from './views/BlogDetailView.vue';
import { useBrandOverlay } from './composables/useBrandOverlay.js';
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import {
  getCoverFlightMode,
  getCoverFlightSlug,
  hideCoverFlight,
  isCoverFlightActive,
} from './composables/useCoverFlight.js';

// 品牌遮罩揭开之后：主体和四个人格先出来（它们在 Hero 里），
// 头部／播放器／左下角那座 Ava 塔这批晚一步 —— 先把注意力留给画面。
const {
  uiReady,
  refreshMode: brandRefresh,
  showEnter: brandReady,
  switchTheme,
  // 首屏那个 ENTER 也要吃键盘（见下面的 onKeydown）：
  // 按钮本身不自动聚焦，只靠它自己的 @click / @keyup.enter 的话，
  // 进来第一屏按 Enter 是没有任何反应的。
  visible: brandVisible,
  phase: brandPhase,
  enter: brandEnter,
} = useBrandOverlay();

// ── X 键：把页面上所有图标/按钮收起来 ────────────────────────────────────
// 截图、或者单纯想安静看画面时用。再按一次恢复。
// 用 html 上的一个类而不是逐组件透传：那些控件分散在 shell 和各个页面里
//（头部、播放器、作者区、首页那个背景开关），一条全局规则最省事。
// 哪些元素算"图标/按钮"写在 styles/main.css 里（.is-chrome-hidden 那段）。
const chromeHidden = ref(false);
// Keep the first-visit typography isolated from asynchronous 3D scene setup.
const pageCanMount=computed(()=>brandRefresh.value||brandReady.value||uiReady.value);

// 页脚是固定底部的"抽屉"，必须在页面内容之后全局挂一份：
// 页面的 .page 背景盖住它，滚到页尾才从占位里露出来。
// BLOGS 列表页现在也允许纵向滚到页尾（横向轨道滚到头之后继续下滑），
// 所以同样挂这一份；文章详情仍是全屏阅读布局，用它自己的 compact 版。
const route = useRoute();
const desktopQuery=typeof window!=='undefined'?window.matchMedia('(min-width: 769px) and (not (pointer: coarse))'):null;
const desktopContext=ref(desktopQuery?.matches||false);
function onDesktopChange(event){desktopContext.value=event.matches;}
onMounted(()=>desktopQuery?.addEventListener('change',onDesktopChange));
onBeforeUnmount(()=>desktopQuery?.removeEventListener('change',onDesktopChange));
// ME 页是一个独立的整屏滚动体验，固定页脚会和它的 sticky 舞台/滚动行程打架，
// 所以那一页不挂全局页脚。
// ORGANIZATION 现在是 ME 的子页，它不滚动（一屏一页），页脚那块"文档末尾占位"
// 会凭空把文档撑高、让滚轮有东西可滚，翻页手势就废了 —— 这一页也不挂。
// HOME 是整屏线索板（fix: 117.1），页脚抽屉会压住板面下缘，也不挂。
const showGlobalFooter = computed(
  () => !['home', 'echo-detail', 'me', 'me-gallery', 'life', 'marginalia', 'not-found'].includes(route.name)
);

// ECHOES 家族（列表 + 详情）单独渲染：详情打开时**列表保持挂载、不卸载**，
// 垫在左半边继续可见（右侧浮起详情诗笺，见 BlogDetailView 的桌面分栏样式）。
// 之前走 router-view 时 keep-alive 会把列表整个摘出文档 —— 那就没有
// "左列表 / 右详情"的分开感了。两边各用一层 keep-alive，离开家族再回来状态仍在。
const echoFamily = computed(
  () => route.name === 'echoes' || route.name === 'echo-detail'
);

// 同一批键盘快捷键都走这一个入口：
//   X —— 收起页面上所有图标/按钮（头部和 LOGO 底下那批控件在内，见 main.css 那张名单）
//   Z —— 切换主题。X 把控件藏起来之后，这是唯一的切法，所以两个键是一对。
//       走的是和按钮完全同一条路径（switchTheme，屏幕被品牌遮罩盖住之后才换色），
//       不是另写一套。
//   Enter —— 首屏那个 ENTER 按钮。走的就是按钮点下去的那条路径（useBrandOverlay
//       的 enter），不是另写一套时序。只在遮罩还盖着、且停在 idle 时接 ——
//       进站之后 Enter 要留给页面里正常的元素（链接、按钮）。
function onKeydown(event) {
  // 组合键别抢（Cmd/Ctrl+X 是剪切），输入框里打字也别抢
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  const t = event.target;
  if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
  const k = event.key.toLowerCase();

  // 首屏：Enter = 点 ENTER。整个遮罩盖着期间（含开场动画那几秒）都把 Enter
  // 扣下来，只有停在 idle 时才真的进去 —— 底下那些链接是看不见但**仍可聚焦**的，
  // 不拦住的话 Tab 到某个链接再按 Enter 会一边开场一边跳页。
  // preventDefault 顺带把按钮在聚焦态下的合成 click 也吃掉（我们这里已经自己
  // 调了 enter()，不 preventDefault 就是同一次按键走两遍，靠 enter() 内部
  // phase 的守卫兜住而已）。
  if (k === 'enter' && brandVisible.value) {
    if(event.target?.closest?.('.brand__actions'))return;
    event.preventDefault();
    if (brandPhase.value === 'idle') {
      if(brandRefresh.value)brandEnter(route.name);
      else if(brandReady.value)document.querySelector('.brand__enter')?.click();
    }
    return;
  }

  if (k === 'x') {
    chromeHidden.value = !chromeHidden.value;
  } else if (k === 'z') {
    switchTheme();
  }
}

watch(chromeHidden, (v) => {
  document.documentElement.classList.toggle('is-chrome-hidden', v);
});

// 飞行层只属于 PHOTOGRAPHY 这一对路由。中途从别处离开（点导航、浏览器前进/后退）
// 时立刻收掉，别让它浮在下一个页面上。
// 按**这一次飞行的模式 + slug**判断：
//   · enter：只允许它跨到同一个人的相册路由；
//   · exit ：只允许它跨回 /photography。
// 其它任何路由变化都是打断，直接收掉。
watch(
  () => route.fullPath,
  () => {
    if (!isCoverFlightActive()) return;
    const mode = getCoverFlightMode();
    const slug = getCoverFlightSlug();
    // PHOTOGRAPHY：slug 形如 `<person>::<photoIndex>`，只允许跨到同一个人的详情
    if (mode === 'enter'
      && route.name === 'photography-person'
      && String(slug).startsWith(`${route.params.person}::`)) return;
    if (mode === 'exit' && route.name === 'photography') return;
    hideCoverFlight();
  }
);

onMounted(() => document.addEventListener('keydown', onKeydown));
onBeforeUnmount(() => document.removeEventListener('keydown', onKeydown));
</script>

<template>
  <!-- 这一层只负责那群固定定位的悬浮件的淡入，包一层是为了不碰它们各自的 transition -->
  <div class="shell" :class="{ 'is-ready': uiReady }">
    <AppHeader v-if="!desktopContext" />
    <ContextNavigation v-else />
    <MusicPlayer />
  </div>

  <!-- 首屏进入用的品牌遮罩（旧的 AppLoader 已被它取代） -->
  <BrandOverlay />

  <!-- 顶部加载进度：点导航即开始预取目标页首屏图片（见 composables/useRouteProgress.js）。
       自己 Teleport 到 body、z-index 压过转场板子，主题色跟着 --text-primary 走。 -->
  <RouteProgress />

  <!-- 摄影 / 灯箱会飞的封面。整站唯一一份。 -->
  <CoverFlight />

  <!-- ECHOES 家族：列表的 WebGL 画布常驻（不销毁 engine）—— 详情打开后引擎进入
       single 模式，左半边飞入 hero 大图、右半边由 BlogDetailView 排文字；返回时
       同一张 hero 再飞回原位，保留原来的布局与人格筛选状态。 -->
  <template v-if="pageCanMount && echoFamily">
    <keep-alive>
      <BlogsView />
    </keep-alive>
    <keep-alive>
      <BlogDetailView v-if="route.name === 'echo-detail'" />
    </keep-alive>
  </template>

  <!-- 其它路由照旧走 router-view。⚠ 这一层 keep-alive 必须**一直挂着**：
       ECHOES 期间用 null 占位，让其它页面按组件类型缓存。
       这里用 v-if 会给所有页面生成同一个分支 key，导致缓存冲突。 -->
  <router-view v-if="pageCanMount" v-slot="{ Component }">
    <keep-alive>
      <component :is="echoFamily ? null : Component" />
    </keep-alive>
  </router-view>

  <!-- 全局页脚：固定在底部，被页面内容盖住，滚到页尾才露出 -->
  <AppFooter v-if="pageCanMount && showGlobalFooter" />

  <Lightbox />
  <BlockCursor />

  <!-- 通用转场：一块板子从随机一侧划进来 + 正中那行板块名。
       它必须挂在**这里**（body 直下、z-index 9 万）：要盖住整站所有的悬浮件
       （头部、灯箱、播放器、品牌遮罩），同时也得落在**没有 transform 的祖先**下 ——
       被 transform 的祖先会把 position: fixed 的包含块换成它自己。
       时序在 composables/usePageTransition.js，动效由组件自己用 GSAP 演
       （见 components/PageTransitionOverlay.vue，不再走 View Transitions）。 -->
  <PageTransitionOverlay />
</template>

<style scoped>
/* 头部（连同右上角的汉堡）在品牌遮罩揭开之后浮出来。
   注意只用 opacity：它们都是固定定位的悬浮件，给这一层加 transform/filter
   会造出新的包含块，它们会跑位。 */
.shell > #header {
  opacity: 0;
  transition: opacity 0.6s ease;
}

.shell.is-ready > #header {
  opacity: 1;
}

/* ── "封面飞行途中，站点固定件一并隐去" ──────────────────────────────────
   ⚠⚠ 为什么必须写在这里、而且必须带上 `.is-ready`：
   这个意图原本写在 BlogDetailView 里（`html.bd-taking-cover header, …`），**从来没生效过** ——
   那条是 (0,1,2)，而上面那条是 (1,3,0)（scoped 的属性选择器白送一个类级，
   靠 `header` 这个标签名赢不回来）。表现是：点卡片之后 logo 与 HOME/BLOGS/STATS
   一直亮着，浮在纯黑背景上方飞完整个入场（逐帧实测，header 透明度全程 1）。
   而 `:global(html.bd-taking-cover) .shell > #header` 这种写法也不行 ——
   Vue 的编译器会把 `:global()` 后面那一串整段丢掉，只剩赤裸的 `html.bd-taking-cover`，
   看着对、实际上是死规则（实测）。所以：类由 useCoverHandoff 的 setCoverCurtain
   同时挂到 <html> 和 .shell 上，这里用本地的 `.shell` 拿到 scoped 属性、
   再叠一个 `.is-ready` 把权重抬到 (1,4,0)，稳稳压过上面那条。

   时长跟 BlogsView 的 TAKEOVER_MS 对齐（都是 0.24s）—— 路由会在那一拍结束时换页、
   列表随之被摘出文档，淡出必须在那之前演完；不写这条的话它会沿用上面的 0.6s，
   飞到一半才淡干净。 */
.shell.is-ready.bd-taking-cover > #header {
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.24s ease;
}
</style>
