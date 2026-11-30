<script setup>
// 隐藏暗房：展示 CMS 里被「收起」的照片（photos.visible = 0）。
// 入口只藏在导航幕布：悬停 PHOTO 约 1.5s，字被"显影"填满后才出现开关。
// 进来之前要连过几道滑稽的确认；真正看到时整墙照片是强制模糊的。
import { computed, onMounted, ref } from 'vue';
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
    q: '你确定要看那些还没显影的照片吗？',
    en: 'Are you sure about the frames that were never developed?',
    yes: '我确定',
    no: '算了',
  },
  {
    q: '显影液还没干，画面可能会有点辣眼睛。',
    en: 'The fixer is still wet. It might sting a little.',
    yes: '继续作死',
    no: '保命要紧',
  },
  {
    q: '如果妈妈突然推门进来，你打算怎么解释？',
    en: "If your mom walks in right now, what's the excuse?",
    yes: '说在学习',
    no: '关掉关掉',
  },
  {
    q: '最后一问：你真的、真的、真的要看吗？',
    en: 'Last one. Do you really, really, really want this?',
    yes: '真的',
    no: '假的',
  },
];

const current = computed(() => QUESTIONS[Math.min(step.value, QUESTIONS.length - 1)]);
const counter = computed(() => `${String(photos.value.length).padStart(2, '0')} FRAMES`);
const stepLabel = computed(() => `${String(step.value + 1).padStart(2, '0')} / ${String(QUESTIONS.length).padStart(2, '0')}`);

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
</script>

<template>
  <main class="page active undev">
    <div class="undev-bg" aria-hidden="true" />

    <header class="undev-top">
      <button class="undev-back" type="button" @click="leave">← photography</button>
      <span class="undev-title">UNDEVELOPED</span>
      <span class="undev-count">{{ loading ? 'DEVELOPING…' : counter }}</span>
    </header>

    <!-- 进门前：连过几道滑稽的确认 -->
    <section v-if="!confirmed" class="undev-gate">
      <div class="undev-card" role="dialog" aria-modal="true" aria-labelledby="undev-q">
        <p class="undev-step">{{ stepLabel }}</p>
        <p id="undev-q" class="undev-q">{{ current.q }}</p>
        <p class="undev-en">{{ current.en }}</p>

        <div class="undev-actions">
          <button class="undev-no" type="button" @click="leave">{{ current.no }}</button>
          <button class="undev-yes" type="button" @click="accept">{{ current.yes }}</button>
        </div>

        <p class="undev-warn">
          这些照片没有在前台显影。继续意味着你接受看到一些还没准备好被看见的东西。
        </p>
      </div>
    </section>

    <!-- 已确认：整墙照片强制模糊，只留一条提示和出口是清楚的 -->
    <section v-else class="undev-wall-wrap">
      <div class="undev-note">
        EXPOSED TO THE WRONG EYES · EVERYTHING IS BLURRED ON PURPOSE
      </div>

      <div class="undev-wall" :class="{ 'is-blurred': !loading && photos.length }">
        <figure
          v-for="(p, i) in photos"
          :key="p.id"
          class="undev-frame"
          :style="{ '--i': i }"
          :title="`${p.album || p.person || 'undeveloped'} · ${p.filename}`"
        >
          <img :src="p.src" :alt="p.filename" loading="lazy" decoding="async" draggable="false" />
        </figure>
        <div v-if="loading" class="undev-empty">Warming up the chemicals…</div>
        <div v-else-if="error" class="undev-empty">Darkroom jammed: {{ error }}</div>
        <div v-else-if="!photos.length" class="undev-empty">Nothing here. The darkroom is empty.</div>
      </div>

      <button class="undev-leave" type="button" @click="leave">← pretend you never saw this</button>
    </section>
  </main>
</template>

<style scoped>
.undev {
  position: relative;
  min-height: 100dvh;
  padding: 96px clamp(18px, 4vw, 56px) 96px;
  background: #080808;
  color: #f2f2f2;
  overflow: hidden;
}

.undev-bg {
  position: fixed;
  inset: 0;
  z-index: 0;
  pointer-events: none;
  background:
    radial-gradient(60% 45% at 50% 12%, rgba(178, 42, 42, 0.22), transparent 70%),
    radial-gradient(40% 30% at 80% 90%, rgba(178, 42, 42, 0.1), transparent 70%),
    #080808;
}

.undev-top,
.undev-gate,
.undev-wall-wrap {
  position: relative;
  z-index: 1;
}

.undev-top {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: clamp(28px, 6vh, 64px);
  font-family: 'JetBrains Mono', ui-monospace, monospace;
  font-size: 10px;
  letter-spacing: 0.2em;
  text-transform: uppercase;
  color: rgba(242, 242, 242, 0.45);
}

.undev-back {
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  letter-spacing: inherit;
  text-transform: inherit;
  cursor: pointer;
  padding: 0;
}

.undev-back:hover { color: #f2f2f2; }

.undev-title {
  font-family: 'Oswald', sans-serif;
  font-weight: 700;
  font-size: clamp(1.1rem, 2.6vw, 1.8rem);
  letter-spacing: 0.14em;
  color: #f2f2f2;
}

.undev-count { color: rgba(242, 242, 242, 0.35); }

/* ── 确认关卡 ───────────────────────────────────────────────────────── */
.undev-gate {
  display: grid;
  place-items: center;
  min-height: calc(100dvh - 260px);
}

.undev-card {
  width: min(620px, 100%);
  border: 1px solid rgba(242, 242, 242, 0.22);
  background: rgba(10, 10, 10, 0.86);
  padding: clamp(24px, 4vw, 40px);
  box-shadow: 0 30px 80px rgba(0, 0, 0, 0.55);
}

.undev-step {
  margin: 0 0 18px;
  font-family: 'JetBrains Mono', ui-monospace, monospace;
  font-size: 10px;
  letter-spacing: 0.22em;
  color: rgba(242, 242, 242, 0.4);
}

.undev-q {
  margin: 0 0 10px;
  font-family: 'Poppins', sans-serif;
  font-weight: 500;
  font-size: clamp(1.2rem, 2.4vw, 1.7rem);
  line-height: 1.5;
  letter-spacing: 0.01em;
}

.undev-en {
  margin: 0 0 26px;
  font-family: 'JetBrains Mono', ui-monospace, monospace;
  font-size: 11px;
  line-height: 1.7;
  letter-spacing: 0.04em;
  color: rgba(242, 242, 242, 0.45);
}

.undev-actions {
  display: flex;
  gap: 10px;
  flex-wrap: wrap;
}

.undev-actions button {
  flex: 1 1 160px;
  min-height: 44px;
  border: 1px solid rgba(242, 242, 242, 0.28);
  background: transparent;
  color: #f2f2f2;
  font-family: 'JetBrains Mono', ui-monospace, monospace;
  font-size: 11px;
  letter-spacing: 0.14em;
  cursor: pointer;
  transition: background-color 0.2s ease, color 0.2s ease, border-color 0.2s ease;
}

.undev-actions .undev-yes {
  border-color: #b22a2a;
  background: #b22a2a;
}

.undev-actions .undev-yes:hover { background: #d33; border-color: #d33; }

.undev-actions .undev-no:hover {
  background: rgba(242, 242, 242, 0.1);
}

.undev-warn {
  margin: 22px 0 0;
  font-family: 'JetBrains Mono', ui-monospace, monospace;
  font-size: 9px;
  line-height: 1.8;
  letter-spacing: 0.06em;
  color: rgba(242, 242, 242, 0.3);
}

/* ── 模糊的照片墙 ───────────────────────────────────────────────────── */
.undev-note {
  margin: 0 0 18px;
  font-family: 'JetBrains Mono', ui-monospace, monospace;
  font-size: 10px;
  letter-spacing: 0.18em;
  color: rgba(242, 242, 242, 0.42);
}

.undev-wall {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
  gap: 12px;
  /* 整墙强制模糊：这里不是让人"努力看清"的页面 */
  filter: blur(16px) saturate(0.75) contrast(1.05);
  transition: filter 0.6s ease;
  user-select: none;
}

.undev-frame {
  margin: 0;
  aspect-ratio: 3 / 4;
  overflow: hidden;
  background: #111;
}

.undev-frame img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.undev-empty {
  grid-column: 1 / -1;
  padding: 60px 0;
  text-align: center;
  font-family: 'JetBrains Mono', ui-monospace, monospace;
  font-size: 11px;
  letter-spacing: 0.1em;
  color: rgba(242, 242, 242, 0.4);
}

.undev-leave {
  display: block;
  margin: 28px auto 0;
  border: 0;
  background: none;
  color: rgba(242, 242, 242, 0.4);
  font-family: 'JetBrains Mono', ui-monospace, monospace;
  font-size: 10px;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  cursor: pointer;
}

.undev-leave:hover { color: #f2f2f2; }

@media (max-width: 640px) {
  .undev { padding-top: 84px; }
  .undev-top { flex-wrap: wrap; row-gap: 8px; }
  .undev-wall { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
}
</style>
