import { ALL_FORMATS, AudioBufferSink, BlobSource, Input } from 'mediabunny';
import type { VocalFocusOptions, WordToken } from '../types/studio';

export const WHISPER_SAMPLE_RATE = 16000;
export const RMS_WINDOW_MS = 20;
export const VOCAL_BAND_RMS_WINDOW_MS = 10;
export const VOCAL_ONSET_RMS_WINDOW_MS = 15;
export const VOCAL_ONSET_SEARCH_RADIUS_MS = 120;
export const CLOUD_WAV_MAX_CHUNK_SEC = 28;
export const CLOUD_WAV_MIN_CHUNK_SEC = 16;
export const MOBILE_MAX_CLIP_SEC = 90;
export const WHISPER_WINDOW_SEC = 15.0;
export const WHISPER_STEP_SEC = 13.5;
export const WHISPER_OVERLAP_SEC = 1.5;
export const WHISPER_SILENCE_PEAK = 0.008;
export const WHISPER_RECOVERY_PEAK = 0.02;
export const WHISPER_RECOVERY_MIN_WINDOW_SEC = 8.0;
export const WHISPER_RECOVERY_MIN_WORDS = 3;
export const WHISPER_SUBSLICE_SEC = 8.0;
export const WHISPER_SUBSLICE_STEP_SEC = 7.0;
export const MOBILE_LARGE_FILE_BYTES = 150 * 1024 * 1024;
export const ANDROID_FILE_ACCESS_ERROR_MESSAGE =
  'Android lost access to this file (common with cloud/Drive videos). Tap Re-select Clip from local device storage.';

export class FileAccessLostError extends Error {
  readonly code = 'FILE_ACCESS_LOST';
  constructor(message = ANDROID_FILE_ACCESS_ERROR_MESSAGE) {
    super(message);
    this.name = 'FileAccessLostError';
  }
}

export function isNotReadableFileError(err: unknown): boolean {
  if (!err) return false;
  if (err instanceof FileAccessLostError) return true;
  if (typeof err === 'object') {
    const e = err as { name?: string; message?: string; code?: string };
    if (e.name === 'NotReadableError' || e.code === 'FILE_ACCESS_LOST') {
      return true;
    }
    const msg = String(e.message || '');
    if (
      /NotReadableError/i.test(msg) ||
      /could not be read/i.test(msg) ||
      /permission problems/i.test(msg) ||
      /Android lost access to this file/i.test(msg)
    ) {
      return true;
    }
  }
  return false;
}

export interface DetachedUploadResult {
  safeFile: File;
  safeBlob: Blob;
  memoryWarning: string | null;
}

/**
 * Immediately detaches an uploaded File from Android Chrome's expiring `content://` URI
 * by reading its bytes into a permanent browser-owned Blob/File while gallery permission
 * is still fresh. Applies a 150MB mobile RAM safeguard so huge clips don't OOM phones.
 */
export async function detachUploadedFileToMemory(
  selectedFile: File,
  isMobile: boolean,
): Promise<DetachedUploadResult> {
  if (isMobile && selectedFile.size > MOBILE_LARGE_FILE_BYTES) {
    return {
      safeFile: selectedFile,
      safeBlob: selectedFile,
      memoryWarning:
        'Clips under 100 MB work fastest on mobile RAM. Large clips (>150 MB) stream directly from disk.',
    };
  }

  try {
    const rawBuffer = await selectedFile.arrayBuffer();
    const mimeType = selectedFile.type || 'video/mp4';
    const safeBlob = new Blob([rawBuffer], { type: mimeType });
    const safeFile = new File([safeBlob], selectedFile.name, {
      type: mimeType,
      lastModified: selectedFile.lastModified,
    });
    return { safeFile, safeBlob, memoryWarning: null };
  } catch (err) {
    if (isNotReadableFileError(err)) {
      throw new FileAccessLostError();
    }
    throw err;
  }
}

/**
 * Safely reads raw audio/video bytes from the cached in-memory `safeFile`, automatically
 * falling back to `fetch(fallbackUrl)` if `source.arrayBuffer()` throws `NotReadableError`.
 * Converts unrecoverable cloud/Drive `NotReadableError` into a friendly `FileAccessLostError`.
 */
export async function readSourceBytesWithFallback(
  source: File | Blob | string,
  fallbackUrl?: string | null,
): Promise<ArrayBuffer> {
  if (typeof source === 'string') {
    try {
      const res = await fetch(source);
      if (!res.ok) {
        throw new Error(`Failed to fetch clip bytes (HTTP ${res.status}).`);
      }
      return await res.arrayBuffer();
    } catch (err) {
      if (isNotReadableFileError(err)) {
        throw new FileAccessLostError();
      }
      throw err;
    }
  }

  try {
    return await source.arrayBuffer();
  } catch (primaryErr) {
    const primaryNotReadable = isNotReadableFileError(primaryErr);
    if (primaryNotReadable && fallbackUrl) {
      try {
        const res = await fetch(fallbackUrl);
        if (!res.ok) {
          throw new Error(`Fallback fetch failed (HTTP ${res.status}).`);
        }
        return await res.arrayBuffer();
      } catch (fallbackErr) {
        if (primaryNotReadable || isNotReadableFileError(fallbackErr)) {
          throw new FileAccessLostError();
        }
        throw fallbackErr;
      }
    }
    if (primaryNotReadable) {
      throw new FileAccessLostError();
    }
    throw primaryErr;
  }
}

export interface SpeechSegment {
  start: number;
  end: number;
}

export interface ProcessedAudioResult {
  samples16k: Float32Array<ArrayBuffer>;
  rmsEnvelope: Float32Array<ArrayBuffer>;
  vocalRms10ms?: Float32Array<ArrayBuffer>;
  durationSec: number;
  windowMs: number;
  /** AudioBuffer of the cleaned audio at 16kHz (useful for optional Cleaned Vocal Audio export) */
  cleanedBuffer: AudioBuffer | null;
}

/**
 * Auto-detects mobile or low-RAM devices (<= 4GB RAM or mobile UA) so audio decoding,
 * ONNX WASM threading, model defaults, and post-transcription RAM release stay crash-free.
 */
export function isMobileOrLowRamDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const isMobileUa = /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
  const devMem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  const isLowMem = typeof devMem === 'number' && devMem > 0 && devMem <= 4;
  return isMobileUa || isLowMem;
}

/**
 * Computes a 20ms-resolution vocal RMS energy curve from mono PCM samples.
 */
export function computeRmsEnvelope(
  samples: Float32Array,
  sampleRate = WHISPER_SAMPLE_RATE,
  windowMs = RMS_WINDOW_MS,
): Float32Array<ArrayBuffer> {
  const windowSamples = Math.max(1, Math.floor((sampleRate * windowMs) / 1000));
  const frameCount = Math.max(1, Math.ceil(samples.length / windowSamples));
  const rms = new Float32Array(new ArrayBuffer(frameCount * 4));

  for (let f = 0; f < frameCount; f++) {
    const start = f * windowSamples;
    const end = Math.min(samples.length, start + windowSamples);
    let sumSq = 0;
    for (let i = start; i < end; i++) {
      const s = samples[i];
      sumSq += s * s;
    }
    const count = Math.max(1, end - start);
    rms[f] = Math.sqrt(sumSq / count);
  }
  return rms;
}

interface BiquadCoeffs {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
}

function makeBiquadCoeffs(
  type: 'highpass' | 'lowpass',
  freqHz: number,
  sampleRate: number,
  q = Math.SQRT1_2,
): BiquadCoeffs {
  const clampedFreq = Math.max(20, Math.min(sampleRate * 0.45, freqHz));
  const w0 = (2 * Math.PI * clampedFreq) / sampleRate;
  const cosW0 = Math.cos(w0);
  const sinW0 = Math.sin(w0);
  const alpha = sinW0 / (2 * q);

  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  const a0 = 1 + alpha;
  const a1 = -2 * cosW0;
  const a2 = 1 - alpha;

  if (type === 'highpass') {
    b0 = (1 + cosW0) / 2;
    b1 = -(1 + cosW0);
    b2 = (1 + cosW0) / 2;
  } else {
    b0 = (1 - cosW0) / 2;
    b1 = 1 - cosW0;
    b2 = (1 - cosW0) / 2;
  }

  return {
    b0: b0 / a0,
    b1: b1 / a0,
    b2: b2 / a0,
    a1: a1 / a0,
    a2: a2 / a0,
  };
}

function runBiquadInPlace(buf: Float32Array, c: BiquadCoeffs): void {
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < buf.length; i++) {
    const x0 = buf[i];
    const y0 = c.b0 * x0 + c.b1 * x1 + c.b2 * x2 - c.a1 * y1 - c.a2 * y2;
    x2 = x1;
    x1 = x0;
    y2 = y1;
    y1 = y0;
    buf[i] = y0;
  }
}

/**
 * Applies a clean 300Hz–3000Hz vocal-bandpass filter (Butterworth 2nd-order HPF @ 300Hz
 * + 2nd-order LPF @ 3000Hz) to isolate human speech fundamentals & clarity formants
 * away from sub-bass explosions/kick drums and high-frequency hiss.
 */
export function applyVocalBandpassFilter(
  samples: Float32Array,
  sampleRate = WHISPER_SAMPLE_RATE,
): Float32Array<ArrayBuffer> {
  const out = new Float32Array(new ArrayBuffer(samples.length * 4));
  out.set(samples);
  if (out.length === 0) return out;
  runBiquadInPlace(out, makeBiquadCoeffs('highpass', 300, sampleRate));
  runBiquadInPlace(out, makeBiquadCoeffs('lowpass', 3000, sampleRate));
  return out;
}

/**
 * Computes a crisp 10ms vocal-band (300Hz–3000Hz) RMS energy curve for ultra-tight
 * speech onset/offset detection and silence valley splitting.
 */
export function computeVocalBandRmsEnvelope(
  samples: Float32Array,
  sampleRate = WHISPER_SAMPLE_RATE,
  windowMs = VOCAL_BAND_RMS_WINDOW_MS,
): Float32Array<ArrayBuffer> {
  const filtered = applyVocalBandpassFilter(samples, sampleRate);
  return computeRmsEnvelope(filtered, sampleRate, windowMs);
}

/**
 * Computes an adaptive vocal-activity RMS threshold from a 20ms energy envelope.
 */
function computeAdaptiveSpeechThreshold(
  rmsEnvelope: Float32Array,
  strongMode = false,
): { peakRms: number; ambientFloor: number; threshold: number } {
  const sorted = Float32Array.from(rmsEnvelope).sort();
  const peakRms =
    sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] ?? 0;
  const ambientFloor = sorted[Math.floor(sorted.length * 0.2)] ?? 0;

  if (peakRms < 1e-5) {
    return { peakRms, ambientFloor, threshold: 0 };
  }

  const gateRatio = strongMode ? 0.12 : 0.06;
  const floorLift = strongMode ? ambientFloor * 1.45 : ambientFloor * 1.18;
  const threshold = Math.min(
    peakRms * 0.48,
    Math.max(strongMode ? 0.016 : 0.007, peakRms * gateRatio, floorLift),
  );
  return { peakRms, ambientFloor, threshold };
}

/**
 * Suppresses ultra-low-energy silent sections (zeroing near-silent noise floors)
 * before sending audio to Whisper so Whisper does not hallucinate phantom captions
 * during quiet intros/outros or low music beds.
 */
export function applyVadNoiseFloorSuppression(
  samples: Float32Array,
  rmsEnvelope: Float32Array,
  sampleRate = WHISPER_SAMPLE_RATE,
  windowMs = RMS_WINDOW_MS,
  strongMode = false,
): Float32Array<ArrayBuffer> {
  const out = new Float32Array(new ArrayBuffer(samples.length * 4));
  out.set(samples);
  const windowSamples = Math.max(1, Math.floor((sampleRate * windowMs) / 1000));

  const { peakRms, threshold } = computeAdaptiveSpeechThreshold(
    rmsEnvelope,
    strongMode,
  );

  if (peakRms < 1e-5) {
    return out;
  }

  // Build hangover mask (keep 120ms = 6 frames around vocal activity so consonant tails don't clip)
  const hangoverFrames = 6;
  const active = new Uint8Array(rmsEnvelope.length);
  for (let f = 0; f < rmsEnvelope.length; f++) {
    if (rmsEnvelope[f] >= threshold) {
      const from = Math.max(0, f - 2);
      const to = Math.min(rmsEnvelope.length - 1, f + hangoverFrames);
      for (let k = from; k <= to; k++) {
        active[k] = 1;
      }
    }
  }

  // Smoothly attenuate inactive music-only / silent regions to zero
  for (let f = 0; f < rmsEnvelope.length; f++) {
    if (active[f] === 0) {
      const start = f * windowSamples;
      const end = Math.min(out.length, start + windowSamples);
      for (let i = start; i < end; i++) {
        out[i] = 0;
      }
    }
  }

  return out;
}

/**
 * Fast Vocal-Activity Detection (VAD) Micro-Chunker:
 * - Detects active speech segments separated by pauses >= 250ms, automatically
 *   skipping silent or pure background-music intros/outros.
 * - Splits any long continuous speech block cleanly at its quietest RMS valley
 *   so every speech segment is 2 to 8 seconds long.
 * - Adds 120ms padding to start/end (clamped to [0, durationSec]) so first and
 *   last syllables are never clipped.
 */
export function detectSpeechSegments(
  rmsEnvelope: Float32Array,
  durationSec: number,
  windowMs = RMS_WINDOW_MS,
  options?: {
    strongMode?: boolean;
    minPauseMs?: number;
    minSegmentSec?: number;
    maxSegmentSec?: number;
    paddingSec?: number;
  },
): SpeechSegment[] {
  const safeDur = Math.max(0.1, durationSec);
  const windowSec = windowMs / 1000;
  const minPauseMs = options?.minPauseMs ?? 250;
  const minSegmentSec = options?.minSegmentSec ?? 2.0;
  const maxSegmentSec = options?.maxSegmentSec ?? 8.0;
  const paddingSec = options?.paddingSec ?? 0.12;

  if (!rmsEnvelope.length) {
    return [{ start: 0, end: safeDur }];
  }

  const { peakRms, threshold } = computeAdaptiveSpeechThreshold(
    rmsEnvelope,
    Boolean(options?.strongMode),
  );

  // If audio is virtually silent, fall back to clean <= 6s slices so inference still runs safely
  if (peakRms < 1e-4) {
    const fallback: SpeechSegment[] = [];
    for (let t = 0; t < safeDur; t += 6) {
      fallback.push({
        start: Number(t.toFixed(3)),
        end: Number(Math.min(safeDur, t + 6).toFixed(3)),
      });
    }
    return fallback;
  }

  const minPauseFrames = Math.max(2, Math.round(minPauseMs / windowMs));
  const rawBlocks: Array<{ startFrame: number; endFrame: number }> = [];

  let inSpeech = false;
  let segStartFrame = 0;
  let silentRun = 0;
  let lastVoicedFrame = 0;

  for (let f = 0; f < rmsEnvelope.length; f++) {
    const voiced = rmsEnvelope[f] >= threshold;
    if (voiced) {
      if (!inSpeech) {
        inSpeech = true;
        segStartFrame = f;
      }
      lastVoicedFrame = f;
      silentRun = 0;
    } else if (inSpeech) {
      silentRun++;
      if (silentRun >= minPauseFrames) {
        rawBlocks.push({
          startFrame: segStartFrame,
          endFrame: lastVoicedFrame + 1,
        });
        inSpeech = false;
        silentRun = 0;
      }
    }
  }
  if (inSpeech) {
    rawBlocks.push({
      startFrame: segStartFrame,
      endFrame: Math.min(rmsEnvelope.length, lastVoicedFrame + 1),
    });
  }

  // Filter ultra-brief noise blips (< 100ms)
  const validBlocks = rawBlocks.filter(
    (b) => (b.endFrame - b.startFrame) * windowSec >= 0.1,
  );

  if (!validBlocks.length) {
    const fallback: SpeechSegment[] = [];
    for (let t = 0; t < safeDur; t += 6) {
      fallback.push({
        start: Number(t.toFixed(3)),
        end: Number(Math.min(safeDur, t + 6).toFixed(3)),
      });
    }
    return fallback;
  }

  // Merge adjacent short segments if merging stays <= maxSegmentSec and gap <= 0.7s
  const merged: Array<{ startFrame: number; endFrame: number }> = [];
  for (const b of validBlocks) {
    const prev = merged[merged.length - 1];
    if (prev) {
      const prevDur = (prev.endFrame - prev.startFrame) * windowSec;
      const bDur = (b.endFrame - b.startFrame) * windowSec;
      const gapSec = (b.startFrame - prev.endFrame) * windowSec;
      const combinedDur = (b.endFrame - prev.startFrame) * windowSec;
      if (
        (prevDur < minSegmentSec || bDur < 0.75) &&
        gapSec <= 0.7 &&
        combinedDur <= maxSegmentSec
      ) {
        prev.endFrame = b.endFrame;
        continue;
      }
    }
    merged.push({ ...b });
  }

  // Split any continuous block longer than maxSegmentSec at its quietest RMS valley inside [minSegmentSec, maxSegmentSec]
  const splitBlocks: Array<{ startFrame: number; endFrame: number }> = [];
  const minFrames = Math.max(1, Math.round(minSegmentSec / windowSec));
  const maxFrames = Math.max(minFrames + 1, Math.round(maxSegmentSec / windowSec));

  for (const b of merged) {
    let cursor = b.startFrame;
    while (b.endFrame - cursor > maxFrames) {
      const searchFrom = cursor + minFrames;
      const searchTo = Math.min(b.endFrame - Math.floor(minFrames * 0.5), cursor + maxFrames);
      let bestValley = Math.min(b.endFrame, cursor + maxFrames);
      let lowestEnergy = Infinity;

      for (let f = searchFrom; f <= searchTo; f++) {
        // 3-frame smoothed energy valley lookup
        const prevE = rmsEnvelope[Math.max(0, f - 1)] ?? 0;
        const curE = rmsEnvelope[f] ?? 0;
        const nextE = rmsEnvelope[Math.min(rmsEnvelope.length - 1, f + 1)] ?? 0;
        const smoothed = (prevE + curE * 2 + nextE) / 4;
        if (smoothed < lowestEnergy) {
          lowestEnergy = smoothed;
          bestValley = f;
        }
      }

      if (bestValley <= cursor) {
        bestValley = Math.min(b.endFrame, cursor + maxFrames);
      }
      splitBlocks.push({ startFrame: cursor, endFrame: bestValley });
      cursor = bestValley;
    }
    if (b.endFrame > cursor) {
      splitBlocks.push({ startFrame: cursor, endFrame: b.endFrame });
    }
  }

  // Apply 120ms padding (clamped to [0, safeDur] and avoiding excessive overlap with neighbors)
  const segments: SpeechSegment[] = splitBlocks.map((b) => {
    const rawStart = b.startFrame * windowSec;
    const rawEnd = Math.min(safeDur, b.endFrame * windowSec);
    return {
      start: Number(Math.max(0, rawStart - paddingSec).toFixed(3)),
      end: Number(Math.min(safeDur, rawEnd + paddingSec).toFixed(3)),
    };
  });

  // Prevent overlapping padded segments by splitting any tiny overlap at the midpoint
  for (let i = 1; i < segments.length; i++) {
    if (segments[i].start < segments[i - 1].end) {
      const mid = Number(((segments[i - 1].end + segments[i].start) / 2).toFixed(3));
      segments[i - 1].end = Math.max(segments[i - 1].start + 0.08, mid);
      segments[i].start = Math.min(segments[i].end - 0.08, mid);
    }
  }

  return segments.filter((s) => s.end - s.start >= 0.08);
}

/**
 * Estimates spoken syllable weight for English, Hinglish, and Devanagari tokens.
 */
export function countSyllables(word: string): number {
  const cleaned = word.trim();
  if (!cleaned) return 1;

  // Devanagari: count vowel signs + independent vowels + approximate consonant nuclei
  if (/[\u0900-\u097F]/.test(cleaned)) {
    const devChars = Array.from(cleaned).filter((c) => /[\u0900-\u097F]/.test(c));
    return Math.max(1, Math.round(devChars.length * 0.55));
  }

  const latin = cleaned.toLowerCase().replace(/[^a-z]/g, '');
  if (!latin) return 1;
  if (latin.length <= 2) return 1;

  const vowelGroups = latin.match(/[aeiouy]+/g);
  let count = vowelGroups ? vowelGroups.length : 1;
  if (latin.endsWith('e') && count > 1) {
    count--;
  }
  return Math.max(1, count);
}

/**
 * Pinpoint Vocal-Peak Forced Aligner:
 * 1. Trims leading & trailing silence inside [segStart, segEnd] using the 20ms RMS curve
 *    so the first word begins on the exact millisecond speech begins and the last word
 *    ends on the exact millisecond speech stops.
 * 2. Detects mini internal pauses (>= 120ms energy dips) inside the segment and anchors
 *    word boundaries to those exact pauses.
 * 3. Weights each word's duration proportionally to its spoken syllable count (min 120ms
 *    when time permits) and snaps starts subtly to local vocal energy onsets.
 */
export function alignWordsToSegmentEnergy(
  text: string,
  segStart: number,
  segEnd: number,
  rmsEnvelope: Float32Array,
  windowMs = RMS_WINDOW_MS,
  idPrefix = 'seg',
): WordToken[] {
  const rawTokens = text
    .trim()
    .split(/\s+/)
    .filter((t) => t.length > 0);
  if (!rawTokens.length) return [];

  const safeSegStart = Math.max(0, segStart);
  const safeSegEnd = Math.max(safeSegStart + 0.12, segEnd);
  const windowSec = windowMs / 1000;

  let voicedStart = safeSegStart;
  let voicedEnd = safeSegEnd;
  let internalIslands: Array<{ start: number; end: number }> = [];

  if (rmsEnvelope.length > 0) {
    const startFrame = Math.max(0, Math.floor(safeSegStart / windowSec));
    const endFrame = Math.min(
      rmsEnvelope.length - 1,
      Math.ceil(safeSegEnd / windowSec),
    );

    if (endFrame > startFrame) {
      let localPeak = 0;
      for (let f = startFrame; f <= endFrame; f++) {
        if (rmsEnvelope[f] > localPeak) localPeak = rmsEnvelope[f];
      }

      if (localPeak > 1e-4) {
        // Trim leading/trailing silence at 14% of local speech peak
        const edgeThreshold = Math.max(0.008, localPeak * 0.14);
        let firstVoiced = startFrame;
        while (firstVoiced < endFrame && rmsEnvelope[firstVoiced] < edgeThreshold) {
          firstVoiced++;
        }
        let lastVoiced = endFrame;
        while (lastVoiced > firstVoiced && rmsEnvelope[lastVoiced] < edgeThreshold) {
          lastVoiced--;
        }

        const trimmedStart = Math.max(safeSegStart, firstVoiced * windowSec);
        const trimmedEnd = Math.min(safeSegEnd, (lastVoiced + 1) * windowSec);
        if (trimmedEnd - trimmedStart >= 0.08) {
          voicedStart = trimmedStart;
          voicedEnd = trimmedEnd;

          // Detect internal mini-pauses (>= 90ms below 18% local vocal peak)
          const minDipFrames = Math.max(2, Math.round(90 / windowMs));
          const dipThreshold = Math.max(0.008, localPeak * 0.18);
          let islandStart = firstVoiced;
          let dipStart = -1;
          let dipLen = 0;

          for (let f = firstVoiced; f <= lastVoiced; f++) {
            if (rmsEnvelope[f] < dipThreshold) {
              if (dipStart === -1) dipStart = f;
              dipLen++;
            } else {
              if (dipLen >= minDipFrames && dipStart > islandStart) {
                internalIslands.push({
                  start: Math.max(voicedStart, islandStart * windowSec),
                  end: Math.min(voicedEnd, dipStart * windowSec),
                });
                islandStart = f;
              }
              dipStart = -1;
              dipLen = 0;
            }
          }
          if (lastVoiced + 1 > islandStart) {
            internalIslands.push({
              start: Math.max(voicedStart, islandStart * windowSec),
              end: voicedEnd,
            });
          }
        }
      }
    }
  }

  internalIslands = internalIslands.filter((isl) => isl.end - isl.start >= 0.06);
  if (!internalIslands.length || rawTokens.length === 1) {
    internalIslands = [{ start: voicedStart, end: voicedEnd }];
  }

  // If there are more islands than words, keep the largest N islands by duration in chronological order
  if (internalIslands.length > rawTokens.length) {
    const ranked = internalIslands
      .map((isl, idx) => ({ isl, idx, dur: isl.end - isl.start }))
      .sort((a, b) => b.dur - a.dur)
      .slice(0, rawTokens.length)
      .sort((a, b) => a.idx - b.idx)
      .map((x) => x.isl);
    internalIslands = ranked;
  }

  // Distribute words across voiced islands proportionally by syllable weight vs island duration
  const wordWeights = rawTokens.map((w) => countSyllables(w) + Math.min(6, w.length) * 0.1);
  const totalWordWeight = wordWeights.reduce((a, b) => a + b, 0) || 1;
  const totalIslandDur =
    internalIslands.reduce((acc, isl) => acc + (isl.end - isl.start), 0) || 0.1;

  // Partition token indices across internalIslands monotonically
  const groups: string[][] = internalIslands.map(() => []);
  if (internalIslands.length === 1) {
    groups[0] = [...rawTokens];
  } else {
    let tokenCursor = 0;
    let cumulativeWeight = 0;
    let cumulativeDurFrac = 0;

    for (let g = 0; g < internalIslands.length; g++) {
      const remainingGroups = internalIslands.length - g - 1;
      cumulativeDurFrac += (internalIslands[g].end - internalIslands[g].start) / totalIslandDur;

      if (g === internalIslands.length - 1) {
        while (tokenCursor < rawTokens.length) {
          groups[g].push(rawTokens[tokenCursor++]);
        }
      } else {
        // Guarantee at least 1 word per island
        groups[g].push(rawTokens[tokenCursor]);
        cumulativeWeight += wordWeights[tokenCursor];
        tokenCursor++;

        while (
          tokenCursor < rawTokens.length - remainingGroups &&
          (cumulativeWeight + wordWeights[tokenCursor] * 0.5) / totalWordWeight <=
            cumulativeDurFrac
        ) {
          groups[g].push(rawTokens[tokenCursor]);
          cumulativeWeight += wordWeights[tokenCursor];
          tokenCursor++;
        }
      }
    }
  }

  // Distribute words inside each voiced island using syllable weights with 120ms minimum duration when space permits
  const aligned: WordToken[] = [];
  let globalIdx = 0;

  for (let g = 0; g < internalIslands.length; g++) {
    const island = internalIslands[g];
    const islandWords = groups[g];
    if (!islandWords.length) continue;

    const islandDur = Math.max(0.05, island.end - island.start);
    const minWordDur = Math.min(0.12, islandDur / islandWords.length);
    const extraDur = Math.max(0, islandDur - minWordDur * islandWords.length);
    const sylWeights = islandWords.map(
      (t) => countSyllables(t) + Math.min(8, t.length) * 0.08,
    );
    const sylSum = sylWeights.reduce((a, b) => a + b, 0) || 1;

    let cursor = island.start;
    for (let i = 0; i < islandWords.length; i++) {
      const dur = minWordDur + extraDur * (sylWeights[i] / sylSum);
      const wordStart = cursor;
      const wordEnd = i === islandWords.length - 1 ? island.end : cursor + dur;
      aligned.push({
        id: `${idPrefix}-${globalIdx}-${Math.round(wordStart * 1000)}`,
        text: islandWords[i],
        start: wordStart,
        end: wordEnd,
      });
      cursor = wordEnd;
      globalIdx++;
    }
  }

  return snapWordsToVocalOnsets(aligned, rmsEnvelope, safeSegEnd, windowMs);
}

/**
 * Instant Script Auto-Sync:
 * Aligns a user-pasted Hinglish/English script across the clip's active speech segments
 * using the 20ms RMS vocal energy curve (zero model download, instant pinpoint sync).
 */
export function alignScriptToClipAudio(
  scriptText: string,
  rmsEnvelope: Float32Array,
  durationSec: number,
  windowMs = RMS_WINDOW_MS,
): WordToken[] {
  const tokens = scriptText
    .trim()
    .split(/\s+/)
    .filter((t) => t.length > 0);
  if (!tokens.length) return [];

  const segments = detectSpeechSegments(rmsEnvelope, durationSec, windowMs, {
    minPauseMs: 250,
    minSegmentSec: 1.0,
    maxSegmentSec: 8.0,
    paddingSec: 0.06,
  });

  if (segments.length <= 1) {
    const seg = segments[0] ?? { start: 0, end: Math.max(0.2, durationSec) };
    return enforceMonotonicTimestamps(
      alignWordsToSegmentEnergy(
        tokens.join(' '),
        seg.start,
        seg.end,
        rmsEnvelope,
        windowMs,
        'script',
      ),
      durationSec,
    );
  }

  // Keep at most tokens.length segments (longest voiced islands)
  let activeSegs = segments;
  if (activeSegs.length > tokens.length) {
    activeSegs = activeSegs
      .map((s, idx) => ({ s, idx, dur: s.end - s.start }))
      .sort((a, b) => b.dur - a.dur)
      .slice(0, tokens.length)
      .sort((a, b) => a.idx - b.idx)
      .map((x) => x.s);
  }

  const weights = tokens.map((w) => countSyllables(w) + Math.min(6, w.length) * 0.1);
  const totalWeight = weights.reduce((a, b) => a + b, 0) || 1;
  const totalDur =
    activeSegs.reduce((acc, s) => acc + Math.max(0.08, s.end - s.start), 0) || 0.1;

  const allWords: WordToken[] = [];
  let tokenIdx = 0;
  let cumWeight = 0;
  let cumDurFrac = 0;

  for (let sIdx = 0; sIdx < activeSegs.length; sIdx++) {
    const seg = activeSegs[sIdx];
    const remainingSegs = activeSegs.length - sIdx - 1;
    cumDurFrac += Math.max(0.08, seg.end - seg.start) / totalDur;

    const segTokens: string[] = [];
    if (sIdx === activeSegs.length - 1) {
      while (tokenIdx < tokens.length) segTokens.push(tokens[tokenIdx++]);
    } else {
      segTokens.push(tokens[tokenIdx]);
      cumWeight += weights[tokenIdx];
      tokenIdx++;
      while (
        tokenIdx < tokens.length - remainingSegs &&
        (cumWeight + weights[tokenIdx] * 0.5) / totalWeight <= cumDurFrac
      ) {
        segTokens.push(tokens[tokenIdx]);
        cumWeight += weights[tokenIdx];
        tokenIdx++;
      }
    }

    if (segTokens.length > 0) {
      allWords.push(
        ...alignWordsToSegmentEnergy(
          segTokens.join(' '),
          seg.start,
          seg.end,
          rmsEnvelope,
          windowMs,
          `script-s${sIdx}`,
        ),
      );
    }
  }

  return enforceMonotonicTimestamps(allWords, durationSec);
}

/**
 * Smart Energy-Guided Word Splitter (legacy alias backed by Vocal-Peak Forced Aligner).
 */
export function splitPhraseWithEnergyGuidance(
  text: string,
  startSec: number,
  endSec: number,
  rmsEnvelope: Float32Array,
  windowMs = RMS_WINDOW_MS,
  idPrefix = 'w',
): WordToken[] {
  return alignWordsToSegmentEnergy(
    text,
    startSec,
    endSec,
    rmsEnvelope,
    windowMs,
    idPrefix,
  );
}

/**
 * Snaps word start timestamps subtly (up to ±80ms) to local vocal energy onsets
 * in the 20ms RMS envelope for ultra-tight audio sync, while preserving strict monotonicity.
 */
export function snapWordsToVocalOnsets(
  words: WordToken[],
  rmsEnvelope: Float32Array,
  clipDuration: number,
  windowMs = RMS_WINDOW_MS,
): WordToken[] {
  if (!words.length) return [];
  if (!rmsEnvelope.length) return enforceMonotonicTimestamps(words, clipDuration);

  const windowSec = windowMs / 1000;
  const searchRadiusFrames = Math.max(1, Math.round(0.08 / windowSec));

  const snapped = words.map((w, idx) => {
    const targetFrame = Math.round(w.start / windowSec);
    const minFrame = Math.max(1, targetFrame - searchRadiusFrames);
    const maxFrame = Math.min(rmsEnvelope.length - 1, targetFrame + searchRadiusFrames);

    let bestFrame = targetFrame;
    let bestOnsetScore = -Infinity;

    for (let f = minFrame; f <= maxFrame; f++) {
      // Onset score = sharp positive rise in RMS energy
      const rise = rmsEnvelope[f] - rmsEnvelope[f - 1];
      const energy = rmsEnvelope[f];
      const distPenalty = Math.abs(f - targetFrame) * 0.003;
      const score = rise * 1.8 + energy * 0.4 - distPenalty;
      if (score > bestOnsetScore) {
        bestOnsetScore = score;
        bestFrame = f;
      }
    }

    const snappedStart = bestOnsetScore > 0.01 ? bestFrame * windowSec : w.start;
    // Keep within reasonable bounds of original word window
    const clampedStart =
      idx === 0
        ? Math.max(0, snappedStart)
        : Math.max(words[idx - 1].start + 0.04, Math.min(w.end - 0.04, snappedStart));

    return {
      ...w,
      start: clampedStart,
    };
  });

  return enforceMonotonicTimestamps(snapped, clipDuration);
}

/**
 * Guarantees all word timestamps are strictly monotonic, clamped to [0, clipDuration],
 * and never overlap.
 */
export function enforceMonotonicTimestamps(
  words: WordToken[],
  clipDuration: number,
): WordToken[] {
  if (!words.length) return [];
  const maxDur = Math.max(0.2, clipDuration);
  const result: WordToken[] = [];

  for (let i = 0; i < words.length; i++) {
    const cur = words[i];
    const prev = result[result.length - 1];
    let start = Number.isFinite(cur.start) ? cur.start : prev ? prev.end : 0;
    let end = Number.isFinite(cur.end) ? cur.end : start + 0.25;

    start = Math.max(0, Math.min(maxDur - 0.04, start));
    if (prev && start < prev.end) {
      start = prev.end;
    }
    end = Math.max(start + 0.04, Math.min(maxDur, end));

    // If next word starts before our end, trim our end slightly so there is zero overlap
    const next = words[i + 1];
    if (next && Number.isFinite(next.start) && next.start > start + 0.05 && end > next.start) {
      end = next.start;
    }

    result.push({
      ...cur,
      start: Number(start.toFixed(3)),
      end: Number(end.toFixed(3)),
    });
  }

  return result;
}

/**
 * Downsamples raw audio channel data into normalized [0..1] amplitude peaks for the NLE timeline.
 */
export function extractWaveformPeaks(
  channelData: Float32Array,
  barCount = 320,
): Float32Array {
  const count = Math.max(16, barCount);
  const peaks = new Float32Array(count);
  if (!channelData.length) return peaks;

  const blockSize = Math.max(1, Math.floor(channelData.length / count));
  let globalMax = 0.001;

  for (let i = 0; i < count; i++) {
    const start = i * blockSize;
    const end = Math.min(channelData.length, start + blockSize);
    let maxAmp = 0;
    // Stride sampling for fast processing of long videos
    const step = Math.max(1, Math.floor((end - start) / 64));
    for (let j = start; j < end; j += step) {
      const abs = Math.abs(channelData[j]);
      if (abs > maxAmp) maxAmp = abs;
    }
    peaks[i] = maxAmp;
    if (maxAmp > globalMax) globalMax = maxAmp;
  }

  for (let i = 0; i < count; i++) {
    peaks[i] = Math.min(1, peaks[i] / globalMax);
  }
  return peaks;
}

/**
 * Encodes 16kHz Mono Float32Array PCM samples into a valid 16-bit PCM WAV ArrayBuffer.
 */
export function encodeWavMono16(
  samples: Float32Array,
  sampleRate = WHISPER_SAMPLE_RATE,
): ArrayBuffer {
  const dataLength = samples.length * 2;
  const buffer = new ArrayBuffer(44 + dataLength);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataLength, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // Byte rate
  view.setUint16(32, 2, true); // Block align
  view.setUint16(34, 16, true); // Bits per sample
  writeStr(36, 'data');
  view.setUint32(40, dataLength, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
    offset += 2;
  }

  return buffer;
}

export function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

export const MAX_AUTO_WAVEFORM_BYTES = 80 * 1024 * 1024;

/**
 * Generates a lightweight, visually balanced fallback waveform bar array so
 * large videos (>80MB) or codecs without WebAudio decoding still open and play
 * instantaneously with zero UI freeze.
 */
export function createFallbackWaveformPeaks(bars = 360): Float32Array {
  const peaks = new Float32Array(bars);
  for (let i = 0; i < bars; i++) {
    const wave =
      0.24 +
      0.14 * Math.abs(Math.sin(i * 0.27)) +
      0.1 * Math.abs(Math.cos(i * 0.61 + 0.5));
    peaks[i] = Math.min(0.65, Math.max(0.12, wave));
  }
  return peaks;
}

/**
 * Strict playback loop guard: prevents premature seek-back loops when metadata
 * is still loading or when trimEnd is uninitialized.
 */
export function shouldResetPlaybackToTrimStart(
  currentTime: number,
  trimStart: number,
  trimEnd: number,
): boolean {
  if (!Number.isFinite(currentTime) || !Number.isFinite(trimStart) || !Number.isFinite(trimEnd)) {
    return false;
  }
  return trimEnd > trimStart + 0.15 && currentTime >= trimEnd - 0.03;
}

/**
 * Decodes audio once from an uploaded File, Blob, or Object URL via Web Audio API.
 * Uses 16kHz sampleRate on mobile/low-RAM devices to cut decoded PCM memory by ~6x.
 */
export async function decodeAudioFromSource(
  source: File | Blob | string,
  targetSampleRate?: number,
  fallbackUrl?: string | null,
): Promise<AudioBuffer> {
  let arrayBuffer: ArrayBuffer | null = await readSourceBytesWithFallback(
    source,
    fallbackUrl,
  );

  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext })
      .webkitAudioContext;

  let ctx: AudioContext;
  try {
    ctx = targetSampleRate
      ? new AudioCtx({ sampleRate: targetSampleRate })
      : new AudioCtx();
  } catch {
    ctx = new AudioCtx();
  }

  try {
    const decoded = await ctx.decodeAudioData(arrayBuffer);
    arrayBuffer = null;
    return decoded;
  } finally {
    arrayBuffer = null;
    await ctx.close().catch(() => undefined);
  }
}

export interface RawWhisperChunk {
  text?: string;
  timestamp?: [number | null, number | null];
}

/**
 * Safe Peak Normalization:
 * Scales peak amplitude to `targetPeak` (0.92) ONLY when `maxAbs > minPeakThreshold` (0.008).
 * Never amplifies pure silence or quiet room hum into loud static!
 */
export function safePeakNormalize(
  samples: Float32Array,
  targetPeak = 0.92,
  minPeakThreshold = 0.008,
): Float32Array<ArrayBuffer> {
  const out = new Float32Array(new ArrayBuffer(samples.length * 4));
  let maxAbs = 0;
  for (let i = 0; i < samples.length; i++) {
    const abs = Math.abs(samples[i]);
    if (abs > maxAbs) maxAbs = abs;
  }
  const gain = maxAbs > minPeakThreshold ? targetPeak / maxAbs : 1;
  for (let i = 0; i < samples.length; i++) {
    out[i] = Math.max(-1, Math.min(1, samples[i] * gain));
  }
  return out;
}

/**
 * Splits audio into mobile-safe speech windows of <= 25 seconds (15-25s when split)
 * at quiet RMS pauses so Whisper never runs out of memory on long clips while keeping
 * full conversational context intact for high Hinglish & English accuracy.
 */
export function splitAudioIntoSpeechWindows(
  rmsEnvelope: Float32Array,
  durationSec: number,
  windowMs = RMS_WINDOW_MS,
  maxWindowSec = 25,
  minWindowSec = 15,
): SpeechSegment[] {
  const safeDur = Math.max(0.1, durationSec);
  if (safeDur <= maxWindowSec || !rmsEnvelope.length) {
    return [{ start: 0, end: Number(safeDur.toFixed(3)) }];
  }

  const windowSec = windowMs / 1000;
  const totalFrames = rmsEnvelope.length;
  const minFrames = Math.max(1, Math.round(minWindowSec / windowSec));
  const maxFrames = Math.max(minFrames + 1, Math.round(maxWindowSec / windowSec));

  const windows: SpeechSegment[] = [];
  let cursorFrame = 0;

  while (cursorFrame < totalFrames) {
    const remainingFrames = totalFrames - cursorFrame;
    if (remainingFrames <= maxFrames) {
      windows.push({
        start: Number((cursorFrame * windowSec).toFixed(3)),
        end: Number(safeDur.toFixed(3)),
      });
      break;
    }

    const searchFrom = cursorFrame + minFrames;
    const searchTo = Math.min(totalFrames - 1, cursorFrame + maxFrames);
    let bestSplitFrame = searchTo;
    let lowestEnergy = Infinity;

    for (let f = searchFrom; f <= searchTo; f++) {
      // 5-frame (~100ms) smoothed valley lookup finds cleanest pause between phrases
      let sum = 0;
      let count = 0;
      for (let k = Math.max(searchFrom, f - 2); k <= Math.min(searchTo, f + 2); k++) {
        sum += rmsEnvelope[k];
        count++;
      }
      const avg = sum / Math.max(1, count);
      if (avg < lowestEnergy) {
        lowestEnergy = avg;
        bestSplitFrame = f;
      }
    }

    const splitSec = Math.min(safeDur, bestSplitFrame * windowSec);
    windows.push({
      start: Number((cursorFrame * windowSec).toFixed(3)),
      end: Number(splitSec.toFixed(3)),
    });
    cursorFrame = bestSplitFrame;
  }

  return windows.filter((w) => w.end - w.start >= 0.08);
}

const PUNCTUATION_ONLY_RE = /^[\s.,!?;:'"()[\]{}—–\-…]+$/;
const INLINE_NON_SPEECH_TAG_RE =
  /\[BLANK_AUDIO\]|\[Music\]|\(Music\)|[♪♫♬♩]/gi;

/**
 * Parses Transformers.js Whisper `result.chunks` (`chunk.text` + `chunk.timestamp: [start, end]`)
 * into clean, accurately timed WordTokens relative to `trimStart` (`0.00 -> cutDuration`):
 * - Strips ONLY `[BLANK_AUDIO]`, `[Music]`, `(Music)`, `♪`.
 * - Merges broken BPE subword tokens (tokens without a leading space get attached cleanly to
 *   the previous word with combined `[start, end]` timestamps, e.g. `" head"` + `"shot"` -> `"headshot"`).
 * - Handles `null` end timestamps safely (`nextChunk.start` or `start + 0.35`).
 * - Clamps all timestamps safely to `[0, windowEndSec]`.
 */
export function parseWhisperChunksToWords(
  chunks: RawWhisperChunk[] | undefined,
  fallbackText: string | undefined,
  windowStartSec: number,
  windowEndSec: number,
  rmsEnvelope: Float32Array,
  windowMs = RMS_WINDOW_MS,
  idPrefix = 'w',
): WordToken[] {
  const windowDur = Math.max(0.1, windowEndSec - windowStartSec);
  const out: WordToken[] = [];

  if (Array.isArray(chunks) && chunks.length > 0) {
    for (let i = 0; i < chunks.length; i++) {
      const chunk = chunks[i];
      const rawOriginal = chunk.text ?? '';
      const strippedNoise = rawOriginal.replace(INLINE_NON_SPEECH_TAG_RE, '');
      const hasLeadingSpace = /^\s/.test(strippedNoise);
      const raw = strippedNoise.trim();

      if (!raw || PUNCTUATION_ONLY_RE.test(raw)) {
        continue;
      }

      const rawStart =
        typeof chunk.timestamp?.[0] === 'number' && Number.isFinite(chunk.timestamp[0])
          ? Math.max(0, chunk.timestamp[0])
          : i > 0 && out.length > 0
            ? Math.max(0, out[out.length - 1].end - windowStartSec)
            : 0;

      let rawEnd: number;
      if (
        typeof chunk.timestamp?.[1] === 'number' &&
        Number.isFinite(chunk.timestamp[1]) &&
        chunk.timestamp[1] > rawStart
      ) {
        rawEnd = chunk.timestamp[1];
      } else {
        // Handle null end timestamp: look ahead to next valid chunk start, else start + 0.35s
        let nextStart: number | null = null;
        for (let j = i + 1; j < chunks.length; j++) {
          const cand = chunks[j]?.timestamp?.[0];
          if (typeof cand === 'number' && Number.isFinite(cand) && cand > rawStart) {
            nextStart = cand;
            break;
          }
        }
        rawEnd = nextStart !== null ? nextStart : Math.min(windowDur, rawStart + 0.35);
      }

      const absStart = Math.max(
        0,
        Math.min(windowEndSec, Math.max(windowStartSec, windowStartSec + rawStart)),
      );
      const absEnd = Math.min(
        windowEndSec,
        Math.max(absStart + 0.04, windowStartSec + rawEnd),
      );

      // Clean individual whitespace-separated tokens inside this chunk
      const subTokens = raw
        .split(/\s+/)
        .map((t) => t.trim())
        .filter((t) => t.length > 0 && !PUNCTUATION_ONLY_RE.test(t));

      if (!subTokens.length) continue;

      if (subTokens.length === 1) {
        const prev = out[out.length - 1];
        const tok = subTokens[0];
        const isContractionSuffix = /^['’](t|s|re|ve|ll|d|m)$/i.test(tok) || /^n['’]t$/i.test(tok);
        const prevLower = prev ? prev.text.toLowerCase().replace(/[^a-z]/g, '') : '';
        const tokLower = tok.toLowerCase().replace(/[^a-z]/g, '');
        const isKnownSplitCompound =
          Boolean(prev) &&
          absStart - (prev?.end ?? 0) <= 0.35 &&
          ((prevLower === 'head' && tokLower === 'shot') ||
            (prevLower === 'bhai' && tokLower === 'ya') ||
            (prevLower === 'one' && tokLower === 'tap') ||
            (prevLower === 'game' && tokLower === 'play') ||
            (prevLower === 'face' && tokLower === 'cam'));

        // Merge broken BPE subwords, contractions ("don" + "'t"), and split compounds ("head" + "shot", "bhai" + "ya")
        if (
          prev &&
          ((!hasLeadingSpace && absStart - prev.end <= 0.6) ||
            (isContractionSuffix && absStart - prev.end <= 0.45) ||
            isKnownSplitCompound)
        ) {
          prev.text = `${prev.text}${tok}`;
          prev.end = Number(Math.min(windowEndSec, Math.max(prev.end, absEnd)).toFixed(3));
        } else {
          out.push({
            id: `${idPrefix}-${out.length}-${Math.round(absStart * 1000)}`,
            text: tok,
            start: Number(absStart.toFixed(3)),
            end: Number(absEnd.toFixed(3)),
          });
        }
      } else {
        // Multi-word phrase chunk (e.g. from return_timestamps: true fallback): proportional syllable split
        const subWords = alignWordsToSegmentEnergy(
          subTokens.join(' '),
          absStart,
          absEnd,
          rmsEnvelope,
          windowMs,
          `${idPrefix}-c${i}`,
        );
        out.push(...subWords);
      }
    }
    return enforceMonotonicTimestamps(out, windowEndSec);
  }

  // Only if chunks array was completely absent yet plain text was returned
  const cleanText = (fallbackText ?? '')
    .replace(INLINE_NON_SPEECH_TAG_RE, '')
    .trim();
  if (!cleanText || PUNCTUATION_ONLY_RE.test(cleanText)) {
    return [];
  }

  const tokens = cleanText
    .split(/\s+/)
    .filter((t) => t.length > 0 && !PUNCTUATION_ONLY_RE.test(t));
  if (!tokens.length) return [];

  return enforceMonotonicTimestamps(
    alignWordsToSegmentEnergy(
      tokens.join(' '),
      windowStartSec,
      windowEndSec,
      rmsEnvelope,
      windowMs,
      `${idPrefix}-txt`,
    ),
    windowEndSec,
  );
}

/**
 * Resamples a mono Float32Array slice from `sourceSampleRate` to EXACTLY 16,000 Hz
 * using Web Audio OfflineAudioContext anti-aliased resampling, guaranteeing the output
 * length matches `Math.max(1, Math.round(cutDuration * 16000))`.
 */
async function resampleMonoSliceToExact16k(
  monoAtSr: Float32Array<ArrayBuffer>,
  sourceSampleRate: number,
  expectedLength16k: number,
): Promise<Float32Array<ArrayBuffer>> {
  if (sourceSampleRate === WHISPER_SAMPLE_RATE) {
    if (monoAtSr.length === expectedLength16k) {
      return monoAtSr;
    }
    const exact = new Float32Array(new ArrayBuffer(expectedLength16k * 4));
    exact.set(monoAtSr.subarray(0, Math.min(monoAtSr.length, expectedLength16k)));
    return exact;
  }

  const offline = new OfflineAudioContext(
    1,
    expectedLength16k,
    WHISPER_SAMPLE_RATE,
  );
  const srcBuffer = offline.createBuffer(1, monoAtSr.length, sourceSampleRate);
  srcBuffer.copyToChannel(monoAtSr, 0);

  const srcNode = offline.createBufferSource();
  srcNode.buffer = srcBuffer;
  srcNode.connect(offline.destination);
  srcNode.start(0);

  const rendered = await offline.startRendering();
  const channel = rendered.getChannelData(0);
  const exact = new Float32Array(new ArrayBuffer(expectedLength16k * 4));
  exact.set(channel.subarray(0, Math.min(channel.length, expectedLength16k)));
  return exact;
}

export interface TimestampedAudioBufferLike {
  sampleRate: number;
  length: number;
  numberOfChannels: number;
  getChannelData: (channel: number) => Float32Array;
}

export interface TimestampedAudioChunk {
  buffer: TimestampedAudioBufferLike;
  timestamp: number;
}

/**
 * Places decoded audio packets from `mediabunny` AudioBufferSink into a contiguous
 * mono sample buffer anchored strictly to each packet's exact MP4 PTS (`wrapped.timestamp`),
 * eliminating MP4/AAC encoder priming and B-frame delay drift relative to video frames.
 */
export function assembleTimestampedChunksToMono(
  chunks: TimestampedAudioChunk[],
  trimStart: number,
  trimEnd: number,
): { monoAtSr: Float32Array<ArrayBuffer>; sampleRate: number; cutDuration: number } {
  const safeStart = Math.max(0, trimStart);
  const safeEnd = Math.max(safeStart + 0.1, trimEnd);
  const cutDuration = safeEnd - safeStart;
  const sourceSampleRate = Math.max(
    8000,
    chunks[0]?.buffer?.sampleRate || WHISPER_SAMPLE_RATE,
  );
  const outLen = Math.max(1, Math.round(cutDuration * sourceSampleRate));
  const monoAtSr = new Float32Array(new ArrayBuffer(outLen * 4));

  for (const chunk of chunks) {
    const buf = chunk.buffer;
    const chCount = Math.max(1, buf.numberOfChannels);
    const packetStartSample = Math.round(
      (chunk.timestamp - safeStart) * sourceSampleRate,
    );
    const len = buf.length;
    const channels: Float32Array[] = [];
    for (let ch = 0; ch < chCount; ch++) {
      channels.push(buf.getChannelData(ch));
    }

    const iStart = Math.max(0, -packetStartSample);
    const iEnd = Math.min(len, outLen - packetStartSample);
    for (let i = iStart; i < iEnd; i++) {
      let sum = 0;
      for (let ch = 0; ch < chCount; ch++) {
        sum += channels[ch][i];
      }
      monoAtSr[packetStartSample + i] = sum / chCount;
    }
  }

  return { monoAtSr, sampleRate: sourceSampleRate, cutDuration };
}

/**
 * Guaranteed Exact 16,000 Hz Mono Trimmed Audio Extraction (Zero MP4 A/V Drift):
 * 1. FIRST extracts `[trimStart, trimEnd]` via `mediabunny` (`Input` + `BlobSource` + `AudioBufferSink`),
 *    placing every decoded packet at its exact container PTS (`wrapped.timestamp - trimStart`) so
 *    MP4/AAC priming/edit-list offset matches video frames to the exact millisecond.
 * 2. Falls back to `AudioContext.decodeAudioData()` only if `AudioBufferSink` throws or the track
 *    cannot be demuxed directly.
 * 3. Resamples cleanly to exact `16,000 Hz` mono with length `Math.round(cutDuration * 16000)`.
 */
export async function extractTrimmedMono16k(
  source: File | Blob | string,
  trimStart: number,
  trimEnd: number,
  fallbackUrl?: string | null,
): Promise<{ mono16k: Float32Array<ArrayBuffer>; durationSec: number }> {
  let blobSourceForDemux: Blob | null = null;
  if (source instanceof Blob) {
    blobSourceForDemux = source;
  } else if (typeof source === 'string') {
    const bytes = await readSourceBytesWithFallback(source, fallbackUrl);
    blobSourceForDemux = new Blob([bytes], { type: 'video/mp4' });
  }

  if (blobSourceForDemux) {
    let demuxInput: Input | null = null;
    try {
      demuxInput = new Input({
        source: new BlobSource(blobSourceForDemux),
        formats: ALL_FORMATS,
      });
      const audioTrack = await demuxInput.getPrimaryAudioTrack();
      if (audioTrack) {
        const canDecode =
          typeof audioTrack.canDecode === 'function'
            ? await audioTrack.canDecode()
            : true;
        if (canDecode) {
          const trackDur = await audioTrack.computeDuration().catch(() => trimEnd);
          const safeStart = Math.max(0, Math.min(trimStart, Math.max(0.1, trackDur)));
          const safeEnd = Math.max(
            safeStart + 0.1,
            trackDur > 0.15 ? Math.min(trimEnd, trackDur) : trimEnd,
          );
          const chunks: TimestampedAudioChunk[] = [];
          const audioSink = new AudioBufferSink(audioTrack);
          for await (const wrapped of audioSink.buffers(
            Math.max(0, safeStart - 0.15),
            safeEnd + 0.1,
          )) {
            chunks.push({
              buffer: wrapped.buffer,
              timestamp: wrapped.timestamp,
            });
          }

          if (chunks.length > 0) {
            const { monoAtSr, sampleRate, cutDuration } =
              assembleTimestampedChunksToMono(chunks, safeStart, safeEnd);
            const expectedLength16k = Math.max(
              1,
              Math.round(cutDuration * WHISPER_SAMPLE_RATE),
            );
            const mono16k = await resampleMonoSliceToExact16k(
              monoAtSr,
              sampleRate,
              expectedLength16k,
            );
            return {
              mono16k,
              durationSec: mono16k.length / WHISPER_SAMPLE_RATE,
            };
          }
        }
      }
    } catch (err) {
      if (isNotReadableFileError(err)) {
        // Retry with fallbackUrl below if possible
      }
      // Fall back to AudioContext.decodeAudioData() below
    } finally {
      try {
        demuxInput?.dispose();
      } catch {
        // ignore
      }
    }
  }

  let rawBytes: ArrayBuffer | null = await readSourceBytesWithFallback(
    source,
    fallbackUrl,
  );

  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext })
      .webkitAudioContext;

  let audioCtx: AudioContext | null = null;
  let fullBuffer: AudioBuffer | null = null;
  let monoAtSr: Float32Array<ArrayBuffer> | null = null;
  let sourceSampleRate = WHISPER_SAMPLE_RATE;
  let cutDuration = 0.1;

  try {
    try {
      audioCtx = new AudioCtx({ sampleRate: WHISPER_SAMPLE_RATE });
    } catch {
      audioCtx = new AudioCtx();
    }

    fullBuffer = await audioCtx.decodeAudioData(rawBytes);
    rawBytes = null;

    const safeStart = Math.max(0, Math.min(trimStart, fullBuffer.duration));
    const safeEnd = Math.max(
      safeStart + 0.1,
      Math.min(trimEnd, fullBuffer.duration),
    );
    cutDuration = safeEnd - safeStart;
    sourceSampleRate = fullBuffer.sampleRate;

    const startIdx = Math.max(0, Math.floor(safeStart * sourceSampleRate));
    const endIdx = Math.min(
      fullBuffer.length,
      Math.ceil(safeEnd * sourceSampleRate),
    );
    const sliceLen = Math.max(1, endIdx - startIdx);
    const numChannels = Math.max(1, fullBuffer.numberOfChannels);

    monoAtSr = new Float32Array(new ArrayBuffer(sliceLen * 4));
    for (let ch = 0; ch < numChannels; ch++) {
      const chData = fullBuffer.getChannelData(ch);
      for (let i = 0; i < sliceLen; i++) {
        monoAtSr[i] += chData[startIdx + i] / numChannels;
      }
    }

    // Immediately release full decoded AudioBuffer & close AudioContext BEFORE resampling/Whisper
    fullBuffer = null;
  } finally {
    rawBytes = null;
    fullBuffer = null;
    if (audioCtx) {
      await audioCtx.close().catch(() => undefined);
      audioCtx = null;
    }
  }

  const expectedLength16k = Math.max(
    1,
    Math.round(cutDuration * WHISPER_SAMPLE_RATE),
  );
  const mono16k = await resampleMonoSliceToExact16k(
    monoAtSr!,
    sourceSampleRate,
    expectedLength16k,
  );
  monoAtSr = null;

  return {
    mono16k,
    durationSec: mono16k.length / WHISPER_SAMPLE_RATE,
  };
}

export const extractTrimmedAudio = extractTrimmedMono16k;

/**
 * Background-safe audio decode wrapper with timeout protection so slow or
 * corrupted audio tracks can never freeze playback or clip cutting.
 */
export async function decodeAudioWithTimeout(
  source: File | Blob | string,
  timeoutMs = 10_000,
  fallbackUrl?: string | null,
): Promise<AudioBuffer> {
  let timerId = 0;
  try {
    return await Promise.race([
      decodeAudioFromSource(
        source,
        isMobileOrLowRamDevice() ? WHISPER_SAMPLE_RATE : undefined,
        fallbackUrl,
      ),
      new Promise<AudioBuffer>((_, reject) => {
        timerId = window.setTimeout(
          () => reject(new Error('Audio waveform decoding timed out')),
          timeoutMs,
        );
      }),
    ]);
  } finally {
    if (timerId) window.clearTimeout(timerId);
  }
}

/**
 * Clean 16kHz Mono Whisper Audio Conditioning (ZERO harsh filters!):
 * - When `options.enabled` is ON: ONLY a super-gentle 80Hz high-pass rumble cut
 *   (Q=0.707) + safe peak normalization to 0.92 if not silent (`maxAbs > 0.008`).
 * - ZERO harsh EQ, ZERO low-pass, ZERO aggressive compressor, ZERO VAD chopping!
 * - When OFF: clean Safe Peak Normalized 16kHz raw mono straight to Whisper.
 */
export async function runVocalFocusDspOnMono16k(
  mono16k: Float32Array<ArrayBuffer>,
  options: VocalFocusOptions,
  createCleanedAudioBuffer = true,
): Promise<ProcessedAudioResult> {
  const frameCount = Math.max(1, mono16k.length);
  const clipDuration = frameCount / WHISPER_SAMPLE_RATE;

  let cleanedBuffer: AudioBuffer | null = null;

  if (options.enabled) {
    const offline = new OfflineAudioContext(1, frameCount, WHISPER_SAMPLE_RATE);
    const inputBuf = offline.createBuffer(1, frameCount, WHISPER_SAMPLE_RATE);
    inputBuf.copyToChannel(mono16k, 0);

    const source = offline.createBufferSource();
    source.buffer = inputBuf;

    // Gentle 80Hz high-pass rumble cut + +2.5dB vocal clarity boost at 2500Hz
    const highPass = offline.createBiquadFilter();
    highPass.type = 'highpass';
    highPass.frequency.value = 80;
    highPass.Q.value = 0.707;

    const vocalPresence = offline.createBiquadFilter();
    vocalPresence.type = 'peaking';
    vocalPresence.frequency.value = 2500;
    vocalPresence.Q.value = 1.0;
    vocalPresence.gain.value = 2.5;

    source.connect(highPass);
    highPass.connect(vocalPresence);
    vocalPresence.connect(offline.destination);
    source.start(0);

    const rendered = await offline.startRendering();
    const rawMono = rendered.getChannelData(0);

    // Safe Peak Normalization (0.92 ONLY if maxAbs > 0.008 — never amplifies silence!)
    const normalized = safePeakNormalize(rawMono, 0.92, 0.008);
    const rmsEnvelope = computeRmsEnvelope(
      normalized,
      WHISPER_SAMPLE_RATE,
      RMS_WINDOW_MS,
    );
    const vocalRms10ms = computeVocalBandRmsEnvelope(
      normalized,
      WHISPER_SAMPLE_RATE,
      VOCAL_BAND_RMS_WINDOW_MS,
    );

    if (createCleanedAudioBuffer) {
      cleanedBuffer = offline.createBuffer(
        1,
        normalized.length,
        WHISPER_SAMPLE_RATE,
      );
      cleanedBuffer.copyToChannel(normalized, 0);
    }

    return {
      samples16k: normalized,
      rmsEnvelope,
      vocalRms10ms,
      durationSec: clipDuration,
      windowMs: RMS_WINDOW_MS,
      cleanedBuffer,
    };
  }

  // Bypass mode: clean safe-peak-normalized 16kHz raw mono straight to Whisper
  const normalized = safePeakNormalize(mono16k, 0.92, 0.008);
  const rmsEnvelope = computeRmsEnvelope(
    normalized,
    WHISPER_SAMPLE_RATE,
    RMS_WINDOW_MS,
  );
  const vocalRms10ms = computeVocalBandRmsEnvelope(
    normalized,
    WHISPER_SAMPLE_RATE,
    VOCAL_BAND_RMS_WINDOW_MS,
  );

  return {
    samples16k: normalized,
    rmsEnvelope,
    vocalRms10ms,
    durationSec: clipDuration,
    windowMs: RMS_WINDOW_MS,
    cleanedBuffer: null,
  };
}

/**
 * Extracts & resamples an existing AudioBuffer (`trimStart` -> `trimEnd`) to EXACT 16,000 Hz Mono
 * via OfflineAudioContext, then runs the Whisper-safe vocal clarity chain.
 */
export async function processVocalFocusClip(
  audioBuffer: AudioBuffer,
  trimStart: number,
  trimEnd: number,
  options: VocalFocusOptions,
): Promise<ProcessedAudioResult> {
  const safeStart = Math.max(0, Math.min(trimStart, audioBuffer.duration));
  const safeEnd = Math.max(
    safeStart + 0.1,
    Math.min(trimEnd, audioBuffer.duration),
  );
  const cutDuration = safeEnd - safeStart;
  const sr = audioBuffer.sampleRate;
  const startIdx = Math.max(0, Math.floor(safeStart * sr));
  const endIdx = Math.min(audioBuffer.length, Math.ceil(safeEnd * sr));
  const sliceLen = Math.max(1, endIdx - startIdx);
  const numChannels = Math.max(1, audioBuffer.numberOfChannels);

  const monoAtSr = new Float32Array(new ArrayBuffer(sliceLen * 4));
  for (let ch = 0; ch < numChannels; ch++) {
    const chData = audioBuffer.getChannelData(ch);
    for (let i = 0; i < sliceLen; i++) {
      monoAtSr[i] += chData[startIdx + i] / numChannels;
    }
  }

  const expectedLength16k = Math.max(
    1,
    Math.round(cutDuration * WHISPER_SAMPLE_RATE),
  );
  const mono16k = await resampleMonoSliceToExact16k(
    monoAtSr,
    sr,
    expectedLength16k,
  );

  return runVocalFocusDspOnMono16k(
    mono16k,
    options,
    !isMobileOrLowRamDevice(),
  );
}

export interface TranscriptionWindow {
  start: number;
  end: number;
  index: number;
  total: number;
}

/**
 * Formats seconds into `m:ss` (e.g. `0:00`, `0:15`, `1:00`) or `m:ss.d` (e.g. `0:58.4`)
 * for crisp transcription progress and final coverage summaries.
 */
export function formatMinuteSecond(sec: number, showTenths = false): string {
  const safe = Math.max(0, Number.isFinite(sec) ? sec : 0);
  if (showTenths) {
    const totalTenths = Math.round(safe * 10);
    const mins = Math.floor(totalTenths / 600);
    const remTenths = totalTenths % 600;
    const secsStr = (remTenths / 10).toFixed(1).padStart(4, '0');
    return `${mins}:${secsStr}`;
  }
  const totalSecs = Math.round(safe);
  const mins = Math.floor(totalSecs / 60);
  const secsStr = String(totalSecs % 60).padStart(2, '0');
  return `${mins}:${secsStr}`;
}

/**
 * Computes maximum absolute amplitude of a PCM audio slice without allocating memory.
 */
export function computeSlicePeakAbs(slice: Float32Array): number {
  let maxAbs = 0;
  for (let i = 0; i < slice.length; i++) {
    const abs = Math.abs(slice[i]);
    if (abs > maxAbs) maxAbs = abs;
  }
  return maxAbs;
}

/**
 * Builds deterministic overlapping sequential transcription windows covering `[0, durationSec]`.
 * Default: `15.0s` window size with `13.5s` step (`1.5s` overlap between consecutive windows)
 * so Whisper decodes full 60s–90s clips reliably without Transformers.js internal 10–20s stalls.
 */
export function buildSequentialTranscriptionWindows(
  durationSec: number,
  windowSec = WHISPER_WINDOW_SEC,
  stepSec = WHISPER_STEP_SEC,
): TranscriptionWindow[] {
  const safeDur = Math.max(0.1, Number.isFinite(durationSec) ? durationSec : 0.1);
  const safeWin = Math.max(1.0, windowSec);
  const safeStep = Math.max(0.5, Math.min(safeWin, stepSec));

  const raw: Array<{ start: number; end: number }> = [];
  let cursor = 0;

  while (cursor < safeDur - 0.001) {
    const end = Math.min(safeDur, Number((cursor + safeWin).toFixed(3)));
    raw.push({
      start: Number(cursor.toFixed(3)),
      end: Number(end.toFixed(3)),
    });
    if (end >= safeDur - 0.001) {
      break;
    }
    cursor = Number((cursor + safeStep).toFixed(3));
  }

  if (raw.length === 0) {
    raw.push({ start: 0, end: Number(safeDur.toFixed(3)) });
  }

  const total = raw.length;
  return raw.map((w, index) => ({
    start: w.start,
    end: w.end,
    index,
    total,
  }));
}

/**
 * Normalizes a word token for case-insensitive, punctuation-free overlap seam deduplication.
 */
export function normalizeWordForSeamDedup(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\u0900-\u097F]/g, '')
    .trim();
}

/**
 * Stitches words from consecutive overlapping windows (`prevWindowEnd` > `nextWindowStart`):
 * 1. Computes overlap midpoint `seam = (nextWindowStart + prevWindowEnd) / 2`.
 * 2. Keeps words from the previous window whose center `(start + end) / 2 <= seam`,
 *    and words from the next window whose center `(start + end) / 2 > seam`.
 * 3. Deduplicates the seam boundary if the first kept word of the next window matches
 *    the last kept word of the previous window (case-insensitive, stripped punctuation)
 *    within `0.5s` so no word doubles at a window boundary.
 */
export function stitchOverlappingWindowWords(
  existingWords: WordToken[],
  incomingWords: WordToken[],
  prevWindowEnd: number,
  nextWindowStart: number,
): WordToken[] {
  if (existingWords.length === 0) {
    return incomingWords.map((w) => ({ ...w }));
  }
  if (incomingWords.length === 0) {
    return existingWords.map((w) => ({ ...w }));
  }

  let left: WordToken[];
  let right: WordToken[];

  if (prevWindowEnd > nextWindowStart) {
    const seam = (nextWindowStart + prevWindowEnd) / 2;
    left = existingWords
      .filter((w) => (w.start + w.end) / 2 <= seam)
      .map((w) => ({ ...w }));
    right = incomingWords
      .filter((w) => (w.start + w.end) / 2 > seam)
      .map((w) => ({ ...w }));
  } else {
    left = existingWords.map((w) => ({ ...w }));
    right = incomingWords.map((w) => ({ ...w }));
  }

  if (left.length > 0 && right.length > 0) {
    const lastLeft = left[left.length - 1];
    const firstRight = right[0];
    const normLeft = normalizeWordForSeamDedup(lastLeft.text);
    const normRight = normalizeWordForSeamDedup(firstRight.text);
    const withinHalfSecond =
      Math.abs(firstRight.start - lastLeft.start) <= 0.5 ||
      Math.abs(firstRight.start - lastLeft.end) <= 0.5;

    if (normLeft.length > 0 && normLeft === normRight && withinHalfSecond) {
      right.shift();
    }
  }

  return [...left, ...right];
}

/**
 * Vocal-Onset Micro-Snap (15ms RMS resolution, ±120ms search window):
 * After Whisper returns word-level `[start, end]` timestamps, inspects the 15ms vocal RMS
 * energy curve within ±120ms of each word's start timestamp and gently snaps the start time
 * to the actual voice onset peak—eliminating typical 80–150ms early/late Whisper sync jitter
 * while preserving strict monotonicity and never shifting into silence.
 */
export function snapWordsToVocalOnsetsMicro(
  words: WordToken[],
  audio16k: Float32Array,
  clipDuration: number,
  windowMs = VOCAL_ONSET_RMS_WINDOW_MS,
  radiusMs = VOCAL_ONSET_SEARCH_RADIUS_MS,
): WordToken[] {
  if (!words.length) return [];
  if (!audio16k.length) return enforceMonotonicTimestamps(words, clipDuration);

  const rms15 = computeRmsEnvelope(audio16k, WHISPER_SAMPLE_RATE, windowMs);
  if (rms15.length < 3) return enforceMonotonicTimestamps(words, clipDuration);

  const windowSec = windowMs / 1000;
  const searchRadiusFrames = Math.max(1, Math.round(radiusMs / windowMs));

  const snapped = words.map((w, idx) => {
    const targetFrame = Math.max(
      1,
      Math.min(rms15.length - 1, Math.round(w.start / windowSec)),
    );
    const minFrame = Math.max(1, targetFrame - searchRadiusFrames);
    const maxFrame = Math.min(rms15.length - 1, targetFrame + searchRadiusFrames);

    let localPeak = 0;
    for (let f = minFrame; f <= maxFrame; f++) {
      if (rms15[f] > localPeak) localPeak = rms15[f];
    }

    // Do not snap inside quiet/silent passages
    if (localPeak < 0.015) {
      return { ...w };
    }

    const energyFloor = localPeak * 0.18;
    let bestFrame = targetFrame;
    let bestScore = -Infinity;

    for (let f = minFrame; f <= maxFrame; f++) {
      const energy = rms15[f];
      if (energy < energyFloor) continue;
      const rise = Math.max(0, energy - rms15[f - 1]);
      // Favor crisp positive vocal onset rise while gently preferring proximity to Whisper timestamp
      const distPenalty = Math.abs(f - targetFrame) * 0.0025;
      const score = rise * 2.0 + energy * 0.45 - distPenalty;
      if (score > bestScore) {
        bestScore = score;
        bestFrame = f;
      }
    }

    if (bestScore <= 0.012) {
      return { ...w };
    }

    const candidateStart = bestFrame * windowSec;
    const minAllowed =
      idx === 0
        ? Math.max(0, w.start - radiusMs / 1000)
        : Math.max(words[idx - 1].start + 0.04, w.start - radiusMs / 1000);
    const maxAllowed = Math.min(
      Math.max(w.start, w.end - 0.04),
      w.start + radiusMs / 1000,
    );
    const clampedStart = Math.max(minAllowed, Math.min(maxAllowed, candidateStart));

    return {
      ...w,
      start: Number(clampedStart.toFixed(3)),
    };
  });

  return enforceMonotonicTimestamps(snapped, clipDuration);
}

export interface CloudTranscriptSegment {
  id: number;
  start: number;
  end: number;
  text: string;
  avgLogProb?: number;
  words?: Array<{
    word: string;
    start: number;
    end: number;
    confidence?: number;
  }>;
}

export interface CloudWavChunk {
  index: number;
  total: number;
  startSample: number;
  endSample: number;
  chunkStartSec: number;
  chunkDurationSec: number;
  samples16k: Float32Array<ArrayBuffer>;
}

/**
 * Slices clips longer than `maxChunkSec` (28s) cleanly into `<= 28s` 16kHz WAV slices
 * at the quietest 10ms vocal-band (300Hz–3000Hz) valley so Cloudflare ASR stays fast
 * and zero-drift. Every returned word can then add exact `chunkStartSec = startSample / 16000`.
 */
export function buildCloudWavChunks(
  samples16k: Float32Array,
  vocalRms10ms: Float32Array | null | undefined,
  durationSec: number,
  maxChunkSec = CLOUD_WAV_MAX_CHUNK_SEC,
  minChunkSec = CLOUD_WAV_MIN_CHUNK_SEC,
  rmsWindowMs = VOCAL_BAND_RMS_WINDOW_MS,
): CloudWavChunk[] {
  const totalSamples = samples16k.length;
  const maxSamples = Math.max(WHISPER_SAMPLE_RATE, Math.round(maxChunkSec * WHISPER_SAMPLE_RATE));
  if (totalSamples <= maxSamples || durationSec <= maxChunkSec) {
    const copy = new Float32Array(new ArrayBuffer(totalSamples * 4));
    copy.set(samples16k);
    return [
      {
        index: 0,
        total: 1,
        startSample: 0,
        endSample: totalSamples,
        chunkStartSec: 0,
        chunkDurationSec: totalSamples / WHISPER_SAMPLE_RATE,
        samples16k: copy,
      },
    ];
  }

  const envelope =
    vocalRms10ms && vocalRms10ms.length > 0
      ? vocalRms10ms
      : computeVocalBandRmsEnvelope(samples16k, WHISPER_SAMPLE_RATE, rmsWindowMs);
  const windowSec = rmsWindowMs / 1000;
  const minSamples = Math.max(
    WHISPER_SAMPLE_RATE,
    Math.min(maxSamples - WHISPER_SAMPLE_RATE, Math.round(minChunkSec * WHISPER_SAMPLE_RATE)),
  );
  const frameSamples = Math.max(1, Math.round(windowSec * WHISPER_SAMPLE_RATE));

  const ranges: Array<{ startSample: number; endSample: number }> = [];
  let cursorSample = 0;

  while (cursorSample < totalSamples) {
    const remaining = totalSamples - cursorSample;
    if (remaining <= maxSamples) {
      ranges.push({ startSample: cursorSample, endSample: totalSamples });
      break;
    }

    const searchFromFrame = Math.min(
      envelope.length - 1,
      Math.floor((cursorSample + minSamples) / frameSamples),
    );
    const searchToFrame = Math.min(
      envelope.length - 1,
      Math.floor((cursorSample + maxSamples) / frameSamples),
    );

    let bestFrame = searchToFrame;
    let lowestEnergy = Infinity;

    for (let f = searchFromFrame; f <= searchToFrame; f++) {
      let sum = 0;
      let count = 0;
      for (
        let k = Math.max(searchFromFrame, f - 4);
        k <= Math.min(searchToFrame, f + 4);
        k++
      ) {
        sum += envelope[k];
        count++;
      }
      const avg = sum / Math.max(1, count);
      if (avg < lowestEnergy) {
        lowestEnergy = avg;
        bestFrame = f;
      }
    }

    let splitSample = Math.min(
      cursorSample + maxSamples,
      Math.max(cursorSample + minSamples, bestFrame * frameSamples),
    );
    if (totalSamples - splitSample < WHISPER_SAMPLE_RATE * 2) {
      splitSample = totalSamples;
    }
    ranges.push({ startSample: cursorSample, endSample: splitSample });
    cursorSample = splitSample;
  }

  return ranges.map((r, index) => {
    const sliceLen = Math.max(1, r.endSample - r.startSample);
    const slice = new Float32Array(new ArrayBuffer(sliceLen * 4));
    slice.set(samples16k.subarray(r.startSample, r.endSample));
    return {
      index,
      total: ranges.length,
      startSample: r.startSample,
      endSample: r.endSample,
      chunkStartSec: r.startSample / WHISPER_SAMPLE_RATE,
      chunkDurationSec: sliceLen / WHISPER_SAMPLE_RATE,
      samples16k: slice,
    };
  });
}

export interface MediaClockInput {
  mediaTime: number;
  perfTime: number;
  nowPerf: number;
  playbackRate: number;
  isPlaying: boolean;
  rawCurrentTime: number;
  lastRawTime: number;
  maxLeadSec?: number;
}

/**
 * 60fps Sub-Frame Interpolated Media Clock:
 * Anchors to exact `<video>.currentTime` whenever the browser advances or seeks it,
 * and smoothly interpolates between ~250ms HTMLVideoElement timeupdate ticks using
 * `performance.now() * playbackRate` (clamped at +0.30s so captions never race ahead on stalls).
 */
export function computeInterpolatedMediaTime(input: MediaClockInput): {
  preciseVideoTime: number;
  nextMediaTime: number;
  nextPerfTime: number;
  nextLastRawTime: number;
} {
  const {
    mediaTime,
    perfTime,
    nowPerf,
    playbackRate,
    isPlaying,
    rawCurrentTime,
    lastRawTime,
    maxLeadSec = 0.3,
  } = input;
  const safeRaw = Number.isFinite(rawCurrentTime) ? Math.max(0, rawCurrentTime) : 0;
  const rate = Number.isFinite(playbackRate) && playbackRate > 0 ? playbackRate : 1;

  if (!isPlaying) {
    return {
      preciseVideoTime: safeRaw,
      nextMediaTime: safeRaw,
      nextPerfTime: nowPerf,
      nextLastRawTime: safeRaw,
    };
  }

  if (Math.abs(safeRaw - lastRawTime) > 0.0005 || perfTime <= 0) {
    return {
      preciseVideoTime: safeRaw,
      nextMediaTime: safeRaw,
      nextPerfTime: nowPerf,
      nextLastRawTime: safeRaw,
    };
  }

  const elapsedSec = Math.max(0, ((nowPerf - perfTime) / 1000) * rate);
  const clampedLead = Math.min(elapsedSec, maxLeadSec);
  return {
    preciseVideoTime: mediaTime + clampedLead,
    nextMediaTime: mediaTime,
    nextPerfTime: perfTime,
    nextLastRawTime: lastRawTime,
  };
}

/**
 * Aligns proofread Cloudflare Whisper Stage-2 segments into millisecond-accurate
 * WordTokens by:
 * 1. Clamping `seg.end = Math.min(seg.end, nextSeg.start - 0.02)` so early/trailing
 *    sentence bleed never leaks into the next line.
 * 2. Shrinking `[seg.start, seg.end]` tightly inward onto the 10ms 300Hz–3000Hz
 *    vocal-band RMS energy bounds + anchoring words to >= 90ms vocal energy dips.
 * 3. Snapping starts gently to local vocal energy onsets and propagating `avgLogProb`.
 */
export function alignCloudWhisperSegmentsToWords(
  segments: CloudTranscriptSegment[],
  audio16k: Float32Array,
  clipDuration: number,
  windowMs = VOCAL_BAND_RMS_WINDOW_MS,
): WordToken[] {
  if (!segments.length) return [];
  const safeDur = Math.max(0.2, clipDuration);
  const rmsVocal = audio16k.length
    ? computeVocalBandRmsEnvelope(audio16k, WHISPER_SAMPLE_RATE, windowMs)
    : new Float32Array(Math.max(4, Math.ceil((safeDur * 1000) / windowMs))).fill(0.5);

  const rawTokens: WordToken[] = [];
  for (let sIdx = 0; sIdx < segments.length; sIdx++) {
    const seg = segments[sIdx];
    const cleanText = seg.text.trim();
    if (!cleanText) continue;

    const segStart = Math.max(0, seg.start);
    const nextSegStart =
      sIdx + 1 < segments.length
        ? Math.max(segStart + 0.14, segments[sIdx + 1].start - 0.02)
        : safeDur;
    const clampedSegEnd = Math.min(
      safeDur,
      Math.max(segStart + 0.12, seg.end),
      nextSegStart,
    );

    const segWords = alignWordsToSegmentEnergy(
      cleanText,
      segStart,
      clampedSegEnd,
      rmsVocal,
      windowMs,
      `cf-s${sIdx}`,
    );

    for (const w of segWords) {
      rawTokens.push({
        ...w,
        ...(typeof seg.avgLogProb === 'number' ? { avgLogProb: seg.avgLogProb } : {}),
      });
    }
  }

  if (!rawTokens.length) return [];
  return audio16k.length
    ? snapWordsToVocalOnsetsMicro(rawTokens, audio16k, safeDur, VOCAL_ONSET_RMS_WINDOW_MS)
    : enforceMonotonicTimestamps(rawTokens, safeDur);
}

/**
 * Maps proofread Nova-3 segments back onto native millisecond word timestamps
 * (and per-word `confidence` scores) returned by Deepgram Nova-3.
 */
export function mapNovaWordsFromProofreadSegments(
  segments: CloudTranscriptSegment[],
  clipDuration: number,
): WordToken[] {
  const safeDur = Math.max(0.2, clipDuration);
  const out: WordToken[] = [];

  for (let sIdx = 0; sIdx < segments.length; sIdx++) {
    const seg = segments[sIdx];
    const textTokens = seg.text
      .trim()
      .split(/\s+/)
      .filter((t) => t.length > 0);
    if (!textTokens.length) continue;

    const nativeWords = Array.isArray(seg.words) ? seg.words : [];

    if (nativeWords.length === textTokens.length) {
      // Exact 1:1 native millisecond timestamp + confidence preservation
      for (let i = 0; i < textTokens.length; i++) {
        const nw = nativeWords[i];
        out.push({
          id: `nova-${sIdx}-${i}-${Math.round(nw.start * 1000)}`,
          text: textTokens[i],
          start: nw.start,
          end: Math.max(nw.start + 0.04, nw.end),
          ...(typeof nw.confidence === 'number' ? { confidence: nw.confidence } : {}),
        });
      }
    } else if (nativeWords.length > 0) {
      // Proofreader merged/split words inside segment: interpolate across native span
      const spanStart = nativeWords[0].start;
      const spanEnd = Math.max(
        spanStart + 0.12,
        nativeWords[nativeWords.length - 1].end,
      );
      const minConf = nativeWords.reduce(
        (acc, nw) =>
          typeof nw.confidence === 'number' ? Math.min(acc, nw.confidence) : acc,
        1.0,
      );
      const weights = textTokens.map((t) => countSyllables(t) + Math.min(6, t.length) * 0.1);
      const totalWeight = weights.reduce((a, b) => a + b, 0) || 1;
      const spanDur = spanEnd - spanStart;

      let cursor = spanStart;
      for (let i = 0; i < textTokens.length; i++) {
        const dur = spanDur * (weights[i] / totalWeight);
        const wStart = cursor;
        const wEnd = i === textTokens.length - 1 ? spanEnd : cursor + dur;
        out.push({
          id: `nova-${sIdx}-${i}-${Math.round(wStart * 1000)}`,
          text: textTokens[i],
          start: wStart,
          end: Math.max(wStart + 0.04, wEnd),
          ...(minConf < 1.0 ? { confidence: minConf } : {}),
        });
        cursor = wEnd;
      }
    } else {
      const dummyRms = new Float32Array(
        Math.max(4, Math.ceil((safeDur * 1000) / VOCAL_ONSET_RMS_WINDOW_MS)),
      ).fill(0.5);
      out.push(
        ...alignWordsToSegmentEnergy(
          textTokens.join(' '),
          seg.start,
          seg.end,
          dummyRms,
          VOCAL_ONSET_RMS_WINDOW_MS,
          `nova-${sIdx}`,
        ),
      );
    }
  }

  return enforceMonotonicTimestamps(out, safeDur);
}
