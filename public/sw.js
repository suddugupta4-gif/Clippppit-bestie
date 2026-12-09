const CACHE_NAME = 'clipcraft-shell-v1';
const APP_SHELL_ASSETS = [
  '/',
  '/manifest.webmanifest',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/apple-touch-icon.png',
  '/icon.svg',
];

const OFFLINE_FALLBACK_HTML = `<!doctype html>
<html lang="en" class="dark">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
  <meta name="theme-color" content="#09090B" />
  <title>ClipCraft Studio — Offline</title>
  <style>
    body {
      margin: 0;
      min-height: 100dvh;
      display: grid;
      place-items: center;
      background: #09090B;
      color: #F4F4F5;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      padding: 24px;
      text-align: center;
    }
    .card {
      max-width: 380px;
      padding: 24px;
      border-radius: 16px;
      border: 1px solid rgba(255,255,255,0.12);
      background: #18181B;
    }
    h1 { margin: 0 0 8px; font-size: 18px; }
    p { margin: 0 0 16px; font-size: 13px; color: #A1A1AA; line-height: 1.5; }
    button {
      border: 0;
      border-radius: 10px;
      padding: 10px 18px;
      font-weight: 600;
      font-size: 13px;
      cursor: pointer;
      color: #09090B;
      background: linear-gradient(90deg, #06B6D4, #8B5CF6);
    }
  </style>
</head>
<body>
  <div class="card">
    <h1>You are offline</h1>
    <p>Reconnect to the internet to load fresh studio tools or run Cloudflare Workers AI captions.</p>
    <button onclick="location.reload()">Retry</button>
  </div>
</body>
</html>`;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        Promise.allSettled(
          APP_SHELL_ASSETS.map((assetUrl) => cache.add(assetUrl)),
        ),
      )
      .catch(() => undefined),
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_NAME)
            .map((staleKey) => caches.delete(staleKey)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;

  // CRITICAL: Never intercept non-GET requests (e.g. POST /api/transcribe)
  if (request.method !== 'GET') {
    return;
  }

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  // CRITICAL: Never intercept blob:, data:, or non-HTTP(S) URLs
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return;
  }

  // CRITICAL: Never intercept cross-origin requests (Hugging Face, jsDelivr, Google Fonts, etc.)
  if (url.origin !== self.location.origin) {
    return;
  }

  // CRITICAL: Never intercept API calls, model/WASM proxies, background videos, or byte-range requests
  if (
    url.pathname.includes('/api/') ||
    url.pathname.startsWith('/hf/') ||
    url.pathname.startsWith('/ort-cdn/') ||
    url.pathname.startsWith('/videos/') ||
    request.headers.has('range')
  ) {
    return;
  }

  // Never cache the service worker script itself via SW cache
  if (url.pathname === '/sw.js') {
    return;
  }

  // Clean Network-First strategy for same-origin GET app-shell & navigation requests
  event.respondWith(
    fetch(request)
      .then((networkResponse) => {
        if (
          networkResponse &&
          networkResponse.ok &&
          networkResponse.type === 'basic'
        ) {
          const copy = networkResponse.clone();
          caches
            .open(CACHE_NAME)
            .then((cache) => cache.put(request, copy))
            .catch(() => undefined);
        }
        return networkResponse;
      })
      .catch(async () => {
        const cached = await caches.match(request);
        if (cached) {
          return cached;
        }
        if (request.mode === 'navigate') {
          const shellCached = await caches.match('/');
          if (shellCached) {
            return shellCached;
          }
          return new Response(OFFLINE_FALLBACK_HTML, {
            status: 200,
            headers: { 'Content-Type': 'text/html; charset=utf-8' },
          });
        }
        return new Response('Offline', {
          status: 503,
          statusText: 'Service Unavailable',
        });
      }),
  );
});
