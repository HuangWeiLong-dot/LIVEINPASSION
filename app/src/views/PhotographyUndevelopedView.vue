<script setup>
// 隐藏暗房：展示 CMS 里被「收起」的照片（photos.visible = 0）。
// 入口只藏在导航幕布：悬停 PHOTO 约 1.5s，字标显影填满后原地滚成 UNDEVELOPED。
// 进入后跑的就是 PhotographyView 本体——同一个无限拼贴、同一套拖动/滚轮/镜头/
// 点图进详情，只把整面加一层模糊；包裹层只负责确认与出口。
import { computed, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import PhotographyView from './PhotographyView.vue';

const CMS_BASE = import.meta.env.VITE_CMS_BASE || 'https://cms.liveinpassion.me';
const router = useRouter();

const albums = ref([]);
const loading = ref(true);
const error = ref('');
const confirmed = ref(false);
const step = ref(0);

const QUESTIONS = [
  {
    q: 'You are absolutely sure you want to see the frames that never left the darkroom?',
    yes: 'I am sure',
    no: 'Forget it',
  },
  {
    q: 'The fixer is still wet. It might sting a little.',
    yes: 'Keep going',
    no: 'Not worth it',
  },
  {
    q: 'If your mom walks in right now, what is your excuse?',
    yes: 'I am studying',
    no: 'Shut it down',
  },
  {
    q: 'Last call. Do you really, really, really want to see this?',
    yes: 'Really',
    no: 'Nope',
  },
];

const current = computed(() => QUESTIONS[Math.min(step.value, QUESTIONS.length - 1)]);
const stepLabel = computed(() => `${String(step.value + 1).padStart(2, '0')} / ${String(QUESTIONS.length).padStart(2, '0')}`);
const showGate = computed(() => !confirmed.value && !loading.value && !error.value && albums.value.length > 0);

function accept() {
  if (step.value < QUESTIONS.length - 1) {
    step.value += 1;
    return;
  }
  confirmed.value = true;
}

function leave() {
  router.replace({ name: 'photography' });
}

onMounted(async () => {
  try {
    const res = await fetch(`${CMS_BASE}/api/albums/hidden`, { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const used = new Set();
    albums.value = (data.albums || [])
      .filter((album) => album.photos?.length)
      .map((album, i) => {
        const base = album.person || album.name || `hidden-${album.id ?? i}`;
        let person = base;
        let n = 2;
        while (used.has(person)) person = `${base}-${n++}`;
        used.add(person);
        return { ...album, kind: album.kind || 'photography', person };
      });
  } catch (e) {
    error.value = e.message;
  } finally {
    loading.value = false;
  }
});

// 视图在 keep-alive 里，离开不是卸载而是 deactivate —— 页脚的让位要跟着切。
onActivated(() => {
  document.body.classList.add('ph-immersive', 'ph-hidden-mode');
});

onDeactivated(() => {
  // 回到摄影页时 PhotographyView 的 onActivated 还要挂 ph-immersive；
  // 暗房专属的模糊标记则无条件摘掉，别让下一站的封面飞行也糊着。
  document.body.classList.remove('ph-hidden-mode');
  const name = router.currentRoute.value.name;
  if (name !== 'photography' && name !== 'photography-person') {
    document.body.classList.remove('ph-immersive');
  }
  // 每次重新进入都要重新过一遍确认
  confirmed.value = false;
  step.value = 0;
});

onBeforeUnmount(() => {
  document.body.classList.remove('ph-hidden-mode', 'ph-immersive');
});
</script>

<template>
  <div class="page active undev">
    <!-- 暗房正文就是摄影页本体：模糊由 .ph-hidden 负责，交互不打折 -->
    <PhotographyView
      v-if="albums.length"
      hidden
      :albums-source="albums"
      :inert="showGate ? true : null"
    />

    <!-- 进门前：连过几道确认，面板沿用站点的纸面玻璃样式 -->
    <Transition name="undev-fade">
      <section v-if="showGate" class="undev-gate" role="dialog" aria-modal="true" aria-labelledby="undev-q">
        <div class="undev-card">
          <p class="undev-step">UNDEVELOPED · {{ stepLabel }}</p>
          <Transition name="undev-q" mode="out-in">
            <p :key="step" id="undev-q" class="undev-question">{{ current.q }}</p>
          </Transition>
          <div class="undev-actions">
            <button class="undev-btn" type="button" @click="leave">{{ current.no }}</button>
            <button class="undev-btn undev-btn--yes" type="button" @click="accept">{{ current.yes }}</button>
          </div>
          <p class="undev-warn">
            These frames were never developed for the public. Continue only if you are okay
            with seeing something that isn't ready to be seen.
          </p>
        </div>
      </section>
    </Transition>

    <div v-if="!albums.length" class="undev-status">
      <span v-if="loading">DEVELOPING THE NEGATIVES…</span>
      <span v-else-if="error">THE DARKROOM IS JAMMED — {{ error }}</span>
      <span v-else>NOTHING HERE. THE DARKROOM IS EMPTY.</span>
    </div>

    <!-- 角落出口，位置与摄影索引的 OTHER PHOTOGRAPHERS 一致 -->
    <button class="undev-leave" type="button" @click="leave">← PHOTOGRAPHY</button>
  </div>
</template>

<style scoped>
.undev {
  position: relative;
  height: 100dvh;
  overflow: hidden;
  background: var(--bg);
  color: var(--text-primary);
}

/* ── 确认面板 ───────────────────────────────────────────────────────── */
.undev-gate {
  position: fixed;
  inset: 0;
  z-index: 4;
  display: grid;
  place-items: center;
  padding: 96px 18px;
  background: color-mix(in srgb, var(--bg) 42%, transparent);
}

.undev-card {
  width: min(560px, 100%);
  border: 1px solid color-mix(in srgb, var(--text-primary) 22%, transparent);
  background: color-mix(in srgb, var(--bg) 88%, transparent);
  background-clip: padding-box;
  -webkit-backdrop-filter: blur(18px);
  backdrop-filter: blur(18px);
  padding: clamp(24px, 4vw, 40px);
}

.undev-step {
  margin: 0 0 18px;
  font-family: 'JetBrains Mono', ui-monospace, monospace;
  font-size: 10px;
  letter-spacing: 0.22em;
  text-transform: uppercase;
  color: var(--text-secondary);
}

.undev-question {
  margin: 0 0 26px;
  font-family: 'Poppins', sans-serif;
  font-weight: 500;
  font-size: clamp(1.15rem, 2.4vw, 1.6rem);
  line-height: 1.5;
  letter-spacing: 0.01em;
  color: var(--text-primary);
}

.undev-actions {
  display: flex;
  gap: 10px;
  flex-wrap: wrap;
}

.undev-btn {
  flex: 1 1 150px;
  min-height: 44px;
  padding: 12px 18px;
  border: 1px solid color-mix(in srgb, var(--text-primary) 28%, transparent);
  background: transparent;
  color: var(--text-primary);
  font-family: 'JetBrains Mono', ui-monospace, monospace;
  font-size: 10px;
  letter-spacing: 0.16em;
  text-transform: uppercase;
  cursor: pointer;
  transition: background-color 0.25s ease, color 0.25s ease, border-color 0.25s ease;
}

.undev-btn:hover {
  border-color: var(--text-primary);
  background: var(--text-primary);
  color: var(--bg);
}

.undev-btn--yes {
  border-color: var(--text-primary);
  background: var(--text-primary);
  color: var(--bg);
}

.undev-btn--yes:hover {
  background: transparent;
  color: var(--text-primary);
}

.undev-warn {
  margin: 22px 0 0;
  font-family: 'JetBrains Mono', ui-monospace, monospace;
  font-size: 9px;
  line-height: 1.8;
  letter-spacing: 0.06em;
  color: color-mix(in srgb, var(--text-primary) 45%, transparent);
}

/* ── 状态与出口 ─────────────────────────────────────────────────────── */
.undev-status {
  position: fixed;
  inset: 0;
  z-index: 2;
  display: grid;
  place-items: center;
  padding: 24px;
  text-align: center;
  font-family: 'JetBrains Mono', ui-monospace, monospace;
  font-size: 10px;
  letter-spacing: 0.18em;
  text-transform: uppercase;
  color: var(--text-secondary);
}

.undev-leave {
  position: fixed;
  right: 36px;
  bottom: 24px;
  z-index: 6;
  border: 0;
  padding: 0;
  background: none;
  font-family: 'JetBrains Mono', ui-monospace, monospace;
  font-size: 11px;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  color: color-mix(in srgb, var(--text-primary) 30%, transparent);
  cursor: pointer;
  transition: color 0.3s ease;
}

.undev-leave:hover {
  color: var(--text-primary);
}

/* ── 过场 ───────────────────────────────────────────────────────────── */
.undev-fade-leave-active {
  transition: opacity 0.45s ease, transform 0.45s ease;
}

.undev-fade-leave-to {
  opacity: 0;
  transform: translateY(8px);
}

.undev-q-enter-active,
.undev-q-leave-active {
  transition: opacity 0.2s ease, transform 0.2s ease;
}

.undev-q-enter-from,
.undev-q-leave-to {
  opacity: 0;
  transform: translateY(6px);
}

@media (max-width: 639px) {
  .undev-leave { right: 18px; bottom: 16px; }
}

@media (prefers-reduced-motion: reduce) {
  .undev-fade-leave-active,
  .undev-q-enter-active,
  .undev-q-leave-active { transition: none; }
}
</style>
