<script setup>
import { computed, nextTick, onBeforeUnmount, onDeactivated, ref } from 'vue';
import { useMusicPlayer } from '../composables/useMusicPlayer.js';
import { useTheme } from '../composables/useTheme.js';
import { coverFor } from '../data/recordArt.js';
import {blockCursorPortal} from '../composables/useBlockCursor.js';

const { playlist, currentTrackIndex, isPlaying, selectTrack, togglePlay } = useMusicPlayer();
const { isDark } = useTheme();
const dialog = ref(null);
const selected = ref(null);
const preview = ref(null);
const records = [];
playlist.forEach((track, index) => {
  const cover = coverFor(track);
  let record = records.find(item => item.cover === cover);
  if (!record) {
    record = { cover, artist: track.artist, tracks: [] };
    records.push(record);
  }
  record.tracks.push({ title: track.title, index });
});
const current = computed(() => records.find(r => r.tracks.some(t => t.index === currentTrackIndex.value)));
const detail = computed(() => preview.value || current.value);

let anchor;
let observer;
function raiseCursor(){
  // The modal and its descendants are the browser's native top layer. Move
  // the actual singleton cursor inside it instead of opening a second top
  // layer (which would make the modal's hit testing inert).
  blockCursorPortal.value=dialog.value;
}
function lowerCursor(){if(blockCursorPortal.value===dialog.value)blockCursorPortal.value=null;}
function positionPicker() {
  const panel = dialog.value;
  if (!panel?.open || !anchor) return;
  const deck = anchor.getBoundingClientRect();
  const edge = 12;
  const width = document.documentElement.clientWidth;
  const center = deck.left + deck.width / 2;
  const left = Math.max(edge, Math.min(center - panel.offsetWidth / 2, width - panel.offsetWidth - edge));
  // Anchor the bottom edge so switching between covers and tracks grows upwards.
  const bottom = Math.round(window.innerHeight - deck.top + 12);
  panel.style.left = Math.round(left) + 'px';
  panel.style.bottom = bottom + 'px';
  panel.style.maxHeight = Math.max(0, window.innerHeight - bottom - edge) + 'px';
}
function stopFollowing() {
  lowerCursor();
  observer?.disconnect();
  observer = null;
  window.removeEventListener('resize', positionPicker);
  window.visualViewport?.removeEventListener('resize', positionPicker);
  anchor = null;
}
function open(deck) {
  stopFollowing();
  anchor = deck;
  preview.value = null;
  selected.value = null;
  dialog.value.showModal();
  raiseCursor();
  positionPicker();
  observer = new ResizeObserver(positionPicker);
  observer.observe(deck);
  observer.observe(dialog.value);
  window.addEventListener('resize', positionPicker);
  window.visualViewport?.addEventListener('resize', positionPicker);
}
function play(index) {
  if (index === currentTrackIndex.value) {
    if (!isPlaying.value) togglePlay();
  } else selectTrack(index);
  dialog.value.close();
}
async function choose(record) {
  if (record.tracks.length === 1) return play(record.tracks[0].index);
  selected.value = record;
  await nextTick();
  const tracks = dialog.value.querySelector('.tracks');
  (tracks.querySelector('[aria-current=true]') || tracks.firstElementChild).focus();
}
async function back() {
  const cover = selected.value.cover;
  selected.value = null;
  await nextTick();
  dialog.value.querySelectorAll('.sleeve')[records.findIndex(r => r.cover === cover)]?.focus();
}
onDeactivated(() => {
  dialog.value?.close();
  stopFollowing();
});
onBeforeUnmount(stopFollowing);
defineExpose({ open });
</script>

<template>
  <dialog ref="dialog" data-playback-control class="records" :class="{ dim: isDark }" aria-labelledby="records-heading" @close="stopFollowing"
    @click.stop="$event.target === dialog && dialog.close()" @keydown.stop @touchstart.stop>
    <section>
      <header>
        <button v-if="selected" class="icon" aria-label="Back to records" @click="back">←</button>
        <h2 id="records-heading">{{ selected ? selected.artist : 'Pick a record' }}</h2>
        <button class="icon" aria-label="Close records" autofocus @click="dialog.close()">×</button>
      </header>
      <template v-if="!selected">
        <div class="sleeves" @mouseleave="preview = null">
          <button v-for="record in records" :key="record.cover" class="sleeve"
            :aria-label="record.artist + ' — ' + record.tracks.map(t => t.title).join(', ')"
            :aria-current="record.cover === current.cover"
            @mouseenter="preview = record" @focus="preview = record" @click="choose(record)">
            <img :src="record.cover" alt="">
            <span v-if="record.cover === current.cover && isPlaying" class="playing">▮▮</span>
          </button>
          <div class="detail">
            <small>{{ preview ? 'Selected' : isPlaying ? 'Now playing' : 'On deck' }}</small>
            <strong>{{ preview ? (detail.tracks.length === 1 ? detail.tracks[0].title : detail.artist) : playlist[currentTrackIndex].title }}</strong>
            <span>{{ preview && detail.tracks.length > 1 ? detail.tracks.length + ' tracks' : detail.artist }}</span>
          </div>
        </div>
        <div class="totals"><span>LIVEINPASSION</span>{{ records.length }} records / {{ playlist.length }} tracks</div>
      </template>
      <template v-else>
        <div class="album"><img :src="selected.cover" alt=""><small>{{ selected.tracks.length }} tracks</small></div>
        <div class="tracks">
          <button v-for="song in selected.tracks" :key="song.index" class="track"
            :aria-current="song.index === currentTrackIndex" @click="play(song.index)">
            <small>{{ String(song.index + 1).padStart(2,'0') }}</small>{{ song.title }}
          </button>
        </div>
      </template>
      <p class="record-notice">Personal listening only · No redistribution</p>
    </section>
  </dialog>
</template>

<style scoped>
.records {
  --paper: #f9f9f8; --ink: #181818; --rule: #0003;
  position: fixed; inset: auto; margin: 0; padding: 0; box-sizing: border-box;pointer-events:auto;
  width: min(326px, 100vw - 24px); overflow-y: auto; overscroll-behavior: contain;
  background: var(--paper); color: var(--ink); border: 1px solid var(--rule);
  border-radius: 0; box-shadow: 0 6px 18px #0002, 0 1px 4px #0001;
  font: 14px/1.35 Arial,sans-serif; text-align: left;
}
.records.dim { --paper: #191a1b; --ink: #fafafa; --rule: #fff3; }
.records::backdrop { background: transparent; cursor: inherit; }
.records[open] { animation: appear .23s ease-out; }
@keyframes appear { from { opacity: 0; } }
:global(html.is-block-cursor:has(.records[open]) .records::backdrop) { cursor: none; }
section { padding: 15px; }
header, .totals, .album, .track { display: flex; align-items: center; gap: 10px; }
header { margin-bottom: 13px; }
h2 { margin: 0 auto 0 0; font: 600 21px/1.2 Oswald,sans-serif; letter-spacing: .055em; text-transform: uppercase; }
button { padding: 0; border: 0; background: none; color: inherit; font: inherit; text-align: left; }
button:focus-visible { outline: 2px solid currentColor; outline-offset: 2px; }
.icon { width: 30px; height: 30px; font: 24px/1 Arial,sans-serif; text-align: center; }
.icon:hover, .track:hover, .track[aria-current=true] { color: var(--paper); background: var(--ink); }
.sleeves { display: grid; grid-template-columns: repeat(3,1fr); gap: 7px; }
.sleeve { position: relative; aspect-ratio: 1; transition: transform .2s; }
img { display: block; width: 100%; aspect-ratio: 1; object-fit: cover; filter: grayscale(1); }
.sleeve:hover, .sleeve:focus-visible { transform: translateY(-3px); box-shadow: 0 2px 5px #0002; }
.playing { position: absolute; bottom: 4px; right: 4px; padding: 4px; font-size: 9px; background: #111; color: white; }
.detail { grid-column: span 2; display: flex; flex-direction: column; justify-content: center; padding-left: 7px; }
.detail span { font-size: 12px; opacity: .75; }
strong { margin: 4px 0 1px; }
small, .totals { font: 11px/1.3 monospace; }
small { text-transform: uppercase; letter-spacing: .07em; opacity: .72; }
.totals { justify-content: space-between; margin-top: 14px; padding-top: 12px; border-top: 1px solid var(--rule); }
.record-notice{margin:10px 0 0;font:400 8px/1.35 'JetBrains Mono',monospace;letter-spacing:.035em;text-transform:uppercase;opacity:.48;text-align:right}
.totals span { font: 500 12px Oswald,sans-serif; letter-spacing: .15em; }
.album { margin-bottom: 12px; }
.album img { width: 64px; }
.tracks { max-height: min(34svh,278px); overflow-y: auto; overscroll-behavior: contain; }
.track { width: 100%; border-top: 1px solid var(--rule); min-height: 42px; padding: 6px; }
.track:focus-visible { outline-offset: -3px; }
@media (prefers-reduced-motion: reduce) { .records[open], .sleeve { transition: none; animation: none; } }
</style>


