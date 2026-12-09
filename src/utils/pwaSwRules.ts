export interface SwFilterInput {
  method: string;
  url: string;
  selfOrigin: string;
  hasRangeHeader?: boolean;
}

/**
 * Pure mirror of `public/sw.js` request guard so unit tests can assert that
 * `/api/transcribe`, `/hf/*`, `/ort-cdn/*`, `blob:`, `data:`, cross-origin URLs,
 * non-GET methods, and Range requests are never intercepted.
 */
export function shouldServiceWorkerHandleRequest(input: SwFilterInput): boolean {
  if (input.method.toUpperCase() !== 'GET') {
    return false;
  }

  let parsed: URL;
  try {
    parsed = new URL(input.url);
  } catch {
    return false;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return false;
  }

  if (parsed.origin !== input.selfOrigin) {
    return false;
  }

  if (
    parsed.pathname.includes('/api/') ||
    parsed.pathname.startsWith('/hf/') ||
    parsed.pathname.startsWith('/ort-cdn/') ||
    parsed.pathname.startsWith('/videos/') ||
    parsed.pathname === '/sw.js' ||
    Boolean(input.hasRangeHeader)
  ) {
    return false;
  }

  return true;
}
