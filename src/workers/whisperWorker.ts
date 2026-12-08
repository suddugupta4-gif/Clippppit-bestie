/// <reference lib="webworker" />
import type { LanguageMode, WhisperModelId, WordToken } from '../types/studio';
import {
  buildSequentialTranscriptionWindows,
  computeSlicePeakAbs,
  enforceMonotonicTimestamps,
  formatMinuteSecond,
  parseWhisperChunksToWords,
  snapWordsToVocalOnsetsMicro,
  stitchOverlappingWindowWords,
  WHISPER_RECOVERY_MIN_WINDOW_SEC,
  WHISPER_RECOVERY_MIN_WORDS,
  WHISPER_RECOVERY_PEAK,
  WHISPER_SAMPLE_RATE,
  WHISPER_SILENCE_PEAK,
  WHISPER_STEP_SEC,
  WHISPER_SUBSLICE_SEC,
  WHISPER_SUBSLICE_STEP_SEC,
  WHISPER_WINDOW_SEC,
  type RawWhisperChunk,
} from '../utils/audioProcessor';

function detectMobileOrLowRam(): boolean {
  const nav = self.navigator as Navigator & { deviceMemory?: number };
  const ua = nav?.userAgent || '';
  const isMobileUa = /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
  const isLowMem =
    typeof nav?.deviceMemory === 'number' &&
    nav.deviceMemory > 0 &&
    nav.deviceMemory <= 4;
  return isMobileUa || isLowMem;
}

const IS_MOBILE_LOW_RAM = detectMobileOrLowRam();

let transformersModulePromise: Promise<
  typeof import('@huggingface/transformers')
> | null = null;

async function loadTransformers() {
  if (!transformersModulePromise) {
    transformersModulePromise = import('@huggingface/transformers').then(
      (mod) => {
        // Always load from Hugging Face Hub and cache permanently in browser Cache API
        mod.env.allowLocalModels = false;
        mod.env.useBrowserCache = true;

        // CRITICAL WASM RAM LIMITER on mobile / low-RAM devices:
        // Force single-threaded WASM and disable nested proxy worker to prevent OOM crashes
        const onnxEnv = (
          mod.env as unknown as {
            backends?: {
              onnx?: {
                wasm?: {
                  numThreads?: number;
                  proxy?: boolean;
                };
              };
            };
          }
        ).backends?.onnx;

        if (onnxEnv?.wasm) {
          onnxEnv.wasm.proxy = false;
          const hwThreads = Math.min(4, self.navigator?.hardwareConcurrency || 2);
          onnxEnv.wasm.numThreads = IS_MOBILE_LOW_RAM ? 1 : hwThreads;
        }

        return mod;
      },
    );
  }
  return transformersModulePromise;
}

type WorkerRequest =
  | { type: 'detect_hardware' }
  | { type: 'preload'; modelId: WhisperModelId; languageMode?: LanguageMode }
  | { type: 'cancel'; requestId: string }
  | {
      type: 'transcribe';
      requestId: string;
      modelId: WhisperModelId;
      languageMode: LanguageMode;
      audio: Float32Array;
      rmsEnvelope: Float32Array;
      durationSec: number;
      windowMs: number;
    };

type WorkerResponse =
  | {
      type: 'hardware';
      mode: 'webgpu' | 'wasm';
      isMobileLowRam: boolean;
      fallbackNotice?: string;
    }
  | {
      type: 'model_progress';
      modelId: WhisperModelId;
      status: 'downloading' | 'loading' | 'ready' | 'error';
      file?: string;
      progress: number;
      message: string;
    }
  | {
      type: 'transcribe_status';
      requestId: string;
      percent: number;
      message: string;
    }
  | {
      type: 'progress';
      requestId: string;
      wordsSoFar: WordToken[];
      currentWindow: number;
      totalWindows: number;
      percent: number;
      timeRange: string;
      message: string;
    }
  | {
      type: 'transcribe_segment';
      requestId: string;
      segmentIndex: number;
      totalSegments: number;
      words: WordToken[];
      percent: number;
      message: string;
    }
  | {
      type: 'transcribe_result';
      requestId: string;
      words: WordToken[];
      backend: 'webgpu' | 'wasm';
      effectiveModelId: WhisperModelId;
      fallbackNotice?: string;
    }
  | {
      type: 'transcribe_error';
      requestId: string;
      error: string;
    };

interface WhisperOutput {
  text?: string;
  chunks?: RawWhisperChunk[];
}

interface DisposablePipeline {
  (audio: Float32Array, options?: Record<string, unknown>): Promise<WhisperOutput>;
  dispose?: () => Promise<void>;
}

/**
 * CRITICAL DTYPE POLICY:
 * NEVER quantize the audio encoder! Quantizing `encoder_model` destroys acoustic
 * feature extraction and causes gibberish/hallucinated captions.
 * Always keep `encoder_model: 'fp32'` and quantize only `decoder_model_merged: 'q8'`.
 */
const ACCURATE_WASM_DTYPE: Record<string, string> = {
  encoder_model: 'fp32',
  decoder_model_merged: 'q8',
};

let loadedModelId: WhisperModelId | null = null;
let loadedPipeline: DisposablePipeline | null = null;
const cancelledRequests = new Set<string>();

function postMsg(msg: WorkerResponse): void {
  self.postMessage(msg);
}

function getModelDisplayName(modelId: WhisperModelId): string {
  switch (modelId) {
    case 'di12355/whisper-hinglish-swift-onnx':
      return 'Whisper Hinglish Swift';
    case 'ishaan-g/whisper-hinglish-swift_timestamped':
      return 'Whisper Hinglish Swift (Timestamped Mirror)';
    case 'onnx-community/Whisper-Hindi2Hinglish-Apex-ONNX':
      return 'Whisper Hinglish Apex (700h Pro)';
    case 'onnx-community/whisper-base_timestamped':
      return 'Whisper Base Timestamped';
    case 'onnx-community/whisper-small_timestamped':
      return 'Whisper Small Timestamped';
    case 'onnx-community/whisper-hindi-small-ONNX':
      return 'Whisper Hindi Small ONNX';
    default:
      return modelId;
  }
}

function resolveModelCandidateChain(
  requestedModelId: WhisperModelId,
  languageMode: LanguageMode,
): Array<{ model: WhisperModelId; notice?: string }> {
  if (languageMode === 'hinglish') {
    if (requestedModelId === 'onnx-community/Whisper-Hindi2Hinglish-Apex-ONNX') {
      if (IS_MOBILE_LOW_RAM) {
        return [
          {
            model: 'di12355/whisper-hinglish-swift-onnx',
            notice:
              'Mobile low-RAM guard: switched from Hinglish Apex Pro to Whisper Hinglish Swift',
          },
          {
            model: 'ishaan-g/whisper-hinglish-swift_timestamped',
            notice:
              'Primary Hinglish repo unavailable — switched to ishaan-g/whisper-hinglish-swift_timestamped',
          },
        ];
      }
      return [
        { model: 'onnx-community/Whisper-Hindi2Hinglish-Apex-ONNX' },
        {
          model: 'di12355/whisper-hinglish-swift-onnx',
          notice:
            'Hinglish Apex Pro unavailable — switched to Whisper Hinglish Swift',
        },
        {
          model: 'ishaan-g/whisper-hinglish-swift_timestamped',
          notice:
            'Primary Hinglish repo unavailable — switched to ishaan-g/whisper-hinglish-swift_timestamped',
        },
      ];
    }

    if (requestedModelId === 'ishaan-g/whisper-hinglish-swift_timestamped') {
      return [
        { model: 'ishaan-g/whisper-hinglish-swift_timestamped' },
        {
          model: 'di12355/whisper-hinglish-swift-onnx',
          notice:
            'Primary Hinglish mirror unavailable — switched to di12355/whisper-hinglish-swift-onnx',
        },
      ];
    }
    return [
      { model: 'di12355/whisper-hinglish-swift-onnx' },
      {
        model: 'ishaan-g/whisper-hinglish-swift_timestamped',
        notice:
          'Primary Hinglish repo unavailable — switched to ishaan-g/whisper-hinglish-swift_timestamped',
      },
    ];
  }

  if (languageMode === 'hindi') {
    return [{ model: 'onnx-community/whisper-hindi-small-ONNX' }];
  }

  // English mode
  if (requestedModelId === 'onnx-community/whisper-small_timestamped') {
    return [
      { model: 'onnx-community/whisper-small_timestamped' },
      {
        model: 'onnx-community/whisper-base_timestamped',
        notice:
          'Whisper Small unavailable on this device — switched to Whisper Base Timestamped',
      },
    ];
  }

  return [{ model: 'onnx-community/whisper-base_timestamped' }];
}

async function disposeLoadedPipeline(): Promise<void> {
  if (loadedPipeline) {
    try {
      await loadedPipeline.dispose?.();
    } catch {
      // ignore dispose errors
    }
  }
  loadedPipeline = null;
  loadedModelId = null;
}

async function loadPipelineAttempt(
  modelId: WhisperModelId,
  dtypeConfig: Record<string, string> | string,
): Promise<DisposablePipeline> {
  const { pipeline } = await loadTransformers();
  const displayName = getModelDisplayName(modelId);
  const modeLabel = IS_MOBILE_LOW_RAM
    ? 'WASM 1-Thread · fp32 encoder'
    : 'WASM · fp32 encoder + q8 decoder';

  postMsg({
    type: 'model_progress',
    modelId,
    status: 'downloading',
    progress: 5,
    message: `Loading ${displayName} (${modeLabel})...`,
  });

  const instance = await (pipeline as unknown as (
    task: string,
    model: string,
    opts: Record<string, unknown>,
  ) => Promise<DisposablePipeline>)('automatic-speech-recognition', modelId, {
    device: 'wasm',
    dtype: dtypeConfig,
    progress_callback: (info: {
      status?: string;
      file?: string;
      progress?: number;
    }) => {
      const pct =
        typeof info.progress === 'number'
          ? Math.max(0, Math.min(100, Math.round(info.progress)))
          : info.status === 'ready'
            ? 100
            : 12;

      const fileName = info.file ? info.file.split('/').pop() : undefined;
      postMsg({
        type: 'model_progress',
        modelId,
        status: info.status === 'ready' ? 'ready' : 'downloading',
        file: fileName,
        progress: pct,
        message:
          info.status === 'ready'
            ? `${displayName} cached & ready`
            : fileName
              ? `Caching ${fileName} (${pct}%)`
              : `Downloading ${displayName} (${pct}%)`,
      });
    },
  });

  return instance;
}

async function getOrLoadPipeline(
  requestedModelId: WhisperModelId,
  languageMode: LanguageMode,
): Promise<{
  asr: DisposablePipeline;
  backend: 'wasm';
  effectiveModelId: WhisperModelId;
  fallbackNotice?: string;
}> {
  const candidates = resolveModelCandidateChain(requestedModelId, languageMode);
  const primaryModel = candidates[0].model;

  if (loadedPipeline && loadedModelId === primaryModel) {
    postMsg({
      type: 'model_progress',
      modelId: primaryModel,
      status: 'ready',
      progress: 100,
      message: `${getModelDisplayName(primaryModel)} ready in browser cache`,
    });
    return {
      asr: loadedPipeline,
      backend: 'wasm',
      effectiveModelId: primaryModel,
    };
  }

  // Free any previously loaded ONNX session before loading a new model
  await disposeLoadedPipeline();

  let lastErr: unknown = null;

  for (const candidate of candidates) {
    // Try preferred fp32 encoder + q8 decoder first; if a repo lacks q8 decoder, retry full fp32
    const dtypeVariants: Array<{ dtype: Record<string, string> | string; label: string }> = [
      { dtype: ACCURATE_WASM_DTYPE, label: 'fp32 encoder + q8 decoder' },
      { dtype: 'fp32', label: 'fp32' },
    ];

    for (const variant of dtypeVariants) {
      try {
        const instance = await loadPipelineAttempt(candidate.model, variant.dtype);
        loadedPipeline = instance;
        loadedModelId = candidate.model;

        if (candidate.notice) {
          postMsg({
            type: 'hardware',
            mode: 'wasm',
            isMobileLowRam: IS_MOBILE_LOW_RAM,
            fallbackNotice: candidate.notice,
          });
        }

        postMsg({
          type: 'model_progress',
          modelId: candidate.model,
          status: 'ready',
          progress: 100,
          message: `${getModelDisplayName(candidate.model)} ready (${variant.label})`,
        });

        return {
          asr: instance,
          backend: 'wasm',
          effectiveModelId: candidate.model,
          fallbackNotice: candidate.notice,
        };
      } catch (err) {
        lastErr = err;
        await disposeLoadedPipeline();
      }
    }
  }

  const errMsg =
    lastErr instanceof Error
      ? lastErr.message
      : `Failed to download or initialize ${getModelDisplayName(primaryModel)}.`;
  postMsg({
    type: 'model_progress',
    modelId: primaryModel,
    status: 'error',
    progress: 0,
    message: errMsg,
  });
  throw new Error(errMsg);
}

/**
 * Runs Whisper ONNX on a short <= 15s audio slice WITHOUT `chunk_length_s` / `stride_length_s`
 * and with explicit `max_new_tokens: 256` so fast Hinglish speech never stops early.
 */
async function runWhisperOnSlice(
  asr: DisposablePipeline,
  slice: Float32Array,
  whisperLang: 'en' | 'hi',
  tryWordTimestamps: boolean,
): Promise<WhisperOutput | null> {
  if (tryWordTimestamps) {
    try {
      return await asr(slice, {
        language: whisperLang,
        task: 'transcribe',
        return_timestamps: 'word',
        max_new_tokens: 256,
      });
    } catch (wordTsErr) {
      // If a fallback mirror lacks cross-attention word alignment heads, retry cleanly with phrase timestamps
      console.warn(
        '[ClipCraft Whisper] return_timestamps:"word" failed on slice, retrying with phrase timestamps:',
        wordTsErr,
      );
      return await asr(slice, {
        language: whisperLang,
        task: 'transcribe',
        return_timestamps: true,
        max_new_tokens: 256,
      });
    }
  }

  return await asr(slice, {
    language: whisperLang,
    task: 'transcribe',
    return_timestamps: true,
    max_new_tokens: 256,
  });
}

/**
 * Transcribes a single <= 15s window from the full 16kHz buffer, applying:
 * - Silence skip only when completely silent (`maxAbs < 0.008`)
 * - Automatic 8s sub-slice recovery (`0–8s` + `7–15s`) whenever loud audio (`>= 0.02`)
 *   in a `>= 8s` window returns `< 3` words due to game SFX / background music early-stop.
 */
async function transcribeWindowWithRecovery(params: {
  asr: DisposablePipeline;
  audio: Float32Array;
  rmsEnvelope: Float32Array;
  windowMs: number;
  winStart: number;
  winEnd: number;
  winIndex: number;
  whisperLang: 'en' | 'hi';
  tryWordTimestamps: boolean;
  requestId: string;
}): Promise<WordToken[]> {
  const {
    asr,
    audio,
    rmsEnvelope,
    windowMs,
    winStart,
    winEnd,
    winIndex,
    whisperLang,
    tryWordTimestamps,
    requestId,
  } = params;

  const startSample = Math.max(0, Math.floor(winStart * WHISPER_SAMPLE_RATE));
  const endSample = Math.min(audio.length, Math.ceil(winEnd * WHISPER_SAMPLE_RATE));
  if (endSample - startSample < 320) {
    return [];
  }

  const slice = audio.subarray(startSample, endSample);
  const peak = computeSlicePeakAbs(slice);
  if (peak < WHISPER_SILENCE_PEAK) {
    return [];
  }

  const output = await runWhisperOnSlice(
    asr,
    slice,
    whisperLang,
    tryWordTimestamps,
  );
  if (cancelledRequests.has(requestId)) {
    return [];
  }

  let words = parseWhisperChunksToWords(
    output?.chunks,
    output?.text,
    winStart,
    winEnd,
    rmsEnvelope,
    windowMs,
    `w${winIndex}`,
  );

  // Per-Window Recovery: loud >= 8s slice returned < 3 words -> split into 0-8s and 7-15s sub-slices
  const winDur = winEnd - winStart;
  if (
    peak >= WHISPER_RECOVERY_PEAK &&
    winDur >= WHISPER_RECOVERY_MIN_WINDOW_SEC &&
    words.length < WHISPER_RECOVERY_MIN_WORDS
  ) {
    const subAStart = winStart;
    const subAEnd = Math.min(winEnd, Number((winStart + WHISPER_SUBSLICE_SEC).toFixed(3)));
    const subBStart = Math.min(
      winEnd,
      Number((winStart + WHISPER_SUBSLICE_STEP_SEC).toFixed(3)),
    );
    const subBEnd = winEnd;

    let subAWords: WordToken[] = [];
    let subBWords: WordToken[] = [];

    const aStartIdx = Math.max(0, Math.floor(subAStart * WHISPER_SAMPLE_RATE));
    const aEndIdx = Math.min(audio.length, Math.ceil(subAEnd * WHISPER_SAMPLE_RATE));
    if (aEndIdx - aStartIdx >= 320) {
      const sliceA = audio.subarray(aStartIdx, aEndIdx);
      if (computeSlicePeakAbs(sliceA) >= WHISPER_SILENCE_PEAK) {
        const outA = await runWhisperOnSlice(
          asr,
          sliceA,
          whisperLang,
          tryWordTimestamps,
        );
        if (cancelledRequests.has(requestId)) return [];
        subAWords = parseWhisperChunksToWords(
          outA?.chunks,
          outA?.text,
          subAStart,
          subAEnd,
          rmsEnvelope,
          windowMs,
          `w${winIndex}a`,
        );
      }
    }

    const bStartIdx = Math.max(0, Math.floor(subBStart * WHISPER_SAMPLE_RATE));
    const bEndIdx = Math.min(audio.length, Math.ceil(subBEnd * WHISPER_SAMPLE_RATE));
    if (bEndIdx - bStartIdx >= 320 && subBEnd - subBStart >= 0.4) {
      const sliceB = audio.subarray(bStartIdx, bEndIdx);
      if (computeSlicePeakAbs(sliceB) >= WHISPER_SILENCE_PEAK) {
        const outB = await runWhisperOnSlice(
          asr,
          sliceB,
          whisperLang,
          tryWordTimestamps,
        );
        if (cancelledRequests.has(requestId)) return [];
        subBWords = parseWhisperChunksToWords(
          outB?.chunks,
          outB?.text,
          subBStart,
          subBEnd,
          rmsEnvelope,
          windowMs,
          `w${winIndex}b`,
        );
      }
    }

    const recovered = enforceMonotonicTimestamps(
      stitchOverlappingWindowWords(subAWords, subBWords, subAEnd, subBStart),
      winEnd,
    );
    if (recovered.length > words.length) {
      words = recovered;
    }
  }

  return words;
}

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const data = event.data;

  if (data.type === 'detect_hardware') {
    postMsg({
      type: 'hardware',
      mode: 'wasm',
      isMobileLowRam: IS_MOBILE_LOW_RAM,
    });
    return;
  }

  if (data.type === 'cancel') {
    cancelledRequests.add(data.requestId);
    return;
  }

  if (data.type === 'preload') {
    try {
      await getOrLoadPipeline(data.modelId, data.languageMode ?? 'hinglish');
    } catch {
      // Progress error already emitted
    }
    return;
  }

  if (data.type === 'transcribe') {
    const {
      requestId,
      modelId,
      languageMode,
      audio,
      rmsEnvelope,
      durationSec,
      windowMs,
    } = data;

    try {
      postMsg({
        type: 'transcribe_status',
        requestId,
        percent: 16,
        message: IS_MOBILE_LOW_RAM
          ? 'Initializing 1-thread WASM (fp32 encoder + q8 decoder)...'
          : 'Loading local Whisper ONNX (fp32 encoder + q8 decoder)...',
      });

      if (!audio || audio.length < 320) {
        postMsg({
          type: 'transcribe_result',
          requestId,
          words: [],
          backend: 'wasm',
          effectiveModelId: modelId,
        });
        return;
      }

      const { asr, backend, effectiveModelId, fallbackNotice } =
        await getOrLoadPipeline(modelId, languageMode);

      if (cancelledRequests.has(requestId)) {
        cancelledRequests.delete(requestId);
        return;
      }

      // CRITICAL CALL OPTIONS:
      // - Sequential 15.0s overlapping windows (13.5s step, 1.5s overlap) so Whisper never stalls
      //   at 10-20s on full 60s–90s clips. NEVER pass chunk_length_s / stride_length_s on <= 15s slices.
      // - Hinglish Swift/Apex (Oriserve) requires language: 'en' to output natural Romanized Hinglish!
      // - English Base/Small Timestamped uses language: 'en' + return_timestamps: 'word'.
      // - Hindi Small ONNX outputs Devanagari Hindi with language: 'hi' + return_timestamps: true.
      const whisperLang: 'en' | 'hi' = languageMode === 'hindi' ? 'hi' : 'en';
      const tryWordTimestamps = languageMode !== 'hindi';

      const effectiveDurationSec = Math.max(
        durationSec,
        audio.length / WHISPER_SAMPLE_RATE,
      );
      const windows = buildSequentialTranscriptionWindows(
        effectiveDurationSec,
        WHISPER_WINDOW_SEC,
        WHISPER_STEP_SEC,
      );

      let stitchedWords: WordToken[] = [];
      let prevWindowEnd = 0;

      for (let i = 0; i < windows.length; i++) {
        if (cancelledRequests.has(requestId)) {
          cancelledRequests.delete(requestId);
          return;
        }

        const win = windows[i];
        const timeRange = `${formatMinuteSecond(win.start)}–${formatMinuteSecond(win.end)}`;
        const startPct = Math.min(
          92,
          Math.round(28 + (i / windows.length) * 64),
        );

        postMsg({
          type: 'transcribe_status',
          requestId,
          percent: startPct,
          message: `Transcribing ${timeRange} (${i + 1}/${windows.length})...`,
        });

        const windowWords = await transcribeWindowWithRecovery({
          asr,
          audio,
          rmsEnvelope,
          windowMs,
          winStart: win.start,
          winEnd: win.end,
          winIndex: i,
          whisperLang,
          tryWordTimestamps,
          requestId,
        });

        if (cancelledRequests.has(requestId)) {
          cancelledRequests.delete(requestId);
          return;
        }

        if (i === 0) {
          stitchedWords = enforceMonotonicTimestamps(windowWords, win.end);
        } else {
          stitchedWords = enforceMonotonicTimestamps(
            stitchOverlappingWindowWords(
              stitchedWords,
              windowWords,
              prevWindowEnd,
              win.start,
            ),
            win.end,
          );
        }
        prevWindowEnd = win.end;

        const donePct = Math.min(
          94,
          Math.round(28 + ((i + 1) / windows.length) * 66),
        );
        const nextWin = windows[i + 1];
        const nextRange = nextWin
          ? `${formatMinuteSecond(nextWin.start)}–${formatMinuteSecond(nextWin.end)}`
          : null;
        const progressMsg = nextRange
          ? `Synced ${timeRange} (${i + 1}/${windows.length}) → Transcribing ${nextRange}...`
          : `Synced ${timeRange} (${i + 1}/${windows.length}) · Finalizing...`;

        const liveSnapped = snapWordsToVocalOnsetsMicro(
          stitchedWords,
          audio,
          win.end,
        );

        postMsg({
          type: 'progress',
          requestId,
          wordsSoFar: liveSnapped,
          currentWindow: i + 1,
          totalWindows: windows.length,
          percent: donePct,
          timeRange,
          message: progressMsg,
        });
      }

      if (cancelledRequests.has(requestId)) {
        cancelledRequests.delete(requestId);
        return;
      }

      // Final 15ms vocal-onset micro-snap (±120ms) eliminates Whisper 80–150ms early/late jitter
      const finalWords = snapWordsToVocalOnsetsMicro(
        stitchedWords,
        audio,
        effectiveDurationSec,
      );

      postMsg({
        type: 'transcribe_result',
        requestId,
        words: finalWords,
        backend,
        effectiveModelId,
        fallbackNotice,
      });
    } catch (err) {
      // NEVER return mock/fake captions — surface exact real error message to the UI
      postMsg({
        type: 'transcribe_error',
        requestId,
        error:
          err instanceof Error
            ? err.message
            : 'Local Whisper transcription failed.',
      });
    } finally {
      cancelledRequests.delete(requestId);
    }
  }
};
