import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { shouldServiceWorkerHandleRequest } from './pwaSwRules';

const ORIGIN = 'https://clipcraft.workers.dev';

test('Service Worker guard strictly skips POST, /api/, blob:, data:, cross-origin, and Range requests', () => {
  // POST /api/transcribe must NEVER be intercepted
  assert.equal(
    shouldServiceWorkerHandleRequest({
      method: 'POST',
      url: `${ORIGIN}/api/transcribe`,
      selfOrigin: ORIGIN,
    }),
    false,
  );

  // Any /api/* GET must NEVER be intercepted
  assert.equal(
    shouldServiceWorkerHandleRequest({
      method: 'GET',
      url: `${ORIGIN}/api/health`,
      selfOrigin: ORIGIN,
    }),
    false,
  );

  // Video blob: and data: URLs must NEVER be intercepted
  assert.equal(
    shouldServiceWorkerHandleRequest({
      method: 'GET',
      url: `blob:${ORIGIN}/1234-5678`,
      selfOrigin: ORIGIN,
    }),
    false,
  );
  assert.equal(
    shouldServiceWorkerHandleRequest({
      method: 'GET',
      url: 'data:video/mp4;base64,AAAA',
      selfOrigin: ORIGIN,
    }),
    false,
  );

  // Cross-origin CDN requests (Hugging Face, jsDelivr, Google Fonts) must NEVER be intercepted
  assert.equal(
    shouldServiceWorkerHandleRequest({
      method: 'GET',
      url: 'https://huggingface.co/onnx-community/whisper-base/resolve/main/config.json',
      selfOrigin: ORIGIN,
    }),
    false,
  );

  // Same-origin /hf/* and /ort-cdn/* proxies and video Range requests must NEVER be intercepted
  assert.equal(
    shouldServiceWorkerHandleRequest({
      method: 'GET',
      url: `${ORIGIN}/hf/Xenova/whisper-small/resolve/main/model.onnx`,
      selfOrigin: ORIGIN,
    }),
    false,
  );
  assert.equal(
    shouldServiceWorkerHandleRequest({
      method: 'GET',
      url: `${ORIGIN}/assets/demo.mp4`,
      selfOrigin: ORIGIN,
      hasRangeHeader: true,
    }),
    false,
  );

  // Same-origin navigation and static PWA shell files ARE handled Network-First
  assert.equal(
    shouldServiceWorkerHandleRequest({
      method: 'GET',
      url: `${ORIGIN}/`,
      selfOrigin: ORIGIN,
    }),
    true,
  );
  assert.equal(
    shouldServiceWorkerHandleRequest({
      method: 'GET',
      url: `${ORIGIN}/manifest.webmanifest`,
      selfOrigin: ORIGIN,
    }),
    true,
  );
  assert.equal(
    shouldServiceWorkerHandleRequest({
      method: 'GET',
      url: `${ORIGIN}/icons/icon-192.png`,
      selfOrigin: ORIGIN,
    }),
    true,
  );
});

test('public/manifest.webmanifest and public/sw.js exist and satisfy PWABuilder specs', () => {
  const manifestPath = path.resolve(process.cwd(), 'public/manifest.webmanifest');
  const swPath = path.resolve(process.cwd(), 'public/sw.js');
  const icon192Path = path.resolve(process.cwd(), 'public/icons/icon-192.png');
  const icon512Path = path.resolve(process.cwd(), 'public/icons/icon-512.png');

  assert.ok(fs.existsSync(manifestPath));
  assert.ok(fs.existsSync(swPath));
  assert.ok(fs.existsSync(icon192Path));
  assert.ok(fs.existsSync(icon512Path));

  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
    id?: string;
    name: string;
    short_name: string;
    start_url: string;
    scope: string;
    display: string;
    background_color: string;
    theme_color: string;
    categories: string[];
    icons: Array<{ src: string; sizes: string; type: string; purpose: string }>;
  };

  assert.equal(manifest.id, '/');
  assert.equal(manifest.name, 'ClipCraft Studio — AI Reel Editor');
  assert.equal(manifest.short_name, 'ClipCraft AI');
  assert.ok(manifest.short_name.length <= 12);
  assert.equal(manifest.start_url, '/');
  assert.equal(manifest.scope, '/');
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.background_color, '#09090B');
  assert.equal(manifest.theme_color, '#09090B');
  assert.deepEqual(manifest.categories, ['video', 'photo', 'entertainment']);

  const purposes = manifest.icons.map((i) => `${i.sizes}:${i.purpose}`);
  assert.ok(purposes.includes('192x192:any'));
  assert.ok(purposes.includes('512x512:any'));
  assert.ok(purposes.includes('192x192:maskable'));
  assert.ok(purposes.includes('512x512:maskable'));

  const swCode = fs.readFileSync(swPath, 'utf8');
  assert.ok(swCode.includes("request.method !== 'GET'"));
  assert.ok(swCode.includes("url.pathname.includes('/api/')"));
  assert.ok(swCode.includes("url.origin !== self.location.origin"));
});
