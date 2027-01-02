import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const appDir = path.dirname(fileURLToPath(import.meta.url));
const publicRoot = path.join(appDir, 'public');
const localMusicDir = path.join(appDir, 'local', 'music');
const MIME = { '.mp3':'audio/mpeg', '.flac':'audio/flac' };

// Public website assets are served and copied by Vite's normal publicDir.
// This one exception keeps the existing local, user-provided audio library
// accessible only to loopback during development and never in a deployment.
function serveLocalMusic() {
  return {
    name: 'serve-local-music',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const urlPath = decodeURIComponent((req.url || '').split('?')[0]);
        const first = urlPath.split('/')[1] || '';
        if (first !== 'music') return next();

        const filePath = path.resolve(localMusicDir, urlPath.slice('/music/'.length));
        const loopback = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);
        if (!loopback || !['GET', 'HEAD'].includes(req.method)
            || path.dirname(filePath) !== localMusicDir
            || !['.mp3', '.flac'].includes(path.extname(filePath).toLowerCase())
            || !fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
          res.statusCode = 404;
          return res.end();
        }

        const stat = fs.statSync(filePath);
        const type = MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
        res.setHeader('Content-Type', type);
        res.setHeader('Accept-Ranges', 'bytes');

        // 必须支持 Range：<audio> 拖动进度条 / 跳到未缓冲的位置时，浏览器会发
        // `Range: bytes=…`，只回 200 整份文件时它无法定位，进度会直接回到 0。
        // 生产环境的 GitHub Pages 本来就走 206，这里只是让本地 dev 对齐。
        const range = req.headers.range;
        const match = range && /^bytes=(\d*)-(\d*)$/.exec(range);
        if (match) {
          let start = match[1] === '' ? null : Number(match[1]);
          let end = match[2] === '' ? null : Number(match[2]);
          if (start === null) {
            // 后缀范围：bytes=-N，取文件末尾 N 字节
            start = Math.max(0, stat.size - (end ?? 0));
            end = stat.size - 1;
          } else {
            end = end === null ? stat.size - 1 : Math.min(end, stat.size - 1);
          }
          if (start >= stat.size || start > end) {
            res.statusCode = 416;
            res.setHeader('Content-Range', `bytes */${stat.size}`);
            return res.end();
          }
          res.statusCode = 206;
          res.setHeader('Content-Range', `bytes ${start}-${end}/${stat.size}`);
          res.setHeader('Content-Length', end - start + 1);
          if (req.method === 'HEAD') return res.end();
          return fs.createReadStream(filePath, { start, end }).pipe(res);
        }

        res.setHeader('Content-Length', stat.size);
        if (req.method === 'HEAD') return res.end();
        fs.createReadStream(filePath).pipe(res);
      });
    },
  };
}

const cmsReadProxy = {
  target: 'https://cms.liveinpassion.me',
  changeOrigin: true,
  rewrite: (url) => url.replace(/^\/__cms/, ''),
};

// The dev proxy exposes only read-only public data to the local browser.
function readOnlyCmsProxy() {
  return {
    name: 'read-only-life-cms-proxy',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.url?.startsWith('/__cms/') && !['GET', 'HEAD'].includes(req.method)) {
          res.statusCode = 405;
          return res.end('Read-only development API proxy');
        }
        next();
      });
    },
  };
}

// Only deployable, non-audio content. The manifest is generated from the
// actual output chunks/assets and from the root directories copied by build.
const PRELOAD_PATH = '/preload-manifest.json';
const PRELOAD_EXT = /\.(?:js|mjs|css|woff2?|ttf|otf|png|jpe?g|webp|avif|gif|svg|ico|glb|gltf|bin|wasm|json)$/i;
function preloadManifest() {
  const scan = (folder, prefix) => {
    if (!fs.existsSync(folder)) return [];
    return fs.readdirSync(folder, { withFileTypes: true }).flatMap(entry => {
      const file = path.join(folder, entry.name);
      const url = prefix + '/' + encodeURIComponent(entry.name);
      if (entry.isDirectory()) return scan(file, url);
      return entry.isFile() && PRELOAD_EXT.test(entry.name) ? [url] : [];
    });
  };
  const rootFiles = () => scan(publicRoot,'');
  const manifest = files => JSON.stringify({version:1,files:[...new Set(files)].sort()});
  return {
    name: 'lip-full-content-manifest',
    enforce: 'post',
    configureServer(server) {
      server.middlewares.use((req,res,next) => {
        if ((req.url||'').split('?')[0] !== PRELOAD_PATH || req.method !== 'GET') return next();
        res.setHeader('Content-Type','application/json; charset=utf-8');
        res.setHeader('Cache-Control','no-store');
        res.end(manifest([
          ...rootFiles(),...scan(path.join(appDir,'src/assets'),'/src/assets'),
          ...scan(path.join(appDir,'src/workers'),'/src/workers').map(url=>url+'?worker_file&type=module'),
        ]));
      });
    },
    generateBundle(_,bundle) {
      const output = Object.keys(bundle).filter(file=>PRELOAD_EXT.test(file)).map(file=>'/'+file);
      this.emitFile({type:'asset',fileName:PRELOAD_PATH.slice(1),source:manifest([...rootFiles(),...output])});
    },
  };
}

export default defineConfig({
  plugins: [vue(), serveLocalMusic(), readOnlyCmsProxy(), preloadManifest()],
  server: { proxy: { '/__cms/api/life': cmsReadProxy, '/__cms/api/stats': cmsReadProxy } },
  // Discover lazy map dependencies before the first full preload. Otherwise
  // Vite may invalidate optimized dependency URLs mid-import (504).
  optimizeDeps: { include: ['d3-geo','d3-selection','d3-zoom','topojson-client','three','gsap'] },
  // 站点在自定义域名根路径下提供服务，深链接（/blogs/xxx）也要求绝对资源路径
  base: '/',
  // publicDir 关掉：静态资源只有仓库根那一份，构建时由 scripts/copy-static.mjs 复制进 dist
  publicDir: 'public',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
});
