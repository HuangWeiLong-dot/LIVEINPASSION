<script setup>
// 通用转场的覆盖层（驱动逻辑在 composables/useIonTransition.js）。
//
// 两层叠在一起，都由同一个进度 t 驱动：
//   .ion__fill   底色，浓度 = t^1.4 —— 聚拢到 t=1 时它把整屏盖满，
//                所以"切画面"（换主题 / 换路由）那一帧用户是看不见的
//   .ion__canvas 粒子场，t=0 时铺满全屏、t=1 时聚成中间一小团
//
// 粒子排布是**抖过的网格**，不是纯随机：随机点读起来是"屏幕上飘着一层灰尘"，
// 网格才读得出"整个画面被量化成了粒子"。网格边长随视口面积走，粒子总数封顶 ——
// 不封顶的话 4K 屏上要画几万个 fillRect，正好在转场那半秒里掉帧。
//
// 密度是**刻意压低**的（用户要求"简化"）：1440×900 上约 1900 颗、方块只有格子的
// 三到四成。密度拉满那版（约 9000 颗、方块占格子六七成）在屏幕中央糊成一片实心
// 马赛克，粒子之间的空隙全没了，反而看不出"是一颗颗离子在聚"。
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useIonTransition } from '../composables/useIonTransition.js';

const { active, t, cover, coverTheme, ink, bg } = useIonTransition();

const canvasRef = ref(null);
const fillColor = computed(() => bg[coverTheme.value]);

const MAX_PARTICLES = 1900; // 1440×900 上 → 网格约 26px
const MIN_CELL = 9; // CSS px：手机上也别细到看不清

let field = null; // { ctx, items, w, h }
let onResize = null;

const smoother = (x) => {
  const v = Math.min(1, Math.max(0, x));
  return v * v * v * (v * (v * 6 - 15) + 10);
};

function build() {
  const c = canvasRef.value;
  if (!c) return;
  const w = c.clientWidth;
  const h = c.clientHeight;
  if (!w || !h) {
    field = null;
    return;
  }
  // 按 DPR 放大画布，粒子才是实的；不这么做在 Retina 上是一团糊
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  c.width = Math.round(w * dpr);
  c.height = Math.round(h * dpr);
  const ctx = c.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const cell = Math.max(MIN_CELL, Math.sqrt((w * h) / MAX_PARTICLES));
  const cols = Math.ceil(w / cell);
  const rows = Math.ceil(h / cell);
  const cluster = Math.min(w, h) * 0.045; // 汇聚团的半径

  const items = [];
  for (let r = 0; r < rows; r++) {
    for (let col = 0; col < cols; col++) {
      const a = Math.random() * Math.PI * 2;
      const rr = Math.sqrt(Math.random()) * cluster;
      items.push({
        // 起点：抖过的网格。抖动量小于一格，所以整体还是"画面被量化"的样子
        sx: (col + 0.5) * cell + (Math.random() - 0.5) * cell * 0.7,
        sy: (r + 0.5) * cell + (Math.random() - 0.5) * cell * 0.7,
        // 终点：集中在屏幕中心的一小团
        cx: w / 2 + Math.cos(a) * rr,
        cy: h / 2 + Math.sin(a) * rr,
        size: cell * (0.3 + Math.random() * 0.12),
        shade: 0.35 + Math.random() * 0.65,
        delay: Math.random(), // 每颗粒子按自己的 delay 先后起飞
      });
    }
  }
  field = { ctx, items, w, h };
}

function draw(progress) {
  if (!field) return;
  const { ctx, items, w, h } = field;
  ctx.clearRect(0, 0, w, h);
  if (progress <= 0.002) return;

  const v = ink[coverTheme.value];
  // 整体浓度跟着进度涨：出现时不至于"啪"地一下冒出来
  ctx.globalAlpha = Math.min(1, progress * 1.15);

  // 按亮度分 8 档批量画。逐粒子切 fillStyle 是这里最贵的一步，
  // 分批之后 fillStyle 一帧只改 8 次。
  for (let k = 0; k < 8; k++) {
    const lo = k / 8;
    const hi = lo + 0.125;
    ctx.fillStyle = `rgba(${v},${v},${v},${(k + 1) / 8})`;
    for (let i = 0; i < items.length; i++) {
      const p = items[i];
      if (p.shade < lo || p.shade >= hi) continue;
      // 每颗粒子按自己的 delay 起飞：读起来是"聚拢"，不是整体一起变形
      const e = smoother((progress - p.delay * 0.32) / 0.68);
      ctx.fillRect(p.sx + (p.cx - p.sx) * e, p.sy + (p.cy - p.sy) * e, p.size, p.size);
    }
  }
  ctx.globalAlpha = 1;
}

// 开演时重建一次（视口可能变过），然后每帧只重画
watch(active, (on) => {
  if (on) build();
  draw(t.value);
});

watch([t, coverTheme], () => draw(t.value));

onMounted(() => {
  // 窗口尺寸在转场途中变了（旋转屏幕、拖窗口）：按新尺寸重铺一层
  onResize = () => {
    if (!active.value) return;
    build();
    draw(t.value);
  };
  window.addEventListener('resize', onResize);
});

onBeforeUnmount(() => {
  if (onResize) window.removeEventListener('resize', onResize);
  field = null;
});
</script>

<template>
  <div class="ion" :class="{ 'is-on': active }" aria-hidden="true">
    <div class="ion__fill" :style="{ background: fillColor, opacity: cover }" />
    <canvas ref="canvasRef" class="ion__canvas" />
  </div>
</template>

<style scoped>
/* 压在整站之上（灯箱是 10000/10001），转场期间要把它们也一起盖掉。
   平时只是"不在场"—— 用 visibility 而不是 display，否则 clientWidth 量不到，
   canvas 就没法按视口铺粒子。 */
.ion {
  position: fixed;
  inset: 0;
  z-index: 10002;
  visibility: hidden;
  pointer-events: none;
}

/* 在场时接管点击：转场途中的连点不会叠出第二次导航 */
.ion.is-on {
  visibility: visible;
  pointer-events: auto;
}

.ion__fill,
.ion__canvas {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
}

.ion__fill {
  /* opacity 由 t 驱动，走内联样式 */
  will-change: opacity;
}
</style>
