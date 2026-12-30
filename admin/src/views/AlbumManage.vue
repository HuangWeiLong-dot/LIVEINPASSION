<script setup>
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { albumApi, uploadApi } from '../api.js';
import { compressImage } from '../utils/imageCompress.js';
import { startPressDrag } from '../utils/pressDrag.js';
import AdminIcon from '../components/AdminIcon.vue';
import PhotoLocationEditor from '../components/PhotoLocationEditor.vue';
import { askDeleteGuard } from '../composables/useDeleteGuard.js';

const albums = ref([]);
const activeAlbumId = ref(null);
const photos = ref([]);
const loading = ref(false);
const error = ref('');

// 新建相册
const showNewAlbum = ref(false);
const newAlbum = ref({ r2Prefix: '', name: '', kind: 'friend', person: '', role: 'guest' });

// 前台已把摄影拆成两个入口：
//   MAIN  = 站主本人，进 /photography（沉浸式拼贴）
//   GUEST = 其他人，进 /photography/archive（旧版窗户墙）
// 站主相册全局只能有一个；这里用 role 在新建时把它区分开。
const PHOTO_OWNER = 'HuangWeiLong';

function albumPersonOf(album) {
  return album?.person || String(album?.r2Prefix || '').replace(/^photography\//, '');
}

function isOwnerPhotography(album) {
  return album?.kind === 'photography' && albumPersonOf(album) === PHOTO_OWNER;
}

const hasOwnerAlbum = computed(() => albums.value.some(isOwnerPhotography));

// photography 相册：人名既是 /photography/:person 的路由段，也是 R2 子目录。
// 填人名时自动把 R2 Prefix 拼成 photography/<人名>，用户仍可手动改。
function personSlug(value) {
  return String(value || '').trim().replace(/\s+/g, '');
}

function onRoleChange() {
  if (newAlbum.value.role === 'main') {
    newAlbum.value.person = PHOTO_OWNER;
    if (!newAlbum.value.name.trim()) newAlbum.value.name = PHOTO_OWNER;
    return;
  }
  // 从 MAIN 切回 GUEST：把自动填进去的站主人名让出来，等用户填别人
  if (newAlbum.value.person === PHOTO_OWNER) {
    newAlbum.value.person = '';
    newAlbum.value.r2Prefix = '';
  }
}

watch(
  () => [newAlbum.value.kind, newAlbum.value.person],
  ([kind, person]) => {
    if (kind !== 'photography') return;
    const slug = personSlug(person);
    if (slug) newAlbum.value.r2Prefix = `photography/${slug}`;
  }
);

// 切到 photography 时给个合理默认：已有站主相册就只能建 GUEST，否则默认 MAIN
watch(() => newAlbum.value.kind, (kind) => {
  if (kind !== 'photography') return;
  if (hasOwnerAlbum.value) {
    newAlbum.value.role = 'guest';
    return;
  }
  newAlbum.value.role = 'main';
  onRoleChange();
});

// 上传前缀：photography 相册把照片写进 photography/<人名>/<yyyyMM>/，
// 和相册的 r2Prefix 对齐；其它相册沿用原来的 album / me。
function uploadType(album) {
  if (!album) return 'album';
  if (album.kind === 'me') return 'me';
  if (album.kind === 'photography') {
    const person = album.person || String(album.r2Prefix || '').replace(/^photography\//, '');
    return person ? `photography/${person}` : 'album';
  }
  return 'album';
}

// 批量上传
const uploading = ref(false);
const uploadProgress = ref(0);
const uploadTotal = ref(0);
const uploadSuccess = ref(0);
const uploadFailed = ref([]);

const activeAlbum = computed(() => albums.value.find((a) => a.id === activeAlbumId.value));

async function loadAlbums() {
  try {
    const data = await albumApi.list();
    // Worker 返回的是 D1 原始列（r2_prefix），统一成前端用的驼峰字段
    albums.value = data.albums.map((a) => ({
      ...a,
      r2Prefix: a.r2Prefix ?? a.r2_prefix ?? '',
    }));
    if (albums.value.length && !activeAlbumId.value) {
      activeAlbumId.value = albums.value[0].id;
      await loadPhotos();
    }
  } catch (e) {
    error.value = e.message;
  }
}

async function loadPhotos() {
  if (!activeAlbumId.value) return;
  loading.value = true;
  try {
    const data = await albumApi.photos(activeAlbumId.value);
    photos.value = data.photos;
  } catch (e) {
    error.value = e.message;
  } finally {
    loading.value = false;
  }
}

function selectAlbum(album) {
  if (album.id === activeAlbumId.value) return;
  activeAlbumId.value = album.id;
  loadPhotos();
}

async function createAlbum() {
  try {
    const payload = { ...newAlbum.value };
    delete payload.role;
    if (payload.kind === 'photography') {
      if (newAlbum.value.role === 'main') {
        if (hasOwnerAlbum.value) { alert('Main photography album already exists'); return; }
        payload.person = PHOTO_OWNER;
        payload.name = payload.name.trim() || PHOTO_OWNER;
        payload.r2Prefix = `photography/${PHOTO_OWNER}`;
      } else {
        const slug = personSlug(payload.person);
        if (!slug) { alert('Person is required for guest photography albums'); return; }
        if (slug === PHOTO_OWNER) { alert(`${PHOTO_OWNER} must use the MAIN role`); return; }
        payload.person = payload.person.trim();
        if (!payload.r2Prefix.trim()) payload.r2Prefix = `photography/${slug}`;
        if (!payload.name.trim()) payload.name = payload.person;
      }
    }
    const res = await albumApi.create(payload);
    newAlbum.value = { r2Prefix: '', name: '', kind: 'friend', person: '', role: 'guest' };
    showNewAlbum.value = false;
    await loadAlbums();
    activeAlbumId.value = res.id;
    await loadPhotos();
  } catch (e) {
    alert(e.message);
  }
}

async function deleteAlbum() {
  if (!(await askDeleteGuard(activeAlbum.value.name))) return;
  try {
    await albumApi.remove(activeAlbumId.value);
    activeAlbumId.value = null;
    photos.value = [];
    await loadAlbums();
  } catch (e) {
    alert(e.message);
  }
}

// photography 上传的默认名：<人名>_<YYYYMMDD>_<序号>.<ext>。
// 日期段让前台 photoDate() 直接解析出展示日期；序号接续相册里同前缀的最大值。
// 用户可在格子上改名，非 photography 相册保持原始文件名。
function defaultPhotoName(album, file, batch) {
  if (album.kind !== 'photography') return file.name;
  const person = personSlug(album.person || String(album.r2Prefix || '').replace(/^photography\//, '')) || 'PHOTO';
  const now = new Date();
  const ymd = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
  const prefix = `${person}_${ymd}_`;
  let max = 0;
  for (const name of [...photos.value.map((p) => p.fileName), ...batch.map((r) => r.fileName)]) {
    if (typeof name === 'string' && name.startsWith(prefix)) {
      const n = parseInt(name.slice(prefix.length), 10);
      if (Number.isFinite(n)) max = Math.max(max, n);
    }
  }
  const dot = file.name.lastIndexOf('.');
  const ext = dot > 0 ? file.name.slice(dot).toLowerCase() : '.jpg';
  return `${prefix}${String(max + 1).padStart(2, '0')}${ext}`;
}

// D1 的 created_at 是 UTC "YYYY-MM-DD HH:MM:SS"，展示按北京时间（与前台一致）
function uploadDay(createdAt) {
  if (!createdAt) return '';
  const d = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(createdAt)
    ? new Date(createdAt.replace(' ', 'T') + 'Z')
    : new Date(createdAt);
  if (isNaN(d)) return '';
  const bj = new Date(d.getTime() + 8 * 3600 * 1000);
  const p2 = (n) => String(n).padStart(2, '0');
  return `${bj.getUTCFullYear()}.${p2(bj.getUTCMonth() + 1)}.${p2(bj.getUTCDate())}`;
}

// ── 命名对话框（格子上的铅笔打开）───────────────────────────────────────
// 后缀（扩展名）属于文件身份，不允许改：输入框只编辑主体名，后缀作为固定
// 尾巴展示、保存时由系统拼回；同时校验空名 / 非法字符 / 相册内重名。
const namingPhoto = ref(null);
const namingValue = ref('');
const namingExt = ref('');
const namingError = ref('');
const namingSaving = ref(false);
const namingInput = ref(null);
const locationPhoto = ref(null);

function startLocation(photo) {
  locationPhoto.value = photo;
}

function splitPhotoName(fileName) {
  const name = String(fileName || '');
  const dot = name.lastIndexOf('.');
  return dot > 0 ? { base: name.slice(0, dot), ext: name.slice(dot) } : { base: name, ext: '' };
}

// 格子上只显示主体名（后缀是固定身份，不必每格重复）
function displayName(fileName) {
  return splitPhotoName(fileName).base;
}

function namingIndex(photo) {
  const i = photos.value.indexOf(photo);
  return i >= 0 ? String(i + 1).padStart(2, '0') : '';
}

const namingDate = computed(() => uploadDay(namingPhoto.value?.createdAt));
const namingPreview = computed(() => `${namingValue.value.trim() || '…'}${namingExt.value}`);

async function startRename(photo) {
  const { base, ext } = splitPhotoName(photo.fileName);
  namingPhoto.value = photo;
  namingValue.value = base;
  namingExt.value = ext;
  namingError.value = '';
  namingSaving.value = false;
  await nextTick();
  namingInput.value?.focus();
  namingInput.value?.select();
}

function closeNaming() {
  if (namingSaving.value) return;
  namingPhoto.value = null;
  namingError.value = '';
}

function onNamingBackdrop(e) {
  if (e.target === e.currentTarget) closeNaming();
}

function namingProblem(base) {
  if (!base) return 'Name cannot be empty';
  if (/[\\/:*?"<>|]/.test(base)) return 'Name cannot contain \\ / : * ? " < > |';
  if (base.length > 80) return 'Name is too long (max 80 characters)';
  const full = `${base}${namingExt.value}`.toLowerCase();
  if (photos.value.some((p) => p !== namingPhoto.value && p.fileName.toLowerCase() === full)) {
    return 'Another photo in this album already uses this name';
  }
  return '';
}

async function saveRename() {
  const photo = namingPhoto.value;
  if (!photo || namingSaving.value) return;
  const ext = namingExt.value;
  let base = namingValue.value.trim();
  // 手打的 ".jpg / .png" 尾巴去掉，后缀始终以原文件为准
  if (ext) base = base.replace(/\.[A-Za-z0-9]+$/, '').trim();
  const problem = namingProblem(base);
  if (problem) {
    namingError.value = problem;
    namingInput.value?.focus();
    return;
  }
  const name = `${base}${ext}`;
  if (name === photo.fileName) {
    closeNaming();
    return;
  }
  namingSaving.value = true;
  try {
    await albumApi.updatePhoto(photo.id, { fileName: name });
    photo.fileName = name;
    namingSaving.value = false;
    closeNaming();
  } catch (e) {
    namingSaving.value = false;
    namingError.value = e.message;
  }
}

async function onFileSelect(e) {
  const files = Array.from(e.target.files);
  if (!files.length) return;
  const album = activeAlbum.value;
  if (!album) { alert('Select or create an album first'); return; }

  uploading.value = true;
  uploadProgress.value = 0;
  uploadTotal.value = files.length;
  uploadSuccess.value = 0;
  uploadFailed.value = [];

  const photoRecords = [];
  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    try {
      const compressed = await compressImage(file);
      const result = await uploadApi.upload(file, compressed, uploadType(album));
      photoRecords.push({
        fileName: defaultPhotoName(album, file, photoRecords),
        originalKey: result.original.key,
        compressedKey: result.compressed ? result.compressed.key : null,
        sortOrder: photos.value.length + photoRecords.length,
      });
      uploadSuccess.value++;
    } catch (err) {
      uploadFailed.value.push({ name: file.name, error: err.message });
    }
    uploadProgress.value = i + 1;
  }

  if (photoRecords.length) {
    try {
      await albumApi.addPhotos(activeAlbumId.value, photoRecords);
    } catch (e) {
      alert(`Failed to write photo records: ${e.message}`);
    }
  }

  uploading.value = false;
  await loadPhotos();
  e.target.value = '';
}

// 显影开关：0 = 收起来，不在前台站点展示；1 = 展示。改完 DB 会触发站点重建。
async function toggleVisible(photo) {
  const next = photo.visible === 0 ? 1 : 0;
  const prev = photo.visible;
  photo.visible = next;
  try {
    await albumApi.updatePhoto(photo.id, { visible: next });
  } catch (e) {
    photo.visible = prev;
    alert(e.message);
  }
}

// 黑白滤镜开关：0 = 原图彩色，1 = 前台以黑白显示（拼贴 / 地球 / 详情 / 灯箱一致）。
async function toggleMono(photo) {
  const next = photo.mono === 1 ? 0 : 1;
  const prev = photo.mono;
  photo.mono = next;
  try {
    await albumApi.updatePhoto(photo.id, { mono: next });
  } catch (e) {
    photo.mono = prev;
    alert(e.message);
  }
}

async function removePhoto(photo) {
  if (!(await askDeleteGuard(photo.fileName))) return;
  try {
    await albumApi.removePhoto(photo.id);
    await loadPhotos();
  } catch (e) {
    alert(e.message);
  }
}

// 分组展示：先按「已显示 / 已收起」分大组，组内再按「彩色 / 黑白」分区。
// 只改变后台的排列与查看方式，不写回 photos 的 sort_order；组内拖拽仍保存真实顺序。
const photoGroups = computed(() => {
  const buckets = {
    shownColor: [], shownMono: [], hiddenColor: [], hiddenMono: [],
  };
  photos.value.forEach((p, idx) => {
    const key = p.visible === 0
      ? (p.mono === 1 ? 'hiddenMono' : 'hiddenColor')
      : (p.mono === 1 ? 'shownMono' : 'shownColor');
    buckets[key].push({ photo: p, idx });
  });
  const sections = [
    {
      key: 'shown',
      cn: '已显示',
      en: 'SHOWN',
      count: buckets.shownColor.length + buckets.shownMono.length,
      parts: [
        { key: 'shownColor', cn: '彩色', en: 'COLOR', items: buckets.shownColor },
        { key: 'shownMono', cn: '黑白', en: 'B & W', items: buckets.shownMono },
      ].filter((part) => part.items.length),
    },
    {
      key: 'hidden',
      cn: '已收起',
      en: 'HIDDEN',
      count: buckets.hiddenColor.length + buckets.hiddenMono.length,
      parts: [
        { key: 'hiddenColor', cn: '彩色', en: 'COLOR', items: buckets.hiddenColor },
        { key: 'hiddenMono', cn: '黑白', en: 'B & W', items: buckets.hiddenMono },
      ].filter((part) => part.items.length),
    },
  ];
  return sections.filter((section) => section.count > 0);
});

// 拖拽排序：见 utils/pressDrag.js —— 鼠标按下即拖，触摸长按 300ms 起拖。
// 落地前只高亮目标、不重排列表：拖动中重排 DOM 会让 Pointer Events 的隐式捕获失效，
// 手指还没松指针就不再上报了。
const dragIndex = ref(null);
const dragOverIndex = ref(null);

function onCellPointerDown(idx, groupKey, e) {
  if (dragIndex.value !== null) return;
  // 删除钮等控件不启动拖拽：下面 mouse 的 preventDefault() 会把随后的 click 一起吞掉
  if (e.target.closest?.('button, a, input, label')) return;
  if (e.pointerType === 'mouse') e.preventDefault(); // 挡掉选中与原生图片拖拽
  startPressDrag(e, {
    onEngage: () => {
      dragIndex.value = idx;
      dragOverIndex.value = idx;
    },
    onMove: (x, y) => {
      const cell = document.elementFromPoint(x, y)?.closest?.('.photo-cell');
      // 只允许在同一分区内拖放，跨分区的排序由显影 / 黑白开关决定
      if (!cell || cell.dataset.group !== groupKey) {
        dragOverIndex.value = null;
        return;
      }
      const i = Number(cell.dataset.idx);
      if (!Number.isNaN(i)) dragOverIndex.value = i;
    },
    onDrop: () => {
      const from = dragIndex.value;
      const to = dragOverIndex.value;
      dragIndex.value = null;
      dragOverIndex.value = null;
      if (from === null || to === null || from === to) return;
      const list = [...photos.value];
      const [moved] = list.splice(from, 1);
      list.splice(to, 0, moved);
      photos.value = list;
      // 保存排序
      const orders = list.map((p, i) => ({ id: p.id, sortOrder: i }));
      albumApi.reorder(activeAlbumId.value, orders).catch((err) => alert(`Failed to save order: ${err.message}`));
    },
    onCancel: () => {
      dragIndex.value = null;
      dragOverIndex.value = null;
    },
  });
}

function padIndex(i) {
  return String(i + 1).padStart(2, '0');
}

onMounted(loadAlbums);
</script>

<template>
  <div>
    <div class="page-head">
      <div>
        <div class="eyebrow">Content Desk — 02 / Albums</div>
        <h1>Albums</h1>
      </div>
      <div class="page-head__side">
        <div class="meta-line">{{ albums.length }} Albums</div>
        <button class="btn btn-primary" @click="showNewAlbum = !showNewAlbum">
          {{ showNewAlbum ? 'Close Form' : '+ New Album' }}
        </button>
      </div>
    </div>

    <div v-if="error" class="error-box">{{ error }}</div>

    <div v-if="showNewAlbum" class="panel new-album-panel">
      <div class="new-album-grid">
        <div>
          <label class="field-label">01 / R2 Prefix</label>
          <input v-model="newAlbum.r2Prefix" placeholder="LiJiaZu" />
        </div>
        <div>
          <label class="field-label">02 / Name</label>
          <input v-model="newAlbum.name" placeholder="Li Jiazu" />
        </div>
        <div>
          <label class="field-label">03 / Kind</label>
          <select v-model="newAlbum.kind">
            <option value="friend">Friend</option>
            <option value="group">Group</option>
            <option value="me">Me</option>
            <option value="photography">Photography</option>
          </select>
        </div>
        <div v-if="newAlbum.kind === 'photography'">
          <label class="field-label">04 / Person & Role</label>
          <div class="role-person">
            <select v-model="newAlbum.role" @change="onRoleChange">
              <option value="main" :disabled="hasOwnerAlbum">MAIN · /photography</option>
              <option value="guest">GUEST · /photography/archive</option>
            </select>
            <input v-model="newAlbum.person" :disabled="newAlbum.role === 'main'" placeholder="Han Yong" />
          </div>
        </div>
        <div class="new-album-actions">
          <button class="btn btn-primary" @click="createAlbum">Create</button>
        </div>
      </div>
    </div>

    <div class="album-layout">
      <!-- 相册索引 -->
      <aside class="album-index">
        <div class="album-index__head">Index <span>{{ albums.length }}</span></div>
        <button
          v-for="(a, i) in albums" :key="a.id"
          class="album-item"
          :class="{ 'is-active': a.id === activeAlbumId }"
          @click="selectAlbum(a)"
        >
          <span class="album-item__no">{{ padIndex(i) }}</span>
          <span class="album-item__body">
            <span class="album-item__name">{{ a.name }}</span>
            <span class="album-item__meta">{{ a.r2Prefix }} · {{ a.kind }}</span>
            <span
              v-if="a.kind === 'photography'"
              class="album-item__badge"
              :class="{ 'is-main': isOwnerPhotography(a) }"
            >{{ isOwnerPhotography(a) ? 'MAIN' : 'ARCHIVE' }}</span>
          </span>
        </button>
        <div v-if="!albums.length" class="album-index__empty">No albums yet</div>
      </aside>

      <!-- 照片区 -->
      <section class="album-content">
        <div v-if="activeAlbum" class="album-toolbar">
          <div class="album-title">
            <span class="album-title-name">{{ activeAlbum.name }}</span>
            <span class="album-title-count">{{ photos.length }} Photos</span>
            <span v-if="activeAlbum.kind === 'photography'" class="album-title-route">
              {{ isOwnerPhotography(activeAlbum) ? '/photography · main' : '/photography/archive · guest' }}
            </span>
          </div>
          <div class="album-toolbar-actions">
            <label class="btn btn-primary" :class="{ 'is-uploading': uploading }">
              {{ uploading ? `Uploading ${uploadProgress}/${uploadTotal}` : 'Upload Photos' }}
              <input type="file" accept="image/jpeg,image/png,image/webp" multiple hidden @change="onFileSelect" :disabled="uploading" />
            </label>
            <button class="btn btn-danger" @click="deleteAlbum">Delete Album</button>
          </div>
        </div>

        <div v-if="uploading" class="upload-status">
          <div class="upload-status-row">
            <span class="field-label" style="margin-bottom:0;">Uploading ——— {{ uploadProgress }} / {{ uploadTotal }}</span>
            <span class="upload-status-nums">OK {{ uploadSuccess }} · Failed {{ uploadFailed.length }}</span>
          </div>
          <div class="progress-track">
            <div class="progress-fill" :style="{ width: uploadTotal ? (uploadProgress / uploadTotal * 100) + '%' : '0' }"></div>
          </div>
          <div v-for="f in uploadFailed" :key="f.name" class="upload-fail">{{ f.name }} — {{ f.error }}</div>
        </div>

        <div v-if="loading" class="loading-text">Loading ———</div>

        <div v-else-if="!activeAlbum" class="empty">
          <span class="empty-en">Select An Album</span>
          <span class="empty-cn">Pick an album from the index</span>
        </div>

        <div v-else-if="photos.length === 0" class="empty">
          <span class="empty-en">No Photos Yet</span>
          <span class="empty-cn">Click "Upload Photos" to add (batch supported)</span>
        </div>

        <div v-else class="photo-groups">
          <section v-for="group in photoGroups" :key="group.key" class="photo-group" :data-group="group.key">
            <div class="photo-group__head">
              <span class="photo-group__title">{{ group.cn }} <em>{{ group.en }}</em></span>
              <span class="photo-group__count">{{ padIndex(group.count - 1) }}</span>
            </div>
            <div v-for="part in group.parts" :key="part.key" class="photo-subgroup" :data-subgroup="part.key">
              <div class="photo-subgroup__head">
                <span>{{ part.cn }} · {{ part.en }}</span>
                <span>{{ padIndex(part.items.length - 1) }}</span>
              </div>
              <div class="photo-grid" @contextmenu.prevent>
                <div v-for="item in part.items" :key="item.photo.id"
                     class="photo-cell"
                     :class="{ 'is-dragging': dragIndex === item.idx, 'is-drop-target': dragIndex !== null && dragOverIndex === item.idx && dragIndex !== item.idx, 'is-unexposed': item.photo.visible === 0, 'is-mono': item.photo.mono === 1, 'has-location': Boolean(item.photo.locationCity) }"
                     :data-idx="item.idx"
                     :data-group="part.key"
                     @pointerdown="onCellPointerDown(item.idx, part.key, $event)">
                  <img :src="item.photo.compressedUrl || item.photo.originalUrl" :alt="item.photo.fileName" draggable="false"
                       loading="lazy" decoding="async" fetchpriority="low" />
                  <!-- 显影 / 黑白两个状态钮统一排在同一行、始终可见，不再靠 hover 在四角乱冒 -->
                  <div class="photo-status">
                    <button
                      class="photo-eye"
                      type="button"
                      :aria-pressed="String(item.photo.visible !== 0)"
                      :title="item.photo.visible === 0 ? '显影：在站点展示' : '收起：不在站点展示'"
                      :aria-label="item.photo.visible === 0 ? 'Show on site' : 'Hide from site'"
                      @click="toggleVisible(item.photo)"
                    ><AdminIcon :name="item.photo.visible === 0 ? 'eye-off' : 'eye'" :size="13" /></button>
                    <button
                      class="photo-mono"
                      type="button"
                      :aria-pressed="String(item.photo.mono === 1)"
                      :title="item.photo.mono === 1 ? '彩色：恢复原图色彩' : '黑白：前台以黑白显示'"
                      :aria-label="item.photo.mono === 1 ? 'Show original color' : 'Apply black and white filter'"
                      @click="toggleMono(item.photo)"
                    ><AdminIcon name="contrast" :size="13" /></button>
                  </div>
                  <span class="photo-name">{{ displayName(item.photo.fileName) }}</span>
                  <span class="photo-index">
                    {{ padIndex(item.idx) }}<template v-if="uploadDay(item.photo.createdAt)"> · {{ uploadDay(item.photo.createdAt) }}</template>
                  </span>
                  <button class="photo-rename-btn" title="Name this photo" aria-label="Name this photo" @click="startRename(item.photo)"><AdminIcon name="pencil" :size="12" /></button>
                  <button class="photo-location-btn" title="Set capture location" aria-label="Set capture location" @click="startLocation(item.photo)"><AdminIcon name="map-pin" :size="12" /></button>
                  <button class="photo-remove" title="Remove from album" aria-label="Remove from album" @click="removePhoto(item.photo)"><AdminIcon name="x" :size="12" /></button>
                </div>
              </div>
            </div>
          </section>
        </div>

        <div v-if="photos.length" class="drag-hint">
          Grouped by SHOWN / HIDDEN then COLOR / B &amp; W · drag to reorder within a group (long-press on touch) · eye = show / hide · contrast = color / black &amp; white · pencil opens the naming dialog (extension fixed) · number &amp; date = photo order / upload day
        </div>
      </section>
    </div>

    <!-- 命名对话框：预览 + 主体名 + 固定后缀 + 实时完整文件名 -->
    <Teleport to="body">
      <div
        v-if="namingPhoto"
        class="naming"
        role="dialog"
        aria-modal="true"
        aria-labelledby="naming-title"
        @click="onNamingBackdrop"
        @keydown.esc.prevent="closeNaming"
      >
        <div class="naming__dialog">
          <div class="naming__head">
            <span id="naming-title" class="naming__title">Name this photo</span>
            <span class="naming__meta">No. {{ namingIndex(namingPhoto) }}</span>
          </div>

          <div class="naming__body">
            <div class="naming__thumb">
              <img :src="namingPhoto.compressedUrl || namingPhoto.originalUrl" alt="" draggable="false" />
            </div>
            <div class="naming__fields">
              <p class="naming__kicker">Current · {{ namingPhoto.fileName }}</p>
              <p v-if="namingDate" class="naming__kicker">Uploaded {{ namingDate }}</p>

              <label class="naming__label" for="naming-input">Display name</label>
              <div class="naming__inputrow" :class="{ 'has-error': Boolean(namingError) }">
                <input
                  id="naming-input"
                  ref="namingInput"
                  v-model="namingValue"
                  type="text"
                  autocomplete="off"
                  spellcheck="false"
                  placeholder="Photo title"
                  @keyup.enter.prevent="saveRename"
                />
                <span v-if="namingExt" class="naming__ext" aria-hidden="true">{{ namingExt }}</span>
              </div>
              <p class="naming__preview">File · {{ namingPreview }}</p>
              <p class="naming__preview">
                Site · {{ namingValue.trim() || '…' }}<span v-if="namingDate"> · {{ namingDate }}</span>
              </p>
              <p class="naming__hint">
                Extension is fixed — only the title can change. Photography pages show this title plus the upload date.
              </p>
              <p v-if="namingError" class="naming__error">{{ namingError }}</p>
            </div>
          </div>

          <div class="naming__actions">
            <button type="button" class="btn btn-secondary" :disabled="namingSaving" @click="closeNaming">Cancel</button>
            <button type="button" class="btn btn-primary" :disabled="namingSaving" @click="saveRename">
              {{ namingSaving ? 'Saving…' : 'Save name' }}
            </button>
          </div>
        </div>
      </div>
    </Teleport>
    <PhotoLocationEditor v-if="locationPhoto" :photo="locationPhoto" @close="locationPhoto = null" />
  </div>
</template>

<style scoped>
.new-album-panel { margin-bottom: 24px; }
.new-album-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr)) auto;
  gap: 18px;
  align-items: end;
}
.new-album-actions { padding-bottom: 1px; }
/* photography：角色（MAIN / GUEST）和人名同一格，保持表单仍是 4 列 + 按钮 */
.role-person { display: flex; gap: 6px; }
.role-person select { flex: 0 0 auto; max-width: 46%; }
.role-person input { flex: 1 1 auto; min-width: 0; }
@media (max-width: 768px) {
  .new-album-grid { grid-template-columns: 1fr; }
}

.album-layout { display: flex; gap: 28px; align-items: flex-start; }

/* 相册索引：像前台画廊的筛选列表，当前项整条反色 */
.album-index {
  width: 250px;
  flex-shrink: 0;
  border-top: 1px solid var(--text-primary);
}
.album-index__head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 10px;
  padding: 10px 4px;
  border-bottom: 1px solid var(--border);
  font-family: var(--font-mono);
  font-size: 0.55rem;
  letter-spacing: 0.18em;
  text-transform: uppercase;
  color: var(--text-secondary);
}
.album-index__empty {
  padding: 14px 4px;
  font-family: var(--font-mono);
  font-size: 0.58rem;
  color: var(--text-secondary);
}
.album-item {
  display: flex;
  align-items: baseline;
  gap: 10px;
  width: 100%;
  padding: 12px 10px;
  border: 0;
  border-bottom: 1px solid var(--border);
  background: transparent;
  color: var(--text-primary);
  text-align: left;
  cursor: pointer;
  transition: background-color 0.16s ease, color 0.16s ease;
}
.album-item:hover { background: var(--text-primary); color: var(--bg); }
.album-item.is-active { background: var(--text-primary); color: var(--bg); }
.album-item__no {
  font-family: var(--font-mono);
  font-size: 0.52rem;
  letter-spacing: 0.08em;
  opacity: 0.55;
  flex-shrink: 0;
}
.album-item__body { min-width: 0; }
.album-item__name {
  display: block;
  font-family: var(--font-display);
  font-weight: 600;
  font-size: 0.95rem;
  line-height: 1.15;
  letter-spacing: 0.06em;
  text-transform: uppercase;
}
.album-item__meta {
  display: block;
  margin-top: 3px;
  font-family: var(--font-mono);
  font-size: 0.5rem;
  letter-spacing: 0.04em;
  color: var(--text-secondary);
}
.album-item.is-active .album-item__meta,
.album-item:hover .album-item__meta { color: var(--bg); opacity: 0.8; }

/* 摄影相册的主 / 客标记：MAIN 进 /photography，ARCHIVE 进 /photography/archive */
.album-item__badge {
  display: inline-block;
  margin-top: 4px;
  padding: 1px 5px;
  border: 1px solid var(--border);
  font-family: var(--font-mono);
  font-size: 0.44rem;
  letter-spacing: 0.12em;
  color: var(--text-secondary);
}
.album-item__badge.is-main {
  border-color: currentColor;
  color: var(--text-primary);
  font-weight: 600;
}
.album-item.is-active .album-item__badge,
.album-item:hover .album-item__badge {
  border-color: color-mix(in srgb, var(--bg) 55%, transparent);
  color: var(--bg);
}

.album-content { flex: 1; min-width: 0; }

.album-toolbar {
  display: flex;
  justify-content: space-between;
  align-items: flex-end;
  gap: 14px;
  flex-wrap: wrap;
  padding-bottom: 16px;
  margin-bottom: 18px;
  border-bottom: 1px solid var(--border);
}
.album-title { display: flex; align-items: baseline; gap: 12px; }
.album-title-name {
  font-family: var(--font-display);
  font-weight: 700;
  font-size: 1.35rem;
  line-height: 1;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--text-primary);
}
.album-title-count,
.album-title-route {
  font-family: var(--font-mono);
  font-size: 0.54rem;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  color: var(--text-secondary);
}
.album-title-route { letter-spacing: 0.08em; text-transform: none; }
.album-toolbar-actions { display: flex; gap: 10px; }
.album-toolbar-actions input { display: none; }
.is-uploading { opacity: 0.6; cursor: wait; }

.upload-status {
  border: 1px solid var(--border);
  background: var(--bg-secondary);
  padding: 14px 16px;
  margin-bottom: 20px;
}
.upload-status-row { display: flex; justify-content: space-between; align-items: center; gap: 12px; margin-bottom: 10px; }
.upload-status-nums {
  font-family: var(--font-mono);
  font-size: 0.54rem;
  letter-spacing: 0.06em;
  color: var(--text-secondary);
}
.progress-track { height: 2px; background: var(--border); overflow: hidden; }
.progress-fill { height: 100%; background: var(--text-primary); transition: width 0.2s ease; }
.upload-fail {
  margin-top: 6px;
  font-family: var(--font-mono);
  font-size: 0.56rem;
  letter-spacing: 0.02em;
  color: var(--danger);
}

/* 窗户墙：3:4 竖窗、1px 窗框、悬停才跑行军蚁 */
.photo-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(132px, 1fr));
  gap: 10px;
}
.photo-cell {
  position: relative;
  aspect-ratio: 3 / 4;
  overflow: hidden;
  border: 1px solid var(--border);
  background: var(--bg-secondary);
  cursor: grab;
  transition: border-color 0.25s ease, opacity 0.25s ease;
  user-select: none;
  -webkit-user-select: none;
  -webkit-touch-callout: none;
}
.photo-cell:active { cursor: grabbing; }
.photo-cell:hover { border-color: var(--text-primary); }
.photo-cell img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
  opacity: 0.82;
  transition: transform 0.45s cubic-bezier(0.19, 1, 0.22, 1), opacity 0.3s ease;
}
.photo-cell:hover img { transform: scale(1.05); opacity: 1; }
.photo-cell.is-dragging { opacity: 0.5; }
.photo-cell.is-drop-target { outline: 2px solid var(--text-primary); outline-offset: -2px; }

/* 行军蚁描边：只给指针下那一格挂动画，几十张照片不会一起跑 */
.photo-cell::after {
  content: '';
  position: absolute;
  inset: 0;
  z-index: 2;
  pointer-events: none;
  opacity: 0;
  background-image:
    linear-gradient(90deg, #000 50%, #fff 50%),
    linear-gradient(90deg, #000 50%, #fff 50%),
    linear-gradient(0deg, #000 50%, #fff 50%),
    linear-gradient(0deg, #000 50%, #fff 50%);
  background-repeat: repeat-x, repeat-x, repeat-y, repeat-y;
  background-size: 8px 1px, 8px 1px, 1px 8px, 1px 8px;
  background-position: 0 0, 0 100%, 0 0, 100% 0;
  transition: opacity 0.2s ease;
}
.photo-cell:hover::after {
  opacity: 1;
  animation: photo-ants 0.45s linear infinite;
}
@keyframes photo-ants {
  to { background-position: 8px 0, -8px 100%, 0 -8px, 100% 8px; }
}
@media (prefers-reduced-motion: reduce) {
  .photo-cell:hover::after { animation: none; }
}

.photo-index {
  position: absolute;
  left: 0;
  bottom: 0;
  z-index: 3;
  padding: 1px 6px;
  background: var(--bg);
  font-family: var(--font-mono);
  font-size: 0.48rem;
  line-height: 1.5;
  letter-spacing: 0.1em;
  color: var(--text-secondary);
}

/* 照片名（可改名）：桌面悬停才显示，排在状态栏下方，免得整墙都是文字 */
.photo-name {
  position: absolute;
  top: 24px;
  left: 0;
  z-index: 3;
  max-width: calc(100% - 30px);
  padding: 1px 6px;
  background: var(--bg);
  font-family: var(--font-mono);
  font-size: 0.48rem;
  line-height: 1.5;
  letter-spacing: 0.06em;
  color: var(--text-secondary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  pointer-events: none;
  opacity: 0;
  transition: opacity 0.2s ease;
}
.photo-cell:hover .photo-name { opacity: 1; }

/* ── 命名对话框 ──────────────────────────────────────────────────────── */
.naming {
  position: fixed;
  inset: 0;
  z-index: 2000;
  display: grid;
  place-items: center;
  padding: 20px;
  background: rgba(0, 0, 0, 0.62);
}
.naming__dialog {
  width: min(680px, 100%);
  max-height: calc(100vh - 40px);
  overflow: auto;
  border: 1px solid var(--text-primary);
  background: var(--bg);
  color: var(--text-primary);
  padding: 22px 24px 20px;
}
.naming__head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 16px;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--border);
}
.naming__title {
  font-family: var(--font-display);
  font-size: 0.72rem;
  font-weight: 600;
  letter-spacing: 0.18em;
  text-transform: uppercase;
}
.naming__meta {
  font-family: var(--font-mono);
  font-size: 0.52rem;
  letter-spacing: 0.16em;
  color: var(--text-secondary);
}
.naming__body {
  display: grid;
  grid-template-columns: 200px minmax(0, 1fr);
  gap: 20px;
  margin: 18px 0 4px;
}
.naming__thumb {
  aspect-ratio: 4 / 3;
  border: 1px solid var(--border);
  background: var(--bg-secondary);
  overflow: hidden;
}
.naming__thumb img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.naming__fields { min-width: 0; }
.naming__kicker {
  margin: 0 0 6px;
  font-family: var(--font-mono);
  font-size: 0.54rem;
  letter-spacing: 0.06em;
  color: var(--text-secondary);
  overflow-wrap: anywhere;
}
.naming__label {
  display: block;
  margin: 16px 0 8px;
  font-family: var(--font-mono);
  font-size: 0.56rem;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  color: var(--text-secondary);
}
.naming__inputrow {
  display: flex;
  align-items: stretch;
  border: 1px solid var(--border);
}
.naming__inputrow:focus-within { border-color: var(--text-primary); }
.naming__inputrow.has-error { border-color: var(--danger, #c0392b); }
.naming__inputrow input {
  flex: 1 1 auto;
  min-width: 0;
  min-height: 42px;
  padding: 0 12px;
  border: 0;
  background: transparent;
  color: var(--text-primary);
  font-family: var(--font-mono);
  font-size: 0.8rem;
  letter-spacing: 0.04em;
}
.naming__inputrow input:focus { outline: none; }
/* 固定后缀：只读展示，保存时由系统拼回，用户改不到扩展名 */
.naming__ext {
  display: flex;
  align-items: center;
  padding: 0 12px;
  border-left: 1px solid var(--border);
  background: var(--bg-secondary);
  font-family: var(--font-mono);
  font-size: 0.7rem;
  letter-spacing: 0.04em;
  color: var(--text-secondary);
  user-select: none;
}
.naming__preview {
  margin: 10px 0 0;
  font-family: var(--font-mono);
  font-size: 0.54rem;
  letter-spacing: 0.04em;
  color: var(--text-secondary);
  overflow-wrap: anywhere;
}
.naming__hint {
  margin: 6px 0 0;
  font-family: var(--font-mono);
  font-size: 0.5rem;
  line-height: 1.6;
  letter-spacing: 0.03em;
  color: var(--text-secondary);
  opacity: 0.8;
}
.naming__error {
  margin: 10px 0 0;
  font-family: var(--font-mono);
  font-size: 0.56rem;
  letter-spacing: 0.03em;
  color: var(--danger, #c0392b);
}
.naming__actions {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
  margin-top: 20px;
}
.naming__actions .btn {
  min-height: 34px;
  padding: 0 16px;
  font-size: 0.55rem;
}
@media (max-width: 600px) {
  .naming__body { grid-template-columns: 1fr; }
  .naming__thumb { aspect-ratio: 16 / 9; }
  .naming__actions { flex-direction: column-reverse; }
  .naming__actions .btn { width: 100%; min-height: 44px; }
}

.photo-rename-btn {
  position: absolute;
  bottom: 0;
  right: 0;
  z-index: 3;
  width: 24px;
  height: 24px;
  border: none;
  background: var(--bg);
  color: var(--text-secondary);
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  opacity: 0;
  transition: background-color 0.2s ease, color 0.2s ease, opacity 0.2s ease;
}
.photo-cell:hover .photo-rename-btn { opacity: 1; }
.photo-rename-btn:focus-visible { opacity: 1; }
.photo-rename-btn:hover { background: var(--text-primary); color: var(--bg); }
.photo-location-btn {
  position: absolute;
  right: 24px;
  bottom: 0;
  z-index: 3;
  width: 24px;
  height: 24px;
  border: none;
  background: var(--bg);
  color: var(--text-secondary);
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  opacity: 0;
  transition: background-color 0.2s ease, color 0.2s ease, opacity 0.2s ease;
}
.photo-cell.has-location .photo-location-btn { opacity: 1; color: var(--text-primary); }
.photo-cell:hover .photo-location-btn,
.photo-location-btn:focus-visible { opacity: 1; }
.photo-location-btn:hover { background: var(--text-primary); color: var(--bg); }
.photo-remove {
  position: absolute;
  top: 0;
  right: 0;
  z-index: 3;
  width: 24px;
  height: 24px;
  border: none;
  background: var(--bg);
  color: var(--text-secondary);
  font-size: 14px;
  line-height: 1;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  opacity: 0;
  transition: background-color 0.2s ease, color 0.2s ease, opacity 0.2s ease;
}
.photo-cell:hover .photo-remove { opacity: 1; }
.photo-remove:focus-visible { opacity: 1; }
.photo-remove:hover { background: var(--danger); color: var(--bg); }

/* ── 分组展示：已显示 / 已收起 → 彩色 / 黑白 ──────────────────────────── */
.photo-groups {
  display: flex;
  flex-direction: column;
  gap: 26px;
}
.photo-group {
  border-top: 1px solid var(--text-primary);
  padding-top: 12px;
}
.photo-group__head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 14px;
}
.photo-group__title {
  font-family: var(--font-mono);
  font-size: 0.68rem;
  font-weight: 600;
  letter-spacing: 0.14em;
  color: var(--text-primary);
}
.photo-group__title em {
  font-style: normal;
  font-weight: 400;
  margin-left: 6px;
  color: var(--text-secondary);
  opacity: 0.7;
}
.photo-group__count {
  font-family: var(--font-mono);
  font-size: 0.62rem;
  letter-spacing: 0.1em;
  color: var(--text-secondary);
}
.photo-subgroup + .photo-subgroup { margin-top: 18px; }
.photo-subgroup__head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 8px;
  font-family: var(--font-mono);
  font-size: 0.54rem;
  letter-spacing: 0.12em;
  color: var(--text-secondary);
}

/* 统一状态栏：显影 + 黑白两个钮固定排在格子左上角、始终可见，
   不再靠 hover 在四角散落；特殊状态（收起 / 黑白）用反色常亮标识。 */
.photo-status {
  position: absolute;
  top: 0;
  left: 0;
  z-index: 4;
  display: flex;
  flex-direction: row;
}
.photo-eye,
.photo-mono {
  position: static;
  width: 24px;
  height: 24px;
  border: none;
  background: var(--bg);
  color: var(--text-secondary);
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  opacity: 1;
  transition: background-color 0.2s ease, color 0.2s ease;
}
.photo-eye:hover,
.photo-mono:hover { background: var(--text-primary); color: var(--bg); }
.photo-cell.is-unexposed { border-style: dashed; }
.photo-cell.is-unexposed .photo-eye {
  background: var(--text-primary);
  color: var(--bg);
}
.photo-cell.is-unexposed img {
  opacity: 0.28;
  filter: grayscale(1);
}
.photo-cell.is-mono .photo-mono {
  background: var(--text-primary);
  color: var(--bg);
}
.photo-cell.is-mono img {
  filter: grayscale(1);
}

/* 触屏：没有 hover，24px 隐形按钮既点不到也会误触 —— 常显并放大到可点尺寸 */
@media (hover: none) {
  .photo-remove {
    opacity: 1;
    width: 44px;
    height: 44px;
    font-size: 22px;
    background: rgba(0, 0, 0, 0.45);
    color: #fff;
    border-radius: 0 0 0 44px;
  }
  .photo-rename-btn {
    opacity: 1;
    width: 44px;
    height: 44px;
    background: rgba(0, 0, 0, 0.45);
    color: #fff;
    border-radius: 44px 0 0 0;
  }
  .photo-location-btn {
    right: 44px;
    opacity: 1;
    width: 44px;
    height: 44px;
    background: rgba(0, 0, 0, 0.45);
    color: #fff;
  }
  /* 触屏状态栏竖排在左下，44px 可点，且与右上删除/右下改名互不重叠 */
  .photo-status {
    top: auto;
    bottom: 0;
    flex-direction: column-reverse;
  }
  .photo-eye,
  .photo-mono {
    opacity: 1;
    width: 44px;
    height: 44px;
    background: rgba(0, 0, 0, 0.45);
    color: #fff;
  }
  .photo-eye { border-radius: 0 44px 0 0; }
  .photo-name { top: 0; opacity: 1; max-width: calc(100% - 50px); }
  .photo-cell:hover img { transform: none; }
}

.drag-hint {
  margin-top: 16px;
  font-family: var(--font-mono);
  font-size: 0.55rem;
  letter-spacing: 0.04em;
  color: var(--text-secondary);
  opacity: 0.7;
}

/* 响应式 */
@media (max-width: 900px) {
  .album-layout { flex-direction: column; gap: 20px; }

  /* 相册索引 → 横向滚动条 */
  .album-index {
    width: 100%;
    display: flex;
    overflow-x: auto;
    border-top: 1px solid var(--text-primary);
    scrollbar-width: none;
  }
  .album-index::-webkit-scrollbar { display: none; }
  .album-index__head {
    flex-shrink: 0;
    padding: 12px 14px;
    border-bottom: none;
    border-right: 1px solid var(--border);
    white-space: nowrap;
  }
  .album-index__empty { padding: 12px 14px; }
  .album-item {
    flex-shrink: 0;
    width: auto;
    min-width: 150px;
    border-bottom: none;
    border-right: 1px solid var(--border);
    padding: 12px 14px;
  }

  .album-content { width: 100%; }
  .album-toolbar { flex-direction: column; align-items: flex-start; gap: 14px; }
  .photo-grid { grid-template-columns: repeat(auto-fill, minmax(102px, 1fr)); gap: 8px; }
  .empty { padding: 36px 16px; }
}
</style>
