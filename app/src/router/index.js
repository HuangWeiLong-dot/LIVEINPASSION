import { createRouter, createWebHistory } from 'vue-router';
import { blogBySlug } from '../data/blogPosts.js';
import { lazyPage, clearRouteRecoveryQuery } from './routeModules.js';

// 路由表。左侧是旧版靠 navigateTo() 切换的"页面"，右侧是新的真实 URL。
// 旧版 14 个 <main class="page"> 里的 friends-page（死页）、friend-videos-page（不可达）
// 按迁移决定删除；5 个 blog-detail-N 合并成一个带 slug 参数的视图。
//
// 视图全部静态 import：站点体积很小，静态打包可让点击导航瞬时完成，
// 不再像懒加载那样首次点击要等待 chunk 下载。
import HomeView from '../views/HomeView.vue';
import BlogsView from '../views/BlogsView.vue';
import BlogDetailView from '../views/BlogDetailView.vue';
const MeView = lazyPage(() => import('../views/MeView.vue'));
const MeGalleryView = lazyPage(() => import('../views/MeGalleryView.vue'));
const GalleryView = lazyPage(() => import('../views/GalleryView.vue'));
const PhotographyView = lazyPage(() => import('../views/PhotographyView.vue'));
const PhotographyUndevelopedView = lazyPage(() => import('../views/PhotographyUndevelopedView.vue'));
const ReverieView = lazyPage(() => import('../views/ReverieView.vue'));
const LifeView = lazyPage(() => import('../views/LifeView.vue'));
const LifeArchiveView = lazyPage(() => import('../views/LifeArchiveView.vue'));
import NotFoundView from '../views/NotFoundView.vue';
const MarginaliaView = lazyPage(() => import('../views/MarginaliaView.vue'));

// Route names remain stable application identifiers; public paths now use
// the site's editorial vocabulary. Every former path redirects by name.
const legacy=(path,name)=>({path,redirect:to=>({name,params:to.params,query:to.query,hash:to.hash})});
const routes = [
  { path: '/threshold', name: 'home', component: HomeView },
  { path: '/echoes', name: 'echoes', component: BlogsView },
  { path: '/echoes/:slug', name: 'echo-detail', component: BlogDetailView },
  { path: '/reverie', name: 'reverie', component: ReverieView },
  { path: '/individuation', name: 'me', component: MeView },
  { path: '/individuation/likeness', name: 'me-gallery', component: MeGalleryView },
  { path: '/afterimage/gallery', name: 'gallery', component: GalleryView },
  { path: '/afterimage', name: 'photography', component: PhotographyView },
  { path: '/afterimage/undeveloped', name: 'photography-undeveloped', component: PhotographyUndevelopedView },
  { path: '/afterimage/undeveloped/:person/:photo?', name: 'photography-undeveloped-person', component: PhotographyUndevelopedView },
  { path: '/afterimage/:person/:photo?', name: 'photography-person', component: PhotographyView },
  { path: '/continuum', name: 'life', component: LifeView },
  { path: '/marginalia', name: 'marginalia', component: MarginaliaView },
  { path: '/continuum/archive/:kind', name: 'life-archive', component: LifeArchiveView },
  legacy('/', 'home'),
  legacy('/blogs', 'echoes'),legacy('/blogs/:slug','echo-detail'),
  legacy('/me','me'),legacy('/me/gallery','me-gallery'),legacy('/likeness','me-gallery'),
  legacy('/gallery','gallery'),
  legacy('/photography','photography'),
  legacy('/photography/undeveloped','photography-undeveloped'),
  legacy('/photography/undeveloped/:person/:photo?','photography-undeveloped-person'),
  legacy('/photography/archive','photography'),legacy('/photography/archive/:person','photography-person'),
  legacy('/photography/:person/:photo?','photography-person'),
  legacy('/life','life'),legacy('/life/archive/:kind','life-archive'),
  legacy('/me/organization','me'),legacy('/organization','me'),
  { path: '/stats', redirect: to=>({name:'life',query:{...to.query,view:'stats'},hash:to.hash}) },
  { path: '/:pathMatch(.*)*', name: 'not-found', component: NotFoundView },
];

clearRouteRecoveryQuery();
const router = createRouter({
  history: createWebHistory(),
  routes,
  // 路由切换时立刻回到顶部（instant），避免 html 的 scroll-behavior: smooth
  // 让页面切换带着一段平滑上滑，造成"点击后没有立即跳转"的迟滞感。
  // 页内锚点链接不受影响，仍然平滑滚动。
  scrollBehavior() {
    return { top: 0, behavior: 'instant' };
  },
});

// Keep the requested URL while resolving missing articles to the same
// actual not-found route as an unknown page, before mounting the Echoes engine.
router.beforeEach(to => {
  if (to.name === 'echo-detail' && !Object.hasOwn(blogBySlug, String(to.params.slug))) {
    return {
      name: 'not-found',
      params: { pathMatch: ['echoes', String(to.params.slug)] },
      query: to.query,
      hash: to.hash,
    };
  }
  return true;
});

export default router;
