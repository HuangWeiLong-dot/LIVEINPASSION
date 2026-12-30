<script setup>
import { computed, onMounted, ref } from 'vue';
import { taxonomyApi } from '../api.js';
import AdminIcon from './AdminIcon.vue';
import PhotoLocationEditor from './PhotoLocationEditor.vue';

const photos = ref([]);
const loading = ref(true);
const error = ref('');
const notice = ref('');
const busy = ref('');
const search = ref('');
const albumFilter = ref('');
const visibleFilter = ref('');
const selectedIds = ref([]);
const locationOpen = ref(false);
const renamePrefix = ref('');
const renameDateMode = ref('upload');
const renameDate = ref('');
const renameStart = ref(1);

const albums = computed(() => {
  const map = new Map();
  for (const photo of photos.value) {
    if (!map.has(photo.albumId)) map.set(photo.albumId, photo.albumName);
  }
  return [...map.entries()].map(([id, name]) => ({ id, name }));
});

const filteredPhotos = computed(() => {
  const q = search.value.trim().toLowerCase();
  return photos.value.filter((photo) => {
    if (albumFilter.value && photo.albumId !== Number(albumFilter.value)) return false;
    if (visibleFilter.value === 'shown' && photo.visible === 0) return false;
    if (visibleFilter.value === 'hidden' && photo.visible !== 0) return false;
    if (!q) return true;
    return [photo.fileName, photo.albumName, photo.albumPerson, photo.locationCity, photo.locationCountryName]
      .some((value) => String(value || '').toLowerCase().includes(q));
  });
});

const selectedPhotos = computed(() => photos.value.filter((photo) => selectedIds.value.includes(photo.id)));
const allVisibleSelected = computed(() => filteredPhotos.value.length > 0
  && filteredPhotos.value.every((photo) => selectedIds.value.includes(photo.id)));

const renamePreview = computed(() => {
  const prefix = renamePrefix.value.trim().replace(/\s+/g, '');
  if (!prefix || !selectedPhotos.value.length) return '';
  const date = renameDateMode.value === 'fixed'
    ? renameDate.value.replace(/[^0-9]/g, '')
    : '';
  const start = Math.max(1, Number(renameStart.value) || 1);
  return selectedPhotos.value.slice(0, 3).map((photo, index) => generatedName(photo, prefix, date, start + index)).join('  →  ');
});

function splitPhotoName(fileName) {
  const name = String(fileName || '');
  const dot = name.lastIndexOf('.');
  return dot > 0 ? { ext: name.slice(dot) } : { ext: '' };
}

function uploadDay(value) {
  const d = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(String(value || ''))
    ? new Date(String(value).replace(' ', 'T') + 'Z')
    : new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  const bj = new Date(d.getTime() + 8 * 60 * 60 * 1000);
  const pad = (n) => String(n).padStart(2, '0');
  return `${bj.getUTCFullYear()}${pad(bj.getUTCMonth() + 1)}${pad(bj.getUTCDate())}`;
}

function generatedName(photo, prefix, fixedDate, sequence) {
  const { ext } = splitPhotoName(photo.fileName);
  const date = renameDateMode.value === 'fixed' ? fixedDate : uploadDay(photo.createdAt);
  return `${prefix}_${date}_${String(sequence).padStart(2, '0')}${ext}`;
}

async function load({ silent = false } = {}) {
  if (!silent) loading.value = true;
  error.value = '';
  try {
    const data = await taxonomyApi.photography();
    photos.value = Array.isArray(data.photos) ? data.photos : [];
    const valid = new Set(photos.value.map((photo) => photo.id));
    selectedIds.value = selectedIds.value.filter((id) => valid.has(id));
  } catch (err) {
    error.value = err.message;
  } finally {
    if (!silent) loading.value = false;
  }
}

function toggleSelected(id) {
  selectedIds.value = selectedIds.value.includes(id)
    ? selectedIds.value.filter((item) => item !== id)
    : [...selectedIds.value, id];
  if (!renamePrefix.value && selectedPhotos.value.length) {
    renamePrefix.value = selectedPhotos.value[0].albumPerson || 'PHOTO';
  }
}

function toggleAllVisible() {
  const visible = filteredPhotos.value.map((photo) => photo.id);
  selectedIds.value = allVisibleSelected.value
    ? selectedIds.value.filter((id) => !visible.includes(id))
    : [...new Set([...selectedIds.value, ...visible])];
  if (!renamePrefix.value && selectedPhotos.value.length) {
    renamePrefix.value = selectedPhotos.value[0].albumPerson || 'PHOTO';
  }
}

function clearSelection() {
  selectedIds.value = [];
}

async function run(payload, message) {
  if (!selectedIds.value.length) return;
  busy.value = 'bulk';
  error.value = '';
  notice.value = '';
  try {
    const result = await taxonomyApi.bulkPhotography({ ids: [...selectedIds.value], ...payload });
    await load({ silent: true });
    notice.value = `${message(Number(result?.affected) || 0)}`;
  } catch (err) {
    error.value = err.message;
  } finally {
    busy.value = '';
  }
}

async function applyVisible(visible) {
  await run(
    { visible },
    (count) => `${visible ? 'Showed' : 'Hid'} ${count} photography photo${count === 1 ? '' : 's'}.`
  );
}

async function applyRename() {
  const prefix = renamePrefix.value.trim().replace(/\s+/g, '');
  if (!prefix) {
    error.value = 'Enter a naming prefix first.';
    return;
  }
  const date = renameDateMode.value === 'fixed' ? renameDate.value.replace(/[^0-9]/g, '') : '';
  if (renameDateMode.value === 'fixed' && !/^\d{8}$/.test(date)) {
    error.value = 'Fixed date must be YYYYMMDD.';
    return;
  }
  await run(
    { rename: { prefix, dateMode: renameDateMode.value, date, start: Math.max(1, Number(renameStart.value) || 1) } },
    (count) => `Renamed ${count} photography photo${count === 1 ? '' : 's'}.`
  );
}

function locationLabel(photo) {
  return [photo.locationDistrictName, photo.locationCity, photo.locationStateName, photo.locationCountryName].filter(Boolean).join(' · ');
}

onMounted(load);
</script>

<template>
  <section class="panel ph-bulk">
    <div class="tx-panel__head">
      <span class="field-label">Photography</span>
      <span class="tx-panel__count">
        {{ filteredPhotos.length }} / {{ photos.length }} shown · {{ selectedIds.length }} selected
      </span>
    </div>
    <p class="tx-help">
      Batch-edit photography frames: show or hide them, assign one capture location, or rename them with the CMS naming pattern.
    </p>

    <div v-if="error" class="error-box">{{ error }}</div>
    <div v-if="notice" class="ph-notice">{{ notice }}</div>
    <div v-if="loading" class="loading-text">Loading ———</div>

    <template v-else>
      <div class="tx-filters">
        <input v-model="search" class="tx-search" type="search" placeholder="Search file, album, person or location…" aria-label="Search photography photos">
        <select v-model="albumFilter" class="tx-filter" aria-label="Filter by photography album">
          <option value="">All albums</option>
          <option v-for="album in albums" :key="album.id" :value="String(album.id)">{{ album.name }}</option>
        </select>
        <select v-model="visibleFilter" class="tx-filter" aria-label="Filter by visibility">
          <option value="">All visibility</option>
          <option value="shown">Shown</option>
          <option value="hidden">Hidden</option>
        </select>
      </div>

      <div class="tx-bulk">
        <div class="tx-bulk__row">
          <label class="tx-check">
            <input type="checkbox" :checked="allVisibleSelected" @change="toggleAllVisible">
            <span>Select all shown</span>
          </label>
          <span class="tx-bulk__count">{{ selectedIds.length }} selected</span>
          <button type="button" class="btn btn-sm btn-secondary" :disabled="!selectedIds.length" @click="clearSelection">Clear</button>
        </div>

        <div class="tx-bulk__row">
          <span class="tx-bulk__label">Visibility</span>
          <button type="button" class="btn btn-sm btn-primary" :disabled="!!busy || !selectedIds.length" @click="applyVisible(1)">Show</button>
          <button type="button" class="btn btn-sm btn-danger" :disabled="!!busy || !selectedIds.length" @click="applyVisible(0)">Hide</button>
          <span class="tx-bulk__label">Location</span>
          <button type="button" class="btn btn-sm btn-primary" :disabled="!!busy || !selectedIds.length" @click="locationOpen = true">Set location…</button>
        </div>

        <div class="tx-bulk__row">
          <span class="tx-bulk__label">Naming</span>
          <input v-model="renamePrefix" class="tx-newinput" maxlength="60" placeholder="PREFIX" aria-label="Naming prefix">
          <select v-model="renameDateMode" class="tx-filter" aria-label="Naming date source">
            <option value="upload">Upload date</option>
            <option value="fixed">Fixed date</option>
          </select>
          <input v-if="renameDateMode === 'fixed'" v-model="renameDate" class="tx-newinput tx-newinput--date" maxlength="8" placeholder="YYYYMMDD" aria-label="Fixed naming date">
          <input v-model="renameStart" class="tx-newinput tx-newinput--start" type="number" min="1" max="9999" aria-label="Starting sequence number">
          <button type="button" class="btn btn-sm btn-primary" :disabled="!!busy || !selectedIds.length || !renamePrefix.trim()" @click="applyRename">Rename</button>
        </div>
        <p v-if="renamePreview" class="ph-bulk__preview">Preview · {{ renamePreview }}</p>
      </div>

      <div v-if="filteredPhotos.length" class="ph-list">
        <label v-for="photo in filteredPhotos" :key="photo.id" class="ph-row" :class="{ 'is-selected': selectedIds.includes(photo.id) }">
          <input type="checkbox" :checked="selectedIds.includes(photo.id)" @change="toggleSelected(photo.id)">
          <img class="ph-row__thumb" :src="photo.compressedUrl || photo.originalUrl" :alt="photo.fileName" loading="lazy" decoding="async">
          <span class="ph-row__body">
            <span class="ph-row__name">{{ photo.fileName }}</span>
            <span class="ph-row__meta">{{ photo.albumName }} · {{ uploadDay(photo.createdAt) || '—' }}</span>
          </span>
          <span class="ph-row__location">{{ locationLabel(photo) || 'No location' }}</span>
          <span class="ph-row__visible" :class="{ 'is-hidden': photo.visible === 0 }">{{ photo.visible === 0 ? 'HIDDEN' : 'SHOWN' }}</span>
        </label>
      </div>
      <p v-else class="tx-none">No photography photo matches these filters.</p>
    </template>

    <PhotoLocationEditor v-if="locationOpen" :photos="selectedPhotos" @close="locationOpen = false" @saved="load({ silent: true })" />
  </section>
</template>

<style scoped>
.ph-bulk { margin-top: 24px; padding: 0; }
.ph-notice {
  margin-bottom: 22px;
  padding: 10px 14px;
  border: 1px solid var(--border);
  border-left: 3px solid var(--text-primary);
  font-family: var(--font-mono);
  font-size: 0.58rem;
  letter-spacing: 0.03em;
  color: var(--text-secondary);
}
.tx-panel__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 16px 20px;
  border-bottom: 1px solid var(--text-primary);
}
.tx-panel__head .field-label { margin-bottom: 0; }
.tx-panel__count {
  font-family: var(--font-mono);
  font-size: 0.58rem;
  letter-spacing: 0.14em;
  color: var(--text-secondary);
}
.tx-help {
  margin: 0;
  padding: 12px 20px;
  border-bottom: 1px solid var(--border);
  font-family: var(--font-mono);
  font-size: 0.54rem;
  line-height: 1.65;
  letter-spacing: 0.02em;
  color: var(--text-secondary);
  opacity: 0.85;
}
.tx-filters {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  padding: 14px 20px;
  border-bottom: 1px solid var(--border);
}
.tx-search { flex: 1 1 220px; min-width: 0; min-height: 38px; }
.tx-filter {
  width: auto;
  min-height: 38px;
  padding: 0 10px;
  font-family: var(--font-mono);
  font-size: 0.56rem;
  letter-spacing: 0.04em;
  background: transparent;
}
.tx-bulk {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 14px 20px;
  background: var(--bg-secondary);
  border-bottom: 1px solid var(--border);
}
.tx-bulk__row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}
.tx-bulk__label {
  min-width: 68px;
  font-family: var(--font-mono);
  font-size: 0.52rem;
  letter-spacing: 0.16em;
  text-transform: uppercase;
  color: var(--text-secondary);
}
.tx-bulk__count {
  font-family: var(--font-mono);
  font-size: 0.54rem;
  letter-spacing: 0.1em;
  color: var(--text-secondary);
}
.tx-check {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-family: var(--font-mono);
  font-size: 0.54rem;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--text-secondary);
  white-space: nowrap;
  cursor: pointer;
}
.tx-check input[type="checkbox"] {
  width: 16px;
  height: 16px;
  min-height: 0;
  padding: 0;
  margin: 0;
  flex-shrink: 0;
  accent-color: var(--text-primary);
  cursor: pointer;
}
.tx-newinput {
  flex: 1 1 180px;
  min-width: 0;
  min-height: 38px;
  padding: 0 10px;
  font-family: var(--font-mono);
  font-size: 0.58rem;
  letter-spacing: 0.05em;
  text-transform: uppercase;
}
.tx-none {
  padding: 28px 20px;
  font-family: var(--font-mono);
  font-size: 0.56rem;
  letter-spacing: 0.06em;
  color: var(--text-secondary);
}
.ph-bulk__preview {
  margin: 0;
  padding: 0 20px 14px;
  font-family: var(--font-mono);
  font-size: 0.54rem;
  letter-spacing: 0.04em;
  color: var(--text-secondary);
}
.tx-newinput--date { flex: 0 0 110px; }
.tx-newinput--start { flex: 0 0 82px; }
.ph-list { display: flex; flex-direction: column; }
.ph-row {
  display: grid;
  grid-template-columns: 18px 42px minmax(0, 1fr) minmax(0, 1fr) auto;
  align-items: center;
  gap: 12px;
  padding: 10px 20px;
  border-bottom: 1px solid var(--border);
  cursor: pointer;
  transition: background-color 0.16s ease;
}
.ph-row:last-child { border-bottom: 0; }
.ph-row:hover, .ph-row.is-selected { background: var(--bg-secondary); }
.ph-row.is-selected { box-shadow: inset 3px 0 0 var(--text-primary); }
.ph-row input[type="checkbox"] {
  width: 16px;
  height: 16px;
  min-height: 0;
  padding: 0;
  margin: 0;
  accent-color: var(--text-primary);
  cursor: pointer;
}
.ph-row__thumb {
  width: 42px;
  height: 54px;
  object-fit: cover;
  border: 1px solid var(--border);
}
.ph-row__body, .ph-row__location { min-width: 0; }
.ph-row__name {
  display: block;
  overflow: hidden;
  font-family: var(--font-mono);
  font-size: 0.58rem;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ph-row__meta, .ph-row__location {
  display: block;
  margin-top: 2px;
  overflow: hidden;
  font-family: var(--font-mono);
  font-size: 0.5rem;
  letter-spacing: 0.05em;
  color: var(--text-secondary);
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ph-row__visible {
  padding: 2px 6px;
  border: 1px solid var(--border);
  font-family: var(--font-mono);
  font-size: 0.48rem;
  letter-spacing: 0.1em;
}
.ph-row__visible.is-hidden { background: var(--text-primary); color: var(--bg); }
@media (max-width: 768px) {
  .tx-panel__head, .tx-help { padding-left: 14px; padding-right: 14px; }
  .tx-filters, .tx-bulk { padding-left: 14px; padding-right: 14px; }
  .tx-bulk__label { width: 100%; min-width: 0; }
  .ph-row { grid-template-columns: 18px 42px minmax(0, 1fr); }
  .ph-row__location, .ph-row__visible { grid-column: 3; justify-self: start; }
}
@media (hover: none) {
  .tx-filter, .tx-search, .tx-newinput, .tx-bulk .btn, .tx-check { min-height: 44px; }
  .tx-filter, .tx-newinput, .tx-search { font-size: 16px; }
  .tx-check input[type="checkbox"],
  .ph-row input[type="checkbox"] { width: 20px; height: 20px; min-height: 0; }
}
</style>
