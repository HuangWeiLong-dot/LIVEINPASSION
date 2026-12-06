// 首页线索板音效：WebAudio 现场合成，零外部资源（参考站是 Howler + mp3，
// 我们没有音频资产，用振荡器/噪声缓冲等价复刻：背景 drone、whoosh、纸张
// 点击/悬停、手电闪烁、失误 buzz、成功和弦、完成和弦）。
// 浏览器自动播放策略：AudioContext 在首次用户手势才创建/恢复。

let ctx = null;
let master = null;
let bgGain = null;
let noiseBuf = null;

function ensure() {
  if (typeof window === 'undefined') return false;
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = 0.55;
    master.connect(ctx.destination);
  }
  if (ctx.state === 'suspended') ctx.resume();
  return true;
}

function noise() {
  if (!noiseBuf) {
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  const src = ctx.createBufferSource();
  src.buffer = noiseBuf;
  src.loop = true;
  return src;
}

function env(gain, t0, peak, attack, decay) {
  gain.gain.setValueAtTime(0.0001, t0);
  gain.gain.exponentialRampToValueAtTime(Math.max(peak, 0.0002), t0 + attack);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + attack + decay);
}

const rand = (a, b) => a + Math.random() * (b - a);

export function useBoardAudio() {
  // 首次手势调用：建上下文 + 起背景循环
  function unlock() {
    if (!ensure()) return;
    if (!bgGain) {
      bgGain = ctx.createGain();
      bgGain.gain.value = 0.05;
      bgGain.connect(master);
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 210;
      lp.connect(bgGain);
      // 双振荡器微微失谐的低频 drone
      for (const [f, type, g] of [[55, 'sawtooth', 0.5], [82.4, 'triangle', 0.35], [110.3, 'sine', 0.22]]) {
        const o = ctx.createOscillator();
        o.type = type;
        o.frequency.value = f;
        const og = ctx.createGain();
        og.gain.value = g;
        o.connect(og).connect(lp);
        o.start();
      }
      // 缓慢 LFO 让 drone 呼吸
      const lfo = ctx.createOscillator();
      lfo.frequency.value = 0.07;
      const lfoG = ctx.createGain();
      lfoG.gain.value = 60;
      lfo.connect(lfoG).connect(lp.frequency);
      lfo.start();
    }
    if (bgGain.gain.value < 0.04) bgGain.gain.setTargetAtTime(0.05, ctx.currentTime, 0.4);
  }

  // 成功时把背景 duck 掉（参考站 500ms duck 到 0）
  function duck() {
    if (bgGain) bgGain.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.18);
  }

  function unduck() {
    if (bgGain) bgGain.gain.setTargetAtTime(0.05, ctx.currentTime, 0.5);
  }

  // 拖拽 whoosh：带通扫频的噪声掠过
  function whoosh() {
    if (!ensure()) return;
    const t = ctx.currentTime;
    const src = noise();
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 1.1;
    bp.frequency.setValueAtTime(360, t);
    bp.frequency.exponentialRampToValueAtTime(1500, t + 0.26);
    const g = ctx.createGain();
    env(g, t, 0.14, 0.04, 0.24);
    src.connect(bp).connect(g).connect(master);
    src.start(t);
    src.stop(t + 0.35);
  }

  // 纸张点击：短促高频噪声
  function paperClick() {
    if (!ensure()) return;
    const t = ctx.currentTime;
    const src = noise();
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 1700;
    const g = ctx.createGain();
    env(g, t, 0.22, 0.004, 0.055);
    src.connect(hp).connect(g).connect(master);
    src.start(t);
    src.stop(t + 0.09);
  }

  // 板面空点击：比 UI 更闷的一声
  function boardClick() {
    if (!ensure()) return;
    const t = ctx.currentTime;
    const src = noise();
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 900;
    const g = ctx.createGain();
    env(g, t, 0.09, 0.004, 0.08);
    src.connect(lp).connect(g).connect(master);
    src.start(t);
    src.stop(t + 0.12);
  }

  // 纸张悬停：更轻的随机 tick
  let lastHover = 0;
  function hoverTick() {
    if (!ensure()) return;
    const t = ctx.currentTime;
    if (t - lastHover < 0.12) return;
    lastHover = t;
    const src = noise();
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 2.4;
    bp.frequency.value = rand(2400, 4200);
    const g = ctx.createGain();
    env(g, t, 0.06, 0.003, 0.035);
    src.connect(bp).connect(g).connect(master);
    src.start(t);
    src.stop(t + 0.06);
  }

  // 手电闪烁点亮：一串随机 pop
  function flicker() {
    if (!ensure()) return;
    const t0 = ctx.currentTime;
    for (let i = 0; i < 5; i++) {
      const t = t0 + rand(0, 0.5);
      const src = noise();
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = rand(900, 2600);
      const g = ctx.createGain();
      env(g, t, rand(0.05, 0.13), 0.003, rand(0.02, 0.06));
      src.connect(hp).connect(g).connect(master);
      src.start(t);
      src.stop(t + 0.1);
    }
  }

  // 失误：低频下滑 buzz + 噪声闷响
  function mistake() {
    if (!ensure()) return;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(155, t);
    o.frequency.exponentialRampToValueAtTime(62, t + 0.32);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 520;
    const g = ctx.createGain();
    env(g, t, 0.16, 0.01, 0.32);
    o.connect(lp).connect(g).connect(master);
    o.start(t);
    o.stop(t + 0.4);
  }

  function pluck(freq, at, peak = 0.12, decay = 0.55, type = 'triangle') {
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.value = freq;
    const g = ctx.createGain();
    env(g, at, peak, 0.008, decay);
    o.connect(g).connect(master);
    o.start(at);
    o.stop(at + decay + 0.1);
  }

  // 成功：上行小和弦琶音
  function success() {
    if (!ensure()) return;
    const t = ctx.currentTime;
    [220, 277.2, 329.6, 440].forEach((f, i) => pluck(f, t + i * 0.12, 0.12, 0.6));
  }

  // 完成：宽和弦 + 闪烁感高频
  function complete() {
    if (!ensure()) return;
    const t = ctx.currentTime;
    [110, 164.8, 220, 329.6].forEach((f, i) => pluck(f, t + i * 0.09, 0.13, 1.2, 'triangle'));
    pluck(659.3, t + 0.55, 0.05, 1.4, 'sine');
  }

  // UI 点击小 tick
  function uiClick() {
    if (!ensure()) return;
    const t = ctx.currentTime;
    const src = noise();
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 2600;
    const g = ctx.createGain();
    env(g, t, 0.1, 0.002, 0.03);
    src.connect(hp).connect(g).connect(master);
    src.start(t);
    src.stop(t + 0.05);
  }

  return { unlock, duck, unduck, whoosh, paperClick, boardClick, hoverTick, flicker, mistake, success, complete, uiClick };
}
