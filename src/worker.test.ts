import test from 'node:test';
import assert from 'node:assert/strict';
import worker, {
  applyIndexedProofreadToNovaSegments,
  arrayBufferToBase64Chunked,
  buildContextPrompt,
  extractJsonIndexedTokens,
  extractJsonSegments,
  extractNovaSegments,
  parseVttSegments,
  parseWhisperSegments,
  selectDominantSpeakerWords,
} from './worker';

test('arrayBufferToBase64Chunked encodes >64KB WAV buffers without call-stack overflow', () => {
  const bytes = new Uint8Array(96_000);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = i & 0xff;
  }
  const b64 = arrayBufferToBase64Chunked(bytes.buffer);
  const roundTrip = Buffer.from(b64, 'base64');
  assert.equal(roundTrip.length, bytes.length);
  assert.equal(roundTrip[0], 0);
  assert.equal(roundTrip[255], 255);
  assert.equal(roundTrip[95_999], bytes[95_999]);
});

test('parseWhisperSegments filters non-speech tags and falls back to VTT cleanly', () => {
  const segs = parseWhisperSegments(
    {
      segments: [
        { id: 0, start: 0.0, end: 0.5, text: ' [Music] ', avg_logprob: -0.9 },
        { id: 1, start: 0.6, end: 2.4, text: 'भाई ये क्या क्लच मारा', avg_logprob: -0.35 },
        { id: 2, start: 2.5, end: 3.1, text: '(Music) ♪ [BLANK_AUDIO]', avg_logprob: -1.1 },
      ],
    },
    10.0,
  );
  assert.equal(segs.length, 1);
  assert.equal(segs[0].text, 'भाई ये क्या क्लच मारा');
  assert.equal(segs[0].avgLogProb, -0.35);

  const vttSegs = parseVttSegments(
    'WEBVTT\n\n00:00.500 --> 00:02.100\nBhai dekho\n\n00:02.200 --> 00:03.000\n[Music]\n',
  );
  assert.equal(vttSegs.length, 1);
  assert.equal(vttSegs[0].start, 0.5);
  assert.equal(vttSegs[0].end, 2.1);
  assert.equal(vttSegs[0].text, 'Bhai dekho');
});

test('extractJsonSegments strips markdown fences safely and handles invalid JSON gracefully', () => {
  const fenced = 'Here you go:\n```json\n{"segments":[{"id":0,"text":"Bhai OP clutch!"},{"id":1,"text":""}]}\n```';
  const parsed = extractJsonSegments(fenced);
  assert.deepEqual(parsed, [
    { id: 0, text: 'Bhai OP clutch!' },
    { id: 1, text: '' },
  ]);
  assert.equal(extractJsonSegments('not valid json at all'), null);
});

test('selectDominantSpeakerWords & extractNovaSegments prioritize main streamer voice when diarized', () => {
  const words = [
    { word: 'Bhai', start: 0.2, end: 0.6, speaker: 0, confidence: 0.94 },
    { word: 'clutch', start: 0.65, end: 1.1, speaker: 0, confidence: 0.91 },
    { word: 'dekho', start: 1.15, end: 1.6, speaker: 0, confidence: 0.89 },
    { word: 'background', start: 1.8, end: 2.0, speaker: 1, confidence: 0.52 },
  ];
  const dominantOnly = selectDominantSpeakerWords(words, true);
  assert.deepEqual(
    dominantOnly.map((w) => w.word),
    ['Bhai', 'clutch', 'dekho'],
  );

  const keepAll = selectDominantSpeakerWords(words, false);
  assert.equal(keepAll.length, 4);

  const novaSegs = extractNovaSegments(
    {
      results: {
        channels: [
          {
            alternatives: [
              {
                words,
              },
            ],
          },
        ],
      },
    },
    true,
    5.0,
  );
  assert.equal(novaSegs.length, 1);
  assert.equal(novaSegs[0].text, 'Bhai clutch dekho');
  assert.equal(novaSegs[0].words?.length, 3);
});

test('buildContextPrompt includes language context and customTerms', () => {
  const prompt = buildContextPrompt('hinglish', 'Scout, BGMI, Mortal');
  assert.ok(prompt.includes('Hinglish'));
  assert.ok(prompt.includes('Scout, BGMI, Mortal'));
});

test('POST /api/transcribe runs Whisper Turbo + Gemma 3 Hinglish proofreader and returns 429 on quota exceeded', async () => {
  const wavBlob = new Blob([new Uint8Array(128)], { type: 'audio/wav' });
  const form = new FormData();
  form.append('audio', wavBlob, 'clip.wav');
  form.append('languageMode', 'hinglish');
  form.append('engine', 'whisper-turbo');
  form.append('customTerms', 'BGMI, headshot');
  form.append('cutDuration', '6.0');

  const req = new Request('https://clipcraft.workers.dev/api/transcribe', {
    method: 'POST',
    body: form,
  });

  const calledModels: string[] = [];
  const res = await worker.fetch(req, {
    AI: {
      run: async (model: string) => {
        calledModels.push(model);
        if (model === '@cf/openai/whisper-large-v3-turbo') {
          return {
            segments: [
              { id: 0, start: 0.4, end: 2.6, text: 'भाई ये हेड शॉट देखा', avg_logprob: -0.4 },
            ],
          };
        }
        return {
          response: '```json\n{"segments":[{"id":0,"text":"Bhai yeh headshot dekha!"}]}\n```',
        };
      },
    },
  });

  assert.equal(res.status, 200);
  const data = (await res.json()) as {
    ok: boolean;
    segments: Array<{ id: number; text: string }>;
    proofreaderModel: string;
  };
  assert.equal(data.ok, true);
  assert.equal(data.proofreaderModel, '@cf/google/gemma-3-12b-it');
  assert.equal(data.segments[0].text, 'Bhai yeh headshot dekha!');
  assert.deepEqual(calledModels, [
    '@cf/openai/whisper-large-v3-turbo',
    '@cf/google/gemma-3-12b-it',
  ]);

  // 429 quota exceeded triggers clean HTTP 429 for automatic offline fallback
  const form429 = new FormData();
  form429.append('audio', wavBlob, 'clip.wav');
  const req429 = new Request('https://clipcraft.workers.dev/api/transcribe', {
    method: 'POST',
    body: form429,
  });
  const res429 = await worker.fetch(req429, {
    AI: {
      run: async () => {
        throw new Error('429 Daily neuron quota exceeded');
      },
    },
  });
  assert.equal(res429.status, 429);

  // Missing AI binding returns 503
  const form503 = new FormData();
  form503.append('audio', wavBlob, 'clip.wav');
  const res503 = await worker.fetch(
    new Request('https://clipcraft.workers.dev/api/transcribe', {
      method: 'POST',
      body: form503,
    }),
    {},
  );
  assert.equal(res503.status, 503);
});

test('Worker serves /manifest.webmanifest, /sw.js, /icons/*, and /.well-known/* cleanly via env.ASSETS without HTML hijack', async () => {
  const mockAssets = {
    fetch: async (req: Request) => {
      const { pathname } = new URL(req.url);
      if (pathname === '/manifest.webmanifest') {
        return new Response('{"name":"ClipCraft Studio"}', {
          status: 200,
          headers: { 'Content-Type': 'application/octet-stream' },
        });
      }
      if (pathname === '/sw.js') {
        return new Response('// sw', {
          status: 200,
          headers: { 'Content-Type': 'application/javascript' },
        });
      }
      if (pathname === '/icons/icon-192.png' || pathname === '/screenshots/desktop-preview.png') {
        return new Response(new Uint8Array([137, 80, 78, 71]), {
          status: 200,
          headers: { 'Content-Type': 'image/png' },
        });
      }
      if (pathname === '/videos/bg-desktop.mp4') {
        return new Response(new Uint8Array([0, 0, 0, 24]), {
          status: 206,
          headers: {
            'Content-Type': 'video/mp4',
            'Accept-Ranges': 'bytes',
          },
        });
      }
      if (pathname === '/.well-known/assetlinks.json') {
        return new Response('[{"relation":["delegate_permission/common.handle_all_urls"]}]', {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      // Simulate Cloudflare SPA fallback returning index.html for unknown paths
      return new Response('<!doctype html><html></html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      });
    },
  };

  const manifestRes = await worker.fetch(
    new Request('https://clipcraft.workers.dev/manifest.webmanifest'),
    { ASSETS: mockAssets },
  );
  assert.equal(manifestRes.status, 200);
  assert.ok(manifestRes.headers.get('content-type')?.includes('application/manifest+json'));

  const swRes = await worker.fetch(
    new Request('https://clipcraft.workers.dev/sw.js'),
    { ASSETS: mockAssets },
  );
  assert.equal(swRes.status, 200);
  assert.ok(swRes.headers.get('content-type')?.includes('application/javascript'));
  assert.ok(swRes.headers.get('cache-control')?.includes('no-cache'));

  const iconRes = await worker.fetch(
    new Request('https://clipcraft.workers.dev/icons/icon-192.png'),
    { ASSETS: mockAssets },
  );
  assert.equal(iconRes.status, 200);
  assert.equal(iconRes.headers.get('content-type'), 'image/png');

  const screenshotRes = await worker.fetch(
    new Request('https://clipcraft.workers.dev/screenshots/desktop-preview.png'),
    { ASSETS: mockAssets },
  );
  assert.equal(screenshotRes.status, 200);
  assert.equal(screenshotRes.headers.get('content-type'), 'image/png');

  const videoRes = await worker.fetch(
    new Request('https://clipcraft.workers.dev/videos/bg-desktop.mp4'),
    { ASSETS: mockAssets },
  );
  assert.equal(videoRes.status, 206);
  assert.equal(videoRes.headers.get('content-type'), 'video/mp4');
  assert.equal(videoRes.headers.get('accept-ranges'), 'bytes');

  const wellKnownRes = await worker.fetch(
    new Request('https://clipcraft.workers.dev/.well-known/assetlinks.json'),
    {},
  );
  assert.equal(wellKnownRes.status, 200);
  assert.equal(wellKnownRes.headers.get('content-type'), 'application/json; charset=utf-8');
  assert.equal(wellKnownRes.headers.get('cache-control'), 'public, max-age=300');
  assert.equal(wellKnownRes.headers.get('access-control-allow-origin'), '*');
  const assetLinks = (await wellKnownRes.json()) as Array<{
    relation: string[];
    target: { namespace: string; package_name: string; sha256_cert_fingerprints: string[] };
  }>;
  assert.deepEqual(assetLinks, [
    {
      relation: ['delegate_permission/common.handle_all_urls'],
      target: {
        namespace: 'android_app',
        package_name: 'dev.workers.sujaljod333.clippppit_bestie.twa',
        sha256_cert_fingerprints: [
          'CB:8D:D3:EB:AB:B4:27:D1:CD:DF:6D:75:30:F6:1B:99:48:90:A5:EC:FE:4D:A5:D4:10:68:68:EF:6A:2D:51:B4',
        ],
      },
    },
  ]);

  // Missing asset in /.well-known/ should NOT fall back to index.html
  const missingWellKnown = await worker.fetch(
    new Request('https://clipcraft.workers.dev/.well-known/unknown.json'),
    { ASSETS: mockAssets },
  );
  assert.equal(missingWellKnown.status, 404);
});

test('applyIndexedProofreadToNovaSegments locks exact word timestamps across spelling fixes, 1->2 splits, and missing indices', () => {
  const segs = [
    {
      id: 0,
      start: 0.5,
      end: 2.1,
      text: 'bye bhailog clutch',
      words: [
        { word: 'bye', start: 0.5, end: 0.85, confidence: 0.72 },
        { word: 'bhailog', start: 0.9, end: 1.5, confidence: 0.88 },
        { word: 'clutch', start: 1.55, end: 2.1, confidence: 0.96 },
      ],
    },
  ];

  const rawJson = '```json\n{"tokens":[{"i":0,"w":"Bhai"},{"i":1,"w":"bhai log"}]}\n```';
  const parsedTokens = extractJsonIndexedTokens(rawJson);
  assert.ok(parsedTokens);

  const locked = applyIndexedProofreadToNovaSegments(segs, parsedTokens);
  assert.equal(locked.length, 1);
  assert.equal(locked[0].text, 'Bhai bhai log clutch');
  assert.equal(locked[0].words?.length, 4);

  // Word 0 kept exact untouched [0.5, 0.85]
  assert.equal(locked[0].words?.[0].word, 'Bhai');
  assert.equal(locked[0].words?.[0].start, 0.5);
  assert.equal(locked[0].words?.[0].end, 0.85);

  // Word 1 ("bhailog") split ONLY within [0.9, 1.5]
  assert.equal(locked[0].words?.[1].word, 'bhai');
  assert.equal(locked[0].words?.[1].start, 0.9);
  assert.equal(locked[0].words?.[2].word, 'log');
  assert.equal(locked[0].words?.[2].end, 1.5);
  assert.ok((locked[0].words?.[1].end ?? 0) <= (locked[0].words?.[2].start ?? 0) + 0.001);

  // Missing index 2 ("clutch") kept untouched original word + exact timestamps
  assert.equal(locked[0].words?.[3].word, 'clutch');
  assert.equal(locked[0].words?.[3].start, 1.55);
  assert.equal(locked[0].words?.[3].end, 2.1);
});

test('POST /api/transcribe defaults to Nova-3 (language hi/en) with index-locked Gemma 3 and auto-falls back to Whisper Turbo (vad_filter false)', async () => {
  const wavBlob = new Blob([new Uint8Array(128)], { type: 'audio/wav' });
  const form = new FormData();
  form.append('audio', wavBlob, 'clip.wav');
  form.append('languageMode', 'hinglish');
  form.append('cutDuration', '5.0');

  let novaInput: Record<string, unknown> | null = null;
  const res = await worker.fetch(
    new Request('https://clipcraft.workers.dev/api/transcribe', {
      method: 'POST',
      body: form,
    }),
    {
      AI: {
        run: async (model: string, input: Record<string, unknown>) => {
          if (model === '@cf/deepgram/nova-3') {
            novaInput = input;
            return {
              results: {
                channels: [
                  {
                    alternatives: [
                      {
                        words: [
                          { word: 'bye', start: 0.3, end: 0.65, speaker: 0, confidence: 0.8 },
                          { word: 'clutch', start: 0.7, end: 1.15, speaker: 0, confidence: 0.95 },
                        ],
                      },
                    ],
                  },
                ],
              },
            };
          }
          return {
            response: '{"tokens":[{"i":0,"w":"Bhai"},{"i":1,"w":"clutch!"}]}',
          };
        },
      },
    },
  );

  assert.equal(res.status, 200);
  const data = (await res.json()) as {
    ok: boolean;
    engine: string;
    segments: Array<{ text: string; words?: Array<{ word: string; start: number; end: number }> }>;
  };
  assert.equal(data.engine, 'nova-3');
  assert.equal(novaInput?.['language'], 'hi');
  assert.equal(data.segments[0].text, 'Bhai clutch!');
  assert.equal(data.segments[0].words?.[0].start, 0.3);
  assert.equal(data.segments[0].words?.[1].end, 1.15);

  // Seamless fallback to Whisper Turbo when Nova-3 fails with 429
  const formFallback = new FormData();
  formFallback.append('audio', wavBlob, 'clip.wav');
  formFallback.append('languageMode', 'hinglish');
  let whisperInput: Record<string, unknown> | null = null;

  const fallbackRes = await worker.fetch(
    new Request('https://clipcraft.workers.dev/api/transcribe', {
      method: 'POST',
      body: formFallback,
    }),
    {
      AI: {
        run: async (model: string, input: Record<string, unknown>) => {
          if (model === '@cf/deepgram/nova-3') {
            throw new Error('429 Nova-3 rate limit');
          }
          if (model === '@cf/openai/whisper-large-v3-turbo') {
            whisperInput = input;
            return {
              segments: [{ id: 0, start: 0.2, end: 1.5, text: 'भाई ओपी' }],
            };
          }
          return {
            response: '{"segments":[{"id":0,"text":"Bhai OP!"}]}',
          };
        },
      },
    },
  );

  assert.equal(fallbackRes.status, 200);
  const fbData = (await fallbackRes.json()) as {
    ok: boolean;
    engine: string;
    fallbackFrom?: string;
    segments: Array<{ text: string }>;
  };
  assert.equal(fbData.engine, 'whisper-turbo');
  assert.equal(fbData.fallbackFrom, 'nova-3');
  assert.equal(whisperInput?.['vad_filter'], false);
  assert.equal(fbData.segments[0].text, 'Bhai OP!');
});


