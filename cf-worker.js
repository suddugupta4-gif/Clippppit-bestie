/**
 * ClipCraft Studio — Cloudflare Workers Edge Entry Point
 *
 * Serves static Vite assets from `./dist` via `env.ASSETS` AND provides a
 * zero-API-key same-origin streaming proxy for Hugging Face Whisper ONNX models
 * (`/hf/*`) and ONNX Runtime WebAssembly (`/ort-cdn/*`) so creators on networks
 * or ISPs that block `huggingface.co` (e.g., Jio/Airtel in India) can run local
 * AI transcription without any VPN or browser extension.
 */

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
  'Access-Control-Allow-Headers': 'Range, Content-Type, If-None-Match, If-Modified-Since',
  'Access-Control-Expose-Headers':
    'Content-Length, Content-Range, Accept-Ranges, Content-Type, ETag, X-Repo-Commit, X-Linked-Size, X-Linked-ETag, X-ClipCraft-Proxy',
  'X-ClipCraft-Proxy': '1',
};

function buildProxiedHeaders(upstreamHeaders, defaultCacheControl) {
  const headers = new Headers();
  const passthrough = [
    'content-type',
    'content-length',
    'content-range',
    'accept-ranges',
    'etag',
    'last-modified',
    'x-repo-commit',
    'x-linked-size',
    'x-linked-etag',
  ];
  for (const name of passthrough) {
    const val = upstreamHeaders.get(name);
    if (val) headers.set(name, val);
  }
  headers.set('Cache-Control', upstreamHeaders.get('cache-control') || defaultCacheControl);
  for (const [k, v] of Object.entries(CORS_HEADERS)) {
    headers.set(k, v);
  }
  return headers;
}

function isSafeRelativePath(path) {
  if (!path || !path.startsWith('/')) return false;
  if (path.includes('..') || path.includes('\\') || path.startsWith('//')) return false;
  return true;
}

async function handleHfProxy(request, url) {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response('Method Not Allowed', { status: 405, headers: CORS_HEADERS });
  }

  const hfPath = url.pathname.slice('/hf'.length);
  // Only allow public Hugging Face model/resolve/API paths (no arbitrary external URLs)
  if (!isSafeRelativePath(hfPath)) {
    return new Response('Invalid model path', { status: 400, headers: CORS_HEADERS });
  }

  const upstreamUrl = `https://huggingface.co${hfPath}${url.search}`;
  const fwdHeaders = new Headers();
  const range = request.headers.get('range');
  if (range) fwdHeaders.set('Range', range);
  const ifNoneMatch = request.headers.get('if-none-match');
  if (ifNoneMatch) fwdHeaders.set('If-None-Match', ifNoneMatch);
  fwdHeaders.set('Accept', request.headers.get('accept') || '*/*');

  const upstream = await fetch(upstreamUrl, {
    method: request.method,
    headers: fwdHeaders,
    redirect: 'follow',
  });

  const respHeaders = buildProxiedHeaders(upstream.headers, 'public, max-age=86400');
  const nullBody = request.method === 'HEAD' || upstream.status === 204 || upstream.status === 304;
  return new Response(nullBody ? null : upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: respHeaders,
  });
}

async function handleOrtCdnProxy(request, url) {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response('Method Not Allowed', { status: 405, headers: CORS_HEADERS });
  }

  const ortPath = url.pathname.slice('/ort-cdn/'.length);
  if (!/^onnxruntime-web@[A-Za-z0-9._-]+\/dist\/ort-wasm[^?#]*\.(wasm|mjs)$/i.test(ortPath)) {
    return new Response('Invalid ONNX runtime path', { status: 400, headers: CORS_HEADERS });
  }

  const cdnCandidates = [
    `https://cdn.jsdelivr.net/npm/${ortPath}`,
    `https://unpkg.com/${ortPath}`,
  ];

  let lastResp = null;
  for (const candidate of cdnCandidates) {
    try {
      const upstream = await fetch(candidate, {
        method: request.method,
        redirect: 'follow',
      });
      if (upstream.ok) {
        const respHeaders = buildProxiedHeaders(
          upstream.headers,
          'public, max-age=31536000, immutable',
        );
        const nullBody = request.method === 'HEAD' || upstream.status === 204 || upstream.status === 304;
        return new Response(nullBody ? null : upstream.body, {
          status: upstream.status,
          statusText: upstream.statusText,
          headers: respHeaders,
        });
      }
      lastResp = upstream;
    } catch {
      // Try next CDN candidate
    }
  }

  return new Response('Failed to fetch ONNX runtime asset', {
    status: lastResp?.status || 502,
    headers: CORS_HEADERS,
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname.startsWith('/hf/')) {
      return handleHfProxy(request, url);
    }

    if (url.pathname.startsWith('/ort-cdn/')) {
      return handleOrtCdnProxy(request, url);
    }

    return env.ASSETS.fetch(request);
  },
};
