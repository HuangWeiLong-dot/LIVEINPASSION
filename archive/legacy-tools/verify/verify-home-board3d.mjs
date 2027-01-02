// 首页 3D 线索板验收（mms.inherited.band 风格复刻）。
//
//   cd app && npm run build
//   npx vite preview --port 4179 --strictPort
//   node tools/verify/verify-home-board3d.mjs http://127.0.0.1:4179/
//
// 依赖：本机 Chrome + 无 npm 依赖。用 ?debug 暴露的 __cb3debug 驱动状态，
// 同时至少用真实指针点中一张证据，避免只测调试接口。
// 截图写到临时目录，退出时打印路径。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const base = process.argv[2] || 'http://127.0.0.1:4179/';
const target = new URL(base);
target.searchParams.set('debug', '1');
const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb3-verify-'));
const width = Number(process.env.VW || 1440);
const height = Number(process.env.VH || 900);
const mobile = width <= 768;
const forcedTheme = process.env.THEME;
const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb3-verify-prof-'));
const failures = [];
const notes = [];
function check(ok, label, detail = '') {
  if (ok) notes.push(`  ok   ${label}${detail ? ` — ${detail}` : ''}`);
  else failures.push(`  FAIL ${label}${detail ? ` — ${detail}` : ''}`);
}
const child = spawn(CHROME, [
  '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profileDir}`,
  '--no-first-run', '--disable-extensions', '--hide-scrollbars', '--enable-unsafe-swiftshader',
  `--window-size=${width},${height}`, 'about:blank',
], { stdio: 'ignore' });
const errors = [];
try {
  const portFile = path.join(profileDir, 'DevToolsActivePort');
  let port = null;
  for (let i = 0; i < 120 && !port; i++) {
    try { const l = fs.readFileSync(portFile, 'utf8').split('\n')[0].trim(); if (l) port = Number(l); } catch {}
    if (!port) await sleep(300);
  }
  if (!port) throw new Error('Chrome 起不来');
  const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const ws = new WebSocket(list.find((t) => t.type === 'page').webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });
  let id = 0; const pending = new Map(); const handlers = new Map();
  ws.addEventListener('message', (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result); } else if (m.method && handlers.has(m.method)) for (const f of handlers.get(m.method)) f(m.params);
  });
  const send = (method, params = {}) => { const i = ++id; return new Promise((res, rej) => { pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); }); };
  const on = (m, f) => { if (!handlers.has(m)) handlers.set(m, []); handlers.get(m).push(f); };
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || JSON.stringify(r.exceptionDetails));
    return r.result.value;
  };
  on('Runtime.consoleAPICalled', (p) => { if (p.type === 'error') errors.push((p.args || []).map((a) => a.value ?? a.description ?? '').join(' ')); });
  on('Runtime.exceptionThrown', (p) => errors.push(p.exceptionDetails?.exception?.description || 'exception'));

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
  const themeInit = forcedTheme
    ? `try{localStorage.setItem('themeState', JSON.stringify({isDark:${forcedTheme === 'dark'}}));}catch(e){}`
    : '';
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `try{localStorage.setItem('lip:visited','1')}catch(e){}${themeInit}` });
  await send('Page.navigate', { url: target.toString() });
  await sleep(mobile ? 21000 : 22000);

  const shot = async (name) => {
    const s = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(outDir, name), Buffer.from(s.data, 'base64'));
  };
  const click = async (x, y) => {
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
    await sleep(50);
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
    await sleep(350);
  };

  await shot('desk.png');
  const entry = await ev(`(() => {
    const button = document.querySelector('.cb3-canvas');
    if (!button) return null;
    const r = button.getBoundingClientRect();
    return [r.left + r.width / 2, r.top + r.height / 2];
  })()`);
  check(!!entry, '桌面直接显示档案板');
  if (entry) await click(...entry);
  await sleep(1100);
  check(await ev("!!document.querySelector('.is-focused .cb3-canvas')"), '点击主人格推近档案板');
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape' });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape' });
  await sleep(1000);
  check(await ev("!document.querySelector('.cb3.is-focused')"), 'Escape 返回桌面');
  if (entry) await click(...entry);
  await sleep(1000);
  const boot = await ev(`({
    ready: !!window.__cb3debug,
    canvas: (() => { const c = document.querySelector('.cb3-canvas'); return c ? [c.width, c.height, c.dataset.engine] : null; })(),
    font: document.fonts.check('500 12px "Oswald"'),
  })`);
  check(boot.ready, 'debug API 就绪');
  check(!!boot.canvas && boot.canvas[0] > 0 && boot.canvas[1] > 0, 'canvas 已创建', JSON.stringify(boot.canvas));
  check(!!boot.canvas && /three\.js/.test(boot.canvas[2] || ''), '引擎是 three.js', boot.canvas?.[2]);
  check(boot.font, 'Oswald 已加载');
  if (forcedTheme) {
    const cls = forcedTheme === 'light' ? 'is-light' : 'is-dark';
    check(await ev(`!!document.querySelector('.cb3')?.classList.contains('${cls}')`), `主题类 ${cls}`);
  }
  await shot('board.png');

  // 把镜头推到四个方向，确保远处纸张材质也已编译
  for (const [label, x, y] of [
    ['pan-bottom', 0, -7.6], ['pan-top', 0, 7.6], ['pan-left', -6.4, 0], ['pan-right', 6.4, 0],
    ['corner-br', 5.5, -7.2], ['corner-tr', 5.5, 7.2], ['corner-bl', -5.5, -7.2], ['corner-tl', -5.5, 7.2],
  ]) {
    await ev(`window.__cb3debug.setPan(${x}, ${y})`);
    await sleep(700);
    await shot(`${label}.png`);
  }
  await ev(`window.__cb3debug.setPan(0, 0)`);
  await sleep(500);

  // POI：桌面纯文字右栏 / 手机图片 fixed 10svh
  await ev(`window.__cb3debug.poiNode('poster-dead-poets')`);
  await sleep(1400);
  const poi = await ev(`(() => {
    const m = document.querySelector('.poi-modal');
    const img = document.querySelector('.poi-modal__image');
    const r = document.querySelector('.poi-modal__content')?.getBoundingClientRect();
    return {
      visible: !!m?.classList.contains('is-visible'),
      title: document.querySelector('.poi-modal__title')?.innerText || '',
      imageDisplay: img ? getComputedStyle(img).display : null,
      rect: r ? [r.x, r.y, r.width, r.height].map(Math.round) : null,
      scrollW: document.documentElement.scrollWidth,
    };
  })()`);
  check(poi.visible && poi.title === 'DEAD POETS SOCIETY', 'POI 打开', poi.title);
  if (mobile) check(poi.imageDisplay === 'block' && poi.rect?.[2] === width, 'POI 手机图片块', JSON.stringify(poi.rect));
  else check(poi.imageDisplay === 'none' && poi.rect && poi.rect[0] > width * 0.5, 'POI 桌面文字右栏', JSON.stringify(poi.rect));
  check(poi.scrollW <= width + 1, 'POI 无横向溢出', String(poi.scrollW));
  await shot('poi.png');
  await ev(`window.__cb3debug.closePoi()`);
  await sleep(1000);

  // 拖拽：pan 必须真的变
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: width / 2, y: height / 2, button: 'left', clickCount: 1 });
  for (let k = 1; k <= 10; k++) {
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: width / 2 + k * 28, y: height / 2 + k * 6, button: 'left', buttons: 1 });
    await sleep(25);
  }
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: width / 2 + 280, y: height / 2 + 60, button: 'left', clickCount: 1 });
  await sleep(900);
  const pan = await ev(`window.__cb3debug.state().pan`);
  check(Number.isFinite(pan.x) && Number.isFinite(pan.y) && (Math.abs(pan.x) > 0.05 || Math.abs(pan.y) > 0.05), '拖拽平移生效', JSON.stringify(pan));

  check(errors.length === 0, '零控制台错误', errors.slice(0, 2).join(' | '));
} catch (e) {
  failures.push(`  FAIL 脚本异常 — ${e.message}`);
} finally {
  try { child.kill(); } catch {}
  await sleep(400);
  try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch {}
  for (const n of notes) console.log(n);
  for (const f of failures) console.log(f);
  console.log(`\n${failures.length ? 'FAILED' : 'PASSED'} (${notes.length} ok, ${failures.length} failed)`);
  console.log('shots:', outDir);
  if (failures.length) process.exitCode = 1;
}

