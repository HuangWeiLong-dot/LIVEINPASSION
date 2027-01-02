// 诊断：移动端 Echos Detail 里点 .bd-full 开灯箱，故障画布 .fx-glitch 与舞台/大图的错位。
//   npx vite --port 4179 --strictPort   (在 app/ 下)
//   node tools/diagnostics/diag-mobile-cover-glitch.mjs http://localhost:4179
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const baseUrl = (process.argv[2] || 'http://localhost:4179').replace(/\/$/, '');
const slug = process.argv[3] || 'serenecalmsadness';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mglitch-'));

let id = 0;
const pending = new Map();
const handlers = new Map();
let ws;
const send = (method, params = {}) => new Promise((res, rej) => {
  const i = ++id;
  pending.set(i, { res, rej });
  ws.send(JSON.stringify({ id: i, method, params }));
});
const on = (m, f) => { if (!handlers.has(m)) handlers.set(m, []); handlers.get(m).push(f); };
const evaluate = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 300));
  return r.result.value;
};

const PROBE = `(() => {
  const stage = document.querySelector('.lightbox-stage');
  const img = document.querySelector('.lightbox-img');
  const cvs = [...document.querySelectorAll('.fx-glitch')].map((c) => {
    const r = c.getBoundingClientRect();
    const cs = getComputedStyle(c);
    return { rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
      attr: { w: c.width, h: c.height }, opacity: cs.opacity, left: cs.left, top: cs.top };
  });
  const sr = stage?.getBoundingClientRect();
  const ir = img?.getBoundingClientRect();
  return JSON.stringify({
    open: document.querySelector('.lightbox')?.classList.contains('active'),
    stage: sr ? { w: Math.round(sr.width), h: Math.round(sr.height) } : null,
    img: ir ? { w: Math.round(ir.width), h: Math.round(ir.height) } : null,
    imgNatural: img ? { w: img.naturalWidth, h: img.naturalHeight } : null,
    imgLoadedClass: img?.classList.contains('is-loaded'),
    inner: img ? { cw: img.clientWidth, ch: img.clientHeight, ol: img.offsetLeft, ot: img.offsetTop } : null,
    canvases: cvs,
    vw: window.innerWidth, vh: window.innerHeight,
  });
})()`;

async function probe() { return JSON.parse(await evaluate(PROBE)); }
async function shot(name) {
  const r = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(outDir, name), Buffer.from(r.data, 'base64'));
}

(async () => {
  const port = 9940 + Math.floor(Math.random() * 40);
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mg-prof-'));
  const child = spawn(CHROME,
    ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profileDir}`,
     '--no-first-run', '--disable-gpu', '--disable-extensions', '--window-size=390,844', 'about:blank'],
    { stdio: 'ignore' });
  try {
    let ready = false;
    for (let i = 0; i < 80 && !ready; i += 1) {
      try { ready = (await fetch(`http://127.0.0.1:${port}/json/version`)).ok; } catch {}
      if (!ready) await sleep(250);
    }
    const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    const page = list.find((t) => t.type === 'page');
    ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });
    ws.addEventListener('message', (ev) => {
      const m = JSON.parse(ev.data);
      if (m.id && pending.has(m.id)) {
        const { res, rej } = pending.get(m.id);
        pending.delete(m.id);
        m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result);
      } else if (m.method && handlers.has(m.method)) {
        for (const f of handlers.get(m.method)) f(m.params);
      }
    });
    await send('Page.enable');
    await send('Runtime.enable');
    await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });

    await send('Page.navigate', { url: `${baseUrl}/echoes/${slug}` });
    await sleep(4200);
    for (let i = 0; i < 45; i += 1) {
      const ok = await evaluate(`document.querySelector('.shell')?.classList.contains('is-ready')`);
      if (ok) break;
      await evaluate(`document.querySelector('.brand__enter')?.click()`);
      await sleep(200);
    }
    await sleep(1500);
    await evaluate(`document.querySelector('.brand__enter')?.click()`);
    await sleep(2500);
    console.log('detail state:', await evaluate(`JSON.stringify({
      narrow: matchMedia('(max-width: 860px)').matches,
      hasFullBtn: !!document.querySelector('.bd-full'),
      bgImg: (() => { const i = document.querySelector('.bd-bg img, .blog-detail img'); return i ? { nw: i.naturalWidth, complete: i.complete } : null; })(),
    })`));

    console.log('── 首次打开灯箱（未缓存）──');
    await evaluate(`document.querySelector('.bd-full')?.click()`);
    for (const t of [120, 300, 700, 1200, 2000]) {
      await sleep(t === 120 ? 120 : 0);
      console.log(`@${t}ms`, JSON.stringify(await probe()));
      await shot(`open-${t}.png`);
      if (t !== 2000) await sleep(t === 120 ? 180 : t === 300 ? 400 : t === 700 ? 500 : 800);
    }
    // 收尾后再看有没有残留画布
    await sleep(1500);
    console.log('after settle:', JSON.stringify(await probe()));

    await evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`);
    await evaluate(`document.querySelector('.lightbox-bg')?.click()`);
    await sleep(900);

    console.log('── 第二次打开（已缓存）──');
    await evaluate(`document.querySelector('.bd-full')?.click()`);
    for (const t of [80, 250, 500, 900, 1400]) {
      await sleep(t === 80 ? 80 : 0);
      console.log(`@${t}ms`, JSON.stringify(await probe()));
      await shot(`cached-${t}.png`);
      if (t !== 1400) await sleep(t === 80 ? 170 : t === 250 ? 250 : t === 500 ? 400 : 500);
    }
    await sleep(1200);
    console.log('after settle:', JSON.stringify(await probe()));
    console.log('shots in', outDir);
  } finally {
    try { await send('Browser.close'); } catch {}
    child.kill();
    await sleep(300);
    fs.rmSync(profileDir, { recursive: true, force: true });
  }
})();
