// REVERIE 碎片 CRUD 路由（短篇随笔 / 诗文 / 思想）
import { Hono } from 'hono';
import { requireAccessAuth } from '../lib/auth.js';
import { renderMarkdown, sanitizeExistingHtml } from '../lib/markdown.js';
import { triggerRebuild } from '../lib/github.js';

const app = new Hono();

function normalizeTitle(value) {
  return String(value ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, 120);
}

function renderBody(body, format) {
  if (format === 'md') return renderMarkdown(body.contentMd || '');
  return sanitizeExistingHtml(body.contentHtml || '');
}

// ---------- Admin 写接口（需鉴权） ----------

// 创建碎片
app.post('/', requireAccessAuth, async (c) => {
  const db = c.env.DB;
  const body = await c.req.json();
  const format = body.contentFormat || 'md';
  const contentHtml = renderBody(body, format);
  if (!contentHtml.trim()) {
    return c.json({ error: 'content is required' }, 400);
  }
  const title = normalizeTitle(body.title);

  const result = await db.prepare(
    `INSERT INTO fragments (title, status, content_format, content_md, content_html, published_at, updated_at)
     VALUES (?, 'draft', ?, ?, ?, NULL, datetime('now'))`
  ).bind(title, format, body.contentMd || null, contentHtml).run();

  return c.json({ id: result.meta.last_row_id }, 201);
});

// 更新碎片
app.put('/:id', requireAccessAuth, async (c) => {
  const db = c.env.DB;
  const id = Number(c.req.param('id'));
  const body = await c.req.json();

  const existing = await db.prepare('SELECT * FROM fragments WHERE id = ?').bind(id).first();
  if (!existing) return c.json({ error: 'Fragment not found' }, 404);

  const format = body.contentFormat || existing.content_format;
  let contentMd = existing.content_md;
  let contentHtml = existing.content_html;
  if (format === 'md' && body.contentMd !== undefined) {
    contentMd = body.contentMd;
    contentHtml = renderMarkdown(body.contentMd);
  } else if (format === 'html' && body.contentHtml !== undefined) {
    contentHtml = sanitizeExistingHtml(body.contentHtml);
  }
  const title = 'title' in body ? normalizeTitle(body.title) : existing.title;

  await db.prepare(
    `UPDATE fragments SET title=?, content_format=?, content_md=?, content_html=?, updated_at=datetime('now')
     WHERE id=?`
  ).bind(title, format, contentMd, contentHtml, id).run();

  if (existing.status === 'published') {
    c.executionCtx.waitUntil(triggerRebuild(c.env, `fragment ${id} updated`).catch(() => {}));
  }
  return c.json({ ok: true });
});

// 发布 / 取消发布
app.patch('/:id/status', requireAccessAuth, async (c) => {
  const db = c.env.DB;
  const id = Number(c.req.param('id'));
  const { status } = await c.req.json();
  if (!['draft', 'published'].includes(status)) {
    return c.json({ error: 'status must be draft or published' }, 400);
  }
  const sql = status === 'published'
    ? `UPDATE fragments SET status='published', published_at=COALESCE(published_at, datetime('now')), updated_at=datetime('now') WHERE id=?`
    : `UPDATE fragments SET status='draft', updated_at=datetime('now') WHERE id=?`;
  const result = await db.prepare(sql).bind(id).run();
  if (result.meta.changes === 0) return c.json({ error: 'Fragment not found' }, 404);
  c.executionCtx.waitUntil(triggerRebuild(c.env, `fragment ${id} ${status}`).catch(() => {}));
  return c.json({ ok: true });
});

// 删除碎片
app.delete('/:id', requireAccessAuth, async (c) => {
  const db = c.env.DB;
  const id = Number(c.req.param('id'));
  const result = await db.prepare('DELETE FROM fragments WHERE id=?').bind(id).run();
  if (result.meta.changes === 0) return c.json({ error: 'Fragment not found' }, 404);
  c.executionCtx.waitUntil(triggerRebuild(c.env, `fragment ${id} deleted`).catch(() => {}));
  return c.json({ ok: true });
});

// Admin 列表（含草稿）
app.get('/', requireAccessAuth, async (c) => {
  const db = c.env.DB;
  const rows = await db.prepare(
    `SELECT id, title, status, content_format, published_at, created_at, updated_at
     FROM fragments ORDER BY COALESCE(published_at, created_at) DESC, id DESC`
  ).all();
  return c.json({ fragments: rows.results });
});

// Admin 单条详情
app.get('/:id', requireAccessAuth, async (c) => {
  const db = c.env.DB;
  const id = Number(c.req.param('id'));
  const row = await db.prepare('SELECT * FROM fragments WHERE id=?').bind(id).first();
  if (!row) return c.json({ error: 'Fragment not found' }, 404);
  return c.json(row);
});

export { fragmentsRoutes as default };
export const fragmentsRoutes = app;
