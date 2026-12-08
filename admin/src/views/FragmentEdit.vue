<script setup>
// REVERIE 碎片编辑器：一个可选小标题 + 一段 Markdown 正文。
// 保存草稿 / 发布；发布后 Worker 触发前台重建，下一次构建会拉进 /reverie。
import { computed, onMounted, reactive, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { fragmentApi } from '../api.js';

const route = useRoute();
const router = useRouter();
const isNew = computed(() => !route.params.id);

const form = reactive({ title: '', contentMd: '' });
const status = ref('draft');
const loading = ref(false);
const saving = ref(false);
const error = ref('');

async function load() {
  if (isNew.value) return;
  loading.value = true;
  error.value = '';
  try {
    const row = await fragmentApi.get(route.params.id);
    form.title = row.title || '';
    form.contentMd = row.content_md || '';
    status.value = row.status;
  } catch (e) {
    error.value = e.message;
  } finally {
    loading.value = false;
  }
}

async function persist() {
  if (!form.contentMd.trim()) {
    error.value = '正文不能为空。';
    return null;
  }
  const payload = { title: form.title, contentMd: form.contentMd, contentFormat: 'md' };
  if (isNew.value) {
    const res = await fragmentApi.create(payload);
    return res.id;
  }
  await fragmentApi.update(route.params.id, payload);
  return Number(route.params.id);
}

async function saveDraft() {
  saving.value = true;
  error.value = '';
  try {
    const id = await persist();
    if (id == null) return;
    if (isNew.value) router.replace(`/reverie/${id}`);
  } catch (e) {
    error.value = e.message;
  } finally {
    saving.value = false;
  }
}

async function publish() {
  saving.value = true;
  error.value = '';
  try {
    const id = await persist();
    if (id == null) return;
    await fragmentApi.setStatus(id, 'published');
    status.value = 'published';
    if (isNew.value) router.replace(`/reverie/${id}`);
  } catch (e) {
    error.value = e.message;
  } finally {
    saving.value = false;
  }
}

async function unpublish() {
  if (isNew.value) return;
  saving.value = true;
  try {
    await fragmentApi.setStatus(route.params.id, 'draft');
    status.value = 'draft';
  } catch (e) {
    error.value = e.message;
  } finally {
    saving.value = false;
  }
}

onMounted(load);
</script>

<template>
  <div class="frag-edit">
    <div class="page-head">
      <div>
        <div class="eyebrow">Content Desk — 02 / Reverie</div>
        <h1>{{ isNew ? 'New Fragment' : (form.title || 'Edit Fragment') }}</h1>
      </div>
      <div class="page-head__side">
        <RouterLink to="/reverie" class="btn btn-secondary">← All Fragments</RouterLink>
      </div>
    </div>

    <div v-if="loading" class="loading-text">Loading ———</div>

    <div v-else class="frag-edit__body">
      <label class="field">
        <span class="field__label">Title <em>(optional)</em></span>
        <input v-model="form.title" class="field__input" type="text" maxlength="120" placeholder="A small heading, or leave blank">
      </label>

      <label class="field">
        <span class="field__label">Fragment <em>(Markdown)</em></span>
        <textarea
          v-model="form.contentMd"
          class="field__textarea"
          rows="14"
          placeholder="Write a short piece of prose, a verse, a stray thought…"
        ></textarea>
      </label>

      <p v-if="error" class="error-box">{{ error }}</p>

      <div class="frag-edit__actions">
        <span class="frag-edit__status">
          {{ status === 'published' ? 'Published' : 'Draft' }}
        </span>
        <button class="btn btn-secondary" :disabled="saving" @click="saveDraft">Save Draft</button>
        <button v-if="status === 'published'" class="btn btn-secondary" :disabled="saving" @click="unpublish">Unpublish</button>
        <button v-else class="btn btn-primary" :disabled="saving" @click="publish">Publish</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.frag-edit__body {
  display: flex;
  flex-direction: column;
  gap: 22px;
  max-width: 760px;
}

.field { display: flex; flex-direction: column; gap: 8px; }
.field__label {
  font-family: var(--font-mono);
  font-size: 0.6rem;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  color: var(--text-secondary);
}
.field__label em { font-style: normal; opacity: 0.6; }

.field__input,
.field__textarea {
  width: 100%;
  padding: 12px 14px;
  font-family: var(--font-body);
  font-size: 0.95rem;
  line-height: 1.6;
  color: var(--text-primary);
  background: var(--bg-secondary);
  border: 1px solid var(--border);
  border-radius: 2px;
  resize: vertical;
}
.field__textarea {
  font-family: ui-monospace, 'JetBrains Mono', monospace;
  min-height: 280px;
}
.field__input:focus,
.field__textarea:focus {
  outline: none;
  border-color: var(--text-primary);
}

.frag-edit__actions {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-top: 8px;
}
.frag-edit__status {
  margin-right: auto;
  font-family: var(--font-mono);
  font-size: 0.6rem;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  color: var(--text-secondary);
}
</style>
