// 通用离子转场（route 切换 + 主题切换）的验收。
//
//   cd app && npm run build && npx vite preview --port 4174 --strictPort
//   node tools/verify/verify-ion-transition.mjs http://localhost:4174/
//
// 不靠肉眼看截图判断"聚拢了没有"。核心断言是直接读覆盖层 canvas 的像素算
// **均方根半径**：粒子铺满全屏时 RMS 大，聚到中间一小团时 RMS 小，两者必然拉开
// 一个数量级的差距。另外读 `.ion__fill` 的 opacity 序列，确认**切画面发生在
// 屏幕被盖住的那一刻**（否则用户会看到硬切）。
//
// 截图写到 ION_OUT_DIR（默认系统临时目录），可以事后对一眼三段的状态。

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';

const url = process.argv[2] || 'http://localhost:4174/';
const outDir = process.env.ION_OUT_DIR || fs.mkdtempSync(path.join(os.tmpdir(), 'ion-shots-'));
fs.mkdirSync(outDir, { recursive: true });

const failures = [];
const notes = [];
function check(ok, label, detail = '') {
  if (ok) notes.push(`  ok   ${label}${detail ? ` — ${detail}` : ''}`);
  else failures.push(`  FAIL ${label}${detail ? ` — ${detail}` : ''}`);
}

// 页面里注入的两个探针。放 addScriptToEvaluateOnNewDocument 里，刷新后依然在。
const PROBES = `
// 覆盖层此刻的状态
window.__ionState = function () {
  const el = document.querySelector('.ion');
  const fill = document.querySelector('.ion__fill');
  const canvas = document.querySelector('.ion__canvas');
  const cs = el ? getComputedStyle(el) : null;
  return {
    path: location.pathname,
    dark: document.documentElement.classList.contains('dark'),
    visible: !!cs && cs.visibility === 'visible',
    fill: fill ? Number(getComputedStyle(fill).opacity) : -1,
  };
};

// canvas 上粒子的分布：数量 + 均方根半径（相对质心）+ 平均 alpha。
//
// ⚠ 先 drawImage 缩成 160px 宽的小图再读 —— 直接 getImageData 整个 1440×900 的
// 后备缓冲，首次调用会卡掉大半个毫秒级的量级（实测 ~500ms，足以把采样节奏拖稀、
// 让断言量到的是探针自己的开销而不是转场）。缩图后的采样点仍然保留了空间分布，
// RMS 按缩放比还原回原始像素。
window.__ionStats = function () {
  const c = document.querySelector('.ion__canvas');
  if (!c || !c.width || !c.height) return null;
  const W = 160;
  const H = Math.max(1, Math.round((W * c.height) / c.width));
  const tmp = window.__ionTmp || (window.__ionTmp = document.createElement('canvas'));
  if (tmp.width !== W || tmp.height !== H) { tmp.width = W; tmp.height = H; }
  const tctx = tmp.getContext('2d');
  tctx.clearRect(0, 0, W, H);
  tctx.drawImage(c, 0, 0, W, H);
  let d;
  try { d = tctx.getImageData(0, 0, W, H).data; } catch { return null; }
  const scale = c.width / W;
  let n = 0, sx = 0, sy = 0, sa = 0;
  const hits = [];
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const a = d[(y * W + x) * 4 + 3];
      if (a > 4) { n++; sx += x; sy += y; sa += a; hits.push(x, y); }
    }
  }
  if (!n) return { count: 0, rms: 0, meanAlpha: 0 };
  const cx = sx / n, cy = sy / n;
  let ss = 0;
  for (let i = 0; i < hits.length; i += 2) ss += (hits[i] - cx) ** 2 + (hits[i + 1] - cy) ** 2;
  // 缩图上的 RMS × 缩放比 = 原始像素上的 RMS
  return { count: n, rms: Math.sqrt(ss / n) * scale, meanAlpha: sa / n };
};

// 浏览器是不是真的认为自己开着"减少动态效果"
window.__reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
`;

async function run() {
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vi-ion-'));
  const child = spawn(
    CHROME,
    ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profileDir}`,
     '--no-first-run', '--disable-gpu', '--disable-extensions', '--hide-scrollbars',
     '--window-size=1440,900', 'about:blank'],
    { stdio: 'ignore' }
  );

  try {
    const portFile = path.join(profileDir, 'DevToolsActivePort');
    let port = null;
    for (let i = 0; i < 120 && !port; i++) {
      try {
        const line = fs.readFileSync(portFile, 'utf8').split('\n')[0].trim();
        if (line) port = Number(line);
      } catch {}
      if (!port) await sleep(250);
    }
    if (!port) throw new Error('Chrome 没有写出 DevToolsActivePort，起不来了');

    const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    const ws = new WebSocket(list.find((t) => t.type === 'page').webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });

    let id = 0;
    const pending = new Map();
    const handlers = new Map();
    const consoleErrors = [];
    ws.addEventListener('message', (ev) => {
      const m = JSON.parse(ev.data);
      if (m.id && pending.has(m.id)) {
        const { res, rej } = pending.get(m.id);
        pending.delete(m.id);
        m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result);
      } else if (m.method && handlers.has(m.method)) for (const f of handlers.get(m.method)) f(m.params);
    });
    const send = (method, params = {}) => {
      const i = ++id;
      return new Promise((res, rej) => { pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
    };
    const on = (m, f) => { if (!handlers.has(m)) handlers.set(m, []); handlers.get(m).push(f); };
    const evaluate = async (expr) => {
      const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) {
        throw new Error('求值失败 ' + (r.exceptionDetails.exception?.description || JSON.stringify(r.exceptionDetails)).slice(0, 300));
      }
      return r.result.value;
    };
    const shot = async (name) => {
      const r = await send('Page.captureScreenshot', {});
      fs.writeFileSync(path.join(outDir, name), Buffer.from(r.data, 'base64'));
    };
    const waitFor = async (expr, ms = 8000, label = expr) => {
      const t0 = Date.now();
      while (Date.now() - t0 < ms) {
        if (await evaluate(expr)) return true;
        await sleep(60);
      }
      failures.push(`  FAIL 等不到条件：${label}`);
      return false;
    };

    await send('Page.enable');
    await send('Runtime.enable');
    await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
    await send('Page.addScriptToEvaluateOnNewDocument', { source: PROBES });
    on('Runtime.consoleAPICalled', (p) => {
      if (p.type === 'error') consoleErrors.push(p.args.map((a) => a.value ?? a.description ?? '').join(' '));
    });
    on('Runtime.exceptionThrown', (p) => {
      consoleErrors.push(p.exceptionDetails?.exception?.description || 'exception');
    });

    /**
     * 触发一次切换，然后按固定节奏采样覆盖层状态。
     * @param {string} trigger 在页面里触发的表达式（点链接等）
     * @param {number} durationMs 采样多久
     */
    async function sampleRun(trigger, durationMs) {
      const samples = [];
      const t0 = Date.now();
      const fired = evaluate(trigger);
      while (Date.now() - t0 < durationMs) {
        const st = await evaluate('window.__ionState()');
        if (st.visible) {
          const stats = await evaluate('window.__ionStats()');
          if (stats) {
            st.count = stats.count;
            st.rms = stats.rms;
          }
        }
        samples.push(st);
        await sleep(30);
      }
      await fired.catch(() => {});
      return samples;
    }

    /**
     * 单独跑一遍只为了留截图。
     *
     * ⚠ 截图绝不能放进 sampleRun 的循环里：headless 无 GPU 下 captureScreenshot 要
     * 几百毫秒，而它触发的时机（盖色 0.12~0.3）正好落在聚拢中段 —— 采样会被它拖停，
     * 量出来的是截图开销而不是转场本身（这个坑踩过一次：第一次转场"切之前盖色
     * 只有 0.15"，其余几次却正常，就是因为只有第一次走冷路径更慢）。
     */
    async function captureFrames(trigger, durationMs) {
      const t0 = Date.now();
      const fired = evaluate(trigger);
      let early = false;
      let covered = false;
      let late = false;
      while (Date.now() - t0 < durationMs) {
        const st = await evaluate('window.__ionState()');
        if (st.visible && !early && st.fill > 0.15) {
          early = true;
          await shot('1-聚拢中.png');
        }
        if (st.visible && !covered && st.fill > 0.95) {
          covered = true;
          await shot('2-盖满（此刻切画面）.png');
        }
        if (st.visible && !late && st.fill < 0.55 && st.fill > 0.2 && early) {
          late = true;
          await shot('3-绽开中.png');
        }
        await sleep(20);
      }
      await fired.catch(() => {});
    }

    /** 从采样序列里算"聚拢"的证据 */
    function convergence(samples) {
      const withParticles = samples.filter((s) => s.visible && (s.count || 0) >= 50);
      if (withParticles.length < 4) return null;
      const rmss = withParticles.map((s) => s.rms);
      return { max: Math.max(...rmss), min: Math.min(...rmss) };
    }

    /**
     * 一次"切换"的通用断言：切之前必须先在场上聚拢够久，切的那一刻屏幕还得是盖住的。
     * @param {Array} samples 采样序列
     * @param {(s: object) => boolean} flipped 判断"画面已经切过去了"
     * @param {string} label 这一组的名
     * @param {number} minPre 切之前至少要看到多少个"在场"的采样（420ms / 约 45ms 一轮 ≈ 9）
     */
    function assertTransition(samples, flipped, label, minPre = 5) {
      const idx = samples.findIndex(flipped);
      check(idx > 0, `${label}：画面确实切了`, idx < 0 ? '整段都没切' : `第 ${idx + 1}/${samples.length} 个采样`);
      if (idx <= 0) return null;
      const before = samples.slice(0, idx);
      const onStage = before.filter((s) => s.visible).length;
      check(onStage >= minPre, `${label}：切之前先聚拢了一段时间`, `切页前 ${onStage} 个采样看到覆盖层（共 ${before.length}）`);
      check(Math.max(...before.map((s) => s.fill)) > 0.75, `${label}：切之前屏幕已被盖住`, `最大盖色 ${Math.max(...before.map((s) => s.fill)).toFixed(3)}`);
      check(samples[idx].fill > 0.5, `${label}：切的那一刻屏幕仍是盖住的`, `盖色 ${samples[idx].fill.toFixed(3)}`);
      const c = convergence(samples);
      check(!!c, `${label}：覆盖层上画出了粒子`, c ? `RMS ${c.max.toFixed(0)}px → ${c.min.toFixed(0)}px` : '粒子太少');
      if (c) check(c.max / c.min > 2.5, `${label}：粒子向中间聚拢了`, `RMS 收缩 ${(c.max / c.min).toFixed(1)}×`);
      const last = samples[samples.length - 1];
      check(!last.visible && (last.count || 0) < 50, `${label}：结束后覆盖层撤掉了`, `count=${last.count}`);
      return idx;
    }

    // ── 进入站点 ────────────────────────────────────────────────────────
    await send('Page.navigate', { url });
    if (!await waitFor('!!document.querySelector(".brand__enter") && getComputedStyle(document.querySelector(".brand__enter")).opacity !== "0"', 15000, 'ENTER 出现')) return finish(child, profileDir);
    await evaluate('document.querySelector(".brand__enter").click()');
    if (!await waitFor('document.body.classList.contains("ui-ready")', 10000, '首屏揭幕完成')) return finish(child, profileDir);

    // 预热探针：__ionStats 首次调用要现分配缩图、走一遍 JIT，实测能吃掉几百毫秒，
    // 第一次转场的采样会被它拖稀（量到的是探针开销，不是转场）。先空跑两遍。
    await evaluate('window.__ionStats(); window.__ionStats();');

    // ── 1. 路由切换 HOME → BLOGS ────────────────────────────────────────
    const s1 = await sampleRun('document.querySelector(\'nav a[href="/blogs"]\').click()', 1900);
    assertTransition(s1, (s) => s.path === '/blogs', 'HOME → BLOGS');
    check(await evaluate('!!document.querySelector(".blog-section")'), 'BLOGS 页真的渲染出来了');

    // ── 2. 博客列表 → 详情（也走离子）────────────────────────────────────
    const s2 = await sampleRun('document.querySelector(".blog-card").click()', 1900);
    assertTransition(s2, (s) => s.path.startsWith('/blogs/'), 'BLOGS → 博客详情');

    // ── 3. 主题切换 ────────────────────────────────────────────────────
    const darkBefore = await evaluate('window.__ionState().dark');
    const s3 = await sampleRun('document.querySelector("#themeToggle").click()', 2000);
    assertTransition(s3, (s) => s.dark !== darkBefore, '主题切换');

    // ── 4. 连点两次（转场途中再导航）────────────────────────────────────
    const s4 = await sampleRun(
      'document.querySelector(\'nav a[href="/blogs"]\').click(); setTimeout(() => document.querySelector("#meNavLink").click(), 250)',
      2600
    );
    const last4 = s4[s4.length - 1];
    check(last4.path === '/me', '连点之后停在最后点的那个页面', last4.path);
    check(!last4.visible, '连点没有把屏幕卡在覆盖层里', `visible=${last4.visible} fill=${last4.fill.toFixed(3)}`);

    // ── 截图：单独跑一遍，不进任何计时循环 ──────────────────────────────
    await captureFrames('document.querySelector(\'nav a[href="/stats"]\').click()', 1800);

    // ── 5. 减少动态效果：离子整个不做 ───────────────────────────────────
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await send('Page.navigate', { url: `${url.replace(/\/$/, '')}/blogs` });
    await waitFor('!!document.querySelector(".brand__enter")', 15000, '再次出现 ENTER');
    check(await evaluate('window.__reduced()'), '浏览器已进入 prefers-reduced-motion: reduce');
    await evaluate('document.querySelector(".brand__enter")?.click()');
    await waitFor('document.body.classList.contains("ui-ready")', 10000, '第二次揭幕完成');
    const s5 = await sampleRun('document.querySelector("#meNavLink").click()', 900);
    check(s5.every((s) => !s.visible), '减少动态效果下覆盖层全程不出现');
    check(s5[s5.length - 1].path === '/me', '减少动态效果下导航照常完成', s5[s5.length - 1].path);

    // ── 控制台 ─────────────────────────────────────────────────────────
    check(consoleErrors.length === 0, '无控制台报错', consoleErrors.slice(0, 3).join(' | '));

    return finish(child, profileDir);
  } catch (e) {
    failures.push(`  FAIL 脚本异常：${e.message}`);
    return finish(child, profileDir);
  }
}

function finish(child, profileDir) {
  child.kill();
  // Chrome 被强杀时目录可能还锁着，清不掉就算了
  try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch {}
  console.log(notes.join('\n'));
  console.log(`\n截图目录：${outDir}`);
  if (failures.length) {
    console.log('\n' + failures.join('\n'));
    console.log(`\n${failures.length} 项未通过`);
    process.exitCode = 1;
  } else {
    console.log(`\n${notes.length} 项全部通过`);
  }
}

await run();
