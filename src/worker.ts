/**
 * ClipCraft Studio — Cloudflare Workers Entry Point
 *
 * Serves static Vite assets via `env.ASSETS`, implements the zero-API-key
 * 2-stage Cloudflare Workers AI pipeline on `POST /api/transcribe` (Stage 1:
 * Whisper Turbo / Deepgram Nova-3, Stage 2: Gemma 3 12B / Llama 3.3 70B
 * Hinglish proofreader & romanizer), and retains same-origin `/hf/*` and
 * `/ort-cdn/*` proxies for offline local browser AI fallback.
 */

export type WorkerLanguageMode = 'hinglish' | 'english' | 'hindi';
export type WorkerEngine = 'whisper-turbo' | 'nova-3';

export interface CfAiBinding {
  run: (model: string, input: Record<string, unknown>) => Promise<unknown>;
}

export interface CfAssetsBinding {
  fetch: (request: Request) => Promise<Response>;
}

export interface WorkerEnv {
  AI?: CfAiBinding;
  ASSETS?: CfAssetsBinding;
}

export interface NovaWordItem {
  word: string;
  start: number;
  end: number;
  confidence?: number;
  speaker?: number | string;
}

export interface Stage1Segment {
  id: number;
  start: number;
  end: number;
  text: string;
  avgLogProb?: number;
  words?: NovaWordItem[];
}

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Range, Content-Type, If-None-Match, If-Modified-Since',
  'Access-Control-Expose-Headers':
    'Content-Length, Content-Range, Accept-Ranges, Content-Type, ETag, X-Repo-Commit, X-Linked-Size, X-Linked-ETag, X-ClipCraft-Proxy',
  'X-ClipCraft-Proxy': '1',
};

const NON_SPEECH_INLINE_RE =
  /\[BLANK_AUDIO\]|\[Music\]|\(Music\)|[\[(]\s*(music|applause|laughter|silence|cheering|singing|instrumental)\s*[\])]|[♪♫♬♩]/gi;

export function cleanNonSpeechText(text: string): string {
  return text.replace(NON_SPEECH_INLINE_RE, ' ').replace(/\s+/g, ' ').trim();
}

export function arrayBufferToBase64Chunked(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000; // 32KB safe chunks avoid call-stack overflow on 60s WAVs
  const chunks: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(bytes.length, i + chunkSize));
    let bin = '';
    for (let j = 0; j < slice.length; j++) {
      bin += String.fromCharCode(slice[j]);
    }
    chunks.push(bin);
  }
  return btoa(chunks.join(''));
}

export function buildContextPrompt(
  languageMode: WorkerLanguageMode,
  customTerms?: string,
): string {
  const base =
    languageMode === 'english'
      ? 'Clean high-energy creator reel commentary, gaming callouts, crisp English spelling.'
      : languageMode === 'hindi'
        ? 'हिन्दी क्रिएटर रील, गेमिंग क्लच, BGMI, headshot, OP, clutch, मज़ेदार कमेंट्री.'
        : 'Hinglish gaming and creator reel commentary: Bhai, yaar, kya clutch mara, headshot, OP, BGMI, piche dekho, bhai sahab, full hype.';
  const cleanedTerms = (customTerms || '').trim();
  return cleanedTerms ? `${base} Key terms: ${cleanedTerms}.` : base;
}

function parseVttTimestamp(ts: string): number {
  const cleaned = ts.trim().replace(',', '.');
  const parts = cleaned.split(':').map((p) => Number(p));
  if (parts.some((n) => !Number.isFinite(n))) return 0;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return parts[0] ?? 0;
}

export function parseVttSegments(vtt: string): Stage1Segment[] {
  if (!vtt || typeof vtt !== 'string') return [];
  const blocks = vtt.replace(/\r/g, '').split(/\n\s*\n/);
  const out: Stage1Segment[] = [];
  for (const block of blocks) {
    const lines = block
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    const timeIdx = lines.findIndex((l) => l.includes('-->'));
    if (timeIdx === -1) continue;
    const [rawStart, rawEnd] = lines[timeIdx].split('-->');
    const start = parseVttTimestamp(rawStart || '0');
    const end = parseVttTimestamp((rawEnd || '0').trim().split(/\s+/)[0] || '0');
    const rawText = lines.slice(timeIdx + 1).join(' ');
    const text = cleanNonSpeechText(rawText);
    if (!text) continue;
    out.push({
      id: out.length,
      start: Math.max(0, start),
      end: Math.max(start + 0.1, end),
      text,
    });
  }
  return out;
}

export function parseWhisperSegments(
  res: unknown,
  cutDuration: number,
): Stage1Segment[] {
  const safeDur = Math.max(0.2, Number.isFinite(cutDuration) ? cutDuration : 12);
  if (!res || typeof res !== 'object') return [];
  const obj = res as {
    segments?: Array<{
      id?: number;
      start?: number;
      end?: number;
      text?: string;
      avg_logprob?: number;
      avgLogProb?: number;
    }>;
    vtt?: string;
    text?: string;
  };

  if (Array.isArray(obj.segments) && obj.segments.length > 0) {
    const parsed: Stage1Segment[] = [];
    for (const seg of obj.segments) {
      const text = cleanNonSpeechText(String(seg?.text ?? ''));
      if (!text) continue;
      const start = Number.isFinite(seg?.start) ? Math.max(0, Number(seg.start)) : 0;
      const rawEnd = Number.isFinite(seg?.end) ? Number(seg.end) : Math.min(safeDur, start + 2.5);
      const end = Math.min(safeDur, Math.max(start + 0.12, rawEnd));
      const avgLogProb =
        typeof seg?.avg_logprob === 'number'
          ? seg.avg_logprob
          : typeof seg?.avgLogProb === 'number'
            ? seg.avgLogProb
            : undefined;
      parsed.push({
        id: parsed.length,
        start: Number(start.toFixed(3)),
        end: Number(end.toFixed(3)),
        text,
        ...(avgLogProb !== undefined ? { avgLogProb } : {}),
      });
    }
    if (parsed.length > 0) return parsed;
  }

  if (typeof obj.vtt === 'string' && obj.vtt.trim()) {
    const vttSegs = parseVttSegments(obj.vtt);
    if (vttSegs.length > 0) return vttSegs;
  }

  const fallbackText = cleanNonSpeechText(String(obj.text ?? ''));
  if (!fallbackText) return [];
  return [
    {
      id: 0,
      start: 0,
      end: Number(safeDur.toFixed(3)),
      text: fallbackText,
    },
  ];
}

export function selectDominantSpeakerWords(
  words: NovaWordItem[],
  focusMainSpeaker: boolean,
): NovaWordItem[] {
  if (!focusMainSpeaker || words.length <= 1) return words;
  const stats = new Map<string, { totalDur: number; count: number }>();
  for (const w of words) {
    if (w.speaker === undefined || w.speaker === null || w.speaker === '') continue;
    const key = String(w.speaker);
    const cur = stats.get(key) ?? { totalDur: 0, count: 0 };
    cur.totalDur += Math.max(0.05, w.end - w.start);
    cur.count += 1;
    stats.set(key, cur);
  }
  if (stats.size <= 1) return words;

  let dominantKey = '';
  let bestScore = -1;
  for (const [key, st] of stats.entries()) {
    const score = st.totalDur + st.count * 0.15;
    if (score > bestScore) {
      bestScore = score;
      dominantKey = key;
    }
  }
  if (!dominantKey) return words;

  const filtered = words.filter(
    (w) => w.speaker === undefined || w.speaker === null || String(w.speaker) === dominantKey,
  );
  return filtered.length > 0 ? filtered : words;
}

export function extractNovaSegments(
  res: unknown,
  focusMainSpeaker: boolean,
  cutDuration: number,
): Stage1Segment[] {
  if (!res || typeof res !== 'object') return [];
  const obj = res as {
    results?: {
      channels?: Array<{
        alternatives?: Array<{
          transcript?: string;
          words?: Array<{
            word?: string;
            punctuated_word?: string;
            start?: number;
            end?: number;
            confidence?: number;
            speaker?: number | string;
          }>;
        }>;
      }>;
    };
    words?: Array<{
      word?: string;
      punctuated_word?: string;
      start?: number;
      end?: number;
      confidence?: number;
      speaker?: number | string;
    }>;
    text?: string;
  };

  const alt = obj.results?.channels?.[0]?.alternatives?.[0];
  const rawWords = Array.isArray(alt?.words)
    ? alt.words
    : Array.isArray(obj.words)
      ? obj.words
      : [];

  const normalizedWords: NovaWordItem[] = [];
  for (const rw of rawWords) {
    const wordText = cleanNonSpeechText(String(rw?.punctuated_word ?? rw?.word ?? ''));
    if (!wordText) continue;
    const start = Number.isFinite(rw?.start) ? Math.max(0, Number(rw.start)) : 0;
    const end = Number.isFinite(rw?.end)
      ? Math.max(start + 0.04, Number(rw.end))
      : start + 0.25;
    normalizedWords.push({
      word: wordText,
      start: Number(start.toFixed(3)),
      end: Number(end.toFixed(3)),
      ...(typeof rw?.confidence === 'number' ? { confidence: rw.confidence } : {}),
      ...(rw?.speaker !== undefined ? { speaker: rw.speaker } : {}),
    });
  }

  if (normalizedWords.length === 0) {
    const fallback = cleanNonSpeechText(String(alt?.transcript ?? obj.text ?? ''));
    if (!fallback) return [];
    return [
      {
        id: 0,
        start: 0,
        end: Number(Math.max(0.2, cutDuration).toFixed(3)),
        text: fallback,
      },
    ];
  }

  const chosen = selectDominantSpeakerWords(normalizedWords, focusMainSpeaker);

  // Group into natural sentence/pause segments (~6-10 words or pause >= 0.45s or sentence punctuation)
  const segments: Stage1Segment[] = [];
  let bucket: NovaWordItem[] = [];

  for (let i = 0; i < chosen.length; i++) {
    const cur = chosen[i];
    const prev = bucket[bucket.length - 1];
    const pauseGap = prev ? cur.start - prev.end : 0;
    const prevEndsSentence = prev ? /[.!?]$/.test(prev.word) : false;

    if (
      bucket.length > 0 &&
      (pauseGap >= 0.45 || prevEndsSentence || bucket.length >= 10)
    ) {
      segments.push({
        id: segments.length,
        start: bucket[0].start,
        end: bucket[bucket.length - 1].end,
        text: bucket.map((w) => w.word).join(' '),
        words: bucket,
      });
      bucket = [];
    }
    bucket.push(cur);
  }
  if (bucket.length > 0) {
    segments.push({
      id: segments.length,
      start: bucket[0].start,
      end: bucket[bucket.length - 1].end,
      text: bucket.map((w) => w.word).join(' '),
      words: bucket,
    });
  }

  return segments;
}

export function extractJsonSegments(
  rawResponse: string,
): Array<{ id: number; text: string }> | null {
  if (!rawResponse || typeof rawResponse !== 'string') return null;
  let cleaned = rawResponse.trim();

  // Strip ```json ... ``` markdown fences if present
  const fenceMatch = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch && fenceMatch[1]) {
    cleaned = fenceMatch[1].trim();
  }

  // Locate outermost JSON object or array
  const objStart = cleaned.indexOf('{');
  const objEnd = cleaned.lastIndexOf('}');
  if (objStart !== -1 && objEnd > objStart) {
    cleaned = cleaned.slice(objStart, objEnd + 1);
  }

  try {
    const parsed = JSON.parse(cleaned) as {
      segments?: Array<{ id?: unknown; text?: unknown }>;
    };
    const list = Array.isArray(parsed)
      ? (parsed as Array<{ id?: unknown; text?: unknown }>)
      : Array.isArray(parsed?.segments)
        ? parsed.segments
        : null;
    if (!list) return null;

    return list
      .filter((item) => item && typeof item.id === 'number')
      .map((item) => ({
        id: Number(item.id),
        text: typeof item.text === 'string' ? item.text.trim() : '',
      }));
  } catch {
    return null;
  }
}

export interface IndexedProofreadToken {
  i: number;
  w: string;
}

export function extractJsonIndexedTokens(
  rawResponse: string,
): IndexedProofreadToken[] | null {
  if (!rawResponse || typeof rawResponse !== 'string') return null;
  let cleaned = rawResponse.trim();

  const fenceMatch = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch && fenceMatch[1]) {
    cleaned = fenceMatch[1].trim();
  }

  const objStart = cleaned.indexOf('{');
  const objEnd = cleaned.lastIndexOf('}');
  const arrStart = cleaned.indexOf('[');
  const arrEnd = cleaned.lastIndexOf(']');

  if (objStart !== -1 && objEnd > objStart) {
    cleaned = cleaned.slice(objStart, objEnd + 1);
  } else if (arrStart !== -1 && arrEnd > arrStart) {
    cleaned = cleaned.slice(arrStart, arrEnd + 1);
  }

  try {
    const parsed = JSON.parse(cleaned) as {
      tokens?: Array<{ i?: unknown; w?: unknown }>;
    };
    const list = Array.isArray(parsed)
      ? (parsed as Array<{ i?: unknown; w?: unknown }>)
      : Array.isArray(parsed?.tokens)
        ? parsed.tokens
        : null;
    if (!list) return null;

    return list
      .filter((item) => item && typeof item.i === 'number')
      .map((item) => ({
        i: Number(item.i),
        w: typeof item.w === 'string' ? item.w.trim() : '',
      }));
  } catch {
    return null;
  }
}

export function buildIndexedWordProofreaderPrompts(
  indexedWords: IndexedProofreadToken[],
  languageMode: WorkerLanguageMode,
  customTerms: string,
): { system: string; user: string } {
  const modeRule =
    languageMode === 'hinglish'
      ? [
          'LANGUAGE MODE: HINGLISH (Romanized Hindi + English).',
          '- Convert EVERY Devanagari Hindi word into crisp, natural viral Reel Romanized Hinglish (e.g., "भाई" -> "Bhai", "क्लच" -> "clutch").',
          '- Keep English words natural and accurate.',
          '- ZERO Devanagari Unicode characters may remain in any token.',
        ].join('\n')
      : languageMode === 'english'
        ? [
            'LANGUAGE MODE: ENGLISH.',
            '- Output crisp English spelling, natural capitalization, and punctuation.',
          ].join('\n')
        : [
            'LANGUAGE MODE: HINDI (हिन्दी + English Gaming Terms).',
            '- Output clean Devanagari Hindi for Hindi speech and keep standard English gaming/tech terms accurate.',
          ].join('\n');

  const system = [
    'You are a strict index-locked ASR word proofreader for short-form Reels.',
    modeRule,
    'STRICT INDEX-LOCKED TIMING RULES:',
    '1. You receive an indexed list of spoken word tokens: [{"i": 0, "w": "..."}, ...].',
    '2. Return an entry for EVERY index `i` in the exact same order so millisecond timestamps stay 100% locked.',
    '3. ONLY fix spelling, romanization, capitalization, punctuation, or Custom Terms in `w`. NEVER move words between different indices `i` and NEVER invent new spoken meaning.',
    '4. If a token is clearly background noise/music hallucination (e.g., "[Music]"), set `"w": ""`.',
    '5. Output ONLY valid JSON matching: { "tokens": [{ "i": number, "w": string }] }.',
  ].join('\n\n');

  const user = [
    customTerms.trim() ? `Custom Terms / Names: ${customTerms.trim()}` : '',
    `Input Indexed Words JSON:\n${JSON.stringify({ tokens: indexedWords })}`,
  ]
    .filter(Boolean)
    .join('\n\n');

  return { system, user };
}

/**
 * Strictly applies index-locked Gemma 3 proofread tokens back onto Nova-3 word objects:
 * - Every mapped single word keeps its EXACT original `[word.start, word.end]` untouched!
 * - If 1 token splits into 2+ words (e.g., `"bhailog"` -> `"bhai log"`), splits ONLY that single
 *   word's own `[word.start, word.end]` across its sub-parts without shifting any other word.
 * - If an index `i` is missing from Gemma output, keeps the original word and exact timestamps.
 */
export function applyIndexedProofreadToNovaSegments(
  segments: Stage1Segment[],
  proofTokens: IndexedProofreadToken[] | null,
): Stage1Segment[] {
  if (!segments.length) return [];
  const byIndex = new Map<number, string>();
  if (proofTokens) {
    for (const item of proofTokens) {
      if (Number.isInteger(item.i) && !byIndex.has(item.i)) {
        byIndex.set(item.i, item.w);
      }
    }
  }

  let globalIdx = 0;
  const out: Stage1Segment[] = [];

  for (const seg of segments) {
    const origWords = Array.isArray(seg.words) ? seg.words : [];
    if (origWords.length === 0) {
      out.push(seg);
      continue;
    }

    const updatedWords: NovaWordItem[] = [];
    for (const origWord of origWords) {
      const curIdx = globalIdx++;
      if (!byIndex.has(curIdx)) {
        updatedWords.push({ ...origWord });
        continue;
      }

      const cleaned = cleanNonSpeechText(byIndex.get(curIdx)!);
      if (!cleaned) {
        continue;
      }

      const parts = cleaned.split(/\s+/).filter((p) => p.length > 0);
      if (parts.length === 0) {
        continue;
      }

      if (parts.length === 1) {
        updatedWords.push({
          ...origWord,
          word: parts[0],
        });
        continue;
      }

      // Split ONLY this single word's [origWord.start, origWord.end] across the split words
      const wStart = origWord.start;
      const wEnd = Math.max(wStart + 0.04, origWord.end);
      const totalSpan = wEnd - wStart;
      const weights = parts.map((p) => Math.max(1, p.length));
      const weightSum = weights.reduce((a, b) => a + b, 0) || 1;
      let cursor = wStart;

      for (let pIdx = 0; pIdx < parts.length; pIdx++) {
        const partStart = cursor;
        const partEnd =
          pIdx === parts.length - 1
            ? wEnd
            : Number((cursor + totalSpan * (weights[pIdx] / weightSum)).toFixed(3));
        updatedWords.push({
          ...origWord,
          word: parts[pIdx],
          start: Number(partStart.toFixed(3)),
          end: Math.max(Number((partStart + 0.02).toFixed(3)), partEnd),
        });
        cursor = partEnd;
      }
    }

    if (updatedWords.length > 0) {
      out.push({
        id: out.length,
        start: updatedWords[0].start,
        end: Math.max(updatedWords[0].start + 0.04, updatedWords[updatedWords.length - 1].end),
        text: updatedWords.map((w) => w.word).join(' '),
        words: updatedWords,
      });
    }
  }

  return out;
}

function buildProofreaderPrompts(
  segments: Stage1Segment[],
  languageMode: WorkerLanguageMode,
  customTerms: string,
): { system: string; user: string } {
  const modeRule =
    languageMode === 'hinglish'
      ? [
          'LANGUAGE MODE: HINGLISH (Romanized Hindi + English).',
          '- Convert EVERY Devanagari Hindi word into crisp, natural viral Reel Romanized Hinglish (e.g., "भाई ये क्या क्लच मारा यार!" -> "Bhai yeh kya clutch mara yaar!").',
          '- Keep English words natural and accurate.',
          '- ZERO Devanagari Unicode characters may remain in any segment text.',
        ].join('\n')
      : languageMode === 'english'
        ? [
            'LANGUAGE MODE: ENGLISH.',
            '- Output crisp English spelling, natural capitalization, and punctuation.',
          ].join('\n')
        : [
            'LANGUAGE MODE: HINDI (हिन्दी + English Gaming Terms).',
            '- Output clean Devanagari Hindi for Hindi speech and keep standard English gaming/tech terms accurate.',
          ].join('\n');

  const system = [
    'You are a strict multilingual ASR caption proofreader for short-form Reels.',
    modeRule,
    'STRICT GROUNDING RULES:',
    '1. NEVER invent, add, or paraphrase spoken meaning.',
    '2. ONLY fix phonetic ASR mishearings using full clip context and Custom Terms (e.g., "bye" -> "Bhai", "peach" -> "piche", "head short" -> "headshot", "bg me" -> "BGMI", "o p" -> "OP").',
    '3. If a segment is clearly background music/noise hallucination (like "[Music]", "Thank you for watching", repeated nonsense), set its "text" to "".',
    '4. Preserve every segment id cleanly.',
    '5. Output ONLY valid JSON matching: { "segments": [{ "id": number, "text": string }] }.',
  ].join('\n\n');

  const compactSegments = segments.map((s) => ({ id: s.id, text: s.text }));
  const user = [
    customTerms.trim() ? `Custom Terms / Names: ${customTerms.trim()}` : '',
    `Input ASR Segments JSON:\n${JSON.stringify({ segments: compactSegments })}`,
  ]
    .filter(Boolean)
    .join('\n\n');

  return { system, user };
}

function isQuotaOrRateLimitError(err: unknown): boolean {
  if (!err) return false;
  const e = err as { status?: number; message?: string };
  if (e.status === 429) return true;
  const msg = String(err instanceof Error ? err.message : e.message || err);
  return /\b429\b|quota|neuron|rate.?limit|too many requests/i.test(msg);
}

function extractTextFromAiChatResponse(res: unknown): string {
  if (!res) return '';
  if (typeof res === 'string') return res;
  const obj = res as {
    response?: string;
    result?: { response?: string };
    choices?: Array<{ message?: { content?: string } }>;
  };
  if (typeof obj.response === 'string') return obj.response;
  if (typeof obj.result?.response === 'string') return obj.result.response;
  if (typeof obj.choices?.[0]?.message?.content === 'string') {
    return obj.choices[0].message.content;
  }
  return '';
}

async function runIndexedWordProofreader(
  ai: CfAiBinding,
  segments: Stage1Segment[],
  languageMode: WorkerLanguageMode,
  customTerms: string,
): Promise<{
  segments: Stage1Segment[];
  proofreaderModel: string | null;
}> {
  const flatWords: IndexedProofreadToken[] = [];
  for (const seg of segments) {
    if (Array.isArray(seg.words)) {
      for (const w of seg.words) {
        flatWords.push({ i: flatWords.length, w: w.word });
      }
    }
  }
  if (flatWords.length === 0) {
    return runStage2Proofreader(ai, segments, languageMode, customTerms);
  }

  const { system, user } = buildIndexedWordProofreaderPrompts(
    flatWords,
    languageMode,
    customTerms,
  );

  const models = [
    '@cf/google/gemma-3-12b-it',
    '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
  ];

  for (const model of models) {
    try {
      const llmRes = await ai.run(model, {
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
        temperature: 0.08,
        max_tokens: 2200,
      });
      const rawText = extractTextFromAiChatResponse(llmRes);
      const parsedTokens = extractJsonIndexedTokens(rawText);
      if (parsedTokens && parsedTokens.length > 0) {
        const merged = applyIndexedProofreadToNovaSegments(segments, parsedTokens);
        return { segments: merged, proofreaderModel: model };
      }
    } catch (err) {
      if (isQuotaOrRateLimitError(err)) {
        // Return untouched exact Nova-3 millisecond words rather than failing transcription
        return { segments, proofreaderModel: null };
      }
      // Fall through to secondary LLM or untouched Stage 1 words
    }
  }

  return { segments, proofreaderModel: null };
}

async function runStage2Proofreader(
  ai: CfAiBinding,
  segments: Stage1Segment[],
  languageMode: WorkerLanguageMode,
  customTerms: string,
): Promise<{
  segments: Stage1Segment[];
  proofreaderModel: string | null;
}> {
  if (segments.length === 0) {
    return { segments: [], proofreaderModel: null };
  }

  if (segments.some((s) => Array.isArray(s.words) && s.words.length > 0)) {
    return runIndexedWordProofreader(ai, segments, languageMode, customTerms);
  }

  const { system, user } = buildProofreaderPrompts(
    segments,
    languageMode,
    customTerms,
  );

  const models = [
    '@cf/google/gemma-3-12b-it',
    '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
  ];

  for (const model of models) {
    try {
      const llmRes = await ai.run(model, {
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
        temperature: 0.1,
        max_tokens: 1500,
      });
      const rawText = extractTextFromAiChatResponse(llmRes);
      const parsed = extractJsonSegments(rawText);
      if (parsed && parsed.length > 0) {
        const byId = new Map(parsed.map((p) => [p.id, p.text]));
        const merged = segments
          .map((seg) => {
            const proofed = byId.has(seg.id) ? byId.get(seg.id)! : seg.text;
            return {
              ...seg,
              text: cleanNonSpeechText(proofed),
            };
          })
          .filter((seg) => seg.text.length > 0);
        return { segments: merged, proofreaderModel: model };
      }
    } catch (err) {
      if (isQuotaOrRateLimitError(err)) {
        throw err;
      }
      // Fall through to secondary LLM or Stage 1 raw text
    }
  }

  return { segments, proofreaderModel: null };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...CORS_HEADERS,
    },
  });
}

async function runWhisperTurboStage1(
  ai: CfAiBinding,
  audioBuffer: ArrayBuffer,
  languageMode: WorkerLanguageMode,
  customTerms: string,
  cutDuration: number,
): Promise<Stage1Segment[]> {
  const base64Audio = arrayBufferToBase64Chunked(audioBuffer);
  const whisperRes = await ai.run('@cf/openai/whisper-large-v3-turbo', {
    audio: base64Audio,
    task: 'transcribe',
    language: languageMode === 'english' ? 'en' : 'hi',
    vad_filter: false,
    hallucination_silence_threshold: 1.5,
    beam_size: 5,
    condition_on_previous_text: false,
    no_speech_threshold: 0.6,
    compression_ratio_threshold: 2.4,
    log_prob_threshold: -1,
    initial_prompt: buildContextPrompt(languageMode, customTerms),
  });
  return parseWhisperSegments(whisperRes, cutDuration);
}

async function handleTranscribe(request: Request, env: WorkerEnv): Promise<Response> {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  if (request.method !== 'POST') {
    return jsonResponse({ error: 'Method Not Allowed' }, 405);
  }
  if (!env.AI) {
    return jsonResponse(
      {
        error: 'Cloudflare Workers AI binding (AI) is not configured.',
        code: 'AI_BINDING_MISSING',
      },
      503,
    );
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return jsonResponse({ error: 'Invalid multipart form data.' }, 400);
  }

  const audioEntry = formData.get('audio');
  if (!audioEntry || typeof audioEntry === 'string') {
    return jsonResponse({ error: 'Missing WAV audio file in FormData.' }, 400);
  }

  const rawLang = String(formData.get('languageMode') || 'hinglish');
  const languageMode: WorkerLanguageMode =
    rawLang === 'english' || rawLang === 'hindi' ? rawLang : 'hinglish';
  const rawEngine = String(formData.get('engine') || 'nova-3');
  const requestedEngine: WorkerEngine =
    rawEngine === 'whisper-turbo' ? 'whisper-turbo' : 'nova-3';
  const focusMainSpeaker = String(formData.get('focusMainSpeaker') || 'true') !== 'false';
  const customTerms = String(formData.get('customTerms') || '').slice(0, 400);
  const parsedCutDur = Number(formData.get('cutDuration') || 12);
  const cutDuration = Number.isFinite(parsedCutDur)
    ? Math.max(0.2, Math.min(65, parsedCutDur))
    : 12;

  try {
    const audioBuffer = await audioEntry.arrayBuffer();
    const audioMimeType = audioEntry.type || 'audio/wav';
    let actualEngine: WorkerEngine = requestedEngine;
    let fallbackFrom: WorkerEngine | undefined;
    let stage1Segments: Stage1Segment[] = [];

    if (requestedEngine === 'nova-3') {
      try {
        const novaStream = new Blob([audioBuffer], { type: audioMimeType }).stream();
        const novaRes = await env.AI.run('@cf/deepgram/nova-3', {
          audio: {
            body: novaStream,
            contentType: audioMimeType,
          },
          language: languageMode === 'english' ? 'en' : 'hi',
          smart_format: true,
          punctuate: true,
          diarize: true,
          filler_words: false,
          ...(customTerms.trim() ? { keyterm: customTerms.trim() } : {}),
        });
        stage1Segments = extractNovaSegments(
          novaRes,
          focusMainSpeaker,
          cutDuration,
        );
        if (stage1Segments.length === 0) {
          throw new Error('Nova-3 returned empty segments');
        }
      } catch {
        // Automatic seamless fallback to Whisper Large v3 Turbo whenever Nova-3 fails or hits 429
        actualEngine = 'whisper-turbo';
        fallbackFrom = 'nova-3';
        stage1Segments = await runWhisperTurboStage1(
          env.AI,
          audioBuffer,
          languageMode,
          customTerms,
          cutDuration,
        );
      }
    } else {
      stage1Segments = await runWhisperTurboStage1(
        env.AI,
        audioBuffer,
        languageMode,
        customTerms,
        cutDuration,
      );
    }

    const { segments: proofreadSegments, proofreaderModel } =
      await runStage2Proofreader(
        env.AI,
        stage1Segments,
        languageMode,
        customTerms,
      );

    return jsonResponse({
      ok: true,
      engine: actualEngine,
      ...(fallbackFrom ? { fallbackFrom } : {}),
      languageMode,
      proofreaderModel,
      segments: proofreadSegments,
    });
  } catch (err) {
    if (isQuotaOrRateLimitError(err)) {
      return jsonResponse(
        {
          error:
            'Daily free Cloudflare Workers AI Neurons limit reached. Switching to offline local browser AI.',
          code: 'QUOTA_EXCEEDED',
        },
        429,
      );
    }
    return jsonResponse(
      {
        error:
          err instanceof Error
            ? err.message
            : 'Cloudflare Workers AI transcription failed.',
        code: 'WORKER_AI_ERROR',
      },
      502,
    );
  }
}

function buildProxiedHeaders(
  upstreamHeaders: Headers,
  defaultCacheControl: string,
): Headers {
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
  headers.set(
    'Cache-Control',
    upstreamHeaders.get('cache-control') || defaultCacheControl,
  );
  for (const [k, v] of Object.entries(CORS_HEADERS)) {
    headers.set(k, v);
  }
  return headers;
}

function isSafeRelativePath(path: string): boolean {
  if (!path || !path.startsWith('/')) return false;
  if (path.includes('..') || path.includes('\\') || path.startsWith('//')) {
    return false;
  }
  return true;
}

async function handleHfProxy(request: Request, url: URL): Promise<Response> {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response('Method Not Allowed', { status: 405, headers: CORS_HEADERS });
  }

  const hfPath = url.pathname.slice('/hf'.length);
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
  const nullBody =
    request.method === 'HEAD' || upstream.status === 204 || upstream.status === 304;
  return new Response(nullBody ? null : upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: respHeaders,
  });
}

async function handleOrtCdnProxy(request: Request, url: URL): Promise<Response> {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response('Method Not Allowed', { status: 405, headers: CORS_HEADERS });
  }

  const ortPath = url.pathname.slice('/ort-cdn/'.length);
  if (
    !/^onnxruntime-web@[A-Za-z0-9._-]+\/dist\/ort-wasm[^?#]*\.(wasm|mjs)$/i.test(
      ortPath,
    )
  ) {
    return new Response('Invalid ONNX runtime path', {
      status: 400,
      headers: CORS_HEADERS,
    });
  }

  const cdnCandidates = [
    `https://cdn.jsdelivr.net/npm/${ortPath}`,
    `https://unpkg.com/${ortPath}`,
  ];

  let lastResp: Response | null = null;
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
        const nullBody =
          request.method === 'HEAD' ||
          upstream.status === 204 ||
          upstream.status === 304;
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

async function handlePwaStaticAsset(
  request: Request,
  url: URL,
  env: WorkerEnv,
): Promise<Response> {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response('Method Not Allowed', { status: 405, headers: CORS_HEADERS });
  }
  if (!env.ASSETS) {
    return new Response('Not Found', { status: 404 });
  }

  const assetRes = await env.ASSETS.fetch(request);
  const contentType = assetRes.headers.get('content-type') || '';

  // Prevent Cloudflare SPA fallback from serving index.html for missing static PWA/TWA files
  if (contentType.toLowerCase().includes('text/html')) {
    return new Response('Not Found', { status: 404 });
  }

  const headers = new Headers(assetRes.headers);
  headers.set('Access-Control-Allow-Origin', '*');

  if (url.pathname === '/sw.js') {
    headers.set('Content-Type', 'application/javascript; charset=utf-8');
    headers.set('Cache-Control', 'no-cache, no-store, must-revalidate');
    headers.set('Service-Worker-Allowed', '/');
  } else if (url.pathname === '/manifest.webmanifest') {
    headers.set('Content-Type', 'application/manifest+json; charset=utf-8');
    headers.set('Cache-Control', 'public, max-age=3600');
  } else if (url.pathname.endsWith('.png')) {
    headers.set('Content-Type', 'image/png');
  } else if (url.pathname.endsWith('.mp4')) {
    headers.set('Content-Type', 'video/mp4');
  } else if (url.pathname.endsWith('.svg')) {
    headers.set('Content-Type', 'image/svg+xml; charset=utf-8');
  } else if (
    url.pathname === '/.well-known/assetlinks.json' ||
    url.pathname.endsWith('.json') ||
    url.pathname.startsWith('/.well-known/')
  ) {
    headers.set('Content-Type', 'application/json; charset=utf-8');
  }

  const nullBody =
    request.method === 'HEAD' || assetRes.status === 204 || assetRes.status === 304;
  return new Response(nullBody ? null : assetRes.body, {
    status: assetRes.status,
    statusText: assetRes.statusText,
    headers,
  });
}

const ASSET_LINKS_JSON = JSON.stringify(
  [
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
  ],
  null,
  2,
);

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === '/.well-known/assetlinks.json') {
      return new Response(request.method === 'HEAD' ? null : ASSET_LINKS_JSON, {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'public, max-age=300',
          'Access-Control-Allow-Origin': '*',
        },
      });
    }

    if (url.pathname === '/api/transcribe') {
      return handleTranscribe(request, env);
    }

    if (url.pathname.startsWith('/hf/')) {
      return handleHfProxy(request, url);
    }

    if (url.pathname.startsWith('/ort-cdn/')) {
      return handleOrtCdnProxy(request, url);
    }

    if (
      url.pathname === '/manifest.webmanifest' ||
      url.pathname === '/sw.js' ||
      url.pathname.startsWith('/icons/') ||
      url.pathname.startsWith('/screenshots/') ||
      url.pathname.startsWith('/videos/') ||
      url.pathname.startsWith('/.well-known/')
    ) {
      return handlePwaStaticAsset(request, url, env);
    }

    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }

    return new Response('Not Found', { status: 404 });
  },
};
