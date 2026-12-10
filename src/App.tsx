import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type {
  CaptionStyle,
  CloudAiEngine,
  CropBox,
  CropBoxRatioMode,
  ExportQuality,
  HardwareMode,
  LanguageMode,
  LayoutPreset,
  ModelLoadProgress,
  OutputAspectRatio,
  SeamStyle,
  SlangRule,
  StudioSnapshot,
  StudioStage,
  TranscriptionProgress,
  VideoSourceMeta,
  VocalFocusOptions,
  WhisperModelId,
  WordToken,
} from './types/studio';
import {
  getDefaultCropBoxes,
  getTargetBoxAspectRatio,
  lockBoxToTargetAspect,
  resolveCropBoxTargetAspect,
} from './utils/cropMath';
import {
  applySlangRulesToWords,
  DEFAULT_SLANG_RULES,
  DEFAULT_SYNC_OFFSET_MS,
  formatPlainTranscript,
  formatSRT,
  formatTimecode,
  processTranscriptWords,
} from './utils/hinglishEngine';
import {
  alignCloudWhisperSegmentsToWords,
  alignScriptToClipAudio,
  ANDROID_FILE_ACCESS_ERROR_MESSAGE,
  buildCloudWavChunks,
  type CloudTranscriptSegment,
  computeInterpolatedMediaTime,
  computeRmsEnvelope,
  createFallbackWaveformPeaks,
  decodeAudioWithTimeout,
  detachUploadedFileToMemory,
  encodeWavMono16,
  enforceMonotonicTimestamps,
  extractTrimmedMono16k,
  extractWaveformPeaks,
  formatMinuteSecond,
  isMobileOrLowRamDevice,
  isNotReadableFileError,
  mapNovaWordsFromProofreadSegments,
  MAX_AUTO_WAVEFORM_BYTES,
  MOBILE_MAX_CLIP_SEC,
  processVocalFocusClip,
  RMS_WINDOW_MS,
  runVocalFocusDspOnMono16k,
  shouldResetPlaybackToTrimStart,
  WHISPER_SAMPLE_RATE,
} from './utils/audioProcessor';
import {
  createCaptionAnimState,
  renderReelFrame,
  type CaptionAnimState,
} from './utils/canvasRenderer';
import {
  createDemoAudioBuffer,
  DEMO_DURATION_SEC,
  DEMO_HEIGHT,
  DEMO_WIDTH,
  getDemoWords,
  renderDemoFrameAtTime,
} from './utils/demoGenerator';
import {
  exportReelVideo,
  triggerBlobDownload,
} from './utils/videoExporter';
import { Crop, Edit3, Palette, Wand2 } from 'lucide-react';
import { StudioHeader } from './components/StudioHeader';
import { HeroBackgroundVideo } from './components/HeroBackgroundVideo';
import { LandingDropzone } from './components/LandingDropzone';
import { ClipCutScreen } from './components/ClipCutScreen';
import { SourceCropper } from './components/SourceCropper';
import { ReelPhonePreview } from './components/ReelPhonePreview';
import { WaveformTimeline } from './components/WaveformTimeline';
import { RightInspector, type InspectorTab } from './components/RightInspector';
import { ExportModal, type ExportReadyResult } from './components/ExportModal';
import { SettingsModal } from './components/SettingsModal';

type MobileDockTab = 'crop' | InspectorTab;

const SLANG_STORAGE_KEY = 'clipcraft_slang_rules_v1';
const CACHED_MODELS_STORAGE_KEY = 'clipcraft_cached_models_v1';
const STYLE_PRESET_STORAGE_KEY = 'clipcraft_saved_style_preset_v1';

const DEFAULT_CAPTION_STYLE: CaptionStyle = {
  animationPreset: 'ae_elastic_pop',
  font: 'Montserrat',
  fontSize: 74,
  wordsPerLine: 3,
  allCaps: true,
  italicSlant: false,
  activeUnderline: false,
  gradientText: true,
  textColor: '#FFFFFF',
  activeColor: '#FFE600',
  hypeColor: '#00FF66',
  autoHype: true,
  autoEmoji: false,
  outlineWidth: 10,
  extrudeDepth: 4,
  shadowIntensity: 14,
  positionY: 50,
  watermark: {
    enabled: false,
    text: '@ClipCraft',
    opacity: 0.75,
    position: 'top_right',
  },
};

function loadSavedStylePreset(): CaptionStyle {
  try {
    const raw = localStorage.getItem(STYLE_PRESET_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        return {
          ...DEFAULT_CAPTION_STYLE,
          ...parsed,
          watermark: {
            ...DEFAULT_CAPTION_STYLE.watermark,
            ...(parsed.watermark ?? {}),
          },
        };
      }
    }
  } catch {
    // ignore storage errors
  }
  return DEFAULT_CAPTION_STYLE;
}

function loadSavedSlangRules(): SlangRule[] {
  try {
    const raw = localStorage.getItem(SLANG_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {
    // ignore storage errors
  }
  return DEFAULT_SLANG_RULES;
}

function loadSavedCachedModels(): Record<string, boolean> {
  try {
    const raw = localStorage.getItem(CACHED_MODELS_STORAGE_KEY);
    if (raw) return JSON.parse(raw);
  } catch {
    // ignore
  }
  return {};
}

export default function App() {
  // 2-Step Workflow Stage: landing -> cut (Stage 1) -> editor (Stage 2)
  const [stage, setStage] = useState<StudioStage>('landing');

  // Video & Audio source state (safeFile & videoUrl live ONLY in top-level App.tsx)
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [videoMeta, setVideoMeta] = useState<VideoSourceMeta | null>(null);
  const [isLoadingClip, setIsLoadingClip] = useState(false);
  const [clipMemoryWarning, setClipMemoryWarning] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [playbackNotice, setPlaybackNotice] = useState<string | null>(null);
  const [waveformPeaks, setWaveformPeaks] = useState<Float32Array>(
    () => new Float32Array(320),
  );

  // Audio buffers stored in refs to avoid unnecessary rerenders
  const decodedAudioRef = useRef<AudioBuffer | null>(null);
  const cleanedAudioRef = useRef<AudioBuffer | null>(null);
  const [hasCleanedAudio, setHasCleanedAudio] = useState(false);

  // SINGLE Master <video> ref + host slot refs (NEVER mount a 2nd <video> anywhere in the app!)
  const masterVideoRef = useRef<HTMLVideoElement | null>(null);
  const cutVideoSlotRef = useRef<HTMLDivElement | null>(null);
  const cropVideoSlotRef = useRef<HTMLDivElement | null>(null);
  const demoCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const playheadRef = useRef<HTMLDivElement | null>(null);
  const scrubberFillRef = useRef<HTMLDivElement | null>(null);
  const previewTimecodeRef = useRef<HTMLSpanElement | null>(null);
  const cutTimecodeRef = useRef<HTMLSpanElement | null>(null);
  const captionAnimStateRef = useRef<CaptionAnimState>(createCaptionAnimState());
  const replaceFileInputRef = useRef<HTMLInputElement | null>(null);

  // Strict ObjectURL lifecycle & metadata init tracking (NEVER revoked on stage switch or metadata update)
  const activeVideoUrlRef = useRef<string | null>(null);
  const initializedVideoUrlRef = useRef<string | null>(null);
  const uploadSeqRef = useRef<number>(0);

  // Responsive Mobile (< 1024px) 4-Tab Dock state
  const [mobileTab, setMobileTab] = useState<MobileDockTab>('crop');
  const [isDesktop, setIsDesktop] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true,
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(min-width: 1024px)');
    const sync = () => setIsDesktop(mq.matches || window.innerWidth >= 1024);
    sync();
    mq.addEventListener('change', sync);
    window.addEventListener('resize', sync);
    return () => {
      mq.removeEventListener('change', sync);
      window.removeEventListener('resize', sync);
    };
  }, []);

  // Crop, Output Ratio & Layout state
  const [outputRatio, setOutputRatio] = useState<OutputAspectRatio>('9:16');
  const [facecamCropMode, setFacecamCropMode] =
    useState<CropBoxRatioMode>('auto');
  const [gameplayCropMode, setGameplayCropMode] =
    useState<CropBoxRatioMode>('auto');
  const initialBoxes = getDefaultCropBoxes('split_50_50', 1920, 1080, '9:16');
  const [layoutPreset, setLayoutPreset] = useState<LayoutPreset>('split_50_50');
  const [seamStyle, setSeamStyle] = useState<SeamStyle>('glow');
  const [aspectLock, setAspectLock] = useState<boolean>(true);
  const [facecamBox, setFacecamBox] = useState<CropBox>(initialBoxes.facecam);
  const [gameplayBox, setGameplayBox] = useState<CropBox>(initialBoxes.gameplay);
  const [showSafeZone, setShowSafeZone] = useState<boolean>(false);

  // Playback & Trim state
  const [currentTime, setCurrentTime] = useState<number>(0);
  const currentTimeRef = useRef<number>(0);
  const playbackClockRef = useRef<{
    mediaTime: number;
    perfTime: number;
    lastRawTime: number;
  }>({
    mediaTime: 0,
    perfTime: 0,
    lastRawTime: -1,
  });
  const [trimStart, setTrimStart] = useState<number>(0);
  const [trimEnd, setTrimEnd] = useState<number>(12);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [loopCut, setLoopCut] = useState<boolean>(true);
  const [playbackRate, setPlaybackRate] = useState<number>(1);

  // Mobile / Low-RAM auto-detection (<= 4GB RAM or phone UA)
  const [isMobileLowRam] = useState<boolean>(() => isMobileOrLowRamDevice());

  // Captions & 100% Local AI Engine state
  const [words, setWords] = useState<WordToken[]>([]);
  const [syncOffsetMs, setSyncOffsetMs] = useState<number>(DEFAULT_SYNC_OFFSET_MS);
  const [captionStyle, setCaptionStyle] = useState<CaptionStyle>(
    loadSavedStylePreset,
  );
  const [stylePresetSaved, setStylePresetSaved] = useState(false);

  const handleSaveStylePreset = useCallback(() => {
    try {
      localStorage.setItem(
        STYLE_PRESET_STORAGE_KEY,
        JSON.stringify(captionStyle),
      );
      setStylePresetSaved(true);
      window.setTimeout(() => setStylePresetSaved(false), 2600);
    } catch {
      // ignore storage errors
    }
  }, [captionStyle]);
  const [cloudEngine, setCloudEngine] = useState<CloudAiEngine>('nova-3');
  const [focusMainSpeaker, setFocusMainSpeaker] = useState<boolean>(true);
  const [customTerms, setCustomTerms] = useState<string>('');
  const [aiStatusNotice, setAiStatusNotice] = useState<string | null>(null);
  const cloudAbortRef = useRef<AbortController | null>(null);
  const [whisperModel, setWhisperModel] = useState<WhisperModelId>(
    'di12355/whisper-hinglish-swift-onnx',
  );
  const [activeLoadedModelId, setActiveLoadedModelId] =
    useState<WhisperModelId | null>(null);
  const [languageMode, setLanguageMode] = useState<LanguageMode>('hinglish');
  const [vocalFocus, setVocalFocus] = useState<VocalFocusOptions>({
    enabled: true,
    strength: 'balanced',
  });
  const [slangRules, setSlangRules] = useState<SlangRule[]>(loadSavedSlangRules);
  const [cachedModels, setCachedModels] = useState<Record<string, boolean>>(
    loadSavedCachedModels,
  );

  // "Test AI Audio (16kHz)" diagnostic preview state & refs
  const aiAudioElRef = useRef<HTMLAudioElement | null>(null);
  const aiAudioUrlRef = useRef<string | null>(null);
  const aiAudioCacheKeyRef = useRef<string | null>(null);
  const [isTestingAiAudio, setIsTestingAiAudio] = useState(false);
  const [aiAudioTestInfo, setAiAudioTestInfo] = useState<{
    durationSec: number;
    sampleRate: number;
    sampleCount: number;
  } | null>(null);
  const [aiAudioTestError, setAiAudioTestError] = useState<string | null>(null);

  // Local Hardware Acceleration Status
  const [hardwareMode, setHardwareMode] = useState<HardwareMode>('detecting');
  const [hardwareFallbackNotice, setHardwareFallbackNotice] = useState<
    string | null
  >(null);
  const [modelProgress, setModelProgress] = useState<ModelLoadProgress>({
    status: 'idle',
    progress: 0,
    message: '',
  });
  const [transcriptionProgress, setTranscriptionProgress] =
    useState<TranscriptionProgress>({
      stage: 'idle',
      percent: 0,
      message: '',
    });

  // Modals & Export state
  const [settingsOpen, setSettingsOpen] = useState<boolean>(false);
  const [exportModalOpen, setExportModalOpen] = useState<boolean>(false);
  const [hdClarity, setHdClarity] = useState<boolean>(false);
  const [isExporting, setIsExporting] = useState<boolean>(false);
  const [exportProgress, setExportProgress] = useState({
    percent: 0,
    etaSeconds: 0,
    message: 'Preparing encoder...',
  });
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportResult, setExportResult] = useState<ExportReadyResult | null>(
    null,
  );
  const exportAbortRef = useRef<AbortController | null>(null);
  const exportResultRef = useRef<ExportReadyResult | null>(null);

  // Undo / Redo History Stack
  const historyRef = useRef<StudioSnapshot[]>([]);
  const historyIndexRef = useRef<number>(-1);
  const [historyMeta, setHistoryMeta] = useState({ index: -1, length: 0 });

  // Dedicated Whisper Web Worker ref + active transcription promise callback + streaming accumulator
  const workerRef = useRef<Worker | null>(null);
  const pendingTranscribeRef = useRef<{
    requestId: string;
    languageMode: LanguageMode;
    slangRules: SlangRule[];
    streamedWords: WordToken[];
    resolve: (result: {
      words: WordToken[];
      backend: 'webgpu' | 'wasm';
      effectiveModelId?: WhisperModelId;
    }) => void;
    reject: (err: Error) => void;
  } | null>(null);

  // Latest render refs so 60fps requestAnimationFrame loop never restarts on state edits
  const renderStateRef = useRef({
    stage,
    videoMeta,
    layoutPreset,
    seamStyle,
    facecamBox,
    gameplayBox,
    words,
    captionStyle,
    trimStart,
    trimEnd,
    syncOffsetMs,
    hdClarity,
    isPlaying,
    isExporting,
    loopCut,
    playbackRate,
  });

  renderStateRef.current = {
    stage,
    videoMeta,
    layoutPreset,
    seamStyle,
    facecamBox,
    gameplayBox,
    words,
    captionStyle,
    trimStart,
    trimEnd,
    syncOffsetMs,
    hdClarity,
    isPlaying,
    isExporting,
    loopCut,
    playbackRate,
  };

  // Safe Export Result replacement with ObjectURL cleanup
  const replaceExportResult = useCallback((next: ExportReadyResult | null) => {
    if (exportResultRef.current?.previewUrl) {
      URL.revokeObjectURL(exportResultRef.current.previewUrl);
    }
    exportResultRef.current = next;
    setExportResult(next);
  }, []);

  const stopAndClearAiAudioPreview = useCallback(() => {
    if (aiAudioElRef.current) {
      aiAudioElRef.current.pause();
      aiAudioElRef.current.src = '';
      aiAudioElRef.current = null;
    }
    if (aiAudioUrlRef.current) {
      URL.revokeObjectURL(aiAudioUrlRef.current);
      aiAudioUrlRef.current = null;
    }
    aiAudioCacheKeyRef.current = null;
    setIsTestingAiAudio(false);
    setAiAudioTestInfo(null);
    setAiAudioTestError(null);
  }, []);

  // Clean up export preview & AI audio preview ObjectURLs on unmount
  useEffect(() => {
    return () => {
      if (exportResultRef.current?.previewUrl) {
        URL.revokeObjectURL(exportResultRef.current.previewUrl);
      }
      if (aiAudioElRef.current) {
        aiAudioElRef.current.pause();
        aiAudioElRef.current = null;
      }
      if (aiAudioUrlRef.current) {
        URL.revokeObjectURL(aiAudioUrlRef.current);
        aiAudioUrlRef.current = null;
      }
    };
  }, []);

  // Persist custom slang rules in localStorage
  useEffect(() => {
    try {
      localStorage.setItem(SLANG_STORAGE_KEY, JSON.stringify(slangRules));
    } catch {
      // ignore storage quota errors
    }
  }, [slangRules]);

  // Snapshot helpers for Undo / Redo
  const captureSnapshot = useCallback(
    (overrides?: Partial<StudioSnapshot>): StudioSnapshot => ({
      outputRatio,
      facecamCropMode,
      gameplayCropMode,
      facecamBox,
      gameplayBox,
      layoutPreset,
      seamStyle,
      aspectLock,
      trimStart,
      trimEnd,
      words,
      syncOffsetMs,
      ...overrides,
    }),
    [
      outputRatio,
      facecamCropMode,
      gameplayCropMode,
      facecamBox,
      gameplayBox,
      layoutPreset,
      seamStyle,
      aspectLock,
      trimStart,
      trimEnd,
      words,
      syncOffsetMs,
    ],
  );

  const pushHistory = useCallback((snapshot: StudioSnapshot) => {
    const nextStack = historyRef.current.slice(0, historyIndexRef.current + 1);
    nextStack.push(snapshot);
    if (nextStack.length > 50) nextStack.shift();
    historyRef.current = nextStack;
    historyIndexRef.current = nextStack.length - 1;
    setHistoryMeta({ index: historyIndexRef.current, length: nextStack.length });
  }, []);

  const applySnapshot = useCallback((snap: StudioSnapshot) => {
    setOutputRatio(snap.outputRatio);
    setFacecamCropMode(snap.facecamCropMode);
    setGameplayCropMode(snap.gameplayCropMode);
    setFacecamBox(snap.facecamBox);
    setGameplayBox(snap.gameplayBox);
    setLayoutPreset(snap.layoutPreset);
    setSeamStyle(snap.seamStyle);
    setAspectLock(snap.aspectLock);
    setTrimStart(snap.trimStart);
    setTrimEnd(snap.trimEnd);
    setWords(snap.words);
    setSyncOffsetMs(snap.syncOffsetMs);
  }, []);

  const handleUndo = useCallback(() => {
    if (historyIndexRef.current <= 0) return;
    historyIndexRef.current -= 1;
    applySnapshot(historyRef.current[historyIndexRef.current]);
    setHistoryMeta({
      index: historyIndexRef.current,
      length: historyRef.current.length,
    });
  }, [applySnapshot]);

  const handleRedo = useCallback(() => {
    if (historyIndexRef.current >= historyRef.current.length - 1) return;
    historyIndexRef.current += 1;
    applySnapshot(historyRef.current[historyIndexRef.current]);
    setHistoryMeta({
      index: historyIndexRef.current,
      length: historyRef.current.length,
    });
  }, [applySnapshot]);

  // Terminate Whisper Web Worker immediately to release 100% of ONNX WASM RAM back to OS
  const terminateWhisperWorker = useCallback(() => {
    if (workerRef.current) {
      workerRef.current.terminate();
      workerRef.current = null;
    }
  }, []);

  // Spawn or respawn the dedicated Local Whisper Web Worker
  const spawnWhisperWorker = useCallback(() => {
    terminateWhisperWorker();

    try {
      const worker = new Worker(
        new URL('./workers/whisperWorker.ts', import.meta.url),
        { type: 'module' },
      );
      workerRef.current = worker;

      worker.onmessage = (e: MessageEvent) => {
        const msg = e.data;
        if (!msg) return;

        if (msg.type === 'hardware') {
          setHardwareMode(msg.mode);
          if (msg.fallbackNotice) {
            setHardwareFallbackNotice(msg.fallbackNotice);
          }
        } else if (msg.type === 'model_progress') {
          setModelProgress({
            status: msg.status,
            file: msg.file,
            progress: msg.progress,
            message: msg.message,
          });
          if (msg.status === 'ready' && msg.modelId) {
            setActiveLoadedModelId(msg.modelId as WhisperModelId);
            setCachedModels((prev) => {
              const updated = { ...prev, [msg.modelId]: true };
              try {
                localStorage.setItem(
                  CACHED_MODELS_STORAGE_KEY,
                  JSON.stringify(updated),
                );
              } catch {
                // ignore
              }
              return updated;
            });
          }
        } else if (msg.type === 'transcribe_status') {
          setTranscriptionProgress({
            stage: 'transcribing',
            percent: msg.percent,
            message: msg.message,
          });
        } else if (msg.type === 'progress') {
          // Live Streaming Captions from sequential 15s overlapping windows:
          // Replace words with the freshly stitched `wordsSoFar` so overlap seam dedup stays exact live!
          const pending = pendingTranscribeRef.current;
          if (pending && pending.requestId === msg.requestId) {
            const liveWords = processTranscriptWords(
              msg.wordsSoFar ?? [],
              pending.languageMode,
              pending.slangRules,
              pending.languageMode === 'hinglish',
            );
            pending.streamedWords = liveWords;
            setWords(liveWords);
            setTranscriptionProgress({
              stage: 'transcribing',
              percent: msg.percent,
              message: msg.message,
            });
          }
        } else if (msg.type === 'transcribe_segment') {
          // Live Streaming Captions: show each completed speech window immediately!
          // For Hinglish Swift, skip Devanagari transliteration so native Romanized Hinglish stays intact.
          const pending = pendingTranscribeRef.current;
          if (pending && pending.requestId === msg.requestId) {
            const cleanedSeg = processTranscriptWords(
              msg.words ?? [],
              pending.languageMode,
              pending.slangRules,
              pending.languageMode === 'hinglish',
            );
            if (cleanedSeg.length > 0) {
              pending.streamedWords = [...pending.streamedWords, ...cleanedSeg];
              setWords(pending.streamedWords);
            }
            setTranscriptionProgress({
              stage: 'transcribing',
              percent: msg.percent,
              message: msg.message,
            });
          }
        } else if (msg.type === 'transcribe_result') {
          if (
            pendingTranscribeRef.current &&
            pendingTranscribeRef.current.requestId === msg.requestId
          ) {
            pendingTranscribeRef.current.resolve({
              words: msg.words,
              backend: msg.backend,
              effectiveModelId: msg.effectiveModelId,
            });
            pendingTranscribeRef.current = null;
          }
        } else if (msg.type === 'transcribe_error') {
          if (
            pendingTranscribeRef.current &&
            pendingTranscribeRef.current.requestId === msg.requestId
          ) {
            pendingTranscribeRef.current.reject(new Error(msg.error));
            pendingTranscribeRef.current = null;
          }
        }
      };

      worker.postMessage({ type: 'detect_hardware' });
    } catch {
      setHardwareMode('wasm');
    }
  }, [terminateWhisperWorker]);

  // Detect WebGPU on desktop & keep mobile idle RAM at zero (spawn worker on demand on phones!)
  useEffect(() => {
    if (isMobileLowRam) {
      setHardwareMode('wasm');
      return () => {
        terminateWhisperWorker();
      };
    }

    (async () => {
      try {
        const nav = navigator as Navigator & {
          gpu?: { requestAdapter: () => Promise<unknown | null> };
        };
        if (nav?.gpu) {
          const adapter = await nav.gpu.requestAdapter();
          if (adapter) {
            setHardwareMode('webgpu');
            return;
          }
        }
      } catch {
        // fall through to WASM
      }
      setHardwareMode('wasm');
    })();

    spawnWhisperWorker();

    return () => {
      terminateWhisperWorker();
    };
  }, [isMobileLowRam, spawnWhisperWorker, terminateWhisperWorker]);

  // Cancel active Cloud or Local Whisper transcription cleanly and release RAM
  const handleCancelTranscription = useCallback(() => {
    if (cloudAbortRef.current) {
      cloudAbortRef.current.abort();
      cloudAbortRef.current = null;
    }
    if (pendingTranscribeRef.current) {
      try {
        workerRef.current?.postMessage({
          type: 'cancel',
          requestId: pendingTranscribeRef.current.requestId,
        });
      } catch {
        // ignore
      }
      pendingTranscribeRef.current.reject(new Error('CANCELLED_BY_USER'));
      pendingTranscribeRef.current = null;
    }
    setModelProgress({ status: 'idle', progress: 0, message: '' });
    setTranscriptionProgress({ stage: 'idle', percent: 0, message: '' });
    // Always terminate immediately on cancel to reclaim 100% of ONNX WASM RAM
    terminateWhisperWorker();
    if (!isMobileLowRam) {
      spawnWhisperWorker();
    }
  }, [isMobileLowRam, spawnWhisperWorker, terminateWhisperWorker]);

  // Memory-safe Delete Clip reset (cleanly revokes ObjectURL, resets <video>, clears all buffers & returns to Stage 1A)
  const handleDeleteClip = useCallback(() => {
    uploadSeqRef.current += 1;
    handleCancelTranscription();
    exportAbortRef.current?.abort();

    const v = masterVideoRef.current;
    if (v) {
      v.pause();
      if (v.hasAttribute('src')) {
        v.removeAttribute('src');
        v.load();
      }
    }

    if (activeVideoUrlRef.current) {
      URL.revokeObjectURL(activeVideoUrlRef.current);
      activeVideoUrlRef.current = null;
    }
    initializedVideoUrlRef.current = null;

    replaceExportResult(null);
    stopAndClearAiAudioPreview();
    decodedAudioRef.current = null;
    cleanedAudioRef.current = null;
    setHasCleanedAudio(false);

    setIsPlaying(false);
    setVideoFile(null);
    setVideoUrl(null);
    setVideoMeta(null);
    setClipMemoryWarning(null);
    setUploadError(null);
    setPlaybackNotice(null);
    setAiStatusNotice(null);
    setWords([]);
    setSyncOffsetMs(DEFAULT_SYNC_OFFSET_MS);
    setTrimStart(0);
    setTrimEnd(12);
    setCurrentTime(0);
    currentTimeRef.current = 0;
    playbackClockRef.current = { mediaTime: 0, perfTime: 0, lastRawTime: -1 };
    setWaveformPeaks(new Float32Array(320));
    captionAnimStateRef.current = createCaptionAnimState();
    setTranscriptionProgress({ stage: 'idle', percent: 0, message: '' });

    historyRef.current = [];
    historyIndexRef.current = -1;
    setHistoryMeta({ index: -1, length: 0 });

    if (replaceFileInputRef.current) {
      replaceFileInputRef.current.value = '';
    }

    setStage('landing');
  }, [handleCancelTranscription, replaceExportResult, stopAndClearAiAudioPreview]);

  // Load Demo Test Pattern -> enters Stage 1 (Cut Screen) by default, or Stage 2 when requested
  const handleLoadDemo = useCallback(
    (targetStage: 'cut' | 'editor' = 'cut') => {
      uploadSeqRef.current += 1;
      setUploadError(null);
      setPlaybackNotice(null);
      setIsPlaying(false);
      replaceExportResult(null);
      stopAndClearAiAudioPreview();

      if (activeVideoUrlRef.current) {
        URL.revokeObjectURL(activeVideoUrlRef.current);
        activeVideoUrlRef.current = null;
      }
      setVideoFile(null);
      setVideoUrl(null);
      setClipMemoryWarning(null);
      initializedVideoUrlRef.current = '__demo__';

      const { audioBuffer, waveformPeaks: demoPeaks } = createDemoAudioBuffer();
      decodedAudioRef.current = audioBuffer;
      cleanedAudioRef.current = null;
      setHasCleanedAudio(false);
      setWaveformPeaks(demoPeaks);

      const demoWords = getDemoWords();
      const demoBoxes = getDefaultCropBoxes(
        'split_50_50',
        DEMO_WIDTH,
        DEMO_HEIGHT,
        outputRatio,
      );
      demoBoxes.facecam = lockBoxToTargetAspect(
        { x: 0.03, y: 0.06, w: 0.3, h: 0.44 },
        getTargetBoxAspectRatio('split_50_50', 'facecam', outputRatio),
        DEMO_WIDTH,
        DEMO_HEIGHT,
      );
      demoBoxes.gameplay = lockBoxToTargetAspect(
        { x: 0.35, y: 0.06, w: 0.52, h: 0.88 },
        getTargetBoxAspectRatio('split_50_50', 'gameplay', outputRatio),
        DEMO_WIDTH,
        DEMO_HEIGHT,
      );

      setVideoMeta({
        name: 'demo-hinglish-clutch-1080p.mp4',
        url: '',
        duration: DEMO_DURATION_SEC,
        width: DEMO_WIDTH,
        height: DEMO_HEIGHT,
        isDemo: true,
      });
      setLayoutPreset('split_50_50');
      setSeamStyle('glow');
      setAspectLock(true);
      setFacecamCropMode('auto');
      setGameplayCropMode('auto');
      setFacecamBox(demoBoxes.facecam);
      setGameplayBox(demoBoxes.gameplay);
      setTrimStart(0);
      setTrimEnd(DEMO_DURATION_SEC);
      setCurrentTime(1.2);
      currentTimeRef.current = 1.2;
      playbackClockRef.current = { mediaTime: 1.2, perfTime: 0, lastRawTime: -1 };
      captionAnimStateRef.current = createCaptionAnimState();
      setWords(demoWords);
      setSyncOffsetMs(DEFAULT_SYNC_OFFSET_MS);
      setTranscriptionProgress({ stage: 'idle', percent: 0, message: '' });
      setStage(targetStage);

      historyRef.current = [
        {
          outputRatio,
          facecamCropMode: 'auto',
          gameplayCropMode: 'auto',
          facecamBox: demoBoxes.facecam,
          gameplayBox: demoBoxes.gameplay,
          layoutPreset: 'split_50_50',
          seamStyle: 'glow',
          aspectLock: true,
          trimStart: 0,
          trimEnd: DEMO_DURATION_SEC,
          words: demoWords,
          syncOffsetMs: DEFAULT_SYNC_OFFSET_MS,
        },
      ];
      historyIndexRef.current = 0;
      setHistoryMeta({ index: 0, length: 1 });
    },
    [outputRatio, replaceExportResult, stopAndClearAiAudioPreview],
  );

  // Support ?autostart=1 (Stage 2 Editor) or ?autostart=cut (Stage 1 Cut Screen)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const autostart = params.get('autostart');
    if (autostart === '1') {
      handleLoadDemo('editor');
    } else if (autostart === 'cut') {
      handleLoadDemo('cut');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Upload Real Horizontal Video File -> immediately detaches bytes from Android's expiring content:// URI
  const handleFileSelected = useCallback(
    async (selectedFile: File) => {
      const seq = ++uploadSeqRef.current;
      setUploadError(null);
      setClipMemoryWarning(null);
      setPlaybackNotice(null);
      setIsLoadingClip(true);

      try {
        // Detach uploaded bytes into a permanent browser-owned Blob/File BEFORE input.value is cleared
        const { safeFile, safeBlob, memoryWarning } =
          await detachUploadedFileToMemory(selectedFile, isMobileLowRam);

        if (uploadSeqRef.current !== seq) return;

        setIsPlaying(false);
        replaceExportResult(null);
        stopAndClearAiAudioPreview();

        // Revoke ONLY the previous uploaded file's blob: URL when replacing with a different file
        // (NEVER put URL.revokeObjectURL in a React useEffect cleanup!)
        if (activeVideoUrlRef.current) {
          URL.revokeObjectURL(activeVideoUrlRef.current);
          activeVideoUrlRef.current = null;
        }

        const objectUrl = URL.createObjectURL(safeBlob);
        activeVideoUrlRef.current = objectUrl;
        initializedVideoUrlRef.current = null;
        setVideoFile(safeFile);
        setVideoUrl(objectUrl);
        setClipMemoryWarning(memoryWarning);

        decodedAudioRef.current = null;
        cleanedAudioRef.current = null;
        setHasCleanedAudio(false);
        setWords([]);
        setSyncOffsetMs(DEFAULT_SYNC_OFFSET_MS);
        setTrimStart(0);
        setTrimEnd(0);
        setCurrentTime(0);
        currentTimeRef.current = 0;
        playbackClockRef.current = { mediaTime: 0, perfTime: 0, lastRawTime: -1 };
        historyRef.current = [];
        historyIndexRef.current = -1;
        setHistoryMeta({ index: -1, length: 0 });
        captionAnimStateRef.current = createCaptionAnimState();
        setTranscriptionProgress({ stage: 'idle', percent: 0, message: '' });

        // Instant lightweight fallback waveform so video playback & cutting start immediately with zero freeze
        setWaveformPeaks(createFallbackWaveformPeaks(360));

        setVideoMeta({
          name: safeFile.name,
          url: objectUrl,
          file: safeFile,
          size: safeFile.size,
          duration: 0,
          width: 1920,
          height: 1080,
          isDemo: false,
        });
        setStage('cut');

        // Decode full audio waveform asynchronously in background (skip auto-decode for >80MB files)
        if (safeFile.size <= MAX_AUTO_WAVEFORM_BYTES) {
          window.setTimeout(() => {
            decodeAudioWithTimeout(safeFile, 10_000, objectUrl)
              .then((audioBuf) => {
                if (uploadSeqRef.current !== seq) return;
                decodedAudioRef.current = audioBuf;
                const peaks = extractWaveformPeaks(audioBuf.getChannelData(0), 360);
                setWaveformPeaks(peaks);
              })
              .catch(() => {
                // Keep clean fallback waveform bar if file has no audio or fails WebAudio decode
              });
          }, 80);
        }
      } catch (err) {
        if (uploadSeqRef.current !== seq) return;
        const friendlyMsg = isNotReadableFileError(err)
          ? ANDROID_FILE_ACCESS_ERROR_MESSAGE
          : err instanceof Error
            ? err.message
            : 'Could not read the selected video file.';
        setUploadError(friendlyMsg);
        if (stage !== 'landing') {
          setTranscriptionProgress({
            stage: 'error',
            percent: 0,
            message: 'File access error',
            error: friendlyMsg,
          });
        }
      } finally {
        if (uploadSeqRef.current === seq) {
          setIsLoadingClip(false);
        }
      }
    },
    [isMobileLowRam, replaceExportResult, stage, stopAndClearAiAudioPreview],
  );

  // Handle video metadata ready for real uploaded videos (ALWAYS initialize full duration trimStart=0, trimEnd=video.duration)
  const handleVideoLoadedMetadata = useCallback(
    (meta: { duration: number; width: number; height: number }) => {
      if (!Number.isFinite(meta.duration) || meta.duration <= 0) {
        return;
      }

      const fullDuration = Number(meta.duration.toFixed(3));
      const realWidth = meta.width > 0 ? meta.width : 1920;
      const realHeight = meta.height > 0 ? meta.height : 1080;

      setVideoMeta((prev) =>
        prev
          ? {
              ...prev,
              duration: fullDuration,
              width: realWidth,
              height: realHeight,
            }
          : prev,
      );

      const currentUrl = activeVideoUrlRef.current;

      // Initial metadata load for this uploaded video -> ALWAYS set FULL duration [0, video.duration]
      if (currentUrl && initializedVideoUrlRef.current !== currentUrl) {
        initializedVideoUrlRef.current = currentUrl;

        const boxes = getDefaultCropBoxes(
          layoutPreset,
          realWidth,
          realHeight,
          outputRatio,
        );
        setFacecamCropMode('auto');
        setGameplayCropMode('auto');
        setFacecamBox(boxes.facecam);
        setGameplayBox(boxes.gameplay);
        setTrimStart(0);
        setTrimEnd(fullDuration);
        setCurrentTime(0);
        currentTimeRef.current = 0;
        playbackClockRef.current = { mediaTime: 0, perfTime: 0, lastRawTime: -1 };

        historyRef.current = [
          {
            outputRatio,
            facecamCropMode: 'auto',
            gameplayCropMode: 'auto',
            facecamBox: boxes.facecam,
            gameplayBox: boxes.gameplay,
            layoutPreset,
            seamStyle,
            aspectLock,
            trimStart: 0,
            trimEnd: fullDuration,
            words: [],
            syncOffsetMs: DEFAULT_SYNC_OFFSET_MS,
          },
        ];
        historyIndexRef.current = 0;
        setHistoryMeta({ index: 0, length: 1 });
        return;
      }

      // NEVER call video.currentTime = ... inside metadata/durationchange after initial load!
      // (Preventing mid-playback stalls on Android Chrome when durationchange fires.)
    },
    [layoutPreset, seamStyle, aspectLock, outputRatio],
  );

  // Trigger masterVideo.load() STRICTLY when videoUrl changes (NEVER revoke blob URLs in cleanup!)
  useEffect(() => {
    const v = masterVideoRef.current;
    if (!v) return;
    if (!videoUrl) {
      v.pause();
      if (v.hasAttribute('src')) {
        v.removeAttribute('src');
        v.load();
      }
      return;
    }
    v.load();
  }, [videoUrl]);

  // Position the SINGLE mounted master <video> over Cut Screen or Source Cropper,
  // or keep it alive offscreen at 1x1 opacity:0.001 (NEVER display:none or unmounted!)
  useLayoutEffect(() => {
    const v = masterVideoRef.current;
    if (!v) return;

    const forActiveExport = Boolean(
      videoUrl && !videoMeta?.isDemo && (isExporting || exportModalOpen),
    );

    const parkOffscreen = () => {
      v.style.position = 'fixed';
      v.style.left = '0px';
      v.style.top = '0px';
      v.style.width = forActiveExport ? '160px' : '16px';
      v.style.height = forActiveExport ? '90px' : '9px';
      v.style.opacity = forActiveExport ? '0.05' : '0.01';
      v.style.pointerEvents = 'none';
      v.style.zIndex = forActiveExport ? '45' : '-1';
      v.style.clipPath = 'none';
      v.style.borderRadius = '0px';
    };

    const shouldShowSlot =
      Boolean(videoUrl) &&
      !videoMeta?.isDemo &&
      !settingsOpen &&
      (stage === 'cut' ||
        (stage === 'editor' && (isDesktop || mobileTab === 'crop')));

    if (!shouldShowSlot) {
      parkOffscreen();
      return;
    }

    const slotEl =
      stage === 'cut' ? cutVideoSlotRef.current : cropVideoSlotRef.current;
    if (!slotEl) {
      parkOffscreen();
      return;
    }

    const scrollParent = slotEl.closest(
      '[data-video-scroll-container="true"]',
    ) as HTMLElement | null;

    const syncSlotGeometry = () => {
      const rect = slotEl.getBoundingClientRect();
      if (rect.width < 8 || rect.height < 8) {
        parkOffscreen();
        return;
      }

      v.style.position = 'fixed';
      v.style.left = `${rect.left}px`;
      v.style.top = `${rect.top}px`;
      v.style.width = `${rect.width}px`;
      v.style.height = `${rect.height}px`;
      v.style.opacity = '1';
      v.style.pointerEvents = 'none';
      v.style.zIndex = '10';
      v.style.objectFit = stage === 'cut' ? 'contain' : 'fill';
      v.style.borderRadius = stage === 'cut' ? '12px' : '8px';

      if (scrollParent) {
        const sr = scrollParent.getBoundingClientRect();
        const clipTop = Math.max(0, sr.top - rect.top);
        const clipRight = Math.max(0, rect.right - sr.right);
        const clipBottom = Math.max(0, rect.bottom - sr.bottom);
        const clipLeft = Math.max(0, sr.left - rect.left);
        if (clipTop > 0 || clipRight > 0 || clipBottom > 0 || clipLeft > 0) {
          v.style.clipPath = `inset(${clipTop}px ${clipRight}px ${clipBottom}px ${clipLeft}px round 8px)`;
        } else {
          v.style.clipPath = 'none';
        }
      } else {
        v.style.clipPath = 'none';
      }
    };

    syncSlotGeometry();
    const rafId = requestAnimationFrame(syncSlotGeometry);
    const ro = new ResizeObserver(syncSlotGeometry);
    ro.observe(slotEl);
    if (scrollParent) {
      ro.observe(scrollParent);
      scrollParent.addEventListener('scroll', syncSlotGeometry, { passive: true });
    }
    window.addEventListener('resize', syncSlotGeometry);

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      if (scrollParent) {
        scrollParent.removeEventListener('scroll', syncSlotGeometry);
      }
      window.removeEventListener('resize', syncSlotGeometry);
    };
  }, [
    stage,
    videoUrl,
    videoMeta?.isDemo,
    videoMeta?.width,
    videoMeta?.height,
    isDesktop,
    mobileTab,
    isExporting,
    exportModalOpen,
    settingsOpen,
  ]);

  // Switch between Stage 1 (Cut Screen) and Stage 2 (Editing Dashboard)
  const handleSwitchStage = useCallback((nextStage: 'cut' | 'editor') => {
    setIsPlaying(false);
    const st = renderStateRef.current;
    const v = masterVideoRef.current;
    if (v && !st.videoMeta?.isDemo) {
      v.pause();
    }

    // Ensure valid trimEnd fallback if user clicked Continue rapidly
    const safeDur = st.videoMeta?.duration ?? 0;
    const validEnd =
      st.trimEnd > st.trimStart + 0.15
        ? st.trimEnd
        : safeDur > 0
          ? safeDur
          : 12;
    if (validEnd !== st.trimEnd) {
      setTrimEnd(validEnd);
    }

    if (nextStage === 'editor') {
      // Lock Dashboard start directly to the cut clip's exact trimStart (explicit one-time seek)
      currentTimeRef.current = st.trimStart;
      playbackClockRef.current = {
        mediaTime: st.trimStart,
        perfTime: performance.now(),
        lastRawTime: st.trimStart,
      };
      setCurrentTime(st.trimStart);
      if (
        v &&
        !st.videoMeta?.isDemo &&
        Math.abs(v.currentTime - st.trimStart) > 0.05
      ) {
        v.currentTime = st.trimStart;
      }
    } else {
      setCurrentTime(currentTimeRef.current);
    }
    setStage(nextStage);
  }, []);

  // Sync playbackRate to the single master HTMLVideoElement
  useEffect(() => {
    if (masterVideoRef.current) {
      masterVideoRef.current.playbackRate = playbackRate;
    }
  }, [playbackRate]);

  // Direct DOM updater for playhead + cut scrubber + timecode labels (ZERO React re-renders at 60fps!)
  const syncDomPlaybackIndicators = useCallback((timeSec: number) => {
    const st = renderStateRef.current;
    const dur = Math.max(0.1, st.videoMeta?.duration ?? 12);
    const clipTotal = Math.max(0.1, st.trimEnd - st.trimStart);
    const clipElapsed = Math.max(0, Math.min(clipTotal, timeSec - st.trimStart));

    if (playheadRef.current) {
      const parentWidth = playheadRef.current.parentElement?.clientWidth ?? 0;
      if (parentWidth > 0) {
        const frac =
          st.stage === 'editor'
            ? Math.max(0, Math.min(1, clipElapsed / clipTotal))
            : Math.max(0, Math.min(1, timeSec / dur));
        playheadRef.current.style.transform = `translate3d(${frac * parentWidth}px, 0, 0)`;
      }
    }

    if (scrubberFillRef.current) {
      const pct = Math.max(0, Math.min(100, (clipElapsed / clipTotal) * 100));
      scrubberFillRef.current.style.width = `${pct}%`;
    }

    const label = `${formatTimecode(clipElapsed).slice(0, 7)} / ${formatTimecode(clipTotal).slice(0, 7)}`;

    if (previewTimecodeRef.current) {
      previewTimecodeRef.current.textContent = label;
    }
    if (cutTimecodeRef.current) {
      cutTimecodeRef.current.textContent = `${formatTimecode(timeSec)} · ${clipTotal.toFixed(2)}s selected`;
    }
  }, []);

  // Seek helper (explicit user action -> syncs React state + single master video + DOM)
  const handleSeek = useCallback(
    (timeSec: number) => {
      const st = renderStateRef.current;
      const dur = Math.max(0.1, st.videoMeta?.duration ?? 12);
      const minBound = st.stage === 'editor' ? st.trimStart : 0;
      const maxBound =
        st.stage === 'editor' && st.trimEnd > st.trimStart + 0.15
          ? st.trimEnd
          : dur;
      const clamped = Math.max(minBound, Math.min(maxBound, timeSec));
      currentTimeRef.current = clamped;
      playbackClockRef.current = {
        mediaTime: clamped,
        perfTime: performance.now(),
        lastRawTime: clamped,
      };
      setCurrentTime(clamped);
      syncDomPlaybackIndicators(clamped);
      if (masterVideoRef.current && !st.videoMeta?.isDemo) {
        masterVideoRef.current.currentTime = clamped;
      }
    },
    [syncDomPlaybackIndicators],
  );

  const handleTogglePlay = useCallback(async () => {
    const st = renderStateRef.current;
    if (!st.videoMeta || st.isExporting) return;

    if (st.isPlaying) {
      setIsPlaying(false);
      setCurrentTime(currentTimeRef.current);
      if (masterVideoRef.current && !st.videoMeta.isDemo) {
        masterVideoRef.current.pause();
        playbackClockRef.current = {
          mediaTime: masterVideoRef.current.currentTime,
          perfTime: performance.now(),
          lastRawTime: masterVideoRef.current.currentTime,
        };
      }
    } else {
      setPlaybackNotice(null);
      const hasValidTrimRange = st.trimEnd > st.trimStart + 0.15;
      if (
        hasValidTrimRange &&
        (currentTimeRef.current < st.trimStart ||
          shouldResetPlaybackToTrimStart(
            currentTimeRef.current,
            st.trimStart,
            st.trimEnd,
          ))
      ) {
        currentTimeRef.current = st.trimStart;
        playbackClockRef.current = {
          mediaTime: st.trimStart,
          perfTime: performance.now(),
          lastRawTime: st.trimStart,
        };
        syncDomPlaybackIndicators(st.trimStart);
        if (masterVideoRef.current && !st.videoMeta.isDemo) {
          masterVideoRef.current.currentTime = st.trimStart;
        }
      }

      if (st.videoMeta.isDemo) {
        setIsPlaying(true);
        return;
      }

      const v = masterVideoRef.current;
      if (!v) return;

      v.playbackRate = st.playbackRate;
      v.muted = false;
      try {
        await v.play();
        setPlaybackNotice(null);
        setIsPlaying(true);
      } catch (err) {
        setIsPlaying(false);
        const isNotAllowed =
          err instanceof DOMException && err.name === 'NotAllowedError';
        setPlaybackNotice(
          isNotAllowed
            ? 'Tap to start playback with audio'
            : 'Video still buffering — tap Play again',
        );
      }
    }
  }, [syncDomPlaybackIndicators]);

  const handleStepFrame = useCallback(
    (deltaFrames: number) => {
      setIsPlaying(false);
      if (masterVideoRef.current && !renderStateRef.current.videoMeta?.isDemo) {
        masterVideoRef.current.pause();
      }
      handleSeek(currentTimeRef.current + deltaFrames * (1 / 30));
    },
    [handleSeek],
  );

  // Single helper to draw current preview frame directly from masterVideoRef.current
  const drawCurrentPreviewFrame = useCallback(() => {
    const st = renderStateRef.current;
    const meta = st.videoMeta;
    if (!meta || st.isExporting) return;

    let drawable: HTMLVideoElement | HTMLCanvasElement | null = null;
    let srcW = meta.width;
    let srcH = meta.height;

    if (meta.isDemo && demoCanvasRef.current) {
      const dCtx = demoCanvasRef.current.getContext('2d');
      if (dCtx) {
        renderDemoFrameAtTime(
          dCtx,
          meta.width,
          meta.height,
          currentTimeRef.current,
        );
      }
      drawable = demoCanvasRef.current;
    } else if (masterVideoRef.current && masterVideoRef.current.readyState >= 2) {
      drawable = masterVideoRef.current;
      if (masterVideoRef.current.videoWidth > 0) {
        srcW = masterVideoRef.current.videoWidth;
      }
      if (masterVideoRef.current.videoHeight > 0) {
        srcH = masterVideoRef.current.videoHeight;
      }
    }

    const pCanvas = previewCanvasRef.current;
    if (pCanvas && drawable && st.stage === 'editor') {
      const pCtx = pCanvas.getContext('2d');
      if (pCtx) {
        renderReelFrame({
          ctx: pCtx,
          source: drawable,
          sourceWidth: srcW,
          sourceHeight: srcH,
          outWidth: pCanvas.width,
          outHeight: pCanvas.height,
          layoutPreset: st.layoutPreset,
          seamStyle: st.seamStyle,
          facecamBox: st.facecamBox,
          gameplayBox: st.gameplayBox,
          words: st.words,
          captionStyle: st.captionStyle,
          clipTimeSec: Math.max(0, currentTimeRef.current - st.trimStart),
          syncOffsetMs: st.syncOffsetMs,
          hdClarity: st.hdClarity,
          animState: captionAnimStateRef.current,
        });
      }
    }
  }, []);

  // Anchor media clock cleanly to presented hardware video frames via requestVideoFrameCallback
  useEffect(() => {
    if (!videoMeta || videoMeta.isDemo || !isPlaying || isExporting) return;
    const v = masterVideoRef.current as
      | (HTMLVideoElement & {
          requestVideoFrameCallback?: (
            cb: (now: number, meta: { mediaTime: number }) => void,
          ) => number;
          cancelVideoFrameCallback?: (handle: number) => void;
        })
      | null;
    if (!v || typeof v.requestVideoFrameCallback !== 'function') return;

    let cancelled = false;
    let rvfcId = 0;

    const onFrame = (now: number, metadata: { mediaTime: number }) => {
      if (cancelled) return;
      if (Number.isFinite(metadata?.mediaTime)) {
        playbackClockRef.current = {
          mediaTime: metadata.mediaTime,
          perfTime: now,
          lastRawTime: v.currentTime,
        };
      }
      rvfcId = v.requestVideoFrameCallback!(onFrame);
    };

    rvfcId = v.requestVideoFrameCallback(onFrame);
    return () => {
      cancelled = true;
      if (rvfcId && typeof v.cancelVideoFrameCallback === 'function') {
        v.cancelVideoFrameCallback(rvfcId);
      }
    };
  }, [videoMeta, isPlaying, isExporting]);

  // Draw preview frame when master <video> loads data or completes an explicit seek (NEVER seeks here!)
  const handleMasterVideoFrameReady = useCallback(() => {
    const st = renderStateRef.current;
    if (st.isExporting) return;
    if (masterVideoRef.current && !st.videoMeta?.isDemo) {
      const t = masterVideoRef.current.currentTime;
      currentTimeRef.current = t;
      playbackClockRef.current = {
        mediaTime: t,
        perfTime: performance.now(),
        lastRawTime: t,
      };
    }
    drawCurrentPreviewFrame();
    syncDomPlaybackIndicators(currentTimeRef.current);
  }, [drawCurrentPreviewFrame, syncDomPlaybackIndicators]);

  // Re-render preview on demand whenever visual state changes (while paused & not exporting)
  useEffect(() => {
    if (!videoMeta || isPlaying || isExporting) return;
    const raf = requestAnimationFrame(() => {
      drawCurrentPreviewFrame();
      syncDomPlaybackIndicators(currentTimeRef.current);
    });
    let cancelled = false;
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => {
        if (!cancelled) drawCurrentPreviewFrame();
      });
    }
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
    };
  }, [
    stage,
    videoMeta,
    isPlaying,
    isExporting,
    currentTime,
    outputRatio,
    layoutPreset,
    seamStyle,
    facecamBox,
    gameplayBox,
    words,
    captionStyle,
    trimStart,
    trimEnd,
    syncOffsetMs,
    hdClarity,
    drawCurrentPreviewFrame,
    syncDomPlaybackIndicators,
  ]);

  // TRUE ZERO-LAG 60fps Playback Loop driven strictly from 60fps interpolated media clock (paused during export!)
  useEffect(() => {
    if (!videoMeta || !isPlaying || isExporting) return;
    let rafId = 0;
    let lastPerf = performance.now();

    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - lastPerf) / 1000);
      lastPerf = now;

      const st = renderStateRef.current;
      const meta = st.videoMeta;
      if (!meta || !st.isPlaying || st.isExporting) return;

      if (meta.isDemo) {
        let nextT = currentTimeRef.current + dt * st.playbackRate;
        if (shouldResetPlaybackToTrimStart(nextT, st.trimStart, st.trimEnd)) {
          if (st.loopCut) {
            nextT = st.trimStart;
          } else {
            nextT = st.trimEnd;
            currentTimeRef.current = nextT;
            syncDomPlaybackIndicators(nextT);
            drawCurrentPreviewFrame();
            setCurrentTime(nextT);
            setIsPlaying(false);
            return;
          }
        }
        currentTimeRef.current = nextT;
      } else if (masterVideoRef.current) {
        const v = masterVideoRef.current;
        // Guard with !v.seeking so we NEVER fire rapid-fire re-seeks that stall Android Chrome's decoder!
        if (
          !v.seeking &&
          (shouldResetPlaybackToTrimStart(v.currentTime, st.trimStart, st.trimEnd) ||
            v.ended)
        ) {
          if (st.loopCut && st.trimEnd > st.trimStart + 0.15) {
            v.currentTime = st.trimStart;
            playbackClockRef.current = {
              mediaTime: st.trimStart,
              perfTime: now,
              lastRawTime: st.trimStart,
            };
            if (v.paused) {
              v.play().catch(() => undefined);
            }
          } else {
            v.pause();
            const endT =
              st.trimEnd > st.trimStart + 0.15 ? st.trimEnd : v.currentTime;
            currentTimeRef.current = endT;
            playbackClockRef.current = {
              mediaTime: endT,
              perfTime: now,
              lastRawTime: endT,
            };
            syncDomPlaybackIndicators(endT);
            drawCurrentPreviewFrame();
            setCurrentTime(endT);
            setIsPlaying(false);
            return;
          }
        }

        const nextClock = computeInterpolatedMediaTime({
          mediaTime: playbackClockRef.current.mediaTime,
          perfTime: playbackClockRef.current.perfTime,
          nowPerf: now,
          playbackRate: v.playbackRate || st.playbackRate || 1,
          isPlaying: !v.paused && !v.ended,
          rawCurrentTime: v.currentTime,
          lastRawTime: playbackClockRef.current.lastRawTime,
          maxLeadSec: 0.3,
        });
        playbackClockRef.current = {
          mediaTime: nextClock.nextMediaTime,
          perfTime: nextClock.nextPerfTime,
          lastRawTime: nextClock.nextLastRawTime,
        };
        currentTimeRef.current =
          st.stage === 'editor' && st.trimEnd > st.trimStart + 0.15
            ? Math.min(st.trimEnd, nextClock.preciseVideoTime)
            : nextClock.preciseVideoTime;
      }

      // Direct GPU-composited DOM updates + 540x960 Canvas draw (no React reconciler overhead)
      syncDomPlaybackIndicators(currentTimeRef.current);
      drawCurrentPreviewFrame();
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [
    videoMeta,
    isPlaying,
    isExporting,
    drawCurrentPreviewFrame,
    syncDomPlaybackIndicators,
  ]);

  // Global Studio Keyboard Shortcuts (safely ignores typing inside inputs/textareas)
  useEffect(() => {
    if (!videoMeta) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isEditingField =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable);

      if (
        (e.metaKey || e.ctrlKey) &&
        e.key.toLowerCase() === 'z' &&
        !isEditingField
      ) {
        e.preventDefault();
        if (e.shiftKey) {
          handleRedo();
        } else {
          handleUndo();
        }
        return;
      }

      if (isEditingField) return;

      if (e.code === 'Space') {
        e.preventDefault();
        handleTogglePlay();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        handleStepFrame(-1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        handleStepFrame(1);
      } else if (e.key.toLowerCase() === 'i') {
        e.preventDefault();
        const nextStart = Math.max(
          0,
          Math.min(renderStateRef.current.trimEnd - 0.5, currentTimeRef.current),
        );
        const rounded = Number(nextStart.toFixed(3));
        setTrimStart(rounded);
        pushHistory(captureSnapshot({ trimStart: rounded }));
      } else if (e.key.toLowerCase() === 'o') {
        e.preventDefault();
        const dur = renderStateRef.current.videoMeta?.duration ?? 12;
        const nextEnd = Math.min(
          dur,
          Math.max(
            renderStateRef.current.trimStart + 0.5,
            currentTimeRef.current,
          ),
        );
        const rounded = Number(nextEnd.toFixed(3));
        setTrimEnd(rounded);
        pushHistory(captureSnapshot({ trimEnd: rounded }));
      } else if (e.key.toLowerCase() === 'l') {
        e.preventDefault();
        setLoopCut((prev) => !prev);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    videoMeta,
    handleUndo,
    handleRedo,
    handleTogglePlay,
    handleStepFrame,
    pushHistory,
    captureSnapshot,
  ]);

  // Output Ratio, Crop & Layout handlers with Undo history
  const handleOutputRatioChange = (nextRatio: OutputAspectRatio) => {
    const w = videoMeta?.width ?? 1920;
    const h = videoMeta?.height ?? 1080;
    const faceAspect = resolveCropBoxTargetAspect({
      mode: facecamCropMode,
      preset: layoutPreset,
      role: 'facecam',
      outputRatio: nextRatio,
      aspectLock,
    });
    const gameAspect = resolveCropBoxTargetAspect({
      mode: gameplayCropMode,
      preset: layoutPreset,
      role: 'gameplay',
      outputRatio: nextRatio,
      aspectLock,
    });
    const nextFace =
      faceAspect !== null
        ? lockBoxToTargetAspect(facecamBox, faceAspect, w, h)
        : facecamBox;
    const nextGame =
      gameAspect !== null
        ? lockBoxToTargetAspect(gameplayBox, gameAspect, w, h)
        : gameplayBox;

    replaceExportResult(null);
    setOutputRatio(nextRatio);
    setFacecamBox(nextFace);
    setGameplayBox(nextGame);
    pushHistory(
      captureSnapshot({
        outputRatio: nextRatio,
        facecamBox: nextFace,
        gameplayBox: nextGame,
      }),
    );
  };

  const handleLayoutPresetChange = (nextPreset: LayoutPreset) => {
    const w = videoMeta?.width ?? 1920;
    const h = videoMeta?.height ?? 1080;
    const faceAspect = resolveCropBoxTargetAspect({
      mode: facecamCropMode,
      preset: nextPreset,
      role: 'facecam',
      outputRatio,
      aspectLock,
    });
    const gameAspect = resolveCropBoxTargetAspect({
      mode: gameplayCropMode,
      preset: nextPreset,
      role: 'gameplay',
      outputRatio,
      aspectLock,
    });
    const nextFace =
      faceAspect !== null
        ? lockBoxToTargetAspect(facecamBox, faceAspect, w, h)
        : facecamBox;
    const nextGame =
      gameAspect !== null
        ? lockBoxToTargetAspect(gameplayBox, gameAspect, w, h)
        : gameplayBox;

    setLayoutPreset(nextPreset);
    setFacecamBox(nextFace);
    setGameplayBox(nextGame);
    pushHistory(
      captureSnapshot({
        layoutPreset: nextPreset,
        facecamBox: nextFace,
        gameplayBox: nextGame,
      }),
    );
  };

  const handleAspectLockChange = (locked: boolean) => {
    setAspectLock(locked);
    if (locked && videoMeta) {
      const nextFaceMode: CropBoxRatioMode =
        facecamCropMode === 'free' ? 'auto' : facecamCropMode;
      const nextGameMode: CropBoxRatioMode =
        gameplayCropMode === 'free' ? 'auto' : gameplayCropMode;
      const faceAspect = resolveCropBoxTargetAspect({
        mode: nextFaceMode,
        preset: layoutPreset,
        role: 'facecam',
        outputRatio,
        aspectLock: true,
      });
      const gameAspect = resolveCropBoxTargetAspect({
        mode: nextGameMode,
        preset: layoutPreset,
        role: 'gameplay',
        outputRatio,
        aspectLock: true,
      });
      const nextFace =
        faceAspect !== null
          ? lockBoxToTargetAspect(
              facecamBox,
              faceAspect,
              videoMeta.width,
              videoMeta.height,
            )
          : facecamBox;
      const nextGame =
        gameAspect !== null
          ? lockBoxToTargetAspect(
              gameplayBox,
              gameAspect,
              videoMeta.width,
              videoMeta.height,
            )
          : gameplayBox;
      setFacecamCropMode(nextFaceMode);
      setGameplayCropMode(nextGameMode);
      setFacecamBox(nextFace);
      setGameplayBox(nextGame);
      pushHistory(
        captureSnapshot({
          aspectLock: locked,
          facecamCropMode: nextFaceMode,
          gameplayCropMode: nextGameMode,
          facecamBox: nextFace,
          gameplayBox: nextGame,
        }),
      );
    } else {
      pushHistory(captureSnapshot({ aspectLock: locked }));
    }
  };

  const handleBoxCropModeChange = (
    role: 'facecam' | 'gameplay',
    mode: CropBoxRatioMode,
  ) => {
    const w = videoMeta?.width ?? 1920;
    const h = videoMeta?.height ?? 1080;
    const nextAspectLock = mode === 'auto' ? true : aspectLock;
    if (mode === 'auto' && !aspectLock) {
      setAspectLock(true);
    }

    const targetAspect = resolveCropBoxTargetAspect({
      mode,
      preset: layoutPreset,
      role,
      outputRatio,
      aspectLock: nextAspectLock,
    });

    if (role === 'facecam') {
      const nextBox =
        targetAspect !== null
          ? lockBoxToTargetAspect(facecamBox, targetAspect, w, h)
          : facecamBox;
      setFacecamCropMode(mode);
      setFacecamBox(nextBox);
      pushHistory(
        captureSnapshot({
          aspectLock: nextAspectLock,
          facecamCropMode: mode,
          facecamBox: nextBox,
        }),
      );
    } else {
      const nextBox =
        targetAspect !== null
          ? lockBoxToTargetAspect(gameplayBox, targetAspect, w, h)
          : gameplayBox;
      setGameplayCropMode(mode);
      setGameplayBox(nextBox);
      pushHistory(
        captureSnapshot({
          aspectLock: nextAspectLock,
          gameplayCropMode: mode,
          gameplayBox: nextBox,
        }),
      );
    }
  };

  const handleResetCrops = () => {
    const w = videoMeta?.width ?? 1920;
    const h = videoMeta?.height ?? 1080;
    const defaults = getDefaultCropBoxes(layoutPreset, w, h, outputRatio);
    setAspectLock(true);
    setFacecamCropMode('auto');
    setGameplayCropMode('auto');
    setFacecamBox(defaults.facecam);
    setGameplayBox(defaults.gameplay);
    pushHistory(
      captureSnapshot({
        aspectLock: true,
        facecamCropMode: 'auto',
        gameplayCropMode: 'auto',
        facecamBox: defaults.facecam,
        gameplayBox: defaults.gameplay,
      }),
    );
  };

  const handleCropChange = (
    role: 'facecam' | 'gameplay',
    box: CropBox,
    commitHistory: boolean,
  ) => {
    if (role === 'facecam') {
      setFacecamBox(box);
      if (commitHistory) pushHistory(captureSnapshot({ facecamBox: box }));
    } else {
      setGameplayBox(box);
      if (commitHistory) pushHistory(captureSnapshot({ gameplayBox: box }));
    }
  };

  const handleSeamStyleChange = (nextSeam: SeamStyle) => {
    setSeamStyle(nextSeam);
    pushHistory(captureSnapshot({ seamStyle: nextSeam }));
  };

  const handleSetTrim = (
    nextStart: number,
    nextEnd: number,
    commitHistory: boolean,
  ) => {
    setTrimStart(nextStart);
    setTrimEnd(nextEnd);
    if (commitHistory) {
      pushHistory(captureSnapshot({ trimStart: nextStart, trimEnd: nextEnd }));
    }
  };

  const handleWordsChange = (nextWords: WordToken[], commitHistory = true) => {
    setWords(nextWords);
    if (commitHistory) {
      pushHistory(captureSnapshot({ words: nextWords }));
    }
  };

  // Editing Custom Slang rules applies instantaneously to existing captions
  const handleSlangRulesChange = (nextRules: SlangRule[]) => {
    setSlangRules(nextRules);
    if (words.length > 0) {
      const updated = applySlangRulesToWords(words, nextRules);
      setWords(updated);
      pushHistory(captureSnapshot({ words: updated }));
    }
  };

  const handleReapplySlangRules = () => {
    const updated = applySlangRulesToWords(words, slangRules);
    handleWordsChange(updated, true);
  };

  // Switch Caption Language Mode & auto-select the purpose-built ONNX model
  const handleLanguageModeChange = useCallback((nextLang: LanguageMode) => {
    setLanguageMode(nextLang);
    if (nextLang === 'hinglish') {
      setWhisperModel('di12355/whisper-hinglish-swift-onnx');
    } else if (nextLang === 'english') {
      setWhisperModel('onnx-community/whisper-base_timestamped');
    } else {
      setWhisperModel('onnx-community/whisper-hindi-small-ONNX');
    }
  }, []);

  // Shared helper: extract exact 16,000 Hz mono trimmed slice + run Whisper-safe gentle vocal DSP
  const prepareExact16kWhisperAudio = async (
    onStageUpdate?: (stage: 'decoding' | 'dsp', percent: number, msg: string) => void,
  ) => {
    if (!videoMeta) {
      throw new Error('No video clip loaded.');
    }

    onStageUpdate?.(
      'decoding',
      8,
      'Extracting exact 16,000 Hz trimmed mono audio...',
    );

    let processed;
    const activeSafeFile = videoFile ?? videoMeta.file ?? null;
    const activeBlobUrl = videoUrl ?? videoMeta.url ?? null;
    if (!videoMeta.isDemo && (activeSafeFile || activeBlobUrl)) {
      if (isMobileLowRam) {
        decodedAudioRef.current = null;
        cleanedAudioRef.current = null;
        setHasCleanedAudio(false);
      }

      const extracted = await extractTrimmedMono16k(
        activeSafeFile ?? activeBlobUrl!,
        trimStart,
        trimEnd,
        activeBlobUrl,
      );

      onStageUpdate?.(
        'dsp',
        18,
        vocalFocus.enabled
          ? 'Applying gentle 80Hz rumble cut + safe peak normalize (16kHz)...'
          : 'Applying safe peak normalization on clean 16kHz mono...',
      );

      processed = await runVocalFocusDspOnMono16k(
        extracted.mono16k,
        vocalFocus,
        !isMobileLowRam,
      );
    } else {
      const audioBuffer = decodedAudioRef.current;
      if (!audioBuffer) {
        throw new Error('No audio track detected in this clip.');
      }

      onStageUpdate?.(
        'dsp',
        18,
        vocalFocus.enabled
          ? 'Applying gentle 80Hz rumble cut + safe peak normalize (16kHz)...'
          : 'Resampling trimmed clip to exact 16,000 Hz mono...',
      );

      processed = await processVocalFocusClip(
        audioBuffer,
        trimStart,
        trimEnd,
        vocalFocus,
      );
    }

    // Store a playable 16kHz WAV diagnostic preview BEFORE any zero-copy Worker transfer
    const cacheKey = `${videoMeta.url || '__demo__'}|${trimStart.toFixed(3)}|${trimEnd.toFixed(3)}|${vocalFocus.enabled ? '1' : '0'}`;
    const wavBytes = encodeWavMono16(processed.samples16k, WHISPER_SAMPLE_RATE);
    const wavUrl = URL.createObjectURL(new Blob([wavBytes], { type: 'audio/wav' }));
    if (aiAudioUrlRef.current) {
      URL.revokeObjectURL(aiAudioUrlRef.current);
    }
    aiAudioUrlRef.current = wavUrl;
    aiAudioCacheKeyRef.current = cacheKey;
    setAiAudioTestInfo({
      durationSec: processed.durationSec,
      sampleRate: WHISPER_SAMPLE_RATE,
      sampleCount: processed.samples16k.length,
    });
    setAiAudioTestError(null);

    cleanedAudioRef.current = processed.cleanedBuffer;
    setHasCleanedAudio(Boolean(processed.cleanedBuffer));

    return processed;
  };

  // "Test AI Audio" diagnostic button — lets user hear the exact 16kHz audio sent to Whisper
  const handleToggleTestAiAudio = async () => {
    if (!videoMeta) return;

    if (isTestingAiAudio && aiAudioElRef.current) {
      aiAudioElRef.current.pause();
      aiAudioElRef.current.currentTime = 0;
      setIsTestingAiAudio(false);
      return;
    }

    // Pause main video playback so user hears the 16kHz Whisper audio cleanly
    if (isPlaying) {
      setIsPlaying(false);
      if (masterVideoRef.current && !videoMeta.isDemo) {
        masterVideoRef.current.pause();
      }
    }

    setAiAudioTestError(null);
    const desiredKey = `${videoMeta.url || '__demo__'}|${trimStart.toFixed(3)}|${trimEnd.toFixed(3)}|${vocalFocus.enabled ? '1' : '0'}`;

    try {
      if (!aiAudioUrlRef.current || aiAudioCacheKeyRef.current !== desiredKey) {
        await prepareExact16kWhisperAudio();
      }
      if (!aiAudioUrlRef.current) {
        throw new Error('Could not build 16kHz audio preview.');
      }

      if (aiAudioElRef.current) {
        aiAudioElRef.current.pause();
      }
      const audioEl = new Audio(aiAudioUrlRef.current);
      aiAudioElRef.current = audioEl;
      audioEl.onended = () => setIsTestingAiAudio(false);
      audioEl.onerror = () => {
        setIsTestingAiAudio(false);
        setAiAudioTestError('Browser could not play the 16kHz WAV preview.');
      };
      setIsTestingAiAudio(true);
      await audioEl.play();
    } catch (err) {
      setIsTestingAiAudio(false);
      setAiAudioTestError(
        isNotReadableFileError(err)
          ? ANDROID_FILE_ACCESS_ERROR_MESSAGE
          : err instanceof Error
            ? err.message
            : 'Failed to prepare 16kHz AI audio preview.',
      );
    }
  };

  // Run 2-Stage Zero-API-Key Cloudflare Workers AI with automatic Offline Browser Whisper fallback
  const handleGenerateCaptions = async () => {
    if (!videoMeta) return;

    // Stop any running Hear AI Audio preview
    if (isTestingAiAudio && aiAudioElRef.current) {
      aiAudioElRef.current.pause();
      setIsTestingAiAudio(false);
    }
    setAiStatusNotice(null);

    const clipDur = Math.max(0.1, trimEnd - trimStart);
    if (isMobileLowRam && clipDur > MOBILE_MAX_CLIP_SEC) {
      setTranscriptionProgress({
        stage: 'error',
        percent: 0,
        message: 'Clip too long for mobile RAM',
        error: `This cut is ${clipDur.toFixed(0)}s. On mobile devices, please trim a shorter highlight (under 60s, max 90s) for instant crash-free processing.`,
      });
      return;
    }

    try {
      const processed = await prepareExact16kWhisperAudio((st, pct, msg) => {
        setTranscriptionProgress({
          stage: st,
          percent: pct,
          message: msg,
        });
      });

      const activeLang = languageMode;
      const activeRules = slangRules;

      // Primary Path: Cloudflare Workers AI (POST /api/transcribe, same origin, zero API keys)
      // Clips > 28s are sliced cleanly into <= 28s WAV chunks at quiet 10ms vocal-band pauses
      if (cloudEngine !== 'local-offline') {
        const controller = new AbortController();
        cloudAbortRef.current = controller;

        try {
          const cloudChunks = buildCloudWavChunks(
            processed.samples16k,
            processed.vocalRms10ms,
            processed.durationSec,
            28,
          );
          const allCloudWords: WordToken[] = [];
          let cloudFallbackReason: string | null = null;

          for (const chunk of cloudChunks) {
            const pct = Math.min(
              84,
              30 + Math.round(((chunk.index + 0.5) / cloudChunks.length) * 50),
            );
            const chunkBadge =
              cloudChunks.length > 1
                ? ` (${chunk.index + 1}/${cloudChunks.length})`
                : '';
            setTranscriptionProgress({
              stage: 'transcribing',
              percent: pct,
              message:
                cloudEngine === 'nova-3'
                  ? `Stage 1/2${chunkBadge}: Deepgram Nova-3 + Gemma 3 Hinglish AI...`
                  : `Stage 1/2${chunkBadge}: Whisper Large v3 Turbo + Gemma 3 Hinglish AI...`,
            });

            const wavBytes = encodeWavMono16(
              chunk.samples16k,
              WHISPER_SAMPLE_RATE,
            );
            const formData = new FormData();
            formData.append(
              'audio',
              new Blob([wavBytes], { type: 'audio/wav' }),
              `clip-${chunk.index}.wav`,
            );
            formData.append('languageMode', activeLang);
            formData.append('engine', cloudEngine);
            formData.append('focusMainSpeaker', String(focusMainSpeaker));
            formData.append('customTerms', customTerms.trim());
            formData.append('cutDuration', chunk.chunkDurationSec.toFixed(3));

            const response = await fetch('/api/transcribe', {
              method: 'POST',
              body: formData,
              signal: controller.signal,
            });

            const contentType = response.headers.get('content-type') || '';
            if (!response.ok || !contentType.includes('application/json')) {
              cloudFallbackReason =
                response.status === 429
                  ? 'Cloudflare Workers AI free daily limit reached (429) — automatically switched to Offline Browser AI.'
                  : 'Cloudflare Workers AI unavailable on this host — automatically running Offline Browser AI.';
              break;
            }

            const data = (await response.json()) as {
              ok?: boolean;
              engine?: string;
              proofreaderModel?: string | null;
              segments?: CloudTranscriptSegment[];
              error?: string;
            };

            if (!data.ok || !Array.isArray(data.segments)) {
              cloudFallbackReason =
                'Cloudflare Workers AI unavailable on this host — automatically running Offline Browser AI.';
              break;
            }

            const chunkAlignedWords =
              data.engine === 'nova-3'
                ? mapNovaWordsFromProofreadSegments(
                    data.segments,
                    chunk.chunkDurationSec,
                  )
                : alignCloudWhisperSegmentsToWords(
                    data.segments,
                    chunk.samples16k,
                    chunk.chunkDurationSec,
                  );

            for (const w of chunkAlignedWords) {
              allCloudWords.push({
                ...w,
                id: `c${chunk.index}-${w.id}`,
                start: Number((w.start + chunk.chunkStartSec).toFixed(3)),
                end: Number((w.end + chunk.chunkStartSec).toFixed(3)),
              });
            }
          }

          cloudAbortRef.current = null;

          if (!cloudFallbackReason) {
            setTranscriptionProgress({
              stage: 'post_processing',
              percent: 90,
              message: 'Locking words to 10ms vocal peaks...',
            });

            const finalCloudWords = enforceMonotonicTimestamps(
              processTranscriptWords(
                allCloudWords,
                activeLang,
                activeRules,
                false,
              ),
              processed.durationSec,
            );

            if (finalCloudWords.length === 0) {
              setTranscriptionProgress({
                stage: 'error',
                percent: 0,
                message: 'No speech detected in this trimmed clip.',
                error:
                  'No speech was detected in the selected 16kHz audio slice. Click "🔊 Hear AI Audio" to verify your voice is audible in this cut.',
              });
              return;
            }

            handleWordsChange(finalCloudWords, true);
            const firstStart = finalCloudWords[0]?.start ?? 0;
            const lastEnd =
              finalCloudWords[finalCloudWords.length - 1]?.end ??
              processed.durationSec;

            setTranscriptionProgress({
              stage: 'done',
              percent: 100,
              message: `✓ ${finalCloudWords.length} words synced via Cloudflare AI (${formatMinuteSecond(firstStart)} → ${formatMinuteSecond(lastEnd, true)})`,
            });
            return;
          }

          setAiStatusNotice(cloudFallbackReason);
        } catch (cloudErr) {
          cloudAbortRef.current = null;
          if (cloudErr instanceof DOMException && cloudErr.name === 'AbortError') {
            throw new Error('CANCELLED_BY_USER');
          }
          setAiStatusNotice(
            'Cloudflare Workers AI unreachable (offline or network blocked) — automatically running Offline Browser AI.',
          );
        }
      }

      // Fallback / Offline Browser AI Path (100% Client-Side Whisper ONNX Worker)
      if (!workerRef.current) {
        spawnWhisperWorker();
      }
      if (!workerRef.current) {
        throw new Error('Local Whisper Web Worker is unavailable.');
      }

      setTranscriptionProgress({
        stage: 'loading_model',
        percent: 24,
        message: `Prepared clean 16kHz audio (${processed.durationSec.toFixed(1)}s) — loading offline Whisper ONNX...`,
      });

      const requestId = `req-${Date.now()}`;

      const result = await new Promise<{
        words: WordToken[];
        backend: 'webgpu' | 'wasm';
        effectiveModelId?: WhisperModelId;
      }>((resolve, reject) => {
        pendingTranscribeRef.current = {
          requestId,
          languageMode: activeLang,
          slangRules: activeRules,
          streamedWords: [],
          resolve,
          reject,
        };
        // Transfer full 16kHz PCM & RMS buffers zero-copy via Transferable Objects
        workerRef.current?.postMessage(
          {
            type: 'transcribe',
            requestId,
            modelId: whisperModel,
            languageMode: activeLang,
            audio: processed.samples16k,
            rmsEnvelope: processed.rmsEnvelope,
            durationSec: processed.durationSec,
            windowMs: processed.windowMs,
          },
          [processed.samples16k.buffer, processed.rmsEnvelope.buffer],
        );
      });

      setHardwareMode(result.backend);
      if (result.effectiveModelId) {
        setActiveLoadedModelId(result.effectiveModelId);
      }

      setTranscriptionProgress({
        stage: 'post_processing',
        percent: 96,
        message: 'Finalizing captions & native word timestamps...',
      });

      const finalWords = enforceMonotonicTimestamps(
        processTranscriptWords(
          result.words,
          activeLang,
          activeRules,
          activeLang === 'hinglish',
        ),
        processed.durationSec,
      );

      if (finalWords.length === 0) {
        setTranscriptionProgress({
          stage: 'error',
          percent: 0,
          message: 'No speech detected in this trimmed clip.',
          error:
            'No speech was detected in the selected 16kHz audio slice. Click "🔊 Hear AI Audio" to verify your voice is audible in this cut.',
        });
        return;
      }

      handleWordsChange(finalWords, true);

      const firstStart = finalWords[0]?.start ?? 0;
      const lastEnd =
        finalWords[finalWords.length - 1]?.end ?? processed.durationSec;

      setTranscriptionProgress({
        stage: 'done',
        percent: 100,
        message: `✓ ${finalWords.length} words synced across ${formatMinuteSecond(firstStart)} → ${formatMinuteSecond(lastEnd, true)}`,
      });
    } catch (err) {
      if (err instanceof Error && err.message === 'CANCELLED_BY_USER') {
        return;
      }
      const friendlyErr = isNotReadableFileError(err)
        ? ANDROID_FILE_ACCESS_ERROR_MESSAGE
        : err instanceof Error
          ? err.message
          : 'Unable to transcribe audio clip.';
      setTranscriptionProgress({
        stage: 'error',
        percent: 0,
        message: 'Transcription failed',
        error: friendlyErr,
      });
    } finally {
      cloudAbortRef.current = null;
      // Automatic RAM Release on Mobile: immediately terminate Worker to free 100% of ONNX WASM RAM
      if (isMobileLowRam) {
        terminateWhisperWorker();
      }
    }
  };

  // Instant Script Auto-Sync (Zero Download, 20ms Vocal-Peak Forced Alignment)
  const handleAutoSyncScript = async (scriptText: string) => {
    if (!videoMeta) return;
    const clipDur = Math.max(0.1, trimEnd - trimStart);

    let rmsEnvelope: Float32Array;
    let effectiveDur = clipDur;

    try {
      const activeSafeFile = videoFile ?? videoMeta.file ?? null;
      const activeBlobUrl = videoUrl ?? videoMeta.url ?? null;
      if (!videoMeta.isDemo && (activeSafeFile || activeBlobUrl)) {
        const extracted = await extractTrimmedMono16k(
          activeSafeFile ?? activeBlobUrl!,
          trimStart,
          trimEnd,
          activeBlobUrl,
        );
        rmsEnvelope = computeRmsEnvelope(
          extracted.mono16k,
          WHISPER_SAMPLE_RATE,
          RMS_WINDOW_MS,
        );
        effectiveDur = extracted.durationSec;
      } else if (decodedAudioRef.current) {
        const processed = await processVocalFocusClip(
          decodedAudioRef.current,
          trimStart,
          trimEnd,
          vocalFocus,
        );
        rmsEnvelope = processed.rmsEnvelope;
        effectiveDur = processed.durationSec;
      } else {
        rmsEnvelope = new Float32Array(
          Math.max(5, Math.ceil((clipDur * 1000) / RMS_WINDOW_MS)),
        ).fill(0.5);
      }
    } catch {
      rmsEnvelope = new Float32Array(
        Math.max(5, Math.ceil((clipDur * 1000) / RMS_WINDOW_MS)),
      ).fill(0.5);
    }

    const aligned = alignScriptToClipAudio(
      scriptText,
      rmsEnvelope,
      effectiveDur,
      RMS_WINDOW_MS,
    );
    const finalWords = enforceMonotonicTimestamps(
      processTranscriptWords(aligned, languageMode, slangRules),
      effectiveDur,
    );
    handleWordsChange(finalWords, true);
  };

  // Export .SRT Subtitle file
  const handleDownloadSrt = () => {
    if (!words.length) return;
    const srt = formatSRT(words, captionStyle.wordsPerLine, syncOffsetMs);
    const blob = new Blob([srt], { type: 'text/plain;charset=utf-8' });
    triggerBlobDownload(blob, 'clipcraft-hinglish-captions.srt');
  };

  // Copy plain transcript
  const handleCopyTranscript = async () => {
    if (!words.length) return;
    await navigator.clipboard.writeText(formatPlainTranscript(words));
  };

  // Start True Full HD / 2K MP4 Export via hardware WebCodecs (with single-<video> MediaRecorder fallback)
  const handleStartExport = async (opts: {
    quality: ExportQuality;
    useCleanedVocalAudio: boolean;
    hdClarity: boolean;
  }) => {
    if (!videoMeta) return;
    setIsPlaying(false);
    if (masterVideoRef.current && !videoMeta.isDemo) {
      masterVideoRef.current.pause();
    }

    const controller = new AbortController();
    exportAbortRef.current = controller;
    setIsExporting(true);
    setExportError(null);
    replaceExportResult(null);
    setExportProgress({
      percent: 0,
      etaSeconds: Math.max(0.5, trimEnd - trimStart),
      message: `Initializing ${outputRatio} MP4 hardware encoder...`,
    });

    try {
      const result = await exportReelVideo(
        videoMeta.isDemo ? null : masterVideoRef.current,
        {
          isDemo: videoMeta.isDemo,
          videoFile: videoMeta.isDemo
            ? null
            : (videoFile ?? videoMeta.file ?? null),
          sourceWidth: videoMeta.width,
          sourceHeight: videoMeta.height,
          trimStart,
          trimEnd,
          outputRatio,
          layoutPreset,
          seamStyle,
          facecamBox,
          gameplayBox,
          words,
          captionStyle,
          syncOffsetMs,
          quality: opts.quality,
          hdClarity: opts.hdClarity,
          useCleanedVocalAudio: opts.useCleanedVocalAudio,
          cleanedAudioBuffer: cleanedAudioRef.current,
          demoAudioBuffer: videoMeta.isDemo ? decodedAudioRef.current : null,
          decodedAudioBuffer: videoMeta.isDemo ? null : decodedAudioRef.current,
          onProgress: setExportProgress,
          signal: controller.signal,
        },
      );

      replaceExportResult({
        blob: result.blob,
        previewUrl: result.previewUrl,
        filename: result.filename,
        width: result.width,
        height: result.height,
        fps: result.fps,
        codecLabel: result.codecLabel,
        engine: result.engine,
      });

      // Automatically trigger file download on completion
      triggerBlobDownload(result.blob, result.filename);
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        setExportError(
          err instanceof Error ? err.message : 'Video export failed.',
        );
      }
    } finally {
      setIsExporting(false);
      exportAbortRef.current = null;
      // Restore live preview canvas immediately after export finishes
      requestAnimationFrame(() => {
        drawCurrentPreviewFrame();
      });
    }
  };

  const handleDownloadExportResult = () => {
    if (!exportResult) return;
    triggerBlobDownload(exportResult.blob, exportResult.filename);
  };

  const handleCancelExport = () => {
    exportAbortRef.current?.abort();
  };

  const handleClearModelCache = async () => {
    if ('caches' in window) {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((k) => k.includes('transformers') || k.includes('onnx'))
          .map((k) => caches.delete(k)),
      );
    }
    setCachedModels({});
    try {
      localStorage.removeItem(CACHED_MODELS_STORAGE_KEY);
    } catch {
      // ignore
    }
  };

  const clipTotalSec = Math.max(0.1, trimEnd - trimStart);
  const clipElapsedSec = Math.max(0, Math.min(clipTotalSec, currentTime - trimStart));

  const mobileDockTabs: Array<{
    id: MobileDockTab;
    label: string;
    icon: React.ReactNode;
  }> = [
    { id: 'crop', label: 'Crop/Cam', icon: <Crop className="h-4 w-4" /> },
    { id: 'ai', label: 'AI Captions', icon: <Wand2 className="h-4 w-4" /> },
    { id: 'editor', label: 'Edit Words', icon: <Edit3 className="h-4 w-4" /> },
    { id: 'style', label: 'Style & FX', icon: <Palette className="h-4 w-4" /> },
  ];

  return (
    <div
      className="flex h-dvh flex-col overflow-hidden bg-[#09090B] text-zinc-100"
      data-studio-state={stage}
    >
      {/* Hidden input for replacing clip from header or 1-tap Re-select Clip recovery */}
      <input
        ref={replaceFileInputRef}
        type="file"
        accept="video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm"
        className="sr-only"
        aria-label="Replace video clip"
        onChange={async (e) => {
          const input = e.currentTarget;
          const file = input.files?.[0];
          if (file) {
            await handleFileSelected(file);
          }
          // Reset ONLY AFTER safeFile bytes have been detached into browser memory
          input.value = '';
        }}
      />

      {isLoadingClip && stage !== 'landing' && (
        <div
          role="status"
          data-testid="loading-clip-overlay"
          className="fixed inset-x-0 top-14 z-50 flex justify-center px-4 pointer-events-none"
        >
          <div className="flex items-center gap-2 rounded-lg border border-cyan-500/40 bg-zinc-950/95 px-3.5 py-2 text-xs font-medium text-cyan-200 shadow-lg backdrop-blur-md">
            <span className="h-3 w-3 animate-spin rounded-full border-2 border-cyan-400 border-t-transparent" />
            Loading clip into memory...
          </div>
        </div>
      )}

      {uploadError && stage !== 'landing' && (
        <div
          role="alert"
          data-testid="studio-upload-error-banner"
          className="fixed inset-x-0 top-14 z-50 flex justify-center px-4"
        >
          <div className="flex max-w-xl items-center gap-3 rounded-lg border border-rose-500/45 bg-rose-950/95 px-3.5 py-2 text-xs text-rose-100 shadow-xl backdrop-blur-md">
            <span className="leading-snug">{uploadError}</span>
            <button
              type="button"
              data-testid="banner-reselect-clip-btn"
              onClick={() => replaceFileInputRef.current?.click()}
              className="shrink-0 rounded-md border border-rose-400/50 bg-rose-500/25 px-2.5 py-1 text-[11px] font-semibold text-white transition-colors hover:bg-rose-500/35"
            >
              Re-select Clip
            </button>
            <button
              type="button"
              onClick={() => setUploadError(null)}
              aria-label="Dismiss error"
              className="shrink-0 text-rose-300 hover:text-white"
            >
              ✕
            </button>
          </div>
        </div>
      )}

      <StudioHeader
        stage={stage}
        hasVideo={Boolean(videoMeta)}
        videoName={videoMeta?.name}
        outputRatio={outputRatio}
        trimStart={trimStart}
        trimEnd={trimEnd}
        cloudEngine={cloudEngine}
        hardwareMode={hardwareMode}
        hardwareFallbackNotice={hardwareFallbackNotice}
        canUndo={historyMeta.index > 0}
        canRedo={historyMeta.index < historyMeta.length - 1}
        hasCaptions={words.length > 0}
        onSwitchStage={handleSwitchStage}
        onUndo={handleUndo}
        onRedo={handleRedo}
        onOpenSettings={() => setSettingsOpen(true)}
        onExportSrt={handleDownloadSrt}
        onOpenExportModal={() => {
          setExportError(null);
          setExportModalOpen(true);
        }}
        onChangeVideo={() => replaceFileInputRef.current?.click()}
        onDeleteClip={handleDeleteClip}
      />

      {/* SINGLE Master <video> Element mounted ONCE for the entire app lifecycle (Upload -> Cut -> Studio -> Export) */}
      <video
        ref={masterVideoRef}
        src={videoUrl ?? undefined}
        playsInline
        preload="auto"
        data-testid="master-video"
        className="fixed left-0 top-0 w-4 h-[9px] opacity-[0.01] pointer-events-none -z-10"
        onLoadedMetadata={(e) => {
          const v = e.currentTarget;
          if (Number.isFinite(v.duration) && v.duration > 0) {
            handleVideoLoadedMetadata({
              duration: v.duration,
              width: v.videoWidth || 1920,
              height: v.videoHeight || 1080,
            });
          } else if (v.duration === Infinity) {
            // Standard probe for headerless WebM recordings (Chrome/Android/OBS)
            const restoreToZero = () => {
              v.removeEventListener('timeupdate', restoreToZero);
              v.currentTime = 0;
              if (Number.isFinite(v.duration) && v.duration > 0) {
                handleVideoLoadedMetadata({
                  duration: v.duration,
                  width: v.videoWidth || 1920,
                  height: v.videoHeight || 1080,
                });
              }
            };
            v.addEventListener('timeupdate', restoreToZero);
            try {
              v.currentTime = 1e101;
            } catch {
              v.removeEventListener('timeupdate', restoreToZero);
            }
          }
        }}
        onDurationChange={(e) => {
          const v = e.currentTarget;
          if (Number.isFinite(v.duration) && v.duration > 0) {
            handleVideoLoadedMetadata({
              duration: v.duration,
              width: v.videoWidth || 1920,
              height: v.videoHeight || 1080,
            });
          }
        }}
        onLoadedData={handleMasterVideoFrameReady}
        onSeeked={handleMasterVideoFrameReady}
        onPlay={(e) => {
          const t = e.currentTarget.currentTime;
          playbackClockRef.current = {
            mediaTime: t,
            perfTime: performance.now(),
            lastRawTime: t,
          };
        }}
        onPause={(e) => {
          const t = e.currentTarget.currentTime;
          playbackClockRef.current = {
            mediaTime: t,
            perfTime: performance.now(),
            lastRawTime: t,
          };
        }}
      />

      {stage === 'landing' || !videoMeta ? (
        <>
          <HeroBackgroundVideo />
          <LandingDropzone
            onFileSelected={handleFileSelected}
            onLoadDemo={() => handleLoadDemo('cut')}
            uploadError={uploadError}
            isLoadingClip={isLoadingClip}
          />
        </>
      ) : stage === 'cut' ? (
        <ClipCutScreen
          videoSlotRef={cutVideoSlotRef}
          demoCanvasRef={demoCanvasRef}
          playheadRef={playheadRef}
          timecodeRef={cutTimecodeRef}
          isDemo={videoMeta.isDemo}
          videoName={videoMeta.name}
          videoSize={videoMeta.size}
          videoWidth={videoMeta.width}
          videoHeight={videoMeta.height}
          duration={videoMeta.duration}
          currentTime={currentTime}
          trimStart={trimStart}
          trimEnd={trimEnd}
          outputRatio={outputRatio}
          onOutputRatioChange={handleOutputRatioChange}
          isPlaying={isPlaying}
          loopCut={loopCut}
          playbackRate={playbackRate}
          waveformPeaks={waveformPeaks}
          words={words}
          wordsPerLine={captionStyle.wordsPerLine}
          onSeek={handleSeek}
          onTogglePlay={handleTogglePlay}
          onStepFrame={handleStepFrame}
          onSetTrim={handleSetTrim}
          onToggleLoop={() => setLoopCut((v) => !v)}
          onPlaybackRateChange={setPlaybackRate}
          playbackNotice={playbackNotice}
          onProceedToEditor={() => handleSwitchStage('editor')}
          onDeleteClip={handleDeleteClip}
          onReplaceClip={() => replaceFileInputRef.current?.click()}
        />
      ) : (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {/* Responsive Workspace: Desktop 3-Column (Left 36% | Center flex-1 | Right 360-400px) & Mobile Stacked Preview + 4-Tab Dock */}
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden lg:flex-row">
            {/* Left Column (Desktop) / Tab 1: Crop/Cam (Mobile) */}
            <div
              className={
                isDesktop
                  ? 'flex h-full w-[36%] min-w-[300px] shrink-0 flex-col overflow-hidden'
                  : mobileTab === 'crop'
                    ? 'order-2 flex min-h-0 flex-1 flex-col overflow-hidden'
                    : 'hidden'
              }
            >
              <SourceCropper
                videoSlotRef={cropVideoSlotRef}
                demoCanvasRef={demoCanvasRef}
                isDemo={videoMeta.isDemo}
                videoWidth={videoMeta.width}
                videoHeight={videoMeta.height}
                outputRatio={outputRatio}
                layoutPreset={layoutPreset}
                seamStyle={seamStyle}
                aspectLock={aspectLock}
                facecamCropMode={facecamCropMode}
                gameplayCropMode={gameplayCropMode}
                facecamBox={facecamBox}
                gameplayBox={gameplayBox}
                onOutputRatioChange={handleOutputRatioChange}
                onLayoutPresetChange={handleLayoutPresetChange}
                onSeamStyleChange={handleSeamStyleChange}
                onAspectLockChange={handleAspectLockChange}
                onBoxCropModeChange={handleBoxCropModeChange}
                onResetCrops={handleResetCrops}
                onCropChange={handleCropChange}
              />
            </div>

            {/* Center Column (Desktop) / Top Pinned Multi-Ratio Preview + Cut Scrubber (Mobile) */}
            <div className="order-1 flex shrink-0 flex-col lg:order-none lg:h-full lg:min-w-0 lg:flex-1">
              <ReelPhonePreview
                previewCanvasRef={previewCanvasRef}
                timecodeRef={previewTimecodeRef}
                scrubberFillRef={scrubberFillRef}
                outputRatio={outputRatio}
                onOutputRatioChange={handleOutputRatioChange}
                showSafeZone={showSafeZone}
                onToggleSafeZone={() => setShowSafeZone((v) => !v)}
                hdClarity={hdClarity}
                onToggleHdClarity={() => setHdClarity((v) => !v)}
                isPlaying={isPlaying}
                loopCut={loopCut}
                onTogglePlay={handleTogglePlay}
                onToggleLoop={() => setLoopCut((v) => !v)}
                trimStart={trimStart}
                trimEnd={trimEnd}
                clipElapsedSec={clipElapsedSec}
                onSeekClipTime={(clipSec) => handleSeek(trimStart + clipSec)}
                clipTimeLabel={`${formatTimecode(clipElapsedSec).slice(0, 7)} / ${formatTimecode(clipTotalSec).slice(0, 7)}`}
                captionPositionY={captionStyle.positionY}
                onCaptionPositionYChange={(nextY) =>
                  setCaptionStyle((prev) => ({ ...prev, positionY: nextY }))
                }
              />
            </div>

            {/* Right Column (Desktop 360px/400px independent scroll) / Tabs 2-4 (Mobile) */}
            <div
              className={
                isDesktop
                  ? 'flex h-full w-[360px] shrink-0 flex-col overflow-hidden xl:w-[400px]'
                  : mobileTab !== 'crop'
                    ? 'order-2 flex min-h-0 flex-1 flex-col overflow-hidden'
                    : 'hidden'
              }
            >
              <RightInspector
                cloudEngine={cloudEngine}
                onCloudEngineChange={setCloudEngine}
                focusMainSpeaker={focusMainSpeaker}
                onFocusMainSpeakerChange={setFocusMainSpeaker}
                customTerms={customTerms}
                onCustomTermsChange={setCustomTerms}
                aiStatusNotice={aiStatusNotice}
                whisperModel={whisperModel}
                activeLoadedModelId={activeLoadedModelId}
                onWhisperModelChange={setWhisperModel}
                isMobileLowRam={isMobileLowRam}
                clipDurationSec={clipTotalSec}
                cachedModels={cachedModels}
                modelProgress={modelProgress}
                hardwareFallbackNotice={hardwareFallbackNotice}
                languageMode={languageMode}
                onLanguageModeChange={handleLanguageModeChange}
                vocalFocus={vocalFocus}
                onVocalFocusChange={setVocalFocus}
                isTestingAiAudio={isTestingAiAudio}
                aiAudioTestInfo={aiAudioTestInfo}
                aiAudioTestError={aiAudioTestError}
                onToggleTestAiAudio={handleToggleTestAiAudio}
                slangRules={slangRules}
                onSlangRulesChange={handleSlangRulesChange}
                onReapplySlangRules={handleReapplySlangRules}
                transcriptionProgress={transcriptionProgress}
                onGenerateCaptions={handleGenerateCaptions}
                onCancelTranscription={handleCancelTranscription}
                onAutoSyncScript={handleAutoSyncScript}
                syncOffsetMs={syncOffsetMs}
                onSyncOffsetChange={(ms) => {
                  const clamped = Math.max(-500, Math.min(500, Math.round(ms)));
                  renderStateRef.current.syncOffsetMs = clamped;
                  setSyncOffsetMs(clamped);
                  if (!renderStateRef.current.isPlaying) {
                    drawCurrentPreviewFrame();
                  }
                  pushHistory(captureSnapshot({ syncOffsetMs: clamped }));
                }}
                words={words}
                onWordsChange={handleWordsChange}
                currentClipTime={clipElapsedSec}
                onJumpToClipTime={(clipT) => handleSeek(trimStart + clipT)}
                captionStyle={captionStyle}
                onCaptionStyleChange={setCaptionStyle}
                onSaveStylePreset={handleSaveStylePreset}
                stylePresetSaved={stylePresetSaved}
                forcedTab={!isDesktop && mobileTab !== 'crop' ? mobileTab : undefined}
                hideTabBar={!isDesktop}
                onDownloadSrt={handleDownloadSrt}
                onReselectClip={() => replaceFileInputRef.current?.click()}
                clipMemoryWarning={clipMemoryWarning}
              />
            </div>
          </div>

          {/* Desktop Bottom Bar: Cut-Locked Waveform Timeline (strict 00:00.0 -> clipDuration) */}
          <div className="hidden lg:block">
            <WaveformTimeline
              duration={videoMeta.duration}
              currentTime={currentTime}
              playheadRef={playheadRef}
              trimStart={trimStart}
              trimEnd={trimEnd}
              cutOnlyMode
              isPlaying={isPlaying}
              loopCut={loopCut}
              playbackRate={playbackRate}
              waveformPeaks={waveformPeaks}
              words={words}
              wordsPerLine={captionStyle.wordsPerLine}
              onSeek={handleSeek}
              onTogglePlay={handleTogglePlay}
              onStepFrame={handleStepFrame}
              onSetTrim={handleSetTrim}
              onToggleLoop={() => setLoopCut((v) => !v)}
              onPlaybackRateChange={setPlaybackRate}
            />
          </div>

          {/* Mobile 4-Tab Studio Dock (< 1024px) */}
          <nav
            aria-label="Mobile studio tools"
            data-testid="mobile-tab-dock"
            className="safe-area-bottom safe-area-x grid shrink-0 grid-cols-4 border-t border-white/10 bg-zinc-950/95 px-1 py-1 backdrop-blur-xl lg:hidden"
          >
            {mobileDockTabs.map((tab) => {
              const active = mobileTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setMobileTab(tab.id)}
                  aria-current={active ? 'page' : undefined}
                  data-testid={`mobile-tab-${tab.id}`}
                  className={`flex min-h-[48px] flex-col items-center justify-center gap-1 rounded-lg px-1 text-[11px] font-medium transition-colors ${
                    active
                      ? 'bg-cyan-500/15 text-cyan-300'
                      : 'text-zinc-400 active:bg-white/5'
                  }`}
                >
                  {tab.icon}
                  <span className="truncate">{tab.label}</span>
                </button>
              );
            })}
          </nav>
        </div>
      )}

      {/* Modals */}
      <ExportModal
        open={exportModalOpen}
        onClose={() => !isExporting && setExportModalOpen(false)}
        outputRatio={outputRatio}
        clipDurationSec={clipTotalSec}
        hasCleanedAudio={hasCleanedAudio}
        hasCaptions={words.length > 0}
        hdClarity={hdClarity}
        onHdClarityChange={setHdClarity}
        isExporting={isExporting}
        exportProgress={exportProgress}
        exportError={exportError}
        exportResult={exportResult}
        onStartExport={handleStartExport}
        onDownloadResult={handleDownloadExportResult}
        onClearExportResult={() => replaceExportResult(null)}
        onCancelExport={handleCancelExport}
        onDownloadSrt={handleDownloadSrt}
        onCopyTranscript={handleCopyTranscript}
      />

      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        hardwareMode={hardwareMode}
        hardwareFallbackNotice={hardwareFallbackNotice}
        onClearModelCache={handleClearModelCache}
      />
    </div>
  );
}
