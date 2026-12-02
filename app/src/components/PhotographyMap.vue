<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { geoNaturalEarth1, geoPath } from 'd3-geo';
import { select } from 'd3-selection';
import { zoom, zoomIdentity } from 'd3-zoom';
import { feature } from 'topojson-client';
import world from 'world-atlas/countries-110m.json';
import { atlasLevel, atlasPlaces } from '../data/photoAtlas.js';

const props = defineProps({
  photos: { type: Array, required: true },
});
const emit = defineEmits(['select', 'return']);
const svg = ref(null);
const viewport = ref(null);
const mapZoom = ref(1);
const selectedId = ref('');
const ready = ref(false);
const width = 1200;
const height = 700;
const projection = geoNaturalEarth1().fitExtent([[36, 42], [width - 36, height - 42]], { type: 'Sphere' });
const path = geoPath(projection);
const countries = feature(world, world.objects.countries).features;
const level = computed(() => atlasLevel(mapZoom.value));
const places = computed(() => atlasPlaces(props.photos, level.value));
const locatedCount = computed(() => props.photos.filter((p) => Number.isFinite(Number(p.locationLatitude)) && Number.isFinite(Number(p.locationLongitude)) && p.locationCountry).length);
const selected = computed(() => places.value.find((p) => p.id === selectedId.value)
  || places.value.find((p) => p.photos.some((photo) => `${photo.person}::${photo.index}` === selectedId.value))
  || null);
let mapZoomBehavior;

function pointOf(place) {
  const point = projection([place.lon, place.lat]);
  return point || [width / 2, height / 2];
}

function markerRadius(place) {
  return Math.min(19, 5 + Math.sqrt(place.photos.length) * 1.8);
}

function selectPlace(place) {
  selectedId.value = place.id;
}

function choosePhoto(photo) {
  emit('select', photo);
}

function updateZoom(event) {
  mapZoom.value = event.transform.k;
  select(viewport.value).attr('transform', event.transform.toString());
  if (selectedId.value && !selected.value) selectedId.value = '';
}

onMounted(() => {
  if (!svg.value || !viewport.value) return;
  mapZoomBehavior = zoom().scaleExtent([1, 8]).extent([[0, 0], [width, height]])
    .translateExtent([[-width * 0.5, -height * 0.5], [width * 1.5, height * 1.5]])
    .on('zoom', updateZoom);
  select(svg.value).call(mapZoomBehavior).on('dblclick.zoom', null);
  select(svg.value).call(mapZoomBehavior.transform, zoomIdentity);
  ready.value = true;
});

watch(level, () => {
  if (selectedId.value && !selected.value) selectedId.value = '';
});

onBeforeUnmount(() => {
  if (svg.value) select(svg.value).on('.zoom', null);
});
</script>

<template>
  <section class="ph-atlas" aria-label="Photography atlas">
    <header class="ph-atlas__head">
      <div>
        <span class="ph-atlas__kicker">LIVEINPASSION / FIELD NOTES</span>
        <h1>Photography Atlas</h1>
      </div>
      <div class="ph-atlas__stats">
        <strong>{{ locatedCount }}</strong>
        <span>located frames</span>
      </div>
    </header>

    <div class="ph-atlas__stage">
      <svg ref="svg" class="ph-atlas__map" viewBox="0 0 1200 700" role="img" aria-label="World map of photography locations">
        <g ref="viewport">
          <g class="ph-atlas__countries">
            <path v-for="country in countries" :key="country.id" :d="path(country)" />
          </g>
          <g v-if="ready" class="ph-atlas__markers">
            <g
              v-for="place in places"
              :key="place.id"
              class="ph-atlas__marker"
              :class="{ 'is-selected': selected?.id === place.id }"
              :transform="`translate(${pointOf(place)[0]} ${pointOf(place)[1]}) scale(${1 / mapZoom})`"
              role="button"
              tabindex="0"
              :aria-label="`${place.label}, ${place.photos.length} photos`"
              @click.stop="selectPlace(place)"
              @keydown.enter.prevent="selectPlace(place)"
              @keydown.space.prevent="selectPlace(place)"
            >
              <circle class="ph-atlas__halo" :r="markerRadius(place) + 7" />
              <circle class="ph-atlas__dot" :r="markerRadius(place)" />
              <text class="ph-atlas__count" text-anchor="middle" dominant-baseline="central">{{ place.photos.length }}</text>
              <text class="ph-atlas__label" :y="markerRadius(place) + 17" text-anchor="middle">{{ place.label }}</text>
            </g>
          </g>
        </g>
      </svg>

      <aside v-if="selected" class="ph-atlas__panel">
        <header>
          <div>
            <span class="ph-atlas__panel-kicker">{{ selected.level }} / {{ selected.photos.length }} frames</span>
            <h2>{{ selected.label }}</h2>
            <p>{{ [selected.city, selected.state, selected.country].filter(Boolean).join(' · ') }}</p>
          </div>
          <button type="button" aria-label="Close location" @click="selectedId = ''">×</button>
        </header>
        <div class="ph-atlas__photos">
          <button v-for="photo in selected.photos" :key="`${photo.person}::${photo.index}`" type="button" @click="choosePhoto(photo)">
            <img :src="photo.src" :alt="photo.name" loading="lazy" decoding="async">
            <span>{{ photo.name }}</span>
          </button>
        </div>
      </aside>

      <div v-else class="ph-atlas__empty">
        <span v-if="!locatedCount">No locations yet</span>
        <span v-else>Choose a marker to explore its frames</span>
        <small v-if="!locatedCount">Add country, state and city to a photo in CMS.</small>
      </div>
    </div>

    <footer class="ph-atlas__foot">
      <button type="button" class="ph-atlas__back" @click="emit('return')">← BACK TO PHOTOGRAPHY</button>
      <span>SCROLL TO ZOOM · DRAG TO EXPLORE · {{ level.toUpperCase() }} VIEW</span>
    </footer>
  </section>
</template>

<style scoped>
.ph-atlas { position: absolute; inset: 0; z-index: 12; display: flex; flex-direction: column; background: var(--bg); color: var(--text-primary); }
.ph-atlas__head { display: flex; align-items: flex-end; justify-content: space-between; gap: 20px; padding: 92px 36px 20px; border-bottom: 1px solid var(--border); }
.ph-atlas__kicker, .ph-atlas__panel-kicker { font-family: 'JetBrains Mono', monospace; font-size: 10px; letter-spacing: 0.14em; color: var(--text-secondary); }
.ph-atlas h1 { margin-top: 4px; font-family: 'Oswald', sans-serif; font-size: clamp(1.5rem, 3vw, 2.6rem); letter-spacing: 0.08em; text-transform: uppercase; }
.ph-atlas__stats { display: flex; align-items: baseline; gap: 8px; font-family: 'JetBrains Mono', monospace; }
.ph-atlas__stats strong { font-family: 'Oswald', sans-serif; font-size: 1.8rem; }
.ph-atlas__stats span { font-size: 10px; letter-spacing: 0.1em; text-transform: uppercase; color: var(--text-secondary); }
.ph-atlas__stage { position: relative; flex: 1; min-height: 0; overflow: hidden; }
.ph-atlas__map { display: block; width: 100%; height: 100%; cursor: grab; touch-action: none; }
.ph-atlas__map:active { cursor: grabbing; }
.ph-atlas__countries path { fill: color-mix(in srgb, var(--text-primary) 5%, var(--bg)); stroke: var(--border); stroke-width: 0.65; vector-effect: non-scaling-stroke; }
.ph-atlas__marker { cursor: pointer; outline: none; }
.ph-atlas__dot { fill: var(--text-primary); stroke: var(--bg); stroke-width: 1.5; transition: fill 0.2s ease; }
.ph-atlas__halo { fill: var(--text-primary); opacity: 0; transition: opacity 0.2s ease; }
.ph-atlas__marker:hover .ph-atlas__halo, .ph-atlas__marker:focus-visible .ph-atlas__halo, .ph-atlas__marker.is-selected .ph-atlas__halo { opacity: 0.16; }
.ph-atlas__count { fill: var(--bg); font-family: 'JetBrains Mono', monospace; font-size: 8px; font-weight: 700; pointer-events: none; }
.ph-atlas__label { fill: var(--text-primary); font-family: 'JetBrains Mono', monospace; font-size: 9px; letter-spacing: 0.02em; paint-order: stroke; stroke: var(--bg); stroke-width: 3px; stroke-linejoin: round; pointer-events: none; }
.ph-atlas__panel { position: absolute; top: 20px; right: 24px; bottom: 20px; width: min(340px, calc(100% - 48px)); overflow: auto; border: 1px solid var(--border); background: color-mix(in srgb, var(--bg) 94%, transparent); backdrop-filter: blur(12px); }
.ph-atlas__panel header { position: relative; padding: 18px; border-bottom: 1px solid var(--border); }
.ph-atlas__panel h2 { margin: 5px 0; font-family: 'Oswald', sans-serif; font-size: 1.4rem; letter-spacing: 0.04em; text-transform: uppercase; }
.ph-atlas__panel p { font-family: 'JetBrains Mono', monospace; font-size: 10px; line-height: 1.6; color: var(--text-secondary); }
.ph-atlas__panel header button { position: absolute; top: 12px; right: 12px; width: 28px; height: 28px; border: 1px solid var(--border); background: transparent; color: var(--text-primary); font-size: 18px; cursor: pointer; }
.ph-atlas__photos { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; padding: 10px; }
.ph-atlas__photos button { min-width: 0; padding: 0; border: 1px solid var(--border); background: transparent; color: var(--text-primary); text-align: left; cursor: pointer; }
.ph-atlas__photos button:hover { border-color: var(--text-primary); }
.ph-atlas__photos img { display: block; width: 100%; aspect-ratio: 3 / 4; object-fit: cover; }
.ph-atlas__photos span { display: block; padding: 5px; overflow: hidden; font-family: 'JetBrains Mono', monospace; font-size: 9px; text-overflow: ellipsis; white-space: nowrap; }
.ph-atlas__empty { position: absolute; left: 50%; bottom: 26px; display: flex; flex-direction: column; gap: 4px; transform: translateX(-50%); font-family: 'JetBrains Mono', monospace; font-size: 11px; letter-spacing: 0.06em; text-align: center; pointer-events: none; }
.ph-atlas__empty small { color: var(--text-secondary); font-size: 10px; }
.ph-atlas__foot { display: flex; justify-content: space-between; gap: 20px; padding: 16px 36px; border-top: 1px solid var(--border); font-family: 'JetBrains Mono', monospace; font-size: 10px; letter-spacing: 0.1em; color: var(--text-secondary); }
.ph-atlas__back { padding: 0; border: 0; background: transparent; color: var(--text-primary); font: inherit; letter-spacing: inherit; cursor: pointer; }
.ph-atlas__back:hover { text-decoration: underline; text-underline-offset: 4px; }
@media (max-width: 700px) {
  .ph-atlas__head { padding: 78px 18px 14px; }
  .ph-atlas__stats span { display: none; }
  .ph-atlas__panel { top: 10px; right: 10px; bottom: 10px; width: calc(100% - 20px); }
  .ph-atlas__foot { padding: 14px 18px; }
  .ph-atlas__foot > span { display: none; }
}
</style>
