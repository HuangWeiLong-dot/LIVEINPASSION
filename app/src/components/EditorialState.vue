<script setup>
import { onActivated, onBeforeUnmount, onDeactivated, onMounted, ref } from 'vue';
import { registerPageAnchor } from '../composables/usePageTransition.js';

const props = defineProps({
  routeName: { type: String, required: true },
  label: { type: String, required: true },
});
const heading = ref(null);
let release;
function attachAnchor() {
  if (release) return;
  release = registerPageAnchor(props.routeName, () => {
    const el = heading.value;
    if (!el?.isConnected) return null;
    const text = document.createRange();
    text.selectNodeContents(el);
    const { x, y, width, height } = text.getBoundingClientRect();
    if (width <= 1 || height <= 1) return null;
    // Text ink can extend outside the CSS line box. Give the real glyph
    // range a breathing margin so neither ascenders nor descenders clip.
    const pad = Math.max(4, Math.min(12, parseFloat(getComputedStyle(el).fontSize) * .1));
    const left = Math.max(0, x - pad);
    const top = Math.max(0, y - pad);
    const right = Math.min(innerWidth, x + width + pad);
    const bottom = Math.min(innerHeight, y + height + pad);
    return { x: left, y: top, width: right - left, height: bottom - top,
      kind: props.routeName + '-heading' };
  });
}
function detachAnchor() {
  release?.();
  release = undefined;
}
onMounted(attachAnchor);
onActivated(attachAnchor);
onDeactivated(detachAnchor);
onBeforeUnmount(detachAnchor);
</script>

<template>
  <main class="editorial-state" :data-state-page="routeName">
    <section class="editorial-state__composition" :aria-labelledby="`${routeName}-heading`">
      <p class="editorial-state__label">{{ label }}</p>
      <h1 :id="`${routeName}-heading`" ref="heading" class="editorial-state__heading"><slot /></h1>
      <div v-if="$slots.action" class="editorial-state__action"><slot name="action" /></div>
    </section>
  </main>
</template>

<style scoped>
.editorial-state {
  min-height: 100vh;
  min-height: 100svh;
  display: grid;
  place-items: center;
  padding: 80px 24px;
  background: var(--bg);
  color: var(--text-primary);
  text-align: center;
}
/* The site-wide section rule hides overflow-x, which also clips text ink
   in the block direction. This composition must never mask its own glyphs. */
.editorial-state__composition {
  width: min(860px, 100%);
  max-width: 100%;
  overflow: visible;
}
.editorial-state__label {
  margin: 0 0 clamp(16px, 3vh, 28px);
  font: 400 10px/1.4 'JetBrains Mono', monospace;
  letter-spacing: .17em;
  color: color-mix(in srgb, var(--text-primary) 54%, transparent);
}
.editorial-state__heading {
  margin: 0;
  font: 400 clamp(28px, 5.8vw, 84px)/1.13 'Poppins', sans-serif;
  letter-spacing: -.062em;
  max-width: 100%;
  overflow: visible;
  overflow-wrap: normal;
  word-break: normal;
  text-wrap: balance;
}
.editorial-state__action { margin-top: clamp(30px, 7vh, 62px); }
.editorial-state__action :slotted(a) {
  display: inline-block;
  color: var(--text-primary);
  text-decoration: none;
  font: 400 11px/1.4 'JetBrains Mono', monospace;
  letter-spacing: .08em;
  padding: 8px 0;
  border-bottom: 1px solid currentColor;
  transition: opacity .2s;
}
.editorial-state__action :slotted(a:hover) { opacity: .55; }
.editorial-state__action :slotted(a:focus-visible) { outline: 1px solid currentColor; outline-offset: 5px; }
@media (prefers-reduced-motion: reduce) {
  .editorial-state__action :slotted(a) { transition: none; }
}
</style>
