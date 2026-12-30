<script setup>
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { albumApi, taxonomyApi } from '../api.js';
import AdminIcon from './AdminIcon.vue';

const props = defineProps({
  photo: { type: Object, default: null },
  photos: { type: Array, default: null },
});
const emit = defineEmits(['close', 'saved']);
const targets = computed(() => (props.photos?.length ? props.photos : props.photo ? [props.photo] : []));
const primaryPhoto = computed(() => targets.value[0] || {});
const bulkMode = computed(() => targets.value.length > 1);
const countries = ref([]);
const states = ref([]);
const cities = ref([]);
const districtSets = ref({});
const country = ref('');
const state = ref('');
const city = ref('');
const district = ref('');
const loading = ref(true);
const loadingCities = ref(false);
const saving = ref(false);
const error = ref('');
let indexPromise;
let restoring = false;

function fetchJson(url) {
  return fetch(url).then((res) => {
    if (!res.ok) throw new Error(`Location data unavailable (${res.status})`);
    return res.json();
  });
}

function loadIndex() {
  if (!indexPromise) indexPromise = fetchJson(`${import.meta.env.BASE_URL}locations/index.json`);
  return indexPromise;
}

async function loadDistricts(code) {
  districtSets.value = {};
  if (!code) return;
  try {
    districtSets.value = await fetchJson(`${import.meta.env.BASE_URL}locations/districts/${code}.json`);
  } catch {
    districtSets.value = {};
  }
}

const countryOptions = computed(() => [...countries.value].sort((a, b) => a[1].localeCompare(b[1])));
const stateOptions = computed(() => states.value.filter((s) => s[1] === country.value));
const cityOptions = computed(() => cities.value.filter((c) => !stateOptions.value.length || c[1] === state.value));

const selectedCountry = computed(() => countries.value.find((c) => c[0] === country.value));
const selectedState = computed(() => stateOptions.value.find((s) => s[0] === state.value));
const selectedCity = computed(() => cities.value.find((c) => c[0] === city.value && (!stateOptions.value.length || c[1] === state.value)));
const districtOptions = computed(() => districtSets.value[`${state.value}:${city.value}`] || []);
const selectedDistrict = computed(() => districtOptions.value.find((d) => d[0] === district.value));
const preview = computed(() => [selectedDistrict.value?.[1], city.value, selectedState.value?.[2], selectedCountry.value?.[1]].filter(Boolean).join(' · '));

watch(country, async (code) => {
  if (restoring) return;
  state.value = '';
  city.value = '';
  district.value = '';
  cities.value = [];
  await loadDistricts(code);
  if (!code) return;
  loadingCities.value = true;
  error.value = '';
  try {
    cities.value = await fetchJson(`${import.meta.env.BASE_URL}locations/${code}.json`);
  } catch (err) {
    error.value = err.message;
  } finally {
    loadingCities.value = false;
  }
});

watch(stateOptions, (list) => {
  if (state.value && !list.some((s) => s[0] === state.value)) state.value = '';
});

watch(city, () => {
  if (!restoring) district.value = '';
});

async function open() {
  loading.value = true;
  error.value = '';
  try {
    const index = await loadIndex();
    countries.value = index.countries;
    states.value = index.states;
    restoring = true;
    country.value = primaryPhoto.value.locationCountry || '';
    await loadDistricts(country.value);
    if (country.value) {
      loadingCities.value = true;
      try {
        cities.value = await fetchJson(`${import.meta.env.BASE_URL}locations/${country.value}.json`);
      } catch (err) {
        error.value = err.message;
      } finally {
        loadingCities.value = false;
      }
    }
    state.value = primaryPhoto.value.locationState || '';
    city.value = primaryPhoto.value.locationCity || '';
    district.value = primaryPhoto.value.locationDistrict || '';
    await nextTick();
    restoring = false;
  } catch (err) {
    error.value = err.message;
  } finally {
    loading.value = false;
  }
  await nextTick();
  document.querySelector('.location-dialog select')?.focus();
}

async function save() {
  if (!country.value || !city.value || (stateOptions.value.length && !state.value) || (districtOptions.value.length && !district.value) || saving.value) return;
  saving.value = true;
  error.value = '';
  const c = selectedCountry.value;
  const s = selectedState.value;
  const point = selectedCity.value;
  const area = selectedDistrict.value;
  if (!c || !point || (stateOptions.value.length && !s) || (districtOptions.value.length && !area)) {
    error.value = 'Choose a country, state, city and district';
    saving.value = false;
    return;
  }
  const payload = {
    locationCountry: c[0],
    locationCountryName: c[1],
    locationState: s?.[0] || null,
    locationStateName: s?.[2] || null,
    locationCity: point[0],
    locationDistrict: area?.[0] || null,
    locationDistrictName: area?.[1] || null,
    locationLatitude: point[2],
    locationLongitude: point[3],
  };
  try {
    if (bulkMode.value) await taxonomyApi.bulkPhotography({ ids: targets.value.map((photo) => photo.id), location: payload });
    else await albumApi.updatePhoto(primaryPhoto.value.id, payload);
    for (const photo of targets.value) Object.assign(photo, payload);
    emit('saved');
    emit('close');
  } catch (err) {
    error.value = err.message;
  } finally {
    saving.value = false;
  }
}

async function clear() {
  saving.value = true;
  error.value = '';
  const cleared = {
    locationCountry: null, locationCountryName: null,
    locationState: null, locationStateName: null, locationCity: null,
    locationDistrict: null, locationDistrictName: null,
    locationLatitude: null, locationLongitude: null,
  };
  try {
    if (bulkMode.value) await taxonomyApi.bulkPhotography({ ids: targets.value.map((photo) => photo.id), clearLocation: true });
    else await albumApi.updatePhoto(primaryPhoto.value.id, cleared);
    for (const photo of targets.value) Object.assign(photo, cleared);
    emit('saved');
    emit('close');
  } catch (err) {
    error.value = err.message;
  } finally {
    saving.value = false;
  }
}

function backdrop(e) {
  if (e.target === e.currentTarget && !saving.value) emit('close');
}

onMounted(open);
</script>

<template>
  <Teleport to="body">
    <div class="location-dialog" role="dialog" aria-modal="true" aria-labelledby="location-title" @click="backdrop" @keydown.esc.prevent="!saving && emit('close')">
      <div class="location-dialog__panel">
        <header class="location-dialog__head">
          <div>
            <span id="location-title" class="location-dialog__title">{{ bulkMode ? `Capture location · ${targets.length} photos` : 'Capture location' }}</span>
            <span class="location-dialog__meta">{{ bulkMode ? 'Selected photography frames' : primaryPhoto.fileName }}</span>
          </div>
          <button class="location-dialog__close" type="button" aria-label="Close" :disabled="saving" @click="emit('close')"><AdminIcon name="x" :size="14" /></button>
        </header>
        <div class="location-dialog__body">
          <img class="location-dialog__thumb" :src="primaryPhoto.compressedUrl || primaryPhoto.originalUrl" :alt="primaryPhoto.fileName">
          <div class="location-dialog__fields">
            <p class="location-dialog__hint">Country → state / province → city → district / region. The city coordinate places this frame on the photography atlas.</p>
            <label class="location-dialog__label">01 / Country
              <select v-model="country" :disabled="loading || saving">
                <option value="">Select country</option>
                <option v-for="c in countryOptions" :key="c[0]" :value="c[0]">{{ c[1] }}</option>
              </select>
            </label>
            <label class="location-dialog__label">02 / State or province
              <select v-model="state" :disabled="!country || loadingCities || !stateOptions.length">
                <option value="">{{ loadingCities ? 'Loading…' : stateOptions.length ? 'Select state / province' : 'Not applicable' }}</option>
                <option v-for="s in stateOptions" :key="s[0]" :value="s[0]">{{ s[2] }}</option>
              </select>
            </label>
            <label class="location-dialog__label">03 / City or region
              <select v-model="city" :disabled="!country || (stateOptions.length && !state) || loadingCities || saving">
                <option value="">Select city / region</option>
                <option v-for="c in cityOptions" :key="`${c[1]}-${c[0]}`" :value="c[0]">{{ c[0] }}</option>
              </select>
            </label>
            <label class="location-dialog__label">04 / District or region
              <select v-model="district" :disabled="!city || loadingCities || saving">
                <option value="">{{ loadingCities ? 'Loading…' : districtOptions.length ? 'Select district / region' : 'Not applicable' }}</option>
                <option v-for="d in districtOptions" :key="d[0]" :value="d[0]">{{ d[1] }}</option>
              </select>
            </label>
            <p class="location-dialog__preview">{{ preview || 'No location selected' }}</p>
            <p v-if="error" class="location-dialog__error">{{ error }}</p>
          </div>
        </div>
        <footer class="location-dialog__actions">
          <button type="button" class="btn btn-secondary" :disabled="saving || !targets.some((photo) => photo.locationCountry)" @click="clear">Clear location</button>
          <button type="button" class="btn btn-primary" :disabled="saving || !country || (stateOptions.length && !state) || !city || (districtOptions.length && !district)" @click="save">{{ saving ? 'Saving…' : 'Save location' }}</button>
        </footer>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.location-dialog { position: fixed; inset: 0; z-index: 2001; display: grid; place-items: center; padding: 20px; background: rgba(0, 0, 0, 0.62); }
.location-dialog__panel { width: min(680px, 100%); max-height: calc(100vh - 40px); overflow: auto; border: 1px solid var(--text-primary); background: var(--bg); color: var(--text-primary); }
.location-dialog__head { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; padding: 18px 22px; border-bottom: 1px solid var(--border); }
.location-dialog__title { display: block; font-family: var(--font-display); font-size: 0.78rem; font-weight: 600; letter-spacing: 0.16em; text-transform: uppercase; }
.location-dialog__meta { display: block; max-width: 520px; margin-top: 5px; overflow: hidden; color: var(--text-secondary); font-family: var(--font-mono); font-size: 0.52rem; text-overflow: ellipsis; white-space: nowrap; }
.location-dialog__close { display: grid; place-items: center; width: 30px; height: 30px; border: 1px solid var(--border); background: transparent; color: var(--text-primary); cursor: pointer; }
.location-dialog__body { display: grid; grid-template-columns: 190px minmax(0, 1fr); gap: 20px; padding: 20px 22px; }
.location-dialog__thumb { width: 100%; aspect-ratio: 3 / 4; object-fit: cover; border: 1px solid var(--border); }
.location-dialog__fields { min-width: 0; }
.location-dialog__hint, .location-dialog__preview, .location-dialog__error { font-family: var(--font-mono); font-size: 0.54rem; line-height: 1.7; color: var(--text-secondary); }
.location-dialog__hint { margin-bottom: 16px; }
.location-dialog__label { display: block; margin-top: 12px; color: var(--text-secondary); font-family: var(--font-mono); font-size: 0.54rem; letter-spacing: 0.1em; text-transform: uppercase; }
.location-dialog__label select { display: block; width: 100%; min-height: 40px; margin-top: 6px; padding: 0 10px; border: 1px solid var(--border); border-radius: 0; background: var(--bg); color: var(--text-primary); font-family: var(--font-mono); font-size: 0.72rem; }
.location-dialog__label select:focus { border-color: var(--text-primary); outline: none; }
.location-dialog__preview { margin-top: 16px; color: var(--text-primary); }
.location-dialog__error { color: var(--danger, #c0392b); }
.location-dialog__actions { display: flex; justify-content: space-between; gap: 10px; padding: 16px 22px; border-top: 1px solid var(--border); }
.location-dialog__actions .btn { min-height: 36px; font-size: 0.55rem; }
@media (max-width: 600px) {
  .location-dialog__body { grid-template-columns: 1fr; }
  .location-dialog__thumb { aspect-ratio: 16 / 9; }
  .location-dialog__actions { flex-direction: column-reverse; }
  .location-dialog__actions .btn { width: 100%; min-height: 44px; }
}
</style>
