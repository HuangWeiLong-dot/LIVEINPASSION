// 冒烟验证：按 dianedesclaux 逆向文件重建后的 PHOTOGRAPHY 页
// （WebGL2 worker 拼贴索引 + 五层平移空间详情 + 封面飞行）。
// 前提：cd app && npm run build && npx vite preview --port 4179 --strictPort
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const APP = 'http://localhost:4179/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let crcTable = null;
function crc32(buf) {
  if (!crcTable) {
    crcTable = new Int32Array(256);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcTable[n] = c; }
  }
  let crc = -1;
  for (let i = 0; i < buf.length; i++) crc = (crc >>> 8) ^ crcTable[(crc ^ buf[i]) & 0xff];
  return (crc ^ -1) >>> 0;
}
function makePng(w, h, rgb) {
  const stride = w * 3 + 1;
  const raw = Buffer.alloc(stride * h);
  for (let y = 0; y < h; y++) { raw[y * stride] = 0; for (let x = 0; x < w; x++) { const o = y * stride + 1 + x * 3; raw[o] = rgb[0]; raw[o + 1] = rgb[1]; raw[o + 2] = rgb[2]; } }
  const chunk = (t, d) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(d.length);
    const tb = Buffer.from(t, 'ascii'); const c = Buffer.alloc(4); c.writeUInt32BE(crc32(Buffer.concat([tb, d])));
    return Buffer.concat([len, tb, d, c]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

const IGNORE = [/\/api\/track/, /Failed to load resource/, /ERR_FAILED/, /favicon/, /Automatic fallback to software WebGL/i, /SwiftShader/i];

const port = 9600 + Math.floor(Math.random() * 90);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ph-'));
const child = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${dir}`,
  '--no-first-run', '--disable-gpu', '--disable-extensions', '--hide-scrollbars', '--window-size=1440,1000', 'about:blank'], { stdio: 'ignore' });

const results = [];
const check = (label, ok, detail = '') => {
  results.push(ok);
  console.log(`  ${ok ? '✓' : '✗'} ${label}${detail ? '  — ' + detail : ''}`);
};

try {
  let up = false;
  for (let i = 0; i < 80 && !up; i++) { try { up = (await fetch(`http://127.0.0.1:${port}/json/version`)).ok; } catch {} if (!up) await sleep(250); }
  const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const ws = new WebSocket(list.find((t) => t.type === 'page').webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });
  let id = 0;
  const pending = new Map();
  const handlers = new Map();
  ws.addEventListener('message', (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { const { res, rej } = pending.get(m.id); pending.delete(m.id); m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result); }
    else if (m.method && handlers.has(m.method)) for (const f of handlers.get(m.method)) f(m.params);
  });
  const send = (method, params = {}) => { const i = ++id; return new Promise((res, rej) => { pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); }); };
  const on = (m, f) => { if (!handlers.has(m)) handlers.set(m, []); handlers.get(m).push(f); };
  const evaluate = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error('求值失败: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text || '').slice(0, 300));
    return r.result.value;
  };
  const errors = [];
  on('Runtime.consoleAPICalled', (p) => {
    if (p.type !== 'error') return;
    const text = (p.args || []).map((a) => a.value ?? a.description ?? '').join(' ');
    if (text && !IGNORE.some((re) => re.test(text))) errors.push(text.slice(0, 200));
  });
  on('Runtime.exceptionThrown', (p) => {
    const text = p.exceptionDetails?.exception?.description || p.exceptionDetails?.text || '';
    if (text && !IGNORE.some((re) => re.test(text))) errors.push(text.slice(0, 200));
  });

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  // headless 默认 prefers-reduced-motion:reduce，会把封面飞行/转场整段跳过
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });

  // 图片全部桩成 1200×1800 PNG（非 2:1，才能验证详情按原始比例放大落定；thumbUrl 需要 ACAO）
  const png = makePng(1200, 1800, [200, 120, 90]).toString('base64');
  await send('Fetch.enable', { patterns: [{ urlPattern: 'https://cms.liveinpassion.me/*' }, { urlPattern: 'https://img.liveinpassion.me/*' }] });
  on('Fetch.requestPaused', async (p) => {
    try {
      await send('Fetch.fulfillRequest', { requestId: p.requestId, responseCode: 200, responseHeaders: [
        { name: 'Content-Type', value: 'image/png' },
        { name: 'Access-Control-Allow-Origin', value: '*' },
      ], body: png });
    } catch {}
  });

  const loaded = new Promise((res) => on('Page.loadEventFired', res));
  await send('Page.navigate', { url: APP + 'photography' });
  await Promise.race([loaded, sleep(12000)]);
  await sleep(3000); // worker 初始化 + pattern 上传 + 首帧

  const key = (m) => JSON.stringify(m).replace(/&/g, '&amp;').replace(/</g, '&lt;');

  // ── 索引页（参考站骨架：全屏画布，无页面 chrome）──
  const idx = JSON.parse(await evaluate(`(function(){
    var box = document.querySelector('.ph-grid-box');
    var live = !!document.querySelector('.ph-grid-canvas.is-live');
    var failed = !!document.querySelector('.ph-grid-box.is-failed');
    var grid = document.querySelector('.ph-grid');
    var fallbackVisible = !!grid && grid.hidden !== true && getComputedStyle(grid).display !== 'none';
    var nav = document.querySelector('.nav-pill');
    var navStyle = nav ? getComputedStyle(nav) : null;
    var boxH = box ? box.getBoundingClientRect().height : 0;
    return JSON.stringify({
      path: location.pathname,
      box: !!box, live: live, failed: failed, fallbackVisible: fallbackVisible,
      navLensOn: !!nav && nav.classList.contains('ph-lens-on'),
      navBackground: navStyle ? navStyle.backgroundColor : null,
      navBackdrop: navStyle ? navStyle.backdropFilter : null,
      fullBleed: boxH >= window.innerHeight * 0.95,
      hasWall: !!document.querySelector('.win-wall'),
      chrome: !!document.querySelector('.win-header__title') || !!document.querySelector('.ph-intro') || !!document.querySelector('.ph-hint'),
      tiles: document.querySelectorAll('.ph-card').length,
      alt: ((document.querySelector('.ph-card__img')||{}).alt || ''),
      bodyImmersive: document.body.classList.contains('ph-immersive'),
      footerHidden: !document.querySelector('.site-footer') || getComputedStyle(document.querySelector('.site-footer')).display === 'none'
    });
  })()`));
  const gridLive = idx.live && !idx.failed;
  check('索引页路径', idx.path === '/photography', idx.path);
  check('WebGL 拼贴网格运行中（或 DOM 回退）', idx.box && (gridLive || idx.fallbackVisible) && !idx.hasWall,
    `mode=${gridLive ? 'webgl' : idx.failed ? 'fallback' : 'init'} tiles=${idx.tiles}`);
  check('WebGL 运行时回退层真正隐藏（不叠出第二套照片）', !gridLive || idx.fallbackVisible === false,
    `fallbackVisible=${idx.fallbackVisible}`);
  check('WebGL 导航透镜不重复叠加 CSS 灰底与模糊', !gridLive || (idx.navLensOn && idx.navBackground === 'rgba(0, 0, 0, 0)' && idx.navBackdrop === 'none'),
    `lens=${idx.navLensOn} background=${idx.navBackground} backdrop=${idx.navBackdrop}`);
  check('全屏画布 + 无页面 chrome（参考站 §2）', idx.fullBleed && !idx.chrome && idx.footerHidden,
    `fullBleed=${idx.fullBleed} chrome=${idx.chrome}`);
  check('图块 alt 保留人名（SEO/读屏）', /Huang|Han/.test(idx.alt), `"${idx.alt}"`);

  // 点拼贴图块进详情：拼贴是打乱的照片，为让计数/换册断言可预测，
  // 固定点第一册（Huang WeiLong）第 1 张那一格
  const clickFirstPhoto = () => evaluate(`(function(){
    var btns = Array.prototype.slice.call(document.querySelectorAll('.ph-card__hit'));
    var alt = function(x){ return (x.querySelector('img')||{}).alt || ''; };
    var b = btns.find(function(x){ return alt(x) === 'Huang WeiLong — photograph 1'; })
      || btns.find(function(x){ return /photograph 1$/.test(alt(x)); }) || btns[0];
    b.click(); return 1;
  })()`);

  await clickFirstPhoto();
  await sleep(3000);
  const det = JSON.parse(await evaluate(`(function(){
    var cur = document.querySelector('.ph-cell--cur .ph-photo');
    var cells = Array.prototype.slice.call(document.querySelectorAll('.ph-cell'));
    var offsets = cells.map(function(el){
      var m = new DOMMatrixReadOnly(getComputedStyle(el).transform);
      return Math.round(Math.max(Math.abs(m.e), Math.abs(m.f)));
    });
    return JSON.stringify({
      path: location.pathname,
      stage: !!document.querySelector('.ph-stage'),
      hasImg: !!cur,
      imgW: cur ? cur.getBoundingClientRect().width : 0,
      cellCount: cells.length,
      curZero: offsets.length ? offsets[cells.findIndex(function(el){return el.classList.contains('ph-cell--cur');})] === 0 : false,
      neighborOffset: offsets.filter(function(v){ return v > 100; }).length,
      person: (document.querySelector('.ph-person')||{}).textContent || null,
      counter: (document.querySelector('.ph-topbar__count')||{}).textContent || null,
      caption: (document.querySelector('.ph-caption__name')||{}).textContent || null,
      capDate: (document.querySelector('.ph-caption__date')||{}).textContent || null,
      zones: document.querySelectorAll('.ph-zone').length,
      topbarSr: !!document.querySelector('.ph-topbar') && getComputedStyle(document.querySelector('.ph-topbar')).clipPath !== 'none',
      scrollable: document.scrollingElement.scrollHeight > document.scrollingElement.clientHeight + 4
    });
  })()`));
  check('进入详情（整屏舞台）', det.stage && det.hasImg, det.path);
  check('详情无顶部 chrome（人名/计数仅 sr-only）', det.topbarSr === true);
  check('五层空间网格（当前层归位 + 邻层错位一屏）', det.cellCount >= 2 && det.curZero && det.neighborOffset >= 1,
    `cells=${det.cellCount} neighbor=${det.neighborOffset}`);
  check('人名标题', !!det.person, det.person);
  check('计数从 01 开始（两位总数）', /01 \/ \d\d/.test(det.counter || ''), det.counter);
  check('照片名显示（日期在 createdAt 未下发时可为空）', !!det.caption, `${key({ n: det.caption, d: det.capDate })}`);
  check('页面不滚动', det.scrollable === false);
  check('左右热区存在', det.zones >= 1, `zones=${det.zones}`);

  const detailState = async () => JSON.parse(await evaluate(`JSON.stringify({
    path: location.pathname,
    caption: (document.querySelector('.ph-caption__name')||{}).textContent || '',
    counter: (document.querySelector('.ph-topbar__count')||{}).textContent || '',
    person: (document.querySelector('.ph-stage')||{}).dataset.currentPerson || '',
    index: Number((document.querySelector('.ph-stage')||{}).dataset.currentIndex || -1),
    photo: (document.querySelector('.ph-stage')||{}).dataset.currentPhoto || '',
    zones: Array.prototype.map.call(document.querySelectorAll('.ph-zone'), function(el){
      return { direction: el.dataset.cursorDirection, person: el.dataset.targetPerson, index: Number(el.dataset.targetIndex), name: el.title };
    })
  })`));
  const zoneTarget = async (direction) => {
    const state = await detailState();
    return state.zones.find((zone) => zone.direction === direction) || null;
  };
  const clickZone = async (direction) => {
    const rect = JSON.parse(await evaluate(`(function(){
      var el = document.querySelector('.ph-zone[data-cursor-direction="${direction}"]');
      if (!el) return 'null';
      var r = el.getBoundingClientRect();
      return JSON.stringify({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
    })()`));
    if (!rect) return null;
    await evaluate(`(function(){
      var el = document.querySelector('.ph-zone[data-cursor-direction="${direction}"]');
      el && el.dispatchEvent(new PointerEvent('pointermove', { pointerId: 7, pointerType: 'mouse', isPrimary: true, clientX: ${rect.x}, clientY: ${rect.y}, bubbles: true }));
    })()`);
    await sleep(90);
    const cursor = await evaluate(`(document.querySelector('.block-cursor__arrow')||{}).dataset.direction || ''`);
    await evaluate(`document.querySelector('.ph-zone[data-cursor-direction="${direction}"]').click(); 1`);
    await sleep(1400);
    return cursor;
  };
  const expectedPath = (target) => `/photography/${encodeURIComponent(target.person)}/${encodeURIComponent(target.name)}`;
  const matchesTarget = (state, target) => state.path === expectedPath(target)
    && state.person === target.person && state.index === target.index && state.photo === target.name;

  const initial = await detailState();
  check('详情 URL 包含实际照片名', initial.path === `/photography/${encodeURIComponent(initial.person)}/${encodeURIComponent(initial.photo)}`, initial.path);
  check('URL 照片名与详情照片一致', initial.caption === initial.photo && !!initial.photo, `${initial.photo} / ${initial.caption}`);
  check('四向热区带有方向与首页目标', initial.zones.length >= 1 && initial.zones.every((z) => z.person && z.name), `zones=${initial.zones.length}`);

  const east = await zoneTarget('right');
  const eastCursor = east ? await clickZone('right') : null;
  check('右缘悬停显示当前方块光标的方向箭头', eastCursor === 'right', eastCursor || 'no zone');
  check('右缘点击落到首页东侧实际照片', !!east && matchesTarget(await detailState(), east), east ? expectedPath(east) : 'no east');

  const west = await zoneTarget('left');
  if (west) await clickZone('left');
  const afterWest = await detailState();
  check('左缘点击回到首页西侧实际照片', !!west && matchesTarget(afterWest, west), west ? `${expectedPath(west)} ${JSON.stringify(afterWest)}` : 'no west');

  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 });
  await sleep(1400);
  check('→ 键同样落到首页东侧实际照片', !!east && matchesTarget(await detailState(), east), east ? expectedPath(east) : 'no east');

  const dragTarget = await zoneTarget('right');
  const dragResult = await evaluate(`(function(){
    var st = document.querySelector('.ph-stage');
    var r = st.getBoundingClientRect();
    var cx = r.left + r.width * 0.62, cy = r.top + r.height / 2;
    var PE = function(t, x){ st.dispatchEvent(new PointerEvent(t, { pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0, buttons: t === 'pointerup' ? 0 : 1, clientX: x, clientY: cy, bubbles: true })); };
    PE('pointerdown', cx);
    for (var i = 1; i <= 10; i++) PE('pointermove', cx - i * 80);
    PE('pointerup', cx - 800);
    return 1;
  })()`);
  await sleep(1400);
  const afterDrag = await detailState();
  check('左拖 800px → 落到首页东侧实际照片', !!dragTarget && matchesTarget(afterDrag, dragTarget), dragTarget ? `${expectedPath(dragTarget)} ${JSON.stringify(afterDrag)}` : 'no drag target');

  const south = await zoneTarget('down');
  const southCursor = south ? await clickZone('down') : null;
  check('下缘悬停显示下方向箭头', southCursor === 'down', southCursor || 'no zone');
  const afterSouth = await detailState();
  check('↓ 点击落到首页南侧实际照片', !!south && matchesTarget(afterSouth, south), south ? `${expectedPath(south)} ${JSON.stringify(afterSouth)}` : 'no south');

  // ── Esc 回目录（gridMode 时有退场飞行 + veil）──
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await sleep(2800);
  const back = await evaluate('location.pathname');
  check('Esc 回到目录', back === '/photography', back);
  if (gridLive) {
    const still = await evaluate(`!!document.querySelector('.ph-grid-canvas.is-live')`);
    check('返回后 WebGL 网格仍存活（keep-alive）', still);
  }

  // ── 再进册 → 程序化点照片 → 灯箱（飞行遮罩解除后）──
  await clickFirstPhoto();
  await sleep(3200);
  await evaluate(`var i=document.querySelector('.ph-cell--cur .ph-photo'); i && i.click(); 1`);
  await sleep(900);
  const lb = JSON.parse(await evaluate(`JSON.stringify({
    active: !!document.querySelector('.lightbox.active'),
    name: (document.querySelector('.lightbox-name')||{}).textContent || null,
    count: (document.querySelector('.lightbox-count')||{}).textContent || null
  })`));
  check('程序化点击照片 → 灯箱打开（名字+计数）', lb.active && !!lb.name, `name="${lb.name}" count="${lb.count}"`);
  await evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); 1`);
  await sleep(800);
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await sleep(2800);
  const back2 = await evaluate('location.pathname');
  check('灯箱关闭后 Esc 再回目录', back2 === '/photography', back2);

  // ── 进入/回归飞行（INTERACTION-TRANSITIONS.md §3.1/§5.2：
  //    封面 1100ms glide 飞入详情、280ms 交接；回归缩回聚焦格，不叠转场板子）──
  console.log('\n进入/回归飞行:');
  const armFly = () => evaluate(`(() => {
    const o = document.querySelector('.cover-flight');
    if (!o) return false;
    window.__flyLog = [];
    const t0 = performance.now();
    new MutationObserver(() => {
      const r = o.getBoundingClientRect();
      window.__flyLog.push({ t: Math.round(performance.now() - t0), d: o.style.display, op: Number(getComputedStyle(o).opacity), x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) });
    }).observe(o, { attributes: true, attributeFilter: ['style'] });
    return true;
  })()`);
  const readFly = async () => JSON.parse(await evaluate('JSON.stringify(window.__flyLog || [])'));
  const clickGridCenter = () => evaluate(`(() => {
    const box = document.querySelector('.ph-grid-box');
    const r = box.getBoundingClientRect();
    const x = r.left + r.width / 2, y = r.top + r.height / 2;
    const PE = (t, b) => box.dispatchEvent(new PointerEvent(t, { pointerId: 9, pointerType: 'mouse', isPrimary: true, button: 0, buttons: b, clientX: x, clientY: y, bubbles: true }));
    PE('pointerdown', 1); PE('pointerup', 0);
    return JSON.stringify({ x, y });
  })()`);
  // headless 的 CDP 鼠标不产生 pointer 事件，用合成 PointerEvent 点画布中心格
  await armFly();
  const clickIn = JSON.parse(await clickGridCenter());
  await sleep(2600);
  const logIn = await readFly();
  const blockIn = logIn.filter((f) => f.d === 'block' && f.w > 0);
  const startIn = blockIn[0];
  const endIn = blockIn[blockIn.length - 1];
  // 参考站几何（§1.2）：pitch=w/cols，gutter=pitch×64/216，tileH=tileW/0.7616375
  const tile = JSON.parse(await evaluate(`(() => {
    const w = innerWidth;
    const cols = w < 640 ? 3 : w < 1024 ? 5 : 7;
    const pitch = w / cols;
    const tw = Math.round(pitch - pitch * (64 / 216));
    return JSON.stringify({ tw, th: Math.round(tw / 0.7616375206694393) });
  })()`));
  // 详情封面当前显示矩形（桩图 4×6，必须保持 2:3，而不是被拉成网格比例）
  const stageSize = JSON.parse(await evaluate(`(() => {
    const i = document.querySelector('.ph-cell--cur .ph-photo');
    if (!i) return JSON.stringify({ w: 0, h: 0, nw: 0, nh: 0 });
    const r = i.getBoundingClientRect();
    return JSON.stringify({ w: Math.round(r.width), h: Math.round(r.height), nw: i.naturalWidth, nh: i.naturalHeight });
  })()`));
  const near = (a, b, tol = 6) => Math.abs(a - b) <= tol;
  check('进入飞行：从网格图块原始坐标起飞', !!startIn && near(startIn.x, clickIn.x - tile.tw / 2) && near(startIn.y, clickIn.y - tile.th / 2),
    startIn ? `${startIn.x},${startIn.y}（点击中心 ${Math.round(clickIn.x)},${Math.round(clickIn.y)}）` : '无');
  check('进入飞行：从网格图块尺寸起飞', !!startIn && near(startIn.w, tile.tw) && near(startIn.h, tile.th),
    startIn ? `${startIn.w}×${startIn.h}（格 ${tile.tw}×${tile.th}）` : '无');
  check('进入飞行：落到详情封面矩形', !!endIn && near(endIn.w, stageSize.w, 3) && near(endIn.h, stageSize.h, 3),
    endIn ? `${endIn.w}×${endIn.h}（详情 ${stageSize.w}×${stageSize.h}）` : '无');
  check('详情封面保持照片原始比例', stageSize.nw === 1200 && stageSize.nh === 1800 && near(stageSize.w / stageSize.h, 1200 / 1800, 0.01),
    `${stageSize.w}×${stageSize.h} natural=${stageSize.nw}×${stageSize.nh}`);
  await sleep(1400);
  const stageSizeLater = JSON.parse(await evaluate(`(() => {
    const i = document.querySelector('.ph-cell--cur .ph-photo');
    if (!i) return JSON.stringify({ w: 0, h: 0 });
    const r = i.getBoundingClientRect();
    return JSON.stringify({ w: Math.round(r.width), h: Math.round(r.height) });
  })()`));
  check('缩略图/原图升级后详情尺寸不二次跳变', near(stageSizeLater.w, stageSize.w, 2) && near(stageSizeLater.h, stageSize.h, 2),
    `${stageSize.w}×${stageSize.h} → ${stageSizeLater.w}×${stageSizeLater.h}`);
  check('进入飞行全程 ≈ 1100ms', !!startIn && !!endIn && endIn.t - startIn.t > 800 && endIn.t - startIn.t < 1700,
    startIn && endIn ? `${endIn.t - startIn.t}ms` : '?');

  await sleep(800);
  await armFly();
  await evaluate(`(() => {
    window.__returnInputLog = [];
    window.__returnInputAttempts = 0;
    const original = Worker.prototype.postMessage;
    if (!Worker.prototype.__photoInputWrapped) {
      Worker.prototype.__photoInputWrapped = true;
      Worker.prototype.postMessage = function (msg, ...rest) {
        const flying = document.querySelector('.cover-flight')?.style.display === 'block';
        if (flying && msg && ['wheel', 'drag', 'pointerDown', 'pointerUp'].includes(msg.type)) window.__returnInputLog.push(msg.type);
        return original.call(this, msg, ...rest);
      };
    }
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    return 1;
  })()`);
  let panelFrames = 0;
  for (let i = 0; i < 30; i++) {
    const v = await evaluate(`(() => {
      const p = document.querySelector('.transition-panel');
      if (!p) return false;
      const cs = getComputedStyle(p);
      return cs.display !== 'none' && Number(cs.opacity) > 0.05;
    })()`);
    if (v) panelFrames += 1;
    await evaluate(`(() => {
      const box = document.querySelector('.ph-grid-box');
      const flying = document.querySelector('.cover-flight')?.style.display === 'block';
      if (!box || !flying) return;
      window.__returnInputAttempts += 1;
      box.dispatchEvent(new WheelEvent('wheel', { deltaY: 120, cancelable: true, bubbles: true }));
      const r = box.getBoundingClientRect();
      const x = r.left + r.width / 2, y = r.top + r.height / 2;
      const PE = (t, b) => box.dispatchEvent(new PointerEvent(t, { pointerId: 11, pointerType: 'mouse', isPrimary: true, button: 0, buttons: b, clientX: x + (t === 'pointermove' ? 30 : 0), clientY: y, bubbles: true }));
      PE('pointerdown', 1); PE('pointermove', 1); PE('pointerup', 0);
    })()`);
    await sleep(60);
  }
  await sleep(1800);
  const logOut = await readFly();
  const blockOut = logOut.filter((f) => f.d === 'block' && f.w > 0);
  const firstOut = blockOut[0];
  const lastOut = blockOut[blockOut.length - 1];
  const faded = logOut.some((f) => f.d === 'block' && f.op < 0.5);
  check('回归飞行：从详情封面起飞',
    !!firstOut && near(firstOut.w, stageSize.w, 3) && near(firstOut.h, stageSize.h, 3),
    firstOut ? `${firstOut.w}×${firstOut.h}` : '无');
  check('回归飞行：缩回网格图块（focus 后的落点）',
    !!lastOut && near(lastOut.w, tile.tw) && near(lastOut.h, tile.th),
    lastOut ? `${lastOut.w}×${lastOut.h}（格 ${tile.tw}×${tile.th}）` : '无');
  check('回归飞行：落地后 280ms 交接淡出', faded);
  check('回归过程无转场板子叠在飞行上', panelFrames === 0, `panel 可见 ${panelFrames} 帧`);
  const returnInput = JSON.parse(await evaluate('JSON.stringify({ attempts: window.__returnInputAttempts || 0, messages: window.__returnInputLog || [] })'));
  check('回归飞行期间拖拽与滚轮被锁定', returnInput.attempts > 0 && returnInput.messages.length === 0,
    `${returnInput.attempts} 次输入，${returnInput.messages.length} 条 worker 消息`);
  const returnUnlocked = await evaluate(`!document.querySelector('.ph-catalog').classList.contains('is-return-locked')`);
  check('回归交接完成后恢复网格交互', returnUnlocked);
  const backPath = await evaluate('location.pathname');
  const retransform = await evaluate(`(() => {
    const c = document.querySelector('.ph-grid-canvas');
    if (!c) return 'none';
    return getComputedStyle(c).transform;
  })()`);
  check('回归后网格不重播首进场动画（canvas 无位移）',
    backPath === '/photography' && (retransform === 'none' || retransform === 'matrix(1, 0, 0, 1, 0, 0)'),
    `${backPath} transform=${retransform}`);

  // 同一轮回归后再点一次：覆盖 GSAP transform 缓存与详情首帧比例交接。
  await armFly();
  const clickIn2 = JSON.parse(await clickGridCenter());
  await sleep(2600);
  const logIn2 = await readFly();
  const blockIn2 = logIn2.filter((f) => f.d === 'block' && f.w > 0);
  const startIn2 = blockIn2[0];
  const endIn2 = blockIn2[blockIn2.length - 1];
  const stageSize2 = JSON.parse(await evaluate(`(() => {
    const i = document.querySelector('.ph-cell--cur .ph-photo');
    if (!i) return JSON.stringify({ w: 0, h: 0 });
    const r = i.getBoundingClientRect();
    return JSON.stringify({ w: Math.round(r.width), h: Math.round(r.height) });
  })()`));
  check('二次进入：仍从点击格原始坐标起飞', !!startIn2 && near(startIn2.x, clickIn2.x - tile.tw / 2) && near(startIn2.y, clickIn2.y - tile.th / 2),
    startIn2 ? `${startIn2.x},${startIn2.y}` : '无');
  check('二次进入：直接落到原始比例详情矩形', !!endIn2 && near(endIn2.w, stageSize2.w, 3) && near(endIn2.h, stageSize2.h, 3) && near(stageSize2.w / stageSize2.h, 1200 / 1800, 0.01),
    endIn2 ? `${endIn2.w}×${endIn2.h}（详情 ${stageSize2.w}×${stageSize2.h}）` : '无');
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await sleep(2800);

  if (east) {
    await send('Page.navigate', { url: APP + expectedPath(east).slice(1) });
    await sleep(3000);
    check('直接打开带照片名的 URL 定位到该照片', matchesTarget(await detailState(), east), expectedPath(east));
  }
  await send('Page.navigate', { url: APP + 'photography/HanYong' });
  await sleep(3000);
  const legacy = await detailState();
  check('旧的人名 URL 自动补全实际照片名', legacy.person === 'HanYong' && legacy.index === 0
    && legacy.path === `/photography/HanYong/${encodeURIComponent(legacy.photo)}`, legacy.path);

  check('无控制台错误', errors.length === 0, errors.slice(0, 3).join(' | '));
} finally {
  child.kill();
  await sleep(300);
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
}

const bad = results.filter((r) => r !== true).length;
console.log(`\n结果: ${results.length - bad}/${results.length} 通过`);
if (bad) process.exit(1);
