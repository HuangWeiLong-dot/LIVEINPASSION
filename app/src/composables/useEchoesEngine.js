import { shallowRef } from 'vue';

// ECHOES 画廊引擎在 BlogsView 挂载期间常驻（详情页作为 sibling 叠在上面共享同一个 WebGL 画布）。
// 详情页通过 echoEngineRef 调用 openDetail / closeDetail，让主图在 3D 画布上从画廊位置飞入详情 hero 位。
export const echoEngineRef = shallowRef(null);

// 标记本次进入详情是从画廊点击触发的（用原站 open() 飞行手接动画），
// 否则（直接输入 URL 冷启动、详情内 prev/next 翻篇）用原站 openImmediate() 开窗揭示。
let galleryOpenFlag = false;
export function markGalleryOpen() { galleryOpenFlag = true; }
export function consumeGalleryOpen() {
  const v = galleryOpenFlag;
  galleryOpenFlag = false;
  return v;
}
