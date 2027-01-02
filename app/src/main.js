import { createApp } from 'vue';
import App from './App.vue';
import router from './router/index.js';
import { installRouteModuleRecovery, RouteModuleError } from './router/routeModules.js';
import RouteLoadFailure from './components/RouteLoadFailure.vue';
import { installTracker } from './composables/useTracker.js';
import { installSeo } from './composables/useSeo.js';
import { installPageTransition } from './composables/usePageTransition.js';
import { installRouteProgress } from './composables/useRouteProgress.js';
import { installCoverFlight } from './composables/useCoverFlight.js';
// 字体自托管（@fontsource，随包输出同源 woff2）：不再依赖 Google Fonts。
// 无痕窗口 / 无 Google 网络时也能拿到设计字体，而不是退回系统默认字体。
import '@fontsource/oswald/latin-400.css';
import '@fontsource/oswald/latin-500.css';
import '@fontsource/oswald/latin-600.css';
import '@fontsource/oswald/latin-700.css';
import '@fontsource/poppins/latin-300.css';
import '@fontsource/poppins/latin-400.css';
import '@fontsource/poppins/latin-500.css';
import '@fontsource/poppins/latin-600.css';
import '@fontsource/poppins/latin-700.css';
import '@fontsource/jetbrains-mono/latin-400.css';
import '@fontsource/jetbrains-mono/latin-500.css';
// ECHOES 花体的连笔手写体（Dancing Script：字高饱满、可读性更强的花体，400/700）
import '@fontsource/dancing-script/latin-400.css';
import '@fontsource/dancing-script/latin-700.css';
import './styles/main.css';
import './styles/view-transition.css';
import './styles/window-wall.css';

const app = createApp(App);
installRouteModuleRecovery(router);
app.use(router);
installTracker(router);
// SEO：路由切换时写入 title / description / canonical / OG / JSON-LD
installSeo(router);
// 飞行层：导航确认前的第一道守卫 —— 非预期的跳转（浏览器后退、点导航）当场
// 收掉飞行层，别让它在转场板子上一直挂着。必须排在转场守卫之前。
installCoverFlight(router);
// 顶部加载进度：点导航后立刻开始预取目标页首屏图片。
// ⚠ 必须在 installPageTransition 之前注册 —— 守卫按注册顺序执行，
// 排在转场后面的话要等板子那 ~700ms 走完才开始下载，预取就白做了。
installRouteProgress(router);
// 通用转场：每次路由切换都"画面放大冲过去 → 再从放大态缩回"
installPageTransition(router);

// 等首次路由解析完再挂载，否则首帧会先渲染一次"无匹配路由"的空白
try {
  await router.isReady();
  app.mount('#app');
} catch (error) {
  if (!(error instanceof RouteModuleError)) throw error;
  createApp(RouteLoadFailure).mount('#app');
}
