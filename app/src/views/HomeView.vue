<script setup>
// 首页：侦探线索图板入口（update: 116 重构）。
// 各版块做成档案纸片钉在软木板上，点击进对应页面；HeroConcept 球体方案
// 从首页撤下（组件文件仍在，没有再被引用）。
// 页脚是全局的（App.vue），不在这里挂：它固定在底部，被首页内容盖住，
// 滚到页尾才露出来。
import ClueBoard from '../components/ClueBoard.vue';
import HomeShowcase from '../components/HomeShowcase.vue';
</script>

<template>
  <main class="page active">
    <!-- 页面标题：可见字标在身份卡上（aria-hidden 装饰），这里给搜索与读屏一份真实 H1 -->
    <h1 class="sr-only">LIVEINPASSION — Huang Wei Long · Photography, Stories &amp; Friends</h1>
    <ClueBoard />

    <!-- 右侧悬浮展示（LATEST ECHO / LATEST PHOTO / SELECTED）。
         固定在视口右侧，不参与 Hero 的布局；手机上收成底部横条。 -->
    <HomeShowcase />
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
