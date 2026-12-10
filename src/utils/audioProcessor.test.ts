import test from 'node:test';
import assert from 'node:assert/strict';
import {
  alignCloudWhisperSegmentsToWords,
  alignScriptToClipAudio,
  alignWordsToSegmentEnergy,
  ANDROID_FILE_ACCESS_ERROR_MESSAGE,
  applyVadNoiseFloorSuppression,
  assembleTimestampedChunksToMono,
  buildCloudWavChunks,
  buildSequentialTranscriptionWindows,
  computeInterpolatedMediaTime,
  computeRmsEnvelope,
  computeSlicePeakAbs,
  computeVocalBandRmsEnvelope,
  createFallbackWaveformPeaks,
  detachUploadedFileToMemory,
  detectSpeechSegments,
  encodeWavMono16,
  enforceMonotonicTimestamps,
  extractWaveformPeaks,
  FileAccessLostError,
  formatMinuteSecond,
  isNotReadableFileError,
  mapNovaWordsFromProofreadSegments,
  MOBILE_LARGE_FILE_BYTES,
  MOBILE_MAX_CLIP_SEC,
  parseWhisperChunksToWords,
  readSourceBytesWithFallback,
  safePeakNormalize,
  shouldResetPlaybackToTrimStart,
  snapWordsToVocalOnsetsMicro,
  splitAudioIntoSpeechWindows,
  splitPhraseWithEnergyGuidance,
  stitchOverlappingWindowWords,
  VOCAL_BAND_RMS_WINDOW_MS,
  WHISPER_SAMPLE_RATE,
  WHISPER_SILENCE_PEAK,
  WHISPER_STEP_SEC,
  WHISPER_WINDOW_SEC,
} from './audioProcessor';

test('safePeakNormalize scales audible peak to 0.92 and never amplifies silence', () => {
  const silent = new Float32Array([0.002, -0.003, 0.001, -0.004]);
  const silentOut = safePeakNormalize(silent, 0.92, 0.008);
  assert.ok(Math.abs(silentOut[1]) < 0.005);

  const audible = new Float32Array([0.1, -0.23, 0.05]);
  const audibleOut = safePeakNormalize(audible, 0.92, 0.008);
  assert.ok(Math.abs(Math.abs(audibleOut[1]) - 0.92) < 0.001);
});

test('splitAudioIntoSpeechWindows keeps <=25s clips single-window and splits longer clips at pauses', () => {
  const shortRms = new Float32Array(1000).fill(0.5); // 20s @ 20ms
  const shortWins = splitAudioIntoSpeechWindows(shortRms, 20.0, 20, 25, 15);
  assert.equal(shortWins.length, 1);
  assert.equal(shortWins[0].start, 0);
  assert.equal(shortWins[0].end, 20);

  // 52s clip (2600 frames) with clear quiet pauses around 20s (frame 1000) and 40s (frame 2000)
  const longRms = new Float32Array(2600).fill(0.6);
  for (let f = 995; f <= 1005; f++) longRms[f] = 0.01;
  for (let f = 1995; f <= 2005; f++) longRms[f] = 0.01;
  const longWins = splitAudioIntoSpeechWindows(longRms, 52.0, 20, 25, 15);
  assert.equal(longWins.length, 3);
  for (const w of longWins) {
    assert.ok(w.end - w.start <= 25.01, `Window too long: ${w.end - w.start}`);
  }
  assert.ok(Math.abs(longWins[0].end - 20.0) < 0.25);
  assert.equal(longWins[longWins.length - 1].end, 52);
});

test('parseWhisperChunksToWords handles null end timestamps, filters hallucinations/punctuation, and applies window offset', () => {
  const rms = new Float32Array(500).fill(0.5);
  const chunks = [
    { text: ' [Music] ', timestamp: [0.0, 0.5] as [number | null, number | null] },
    { text: ' Bhai ', timestamp: [0.6, null] as [number | null, number | null] },
    { text: '...', timestamp: [0.9, 1.0] as [number | null, number | null] },
    { text: ' dekho ', timestamp: [1.1, 1.5] as [number | null, number | null] },
    { text: ' clutch ', timestamp: [1.6, null] as [number | null, number | null] },
  ];

  const words = parseWhisperChunksToWords(chunks, undefined, 10.0, 15.0, rms, 20, 'w0');
  assert.equal(words.length, 3);
  assert.deepEqual(
    words.map((w) => w.text),
    ['Bhai', 'dekho', 'clutch'],
  );
  // Offset by +10.0s window start
  assert.equal(words[0].start, 10.6);
  // Null end filled from next chunk's start (10.0 + 0.9 or 10.0 + 1.1)
  assert.ok(words[0].end > 10.6 && words[0].end <= 11.1);
  // Final null end filled as start + 0.35s
  assert.equal(words[2].start, 11.6);
  assert.equal(words[2].end, 11.95);
});

test('parseWhisperChunksToWords merges BPE subwords without leading whitespace, strips [BLANK_AUDIO]/(Music)/♪, and clamps to clip bounds', () => {
  const rms = new Float32Array(250).fill(0.5);
  const chunks = [
    { text: '[BLANK_AUDIO]', timestamp: [0.0, 0.2] as [number | null, number | null] },
    { text: ' (Music) ', timestamp: [0.2, 0.4] as [number | null, number | null] },
    { text: ' ♪ ', timestamp: [0.4, 0.5] as [number | null, number | null] },
    { text: ' head', timestamp: [0.6, 0.9] as [number | null, number | null] },
    { text: 'shot', timestamp: [0.9, 1.25] as [number | null, number | null] },
    { text: ' kha', timestamp: [1.4, 1.65] as [number | null, number | null] },
    { text: 'tar', timestamp: [1.65, 1.9] as [number | null, number | null] },
    { text: 'nak', timestamp: [1.9, 2.2] as [number | null, number | null] },
    { text: ' clutch', timestamp: [4.7, 9.5] as [number | null, number | null] },
  ];

  const words = parseWhisperChunksToWords(chunks, undefined, 0, 5.0, rms, 20, 'bpe');
  assert.deepEqual(
    words.map((w) => w.text),
    ['headshot', 'khatarnak', 'clutch'],
  );
  assert.equal(words[0].start, 0.6);
  assert.equal(words[0].end, 1.25);
  assert.equal(words[1].start, 1.4);
  assert.equal(words[1].end, 2.2);
  // Clamped strictly to [0, 5.0]
  assert.ok(words[2].end <= 5.0, `expected clamped end <= 5.0, got ${words[2].end}`);
});

test('computeRmsEnvelope and VAD suppress quiet noise floors while keeping vocal bursts', () => {
  const sampleRate = 16000;
  const samples = new Float32Array(sampleRate); // 1 second
  // First 0.4s: quiet noise floor (0.002)
  for (let i = 0; i < 6400; i++) samples[i] = 0.002 * Math.sin(i);
  // 0.5s..0.8s: loud speech burst (0.75)
  for (let i = 8000; i < 12800; i++) samples[i] = 0.75 * Math.sin(i * 0.2);

  const rms = computeRmsEnvelope(samples, sampleRate, 20);
  assert.equal(rms.length, 50);
  assert.ok(rms[2] < 0.01);
  assert.ok(rms[30] > 0.4);

  const gated = applyVadNoiseFloorSuppression(samples, rms, sampleRate, 20, false);
  // Early quiet floor must be zeroed
  assert.equal(gated[100], 0);
  // Loud speech burst must remain non-zero with preserved energy
  let burstPeak = 0;
  for (let i = 8500; i < 9500; i++) {
    burstPeak = Math.max(burstPeak, Math.abs(gated[i]));
  }
  assert.ok(burstPeak > 0.7);
});

test('detectSpeechSegments skips silent intros/outros and splits long speech blocks cleanly under 8s', () => {
  // 16s clip at 20ms per frame => 800 frames
  const rms = new Float32Array(800);
  // 0..1.5s (frames 0..75): silent intro
  // 1.5s..4.0s (frames 75..200): speech block 1
  for (let f = 75; f < 200; f++) rms[f] = 0.6;
  // 4.0s..5.0s (frames 200..250): 1.0s silence pause
  // 5.0s..15.0s (frames 250..750): 10s continuous speech with quiet valley around 10.0s (frame 500)
  for (let f = 250; f < 750; f++) rms[f] = 0.65;
  for (let f = 497; f <= 503; f++) rms[f] = 0.08; // valley at 10.0s
  // 15.0s..16.0s: silent outro

  const segments = detectSpeechSegments(rms, 16.0, 20);
  assert.ok(segments.length >= 3, `Expected >= 3 segments, got ${segments.length}`);
  // Silent intro skipped (1.5s - 0.12s padding = ~1.38s)
  assert.ok(segments[0].start >= 1.2 && segments[0].start <= 1.5);
  // Every segment must be <= 8.3s (8s max + padding)
  for (const s of segments) {
    assert.ok(s.end - s.start <= 8.35, `Segment too long: ${s.end - s.start}`);
    assert.ok(s.end > s.start);
  }
});

test('alignWordsToSegmentEnergy trims leading/trailing silence, anchors internal pauses, and weights syllables', () => {
  // 3.0s segment => 150 frames @ 20ms
  const rms = new Float32Array(150);
  // Leading silence: 0.00s..0.40s (frames 0..20)
  // Island 1: 0.40s..1.10s (frames 20..55)
  for (let f = 20; f < 55; f++) rms[f] = 0.7;
  // Internal mini-pause: 1.10s..1.40s (frames 55..70, 300ms dip)
  // Island 2: 1.40s..2.50s (frames 70..125)
  for (let f = 70; f < 125; f++) rms[f] = 0.8;
  // Trailing silence: 2.50s..3.00s (frames 125..150)

  const words = alignWordsToSegmentEnergy(
    'ka headshot insane',
    0.0,
    3.0,
    rms,
    20,
    'test',
  );

  assert.equal(words.length, 3);
  // First word trimmed away leading silence (~0.40s, not 0.00s)
  assert.ok(words[0].start >= 0.32 && words[0].start <= 0.5, `start=${words[0].start}`);
  // Last word trimmed away trailing silence (~2.50s, not 3.00s)
  assert.ok(words[2].end <= 2.62 && words[2].end >= 2.35, `end=${words[2].end}`);
  // Internal pause anchored: word 1 starts near or after island 2 onset (1.40s)
  assert.ok(words[1].start >= words[0].end);
  assert.ok(words[2].start >= words[1].end);
});

test('alignScriptToClipAudio aligns pasted script strictly across voiced segments', () => {
  const rms = new Float32Array(200); // 4.0s
  for (let f = 25; f < 85; f++) rms[f] = 0.7; // 0.5s..1.7s
  for (let f = 120; f < 180; f++) rms[f] = 0.75; // 2.4s..3.6s

  const words = alignScriptToClipAudio(
    'Bhai dekho kya insane clutch',
    rms,
    4.0,
    20,
  );
  assert.equal(words.length, 5);
  assert.ok(words[0].start >= 0.35);
  assert.ok(words[words.length - 1].end <= 3.75);
  for (let i = 1; i < words.length; i++) {
    assert.ok(words[i].start >= words[i - 1].end);
  }
});

test('splitPhraseWithEnergyGuidance produces strictly monotonic, non-overlapping tokens', () => {
  const rms = new Float32Array(100);
  rms[5] = 0.8;
  rms[25] = 0.75;
  rms[55] = 0.9;

  const words = splitPhraseWithEnergyGuidance(
    'Bhai yeh clutch dekho',
    0.1,
    1.8,
    rms,
    20,
  );
  assert.equal(words.length, 4);
  for (let i = 0; i < words.length; i++) {
    assert.ok(words[i].end > words[i].start);
    if (i > 0) {
      assert.ok(words[i].start >= words[i - 1].end);
    }
  }
});

test('enforceMonotonicTimestamps clamps out-of-bounds and fixes overlaps', () => {
  const messy = [
    { id: '1', text: 'One', start: -0.5, end: 1.5 },
    { id: '2', text: 'Two', start: 1.2, end: 2.5 },
    { id: '3', text: 'Three', start: 2.4, end: 10.0 },
  ];
  const clean = enforceMonotonicTimestamps(messy, 3.0);
  assert.equal(clean[0].start, 0);
  assert.ok(clean[0].end <= clean[1].start);
  assert.ok(clean[1].end <= clean[2].start);
  assert.ok(clean[2].end <= 3.0);
});

test('extractWaveformPeaks normalizes to [0..1] and encodeWavMono16 writes RIFF/WAVE header', () => {
  const signal = new Float32Array(1600);
  for (let i = 0; i < signal.length; i++) signal[i] = Math.sin(i * 0.1) * 0.5;
  const peaks = extractWaveformPeaks(signal, 64);
  assert.equal(peaks.length, 64);
  assert.ok(Math.max(...peaks) <= 1.0001 && Math.max(...peaks) >= 0.95);

  const wav = encodeWavMono16(signal, 16000);
  assert.equal(wav.byteLength, 44 + signal.length * 2);
  const view = new DataView(wav);
  const riff = String.fromCharCode(
    view.getUint8(0),
    view.getUint8(1),
    view.getUint8(2),
    view.getUint8(3),
  );
  assert.equal(riff, 'RIFF');
});

test('shouldResetPlaybackToTrimStart prevents stuck resets when trimEnd is uninitialized or too close', () => {
  assert.equal(shouldResetPlaybackToTrimStart(0, 0, 0), false);
  assert.equal(shouldResetPlaybackToTrimStart(0.1, 0, 0.1), false);
  assert.equal(shouldResetPlaybackToTrimStart(10, 0, NaN), false);
  assert.equal(shouldResetPlaybackToTrimStart(4.0, 2.0, 10.0), false);
  assert.equal(shouldResetPlaybackToTrimStart(9.975, 2.0, 10.0), true);
  assert.equal(shouldResetPlaybackToTrimStart(10.0, 2.0, 10.0), true);
});

test('createFallbackWaveformPeaks returns bounded non-zero visual bars', () => {
  const peaks = createFallbackWaveformPeaks(180);
  assert.equal(peaks.length, 180);
  for (let i = 0; i < peaks.length; i++) {
    assert.ok(peaks[i] >= 0.12 && peaks[i] <= 0.65);
  }
});

test('detachUploadedFileToMemory clones bytes into a permanent browser-owned File/Blob and guards >150MB mobile clips', async () => {
  const payload = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
  const rawFile = new File([payload], 'gameplay.mp4', {
    type: 'video/mp4',
    lastModified: 1700000000000,
  });

  const detached = await detachUploadedFileToMemory(rawFile, true);
  assert.notEqual(detached.safeFile, rawFile);
  assert.equal(detached.memoryWarning, null);
  assert.equal(detached.safeFile.name, 'gameplay.mp4');
  assert.equal(detached.safeFile.type, 'video/mp4');
  assert.equal(detached.safeFile.lastModified, 1700000000000);
  const detachedBytes = new Uint8Array(await detached.safeFile.arrayBuffer());
  assert.deepEqual(Array.from(detachedBytes), [1, 2, 3, 4, 5, 6, 7, 8]);

  // Mobile >150MB safeguard avoids cloning massive buffers into RAM and emits a gentle warning
  const fakeHugeFile = {
    name: 'long-stream.mp4',
    type: 'video/mp4',
    size: MOBILE_LARGE_FILE_BYTES + 1024,
    lastModified: 1700000000000,
    arrayBuffer: async () => {
      throw new Error('Should not eagerly allocate >150MB on mobile');
    },
  } as unknown as File;

  const mobileLarge = await detachUploadedFileToMemory(fakeHugeFile, true);
  assert.equal(mobileLarge.safeFile, fakeHugeFile);
  assert.ok(mobileLarge.memoryWarning?.includes('100 MB'));
});

test('readSourceBytesWithFallback falls back to fetch(videoUrl) on NotReadableError and surfaces friendly message if cloud/Drive file also fails', async () => {
  const originalFetch = globalThis.fetch;
  try {
    const expiredFile = {
      arrayBuffer: async () => {
        throw new DOMException(
          'The requested file could not be read, typically due to permission problems that have occurred after a reference to a file was acquired.',
          'NotReadableError',
        );
      },
    } as unknown as File;

    assert.equal(
      isNotReadableFileError(
        new DOMException('could not be read', 'NotReadableError'),
      ),
      true,
    );

    // 1. Automatic fallback to fetch(videoUrl) succeeds
    globalThis.fetch = (async () =>
      new Response(new Uint8Array([9, 8, 7, 6]))) as typeof fetch;

    const recovered = await readSourceBytesWithFallback(
      expiredFile,
      'blob:https://clipcraft.local/test',
    );
    assert.deepEqual(Array.from(new Uint8Array(recovered)), [9, 8, 7, 6]);

    // 2. When BOTH fail (e.g. cloud-only Drive video), throws clean FileAccessLostError with exact friendly copy
    globalThis.fetch = (async () => {
      throw new DOMException('NotReadableError', 'NotReadableError');
    }) as typeof fetch;

    await assert.rejects(
      () =>
        readSourceBytesWithFallback(
          expiredFile,
          'blob:https://clipcraft.local/expired',
        ),
      (err: unknown) => {
        assert.ok(err instanceof FileAccessLostError);
        assert.equal(err.message, ANDROID_FILE_ACCESS_ERROR_MESSAGE);
        return true;
      },
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('buildSequentialTranscriptionWindows generates 15s overlapping windows covering full 60s and 90s clips without truncation', () => {
  assert.equal(MOBILE_MAX_CLIP_SEC, 90);
  assert.equal(WHISPER_WINDOW_SEC, 15.0);
  assert.equal(WHISPER_STEP_SEC, 13.5);

  // Short 12s clip -> single window [0, 12]
  const shortWins = buildSequentialTranscriptionWindows(12.0);
  assert.equal(shortWins.length, 1);
  assert.deepEqual(shortWins[0], { start: 0, end: 12, index: 0, total: 1 });

  // Full 60s clip -> 5 overlapping windows covering 0.0s -> 60.0s
  const wins60 = buildSequentialTranscriptionWindows(60.0);
  assert.equal(wins60.length, 5);
  assert.equal(wins60[0].start, 0);
  assert.equal(wins60[0].end, 15);
  assert.equal(wins60[1].start, 13.5);
  assert.equal(wins60[1].end, 28.5);
  assert.equal(wins60[4].start, 54);
  assert.equal(wins60[4].end, 60);
  for (let i = 0; i < wins60.length; i++) {
    assert.ok(wins60[i].end - wins60[i].start <= 15.001);
    assert.equal(wins60[i].index, i);
    assert.equal(wins60[i].total, wins60.length);
    if (i > 0) {
      const overlap = Number((wins60[i - 1].end - wins60[i].start).toFixed(3));
      assert.equal(overlap, 1.5);
    }
  }

  // Max mobile safety limit 90s clip -> covers full 0.0s -> 90.0s
  const wins90 = buildSequentialTranscriptionWindows(90.0);
  assert.equal(wins90[0].start, 0);
  assert.equal(wins90[wins90.length - 1].end, 90);
  assert.ok(wins90.every((w) => w.end - w.start <= 15.001));
});

test('stitchOverlappingWindowWords splits cleanly at overlap midpoint and deduplicates seam duplicates within 0.5s', () => {
  // Window 0: 0.0 -> 15.0, Window 1: 13.5 -> 28.5 => seam midpoint = 14.25
  const win0Words = [
    { id: 'w0-0', text: 'Bhai', start: 13.6, end: 13.95 }, // center 13.775 <= 14.25 (keep)
    { id: 'w0-1', text: 'Headshot!', start: 14.0, end: 14.24 }, // center 14.12 <= 14.25 (keep)
    { id: 'w0-2', text: 'extra', start: 14.4, end: 14.8 }, // center 14.6 > 14.25 (drop from win0)
  ];
  const win1Words = [
    { id: 'w1-0', text: 'bhai', start: 13.65, end: 13.95 }, // center 13.8 <= 14.25 (drop from win1)
    { id: 'w1-1', text: 'headshot', start: 14.26, end: 14.55 }, // center 14.405 > 14.25, duplicate of Headshot! within 0.5s (dedup!)
    { id: 'w1-2', text: 'op', start: 14.6, end: 14.95 }, // keep
    { id: 'w1-3', text: 'clutch', start: 27.9, end: 28.3 }, // keep
  ];

  const stitched = stitchOverlappingWindowWords(win0Words, win1Words, 15.0, 13.5);
  assert.deepEqual(
    stitched.map((w) => w.text),
    ['Bhai', 'Headshot!', 'op', 'clutch'],
  );
});

test('computeSlicePeakAbs, formatMinuteSecond, and full 60s 16kHz pipeline preserve full 0:00 -> 1:00 timestamps', () => {
  const silent = new Float32Array([0.001, -0.004, 0.002]);
  assert.ok(computeSlicePeakAbs(silent) < WHISPER_SILENCE_PEAK);

  const audible = new Float32Array([0.05, -0.42, 0.12]);
  assert.ok(Math.abs(computeSlicePeakAbs(audible) - 0.42) < 1e-5);

  assert.equal(formatMinuteSecond(0), '0:00');
  assert.equal(formatMinuteSecond(15), '0:15');
  assert.equal(formatMinuteSecond(60), '1:00');
  assert.equal(formatMinuteSecond(58.42, true), '0:58.4');
  assert.equal(formatMinuteSecond(90, true), '1:30.0');

  // Verify 60s exact 16kHz buffer length = 960,000 samples (no 15s/20s/30s truncation)
  const full60sSamples = new Float32Array(Math.round(60 * WHISPER_SAMPLE_RATE));
  full60sSamples[1000] = 0.5;
  full60sSamples[full60sSamples.length - 1000] = -0.5;
  const normalized60s = safePeakNormalize(full60sSamples, 0.92, 0.008);
  assert.equal(normalized60s.length, 960_000);

  // Verify monotonic timestamps span 0:02 -> 0:58.4 cleanly without clamping at 20s/30s
  const words60s = enforceMonotonicTimestamps(
    [
      { id: 'a', text: 'Start', start: 2.0, end: 2.5 },
      { id: 'b', text: 'Mid', start: 25.2, end: 25.8 },
      { id: 'c', text: 'Late', start: 45.0, end: 45.6 },
      { id: 'd', text: 'Finish', start: 57.9, end: 58.4 },
    ],
    60.0,
  );
  assert.equal(words60s[0].start, 2.0);
  assert.equal(words60s[1].start, 25.2);
  assert.equal(words60s[2].start, 45.0);
  assert.equal(words60s[3].end, 58.4);
});

test('snapWordsToVocalOnsetsMicro snaps slightly-early Whisper timestamps within ±120ms to 15ms vocal onset peak', () => {
  // 2.0s @ 16kHz = 32,000 samples; voice burst begins sharply at 0.54s (sample 8640)
  const audio = new Float32Array(32_000);
  for (let i = 8640; i < 14_400; i++) {
    audio[i] = 0.72 * Math.sin(i * 0.15);
  }
  // Whisper reported word start 90ms early (0.45s instead of 0.54s)
  const rawWords = [{ id: 'w0', text: 'Bhai', start: 0.45, end: 0.9 }];
  const snapped = snapWordsToVocalOnsetsMicro(rawWords, audio, 2.0, 15, 120);
  assert.equal(snapped.length, 1);
  // Snapped cleanly close to the real 0.54s vocal onset (within 30ms!)
  assert.ok(
    Math.abs(snapped[0].start - 0.54) <= 0.035,
    `Expected snapped start near 0.54s, got ${snapped[0].start}`,
  );
});

test('alignCloudWhisperSegmentsToWords aligns Stage-2 segments to 15ms vocal peaks and preserves avgLogProb', () => {
  const audio = new Float32Array(48_000); // 3.0s @ 16kHz
  for (let i = 6400; i < 36_800; i++) {
    audio[i] = 0.65 * Math.sin(i * 0.14); // voiced from 0.40s to 2.30s
  }
  const tokens = alignCloudWhisperSegmentsToWords(
    [
      {
        id: 0,
        start: 0.1,
        end: 2.6,
        text: 'Bhai kya clutch mara',
        avgLogProb: -0.82,
      },
    ],
    audio,
    3.0,
  );
  assert.equal(tokens.length, 4);
  assert.deepEqual(
    tokens.map((t) => t.text),
    ['Bhai', 'kya', 'clutch', 'mara'],
  );
  assert.ok(tokens[0].start >= 0.3, `Expected leading silence trimmed, got ${tokens[0].start}`);
  assert.ok(tokens[3].end <= 2.45, `Expected trailing silence trimmed, got ${tokens[3].end}`);
  assert.equal(tokens[0].avgLogProb, -0.82);
});

test('mapNovaWordsFromProofreadSegments preserves native ms timestamps and confidence scores', () => {
  const words = mapNovaWordsFromProofreadSegments(
    [
      {
        id: 0,
        start: 0.25,
        end: 1.5,
        text: 'Bhai OP headshot!',
        words: [
          { word: 'bye', start: 0.25, end: 0.55, confidence: 0.62 },
          { word: 'op', start: 0.6, end: 0.9, confidence: 0.94 },
          { word: 'headshot', start: 0.95, end: 1.5, confidence: 0.98 },
        ],
      },
    ],
    4.0,
  );
  assert.equal(words.length, 3);
  assert.equal(words[0].text, 'Bhai');
  assert.equal(words[0].start, 0.25);
  assert.equal(words[0].end, 0.55);
  assert.equal(words[0].confidence, 0.62);
  assert.equal(words[2].confidence, 0.98);
});

test('assembleTimestampedChunksToMono places decoded MP4 packets at exact PTS sample offsets without drift', () => {
  const sr = 16000;
  const ch0a = new Float32Array(1600).fill(0.2); // 100ms
  const ch1a = new Float32Array(1600).fill(0.4); // stereo avg = 0.3
  const ch0b = new Float32Array(1600).fill(0.8);

  const assembled = assembleTimestampedChunksToMono(
    [
      {
        timestamp: 2.04, // starts 40ms AFTER trimStart=2.00 (sample 640)
        buffer: {
          sampleRate: sr,
          length: 1600,
          numberOfChannels: 2,
          getChannelData: (c: number) => (c === 0 ? ch0a : ch1a),
        },
      },
      {
        timestamp: 2.20, // starts 200ms AFTER trimStart=2.00 (sample 3200)
        buffer: {
          sampleRate: sr,
          length: 1600,
          numberOfChannels: 1,
          getChannelData: () => ch0b,
        },
      },
    ],
    2.0,
    2.5,
  );

  assert.equal(assembled.sampleRate, 16000);
  assert.equal(assembled.monoAtSr.length, 8000);
  assert.equal(assembled.monoAtSr[639], 0);
  assert.ok(Math.abs(assembled.monoAtSr[640] - 0.3) < 1e-5);
  assert.equal(assembled.monoAtSr[3199], 0);
  assert.ok(Math.abs(assembled.monoAtSr[3200] - 0.8) < 1e-5);
});

test('computeVocalBandRmsEnvelope isolates 300Hz-3000Hz speech over sub-bass rumble at 10ms resolution', () => {
  assert.equal(VOCAL_BAND_RMS_WINDOW_MS, 10);
  const sr = 16000;
  const n = 16000; // 1.0s
  const lowRumble = new Float32Array(n);
  const vocalTone = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    lowRumble[i] = 0.8 * Math.sin((2 * Math.PI * 60 * i) / sr); // 60Hz sub-bass
    vocalTone[i] = 0.8 * Math.sin((2 * Math.PI * 1000 * i) / sr); // 1kHz speech
  }
  const rumbleRms = computeVocalBandRmsEnvelope(lowRumble, sr, 10);
  const vocalRms = computeVocalBandRmsEnvelope(vocalTone, sr, 10);
  assert.equal(rumbleRms.length, 100);
  assert.equal(vocalRms.length, 100);
  assert.ok(vocalRms[50] > rumbleRms[50] * 5, `Expected 1kHz vocal energy >> 60Hz rumble (${vocalRms[50]} vs ${rumbleRms[50]})`);
});

test('buildCloudWavChunks splits >28s clips at quietest 10ms vocal pause with exact sample-locked offsets', () => {
  const dur = 44;
  const sr = 16000;
  const samples = new Float32Array(dur * sr);
  for (let i = 0; i < samples.length; i++) {
    samples[i] = 0.45 * Math.sin((2 * Math.PI * 750 * i) / sr);
  }
  // Carve quiet pause around 22.0s - 22.8s
  const quietFrom = Math.round(22.0 * sr);
  const quietTo = Math.round(22.8 * sr);
  for (let i = quietFrom; i < quietTo; i++) {
    samples[i] = 0;
  }

  const vocalRms = computeVocalBandRmsEnvelope(samples, sr, 10);
  const chunks = buildCloudWavChunks(samples, vocalRms, dur, 28, 16, 10);
  assert.equal(chunks.length, 2);
  assert.ok(chunks[0].chunkDurationSec <= 28.01);
  assert.ok(chunks[1].chunkDurationSec <= 28.01);
  assert.equal(chunks[0].startSample, 0);
  assert.equal(chunks[0].chunkStartSec, 0);
  assert.equal(chunks[1].startSample, chunks[0].endSample);
  assert.equal(chunks[1].chunkStartSec, chunks[1].startSample / sr);
  assert.ok(
    chunks[1].chunkStartSec >= 21.8 && chunks[1].chunkStartSec <= 23.0,
    `Expected split near 22s pause, got ${chunks[1].chunkStartSec}s`,
  );
  assert.equal(chunks[0].samples16k.length + chunks[1].samples16k.length, samples.length);
});

test('alignCloudWhisperSegmentsToWords clamps seg.end against nextSeg.start - 0.02', () => {
  const audio = new Float32Array(48_000);
  for (let i = 1600; i < 44_000; i++) {
    audio[i] = 0.55 * Math.sin((2 * Math.PI * 650 * i) / 16000);
  }
  const words = alignCloudWhisperSegmentsToWords(
    [
      { id: 0, start: 0.2, end: 1.8, text: 'Bhai dekho' },
      { id: 1, start: 1.4, end: 2.6, text: 'headshot' },
    ],
    audio,
    3.0,
  );
  assert.equal(words.length, 3);
  assert.ok(words[1].end <= words[2].start, `Expected non-overlapping segments, got ${words[1].end} vs ${words[2].start}`);
  assert.ok(words[1].end <= 1.4, `Expected seg 0 clamped near nextSeg.start - 0.02, got ${words[1].end}`);
});

test('computeInterpolatedMediaTime interpolates smoothly at 60fps up to +0.30s and anchors on rawCurrentTime updates', () => {
  const step1 = computeInterpolatedMediaTime({
    mediaTime: 4.0,
    perfTime: 1000,
    nowPerf: 1080, // +80ms elapsed while video.currentTime stays stuck at 4.0
    playbackRate: 1,
    isPlaying: true,
    rawCurrentTime: 4.0,
    lastRawTime: 4.0,
  });
  assert.ok(Math.abs(step1.preciseVideoTime - 4.08) < 1e-6);

  const clamped = computeInterpolatedMediaTime({
    mediaTime: 4.0,
    perfTime: 1000,
    nowPerf: 1650, // +650ms stall -> must clamp at +0.30s
    playbackRate: 1,
    isPlaying: true,
    rawCurrentTime: 4.0,
    lastRawTime: 4.0,
  });
  assert.ok(Math.abs(clamped.preciseVideoTime - 4.3) < 1e-6);

  const anchored = computeInterpolatedMediaTime({
    mediaTime: 4.0,
    perfTime: 1000,
    nowPerf: 1250,
    playbackRate: 1,
    isPlaying: true,
    rawCurrentTime: 4.25, // browser ticked!
    lastRawTime: 4.0,
  });
  assert.equal(anchored.preciseVideoTime, 4.25);
  assert.equal(anchored.nextMediaTime, 4.25);
  assert.equal(anchored.nextLastRawTime, 4.25);
});

