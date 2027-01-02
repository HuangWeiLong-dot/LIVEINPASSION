// 文件上传路由
import { Hono } from 'hono';
import { requireAccessAuth } from '../lib/auth.js';
import { uploadImage, listAll, detectImageType, webpDimensions } from '../lib/r2.js';

const app = new Hono();

// 列出 R2 指定前缀下的对象（供扫描脚本使用）
app.get('/list', requireAccessAuth, async (c) => {
  const bucket = c.env.IMG_BUCKET;
  const prefix = c.req.query('prefix') || '';
  const objects = await listAll(bucket, prefix);
  return c.json({
    objects: objects.map((o) => ({
      key: o.key,
      size: o.size,
      uploaded: o.uploaded,
    })),
  });
});

// 上传封面图或照片
// multipart/form-data: file (原图), compressed (压缩图，可选), type (blog/album/me)
app.post('/', requireAccessAuth, async (c) => {
  const bucket = c.env.IMG_BUCKET;
  const formData = await c.req.formData();

  const type = formData.get('type') || 'blog';
  const file = formData.get('file');
  if (!file || !(file instanceof File)) {
    return c.json({ error: 'file is required' }, 400);
  }
  // The admin prepares web copies before transfer. Refuse unbounded originals from stale clients.
  if (file.size > 8 * 1024 * 1024) {
    return c.json({ error: 'Web image exceeds 8 MiB. Refresh the CMS and retry.' }, 413);
  }
  const preview = formData.get('compressed');
  if (!(preview instanceof File) || preview.size > 3 * 1024 * 1024) {
    return c.json({ error: 'A valid web preview (up to 3 MiB) is required.' }, 400);
  }

  try {
    const data = await file.arrayBuffer();
    const compData = await preview.arrayBuffer();
    const dimensions = webpDimensions(new Uint8Array(data));
    const maxEdge = type === 'me' ? 3200 : 4096;
    if (!dimensions || dimensions.some(x => x <= 0 || x > maxEdge)) {
      return c.json({ error: `Use the updated CMS to prepare a WebP master (max ${maxEdge}px).` }, 400);
    }
    const previewMime = detectImageType(new Uint8Array(compData));
    if (previewMime !== 'image/jpeg' && previewMime !== 'image/png') {
      return c.json({ error: 'Preview must be JPEG or PNG.' }, 400);
    }
    const result = await uploadImage(bucket, data, type, 'original');
    const compressedResult = await uploadImage(bucket, compData, type, 'compressed');

    return c.json({
      original: { key: result.key, url: result.url },
      compressed: compressedResult ? { key: compressedResult.key, url: compressedResult.url } : null,
    }, 201);
  } catch (err) {
    return c.json({ error: err.message }, 400);
  }
});

export const uploadsRoutes = app;
