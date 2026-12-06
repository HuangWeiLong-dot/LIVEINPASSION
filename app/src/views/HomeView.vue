<script setup>
// 首页：3D 程序化软木板线索板。
// 内容全部来自本站：中央主人格、四张副人格海报 = 四个 Echoes 分类、
// 每人格 3 篇 echo 印相 = 12 条线索。
import ClueBoard3D from '../components/ClueBoard3D.vue';
</script>

<template>
  <main class="page active">
    <!-- 页面标题：可见字标在 3D 板面上，这里给搜索与读屏一份真实 H1 -->
    <h1 class="sr-only">LIVEINPASSION — Huang Wei Long · Photography, Stories &amp; Friends</h1>
    <ClueBoard3D />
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
