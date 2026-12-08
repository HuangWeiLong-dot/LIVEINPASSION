<script setup>
// REVERIE：短篇随笔 / 诗文 / 思想的碎片集合。
// 一块碎片就是一段正文，网格平铺：每排几块，长短参差，像一页页摊开的稿纸。
// 内容来自 CMS 快照 content/fragments.json（构建期由 fetch-content.mjs 拉取）。
import { computed, onMounted, ref } from 'vue';
import { reverieFragments } from '../data/fragments.js';

const fragments = computed(() => reverieFragments);
const ready = ref(false);
onMounted(() => { ready.value = true; });

function padIndex(i) {
  return String(fragments.value.length - i).padStart(2, '0');
}
</script>

<template>
  <main class="page active">
    <section class="reverie">
      <header class="reverie__head">
        <p class="reverie__eyebrow">REVERIE</p>
      </header>

      <div v-if="!fragments.length" class="reverie__empty">
        <span>Nothing gathered here yet.</span>
      </div>

      <div v-else class="reverie__grid" :class="{ 'is-ready': ready }">
        <article
          v-for="(f, i) in fragments"
          :key="f.id"
          class="reverie__tile"
          :style="{ '--i': i }"
        >
          <div class="reverie__meta">
            <span class="reverie__index">{{ padIndex(i) }}</span>
            <span v-if="f.date" class="reverie__date">{{ f.date }}</span>
          </div>
          <h2 v-if="f.title" class="reverie__piece-title">{{ f.title }}</h2>
          <div class="reverie__body" v-html="f.body"></div>
        </article>
      </div>
    </section>
  </main>
</template>

<style scoped>
.reverie {
  --reverie-serif: Georgia, 'Iowan Old Style', 'Times New Roman', serif;
  max-width: 1200px;
  margin: 0 auto;
  padding: clamp(88px, 12vh, 140px) clamp(20px, 5vw, 56px) 120px;
}

.reverie__eyebrow {
  margin: 0;
  font-family: 'Oswald', sans-serif;
  font-size: 0.72rem;
  font-weight: 500;
  letter-spacing: 0.42em;
  text-transform: uppercase;
  color: var(--text-secondary);
}

/* 平铺网格：每排按可用宽度自动铺几块，短块不拉伸，参差如摊开的稿纸。 */
.reverie__grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(300px, 1fr));
  gap: clamp(28px, 4vw, 56px);
  align-items: start;
  margin-top: clamp(48px, 8vh, 88px);
}

.reverie__tile {
  opacity: 0;
  transform: translateY(18px);
  transition: opacity 0.6s ease, transform 0.6s cubic-bezier(0.19, 1, 0.22, 1);
  transition-delay: calc(var(--i) * 60ms);
}
.reverie__grid.is-ready .reverie__tile {
  opacity: 1;
  transform: none;
}

.reverie__meta {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  padding-bottom: 12px;
  margin-bottom: 18px;
  border-bottom: 1px solid var(--border);
}

.reverie__index {
  font-family: 'JetBrains Mono', ui-monospace, monospace;
  font-size: 0.6rem;
  letter-spacing: 0.14em;
  color: var(--text-secondary);
}

.reverie__date {
  font-family: 'JetBrains Mono', ui-monospace, monospace;
  font-size: 0.56rem;
  letter-spacing: 0.06em;
  color: var(--text-secondary);
  opacity: 0.75;
}

.reverie__piece-title {
  margin: 0 0 0.6em;
  font-family: var(--reverie-serif);
  font-weight: 600;
  font-size: 1.18rem;
  line-height: 1.25;
  color: var(--text-primary);
}

/* 正文两端对齐，呼应参考稿的排版。 */
.reverie__body {
  font-family: var(--reverie-serif);
  font-size: 0.98rem;
  line-height: 1.72;
  color: var(--text-primary);
  text-align: justify;
  hyphens: auto;
}
.reverie__body :deep(p) {
  margin: 0 0 1em;
  text-align: justify;
}
.reverie__body :deep(p:last-child) {
  margin-bottom: 0;
}
.reverie__body :deep(em),
.reverie__body :deep(i) {
  font-style: italic;
}
.reverie__body :deep(blockquote) {
  margin: 0 0 1em;
  padding-left: 1em;
  border-left: 2px solid var(--border);
  color: var(--text-secondary);
  font-style: italic;
}

.reverie__empty {
  margin-top: clamp(48px, 8vh, 88px);
  font-family: var(--reverie-serif);
  font-size: 1.05rem;
  font-style: italic;
  color: var(--text-secondary);
}

@media (max-width: 640px) {
  .reverie__grid {
    grid-template-columns: 1fr;
  }
}
</style>
