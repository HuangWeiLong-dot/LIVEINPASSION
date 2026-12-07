// 未显影照片的模糊图：在 worker 里解码压缩图 → 缩到很小 → 模糊 → 重新编码成 JPEG。
// 对外只暴露 /img/blur/<photoId>，隐藏接口不再下发真实 R2 key。
import { Buffer } from 'node:buffer';
import jpeg from 'jpeg-js';
import { decode as decodePng } from 'fast-png';

// jpeg-js 的编码器直接引用全局 Buffer；Workers 通过 nodejs_compat 提供 node:buffer。
if (typeof globalThis.Buffer === 'undefined') globalThis.Buffer = Buffer;

const MAX_SIDE = 48;
const BLUR_RADIUS = 2;
const BLUR_PASSES = 2;

function rgbaFromPng(bytes) {
  const png = decodePng(bytes);
  const { width, height, data, channels, depth } = png;
  if (!width || !height || !data || channels < 1 || channels > 4) return null;
  if (depth !== 8 && depth !== 16) return null;
  const scale = depth === 16 ? 1 / 257 : 1;
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0, p = 0; i < width * height; i++, p += channels) {
    if (channels === 1) {
      const v = Math.round(data[p] * scale);
      rgba[i * 4] = v;
      rgba[i * 4 + 1] = v;
      rgba[i * 4 + 2] = v;
      rgba[i * 4 + 3] = 255;
    } else if (channels === 2) {
      const v = Math.round(data[p] * scale);
      rgba[i * 4] = v;
      rgba[i * 4 + 1] = v;
      rgba[i * 4 + 2] = v;
      rgba[i * 4 + 3] = Math.round(data[p + 1] * scale);
    } else if (channels === 3) {
      rgba[i * 4] = Math.round(data[p] * scale);
      rgba[i * 4 + 1] = Math.round(data[p + 1] * scale);
      rgba[i * 4 + 2] = Math.round(data[p + 2] * scale);
      rgba[i * 4 + 3] = 255;
    } else {
      rgba[i * 4] = Math.round(data[p] * scale);
      rgba[i * 4 + 1] = Math.round(data[p + 1] * scale);
      rgba[i * 4 + 2] = Math.round(data[p + 2] * scale);
      rgba[i * 4 + 3] = Math.round(data[p + 3] * scale);
    }
  }
  return { width, height, data: rgba, channels: 4 };
}

function decodeImage(bytes, mime) {
  if (/png/i.test(mime)) return rgbaFromPng(bytes);
  if (/jpe?g/i.test(mime)) {
    // formatAsRGBA:false 让解码器只分配 RGB，3071×3071 也压在 Workers 128MB 内存内；
    // 缩小阶段直接按 RGB 读，不再先复制一份完整 RGBA。
    const image = jpeg.decode(bytes, { useTArray: true, formatAsRGBA: false, maxMemoryUsageInMB: 128 });
    return image?.width && image?.height ? { ...image, channels: 3 } : null;
  }
  return null;
}

function downscale(image, maxSide) {
  const scale = Math.min(1, maxSide / Math.max(image.width, image.height));
  const width = Math.max(1, Math.round(image.width * scale));
  const height = Math.max(1, Math.round(image.height * scale));
  const out = new Uint8Array(width * height * 4);
  const channels = image.channels || 4;
  const x0 = new Int32Array(width);
  const x1 = new Int32Array(width);
  const y0 = new Int32Array(height);
  const y1 = new Int32Array(height);
  for (let x = 0; x < width; x++) {
    x0[x] = Math.floor((x * image.width) / width);
    x1[x] = Math.max(x0[x] + 1, Math.floor(((x + 1) * image.width) / width));
  }
  for (let y = 0; y < height; y++) {
    y0[y] = Math.floor((y * image.height) / height);
    y1[y] = Math.max(y0[y] + 1, Math.floor(((y + 1) * image.height) / height));
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      let n = 0;
      for (let sy = y0[y]; sy < y1[y]; sy++) {
        for (let sx = x0[x]; sx < x1[x]; sx++) {
          const i = (sy * image.width + sx) * channels;
          if (channels === 1) {
            r += image.data[i];
            g += image.data[i];
            b += image.data[i];
            a += 255;
          } else if (channels === 2) {
            r += image.data[i];
            g += image.data[i];
            b += image.data[i];
            a += image.data[i + 1];
          } else if (channels === 3) {
            r += image.data[i];
            g += image.data[i + 1];
            b += image.data[i + 2];
            a += 255;
          } else {
            r += image.data[i];
            g += image.data[i + 1];
            b += image.data[i + 2];
            a += image.data[i + 3];
          }
          n++;
        }
      }
      const o = (y * width + x) * 4;
      out[o] = Math.round(r / n);
      out[o + 1] = Math.round(g / n);
      out[o + 2] = Math.round(b / n);
      out[o + 3] = Math.round(a / n);
    }
  }
  return { width, height, data: out };
}

function blurRgba(image, radius, passes) {
  const { width, height } = image;
  let src = image.data;
  let dst = new Uint8Array(src.length);
  for (let pass = 0; pass < passes; pass++) {
    // horizontal
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        let r = 0;
        let g = 0;
        let b = 0;
        let a = 0;
        let n = 0;
        const from = Math.max(0, x - radius);
        const to = Math.min(width - 1, x + radius);
        for (let sx = from; sx <= to; sx++) {
          const i = (y * width + sx) * 4;
          r += src[i];
          g += src[i + 1];
          b += src[i + 2];
          a += src[i + 3];
          n++;
        }
        const o = (y * width + x) * 4;
        dst[o] = Math.round(r / n);
        dst[o + 1] = Math.round(g / n);
        dst[o + 2] = Math.round(b / n);
        dst[o + 3] = Math.round(a / n);
      }
    }
    // vertical
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        let r = 0;
        let g = 0;
        let b = 0;
        let a = 0;
        let n = 0;
        const from = Math.max(0, y - radius);
        const to = Math.min(height - 1, y + radius);
        for (let sy = from; sy <= to; sy++) {
          const i = (sy * width + x) * 4;
          r += dst[i];
          g += dst[i + 1];
          b += dst[i + 2];
          a += dst[i + 3];
          n++;
        }
        const o = (y * width + x) * 4;
        src[o] = Math.round(r / n);
        src[o + 1] = Math.round(g / n);
        src[o + 2] = Math.round(b / n);
        src[o + 3] = Math.round(a / n);
      }
    }
  }
  return { width, height, data: src };
}

function encodeJpeg(image) {
  return jpeg.encode({ data: image.data, width: image.width, height: image.height }, 52).data;
}

/** 拿不到原图（格式不支持等）时也不回原图，只给一块无内容的中性模糊图。 */
export function placeholderBlur(seed = 0) {
  const size = 48;
  const rgba = new Uint8Array(size * size * 4);
  const h = Math.abs(Math.sin(seed * 12.9898) * 43758.5453) % 1;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      const v = 30 + Math.round((Math.sin((x + y) * 0.07 + h * 6.28) + 1) * 28);
      rgba[i] = v;
      rgba[i + 1] = v;
      rgba[i + 2] = v;
      rgba[i + 3] = 255;
    }
  }
  return encodeJpeg(blurRgba({ width: size, height: size, data: rgba }, 4, 2));
}

/** 返回模糊 JPEG 字节；解码失败返回 null。 */
export function blurredJpeg(bytes, mime, seed = 0) {
  try {
    const image = decodeImage(bytes, mime);
    if (!image) return null;
    const small = downscale(image, MAX_SIDE);
    const blurred = blurRgba(small, BLUR_RADIUS, BLUR_PASSES);
    return encodeJpeg(blurred);
  } catch {
    return null;
  }
}
