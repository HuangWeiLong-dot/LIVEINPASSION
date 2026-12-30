<script setup>
// 常驻播放器，路由切换时保留音频与歌词读取。
import { onMounted, onUnmounted, ref } from 'vue';
import { useMusicPlayer } from '../composables/useMusicPlayer.js';
import { useLyrics } from '../composables/useLyrics.js';
import { ICONS } from '../data/assets.js';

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
  <!-- 悬浮开关已挪进头部（AppHeader 的 LOGO 工具条 / 汉堡），这里只留遮罩和播放器本体。 -->
  <div class="player-overlay" id="playerOverlay" :class="{ visible: playerVisible }" @click="togglePlayer"></div>

  <div class="music-player" id="musicPlayer" :class="{ visible: playerVisible }">
    <!-- crossorigin 必须开：音频在 CDN（img.liveinpassion.me），频谱要把 <audio>
         接进 Web Audio 分析；不声明 CORS 的话，跨域媒体在 MediaElementSource 之后
         输出会被静音，分析器也只会拿到 0。R2 桶的 CORS 已放行本站与本地开发地址。 -->
    <audio id="audioPlayer" ref="audioRef" preload="auto" crossorigin="anonymous" @timeupdate="onTimeUpdate" @ended="nextTrack"></audio>

    <!-- 播放器控制栏 -->
    <div class="player-bar">
      <div class="player-left">
        <button class="player-btn" id="playerPrev" aria-label="Previous" @click="prevTrack">
          <img :src="ICONS.rewind" alt="Previous">
        </button>
        <button class="player-play-btn" id="playerPlay" aria-label="Play" @click="togglePlay">
          <img class="play-icon" :src="ICONS.play" alt="Play" :style="{ display: isPlaying ? 'none' : 'block' }">
          <img class="pause-icon" :src="ICONS.pause" alt="Pause" :style="{ display: isPlaying ? 'block' : 'none' }">
        </button>
        <button class="player-btn" id="playerNext" aria-label="Next" @click="nextTrack">
          <img :src="ICONS.forward" alt="Next">
        </button>
      </div>

      <div class="player-info">
        <div class="player-title" id="playerTitle">{{ currentTrack ? currentTrack.title : '' }}</div>
        <div class="player-artist" id="playerArtist">{{ currentTrack ? currentTrack.artist : '' }}</div>
      </div>

      <div class="player-progress">
        <div
          class="progress-track"
          id="progressTrack"
          ref="progressTrackRef"
          :class="{ 'is-scrubbing': isScrubbing }"
          @pointerdown="onScrubStart"
          @pointermove="onScrubMove"
          @pointerup="onScrubEnd"
          @pointercancel="onScrubEnd"
        >
          <div class="progress-fill" id="progressFill" :style="{ width: progressPercent + '%' }"></div>
        </div>
        <span class="progress-time" id="progressTime">{{ progressTimeText }}</span>
      </div>

      <div class="player-right">
        <button class="player-btn" id="playerVolume" aria-label="Toggle mute" @click="toggleMute">
          <svg class="volume-on" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" :style="{ display: isMuted ? 'none' : 'block' }">
            <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon>
            <path d="M19.07 4.93a10 10 0 0 1 0 14.14M15.54 8.46a5 5 0 0 1 0 7.07"></path>
          </svg>
          <svg class="volume-off" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" :style="{ display: isMuted ? 'block' : 'none' }">
            <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon>
            <line x1="23" y1="9" x2="17" y2="15"></line>
            <line x1="17" y1="9" x2="23" y2="15"></line>
          </svg>
        </button>
        <input type="range" class="volume-slider" id="volumeSlider" min="0" max="1" step="0.01" :value="0.3" @input="updateVolume(parseFloat($event.target.value))">
        <button class="player-btn playlist-toggle" id="playlistToggle" :class="{ active: playlistVisible }" aria-label="Toggle playlist" @click="togglePlaylist">
          <img :src="ICONS.playlist" alt="Playlist">
        </button>
      </div>
    </div>

    <!-- 播放列表 -->
    <div class="player-playlist" id="playerPlaylist" :class="{ visible: playlistVisible }">
      <div class="playlist-header">
        <span class="playlist-title">Playlist</span>
        <span class="playlist-count" id="playlistCount">{{ playlist.length }} songs</span>
      </div>
      <div class="playlist-items" id="playlistItems">
        <div
          v-for="(track, index) in playlist"
          :key="track.src"
          class="playlist-item"
          :class="{ active: index === currentTrackIndex }"
          :data-index="index"
          @click="selectTrack(index)"
        >
          <span class="playlist-item-number">{{ index + 1 }}</span>
          <div class="playlist-item-info">
            <div class="playlist-item-title">{{ track.title }}</div>
            <div class="playlist-item-artist">{{ track.artist }}</div>
          </div>
          <div class="playlist-item-playing" :style="{ display: isPlaying && index === currentTrackIndex ? 'flex' : 'none' }">
            <span class="wave"></span>
            <span class="wave"></span>
            <span class="wave"></span>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
