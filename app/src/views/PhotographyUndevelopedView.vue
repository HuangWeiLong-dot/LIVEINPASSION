<script setup>
// 隐藏暗房：展示 CMS 里被「收起」的照片（photos.visible = 0）。
// 入口只藏在导航幕布：悬停 PHOTO 约 1.5s，字标显影填满后原地滚成 UNDEVELOPED。
// 进来之前连过几道确认；确认后看到的就是主摄影页那面墙，只是整面模糊。
import { computed, onActivated, onDeactivated, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';

const CMS_BASE = import.meta.env.VITE_CMS_BASE || 'https://cms.liveinpassion.me';
const router = useRouter();

const photos = ref([]);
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
const counter = computed(() => `${String(photos.value.length).padStart(2, '0')} FRAMES`);
const showGate = computed(() => !confirmed.value && !loading.value && !error.value && photos.value.length > 0);

// 和摄影索引一样是无限拼贴：同一批照片重复铺满视口，模糊后就是一面墙。
const wallPhotos = computed(() => {
  const base = photos.value;
  if (!base.length) return [];
  const copies = Math.min(8, Math.max(1, Math.ceil(28 / base.length)));
  const out = [];
  for (let c = 0; c < copies; c += 1) {
    for (const p of base) out.push({ ...p, key: `${c}-${p.id}` });
  }
  return out;
});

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
    photos.value = (data.albums || []).flatMap((album) => (
      (album.photos || []).map((p) => ({
        ...p,
        person: album.person || '',
        album: album.name || '',
      }))
    ));
  } catch (e) {
    error.value = e.message;
  } finally {
    loading.value = false;
  }
});

// 视图在 keep-alive 里，离开不是卸载而是 deactivate —— 页脚的让位要跟着切。
onActivated(() => {
  document.body.classList.add('ph-immersive');
});

onDeactivated(() => {
  // 回到摄影页时 PhotographyView 的 onActivated 还要挂这个类；
  // 别把它摘掉，否则页脚会漏回摄影页。
  const name = router.currentRoute.value.name;
  if (name !== 'photography' && name !== 'photography-person') {
    document.body.classList.remove('ph-immersive');
  }
});
</script>

<template>
  <main class="page active undev">
    <!-- 主摄影页那面墙：同一套纸面、列宽和留白，只是整面强制模糊 -->
    <div class="undev-wall" :class="{ 'is-visible': wallPhotos.length }" aria-hidden="true">
      <img
        v-for="p in wallPhotos"
        :key="p.key"
        :src="p.src"
        alt=""
        loading="lazy"
        decoding="async"
        draggable="false"
      >
    </div>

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

    <div v-if="!photos.length" class="undev-status">
      <span v-if="loading">DEVELOPING THE NEGATIVES…</span>
      <span v-else-if="error">THE DARKROOM IS JAMMED — {{ error }}</span>
      <span v-else>NOTHING HERE. THE DARKROOM IS EMPTY.</span>
    </div>

    <!-- 确认后：左下角一行与摄影详情同一档的小字 -->
    <footer v-if="confirmed && photos.length" class="undev-caption">
      <span>{{ counter }}</span>
      <span>BLURRED ON PURPOSE</span>
    </footer>

    <!-- 角落出口，位置与摄影索引的 OTHER PHOTOGRAPHERS 一致 -->
    <button class="undev-leave" type="button" @click="leave">← PHOTOGRAPHY</button>
  </main>
</template>

<style scoped>
.undev {
  position: relative;
  height: 100dvh;
  overflow: hidden;
  background: var(--bg);
  color: var(--text-primary);
}

/* ── 模糊的照片墙 ───────────────────────────────────────────────────── */
.undev-wall {
  position: fixed;
  inset: 0;
  z-index: 0;
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  align-content: start;
  gap: clamp(6px, 0.7vw, 12px);
  padding: 0;
  overflow: hidden;
  background: var(--bg);
  filter: blur(18px) saturate(0.82) contrast(1.02);
  transform: scale(1.04);
  pointer-events: none;
  user-select: none;
  opacity: 0;
  transition: opacity 0.8s ease;
}

.undev-wall.is-visible {
  opacity: 1;
}

.undev-wall img {
  display: block;
  width: 100%;
  aspect-ratio: 0.7616375206694393;
  object-fit: cover;
  background: color-mix(in srgb, var(--text-primary) 5%, var(--bg));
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

.undev-caption {
  position: fixed;
  left: 36px;
  bottom: 24px;
  z-index: 5;
  display: flex;
  align-items: baseline;
  gap: 10px;
  padding: 0;
  border: 0;
  pointer-events: none;
  font-family: 'JetBrains Mono', ui-monospace, monospace;
  font-size: 11px;
  letter-spacing: 0.12em;
  color: color-mix(in srgb, var(--text-primary) 30%, transparent);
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

@media (max-width: 1023px) {
  .undev-wall { grid-template-columns: repeat(5, minmax(0, 1fr)); }
}

@media (max-width: 639px) {
  .undev-wall {
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 8px;
  }

  .undev-caption { left: 18px; bottom: 16px; }
  .undev-leave { right: 18px; bottom: 16px; }
}

@media (prefers-reduced-motion: reduce) {
  .undev-wall,
  .undev-fade-leave-active,
  .undev-q-enter-active,
  .undev-q-leave-active { transition: none; }
}
</style>
