const CACHE_NAME = 'emotion-hud-v4';
const CORE_ASSETS = [
  './',
  './index.html',
  './styles.css',
  './themes.js',
  './qrcode.js',
  './app.js',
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
  // 让浏览器原生媒体管道直接处理 MP4 与 HTTP Range (206) 请求，确保 iOS Safari 视频与原声 100% 流畅播放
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
        if (resp && resp.status === 200) cache.put(req, resp.clone());
        return resp;
      })
    );
    return;
  }

  event.respondWith(
    fetch(req)
      .then((resp) => {
        if (resp && resp.status === 200 && url.origin === self.location.origin) {
          const copy = resp.clone();
          caches.open(CACHE_NAME).then((c) => c.put(req, copy));
        }
        return resp;
      })
      .catch(() => caches.match(req))
  );
});
