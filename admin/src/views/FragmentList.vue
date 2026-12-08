<script setup>
// REVERIE 碎片列表：短篇随笔 / 诗文 / 思想。一块碎片 = 一段正文。
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { fragmentApi } from '../api.js';
import { askDeleteGuard } from '../composables/useDeleteGuard.js';

const router = useRouter();
const fragments = ref([]);
const loading = ref(true);
const error = ref('');

const publishedCount = computed(() => fragments.value.filter((f) => f.status === 'published').length);

async function load() {
  loading.value = true;
  error.value = '';
  try {
    const data = await fragmentApi.list();
    fragments.value = data.fragments;
  } catch (e) {
    error.value = e.message;
  } finally {
    loading.value = false;
  }
}

async function removeFragment(f) {
  if (!(await askDeleteGuard(f.title || `Fragment #${f.id}`))) return;
  try {
    await fragmentApi.remove(f.id);
    await load();
  } catch (e) {
    alert(e.message);
  }
}

async function toggleStatus(f) {
  const newStatus = f.status === 'published' ? 'draft' : 'published';
  try {
    await fragmentApi.setStatus(f.id, newStatus);
    f.status = newStatus;
  } catch (e) {
    alert(e.message);
  }
}

function formatDate(ts) {
  if (!ts) return '—';
  const raw = String(ts);
  const iso = /(?:Z|[+-]\d{2}:?\d{2})$/.test(raw) ? raw : raw.replace(' ', 'T') + 'Z';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return raw.slice(0, 10);
  const bj = new Date(d.getTime() + 8 * 3600 * 1000);
  const pad = (n) => String(n).padStart(2, '0');
  return `${bj.getUTCFullYear()}.${pad(bj.getUTCMonth() + 1)}.${pad(bj.getUTCDate())}`;
}

function padIndex(i) {
  return String(fragments.value.length - i).padStart(2, '0');
}

onMounted(load);
</script>

<template>
  <div>
    <div class="page-head">
      <div>
        <div class="eyebrow">Content Desk — 02 / Reverie</div>
        <h1>Reverie Fragments</h1>
      </div>
      <div class="page-head__side">
        <div class="meta-line">{{ fragments.length }} Fragments <i>·</i> {{ publishedCount }} Published</div>
        <button class="btn btn-primary" @click="router.push('/reverie/new')">+ New Fragment</button>
      </div>
    </div>

    <div v-if="loading" class="loading-text">Loading ———</div>
    <div v-else-if="error" class="error-box">{{ error }}</div>

    <div v-else-if="fragments.length" class="frag-list">
      <article v-for="(f, i) in fragments" :key="f.id" class="frag-row">
        <span class="frag-row__index">{{ padIndex(i) }}</span>
        <RouterLink :to="`/reverie/${f.id}`" class="frag-row__body">
          <span class="frag-row__title">{{ f.title || 'Untitled fragment' }}</span>
          <span class="frag-row__meta">
            <span>#{{ f.id }}</span>
            <i />
            <span>{{ formatDate(f.published_at || f.created_at) }}</span>
            <span :class="['frag-row__status', f.status === 'published' ? 'is-published' : 'is-draft']">
              {{ f.status === 'published' ? 'Published' : 'Draft' }}
            </span>
          </span>
        </RouterLink>
        <div class="frag-row__actions">
          <button class="btn btn-sm btn-secondary" @click="toggleStatus(f)">
            {{ f.status === 'published' ? 'Unpublish' : 'Publish' }}
          </button>
          <button class="btn btn-sm btn-danger" @click="removeFragment(f)">Delete</button>
        </div>
      </article>
    </div>

    <div v-else class="empty">
      <span class="empty-en">No Fragments Yet</span>
      <span class="empty-cn">Write your first reverie fragment with the button above</span>
    </div>
  </div>
</template>

<style scoped>
.meta-line i {
  display: inline-block;
  width: 3px;
  height: 3px;
  margin: 0 2px;
  background: currentColor;
  opacity: 0.5;
  vertical-align: middle;
}

.frag-list { border-top: 1px solid var(--text-primary); }

.frag-row {
  display: grid;
  grid-template-columns: 44px minmax(0, 1fr) auto;
  align-items: center;
  gap: 20px;
  padding: 18px 12px;
  border-bottom: 1px solid var(--border);
  transition: background-color 0.18s ease, color 0.18s ease;
}
.frag-row:hover { background: var(--text-primary); color: var(--bg); }

.frag-row__index {
  font-family: var(--font-mono);
  font-size: 0.56rem;
  letter-spacing: 0.1em;
  color: var(--text-secondary);
}
.frag-row:hover .frag-row__index { color: var(--bg); opacity: 0.6; }

.frag-row__body {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
  text-decoration: none;
  color: inherit;
}

.frag-row__title {
  font-family: var(--font-display);
  font-weight: 600;
  font-size: 1.15rem;
  line-height: 1.15;
  letter-spacing: 0.04em;
}
.frag-row:hover .frag-row__title { color: var(--bg); }

.frag-row__meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  font-family: var(--font-mono);
  font-size: 0.54rem;
  letter-spacing: 0.04em;
  color: var(--text-secondary);
}
.frag-row__meta i {
  display: inline-block;
  width: 3px;
  height: 3px;
  background: currentColor;
  opacity: 0.45;
}
.frag-row:hover .frag-row__meta { color: var(--bg); }

.frag-row__status {
  padding: 2px 7px;
  border: 1px solid currentColor;
  letter-spacing: 0.12em;
  text-transform: uppercase;
}
.frag-row__status.is-published {
  background: var(--text-primary);
  border-color: var(--text-primary);
  color: var(--bg);
}
.frag-row__status.is-draft { border-style: dashed; }
.frag-row:hover .frag-row__status.is-published {
  background: var(--bg);
  border-color: var(--bg);
  color: var(--text-primary);
}

.frag-row__actions {
  display: flex;
  gap: 8px;
  white-space: nowrap;
}
.frag-row:hover .btn { border-color: var(--bg); color: var(--bg); }
.frag-row:hover .btn:hover { background: var(--bg); color: var(--text-primary); }
.frag-row:hover .btn-danger:hover { background: var(--danger); border-color: var(--danger); color: #fff; }

@media (max-width: 768px) {
  .frag-row { grid-template-columns: 24px minmax(0, 1fr); gap: 12px; padding: 14px 4px; }
  .frag-row__title { font-size: 1rem; }
  .frag-row__actions { grid-column: 1 / -1; justify-content: flex-end; }
}
</style>
