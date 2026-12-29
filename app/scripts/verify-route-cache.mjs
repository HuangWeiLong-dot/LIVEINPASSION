import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compile, computed, createRenderer, h, nextTick } from 'vue';
import { createMemoryHistory, createRouter } from 'vue-router';

// 使用 App 实际的路由插槽，保留编译器为条件分支生成的 key。
const source = readFileSync(new URL('../src/App.vue', import.meta.url), 'utf8');
const template = source.match(/<router-view\b[\s\S]*?<\/router-view>/)[0];
const render = compile(template);

// 页面只输出文本，内存渲染器即可执行 Vue 的缓存、移除和重新激活流程。
const renderer = createRenderer({
  createElement: () => ({}),
  createText: text => ({ text }),
  createComment: () => ({}),
  insert(node, parent) { parent.child = node; node.parent = parent; },
  remove(node) { node.parent.child = null; },
  parentNode: node => node.parent,
  nextSibling: () => null,
});
const mounts = [];
function page(name) {
  return { setup() {
    mounts.push(name);
    return () => h('span', null, [name]);
  } };
}
const photos = page('photos');
const router = createRouter({
  history: createMemoryHistory(),
  routes: [
    { path: '/', component: page('home') },
    { path: '/life', component: page('life') },
    { path: '/photography/:album?', component: photos },
    { path: '/echoes', component: page('echoes') },
  ],
});
const echoFamily = computed(() => router.currentRoute.value.path === '/echoes');
const root = {};
const app = renderer.createApp({ setup: () => ({ echoFamily }), render });
app.use(router);
const errors = [];
app.config.errorHandler = error => errors.push(error);
await router.push('/');
app.mount(root);
for (const [path, expected] of [
  ['/life', 'life'], ['/', 'home'], ['/photography', 'photos'],
  ['/photography/one', 'photos'], ['/echoes', undefined], ['/life', 'life'],
]) {
  await router.push(path);
  await nextTick();
  if (errors.length) throw errors[0];
  assert.equal(root.child.child?.text, expected, path);
}
assert.deepEqual(mounts, ['home', 'life', 'photos']);
app.unmount();
