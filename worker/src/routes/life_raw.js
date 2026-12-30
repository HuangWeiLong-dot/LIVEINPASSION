// LifeLogging 的**原始**数据（不脱敏，只遮盖凭证参数）。
//
//   POST /api/life/raw/ingest       本地流水线带 Bearer token 写入 R2
//   GET  /api/life/raw/index        有哪些 kind / 哪些 id（归档页的日期选择器）
//   GET  /api/life/raw/:kind/:id    单篇：journal 返回渲染后的 HTML + 原文；
//                                   其余 kind 返回解析后的 JSON
//
// 存储用 R2（不是 D1）：R2 没有 D1 行大小与 SQL 长度限制，归档增长更稳。
// 一天不一定小 —— 通知密集的日子（2026-11-26 实测 3 万条通知）单份
// events 就有 6.3 MB，所以下面的上限按「全量归档」而不是「典型一天」来定。
//
// 公开边界由上游 publish_life_raw.py 负责：它只遮盖 URL 里像 token/state/code
// 的 query 值和 sk-/ghp_ 这类 key，日记、随手记、坐标、窗口标题、URL 路径全部保留。
// 这里不做字段白名单 —— 全量是这个接口的设计目标。
import { Hono } from 'hono';
import { lifeAuth } from './life.js';
import { renderMarkdown } from '../lib/markdown.js';

export const lifeRawRoutes = new Hono();

const PREFIX = 'life/raw/';
// watch：服务器侧单独发布的「手表路线」文档（GPX/FIT 解析结果）。
// 笔记本关机时它仍然每 15 分钟更新一次，地图靠它画虚线；笔记本发布的那份
// `events` 里也可能有同一批 watch_track，站点按开始时间去重，不会画两条。
const KINDS = new Set([
  'journal', 'notes', 'tasks', 'qa', 'events', 'blocks', 'weekly', 'vault',
  'watch',
  // phone：服务器侧把中继的手机事件直接发上来的原始文档。归档页不单独开
  // tab —— GET /life/raw/events/<day> 会把它合并进笔记本那份 events 里，
  // 笔记本关机时 EVENTS 仍然能看到手机 / 笔记 / 问答。
  'phone',
]);
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const WEEK_RE = /^\d{4}-W\d{2}$/;
const VAULT_ID_RE = /^[a-z0-9][a-z0-9-]{0,79}$/;
// 请求体按单份的 2 倍留余量：客户端用 json= 发，非 ASCII 会被转义成
// \uXXXX（3 字节变 6 字节），一批塞得越满、放大得越多。
const MAX_BODY_BYTES = 32 * 1024 * 1024;
const MAX_DOC_BYTES = 16 * 1024 * 1024;
const MAX_DOCS = 200;
const MAX_INDEX_PER_KIND = 365;

function objectKey(kind, id, format) {
  return `${PREFIX}${kind}/${id}.${format}`;
}

function metaOf(obj) {
  return {
    id: obj.key.slice(PREFIX.length).replace(/^[^/]+\//, '').replace(/\.(md|json)$/, ''),
    key: obj.key,
    size: obj.size,
    uploaded: obj.uploaded instanceof Date ? obj.uploaded.toISOString() : null,
  };
}

// ---------- POST /api/life/raw/ingest ----------

lifeRawRoutes.post('/life/raw/ingest', async (c) => {
  const denied = await lifeAuth(c);
  if (denied) return denied;

  const declared = Number(c.req.header('Content-Length') || 0);
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
    return c.json({ error: 'payload too large' }, 413);
  }

  const raw = await c.req.text();
  if (new TextEncoder().encode(raw).length > MAX_BODY_BYTES) {
    return c.json({ error: 'payload too large' }, 413);
  }

  let body;
  try {
    body = JSON.parse(raw);
  } catch {
    return c.json({ error: 'invalid json' }, 400);
  }
  if (!body || body.v !== 1 || !Array.isArray(body.docs)) {
    return c.json({ error: 'invalid body' }, 400);
  }
  if (body.docs.length < 1 || body.docs.length > MAX_DOCS) {
    return c.json({ error: 'invalid docs length' }, 400);
  }

  const seen = new Set();
  for (const doc of body.docs) {
    if (!doc || typeof doc !== 'object') return c.json({ error: 'invalid doc' }, 400);
    if (!KINDS.has(doc.kind)) return c.json({ error: 'invalid kind' }, 400);
    const idOk = doc.kind === 'weekly'
      ? WEEK_RE.test(doc.id)
      : doc.kind === 'vault'
        ? VAULT_ID_RE.test(doc.id)
        : DAY_RE.test(doc.id);
    if (!idOk) return c.json({ error: 'invalid id', kind: doc.kind }, 400);
    if (doc.format !== 'md' && doc.format !== 'json') {
      return c.json({ error: 'invalid format', kind: doc.kind, id: doc.id }, 400);
    }
    if (doc.format === 'md' && doc.kind !== 'journal' && doc.kind !== 'vault') {
      return c.json({ error: 'md only allowed for journal/vault' }, 400);
    }
    if (typeof doc.content !== 'string') {
      return c.json({ error: 'invalid content', kind: doc.kind, id: doc.id }, 400);
    }
    if (new TextEncoder().encode(doc.content).length > MAX_DOC_BYTES) {
      return c.json({ error: 'doc too large', kind: doc.kind, id: doc.id }, 413);
    }
    const key = objectKey(doc.kind, doc.id, doc.format);
    if (seen.has(key)) return c.json({ error: 'duplicate doc', kind: doc.kind, id: doc.id }, 400);
    seen.add(key);
  }

  try {
    for (const doc of body.docs) {
      const key = objectKey(doc.kind, doc.id, doc.format);
      await c.env.IMG_BUCKET.put(key, doc.content, {
        httpMetadata: {
          contentType: doc.format === 'md'
            ? 'text/markdown; charset=utf-8'
            : 'application/json; charset=utf-8',
        },
      });
    }
  } catch (err) {
    console.error('life raw ingest failed:', err?.message || err);
    return c.json({ error: 'store unavailable' }, 503);
  }

  c.header('Cache-Control', 'no-store');
  return c.json({ ok: true, accepted: body.docs.length });
});

// ---------- GET /api/life/raw/index ----------

lifeRawRoutes.get('/life/raw/index', async (c) => {
  const kinds = {};
  // watch 不进 `kinds`（归档页只认那 8 个），但**日期要能列出来**：
  // 笔记本整天关机时，那天的原始数据只有 watch 一份，地图得知道有这一天。
  const watchDays = [];
  // phone 同理，但它要**出现在 EVENTS 的日期列表里**：笔记本关机时，
  // 那天可能只有服务器发的 phone 文档。把它的 id 并进 kinds.events，
  // 归档页点进去时 GET /events/<day> 会自动合并，不需要前端改一个 tab。
  const phoneDays = [];
  let cursor = undefined;

  try {
    for (let page = 0; page < 10; page += 1) {
      const res = await c.env.IMG_BUCKET.list({ prefix: PREFIX, cursor, limit: 1000 });
      for (const obj of res.objects || []) {
        const rest = obj.key.slice(PREFIX.length);
        const slash = rest.indexOf('/');
        if (slash < 0) continue;
        const kind = rest.slice(0, slash);
        if (!KINDS.has(kind)) continue;
        // watch 是给地图读的内部文档，不进归档索引 —— 归档页只认那 8 个 kind。
        // 只留日期，放在单独的 watchDays 里给地图发现用。
        if (kind === 'watch') {
          watchDays.push(metaOf(obj).id);
          continue;
        }
        if (kind === 'phone') {
          // 服务器发的手机事件：不单独列 kind，但日期要能进 EVENTS。
          phoneDays.push(metaOf(obj));
          continue;
        }
        (kinds[kind] ||= []).push(metaOf(obj));
      }
      if (!res.truncated) break;
      cursor = res.cursor;
    }
  } catch (err) {
    console.error('life raw index failed:', err?.message || err);
    return c.json({ error: 'store unavailable' }, 503);
  }

  // 只有 phone 文档的日期也要出现在 EVENTS 的选择器里。key 指向 events
  // 路径（GET 时会合并两份），size 用 phone 的，够前端展示大小。
  for (const m of phoneDays) {
    const arr = (kinds.events ||= []);
    if (!arr.some((x) => x.id === m.id)) {
      arr.push({ ...m, key: objectKey('events', m.id, 'json') });
    }
  }

  for (const kind of Object.keys(kinds)) {
    kinds[kind].sort((a, b) => b.id.localeCompare(a.id));
    kinds[kind] = kinds[kind].slice(0, MAX_INDEX_PER_KIND);
  }

  watchDays.sort((a, b) => b.localeCompare(a));

  c.header('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
  return c.json({
    v: 1,
    kinds,
    watchDays: watchDays.slice(0, MAX_INDEX_PER_KIND),
    generatedAt: new Date().toISOString(),
  });
});

// ---------- GET /api/life/raw/:kind/:id ----------

lifeRawRoutes.get('/life/raw/:kind/:id', async (c) => {
  const kind = c.req.param('kind');
  const id = c.req.param('id');
  if (!KINDS.has(kind)) return c.json({ error: 'invalid kind' }, 400);
  const idOk = kind === 'weekly'
    ? WEEK_RE.test(id)
    : kind === 'vault'
      ? VAULT_ID_RE.test(id)
      : DAY_RE.test(id);
  if (!idOk) return c.json({ error: 'invalid id' }, 400);

  const format = kind === 'journal' || kind === 'vault' ? 'md' : 'json';
  const key = objectKey(kind, id, format);

  // events 特殊：把服务器发的 phone 文档合并进来。笔记本没开机 / 还没到
  // 23:00 时，EVENTS 仍然能看到当天的手机、随手记和问答；笔记本那份到了
  // 之后按 (ts_utc, domain, metric, value_text) 去重，不会出现两遍。
  if (kind === 'events') {
    const phoneKey = objectKey('phone', id, 'json');
    let obj;
    let phoneObj;
    try {
      [obj, phoneObj] = await Promise.all([
        c.env.IMG_BUCKET.get(key),
        c.env.IMG_BUCKET.get(phoneKey),
      ]);
    } catch (err) {
      console.error('life raw read failed:', err?.message || err);
      return c.json({ error: 'store unavailable' }, 503);
    }
    if (!obj && !phoneObj) return c.json({ error: 'not found', kind, id }, 404);

    const parseArray = (text, label) => {
      try {
        const v = JSON.parse(text);
        return Array.isArray(v) ? v : [];
      } catch {
        console.error('life raw json is invalid:', label);
        return [];
      }
    };
    const base = obj ? parseArray(await obj.text(), key) : [];
    const extra = phoneObj ? parseArray(await phoneObj.text(), phoneKey) : [];
    const seen = new Set();
    const merged = [];
    for (const e of [...base, ...extra]) {
      if (!e || typeof e !== 'object') continue;
      const k = `${e.ts_utc || ''}|${e.domain || ''}|${e.metric || ''}|${e.value_text ?? ''}`;
      if (seen.has(k)) continue;
      seen.add(k);
      merged.push(e);
    }
    merged.sort((a, b) => String(a.ts_utc || '').localeCompare(String(b.ts_utc || '')));
    c.header('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
    return c.json({ v: 1, kind, id, format: 'json', data: merged });
  }

  let obj;
  try {
    obj = await c.env.IMG_BUCKET.get(key);
  } catch (err) {
    console.error('life raw read failed:', err?.message || err);
    return c.json({ error: 'store unavailable' }, 503);
  }
  if (!obj) return c.json({ error: 'not found', kind, id }, 404);

  const text = await obj.text();
  c.header('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');

  if (kind === 'journal' || kind === 'vault') {
    // 去掉 Obsidian frontmatter 再渲染；原文一并返回，归档页可切换查看
    const body = text.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '');
    return c.json({ v: 1, kind, id, format: 'md', html: renderMarkdown(body), raw: text });
  }

  let data;
  try {
    data = JSON.parse(text);
  } catch {
    console.error('life raw json is invalid:', key);
    return c.json({ error: 'invalid stored json' }, 500);
  }
  return c.json({ v: 1, kind, id, format: 'json', data });
});
