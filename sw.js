const CACHE_NAME = 'emotion-hud-v5';
const CORE_ASSETS = [
  './',
  './index.html',
  './styles.css?v=5',
  './themes.js?v=5',
  './qrcode.js?v=5',
  './app.js?v=5',
  './manifest.json',
  './icon.svg'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(CORE_ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  // 仅处理同源请求；跨域 CDN 备用源直接交给浏览器网络栈，避免 Service Worker 拦截挂起
  if (url.origin !== self.location.origin) {
    return;
  }

  // 让浏览器原生媒体管道直接处理 MP4 与 HTTP Range (206) 请求
  if (req.headers.has('range') || url.pathname.endsWith('.mp4')) {
    return;
  }

  const isModelOrWasm =
    url.pathname.endsWith('.task') ||
    url.pathname.endsWith('.wasm') ||
    url.pathname.includes('/wasm/') ||
    url.pathname.endsWith('vision_bundle.mjs');

  if (isModelOrWasm) {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const hit = await cache.match(req);
        if (hit) return hit;
        const resp = await fetch(req);
        if (resp && resp.status === 200) {
          cache.put(req, resp.clone()).catch(() => {});
        }
        return resp;
      })
    );
    return;
  }

  event.respondWith(
    fetch(req)
      .then((resp) => {
        if (resp && resp.status === 200) {
          const copy = resp.clone();
          caches.open(CACHE_NAME).then((c) => c.put(req, copy)).catch(() => {});
        }
        return resp;
      })
      .catch(() => caches.match(req))
  );
});
