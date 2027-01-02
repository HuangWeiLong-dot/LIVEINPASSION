// R2 image storage: content-addressed, independent of album/category/date.
// D1 stores logical roles and returns concrete URLs to clients.
const CDN_BASE = 'https://cms.liveinpassion.me/img';

// 计算内容 hash 前 8 位用于生成不可变文件名
async function contentHash(arrayBuffer) {
  const digest = await crypto.subtle.digest('SHA-256', arrayBuffer);
  const bytes = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

// 校验图片魔术字节
function detectImageType(uint8) {
  if (uint8.length < 12) return null;
  // JPEG: FF D8 FF
  if (uint8[0] === 0xff && uint8[1] === 0xd8 && uint8[2] === 0xff) return 'image/jpeg';
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (uint8[0] === 0x89 && uint8[1] === 0x50 && uint8[2] === 0x4e && uint8[3] === 0x47) return 'image/png';
  // WebP: RIFF .... WEBP
  if (
    uint8[0] === 0x52 && uint8[1] === 0x49 && uint8[2] === 0x46 && uint8[3] === 0x46 &&
    uint8[8] === 0x57 && uint8[9] === 0x45 && uint8[10] === 0x42 && uint8[11] === 0x50
  ) return 'image/webp';
  return null;
}

// Read the canvas dimensions from the WebP header, without decoding the image.
export function webpDimensions(bytes) {
  if (detectImageType(bytes) !== 'image/webp' || bytes.length < 25) return null;
  const kind = String.fromCharCode(...bytes.slice(12, 16));
  if (kind === 'VP8X' && bytes.length >= 30) {
    const u24 = i => bytes[i] | (bytes[i+1] << 8) | (bytes[i+2] << 16);
    return [u24(24) + 1, u24(27) + 1];
  }
  if (kind === 'VP8 ' && bytes.length >= 30 && bytes[23] === 0x9d && bytes[24] === 1 && bytes[25] === 0x2a) {
    return [(bytes[26] | bytes[27] << 8) & 0x3fff, (bytes[28] | bytes[29] << 8) & 0x3fff];
  }
  if (kind === 'VP8L' && bytes[20] === 0x2f) {
    const bits = (bytes[21] | bytes[22] << 8 | bytes[23] << 16 | bytes[24] << 24) >>> 0;
    return [(bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1];
  }
  return null;
}

const EXT_MAP = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

/**
 * 上传图片到 R2
 * @param {R2Bucket} bucket
 * @param {ArrayBuffer} data - 图片二进制
 * @param {string} type - 类型前缀（blog / album / me 等）
 * @param {string} variant - 'original' | 'compressed'
 * @returns {{ key: string, url: string }}
 */
export async function uploadImage(bucket, data, _type, _variant = 'original') {
  const uint8 = new Uint8Array(data);
  const mimeType = detectImageType(uint8);
  if (!mimeType) throw new Error('Unsupported image type (only jpg/png/webp)');

  const hash = await contentHash(data);
  const ext = EXT_MAP[mimeType];
  // Full SHA-256 makes identical bytes share one physical object across all albums.
  const key = `media/images/${hash.slice(0, 2)}/${hash}.${ext}`;

  const existing = await bucket.head(key);
  if (!existing) {
    await bucket.put(key, data, {
      httpMetadata: {
        contentType: mimeType,
        cacheControl: 'public, max-age=31536000, immutable',
      },
    });
  }

  return { key, url: `${CDN_BASE}/${key}` };
}

/**
 * 列出指定前缀下的所有 R2 对象（自动分页）
 */
export async function listAll(bucket, prefix) {
  const results = [];
  let cursor = undefined;
  do {
    const page = await bucket.list({ prefix, cursor });
    results.push(...page.objects);
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return results;
}

export { CDN_BASE, detectImageType };
