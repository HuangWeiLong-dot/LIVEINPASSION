// ECHOES WebGL 画廊引擎 —— 按 hmongouachon.com 源码逆向参数原样移植
// 原站模块对应关系：
//   ks  → PlaneCard（64×64 网格平面 + Ji/Qi 自定义着色器 + mix FLIP + uReveal 开窗 + 黑白/液体染色）
//   ao  → scatterRects（黄金分割 φ 非重叠装箱，固定种子，零旋转）
//   Eo  → EchoesGalleryEngine 的布局/切换/高亮部分（metrics / layoutRect / setLayout / intro /
//         setHover / setListHover / swapPreview / crossfade / setSelected / fireRoll）
//   So  → ScrollController（惯性滚轮 + 拖拽 + 甩动，H/V 无限环，L 有限列表）
//   Zi  → SmokeField（水墨鼠标拖尾流体，全站 4 种排版下 uFieldAmt=0，仅跟随鼠标）
import * as THREE from 'three';
import { gsap } from 'gsap';
import {
  PLANE_VERT,
  PLANE_FRAG,
  QUAD_VERT,
  SMOKE_SIM_FRAG,
  SMOKE_DRAW_FRAG,
} from './echoesGalleryShaders.js';

// ── 常量（原站数值）────────────────────────────────────────────────────────
const J = (1 + Math.sqrt(5)) / 2;
const OT = 8;
const EO = 0.382;
const TO = 0.62;
const SO = 0.36;
const IO = 140;
const TE = 0.93;
const ST = { H: { width: 0.223, margin: 0.065 }, V: { height: 0.348, margin: 0.07 } };
const WAVE = {
  H: { waveAmp: 18, wavelength: 900, waveSpeed: 1.4, waveVelInfluence: 1, dispAmp: 0.008, dispScale: 3, dispLerp: 0.06 },
  V: { waveAmp: 28, wavelength: 1530, waveSpeed: 1, waveVelInfluence: 1, dispAmp: 0, dispScale: 3, dispLerp: 0.06 },
};
const Z = {
  from: 0.78, spread: 0.045, delay: 0.05, stagger: 0.095, dur: 3, ease: 'power3.out',
  revealDelay: 0.13, revealDur: 2.1, envPow: 0.7, waveAmp: 30, wavelength: 1300,
  waveSpeed: 2, bend: 18, parallax: 0.12, parPow: 0.8, rgb: 0.0025,
};
const EE = { inDur: 1.45, outDur: 1.45, peak: 0.32, others: 0.6, bow: 50, wave: 130 };
const NE = { zoom: 0.113, inDur: 1.4, outDur: 1.4, drift: 0.05, lag: 0.07 };
const GS = { lag: 0.12, glide: 0.2 };
const WS = 0.045 / NE.zoom;
const XO = 0.45;
const BO = 1;
const MS = 'power2.inOut';
const SS = { dur: 1.2, ease: 'power3.out' };
const HOVER_CD = { G: 1450, H: 1250, V: 1250, L: 0 };
const TAU = Math.PI * 2;

// 工具函数
const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const wrapMod = (v, m) => ((v % m) + m) % m;
const lerpRect = (a, b, t) => ({
  x: lerp(a.x, b.x, t),
  y: lerp(a.y, b.y, t),
  w: lerp(a.w, b.w, t),
  h: lerp(a.h, b.h, t),
});

function bs(i, e, t, s, o, r) {
  const step = (s * (1 + TE)) / 2 + o;
  return {
    step,
    total: step * r,
    banner: i * (1 + t),
    hlGap: e - (i * (1 + TE)) / 2,
    hlStep: TE * s + e - TE * i,
  };
}

function mulberry(seed) {
  let e = seed >>> 0;
  return () => {
    e = (e + 1831565813) | 0;
    let t = Math.imul(e ^ (e >>> 15), 1 | e);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function shuffle(rand, arr) {
  const t = [...arr];
  for (let s = t.length - 1; s > 0; s -= 1) {
    const o = Math.floor(rand() * (s + 1));
    [t[s], t[o]] = [t[o], t[s]];
  }
  return t;
}
function rectGap(a, b) {
  const dx = Math.abs(a.x - b.x) - (a.w + b.w) / 2;
  const dy = Math.abs(a.y - b.y) - (a.h + b.h) / 2;
  return Math.max(dx, dy);
}
function placeOne(rand, box, size, placed, minGap, prefGap) {
  let best = null;
  let bestScore = -Infinity;
  for (let c = 0; c < IO; c += 1) {
    const u = {
      x: box.x0 + size.w / 2 + rand() * Math.max(box.w - size.w, 0),
      y: box.y0 + size.h / 2 + rand() * Math.max(box.h - size.h, 0),
      w: size.w,
      h: size.h,
    };
    const g = placed.length ? Math.min(...placed.map((p) => rectGap(u, p))) : prefGap;
    if (g < minGap) continue;
    const score = Math.min(g, prefGap) + rand() * 0.01;
    if (score > bestScore) { bestScore = score; best = u; }
  }
  return best;
}
function packAll(box, sizes, minGap) {
  const rand = mulberry(OT * 40503 + 7);
  const placed = [];
  const order = [...sizes].sort((a, b) => b.w * b.h - a.w * a.h);
  for (const n of order) {
    const a = placeOne(rand, box, n, placed, minGap, minGap * J * J);
    if (!a) return null;
    placed.push(a);
  }
  return placed;
}
// 原站 ao()：黄金比例散点装箱（桌面 Grid 的唯一真实来源）
export function computeScatterRects(W, H, count) {
  if (!count) return [];
  const s = clamp(W * 0.038, 22, 76);
  const box = { x0: s, y0: H * 0.135, w: W - 2 * s, h: H * 0.73 };
  const mediumCount = Math.round(count * EO);
  const r0 = mulberry(OT * 2654435761);
  const flags = Array.from({ length: count }, (_, h) => ({ medium: h < mediumCount, landscape: r0() < TO }));
  const a = shuffle(r0, flags);
  let c = Math.sqrt((SO * box.w * box.h * J) / Math.max(mediumCount + (count - mediumCount) / (J * J), 1));
  for (let attempt = 0; attempt < 90; attempt += 1) {
    const minGap = c / J / (J * J * J);
    const sizes = a.map((A) => {
      const R = A.medium ? c : c / J;
      const V = R / J;
      return A.landscape ? { w: R, h: V } : { w: V, h: R };
    });
    const packed = packAll(box, sizes, minGap);
    if (packed) return shuffle(mulberry(OT * 69069 + 3), packed);
    c *= 0.975;
  }
  return null;
}

// 颜色工具：相对亮度与对比度（对应原站 Ys / Bo）
function relLum(r, g, b) {
  const f = (v) => {
    const x = v / 255;
    return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}
function contrastRatio(rgbA, rgbB) {
  const la = relLum(rgbA[0], rgbA[1], rgbA[2]);
  const lb = relLum(rgbB[0], rgbB[1], rgbB[2]);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}
function toHex([r, g, b]) {
  const c = (v) => Math.round(clamp(v, 0, 255)).toString(16).padStart(2, '0');
  return `#${c(r)}${c(g)}${c(b)}`;
}
function hslToRgb(h, s, l) {
  const hue = ((h % 360) + 360) % 360 / 360;
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const f = (t0) => {
    let t = t0;
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return [f(hue + 1 / 3) * 255, f(hue) * 255, f(hue - 1 / 3) * 255];
}
function contrastMix(fg, bg, minRatio) {
  let lo = 0;
  let hi = 1;
  const toward = relLum(bg[0], bg[1], bg[2]) > 0.35 ? [10, 10, 10] : [250, 248, 244];
  for (let i = 0; i < 14; i += 1) {
    const mid = (lo + hi) / 2;
    const c = fg.map((v, k) => v + (toward[k] - v) * mid);
    if (contrastRatio(c, bg) >= minRatio) hi = mid;
    else lo = mid;
  }
  return fg.map((v, k) => v + (toward[k] - v) * hi);
}
function paletteFromPixels(data) {
  // 饱和度加权平均色相，保证深底色与亮强调色都来自照片本身
  let r = 0; let g = 0; let b = 0; let wSum = 0;
  for (let i = 0; i < data.length; i += 4) {
    const pr = data[i]; const pg = data[i + 1]; const pb = data[i + 2];
    const mx = Math.max(pr, pg, pb); const mn = Math.min(pr, pg, pb);
    const sat = mx ? (mx - mn) / mx : 0;
    const w = 0.15 + sat * sat * 3;
    r += pr * w; g += pg * w; b += pb * w; wSum += w;
  }
  r /= wSum; g /= wSum; b /= wSum;
  const mx = Math.max(r, g, b); const mn = Math.min(r, g, b);
  const l = (mx + mn) / 510;
  const d = mx - mn;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1) || 1);
  let h = 0;
  if (d > 0.5) {
    if (mx === r) h = ((g - b) / d) % 6;
    else if (mx === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
  }
  const bgDark = toHex(hslToRgb(h, clamp(s, 0.22, 0.85), 0.16));
  const bgDarkRgb = hslToRgb(h, clamp(s, 0.22, 0.85), 0.16);
  const accent = hslToRgb(h, clamp(s * 1.25 + 0.2, 0.45, 0.95), 0.6);
  const displayInkDark = contrastMix(accent, bgDarkRgb, 6.2);
  return {
    darkBg: bgDark,
    darkInk: toHex(contrastMix(displayInkDark, bgDarkRgb, 7)),
    displayDark: toHex(accent),
    smokeDark: toHex(contrastMix(accent, bgDarkRgb, 3)),
  };
}

// 4% / 96% 亮度分位（原站 yo() 用于 restGray 黑白层次拉伸）
function grayLevelsFromCanvas(srcCanvas) {
  const w = 48; const h = 48;
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(srcCanvas, 0, 0, w, h);
  const data = ctx.getImageData(0, 0, w, h).data;
  const hist = new Float32Array(256);
  for (let i = 0; i < data.length; i += 4) {
    const lum = Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
    hist[lum] += 1;
  }
  const total = w * h;
  const pick = (q) => {
    const target = total * q;
    let acc = 0;
    for (let i = 0; i < 256; i += 1) {
      acc += hist[i];
      if (acc >= target) return i / 255;
    }
    return 1;
  };
  const levels = [pick(0.04), Math.max(pick(0.96), pick(0.04) + 0.05)];
  const palette = paletteFromPixels(data);
  return { levels, palette };
}

// 纹理缓存：fetch → 缩放到 ≤1024px（手机 ≤800）→ CanvasTexture + 黑白分位 + 调色板
class TextureCache {
  constructor(renderer) {
    this.renderer = renderer;
    this.map = new Map();
    this.uploadTail = Promise.resolve();
    this.queue = [];
    this.activeLoads = 0;
    this.pumpScheduled = false;
    this.disposed = false;
  }

  async nextUpload() {
    const slot = this.uploadTail.then(() => new Promise(resolve => requestAnimationFrame(resolve)));
    this.uploadTail = slot.catch(() => {});
    await slot;
  }

  get ready() {
    return this.map;
  }

  load(url, priority = 0) {
    if (!url || this.disposed) return Promise.resolve(null);
    const existing = this.map.get(url);
    if (existing) {
      if (existing.status === 'ready') return Promise.resolve(existing);
      if (existing.status === 'loading') {
        this.prioritize(url, priority);
        return existing.promise;
      }
      this.map.delete(url);
    }
    const entry = { url, priority, status: 'loading', texture: null, grayLevels: [0, 1], palette: null, waiters: [], controller: null };
    entry.promise = new Promise(resolve => { entry.resolve = resolve; });
    this.map.set(url, entry);
    this.queue.push(entry);
    this.schedulePump();
    return entry.promise;
  }

  prioritize(url, priority) {
    const entry = this.map.get(url);
    if (entry?.status === 'loading') entry.priority = Math.max(entry.priority, priority);
  }

  schedulePump() {
    if (this.pumpScheduled || this.disposed) return;
    this.pumpScheduled = true;
    queueMicrotask(() => {
      this.pumpScheduled = false;
      if (this.disposed) return;
      // The whole layout has supplied its projected priorities by this point.
      // Keep the central cover from queuing behind dozens of offscreen images.
      this.queue.sort((a, b) => b.priority - a.priority);
      while (this.activeLoads < 5 && this.queue.length) {
        const entry = this.queue.shift();
        this.activeLoads++;
        this.download(entry).then(entry.resolve).finally(() => {
          this.activeLoads--;
          this.schedulePump();
        });
      }
    });
  }

  async download(entry) {
    entry.controller = new AbortController();
    const timer = setTimeout(() => entry.controller?.abort(), 15000);
    try {
      const res = await fetch(entry.url, { mode: 'cors', credentials: 'omit', signal: entry.controller.signal, priority: entry.priority >= 3 ? 'high' : entry.priority < 0 ? 'low' : 'auto' });
      if (!res.ok) throw new Error(`${res.status}`);
      const blob = await res.blob();
      clearTimeout(timer);
      const bmp = await createImageBitmap(blob);
      const maxSide = window.innerWidth <= 820 ? 800 : 1024;
      const scale = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
      const w = Math.max(1, Math.round(bmp.width * scale));
      const h = Math.max(1, Math.round(bmp.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w; canvas.height = h;
      await this.nextUpload();
      if (this.disposed) { bmp.close?.(); return null; }
      const ctx = canvas.getContext('2d');
      ctx.drawImage(bmp, 0, 0, w, h);
      bmp.close?.();
      const { levels, palette } = grayLevelsFromCanvas(canvas);
      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.generateMipmaps = true;
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.anisotropy = Math.min(4, this.renderer.capabilities.getMaxAnisotropy());
      tex.needsUpdate = true;
      this.renderer.initTexture(tex);
      entry.status = 'ready';
      entry.texture = tex;
      entry.grayLevels = levels;
      entry.palette = palette;
      entry.waiters.splice(0).forEach((fn) => fn(entry));
      return entry;
    } catch (err) {
      entry.status = 'error';
      entry.error = err;
      entry.waiters.splice(0).forEach(() => {});
      return null;
    } finally { clearTimeout(timer); entry.controller = null; }
  }

  dispose() {
    this.disposed = true;
    this.queue.splice(0).forEach(entry => entry.resolve(null));
    this.map.forEach((e) => { e.controller?.abort(); e.texture?.dispose(); });
    this.map.clear();
  }
}

// ks 移植：单张作品平面
class PlaneCard {
  constructor(scene, res, sharedGeo) {
    this.material = new THREE.ShaderMaterial({
      vertexShader: PLANE_VERT,
      fragmentShader: PLANE_FRAG,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        uMap: { value: null },
        uSmoke: { value: null },
        uSize: { value: new THREE.Vector2(1, 1) },
        uImageSize: { value: new THREE.Vector2(1, 1) },
        uRes: { value: res },
        uShift: { value: new THREE.Vector2(0, 0) },
        uBend: { value: new THREE.Vector2(0, 0) },
        uAlpha: { value: 1 },
        uFade: { value: 1 },
        uReveal: { value: 0 },
        uHover: { value: 0 },
        uDrift: { value: new THREE.Vector2(0, 0) },
        uDim: { value: 0 },
        uWash: { value: 0 },
        uPaper: { value: new THREE.Color('#f6f6f6') },
        uDisp: { value: 0 },
        uDispScale: { value: 3 },
        uTime: { value: 0 },
        uWaveAmp: { value: 0 },
        uWaveFreq: { value: 0 },
        uWaveSpeed: { value: 0 },
        uWaveAxis: { value: new THREE.Vector2(1, 0) },
        uWorld: { value: 0 },
        uRollEnv: { value: 0 },
        uRollT: { value: 0 },
        uRollBow: { value: 0 },
        uRollWave: { value: 0 },
        uRollDir: { value: new THREE.Vector2(0, 1) },
        uMix: { value: 1 },
        uFromMap: { value: null },
        uFromSize: { value: new THREE.Vector2(1, 1) },
        uFromZoom: { value: 1 },
        uFromRaw: { value: 0 },
        uTone: { value: 0 },
        uColor: { value: 0 },
        uEntry: { value: new THREE.Vector2(0.5, 0.5) },
        uGrayLevels: { value: new THREE.Vector2(0, 1) },
        uIntroAmp: { value: 0 },
        uIntroFreq: { value: 0 },
        uIntroPhase: { value: 0 },
        uIntroBend: { value: 0 },
        uIntroPar: { value: 0 },
      },
    });
    this.mesh = new THREE.Mesh(sharedGeo, this.material);
    this.mesh.visible = false;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 0;
    scene.add(this.mesh);

    this.work = null;
    this.active = false;       // 在当前列表里参与排版
    this.textureUrl = '';
    this.palette = null;
    this.rect = { x: 0, y: 0, w: 10, h: 10 };
    this.startRect = { x: 0, y: 0, w: 10, h: 10 };
    this.mix = 1;
    this.offsetX = 0;
    this.offsetY = 0;
    this.introFrom = 0;
    this.hoverT = 0;
    this.hover = 0;
    this.cursorU = 0.5;
    this.cursorV = 0.5;
    this.dimT = 0;
    this.dim = 0;
    this.washT = 0;
    this.wash = 0;
    this.fadeT = 1;
    this.fade = 1;
    this.toneT = 0;
    this.tone = 0;
    this.shown = false;
    this.colorT = 0;
    this.color = 0;
    this.rollDirT = new THREE.Vector2(0, 1);
    this.floodT = new THREE.Vector2(0.5, 0.5);
  }

  setTexture(entry) {
    if (!entry?.texture) return;
    this.baseTex = entry.texture;
    this.material.uniforms.uMap.value = entry.texture;
    const img = entry.texture.image;
    if (img) this.material.uniforms.uImageSize.value.set(img.width, img.height);
    this.material.uniforms.uGrayLevels.value.set(entry.grayLevels[0], entry.grayLevels[1]);
    this.palette = entry.palette;
    this.mesh.visible = true;
    this.shown = false;
  }

  snapshot() {
    this.startRect = { ...this.rect };
    this.mix = 0;
  }

  setRect(r) { this.rect = r; }

  apply(smokeTex, shift, bend, disp, W, H, dt = 1 / 60) {
    const r = 1 - Math.pow(1 - 0.09, Math.min(dt, 0.1) * 60);
    this.dim = lerp(this.dim, this.dimT, r);
    this.wash = lerp(this.wash, this.washT, r);
    this.fade = lerp(this.fade, this.fadeT, r);
    const u = this.material.uniforms;
    if (this.shown) this.tone = lerp(this.tone, this.toneT, r);
    else {
      this.tone = this.toneT;
      this.shown = this.mesh.visible && u.uReveal.value > 0.02 && u.uAlpha.value > 0.02;
    }
    u.uTone.value = this.tone < 0.001 ? 0 : this.tone;
    u.uColor.value = this.color;
    u.uSmoke.value = smokeTex;
    u.uHover.value = this.hover;
    u.uDim.value = this.dim;
    u.uWash.value = this.wash;
    u.uFade.value = this.fade;
    u.uDisp.value = disp;
    u.uSize.value.set(this.rect.w, this.rect.h);
    u.uShift.value.copy(shift);
    u.uBend.value.copy(bend);
    this.mesh.position.set(this.rect.x + this.offsetX - W / 2, H / 2 - (this.rect.y + this.offsetY), 0);
    const margin = 160;
    // Cull entirely off-screen and fully transparent cards only. Their FLIP
    // rect and all dissolve uniforms still update exactly as before.
    this.mesh.visible = !!this.baseTex && u.uAlpha.value > 0
      && this.rect.x + this.offsetX + this.rect.w / 2 > -margin
      && this.rect.x + this.offsetX - this.rect.w / 2 < W + margin
      && this.rect.y + this.offsetY + this.rect.h / 2 > -margin
      && this.rect.y + this.offsetY - this.rect.h / 2 < H + margin;
  }

  uvAt(px, py) {
    return {
      u: clamp((px - (this.rect.x + this.offsetX)) / Math.max(this.rect.w, 1) + 0.5, 0, 1),
      v: clamp(0.5 - (py - (this.rect.y + this.offsetY)) / Math.max(this.rect.h, 1), 0, 1),
    };
  }

  contains(px, py) {
    return this.mesh.visible
      && this.material.uniforms.uAlpha.value > 0.5
      && this.rect.w > 1
      && Math.abs(px - (this.rect.x + this.offsetX)) < this.rect.w / 2
      && Math.abs(py - (this.rect.y + this.offsetY)) < this.rect.h / 2;
  }

  dispose(scene) {
    scene.remove(this.mesh);
    this.material.dispose();
  }
}

// Zi 精简移植：鼠标拖尾水墨流体（首页 4 种排版 uFieldAmt 恒为 0）
class SmokeField {
  constructor(renderer, scene, enabled) {
    this.renderer = renderer;
    this.enabled = enabled;
    this.mode = 'follow';
    const rtOpts = { type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false, stencilBuffer: false };
    const floatOk = renderer.extensions.has('EXT_color_buffer_float') || renderer.extensions.has('EXT_color_buffer_half_float');
    if (!floatOk) rtOpts.type = THREE.UnsignedByteType;
    this.rtA = new THREE.WebGLRenderTarget(384, 384, rtOpts);
    this.rtB = new THREE.WebGLRenderTarget(384, 384, rtOpts);
    this.simScene = new THREE.Scene();
    this.simCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.simMat = new THREE.ShaderMaterial({
      vertexShader: QUAD_VERT,
      fragmentShader: SMOKE_SIM_FRAG,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        uPrev: { value: null },
        uMouse: { value: new THREE.Vector2(0.5, 0.5) },
        uVel: { value: new THREE.Vector2(0, 0) },
        uForce: { value: 0 },
        uRadius: { value: 40 },
        uTime: { value: 0 },
        uAspect: { value: 1 },
        uDecayFlow: { value: 0.966 },
        uDecayInk: { value: 0.958 },
      },
    });
    this.simScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.simMat));
    this.drawMat = new THREE.ShaderMaterial({
      vertexShader: QUAD_VERT,
      fragmentShader: SMOKE_DRAW_FRAG,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        uSmoke: { value: this.rtA.texture },
        uField: { value: null },
        uFieldOn: { value: 0 },
        uInk: { value: new THREE.Color('#131311') },
        uStrength: { value: 0.1 },
        uTime: { value: 0 },
        uResolution: { value: new THREE.Vector2(1, 1) },
      },
    });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.drawMat);
    this.mesh.renderOrder = -1;
    this.mesh.frustumCulled = false;
    this.mesh.visible = enabled && this.enabled;
    scene.add(this.mesh);
    this.pointer = { x: 0.5, y: 0.5 };
    this.mouse = { x: 0.5, y: 0.5 };
    this.time = 0;
  }

  get texture() { return this.rtA.texture; }

  setInk(hex, duration = 0) {
    const u = this.drawMat.uniforms.uInk.value;
    gsap.killTweensOf(u);
    if (!hex) return;
    const target = new THREE.Color(hex);
    if (!duration) u.copy(target);
    else gsap.to(u, { r: target.r, g: target.g, b: target.b, duration, ease: 'power2.inOut', overwrite: 'auto' });
  }

  setStrength(v, duration = 0.8) {
    gsap.to(this.drawMat.uniforms.uStrength, { value: v, duration, ease: 'power2.inOut', overwrite: true });
  }

  update(dt, W, H, pointerClientX, pointerClientY) {
    if (!this.enabled) { this.active = false; return; }
    this.active = true;
    this.time += dt;
    const t = this.simMat.uniforms;
    this.pointer.x = W > 0 ? pointerClientX / W : 0.5;
    this.pointer.y = H > 0 ? 1 - pointerClientY / H : 0.5;
    const mx = this.mouse.x; const my = this.mouse.y;
    this.mouse.x = lerp(this.mouse.x, this.pointer.x, 0.09);
    this.mouse.y = lerp(this.mouse.y, this.pointer.y, 0.09);
    const dx = this.mouse.x - mx; const dy = this.mouse.y - my;
    t.uVel.value.set(clamp(dx * 30, -1, 1), clamp(dy * 30, -1, 1));
    t.uForce.value = Math.min(Math.hypot(dx, dy) * 16, 0.4);
    t.uMouse.value.set(this.mouse.x, this.mouse.y);
    t.uTime.value = this.time;
    t.uAspect.value = W / Math.max(H, 1);

    this.simMat.uniforms.uPrev.value = this.rtA.texture;
    this.renderer.setRenderTarget(this.rtB);
    this.renderer.render(this.simScene, this.simCam);
    this.renderer.setRenderTarget(null);
    const tmp = this.rtA; this.rtA = this.rtB; this.rtB = tmp;
    this.drawMat.uniforms.uSmoke.value = this.rtA.texture;
    this.drawMat.uniforms.uTime.value = this.time;
    this.drawMat.uniforms.uResolution.value.set(W, H);
  }

  dispose() {
    this.rtA.dispose(); this.rtB.dispose();
    this.simMat.dispose(); this.drawMat.dispose();
    this.mesh.geometry.dispose();
  }
}

// So 移植：惯性滚轮 + 拖拽 + 甩动
class ScrollController {
  constructor(getTargetEl, isBlocked) {
    this.target = 0;
    this.current = 0;
    this.velocity = 0;
    this.ease = 0.06;
    this.enabled = false;
    this.axis = 'x';
    this.infinite = true;
    this.min = 0;
    this.max = 0;
    this.dragMult = 1.6;
    this.throwMax = 900;
    this.draggingFlag = false;
    this._moved = 0;
    this._flick = 0;
    this._down = false;
    this._last = 0;
    this._lastUpAt = 0;
    this._lastDragEndAt = 0;
    this.onInput = null;
    this._getTargetEl = getTargetEl;
    this._isBlocked = isBlocked;

    this._onWheel = (e) => {
      if (!this.enabled) return;
      e.preventDefault();
      const d = Math.abs(e.deltaY) > Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
      this.target += clamp(d, -120, 120);
      this.onInput?.();
    };
    this._onDown = (e) => {
      this._moved = 0;
      this._flick = 0;
      if (!this.enabled || e.button > 0) return;
      if (e.target.closest('button')) return;
      if (e.target.closest('a') && !e.target.closest('.home__list')) return;
      this._down = true;
      this._last = this.axis === 'x' ? e.clientX : e.clientY;
    };
    this._onMove = (e) => {
      if (!this.enabled || !this._down) return;
      const pos = this.axis === 'x' ? e.clientX : e.clientY;
      const d = (this._last - pos) * this.dragMult;
      this._moved += Math.abs(d);
      if (this._moved > 6) this.draggingFlag = true;
      this.target += d;
      this._flick = this._flick * 0.6 + d * 0.4;
      this._last = pos;
      if (Math.abs(d) > 0.5) this.onInput?.();
    };
    this._onUp = () => {
      if (this._down && this.enabled && Math.abs(this._flick) > 2) {
        this.target += clamp(this._flick * 14, -this.throwMax, this.throwMax);
        this.onInput?.();
      }
      if (this._down) {
        this._lastUpAt = performance.now();
        if (this._moved > 6) this._lastDragEndAt = this._lastUpAt;
      }
      this._down = false;
      this._flick = 0;
      this.draggingFlag = false;
    };
  }

  bind() {
    const el = this._getTargetEl();
    if (!el) return;
    el.addEventListener('wheel', this._onWheel, { passive: false });
    el.addEventListener('pointerdown', this._onDown);
    window.addEventListener('pointermove', this._onMove);
    window.addEventListener('pointerup', this._onUp);
    window.addEventListener('pointercancel', this._onUp);
  }

  unbind() {
    const el = this._getTargetEl();
    if (el) {
      el.removeEventListener('wheel', this._onWheel);
      el.removeEventListener('pointerdown', this._onDown);
    }
    window.removeEventListener('pointermove', this._onMove);
    window.removeEventListener('pointerup', this._onUp);
    window.removeEventListener('pointercancel', this._onUp);
  }

  get dragging() { return this._moved > 10; }

  reset() { gsap.killTweensOf(this); this.target = 0; this.current = 0; this.velocity = 0; }

  update(dt = 1 / 60) {
    if (!this.infinite) this.target = clamp(this.target, this.min, this.max);
    const prev = this.current;
    const k = 1 - Math.pow(1 - this.ease, clamp(dt, 0.001, 0.1) * 60);
    this.current = lerp(this.current, this.target, k);
    this.velocity = this.current - prev;
    if (Math.abs(this.velocity) < 0.001) this.velocity = 0;
  }
}

// Eo 画廊核心
export class EchoesGalleryEngine {
  constructor(opts) {
    this.canvas = opts.canvas;
    this.getContainer = opts.getContainer;
    this.getBg = opts.getBg || (() => '#f6f6f6');
    this.getInk = opts.getInk || (() => '#131311');
    this.getListEl = opts.getListEl || (() => null);
    this.getListOverflow = opts.getListOverflow || (() => 0);
    this.onCountChange = opts.onCountChange || (() => {});
    this.onSelectionChange = opts.onSelectionChange || (() => {});
    this.onTintChange = opts.onTintChange || (() => {});
    this.onOpenItem = opts.onOpenItem || (() => {});
    this.onProgress = opts.onProgress || (() => {});
    this.getTopInset = opts.getTopInset || (() => 64);

    const W = this.W(); const H = this.H();
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: false,
      alpha: true,
      powerPreference: 'high-performance',
      premultipliedAlpha: true,
    });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(W, H, false);
    this.scene = new THREE.Scene();
    this.camera = new THREE.OrthographicCamera(-W / 2, W / 2, H / 2, -H / 2, -1000, 1000);
    this.camera.position.z = 10;
    this.sharedGeo = new THREE.PlaneGeometry(1, 1, 64, 64);
    this.res = this.renderer.getDrawingBufferSize(new THREE.Vector2());

    this.cache = new TextureCache(this.renderer);
    const smokeEnabled = this.renderer.extensions.has('EXT_color_buffer_float') || this.renderer.extensions.has('EXT_color_buffer_half_float');
    this.smoke = new SmokeField(this.renderer, this.scene, smokeEnabled);
    this.smoke.setInk(this.getInk(), 0);

    this.layout = 'H';
    this.mode = 'layout'; // 'layout' 画廊排版 | 'single' 原站详情单图模式（hero 飞入 heroRect，其余下沉淡出）
    this.openIndex = -1;
    this.heroPlane = null; // 详情当前 hero 平面（列表内槽位平面或独立的 extraPlane）
    this.extraPlane = null; // 跨分类详情专用独立平面：绝不改 engine.items / 环形总长
    this._openGuardUntil = 0;
    this._pendingDetail = null;
    this._frameSize = null;
    this._heroSlotEl = null;
    this.listHover = -1;
    this.previewIdx = -1;
    this._previewReq = 0;
    this.listRest = false;
    this.selected = -1;
    this.expand = 0;
    this.closing = false;
    this.currentIndex = 0;
    this.pointer = { x: W / 2, y: H / 2 };
    this.lastClient = { x: W / 2, y: H / 2 };
    this.driftCard = -1;
    this.hoverIndex = -1;
    this.shift = new THREE.Vector2(0, 0);
    this.bend = new THREE.Vector2(0, 0);
    this._bendCur = 0;
    this._velNorm = 0;
    this._waveAmp = 0;
    this._dispCur = 0;
    this.roll = { t: 1, dur: 1, on: false, who: -1, carry: 0 };
    this.xfade = null;
    this.xfadeTargets = null;
    this.xfadeTarget = 0;
    this.xfadeCam = new THREE.OrthographicCamera(-0.5, 0.5, 0.5, -0.5, -10, 10);
    this.xfadeCam.position.z = 5;
    this._scatter = null;
    this._ringCard = -1;
    this._ringLoops = 0;
    this._introT0 = 0;
    this.keTime = 0;
    this.active = true;
    this.destroyed = false;
    this.loadEpoch = 0;
    this._lastCount = -1;

    this.pool = [];
    this.planes = []; // 当前激活平面，下标与 items 对齐
    this.leavingPlanes = []; // 切换时退场淡出中的平面（继续渲染直到淡出完成再回收）
    this.items = [];

    this.scroll = new ScrollController(() => this.getContainer(), () => !this.active);
    this.scroll.onInput = () => { this.clearHighlight(); };
    this.scroll.bind();
    // 原站 G 排版单独监听 window wheel 取消高亮（G 本身不滚动，ScrollController 处于 disabled）
    this._onWindowWheel = () => {
      if (!this.active || this.mode !== 'layout' || this.layout !== 'G' || this.selected < 0) return;
      this.clearHighlight();
    };
    window.addEventListener('wheel', this._onWindowWheel, { passive: true });

    this._onPointerMove = (e) => {
      const c = this.containerRect();
      this.lastClient.x = e.clientX - c.left;
      this.lastClient.y = e.clientY - c.top;
      if (!this.active || this.mode !== 'layout' || this._pendingDetail) return;
      if (this.layout === 'L') { this.canvas.style.cursor = ''; return; }
      const idx = this.hitTest(this.lastClient.x, this.lastClient.y);
      this.setPointer(this.lastClient.x, this.lastClient.y, idx);
      this.setHover(idx < 0 ? this.selected : idx);
      this.canvas.style.cursor = idx >= 0 ? 'pointer' : '';
    };
    this._onPointerLeave = () => {
      this.driftCard = -1;
      if (this.mode === 'layout' && !this._pendingDetail) this.setHover(this.selected);
      this.canvas.style.cursor = '';
    };
    this._onClick = (e) => {
      if (!this.active || this.mode !== 'layout' || this._pendingDetail) return;
      if (e.target.closest('a, button')) return;
      // 只有真正拖动过才拦截 click；普通单击（pointerup 后几毫秒触发）必须放行
      if (this.scroll.dragging || performance.now() - (this.scroll._lastDragEndAt || 0) < 150) return;
      if (performance.now() < this._openGuardUntil) return;
      const c = this.containerRect();
      const x = e.clientX - c.left; const y = e.clientY - c.top;
      const hit = this.hitTest(x, y);
      if (hit < 0) { this.clearHighlight(); return; }
      // 单击直接打开详情（不再要求先高亮再双击）
      this.openWork(this.items[hit]);
    };
    this._onDblClick = (e) => {
      if (!this.active || this.mode !== 'layout' || this._pendingDetail || e.target.closest('a, button')) return;
      if (performance.now() < this._openGuardUntil) return;
      const c = this.containerRect();
      const hit = this.hitTest(e.clientX - c.left, e.clientY - c.top);
      if (hit >= 0) this.openWork(this.items[hit]);
    };
    const cEl = this.getContainer();
    cEl.addEventListener('pointermove', this._onPointerMove);
    cEl.addEventListener('pointerleave', this._onPointerLeave);
    cEl.addEventListener('click', this._onClick);
    cEl.addEventListener('dblclick', this._onDblClick);

    this._sizeKey = `${W}:${H}:${Math.min(window.devicePixelRatio || 1, 2)}`;
    this._resizeObs = new ResizeObserver(() => this.handleResize());
    this._resizeObs.observe(cEl);

    this._lastTick = performance.now();
    this._tick = () => {
      if (this.destroyed) return;
      const now = performance.now();
      const dt = Math.min((now - this._lastTick) / 1000, 0.1);
      this._lastTick = now;
      if (this.active && !document.hidden) this.frame(dt);
    };
    gsap.ticker.add(this._tick);
  }

  W() { return this._frameSize?.w ?? Math.max(1, this.containerRect().width || window.innerWidth); }
  H() { return this._frameSize?.h ?? Math.max(1, this.containerRect().height || window.innerHeight); }
  containerRect() {
    const el = this.getContainer();
    return el ? el.getBoundingClientRect() : { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
  }
  isMobileWindow() { return window.innerWidth <= 820; }
  reducedMotion() {
    return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  }
  finePointer() { return !window.matchMedia?.('(pointer: coarse)').matches && !this.reducedMotion(); }

  handleResize() {
    if (this.destroyed) return;
    const W = this.W(); const H = this.H();
    const pr = Math.min(window.devicePixelRatio || 1, 2);
    const key = `${W}:${H}:${pr}`;
    if (key === this._sizeKey) return;
    this._sizeKey = key;
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(W, H, false);
    this.camera.left = -W / 2; this.camera.right = W / 2;
    this.camera.top = H / 2; this.camera.bottom = -H / 2;
    this.camera.updateProjectionMatrix();
    this.renderer.getDrawingBufferSize(this.res);
    this._scatter = null;
    this.planes.forEach((p) => p.material.uniforms.uRes.value.copy(this.res));
    this.resizeXfadeTargets();
    if (this.mode === 'single') {
      const hp = this.heroPlane || this.planes[this.openIndex];
      if (hp && hp.mix >= 1) { hp.setRect(this.heroRect()); hp.startRect = { ...hp.rect }; }
    } else if (this.layout === 'L') {
      this.planes.forEach((p, i) => { if (p.active) p.setRect(this.layoutRect(i, this.scroll.current, this.metrics())); });
    }
    if (this.layout === 'H' || this.layout === 'V') {
      const idx = this.selected >= 0 ? this.selected : Math.max(0, this.currentIndex);
      const t = this.scrollTargetForItem(idx, this.scroll.current, true);
      this.scroll.target = t; this.scroll.current = t;
    }
    if (this.layout === 'L') {
      this.scroll.max = this.getListOverflow();
      this.scroll.enabled = this.active && this.mode === 'layout' && this.scroll.max > 0;
    }
  }

  resizeXfadeTargets() {
    if (!this.xfadeTargets) return;
    // 按需 resize 在 freezePreview 里做
  }

  ensurePool(n) {
    while (this.pool.length < n) {
      this.pool.push(new PlaneCard(this.scene, this.res, this.sharedGeo));
    }
  }

  // 公开：仅换作品列表（内部重排当前排版）
  setItems(items, { animate = true, relayout = true } = {}) {
    const prevLayout = this.layout;
    const planes = this.syncItems(items, { animate, nextLayout: this.layout, prevLayout });
    if (relayout) this.applyLayoutSet(this.layout, animate, planes, { prevLayout });
    return planes;
  }

  // 原子切换：可同时换分类筛选与排版，全程只做一次 FLIP（对应原站 mt 的单次 setLayout）
  transitionTo(nextLayout, items = null, { animate = true } = {}) {
    if (!['H', 'G', 'V', 'L'].includes(nextLayout)) nextLayout = this.layout;
    const prevLayout = this.layout;
    this.clearHighlight({ immediate: true });
    const planes = items
      ? this.syncItems(items, { animate, nextLayout, prevLayout })
      : this.planes;
    this.applyLayoutSet(nextLayout, animate, planes, { prevLayout });
    return prevLayout;
  }

  // 把平面当前显示的贴图液体溶解成新贴图（飞行过程中平滑换图，不清空画面、不等黑场）
  morphPlaneTexture(p, entry) {
    if (!entry?.texture) return;
    const u = p.material.uniforms;
    if (!u.uMap.value || u.uMap.value === entry.texture || this.reducedMotion()) {
      p.setTexture(entry);
      u.uMix.value = 1;
      u.uFromMap.value = null;
      return;
    }
    // 用独立的 CanvasTexture 作为 uFromMap，绝不共享渲染目标纹理（多卡同时换图互不覆盖）
    u.uFromMap.value = u.uMap.value;
    u.uFromSize.value.copy(u.uImageSize.value);
    u.uFromZoom.value = 1;
    u.uFromRaw.value = 0;
    gsap.killTweensOf(u.uMix);
    p.setTexture(entry); // 更新 uMap / uImageSize / uGrayLevels / palette
    u.uMix.value = 0;
    this.xfade = p;
    gsap.to(u.uMix, {
      value: 1, duration: 0.85, ease: 'power2.inOut', overwrite: true,
      onComplete: () => {
        u.uFromMap.value = null;
        if (this.xfade === p) this.xfade = null;
      },
    });
  }

  _retireLeaving(p) {
    if (p.active || !p.leaving) return;
    p.leaving = false;
    p.mesh.visible = false;
    gsap.killTweensOf(p, 'offsetX,offsetY');
    p.offsetX = 0; p.offsetY = 0;
    const u = p.material.uniforms;
    u.uMix.value = 1;
    u.uFromMap.value = null;
    const i = this.leavingPlanes.indexOf(p);
    if (i >= 0) this.leavingPlanes.splice(i, 1);
  }

  // 同步作品列表到平面池：
  // 1. slug 相同平面直接沿用（原站 mt 切换排版的 FLIP 主体）；
  // 2. 不同分类间切换时，把当前屏幕上可见的旧卡作为“飞行 donor”分配给新卡——保留当帧屏幕 rect 与贴图
  //    飞入新排版目标位置，途中（贴图就绪后）用液体溶解换成新分类的照片；
  // 3. 多出来的旧可见卡进入 leavingPlanes 边淡出边轻微移动（不会一帧内消失）；
  // 4. 超出 donor 数量的新卡标记 _isNew，从预览中心 / 屏幕中心绽放飞入。
  syncItems(items, { animate = true, nextLayout = this.layout, prevLayout = this.layout } = {}) {
    const epoch = ++this.loadEpoch;
    this.items = items;
    const n = items.length;
    this._scatter = null;
    this.clearHighlight({ immediate: true, silent: true });
    this.listHover = -1;
    this.listRest = false;

    this.leavingPlanes.slice().forEach((lp) => {
      gsap.killTweensOf(lp.material.uniforms.uAlpha);
      lp.leaving = true;
      this._retireLeaving(lp);
      lp.leaving = false;
      lp.material.uniforms.uAlpha.value = 0;
    });
    this.leavingPlanes = [];

    const currentActive = this.planes.slice();
    const used = new Set();
    const claimedDonors = new Set();
    const slugMap = new Map();
    currentActive.forEach((p) => { if (p.work) slugMap.set(p.work.slug, p); });

    const heroDonors = currentActive.filter((p) =>
      p.active && p.baseTex && p.material.uniforms.uAlpha.value > 0.05 && Math.max(p.rect.w, p.rect.h) > 4);
    const collapsedDonors = prevLayout === 'L' && nextLayout !== 'L'
      ? currentActive.filter((p) => p.active && p.baseTex && !heroDonors.includes(p))
      : [];
    if (prevLayout === 'L' && heroDonors.length > 1 && this.previewIdx >= 0) {
      const curPrev = currentActive[this.previewIdx];
      const pi = heroDonors.indexOf(curPrev);
      if (pi > 0) { heroDonors.splice(pi, 1); heroDonors.unshift(curPrev); }
    }
    const donorQueue = [...heroDonors, ...collapsedDonors];

    this.ensurePool(Math.max(n + donorQueue.length + 8, 24));

    const pv = this.metrics().preview || { x: this.W() * 0.5, y: this.H() * 0.5 };
    const centerOrigin = prevLayout === 'L'
      ? { x: pv.x, y: pv.y }
      : { x: this.W() * 0.5, y: this.H() * 0.52 };

    const nextPlanes = items.map((work) => {
      let plane = slugMap.get(work.slug) || null;
      let claimedExisting = false;
      if (plane && !used.has(plane)) {
        used.add(plane);
        slugMap.delete(work.slug);
        claimedExisting = true;
      } else {
        plane = null;
      }

      let isNew = false;
      let keepTexture = false;
      if (!plane) {
        const donor = donorQueue.find((d) => !used.has(d));
        if (donor) {
          plane = donor;
          used.add(plane);
          claimedDonors.add(donor);
          isNew = false;
          const url0 = work.imageSrc || work.fullSrc || '';
          keepTexture = Boolean(plane.baseTex) && plane.textureUrl !== url0;
        }
      }
      if (!plane) {
        plane = this.pool.find((p) => !p.active && !p.leaving && !used.has(p));
        if (!plane) {
          this.ensurePool(this.pool.length + 8);
          plane = this.pool.find((p) => !p.active && !p.leaving && !used.has(p));
        }
        used.add(plane);
        isNew = true;
      }

      const keepRect = claimedExisting || (!isNew && Math.max(plane.rect.w, plane.rect.h) > 2);
      plane.active = true;
      plane.leaving = false;
      plane.work = work;
      gsap.killTweensOf(plane, 'offsetX,offsetY,mix');
      gsap.killTweensOf(plane.material.uniforms.uAlpha);
      gsap.killTweensOf(plane.material.uniforms.uMix);
      plane.material.uniforms.uMix.value = 1;
      plane.material.uniforms.uFromMap.value = null;
      if (this.xfade === plane) this.xfade = null;

      if (isNew || !keepRect) {
        plane.rect = prevLayout === 'L'
          ? { x: centerOrigin.x, y: centerOrigin.y, w: 0.001, h: 0.001 }
          : { x: centerOrigin.x, y: centerOrigin.y, w: 2, h: 2.5 };
      }

      const url = work.imageSrc || work.fullSrc || '';
      const entry = this.cache.map.get(url);
      if (url && (plane.textureUrl !== url || !plane.baseTex)) {
        plane.textureUrl = url;
        plane.shown = false;
        plane._pendingUrl = url;
        if (entry?.status === 'ready') {
          plane._pendingUrl = '';
          if (keepTexture && plane.baseTex) this.morphPlaneTexture(plane, entry);
          else plane.setTexture(entry);
        } else {
          if (!plane.baseTex) plane.mesh.visible = false;
          this.cache.load(url).then((loaded) => {
            if (this.destroyed || epoch !== this.loadEpoch || plane.textureUrl !== url) return;
            plane._pendingUrl = '';
            if (!loaded || !plane.active) return;
            if (keepTexture && plane.baseTex && plane.material.uniforms.uAlpha.value > 0.05) {
              this.morphPlaneTexture(plane, loaded);
            } else {
              plane.setTexture(loaded);
              plane.mesh.visible = true;
              const u = plane.material.uniforms;
              if (this.mode !== 'layout') {
                u.uReveal.value = 1.04;
              } else {
                if (u.uReveal.value >= 1.02) u.uReveal.value = 0.25;
                gsap.to(u.uReveal, { value: 1.04, duration: 1.1, ease: 'power2.out', overwrite: true });
              }
            }
          });
        }
      } else if (entry?.status === 'ready' && !plane.baseTex) {
        plane.setTexture(entry);
      }

      plane._isNew = isNew;
      return plane;
    });

    currentActive.forEach((p) => {
      if (used.has(p) || !p.active) return;
      const wasVisible = p.baseTex && p.material.uniforms.uAlpha.value > 0.02 && Math.max(p.rect.w, p.rect.h) > 1;
      p.active = false;
      p.work = null;
      p._isNew = false;
      gsap.killTweensOf(p, 'mix,offsetX,offsetY');
      p.mix = 1;
      p.offsetX = 0; p.offsetY = 0;
      gsap.killTweensOf(p.material.uniforms.uAlpha);
      if (wasVisible && animate && !this.reducedMotion()) {
        p.leaving = true;
        p.mesh.visible = true;
        const dur = nextLayout === 'L' ? 0.3 : 0.65;
        gsap.to(p.material.uniforms.uAlpha, {
          value: 0, duration: dur, ease: 'power2.out', overwrite: true,
          onComplete: () => this._retireLeaving(p),
        });
        const cx = this.W() * 0.5; const cy = this.H() * 0.5;
        gsap.to(p.rect, {
          x: lerp(p.rect.x, cx, 0.12), y: lerp(p.rect.y, cy, 0.12),
          duration: dur, ease: 'power2.out', overwrite: true,
        });
        this.leavingPlanes.push(p);
      } else {
        p.leaving = false;
        p.mesh.visible = false;
        p.material.uniforms.uAlpha.value = 0;
      }
    });
    void claimedDonors;

    this.planes = nextPlanes;
    this.planes.forEach((p, i) => { p.index = i; });

    items.forEach((w) => {
      const u = w.imageSrc || w.fullSrc;
      if (u && !this.cache.map.has(u)) this.cache.load(u);
    });

    return this.planes;
  }

  metrics() {
    const W = this.W(); const H = this.H();
    const mobile = this.isMobileWindow();
    const n = this.items.length || 1;
    if (this.layout === 'H') {
      if (mobile) {
        const w = W * 0.74;
        return { w, h: w * 1.25, step: W * 0.88, total: W * 0.88 * n, ...bs(W * 0.5, W * 0.3, 0.6, W * 0.74, W * 0.06, n) };
      }
      const P = Math.min(W * 0.34, H * 0.56);
      const D = Math.min(P * 1.28, H * 0.58);
      const k = W * ST.H.width;
      const q = Math.max(P * 1.34, W * 0.44);
      return { w: k, h: D, ...bs(P, q, 0.6, k, W * ST.H.margin, n) };
    }
    if (this.layout === 'V') {
      if (mobile) {
        const w = W * 0.86;
        const h = H * 0.22;
        return { w, h, step: H * 0.3, total: H * 0.3 * n, ...bs(w, H * 0.3, 0.84, h, H * 0.04, n) };
      }
      const P = W * 0.5;
      const D = H * ST.V.height;
      return { w: P, h: D, ...bs(H * 0.34, H * 0.44, 0.84, D, H * ST.V.margin, n) };
    }
    if (this.layout === 'L') {
      if (mobile) {
        const k = W * 0.34;
        const q = k * 1.25;
        const topSafe = Math.max(this.getTopInset(), H * 0.085);
        return { preview: { x: 20 + k / 2, y: topSafe + q / 2, w: k, h: q }, total: 0, step: 0 };
      }
      const P = Math.min(H * 0.52, W * 0.34 * 1.25);
      const D = P / 1.25;
      return { preview: { x: W * 0.27, y: H * 0.5, w: D, h: P }, total: 0, step: 0 };
    }
    // G：桌面用 ao() 黄金比散点；手机用参考 3 列黄金比网格
    if (!mobile) {
      const rects = this.scatterRects(W, H);
      if (rects) return { rects, total: 0, step: 0 };
    }
    const cols = mobile ? 3 : 4;
    const rows = Math.ceil(n / cols);
    const rowGap = H * (mobile ? 0.03 : 0.045);
    let ch = (H * (mobile ? 0.62 : 0.73) - (rows - 1) * rowGap) / rows;
    let cw = ch / 1.25;
    const wide = this.items.map((_, D) => (D % 2 === 1) !== (hashIt(D, 13) < 0.3));
    let maxUnits = 0;
    for (let r = 0; r < rows; r += 1) {
      let sum = 0;
      for (let k = 0; k < cols; k += 1) {
        const idx = r * cols + k;
        if (idx < wide.length) sum += wide[idx] ? 1.5 : 1;
      }
      maxUnits = Math.max(maxUnits, sum);
    }
    const marginX = mobile ? 20 : clamp(W * 0.038, 22, 76);
    const areaW = W - 2 * marginX;
    const R = Math.min(areaW - (cols - 1) * W * 0.015, areaW * (mobile ? 1 : 0.55)) / maxUnits;
    if (cw > R) { cw = R; ch = cw * 1.25; }
    return { cols, rows, cw, ch, wide, areaW, rowStep: ch + rowGap, total: 0, step: 0 };
  }

  scatterRects(W, H) {
    const n = this.items.length;
    if (this._scatter && this._scatter.W === W && this._scatter.H === H && this._scatter.n === n) return this._scatter.rects;
    const rects = computeScatterRects(W, H, n);
    this._scatter = { W, H, n, rects };
    return rects;
  }

  layoutRect(e, scroll, m) {
    const W = this.W(); const H = this.H();
    const mobile = this.isMobileWindow();
    if (this.layout === 'H') {
      const x = wrapMod(e * m.step - scroll, m.total) - m.step;
      const d = Math.min(Math.abs(x - this.focusAt(m)) / m.step, 1);
      const scale = mobile ? 1 - (1 - TE) * d : TE;
      return { x, y: H * 0.48, w: m.w * scale, h: m.h * scale, d };
    }
    if (this.layout === 'V') {
      const y = wrapMod(e * m.step - scroll, m.total) - m.step;
      const d = Math.min(Math.abs(y - H / 2) / m.step, 1);
      const scale = mobile ? 1 - (1 - TE) * d : TE;
      return { x: W * 0.5, y, w: m.w * scale, h: m.h * scale, d };
    }
    if (this.layout === 'L') {
      const b = m.preview;
      const shownIdx = this.previewIdx >= 0 ? this.previewIdx : this.listHover;
      return e === shownIdx
        ? { x: b.x, y: b.y, w: b.w, h: b.h, d: 0 }
        : { x: b.x, y: b.y, w: 0.001, h: 0.001, d: 1 };
    }
    if (m.rects) return { ...m.rects[e], d: 0 };
    const col = e % m.cols;
    const row = Math.floor(e / m.cols);
    const wOf = (i) => (m.wide[i] ? m.cw * 1.5 : m.cw);
    const hOf = (i) => (m.wide[i] ? m.cw : m.ch);
    let rowW = 0;
    for (let b = 0; b < m.cols; b += 1) {
      const idx = row * m.cols + b;
      if (idx < m.wide.length) rowW += wOf(idx);
    }
    const free = Math.max(m.areaW - rowW, 0);
    const weights = [];
    let wSum = 0;
    for (let b = 0; b <= m.cols; b += 1) {
      const w = 0.03 + hashIt(row * 11 + b, 3) * 2.3;
      weights.push(w); wSum += w;
    }
    let xOff = (weights[0] / wSum) * free;
    for (let b = 1; b <= col; b += 1) xOff += (weights[b] / wSum) * free;
    for (let b = 0; b < col; b += 1) xOff += wOf(row * m.cols + b);
    const pw = wOf(e);
    const ph = hOf(e);
    const x = W / 2 - m.areaW / 2 + xOff + pw / 2;
    const yJitter = (hashIt(row, 7) - 0.5) * H * 0.045;
    const yInRow = m.wide[e] ? (hashIt(e, 17) - 0.5) * (m.ch - ph) : 0;
    const y = H / 2 - ((m.rows - 1) * m.rowStep) / 2 + row * m.rowStep + yJitter + yInRow;
    return { x, y, w: pw, h: ph, d: 0 };
  }

  focusAt(m = this.metrics()) {
    return this.layout === 'H' && !this.isMobileWindow() ? this.gutter() + (m.w * TE) / 2 : (this.layout === 'H' ? this.W() : this.H()) / 2;
  }
  gutter() { return this.isMobileWindow() ? 20 : clamp(this.W() * 0.038, 22, 76); }

  bannerRect(i) {
    const W = this.W(); const H = this.H();
    const mobile = this.isMobileWindow();
    let w; let h;
    if (mobile) { w = Math.min(W * 0.8, H * 0.4 * 1.4); h = w / 1.4; }
    else {
      const a = Math.min(W * 0.34, H * 0.56);
      const c = Math.min(a * 1.28, H * 0.58);
      w = a * 1.6; h = c * 1.06;
    }
    return { x: W / 2, y: mobile ? H * 0.5 : H * 0.46, w, h };
  }

  // ── 原站详情模式（Eo.open / openImmediate / close / heroRect / heroZone）─────────
  heroZone() {
    const H = this.H();
    const g = this.isMobileWindow() ? 20 : this.gutter();
    const top = g + 18 + clamp(H * 0.07, 40, 90);
    const bottom = H - g - clamp(H * 0.085, 56, 104) - clamp(H * 0.045, 28, 56);
    return { top, bottom };
  }

  _heroAspect() {
    const p = this.heroPlane || this.planes[this.openIndex];
    const u = p?.material?.uniforms?.uImageSize?.value;
    return u && u.y > 1 ? u.x / u.y : 4 / 5;
  }

  // 主图目标矩形：桌面 50/50 均分 —— 主图在左半区（0..W/2）内水平居中并留 gutter 边距
  heroRect(aspect) {
    const W = this.W();
    const o = aspect || this._heroAspect();
    if (this.isMobileWindow()) {
      const cr = this.containerRect();
      if (!this._heroSlotEl || !this._heroSlotEl.isConnected) this._heroSlotEl = document.querySelector('.bd-work-hero-slot');
      if (this._heroSlotEl) {
        const slot = this._heroSlotEl.getBoundingClientRect();
        if (slot && slot.width > 4 && slot.height > 4) {
          const w = Math.min(slot.width, slot.height * o);
          return { x: slot.left - cr.left + slot.width / 2, y: slot.top - cr.top + slot.height / 2, w, h: w / o };
        }
      }
      const z = this.heroZone();
      const w = Math.min(W * 0.86, W * 1.1 * o);
      return { x: W * 0.5, y: Math.max(z.top, this.getTopInset() + 60) + w / o / 2, w, h: w / o };
    }
    const z = this.heroZone();
    const g = this.gutter();
    const availW = W * 0.5 - g * 2;
    const n = Math.min(availW, (z.bottom - z.top) * o);
    return { x: W * 0.25, y: z.top + (n / o) / 2, w: n, h: n / o };
  }

  openDetail(target, { immediate = false, animate = true, handoff = false } = {}) {
    const work = typeof target === 'string' ? this.items.find((w) => w.slug === target) : target;
    if (!work) return false;
    const i = this.items.findIndex((w) => w.slug === work.slug);
    const inList = i >= 0;
    const prevHero = this.heroPlane;

    // 跨分类作品：用独立的 extraPlane 承载详情主图，绝不修改 engine.items / 列表长度 / 槽位映射。
    // 否则 H/V 环形总长 total 改变、下标偏移，关闭后会出现照片错位、加载不出和滚动闪现。
    let t = null;
    if (inList) {
      t = this.planes[i];
    } else {
      if (!this.extraPlane) this.extraPlane = new PlaneCard(this.scene, this.res, this.sharedGeo);
      t = this.extraPlane;
      gsap.killTweensOf(t, 'mix,offsetX,offsetY,hover');
      t.active = true;
      t.leaving = false;
      t.index = -1;
      t.offsetX = 0; t.offsetY = 0; t.introFrom = 0;
      t.mix = 1;
      t.dim = 0; t.dimT = 0; t.wash = 0; t.washT = 0; t.fade = 1; t.fadeT = 1;
      t.color = 0; t.colorT = 0;
      t.setRect(prevHero && prevHero.rect.w > 4 ? { ...prevHero.rect } : { ...this.heroRect() });
      t.startRect = { ...t.rect };
    }
    if (!t) return false;

    const startFromGallery = !immediate && animate && inList && this.mode === 'layout';
    // Capture the last painted plane, including any entrance/FLIP offset.
    // While the router resolves, frame() holds that exact rendered image.
    const visibleRect = startFromGallery
      ? { x: t.mesh.position.x + this.W() / 2, y: this.H() / 2 - t.mesh.position.y, w: t.material.uniforms.uSize.value.x, h: t.material.uniforms.uSize.value.y }
      : null;
    const visual = startFromGallery ? {
      tone: t.material.uniforms.uTone.value,
      color: t.material.uniforms.uColor.value,
      hover: t.material.uniforms.uHover.value,
      wave: t.material.uniforms.uWaveAmp.value,
      shift: t.material.uniforms.uShift.value.clone(),
      bend: t.material.uniforms.uBend.value.clone(),
      disp: t.material.uniforms.uDisp.value,
      roll: t.material.uniforms.uRollEnv.value,
      rollBow: t.material.uniforms.uRollBow.value,
      rollWave: t.material.uniforms.uRollWave.value,
      rollT: t.material.uniforms.uRollT.value,
      introAmp: t.material.uniforms.uIntroAmp.value,
      introBend: t.material.uniforms.uIntroBend.value,
      introPar: t.material.uniforms.uIntroPar.value,
      introPhase: t.material.uniforms.uIntroPhase.value,
    } : null;
    this._pendingDetail = null;
    this.active = true;
    this._openGuardUntil = performance.now() + 700;
    this.clearHighlight({ immediate: true, silent: true });
    this.setHover(-1);
    this.roll.on = false;

    if (this.layout === 'L' && inList) {
      this.listHover = i;
      this.previewIdx = i;
    }

    const H = this.H();
    const prevRect = { ...t.rect };

    // 确保贴图加载并换到目标作品贴图
    const url = work.imageSrc || work.fullSrc || work.image?.src || work.image?.fullSrc || '';
    const tok = (t._texToken || 0) + 1;
    t._texToken = tok;
    const applyLoaded = (entry) => {
      if (!entry || this.destroyed || t._texToken !== tok) return;
      const hadTex = Boolean(t.baseTex);
      t.textureUrl = url;
      if (hadTex && !immediate) this.morphPlaneTexture(t, entry);
      else t.setTexture(entry);
      t.mesh.visible = true;
      // 若贴图在 uReveal 动画开始后才就绪，补一次干净的开窗揭示（仅对独立 extraPlane）
      if (!hadTex && !inList && this.mode === 'single' && this.heroPlane === t && !handoff) {
        gsap.fromTo(t.material.uniforms.uReveal, { value: 0.02 }, { value: 1.04, duration: 1.2, ease: 'power2.out', overwrite: true });
      }
    };
    const cached = url ? this.cache.map.get(url) : null;
    if (url && (t.textureUrl !== url || !t.baseTex)) {
      t.textureUrl = url;
      if (cached?.status === 'ready') applyLoaded(cached);
      else this.cache.load(url).then(applyLoaded);
    } else if (url && cached?.status === 'ready' && !t.baseTex) {
      t.setTexture(cached);
      t.mesh.visible = true;
    }

    this.mode = 'single';
    this.openIndex = inList ? i : -1;
    this.heroPlane = t;
    this.scroll.enabled = false;
    gsap.killTweensOf(this.scroll, 'target,current');

    // 非 hero 的画廊平面：保持 rect/mix 干净（mix 归 1，避免残留中途 mix 导致回画廊后位置卡死）
    this.planes.forEach((s, o) => {
      if (s === t) return;
      gsap.killTweensOf(s, 'offsetX,offsetY,mix,hover');
      gsap.killTweensOf(s.material.uniforms.uAlpha);
      gsap.killTweensOf(s.material.uniforms.uReveal);
      s.mix = 1;
      s.rect = { x: s.mesh.position.x + this.W() / 2, y: H / 2 - s.mesh.position.y, w: s.material.uniforms.uSize.value.x, h: s.material.uniforms.uSize.value.y };
      s.offsetX = 0; s.offsetY = 0;
      s.colorT = 0;
      if (s.baseTex) s.material.uniforms.uReveal.value = 1.04;
      if (immediate || !animate || this.reducedMotion()) {
        s.material.uniforms.uAlpha.value = 0;
        s.offsetY = 0;
      } else {
        gsap.to(s.material.uniforms.uAlpha, {
          value: 0, duration: 0.55, delay: (o % 5) * 0.035, ease: 'power2.inOut', overwrite: 'auto',
        });
        gsap.to(s, {
          offsetY: H * 0.12, duration: 0.8, delay: (o % 5) * 0.035, ease: 'power2.in', overwrite: 'auto',
        });
      }
    });

    // hero 平面自身动画
    gsap.killTweensOf(t, 'offsetX,offsetY,mix,hover,color');
    gsap.killTweensOf(t.material.uniforms.uAlpha);
    gsap.killTweensOf(t.material.uniforms.uReveal);
    t.active = true;
    t.work = work;
    t._isNew = false;
    t.offsetX = 0; t.offsetY = 0;
    if (visibleRect) t.setRect(visibleRect);
    t.dimT = 0; t.hoverT = 0;
    t.hover = visual?.hover ?? 0;
    t.tone = visual?.tone ?? 0; t.toneT = 0; t.shown = true;
    t.color = visual?.color ?? 0; t.colorT = 0;
    t._detailVisual = visual;
    t.mesh.renderOrder = 5;
    if (t.baseTex) t.mesh.visible = true;
    const u = t.material.uniforms;
    if (immediate || !animate || this.reducedMotion()) {
      u.uAlpha.value = 1;
      t.setRect(this.heroRect());
      t.startRect = { ...t.rect };
      t.mix = 1;
      if (immediate && t.baseTex && !handoff) {
        gsap.fromTo(u.uReveal, { value: 0.02 }, { value: 1.04, duration: 1.5, ease: 'power2.out', delay: 0.25, overwrite: true });
      } else {
        u.uReveal.value = 1.04;
      }
    } else {
      if (prevRect.w < 1) t.setRect(this.layout === 'L' ? this.metrics().preview : { x: this.W() * 0.5, y: H * 0.5, w: 2, h: 2.5 });
      t.snapshot();
      gsap.to(u.uAlpha, { value: 1, duration: 0.35, ease: 'power2.out', overwrite: true });
      gsap.to(t, { hover: 0, color: 0, duration: 0.7, ease: 'power2.inOut', overwrite: 'auto' });
      gsap.to(t, { mix: 1, duration: 1.25, ease: 'power2.inOut', overwrite: 'auto' });
      gsap.to(u.uReveal, { value: 1.04, duration: 0.9, ease: 'power2.out', overwrite: 'auto' });
    }

    // 页面基调保持本站黑白（默认纸色 + 墨色），不用作品调色盘染色
    this._tintActive = false;
    this.applyDefaultPaper(true);
    return true;
  }

  closeDetail({ animate = true } = {}) {
    if (this.mode !== 'single') return;
    const e = this.openIndex;
    const hero = this.heroPlane;
    const nItems = this.items.length;
    this.mode = 'layout';
    this.openIndex = -1;
    this.heroPlane = null;

    // 独立 extraPlane（跨分类作品）只负责淡出回收，不参与画廊槽位
    const xp = this.extraPlane;
    if (xp && xp.active) {
      gsap.killTweensOf(xp, 'mix,offsetY,offsetX');
      gsap.killTweensOf(xp.material.uniforms.uAlpha);
      gsap.killTweensOf(xp.material.uniforms.uReveal);
      xp.material.uniforms.uReveal.value = 1.04;
      gsap.to(xp.material.uniforms.uAlpha, {
        value: 0, duration: animate ? 0.45 : 0, ease: 'power2.out', overwrite: 'auto',
        onComplete: () => {
          if (xp !== this.heroPlane) { xp.active = false; xp.mesh.visible = false; }
        },
      });
    }

    // H/V 先把滚动定位到对应作品槽位；列表/总长全程未变，槽位与索引严格一一对应
    if (this.layout === 'H' || this.layout === 'V') {
      this.scroll.infinite = true;
      const idx = e >= 0 && e < nItems ? e : Math.min(Math.max(0, this.currentIndex || 0), Math.max(0, nItems - 1));
      const r = this.scrollTargetForItem(idx, this.scroll.target, true);
      this.scroll.target = r;
      this.scroll.current = r;
      this.currentIndex = idx;
      this.selected = idx;
      this.scroll.enabled = this.active;
    } else if (this.layout === 'L') {
      this.scroll.infinite = false;
      const pIdx = e >= 0 && e < this.planes.length ? e : (this.previewIdx >= 0 && this.previewIdx < this.planes.length ? this.previewIdx : 0);
      this.previewIdx = pIdx;
      this.listHover = pIdx;
      this.listRest = true;
      this.scroll.min = 0;
      this.scroll.max = this.getListOverflow();
      this.scroll.enabled = this.active && this.scroll.max > 0;
    } else {
      this.scroll.infinite = false;
      this.scroll.enabled = false;
    }

    this.planes.forEach((s, o) => {
      gsap.killTweensOf(s, 'mix,offsetY,offsetX,hover,color');
      gsap.killTweensOf(s.material.uniforms.uAlpha);
      gsap.killTweensOf(s.material.uniforms.uReveal);
      s.material.uniforms.uReveal.value = 1.04;
      if (!s.active) {
        s.material.uniforms.uAlpha.value = 0;
        s.offsetX = 0; s.offsetY = 0; s.mix = 1;
        s.mesh.visible = false;
        return;
      }
      s.color = 0; s.colorT = 0;
      s.dimT = 0; s.washT = 0; s.hover = 0; s.hoverT = 0;
      s.offsetX = 0;
      if (s.baseTex) s.mesh.visible = true;
      const targetA = this.layout === 'L' ? (o === this.previewIdx ? 1 : 0) : 1;
      if (s === hero) {
        s.snapshot();
        s.mesh.renderOrder = 5;
        gsap.to(s.material.uniforms.uAlpha, { value: targetA, duration: animate ? 0.55 : 0, ease: 'power2.out', overwrite: 'auto' });
        gsap.to(s, {
          mix: 1, duration: animate ? 1.15 : 0, ease: 'power2.inOut', overwrite: 'auto',
          onComplete: () => { s.mesh.renderOrder = 0; },
        });
        gsap.to(s, { offsetY: 0, duration: animate ? 0.9 : 0, ease: 'power2.out', overwrite: 'auto' });
      } else {
        // mix 直接归 1，保证当帧就落在 layoutRect 精确槽位上，杜绝中途 mix 残留引发的位置错乱/闪现
        s.mix = 1;
        s.mesh.renderOrder = 0;
        gsap.to(s.material.uniforms.uAlpha, {
          value: targetA, duration: animate ? 0.7 : 0, delay: animate ? 0.3 + (o % 5) * 0.045 : 0, ease: 'power2.out', overwrite: 'auto',
        });
        gsap.to(s, {
          offsetY: 0, duration: animate ? 0.9 : 0, delay: animate ? 0.25 + (o % 5) * 0.045 : 0, ease: 'power2.out', overwrite: 'auto',
        });
      }
    });
    this.setHover(-1);
    this._tintCall?.kill();
    this._tintActive = false;
    this.applyDefaultPaper(!animate);
  }

  scrollTargetForItem(i, current, useFocus = false) {
    if (this.layout === 'G') return current;
    const m = this.metrics();
    const base = (useFocus ? this.focusAt(m) : (this.layout === 'H' ? this.W() : this.H()) / 2) + m.step;
    const a = i * m.step - base;
    return a + Math.round((current - a) / m.total) * m.total;
  }

  // 内部统一执行布局应用（切换分类或切换排版共用，对应原站 mt + setLayout）
  applyLayoutSet(nextLayout, animate, activePlanes) {
    this.mode = 'layout';
    this.openIndex = -1;
    this.heroPlane = null;
    if (this.extraPlane) {
      gsap.killTweensOf(this.extraPlane, 'mix,offsetY,offsetX');
      gsap.killTweensOf(this.extraPlane.material.uniforms.uAlpha);
      this.extraPlane.active = false;
      this.extraPlane.mesh.visible = false;
    }
    const prevLayout = this.layout;
    const targetL = nextLayout === 'L';
    const prevListHover = this.listHover >= 0 ? this.listHover : 0;
    const hoverIdx = targetL
      ? (prevLayout === 'L' && activePlanes[prevListHover] ? prevListHover : 0)
      : -1;
    this._tintCall?.kill();

    this.listHover = targetL ? hoverIdx : -1;
    this.previewIdx = targetL ? hoverIdx : -1;
    this._previewReq = (this._previewReq || 0) + 1;
    this.listRest = targetL;

    activePlanes.forEach((p) => {
      gsap.killTweensOf(p, 'offsetX,offsetY,mix');
      p.offsetX = 0; p.offsetY = 0; p.introFrom = 0;
      const u = p.material.uniforms.uAlpha;
      gsap.killTweensOf(u);
      if (p._isNew) {
        u.value = 0;
      } else {
        u.value = targetL && p.index !== hoverIdx ? 0 : (nextLayout === 'L' ? 0 : 1);
      }
      if (p.baseTex) p.mesh.visible = true;
      p.snapshot();
      if (p._isNew) {
        p.startRect = { ...p.rect };
        p.material.uniforms.uReveal.value = 0.02;
      }
      p.mesh.renderOrder = p.index % 5;
    });

    this.layout = nextLayout;

    this.scroll.reset();
    this.scroll.enabled = false;
    this.scroll.axis = nextLayout === 'H' ? 'x' : 'y';
    const settleScroll = () => {
      if (this.layout !== nextLayout || this.destroyed) return;
      this.scroll.reset();
      this.scroll.axis = nextLayout === 'H' ? 'x' : 'y';
      if (nextLayout === 'H' || nextLayout === 'V') {
        this.scroll.infinite = true;
        const t = this.scrollTargetForItem(0, 0, true);
        this.scroll.target = t;
        this.scroll.current = t;
        this.scroll.enabled = this.active && this.mode === 'layout';
      } else if (nextLayout === 'L') {
        this.scroll.infinite = false;
        this.scroll.min = 0;
        this.scroll.max = this.getListOverflow();
        this.scroll.enabled = this.active && this.mode === 'layout' && this.scroll.max > 0;
      } else {
        this.scroll.infinite = false;
        this.scroll.enabled = false;
      }
    };
    settleScroll();
    const W0=this.W(),H0=this.H(),m0=this.metrics();
    const visible=activePlanes.map((p,i)=>{
      const r=this.layoutRect(i,this.scroll.current,m0);
      const coverage=Math.max(0,Math.min(W0,r.x+r.w/2)-Math.max(0,r.x-r.w/2))*Math.max(0,Math.min(H0,r.y+r.h/2)-Math.max(0,r.y-r.h/2))/Math.max(1,r.w*r.h);
      return {p,coverage,score:Math.hypot((r.x-W0/2)/W0,(r.y-H0/2)/H0)+(1-coverage)*2};
    }).filter(c=>c.coverage>.05).sort((a,b)=>a.score-b.score);
    visible.forEach((c,i)=>this.cache.prioritize(c.p.textureUrl,i===0?4:2));

    if (targetL && activePlanes[hoverIdx]) this.ensurePlaneShown(activePlanes[hoverIdx]);

    if (!animate || this.reducedMotion()) {
      activePlanes.forEach((p) => {
        p.mix = 1;
        p._isNew = false;
        p.mesh.renderOrder = 0;
        p.material.uniforms.uReveal.value = 1.04;
        if (!targetL || p.index === hoverIdx) p.material.uniforms.uAlpha.value = 1;
      });
      this.updateListScrollDom();
      return;
    }

    const W = this.W(); const H = this.H();
    const ranks = new Array(activePlanes.length);
    activePlanes
      .map((p, i) => ({ i, d: Math.hypot(p.startRect.x - W / 2, p.startRect.y - H / 2) }))
      .sort((a, b) => a.d - b.d)
      .forEach(({ i }, rank) => { ranks[i] = rank; });
    const span = Math.max(1, activePlanes.length - 1);
    let maxDelay = 0;
    activePlanes.forEach((p, i) => {
      const delay = (ranks[i] / span) * 0.25;
      maxDelay = Math.max(maxDelay, delay);
      p._isNew = false;
      if (p.material.uniforms.uAlpha.value < 1 && (!targetL || i === hoverIdx)) {
        gsap.to(p.material.uniforms.uAlpha, { value: 1, duration: 0.8, ease: 'power2.out', delay, overwrite: 'auto' });
      }
      gsap.to(p, {
        mix: 1,
        duration: 1.5,
        ease: 'expo.out',
        delay,
        overwrite: 'auto',
        onComplete: () => { p.mesh.renderOrder = 0; },
      });
      gsap.to(p.material.uniforms.uReveal, {
        value: 1.04, duration: 1.2, ease: 'power2.out', delay, overwrite: 'auto',
      });
    });
  }

  ensurePlaneShown(p) {
    gsap.killTweensOf(p.material.uniforms.uAlpha);
    p.material.uniforms.uAlpha.value = Math.max(p.material.uniforms.uAlpha.value, 1);
  }

  // 公开：01–04 排版切换
  setLayout(layoutCode, animate = true) {
    if (!['H', 'G', 'V', 'L'].includes(layoutCode)) return;
    this.transitionTo(layoutCode, null, { animate });
  }

  showListInfoDefault() {
    this.listRest = true;
  }

  // 首次进入 ECHOES 的丝带入场（原站 f.intro）
  pinPageFocal(plane) {
    if (!plane?.active || this.mode !== 'layout' || !plane.textureUrl) return false;
    const entry=this.cache.map.get(plane.textureUrl);
    if(this._pageFocal!==plane){
      this._pageFocal=plane;this._pageFocalTexture=null;this._pageFocalRendered=false;
      // During the covered page-entry only, freeze this card at its actual
      // final grid coordinates. Leave the four layout animations untouched.
      gsap.killTweensOf(this.scroll,'target');this.scroll.target=this.scroll.current;this.scroll.velocity=0;
      gsap.killTweensOf(plane,'mix,offsetX,offsetY');plane.mix=1;
      plane.offsetX=0;plane.offsetY=0;plane.introFrom=0;
    }
    if(entry?.status!=='ready'||!entry.texture){this.cache.prioritize(plane.textureUrl,5);return false;}
    if(this._pageFocalTexture!==entry.texture){
      this._pageFocalTexture=entry.texture;this._pageFocalRendered=false;
      const u=plane.material.uniforms;
      // A recycled plane can still be showing the previous article's
      // texture. Force the exact decoded cover only while it is masked.
      if(plane.baseTex!==entry.texture)plane.setTexture(entry);
      gsap.killTweensOf(u.uMix);u.uMix.value=1;u.uFromMap.value=null;
      gsap.killTweensOf(u.uReveal);gsap.killTweensOf(u.uAlpha);
      u.uReveal.value=1.04;u.uAlpha.value=1;
      u.uIntroAmp.value=0;u.uIntroBend.value=0;u.uIntroPar.value=0;
      plane.mesh.visible=true;
    }
    return this._pageFocalRendered?.w===this.W()&&this._pageFocalRendered?.h===this.H();
  }
  releasePageFocal() { this._pageFocal=null;this._pageFocalTexture=null;this._pageFocalRendered=false; }

  heroPageReady(hero){
    const entry=this.cache.map.get(hero?.textureUrl);
    if(entry?.status==='loading')this.cache.prioritize(hero.textureUrl,5);
    return !!(hero&&entry?.status==='ready'&&entry.texture===hero.baseTex&&this._pageHeroPaint?.plane===hero&&this._pageHeroPaint.texture===entry.texture);
  }

  intro() {
    const W = this.W(); const H = this.H();
    const planes = this.planes;
    planes.forEach((p) => {
      p.mix = 1;
      p.material.uniforms.uAlpha.value = this.layout === 'L' && p.index !== (this.listHover >= 0 ? this.listHover : 0) ? 0 : 1;
      gsap.to(p.material.uniforms.uAlpha, {
        value: this.layout === 'L' && p.index !== (this.listHover >= 0 ? this.listHover : 0) ? 0 : 1,
        duration: 0.8, ease: 'power2.out',
      });
    });
    if (this.reducedMotion()) {
      planes.forEach((p) => { p.material.uniforms.uReveal.value = 1.04; });
      return;
    }
    const reveal = (p, delay, dur = 1.6) => gsap.to(p.material.uniforms.uReveal, {
      value: 1.04, duration: dur, ease: 'power2.out', delay, overwrite: 'auto',
    });
    if (this.layout === 'H') {
      this._introT0 = gsap.ticker.time - 0.45;
      [...planes].sort((a, b) => a.rect.x - b.rect.x).forEach((p, i) => {
        const u = Math.min(i, 9);
        p.introFrom = W * Z.from + u * W * Z.spread;
        p.offsetX = p.introFrom;
        gsap.to(p, {
          offsetX: 0, duration: Z.dur, ease: Z.ease, delay: Z.delay + u * Z.stagger, overwrite: 'auto',
          onComplete: () => { p.introFrom = 0; },
        });
        reveal(p, Z.revealDelay + u * Z.stagger, Z.revealDur);
      });
      return;
    }
    if (this.layout === 'V') {
      [...planes].sort((a, b) => a.rect.y - b.rect.y).forEach((p, i) => {
        const u = Math.min(i, 9);
        p.offsetY = H * 0.7 + u * H * 0.05;
        gsap.to(p, { offsetY: 0, duration: 2.1, ease: 'expo.out', delay: 0.05 + u * 0.075, overwrite: 'auto' });
        reveal(p, 0.12 + u * 0.075, 1.7);
      });
      return;
    }
    // G / L：按离中心距离涟漪浮出
    [...planes].sort((a, b) => Math.hypot(a.rect.x - W / 2, a.rect.y - H / 2) - Math.hypot(b.rect.x - W / 2, b.rect.y - H / 2))
      .forEach((p, i) => {
        const delay = 0.15 + Math.min(i, 8) * 0.07;
        p.offsetY = H * 0.08;
        gsap.to(p, { offsetY: 0, duration: 1.6, ease: 'expo.out', delay, overwrite: 'auto' });
        reveal(p, delay, 1.6);
      });
  }

  hitTest(x, y) {
    if (this.mode !== 'layout' || this.layout === 'L') return -1;
    // 后渲染的在上：优先 hit renderOrder 大的、再按 selected 优先
    let best = -1;
    for (let i = 0; i < this.planes.length; i += 1) {
      if (this.planes[i].contains(x, y)) best = i;
    }
    return best;
  }

  setPointer(x, y, hitIndex) {
    this.pointer.x = x; this.pointer.y = y;
    this.driftCard = this.finePointer() ? hitIndex : -1;
  }

  setHover(idx) {
    this.hoverIndex = idx;
    const fine = this.finePointer();
    this.planes.forEach((p, i) => {
      if (!p.active) return;
      const on = (this.layout === 'G' && i === this.selected && this.expand > 0.01) || i === idx;
      const target = on ? 1 : 0;
      // 保留悬停颜色溶解：从鼠标进入点逐渐扩散出真实颜色；进入点固定，不随鼠标在卡片内移动而追随
      if (p.colorT !== target) {
        p.colorT = target;
        const entry = p.material.uniforms.uEntry.value;
        if (target) {
          const pos = fine ? p.uvAt(this.pointer.x, this.pointer.y) : { u: 0.5, v: 0.5 };
          p.floodT.set(pos.u, pos.v);
          if (p.color < 0.03) entry.set(pos.u, pos.v);
        } else {
          p.floodT.copy(entry);
        }
        gsap.to(p, { color: target, duration: target ? NE.inDur : NE.outDur, ease: 'power2.out', overwrite: 'auto' });
      }
      if (p.hoverT !== target) {
        p.hoverT = target;
        if (target && p.hover < 0.03) {
          const uv = i === this.driftCard ? p.uvAt(this.pointer.x, this.pointer.y) : { u: 0.5, v: 0.5 };
          p.cursorU = uv.u; p.cursorV = uv.v;
        }
        gsap.to(p, { hover: target ? (fine ? 1 : WS) : 0, duration: target ? NE.inDur : NE.outDur, ease: 'power2.out', overwrite: 'auto' });
      }
    });
  }

  // Index 排版列表悬停 / 初始预览（严格对齐原站 setListHover + swapPreview）
  setListHover(e, t = false) {
    const s = this.listHover;
    const o = this.listRest;
    this.listHover = e;
    this.listRest = t && e >= 0;
    const r = this.planes[e];
    if (r && this.listRest) {
      if (r.colorT !== 0) {
        r.colorT = 0;
        gsap.killTweensOf(r, 'color');
        gsap.to(r, { color: 0, duration: 0.9, ease: 'power2.out' });
      }
    } else if (r && o && e !== s && this.planes[s]) {
      const prevP = this.planes[s];
      gsap.killTweensOf(r, 'color');
      r.colorT = 0; r.color = 0;
      r.tone = prevP.tone; r.shown = true;
    }
    if (!r) return;
    const shown = this.previewIdx >= 0 ? this.previewIdx : s;
    if (this.layout === 'L' && e !== shown) {
      this.requestPreview(s, e);
      return;
    }
    const n = r.material.uniforms.uAlpha;
    if (!gsap.getTweensOf(n).length) n.value = 1;
  }

  // 请求切换预览：目标贴图未就绪时保留当前预览不塌缩，就绪后自动补做溶解换图
  requestPreview(fromIdx, toIdx) {
    const shownIdx = this.previewIdx >= 0 ? this.previewIdx : fromIdx;
    const newP = this.planes[toIdx];
    if (!newP || toIdx === shownIdx) return;
    const req = ++this._previewReq;
    if (!newP.baseTex) {
      const url = newP.textureUrl || newP.work?.imageSrc || newP.work?.fullSrc;
      if (url) {
        this.cache.load(url).then((loaded) => {
          if (this.destroyed || req !== this._previewReq || this.layout !== 'L') return;
          if (loaded) newP.setTexture(loaded);
          const curShown = this.previewIdx >= 0 ? this.previewIdx : shownIdx;
          if (toIdx !== curShown) this.swapPreview(curShown, toIdx);
        });
      }
      return;
    }
    this.swapPreview(shownIdx, toIdx);
  }

  swapPreview(fromIdx, toIdx) {
    const oldP = this.planes[fromIdx];
    const newP = this.planes[toIdx];
    const pv = this.metrics().preview;
    const collapsed = { x: pv.x, y: pv.y, w: 0.001, h: 0.001 };
    if (!oldP || !newP) return;
    this.previewIdx = toIdx;
    if (this.mode !== 'layout') {
      oldP.setRect(collapsed);
      return;
    }
    const a = oldP.rect.w > 1 ? { ...oldP.rect } : { ...pv };
    const canMix = this.prepareDissolve(oldP, newP);
    const uA = oldP.material.uniforms.uAlpha;
    const uB = newP.material.uniforms.uAlpha;
    const midTween = oldP.mix < 1 && gsap.getTweensOf(oldP).find((tw) => tw.vars.mix === 1);
    gsap.killTweensOf(newP, 'mix,offsetX,offsetY');
    gsap.killTweensOf(uB);
    newP.startRect = { ...oldP.startRect };
    newP.setRect(a);
    newP.material.uniforms.uSize.value.set(a.w, a.h);
    newP.mix = 1;
    if (midTween) {
      gsap.fromTo(newP, { mix: 0 }, { mix: 1, duration: midTween.duration(), ease: midTween.vars.ease, overwrite: 'auto' });
    }
    newP.offsetX = oldP.offsetX;
    newP.offsetY = oldP.offsetY;
    if (newP.offsetX || newP.offsetY) gsap.to(newP, { offsetX: 0, offsetY: 0, duration: 0.6, ease: 'power2.out' });
    uB.value = uA.value;
    if (uB.value < 1) gsap.to(uB, { value: 1, duration: 0.5, ease: 'power2.out' });
    gsap.killTweensOf(oldP, 'mix');
    oldP.mix = 1;
    oldP.setRect(collapsed);
    if (canMix) this.crossfade(newP);
  }

  freezePreview(p, rect) {
    const r = this.renderer;
    if (!this.xfadeTargets) this.xfadeTargets = [new THREE.WebGLRenderTarget(4, 4), new THREE.WebGLRenderTarget(4, 4)];
    const target = this.xfadeTargets[this.xfadeTarget];
    this.xfadeTarget = 1 - this.xfadeTarget;
    const pr = r.getPixelRatio();
    target.setSize(Math.max(4, Math.round(rect.w * pr)), Math.max(4, Math.round(rect.h * pr)));
    this.xfadeCam.left = -rect.w / 2; this.xfadeCam.right = rect.w / 2;
    this.xfadeCam.top = rect.h / 2; this.xfadeCam.bottom = -rect.h / 2;
    this.xfadeCam.updateProjectionMatrix();
    const pos = p.mesh.position.clone();
    p.mesh.position.set(0, 0, 0);
    p.material.blending = THREE.NoBlending;
    r.setRenderTarget(target);
    r.render(p.mesh, this.xfadeCam);
    r.setRenderTarget(null);
    p.material.blending = THREE.NormalBlending;
    p.mesh.position.copy(pos);
    return target.texture;
  }

  prepareDissolve(oldP, newP) {
    const su = oldP.material.uniforms; const nu = newP.material.uniforms;
    const ok = !this.reducedMotion() && oldP.rect.w > 1 && su.uMap.value && nu.uMap.value;
    if (!ok) { nu.uMix.value = 1; return false; }
    if (this.xfade === oldP && su.uMix.value < 0.999) {
      nu.uFromMap.value = this.freezePreview(oldP, oldP.rect);
      nu.uFromSize.value.set(oldP.rect.w, oldP.rect.h);
      nu.uFromZoom.value = 1;
      nu.uFromRaw.value = 1;
    } else {
      nu.uFromMap.value = su.uMap.value;
      nu.uFromSize.value.copy(su.uImageSize.value);
      nu.uFromZoom.value = 1 + (1 - su.uReveal.value) * 0.18 - su.uHover.value * NE.zoom;
      nu.uFromRaw.value = 0;
    }
    gsap.killTweensOf(su.uMix); su.uMix.value = 1;
    gsap.killTweensOf(nu.uMix); nu.uMix.value = 0;
    return true;
  }

  crossfade(p) {
    const u = p.material.uniforms;
    this.xfade = p;
    gsap.to(u.uMix, {
      value: 1, duration: 0.85, ease: 'power2.inOut', overwrite: true,
      onComplete: () => { u.uFromMap.value = null; if (this.xfade === p) this.xfade = null; },
    });
  }

  // 点击卡片高亮（严格对齐原站 ri()）
  highlight(i, { openIfRepeat = false } = {}) {
    const work = this.planes[i]?.work || this.items[i];
    if (!work || this.layout === 'L') return;
    const now = performance.now();
    if (i === this.selected && !this.closing) {
      if (openIfRepeat || now >= this.keTime) this.openWork(work);
      return;
    }
    const switching = this.selected >= 0 && this.selected !== i && this.expand > 0.05;
    if (i !== this.selected || switching) this.keTime = now + (HOVER_CD[this.layout] ?? 1250);
    this.setSelected(i);
    this.hoverIndex = i;
    this._tintCall?.kill();
    const tintApply = () => {
      if (this.layout !== 'L' && this._highlightIdx === i) this.applyProjectTint(this.planes[i]?.palette || null);
    };
    this._highlightIdx = i;
    this.setHover(i);
    if (this.layout !== 'G') {
      const t = this.scrollTargetForItem(i, this.scroll.target, false);
      gsap.to(this.scroll, { target: t, duration: 0.9, ease: 'power3.inOut', overwrite: 'auto' });
    }
    this._prevTinted = i;
    if (switching) {
      this._tintCall = gsap.delayedCall(0.38, tintApply);
    } else {
      tintApply();
    }
    this.onSelectionChange(i, work, { switching });
  }

  clearHighlight({ immediate = false, silent = false } = {}) {
    this._tintCall?.kill();
    this._highlightIdx = -1;
    const hadSelection = this.selected >= 0 || this._tintActive || this.expand > 0.001;
    if (!hadSelection) {
      if (!silent) this.onSelectionChange(-1, null);
      return;
    }
    if (immediate || this.reducedMotion()) {
      gsap.killTweensOf(this, 'expand');
      this.selected = -1;
      this.expand = 0;
      this.closing = false;
    } else {
      this.setSelected(-1);
    }
    this.setHover(-1);
    this._tintActive = false;
    this._prevTinted = -1;
    this.applyDefaultPaper(immediate);
    if (!silent) this.onSelectionChange(-1, null);
  }

  applyProjectTint(palette) {
    const W = this.W();
    void W;
    const bg = palette ? (this.isLightTheme() ? this.getBg() : palette.darkBg) : this.getBg();
    const ink = palette ? (this.isLightTheme() ? '#1a1a18' : palette.darkInk) : this.getInk();
    const displayInk = palette ? (this.isLightTheme() ? mixHex(palette.displayDark, '#000000', 0.25) : palette.displayDark) : this.getInk();
    this._tintActive = true;
    this.setPaper(bg);
    this.smoke.setInk(this.isLightTheme() ? ink : (palette?.smokeDark || ink), 0.9);
    this.onTintChange({ bg, ink, displayInk, active: true });
  }

  applyDefaultPaper(immediate) {
    const bg = this.getBg();
    this.setPaper(bg, immediate ? 0 : 0.9);
    this.smoke.setInk(this.getInk(), immediate ? 0 : 0.9);
    this.onTintChange({ bg, ink: this.getInk(), displayInk: this.getInk(), active: false });
  }

  isLightTheme() { return !document.documentElement.classList.contains('dark'); }

  setPaper(colorCss, duration = 0) {
    const u = this.planes.map((p) => p.material.uniforms.uPaper.value);
    const target = new THREE.Color(colorCss);
    u.forEach((c) => {
      gsap.killTweensOf(c);
      if (!duration) c.copy(target);
      else gsap.to(c, { r: target.r, g: target.g, b: target.b, duration, ease: 'power2.inOut', overwrite: true });
    });
  }

  setSelected(i, { roll = true } = {}) {
    gsap.killTweensOf(this, 'expand');
    const isG = this.layout === 'G';
    const dur = isG ? EE.inDur : 0.9;
    this.closing = false;
    if (i < 0) {
      if (isG && roll && this.selected >= 0) this.fireRoll(this.selected, true, EE.outDur);
      this.closing = this.selected >= 0;
      gsap.to(this, {
        expand: 0, duration: isG ? EE.outDur : SS.dur, ease: isG ? 'power3.out' : SS.ease, overwrite: 'auto',
        onComplete: () => { this.selected = -1; this.closing = false; },
      });
      return;
    }
    if (this.selected >= 0 && this.selected !== i && this.expand > 0.01) {
      if (isG) this.fireRoll(this.selected, true, 0.45);
      gsap.to(this, {
        expand: 0, duration: 0.45, ease: 'power2.inOut', overwrite: 'auto',
        onComplete: () => {
          this.selected = i;
          this._ringCard = -1;
          if (isG) this.fireRoll(i, false, dur);
          gsap.to(this, { expand: 1, duration: dur, ease: 'power2.out' });
        },
      });
      return;
    }
    this.selected = i;
    this._ringCard = -1;
    if (isG) this.fireRoll(i, false, dur);
    gsap.to(this, { expand: 1, duration: dur, ease: 'power2.out', overwrite: 'auto' });
  }

  rollEnv() {
    const r = this.roll;
    if (!r.on) return 0;
    const t = r.t < EE.peak
      ? Math.sin((Math.PI / 2) * (r.t / EE.peak))
      : Math.cos((Math.PI / 2) * ((r.t - EE.peak) / (1 - EE.peak)));
    return t * t + r.carry * ((1 - r.t) ** 3);
  }

  fireRoll(who, outward, dur) {
    if (this.reducedMotion()) return;
    const r = this.roll;
    r.carry = this.rollEnv();
    gsap.killTweensOf(r);
    r.who = who; r.dur = dur; r.t = 0; r.on = true;
    const m = this.metrics();
    this.planes.forEach((p, i) => {
      if (!p.active) return;
      const u = this.layoutRect(i, 0, m);
      let hx = u.x - this.W() / 2; let hy = u.y - this.H() / 2;
      if (i === who) {
        const b = this.bannerRect(i);
        hx = b.x - u.x; hy = b.y - u.y;
      }
      if (outward) { hx = -hx; hy = -hy; }
      if (Math.hypot(hx, hy) < 1) { hx = 0; hy = -1; }
      p.rollDirT.set(hx, -hy).normalize();
      if (r.carry <= 0.02) p.material.uniforms.uRollDir.value.copy(p.rollDirT);
    });
    gsap.to(r, { t: 1, duration: dur, ease: 'none', onComplete: () => { r.on = false; r.carry = 0; } });
  }

  openWork(work) {
    if (!work) return;
    this.onOpenItem(work);
  }

  prepareDetail(work) {
    if (!work || this.mode !== 'layout' || this._pendingDetail) return;
    const plane = this.planes.find(p => p.work?.slug === work.slug);
    if (!plane) return;
    this._pendingDetail = { slug: work.slug };
    this.scroll.enabled = false;
    gsap.killTweensOf(this.scroll, 'target,current');
    this._openGuardUntil = performance.now() + 1500;
  }

  cancelPreparedDetail() {
    this._pendingDetail = null;
    if (this.mode === 'layout') this.setPaused(!this.active);
  }

  openIndexExternal(i) {
    const w = this.items[i];
    if (w) this.openWork(w);
  }

  // 详情分栏同步焦点（详情里换篇时左半区跟着定位）
  focusSlugExternal(slug) {
    const i = this.items.findIndex((w) => w.slug === slug);
    if (i < 0) return;
    if (this.layout === 'L') {
      this.setListHover(i, false);
    } else {
      const t = this.scrollTargetForItem(i, this.scroll.target, true);
      this.scroll.target = t;
      gsap.to(this.scroll, { target: t, duration: 0.8, ease: 'power3.inOut', overwrite: true });
    }
  }

  updateListScrollDom() {
    const ul = this.getListEl();
    if (ul) ul.style.transform = `translate3d(0, ${-this.scroll.current}px, 0)`;
  }

  refreshListBounds() {
    if (this.layout !== 'L' || this.destroyed) return;
    this.scroll.min = 0;
    this.scroll.max = this.getListOverflow();
    this.scroll.enabled = this.active && this.mode === 'layout' && !this._pendingDetail && this.scroll.max > 0;
  }

  frame(dt) {
    if (this._pendingDetail) return;
    const r = this.containerRect();
    if (r.width < 2 || r.height < 2) return;
    const W = r.width; const H = r.height;
    this._frameSize = { w: W, h: H };

    // 关闭鼠标跟随的水墨烟雾漂浮效果：不渲染烟雾平面，也不再跑每帧流体模拟
    this.smoke.mesh.visible = false;

    this.scroll.update(dt);
    const scrollPos = this.scroll.current;
    const vel = this.scroll.velocity;

    // 速度与弯曲 / 波浪 / 噪声位移（原站 update 头部参数）
    const bendTarget = this.mode === 'layout' ? clamp(vel * 0.36, -32, 32) : 0;
    this._bendCur = lerp(this._bendCur, bendTarget, 0.07);
    if (this.layout === 'H') this.bend.set(this._bendCur, 0);
    else if (this.layout === 'V') this.bend.set(0, -this._bendCur);
    else this.bend.set(0, 0);

    const now = gsap.ticker.time;
    const wv = WAVE[this.layout];
    const waveOn = Boolean(wv) && this.mode === 'layout';
    this._velNorm = lerp(this._velNorm, Math.min(Math.abs(vel) / 24, 1), 0.06);
    const wInfluence = wv ? lerp(1, this._velNorm, wv.waveVelInfluence) : 0;
    this._waveAmp = lerp(this._waveAmp, waveOn ? wv.waveAmp * wInfluence : 0, 0.1);
    this._dispCur = lerp(this._dispCur, waveOn ? this._velNorm * wv.dispAmp : 0, wv ? wv.dispLerp : 0.06);
    const shiftAmt = this.mode === 'layout' ? clamp(vel * 9e-5, -0.004, 0.004) : 0;
    this.shift.set(this.layout === 'H' ? shiftAmt : 0, this.layout === 'H' ? 0 : shiftAmt);

    const rollE = this.rollEnv();
    const rotLerp = 1 - Math.exp(-gsap.ticker.deltaRatio(60) * 0.16);
    const cursorLerp = 1 - Math.exp(-gsap.ticker.deltaRatio(60) * NE.lag);

    const m = this.metrics();
    const n = this.planes.length;
    let closest = 1;
    let closestIdx = this.currentIndex;
    const k = this.expand;
    const q = this.selected >= 0 && k > 0.001 && this.mode === 'layout' && this.layout !== 'L'
      ? this.layoutRect(this.selected, scrollPos, m)
      : null;
    let ie = null;
    if (!q) this._ringCard = -1;
    else if (this.layout === 'H' || this.layout === 'V') {
      const d = this.selected * m.step - scrollPos - m.step;
      if (this._ringCard !== this.selected) {
        this._ringCard = this.selected;
        this._ringLoops = Math.round((d - (this.layout === 'H' ? W : H) / 2) / m.total);
      }
      const first = m.banner / 2 + m.hlGap + (TE * (this.layout === 'H' ? m.w : m.h)) / 2;
      ie = {
        at: d - this._ringLoops * m.total,
        first,
        length: lerp(m.total, 2 * first + (n - 2) * m.hlStep, k),
      };
    }
    const wrapRing = (v) => (ie ? wrapMod(ie.at + v + m.step, ie.length) - m.step : v);
    const baseTone = this.mode === 'layout' && this.layout !== 'L' ? 1 : 0;
    const restIdx = this.mode === 'layout' && this.layout === 'L' && this.listRest
      ? (this.previewIdx >= 0 ? this.previewIdx : this.listHover)
      : -1;
    const mobile = this.isMobileWindow();

    this.planes.forEach((p, i) => {
      if (!p.active) return;
      p.toneT = i === restIdx ? 1 : baseTone;

      const g = this.mode === 'layout' ? this.layoutRect(i, scrollPos, m) : null;
      if (this.mode === 'layout') {
        const mobileHV = mobile && (this.layout === 'H' || this.layout === 'V');
        if (q) {
          if (this.layout === 'G' || mobileHV) {
            if (i === this.selected) {
              const b = this.bannerRect(i);
              g.x = lerp(g.x, b.x, k); g.y = lerp(g.y, b.y, k);
              g.w = lerp(g.w, b.w, k); g.h = lerp(g.h, b.h, k);
            } else {
              const dx = g.x - W / 2; const dy = g.y - H / 2;
              const len = Math.hypot(dx, dy) || 1;
              const push = Math.max(W, H) * 1.15 * k;
              g.x += (dx / len) * push; g.y += (dy / len) * push;
            }
          } else if (i === this.selected) {
            if (this.layout === 'H') {
              g.x = wrapRing(0);
              g.w += (m.banner - m.w) * k;
              g.h *= 1 + 0.06 * k;
            } else {
              g.y = wrapRing(0);
              g.h += (m.banner - m.h) * k;
              g.w *= 1 + 0.04 * k;
            }
          } else {
            const totalN = n;
            const half = Math.floor(totalN / 2);
            const rel = (((i - this.selected) % totalN) + totalN + half) % totalN - half;
            const targetRing = Math.sign(rel) * (ie.first + (Math.abs(rel) - 1) * m.hlStep);
            const pos = wrapRing(lerp(rel * m.step, targetRing, k));
            if (this.layout === 'H') g.x = pos; else g.y = pos;
          }
        }

        if (this.layout === 'L' && p.mix >= 1) p.setRect(lerpRect(p.rect, g, 1 - Math.pow(1 - 0.11, Math.min(dt, 0.1) * 60)));
        else p.setRect(p.mix >= 1 ? g : lerpRect(p.startRect, g, p.mix));

        if (this.layout === 'G' || mobileHV) {
          p.dimT = p.hoverT > 0.5 || i === this.selected ? 0 : 0.22;
          p.mesh.renderOrder = i === this.selected && k > 0.01 ? 3 : 0;
        } else if (this.layout === 'L') {
          p.dimT = 0;
          p.mesh.renderOrder = i === this.previewIdx ? 2 : 0;
        } else {
          const isHi = p.hoverT > 0.5 || i === this.selected;
          const baseDim = 0.45 * (g.d || 0);
          p.dimT = isHi ? 0 : (this.selected >= 0 ? lerp(baseDim, Math.max(baseDim, BO), k) : baseDim);
        }
        const isSelectedBanner = i === this.selected && this.layout !== 'L' && !mobile;
        p.washT = isSelectedBanner ? XO * (this.closing ? k : 1) : 0;
        if (isSelectedBanner && this.closing) p.wash = p.washT;

        if ((g.d || 0) < closest) { closest = g.d || 0; closestIdx = i; }
      } else if (this.mode === 'single' && p === this.heroPlane) {
        // 原站 update 的 mode==="single" && E===openIndex 分支：只让 hero 平面飞向 heroRect()
        const hg = this.heroRect();
        p.setRect(p.mix >= 1 ? hg : lerpRect(p.startRect, hg, p.mix));
        p.dimT = 0;
        p.washT = 0;
        p.hoverT = 0;
        p.mesh.renderOrder = 5;
      } else {
        // single 模式下非 hero 平面留在原 rect（仅靠 uAlpha 淡出 + offsetY 下沉），与原站一致
        p.washT = 0;
        p.dimT = 0;
      }

      const u = p.material.uniforms;
      u.uTime.value = now;
      u.uWaveAmp.value = this._waveAmp;
      if (wv) {
        u.uWaveFreq.value = TAU / wv.wavelength;
        u.uWaveSpeed.value = wv.waveSpeed;
        u.uDispScale.value = wv.dispScale;
      }
      const isV = this.layout === 'V';
      u.uWaveAxis.value.set(isV ? 0 : 1, isV ? 1 : 0);
      u.uWorld.value = isV ? H / 2 - (p.rect.y + p.offsetY) : (p.rect.x + p.offsetX) - W / 2;

      const ratio = p.introFrom > 0 ? clamp(p.offsetX / p.introFrom, 0, 1) : 0;
      const env = ratio > 0 ? ratio ** Z.envPow : 0;
      const scaleW = W / 1440;
      u.uIntroAmp.value = Z.waveAmp * scaleW * env;
      u.uIntroFreq.value = TAU / (Z.wavelength * scaleW);
      u.uIntroPhase.value = env > 0 ? -(now - (this._introT0 || 0)) * Z.waveSpeed : 0;
      u.uIntroBend.value = Z.bend * scaleW * env;
      u.uIntroPar.value = env > 0 ? Z.parallax * ratio ** Z.parPow : 0;

      if (this.roll.on || u.uRollEnv.value !== 0) {
        const dir = u.uRollDir.value;
        const curA = Math.atan2(dir.y, dir.x);
        const tgtA = Math.atan2(p.rollDirT.y, p.rollDirT.x);
        let diff = tgtA - curA;
        diff = ((diff + Math.PI) % TAU + TAU) % TAU - Math.PI;
        const nextA = curA + diff * rotLerp;
        dir.set(Math.cos(nextA), Math.sin(nextA));
        const bRect = this.bannerRect(i);
        const N = rollE * (i === this.roll.who ? 1 : EE.others);
        const amp = N * scaleW * clamp(p.rect.w / Math.max(bRect.w, 1), 0.45, 1);
        u.uRollEnv.value = N;
        u.uRollT.value = this.roll.t;
        u.uRollBow.value = EE.bow * amp;
        u.uRollWave.value = EE.wave * amp;
      }

      if (this.mode === 'layout' && i === this.driftCard && !(i === this.selected && k > 0.01)) {
        const uv = p.uvAt(this.pointer.x, this.pointer.y);
        p.cursorU = lerp(p.cursorU, uv.u, cursorLerp);
        p.cursorV = lerp(p.cursorV, uv.v, cursorLerp);
      }
      // 保留颜色溶解（p.color 由 GSAP 驱动，apply() 写入 uColor）；去掉贴图随鼠标漂移的效果
      u.uDrift.value.set(0, 0);
      const singleHero = this.mode === 'single' && p === this.heroPlane;
      if (!this._zero2) this._zero2 = new THREE.Vector2();
      const source = singleHero ? p._detailVisual : null;
      const carry = source ? 1 - p.mix : 0;
      if (source) {
        u.uWaveAmp.value = source.wave * carry;
        u.uRollEnv.value = source.roll * carry;
        u.uRollBow.value = source.rollBow * carry;
        u.uRollWave.value = source.rollWave * carry;
        u.uRollT.value = source.rollT;
        u.uIntroAmp.value = source.introAmp * carry;
        u.uIntroBend.value = source.introBend * carry;
        u.uIntroPar.value = source.introPar * carry;
        u.uIntroPhase.value = source.introPhase;
        if (p.mix >= 1) p._detailVisual = null;
      } else if (singleHero) {
        u.uWaveAmp.value = 0;
      }
      p.apply(
        this.smoke.texture,
        singleHero ? (source ? this._zero2.clone().copy(source.shift).multiplyScalar(carry) : this._zero2) : this.shift,
        singleHero ? (source ? this._zero2.clone().copy(source.bend).multiplyScalar(carry) : this._zero2) : this.bend,
        singleHero ? (source?.disp ?? 0) * carry : this._dispCur,
        W, H, dt,
      );
      if (p === this._pageFocal && this.mode === 'layout') {
        p.mesh.renderOrder=100;u.uWaveAmp.value=0;u.uIntroAmp.value=0;u.uIntroBend.value=0;u.uIntroPar.value=0;
        if(this._pageFocalTexture===p.baseTex&&this._pageFocalTexture){
          u.uReveal.value=1.04;u.uAlpha.value=1;u.uMix.value=1;u.uFromMap.value=null;u.uShift.value.set(0,0);u.uBend.value.set(0,0);u.uDisp.value=0;
          p.mesh.visible=true;
        }
      }
      if (env > 0) u.uShift.value.x += Z.rgb * env;
    });

    if (this.mode === 'layout' && (this.layout === 'H' || this.layout === 'V')) {
      this.currentIndex = this.selected >= 0 ? this.selected : closestIdx;
    }
    const countIdx = this.currentIndex;
    if (countIdx !== this._lastCount) {
      this._lastCount = countIdx;
      this.onCountChange(countIdx, this.items.length);
    }
    if (this.layout === 'L' && this.mode === 'layout') this.updateListScrollDom();

    // 退场淡出的平面继续跟随 uniform 更新并渲染（alpha 由补间驱动到 0 后回收）
    // 跨分类详情的独立 extraPlane：single 模式下跟随 heroRect，关闭淡出期间也持续更新
    const xp = this.extraPlane;
    if (xp && xp.active && xp.mesh.visible) {
      if (this.mode === 'single' && xp === this.heroPlane) {
        const hg = this.heroRect();
        xp.setRect(xp.mix >= 1 ? hg : lerpRect(xp.startRect, hg, xp.mix));
        xp.dimT = 0; xp.washT = 0; xp.hover = 0; xp.hoverT = 0; xp.color = 0;
        xp.mesh.renderOrder = 5;
      }
      xp.material.uniforms.uTime.value = now;
      xp.material.uniforms.uWaveAmp.value = 0;
      if (!this._zero2) this._zero2 = new THREE.Vector2();
      xp.apply(this.smoke.texture, this._zero2, this._zero2, 0, W, H, dt);
    }

    for (let li = this.leavingPlanes.length - 1; li >= 0; li -= 1) {
      const lp = this.leavingPlanes[li];
      lp.material.uniforms.uTime.value = now;
      lp.apply(this.smoke.texture, this.shift, this.bend, this._dispCur, W, H, dt);
    }

    // 主渲染：水墨在最底层（renderOrder=-1），其余平面透明叠加
    this.renderer.render(this.scene, this.camera);
    // A fulfilled cache request is not a paint receipt. The aperture may
    // open only after a frame actually used the selected, uploaded texture.
    if(!this.renderer.getContext().isContextLost()){
      const focal=this._pageFocal;
      if(focal?.mesh.visible&&this._pageFocalTexture&&focal.baseTex===this._pageFocalTexture&&focal.material.uniforms.uMap.value===this._pageFocalTexture)this._pageFocalRendered={w:W,h:H};
      const hero=this.mode==='single'?this.heroPlane:null,u=hero?.material.uniforms;
      this._pageHeroPaint=hero?.mesh.visible&&hero.mix>=.99&&u?.uAlpha.value>.95&&u?.uReveal.value>.98&&u?.uMix.value>.98?{plane:hero,texture:hero.baseTex}:null;
    }
    this._frameSize = null;
  }

  setPaused(paused) {
    this.active = !paused;
    this.scroll.enabled = !paused && !this._pendingDetail && this.mode === 'layout'
      && (this.layout === 'H' || this.layout === 'V' || (this.layout === 'L' && this.getListOverflow() > 0));
    if (paused) {
      this.releasePageFocal();
      this.setHover(-1);
      this.canvas.style.cursor = '';
    }
  }

  syncTheme() {
    const tintIdx = this.mode === 'single' && this.openIndex >= 0 ? this.openIndex : this.selected;
    if (this._tintActive) this.applyProjectTint(this.planes[tintIdx]?.palette || null);
    else this.applyDefaultPaper(true);
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    gsap.ticker.remove(this._tick);
    this._resizeObs.disconnect();
    this.scroll.unbind();
    window.removeEventListener('wheel', this._onWindowWheel);
    const cEl = this.getContainer();
    if (cEl) {
      cEl.removeEventListener('pointermove', this._onPointerMove);
      cEl.removeEventListener('pointerleave', this._onPointerLeave);
      cEl.removeEventListener('click', this._onClick);
      cEl.removeEventListener('dblclick', this._onDblClick);
    }
    this.pool.forEach((p) => {
      gsap.killTweensOf(p);
      gsap.killTweensOf(p.material.uniforms.uAlpha);
      gsap.killTweensOf(p.material.uniforms.uMix);
      gsap.killTweensOf(p.material.uniforms.uReveal);
      p.dispose(this.scene);
    });
    if (this.extraPlane) {
      gsap.killTweensOf(this.extraPlane);
      gsap.killTweensOf(this.extraPlane.material.uniforms.uAlpha);
      gsap.killTweensOf(this.extraPlane.material.uniforms.uMix);
      gsap.killTweensOf(this.extraPlane.material.uniforms.uReveal);
      this.extraPlane.dispose(this.scene);
      this.extraPlane = null;
    }
    this.heroPlane = null;
    gsap.killTweensOf(this);
    gsap.killTweensOf(this.roll);
    gsap.killTweensOf(this.scroll);
    this.smoke.dispose();
    this.cache.dispose();
    this.xfadeTargets?.forEach((t) => t.dispose());
    this.sharedGeo.dispose();
    this.renderer.forceContextLoss();this.renderer.dispose();
  }
}

function hashIt(i, e) {
  const t = Math.sin(i * 12.9898 + e * 78.233) * 43758.5453;
  return t - Math.floor(t);
}

function mixHex(a, b, t) {
  const pa = hexToRgb(a); const pb = hexToRgb(b);
  return toHex(pa.map((v, i) => lerp(v, pb[i], t)));
}
function hexToRgb(hex) {
  const s = String(hex || '#000000').replace('#', '');
  const full = s.length === 3 ? s.split('').map((c) => c + c).join('') : s;
  const n = parseInt(full, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
