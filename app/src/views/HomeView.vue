<script setup>
// 首页：侦探线索图板入口（update: 116 重构，update: 117 改为主人格线索板）。
// 中央主人格用红绳连着四张副人格卡（各代表一个 Echoes 分类、钉着该分类的
// echoes 链接）。HeroConcept 球体和 HomeShowcase（Curated 展示）从首页撤下
// （组件文件仍在，没有再被引用）。
// 页脚是全局的（App.vue），主页不挂：线索板是整屏暗房体验，页脚抽屉会压住
// 板面下缘（fix: 117.1 从主页撤下）。
import ClueBoard from '../components/ClueBoard.vue';
</script>

<template>
  <main class="page active">
    <!-- 页面标题：可见字标在主人格卡上（aria-hidden 装饰），这里给搜索与读屏一份真实 H1 -->
    <h1 class="sr-only">LIVEINPASSION — Huang Wei Long · Photography, Stories &amp; Friends</h1>
    <ClueBoard />
  </main>
</template>

<style scoped>
.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: -1px;
  padding: 0;
  overflow: hidden;
  clip: rect(0 0 0 0);
  clip-path: inset(50%);
  white-space: nowrap;
  border: 0;
}
</style>
