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
      url: `${ORIGIN}/videos/bg-desktop.mp4`,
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

test('public/manifest.webmanifest, public/sw.js, and silent background videos exist and satisfy specs', () => {
  const manifestPath = path.resolve(process.cwd(), 'public/manifest.webmanifest');
  const swPath = path.resolve(process.cwd(), 'public/sw.js');
  const icon192Path = path.resolve(process.cwd(), 'public/icons/icon-192.png');
  const icon512Path = path.resolve(process.cwd(), 'public/icons/icon-512.png');
  const mobileShotPath = path.resolve(process.cwd(), 'public/screenshots/mobile-preview.png');
  const desktopShotPath = path.resolve(process.cwd(), 'public/screenshots/desktop-preview.png');
  const mobileBgPath = path.resolve(process.cwd(), 'public/videos/bg-mobile.mp4');
  const desktopBgPath = path.resolve(process.cwd(), 'public/videos/bg-desktop.mp4');

  assert.ok(fs.existsSync(manifestPath));
  assert.ok(fs.existsSync(swPath));
  assert.ok(fs.existsSync(icon192Path));
  assert.ok(fs.existsSync(icon512Path));
  assert.ok(fs.existsSync(mobileShotPath));
  assert.ok(fs.existsSync(desktopShotPath));
  assert.ok(fs.existsSync(mobileBgPath));
  assert.ok(fs.existsSync(desktopBgPath));

  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
    id?: string;
    name: string;
    short_name: string;
    lang: string;
    dir: string;
    start_url: string;
    scope: string;
    display: string;
    display_override: string[];
    orientation: string;
    background_color: string;
    theme_color: string;
    prefer_related_applications: boolean;
    launch_handler: { client_mode: string };
    categories: string[];
    icons: Array<{ src: string; sizes: string; type: string; purpose: string }>;
    shortcuts: Array<{ name: string; short_name: string; url: string }>;
    file_handlers: Array<{ action: string; accept: Record<string, string[]> }>;
    screenshots: Array<{ src: string; sizes: string; form_factor: string }>;
  };

  assert.equal(manifest.id, '/');
  assert.equal(manifest.name, 'ClipCraft Studio — AI Reel Editor');
  assert.equal(manifest.short_name, 'ClipCraft AI');
  assert.ok(manifest.short_name.length <= 12);
  assert.equal(manifest.lang, 'en');
  assert.equal(manifest.dir, 'ltr');
  assert.equal(manifest.start_url, '/');
  assert.equal(manifest.scope, '/');
  assert.equal(manifest.display, 'standalone');
  assert.deepEqual(manifest.display_override, ['standalone', 'minimal-ui']);
  assert.equal(manifest.orientation, 'portrait');
  assert.equal(manifest.background_color, '#09090B');
  assert.equal(manifest.theme_color, '#09090B');
  assert.equal(manifest.prefer_related_applications, false);
  assert.equal(manifest.launch_handler.client_mode, 'focus-existing');
  assert.deepEqual(manifest.categories, ['video', 'photo', 'entertainment']);
  assert.equal(manifest.shortcuts.length, 1);
  assert.equal(manifest.shortcuts[0].name, 'New Reel Clip');
  assert.deepEqual(manifest.file_handlers[0].accept['video/mp4'], ['.mp4']);
  assert.equal(manifest.screenshots.length, 2);
  assert.equal(manifest.screenshots[0].form_factor, 'narrow');
  assert.equal(manifest.screenshots[0].sizes, '540x960');
  assert.equal(manifest.screenshots[1].form_factor, 'wide');
  assert.equal(manifest.screenshots[1].sizes, '1280x720');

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
