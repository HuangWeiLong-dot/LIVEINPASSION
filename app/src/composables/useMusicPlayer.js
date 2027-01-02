// 音乐播放器。逐项对应旧 initMusicPlayer()（index.html L7934-L8184）。
//
// 状态放模块作用域（旧版是 initMusicPlayer 的闭包，生命周期等于整个页面）：
// 这样即使组件因任何原因被重新挂载，播放状态、曲目、静音状态都不会被重置。
//
// 与旧版**有意**的一处不同（站点负责人定的，别当回归改回去）：
//   起播就出声。旧版初始 audio.muted = true 且 isMuted = true，所谓自动播放其实是
//   "静音在放"，要用户自己点音量键才听得到；现在初始化即不静音。
//
// 起始曲目随机（和旧版的 Math.floor(Math.random() * length) 一致）。中间曾为了
// "进站音乐是编排的一部分"固定成第一首 Almost Nothing，2026-12-06 站点负责人
// 要求改回随机 —— 每次进站一首新的。
//
// 另外：首屏那个 ENTER 按钮的点击**就是**这里的"首次交互"（document 上的 click 监听会
// 收到它冒泡上来的事件），所以点 ENTER 即起播是有意为之，不是谁漏了 stopPropagation。
import { ref, computed } from 'vue';
import { playlist } from '../data/playlist.js';

// 播放列表现在用的是 CDN 绝对地址（https://img.liveinpassion.me/music/…，存于
// Cloudflare R2）。这里保留相对路径的兜底：旧数据 / 本地覆盖如果还写成 `music/…`，
// 按 BASE_URL 拼成站点根开头的地址，避免在 `/blogs` 这类深链接下被解析成
// `/blogs/music/…`（GitHub Pages 会回 404 的 HTML，audio 报 Format error）。
const ASSET_BASE = import.meta.env.BASE_URL || '/';
const MUSIC_CDN_BASE = 'https://img.liveinpassion.me/music/';
const IS_LOCAL_HOST = typeof location !== 'undefined'
  && /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);

function resolveTrackSrc(src) {
  let url = src;
  if (import.meta.env.DEV && IS_LOCAL_HOST && url.startsWith(MUSIC_CDN_BASE)) {
    return ASSET_BASE + 'music/' + url.slice(MUSIC_CDN_BASE.length);
  }
  if (!/^(?:[a-z][a-z0-9+.-]*:)?\/\//i.test(url) && !url.startsWith('/')) {
    url = ASSET_BASE + url;
  }
  if (IS_LOCAL_HOST && url.startsWith(MUSIC_CDN_BASE)) {
    url += (url.includes('?') ? '&' : '?') + 'local=1';
  }
  return url;
}

const currentTrackIndex = ref(0);
const isPlaying = ref(false);
const isMuted = ref(false); // 初始即不静音 —— 跟 init() 里的取值一致（见文件头第 2 条）
const volume = ref(.3);
const playerVisible = ref(false);
const playlistVisible = ref(false);
const progressPercent = ref(0);
const progressTimeText = ref('0:00');
// 拖拽进度条期间为 true：此时进度条完全由指针位置驱动，
// timeupdate 不能再往回写，否则拖到一半就被当前播放位置"拽回去"。
const isScrubbing = ref(false);

let audioEl = null;
let interactionBound = false;
// 用户点了「ENTER WITHOUT MUSIC」之后，本次会话不再自动起播。
// 手动按播放键不受影响。
let autoPlaySuppressed = false;
// 每次播放 / 暂停都 +1；旧的 play() promise 回来时如果 token 变了，
// 就不能再把 isPlaying 拨回去（否则「无音乐进入」后 UI 会又亮成暂停态）。
let playToken = 0;
let pendingPlay = false;
let playTimeout = 0;
const PLAYBACK_KEY = 'lip:music-playback-v1';
let resumeWanted = false;
let pendingSeek = null;
let knownDuration = 0;
let lastSavedAt = 0;

function readPlayback() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(PLAYBACK_KEY) || 'null');
    if (!saved || typeof saved.src !== 'string') return null;
    const index = playlist.findIndex(track => track.src === saved.src);
    if (index < 0) return null;
    return { index, position: Math.max(0, Number(saved.position) || 0),
      duration: Math.max(0, Number(saved.duration) || 0),
      volume: Number.isFinite(saved.volume) ? clampPercent(saved.volume) : .3,
      muted: saved.muted === true, playing: saved.playing === true };
  } catch { return null; }
}

function savePlayback(force = false) {
  if (!audioEl || !currentTrack.value) return;
  const now = performance.now();
  if (!force && now - lastSavedAt < 1000) return;
  lastSavedAt = now;
  try {
    sessionStorage.setItem(PLAYBACK_KEY, JSON.stringify({ src: currentTrack.value.src,
      position: Math.max(0, pendingSeek ?? (Number(audioEl.currentTime) || 0)),
      duration: knownDuration, volume: volume.value, muted: isMuted.value,
      playing: resumeWanted }));
  } catch { /* storage may be disabled */ }
}

const saveOnExit = () => savePlayback(true);
function saveOnHidden() { if (document.hidden) saveOnExit(); }


// ── 频谱分析 ────────────────────────────────────────────────────────────────
// <audio> → MediaElementSource → Analyser → destination。必须在用户交互里创建
// AudioContext（自动播放策略），所以惰性等到第一次 playTrack 再搭图。
// 曲目在 CDN 上（跨域），所以 <audio> 必须带 crossorigin="anonymous"，且 R2 的
// CORS 要放行本站 —— 否则媒体接进 Web Audio 后会被判成"跨域污染"而静音。
let audioCtx = null;
let analyser = null;
let freqData = null;
let audioGraphReady = false;

function ensureAudioGraph() {
  if (!audioEl) return null;
  if (audioGraphReady) {
    if (audioCtx && audioCtx.state !== 'running' && audioCtx.state !== 'closed') audioCtx.resume().catch(() => {});
    return analyser;
  }
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return null;
  try {
    audioCtx = new Ctx();
    const source = audioCtx.createMediaElementSource(audioEl);
    analyser = audioCtx.createAnalyser();
    analyser.fftSize = 256; // 128 个频段，够画一条柱状频谱
    analyser.smoothingTimeConstant = 0.82;
    freqData = new Uint8Array(analyser.frequencyBinCount);
    source.connect(analyser);
    // 必须接回 destination：接上 source 之后音频只会进分析器，不连出去就没有声音。
    analyser.connect(audioCtx.destination);
    audioGraphReady = true;
    if (audioCtx.state !== 'running') audioCtx.resume().catch(() => {});
  } catch {
    // 浏览器不支持 / 创建失败时保持原生播放路径，不影响听歌
    audioCtx = null;
    analyser = null;
    freqData = null;
    audioGraphReady = false;
    return null;
  }
  return analyser;
}

// 每次调用都把新的频域数据写进同一个 Uint8Array（0–255）。
function getFrequencyData() {
  if (!analyser || !freqData) return null;
  analyser.getByteFrequencyData(freqData);
  return freqData;
}

// 歌词逐帧对齐要用「此刻播到哪」，不能等 timeupdate（它只有 ~4Hz）。
function getCurrentTime() {
  return audioEl ? audioEl.currentTime : 0;
}

const currentTrack = computed(() => playlist[currentTrackIndex.value]);

function updatePlaylistUI() {
  // 旧版是命令式地逐个设置 .active 与播放指示器；新版由模板绑定完成（见 MusicPlayer.vue）
}

// 对应旧 updateProgress()
function displayProgress(time, duration) {
  progressPercent.value = duration > 0 ? clampPercent(time / duration) * 100 : 0;
  progressTimeText.value = `${Math.floor(time / 60)}:${Math.floor(time % 60).toString().padStart(2, '0')}`;
}

function onTimeUpdate() {
  if (!audioEl || pendingSeek !== null || !Number.isFinite(audioEl.duration) || !audioEl.duration) return;
  knownDuration = audioEl.duration;
  if (!isScrubbing.value) displayProgress(audioEl.currentTime, knownDuration);
  savePlayback();
}

function onLoadedMetadata() {
  if (!audioEl || audioEl.currentSrc !== audioEl.src) return;
  if (Number.isFinite(audioEl.duration)) knownDuration = audioEl.duration;
  if (pendingSeek !== null) {
    const position = knownDuration > 0 ? Math.min(pendingSeek, Math.max(0, knownDuration - .05)) : pendingSeek;
    try { audioEl.currentTime = position; } catch { /* default start position remains set */ }
    pendingSeek = null;
    displayProgress(position, knownDuration);
  }
  savePlayback(true);
}

function loadTrack(position = 0, duration = 0) {
  const track = currentTrack.value;
  if (!track || !audioEl) return;
  pendingSeek = Math.max(0, position);
  knownDuration = duration;
  displayProgress(pendingSeek, knownDuration);
  audioEl.preload = pendingSeek > 0 ? 'metadata' : 'none';
  audioEl.src = resolveTrackSrc(track.src);
  if (pendingSeek > 0) {
    try { audioEl.currentTime = pendingSeek; } catch { /* seek once metadata arrives */ }
  }
  savePlayback(true);
}

// isPlaying 只在 play() **兑现之后**才置上，不能同步置。
// 置早了就会给出一个自相矛盾的状态：音频没在放，按钮却已经是"暂停"（自动播放被策略
// 拒掉时就是这个组合）；反过来漏置则更糟 —— 进度条在走、按钮还显示"播放"，用户要点
// 两下才停得下来（旧版的自动起播正是这样，因为 tryAutoPlay 只调 play()）。
function clearPendingPlay() {
  clearTimeout(playTimeout);
  playTimeout = 0;
  pendingPlay = false;
}

function playTrack({ automatic = false } = {}) {
  if (!audioEl) return;
  resumeWanted = true;
  savePlayback(true);
  // Let the media element resume directly on refresh. A WebAudio context
  // created outside a gesture can be suspended even when media playback is allowed.
  if (!automatic) ensureAudioGraph();
  clearPendingPlay();
  const media = audioEl;
  const token = ++playToken;
  pendingPlay = true;
  // A stalled media request must not leave every later click toggling silence.
  playTimeout = setTimeout(() => {
    if (token !== playToken || !pendingPlay) return;
    pauseTrack({ preserveIntent: true });
  }, 12000);
  const failed = (error) => {
    if (token !== playToken || media !== audioEl) return;
    clearPendingPlay();
    media.pause();
    isPlaying.value = false;
    savePlayback(true);
    if (automatic && error?.name === 'NotAllowedError') {
      autoPlaySuppressed = false;
      bindAutoPlay();
    }
    if (import.meta.env.DEV) console.warn('[MusicPlayer] Playback rejected:', error?.name, error?.message);
  };
  try {
    Promise.resolve(media.play()).then(() => {
      if (token !== playToken || media !== audioEl) return;
      clearPendingPlay();
      isPlaying.value = !media.paused && !media.ended;
      if (automatic && isPlaying.value) {
        unbindAutoPlay();
        bindGraphGesture();
      }
      savePlayback(true);
    }, failed);
  } catch (error) {
    failed(error);
  }
}

function pauseTrack({ preserveIntent = false, persist = true } = {}) {
  if (!preserveIntent) resumeWanted = false;
  playToken += 1;
  clearPendingPlay();
  if (audioEl) audioEl.pause();
  isPlaying.value = false;
  if (persist) savePlayback(true);
}

function onMediaPause() {
  if (audioEl?.paused && !pendingPlay) isPlaying.value = false;
}

function onMediaPlaying() {
  if (audioEl && !audioEl.paused && !audioEl.ended) { isPlaying.value = true; savePlayback(true); }
}

function onMediaError() {
  if (!audioEl?.error) return;
  pauseTrack({ preserveIntent: true });
}

function prevTrack() {
  const resume = resumeWanted || isPlaying.value || pendingPlay;
  currentTrackIndex.value = (currentTrackIndex.value - 1 + playlist.length) % playlist.length;
  loadTrack();
  if (resume) playTrack();
}

function nextTrack(forcePlay = false) {
  const resume = forcePlay === true || resumeWanted || isPlaying.value || pendingPlay;
  currentTrackIndex.value = (currentTrackIndex.value + 1) % playlist.length;
  loadTrack();
  if (resume) playTrack();
}

function selectTrack(index) {
  suppressAutoPlay();
  currentTrackIndex.value = index;
  loadTrack();
  playTrack();
}

function bindAutoPlay() {
  if (interactionBound || autoPlaySuppressed) return;
  interactionBound = true;
  document.addEventListener('click', tryAutoPlay);
  document.addEventListener('touchstart', tryAutoPlay);
  document.addEventListener('keydown', tryAutoPlay);
}
function unbindAutoPlay() {
  document.removeEventListener('click', tryAutoPlay);
  document.removeEventListener('touchstart', tryAutoPlay);
  document.removeEventListener('keydown', tryAutoPlay);
  interactionBound = false;
}
function suppressAutoPlay() {
  unbindAutoPlay();
  autoPlaySuppressed = true;
}
function unbindGraphGesture() {
  document.removeEventListener('pointerdown', activateGraph);
  document.removeEventListener('keydown', activateGraph);
}
function activateGraph(event) {
  if (!audioEl || audioEl.paused || event?.target?.closest?.('[data-playback-control]')) return;
  unbindGraphGesture();
  ensureAudioGraph();
}
function bindGraphGesture() {
  if (audioGraphReady) return;
  document.addEventListener('pointerdown', activateGraph);
  document.addEventListener('keydown', activateGraph);
}

function togglePlay() {
  if (!audioEl) return;
  suppressAutoPlay();
  // Media may report unpaused while the sound graph is suspended. Restore it
  // instead of treating the first recovery click as a pause.
  if (!audioEl.paused && !audioEl.ended) {
    if (!pendingPlay && audioCtx && audioCtx.state !== 'running' && audioCtx.state !== 'closed') {
      ensureAudioGraph();
      return;
    }
    pauseTrack();
    return;
  }
  if (audioEl.error) audioEl.load();
  playTrack();
}

function togglePlayer() {
  playerVisible.value = !playerVisible.value;
  // 旧版：播放器显示时自动打开播放列表，隐藏时一并收起
  if (playerVisible.value) {
    playlistVisible.value = true;
  } else {
    playlistVisible.value = false;
  }
}

function togglePlaylist() {
  playlistVisible.value = !playlistVisible.value;
}

function toggleMute() {
  isMuted.value = !isMuted.value;
  if (audioEl) audioEl.muted = isMuted.value;
  savePlayback(true);
}

function onMediaVolume(){
  if(!audioEl)return;
  volume.value=audioEl.volume;isMuted.value=audioEl.muted;
  savePlayback(true);
}
function updateVolume(value) {
  const next=clampPercent(Number(value));
  volume.value=next;
  if(audioEl)audioEl.volume=next;
  if(next===0){if(!isMuted.value)toggleMute();}
  else if(isMuted.value)toggleMute();
  savePlayback(true);
}

function clampPercent(percent) {
  if (!Number.isFinite(percent)) return 0;
  return Math.min(1, Math.max(0, percent));
}

function seek(percent) {
  if (!audioEl || !audioEl.duration) return;
  audioEl.currentTime = clampPercent(percent) * audioEl.duration;
  pendingSeek = null;
  savePlayback(!isScrubbing.value);
}

// 只把进度条和时间文本画到指针位置，不动音频。拖拽期间用它给出即时反馈。
function previewProgress(percent) {
  const p = clampPercent(percent);
  progressPercent.value = p * 100;
  if (audioEl && audioEl.duration) {
    const t = p * audioEl.duration;
    progressTimeText.value = `${Math.floor(t / 60)}:${Math.floor(t % 60).toString().padStart(2, '0')}`;
  }
}

// 拖拽三件套。按下就立即跳（单击等同于按下即释放），移动时音频同步跟随，
// 这样松手前后听到的和看到的是同一个位置；isScrubbing 期间屏蔽 timeupdate，
// 避免进度条被"当前播放位置"往回拽。
function beginScrub(percent) {
  isScrubbing.value = true;
  previewProgress(percent);
  seek(percent);
}

function scrubTo(percent) {
  if (!isScrubbing.value) return;
  previewProgress(percent);
  seek(percent);
}

function endScrub(percent) {
  if (!isScrubbing.value) return;
  previewProgress(percent);
  seek(percent);
  isScrubbing.value = false;
  savePlayback(true);
}

// 首次用户交互后开始播放一次（自动播放策略的绕行方案）。
// 走 playTrack 而不是自己 play()，播放状态才会跟着一起置上。
function tryAutoPlay(event) {
  // 键盘 Enter 落在「ENTER WITHOUT MUSIC」上时，document 的 keydown 会先于
  // click 到达这里。按目标元素判断，直接取消，不能让这声 Enter 起播。
  const target = event?.target;
  if (target?.closest?.('[data-playback-control]') || document.querySelector('.brand:not(.is-gone)')) return;
  const noMusic = !!(target && target.closest && target.closest('[data-no-music]'));
  if (noMusic || !audioEl || autoPlaySuppressed) {
    cancelAutoPlay();
    return;
  }
  unbindAutoPlay();
  playTrack();
}

// 「ENTER WITHOUT MUSIC」：取消首次交互自动起播，并且把**已经因为别处的
// 点击而起播**的那一首真正暂停掉。之后用户仍然可以自己点播放键。
function cancelAutoPlay() {
  suppressAutoPlay();
  pauseTrack();
}

function startEntryAudio(enabled){
  if(!enabled){cancelAutoPlay();return;}
  // Run inside the explicit ENTER gesture, never on the preference controls.
  suppressAutoPlay();playTrack();
}

export function useMusicPlayer() {
  function init(el) {
    audioEl = el;
    if (!audioEl) return;
    audioEl.addEventListener('pause', onMediaPause);
    audioEl.addEventListener('playing', onMediaPlaying);
    audioEl.addEventListener('error', onMediaError);
    audioEl.addEventListener('volumechange',onMediaVolume);
    audioEl.addEventListener('loadedmetadata',onLoadedMetadata);
    window.addEventListener('pagehide', saveOnExit);
    document.addEventListener('visibilitychange', saveOnHidden);
    const saved = readPlayback();
    resumeWanted = saved?.playing === true;
    autoPlaySuppressed = !!saved && !resumeWanted;
    currentTrackIndex.value = saved?.index ?? Math.floor(Math.random() * playlist.length);
    volume.value = saved?.volume ?? .3;
    isMuted.value = saved?.muted ?? false;
    audioEl.volume = volume.value;
    audioEl.muted = isMuted.value;
    loadTrack(saved?.position ?? 0, saved?.duration ?? 0);
    updatePlaylistUI();
    // A paused or silent entry stays paused. A playing session resumes when
    // allowed, otherwise the first permitted user gesture resumes it in place.
    if (resumeWanted) playTrack({ automatic: true });
    else if (!saved) bindAutoPlay();
  }

  function dispose() {
    savePlayback(true);
    unbindAutoPlay();
    unbindGraphGesture();
    window.removeEventListener('pagehide', saveOnExit);
    document.removeEventListener('visibilitychange', saveOnHidden);
    audioEl?.removeEventListener('pause', onMediaPause);
    audioEl?.removeEventListener('playing', onMediaPlaying);
    audioEl?.removeEventListener('error', onMediaError);
    audioEl?.removeEventListener('volumechange',onMediaVolume);
    audioEl?.removeEventListener('loadedmetadata',onLoadedMetadata);
    pauseTrack({ preserveIntent: true, persist: false });
    audioEl = null;
    audioCtx?.close().catch(() => {});
    audioCtx = null;
    analyser = null;
    freqData = null;
    audioGraphReady = false;
  }

  return {
    playlist,
    currentTrack,
    currentTrackIndex,
    isPlaying,
    isMuted,
    volume,
    playerVisible,
    playlistVisible,
    progressPercent,
    progressTimeText,
    onTimeUpdate,
    init,
    dispose,
    cancelAutoPlay,
    startEntryAudio,
    selectTrack,
    togglePlay,
    togglePlayer,
    togglePlaylist,
    toggleMute,
    updateVolume,
    prevTrack,
    nextTrack,
    seek,
    isScrubbing,
    beginScrub,
    scrubTo,
    endScrub,
    getFrequencyData,
    getCurrentTime,
  };
}
