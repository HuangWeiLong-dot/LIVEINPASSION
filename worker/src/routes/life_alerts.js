// LIFE 页顶部的「反射弧」横幅：服务器每 10 分钟跑一次确定性规则
// （reflex.py：熬夜 / 久坐 / 采集器哑了 …），命中的提醒发到这里。
//
//   POST /api/life/alerts/ingest   reflex_check.py 带 Bearer token 追加
//   GET  /api/life/alerts          公开读取；没有提醒时返回空列表
//
// 存储用 R2（不是 D1）：这就是一份「最近几条」的小名单，和 life/now.json 同一
// 个性质 —— 追加后整份覆写、短命、不需要按天归档。全量历史在服务器的
// reflex-log.jsonl，不在这里。写入是读改写，但只有那一个 timer 在写。
import { Hono } from 'hono';
import { lifeAuth } from './life.js';

export const lifeAlertRoutes = new Hono();

const KEY = 'life/alerts.json';
const MAX_BODY_BYTES = 32 * 1024;
// 横幅只放最近几条，而且只要「还在提醒你」的：48 小时前的提醒翻旧账没意义，
// 要复盘去服务器的 reflex-log.jsonl。
const MAX_ALERTS = 8;
const KEEP_HOURS = 48;
const ID_RE = /^[a-z0-9_]{1,40}-\d{8}T\d{6}$/;
const RULE_RE = /^[a-z0-9_]{1,40}$/;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

function validAlert(a) {
  if (!a || typeof a !== 'object' || Array.isArray(a)) return false;
  if (typeof a.id !== 'string' || !ID_RE.test(a.id)) return false;
  if (typeof a.rule !== 'string' || !RULE_RE.test(a.rule)) return false;
  if (typeof a.day !== 'string' || !DAY_RE.test(a.day)) return false;
  if (typeof a.ts !== 'string' || Number.isNaN(Date.parse(a.ts))) return false;
  if (typeof a.title !== 'string' || a.title.length > 120) return false;
  if (!Array.isArray(a.lines) || a.lines.length > 6) return false;
  if (a.lines.some((l) => typeof l !== 'string' || l.length > 400)) return false;
  return true;
}

function fresh(a, nowMs) {
  return nowMs - Date.parse(a.ts) < KEEP_HOURS * 3600 * 1000;
}

// 读最近几条（顺手丢掉过期的）。文件坏了当空列表 —— 横幅没了不该 500 整页。
async function readAlerts(c) {
  const obj = await c.env.IMG_BUCKET.get(KEY);
  if (!obj) return [];
  let list;
  try {
    list = JSON.parse(await obj.text());
  } catch {
    return [];
  }
  if (!Array.isArray(list)) return [];
  const nowMs = Date.now();
  return list.filter((a) => validAlert(a) && fresh(a, nowMs)).slice(0, MAX_ALERTS);
}

// ---------- POST /api/life/alerts/ingest ----------

lifeAlertRoutes.post('/life/alerts/ingest', async (c) => {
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
  const incoming = body && body.v === 1 && Array.isArray(body.alerts)
    ? body.alerts
    : (body && body.v === 1 && body.alert ? [body.alert] : null);
  if (!incoming || incoming.length < 1 || incoming.length > MAX_ALERTS) {
    return c.json({ error: 'invalid body' }, 400);
  }
  for (const a of incoming) {
    if (!validAlert(a)) return c.json({ error: 'invalid alert' }, 400);
  }

  try {
    const existing = await readAlerts(c);
    const merged = [...incoming, ...existing]
      .sort((a, b) => Date.parse(b.ts) - Date.parse(a.ts))
      .filter((a, i, arr) => arr.findIndex((x) => x.id === a.id) === i)
      .slice(0, MAX_ALERTS);
    await c.env.IMG_BUCKET.put(KEY, JSON.stringify(merged), {
      httpMetadata: {
        contentType: 'application/json; charset=utf-8',
        cacheControl: 'no-store',
      },
    });
  } catch (err) {
    console.error('life alerts ingest failed:', err?.message || err);
    return c.json({ error: 'store unavailable' }, 503);
  }

  c.header('Cache-Control', 'no-store');
  return c.json({ ok: true, accepted: incoming.length });
});

// ---------- GET /api/life/alerts ----------

lifeAlertRoutes.get('/life/alerts', async (c) => {
  c.header('Cache-Control', 'no-store');
  try {
    const alerts = await readAlerts(c);
    return c.json({ v: 1, alerts, generatedAt: new Date().toISOString() });
  } catch (err) {
    console.error('life alerts read failed:', err?.message || err);
    return c.json({ error: 'store unavailable' }, 503);
  }
});
