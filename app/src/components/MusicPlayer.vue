<script setup>
// 常驻播放器，路由切换时保留音频与歌词读取。
import { onMounted, onUnmounted, ref } from 'vue';
import { useMusicPlayer } from '../composables/useMusicPlayer.js';
import { useLyrics } from '../composables/useLyrics.js';

const {
  playlist,
  currentTrack,
  currentTrackIndex,
  isPlaying,
  isMuted,
  playerVisible,
  playlistVisible,
  progressPercent,
  progressTimeText,
  onTimeUpdate,
  init,
  dispose,
  selectTrack,
  togglePlay,
  togglePlayer,
  togglePlaylist,
  toggleMute,
  updateVolume,
  volume,
  prevTrack,
  nextTrack,
  isScrubbing,
  beginScrub,
  scrubTo,
  endScrub,
  getCurrentTime,
} = useMusicPlayer();

const { dispose: disposeLyrics } = useLyrics({
  currentTrack, playerVisible, isPlaying, getCurrentTime,
});

const audioRef = ref(null);
const progressTrackRef = ref(null);
function setVolume(event){updateVolume(Number(event.target.value));}
onMounted(() => init(audioRef.value));
onUnmounted(() => {
  disposeLyrics();
  dispose();
});

// 进度条用 Pointer Events 做拖拽，不用 click：click 只在按下和松手落在同一个
// 元素上时才触发，往轨道外面一拖、松手时就没有 seek，进度条随即被 timeupdate
// 拉回原处 —— 也就是"拖动后重置"。pointer capture 能让轨道收全整段手势。
function percentAt(clientX) {
  const rect = progressTrackRef.value.getBoundingClientRect();
  if (!rect.width) return 0;
  return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
}

function onScrubStart(e) {
  // 鼠标只接左键；触控 / 手写笔的 button 是 0。多指时忽略后按下的那根。
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  if (isScrubbing.value) return;
  e.preventDefault();
  progressTrackRef.value.setPointerCapture?.(e.pointerId);
  beginScrub(percentAt(e.clientX));
}

function onScrubMove(e) {
  if (!isScrubbing.value) return;
  scrubTo(percentAt(e.clientX));
}

function onScrubEnd(e) {
  if (!isScrubbing.value) return;
  endScrub(percentAt(e.clientX));
  if (progressTrackRef.value.hasPointerCapture?.(e.pointerId)) {
    progressTrackRef.value.releasePointerCapture(e.pointerId);
  }
}
</script>

<template>
  <div class="player-overlay record-veil" id="playerOverlay" :class="{visible:playerVisible}" @click="togglePlayer"></div>
  <div class="music-player record-player" id="musicPlayer" :class="{visible:playerVisible,'is-playing':isPlaying}" role="dialog" aria-label="Sound player">
    <audio id="audioPlayer" ref="audioRef" preload="none" crossorigin="anonymous" @timeupdate="onTimeUpdate" @ended="nextTrack(true)"></audio>
    <header class="record-top"><span>SOUND</span><button type="button" aria-label="Close player" @click="togglePlayer">×</button></header>
    <div class="record-now">
      <div class="record-text">
        <div class="record-index">{{String(currentTrackIndex+1).padStart(2,'0')}} / {{String(playlist.length).padStart(2,'0')}}</div>
        <div id="playerTitle" class="record-title">{{currentTrack?.title||'Silence'}}</div>
        <div id="playerArtist" class="record-artist">{{currentTrack?.artist||''}}</div>
      </div>
    </div>
    <div class="record-progress">
      <div ref="progressTrackRef" id="progressTrack" class="record-track" :class="{'is-scrubbing':isScrubbing}"
        @pointerdown="onScrubStart" @pointermove="onScrubMove" @pointerup="onScrubEnd" @pointercancel="onScrubEnd" role="slider" aria-label="Track progress" :aria-valuenow="Math.round(progressPercent)" aria-valuemin="0" aria-valuemax="100">
        <div id="progressFill" class="record-fill" :style="{width:progressPercent+'%'}"></div>
      </div>
      <span id="progressTime">{{progressTimeText}}</span>
    </div>
    <div class="record-controls">
      <div class="record-transport">
        <button id="playerPrev" type="button" aria-label="Previous" @click="prevTrack"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M5 5h2v14H5zm3 7 11-7v14z"/></svg></button>
        <button id="playerPlay" type="button" data-playback-control class="record-play" :aria-label="isPlaying?'Pause':'Play'" @click="togglePlay">
          <svg v-if="isPlaying" viewBox="0 0 24 24" fill="currentColor"><path d="M7 5h4v14H7zm6 0h4v14h-4z"/></svg>
          <svg v-else viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l12-7z"/></svg>
        </button>
        <button id="playerNext" type="button" aria-label="Next" @click="nextTrack"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M17 5h2v14h-2zM5 5l11 7-11 7z"/></svg></button>
      </div>
      <div class="record-volume">
        <button id="playerVolume" type="button" :aria-label="isMuted?'Unmute':'Mute'" @click="toggleMute">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M4 9h4l5-4v14l-5-4H4z"/><path v-if="!isMuted" d="M16 9q4 3 0 6m3-9q6 6 0 12"/><path v-else d="m16 9 5 6m0-6-5 6"/></svg>
        </button>
        <input id="volumeSlider" type="range" min="0" max="1" step=".01" :value="volume" aria-label="Volume" @input="setVolume">
      </div>
      <button id="playlistToggle" class="record-list-toggle" type="button" :aria-expanded="playlistVisible" @click="togglePlaylist">TRACKS <span>{{playlistVisible?'−':'+'}}</span></button>
    </div>
    <div id="playerPlaylist" class="record-queue" :class="{'is-open':playlistVisible}">
      <div class="record-queue-inner">
        <div id="playlistItems" class="record-list">
          <button v-for="(track,index) in playlist" :key="track.src" class="record-row" :class="{current:index===currentTrackIndex}" type="button" :data-index="index" :aria-current="index===currentTrackIndex?'true':null" @click="selectTrack(index)">
            <span class="record-row-number">{{String(index+1).padStart(2,'0')}}</span>
            <span class="record-row-title">{{track.title}}</span><span class="record-row-artist">{{track.artist}}</span>
            <span class="record-row-state">{{index===currentTrackIndex?'●':''}}</span>
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.record-veil{background:#0008;backdrop-filter:blur(7px)}
.music-player.record-player{
  --player-paper:var(--bg);--player-ink:var(--text-primary);--player-soft:color-mix(in srgb,var(--text-primary) 45%,transparent);
  top:50%;left:50%;width:min(462px,calc(100vw - 36px));max-width:none;max-height:calc(100svh - 36px);
  overflow:auto;scrollbar-width:none;padding:24px 28px 18px;border:0;border-radius:0;background:var(--player-paper);color:var(--player-ink);
  box-shadow:0 12px 70px #0005;transform:translate(-50%,-46%);transition:opacity .4s ease,transform .5s cubic-bezier(.2,.7,.2,1);
}
.music-player.record-player.visible{transform:translate(-50%,-50%);opacity:1}
.record-player button{border-radius:0;font:inherit;color:inherit;cursor:pointer;background:none;border:0;padding:0}
.record-player button:focus-visible,.record-player input:focus-visible{outline:1px solid currentColor;outline-offset:4px}
.record-top{display:flex;align-items:center;justify-content:space-between;font:400 10px/1 'JetBrains Mono',monospace;letter-spacing:.19em}
.record-top button{font:300 24px/1 'Poppins',sans-serif;color:var(--player-soft)}
.record-now{display:block;min-width:0;padding:23px 0 25px}

.record-index{font:400 10px/1 'JetBrains Mono',monospace;color:var(--player-soft);letter-spacing:.08em;margin-bottom:9px}
.record-title{font:400 clamp(21px,4vw,29px)/1.12 'Poppins',sans-serif;letter-spacing:-.045em;overflow-wrap:anywhere}
.record-artist{font:400 12px/1.45 'Poppins',sans-serif;color:var(--player-soft);margin-top:4px}
.record-progress{display:flex;align-items:center;gap:14px;font:400 10px/1 'JetBrains Mono',monospace;color:var(--player-soft)}
.record-track{position:relative;flex:1;height:24px;cursor:ew-resize;touch-action:none;display:flex;align-items:center}
.record-track:before{content:'';height:1px;width:100%;background:color-mix(in srgb,var(--player-ink) 19%,transparent);position:absolute}
.record-fill{position:absolute;height:2px;background:var(--player-ink);min-width:1px;max-width:100%}
.record-fill:after{content:'';position:absolute;right:0;top:50%;width:5px;height:5px;transform:translate(50%,-50%);background:var(--player-ink)}
.record-controls{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 0 19px}
.record-transport,.record-volume{display:flex;align-items:center;gap:12px}
.record-controls svg{display:block;width:18px;height:18px}
.record-transport button{width:26px;height:30px;display:grid;place-items:center}
.record-transport .record-play{width:38px;height:38px;background:var(--player-ink);color:var(--player-paper);border-radius:0}
.record-volume input{width:66px;accent-color:var(--player-ink);height:2px;cursor:ew-resize;appearance:none;background:color-mix(in srgb,var(--player-ink) 35%,transparent);border-radius:0}
.record-volume input::-webkit-slider-thumb{appearance:none;width:9px;height:9px;background:var(--player-ink);border:0;border-radius:0}
.record-volume input::-moz-range-thumb{width:9px;height:9px;background:var(--player-ink);border:0;border-radius:0}
.record-list-toggle{font:400 10px/1 'JetBrains Mono',monospace!important;letter-spacing:.08em;color:var(--player-soft)!important;white-space:nowrap}
.record-list-toggle span{font-size:15px;margin-left:4px;color:var(--player-ink)}
.record-queue{display:grid;grid-template-rows:0fr;transition:grid-template-rows .38s cubic-bezier(.2,.7,.2,1)}
.record-queue.is-open{grid-template-rows:1fr}
.record-queue-inner{overflow:hidden}
.record-list{max-height:250px;overflow:auto;scrollbar-width:none}
.record-row{display:grid;grid-template-columns:20px minmax(0,1fr) minmax(0,88px) 8px;gap:10px;align-items:center;width:100%;text-align:left;padding:9px 0!important;opacity:.66;transition:opacity .25s}
.record-row:hover,.record-row.current{opacity:1}
.record-row-number,.record-row-artist,.record-row-state{font:400 10px/1.4 'JetBrains Mono',monospace}
.record-row-title{font:400 12px/1.4 'Poppins',sans-serif;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.record-row-artist{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;text-align:right;color:var(--player-soft)}
.record-row-state{font-size:7px;text-align:right}
@media(max-width:480px){.music-player.record-player{padding:19px 20px 14px} .record-now{padding:20px 0}.record-volume{gap:5px}.record-volume input{width:46px}.record-transport{gap:4px}.record-row{grid-template-columns:18px minmax(0,1fr) minmax(0,68px) 7px;gap:7px}}
@media(prefers-reduced-motion:reduce){.record-player,.record-queue{transition:none;animation:none!important}}
</style>
