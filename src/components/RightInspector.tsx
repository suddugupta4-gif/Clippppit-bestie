import React, { useMemo, useState } from 'react';
import { motion } from 'motion/react';
import {
  AlertTriangle,
  AtSign,
  BookmarkCheck,
  ChevronDown,
  ChevronRight,
  Cloud,
  Cpu,
  Edit3,
  Flame,
  FolderOpen,
  Palette,
  Plus,
  RefreshCw,
  Save,
  Search,
  Sparkles,
  Square,
  Trash2,
  Users,
  Volume2,
  Wand2,
} from 'lucide-react';
import type {
  AnimationPreset,
  CaptionFont,
  CaptionStyle,
  CloudAiEngine,
  LanguageMode,
  ModelLoadProgress,
  SlangRule,
  TranscriptionProgress,
  VocalFocusOptions,
  WatermarkPosition,
  WhisperModelId,
  WordToken,
} from '../types/studio';
import {
  DEFAULT_SYNC_OFFSET_MS,
  fixWordsCapitalization,
  formatTimecode,
  groupWordsIntoPhrases,
  nudgeAllWordsTiming,
  removeFillerWords,
} from '../utils/hinglishEngine';

export type InspectorTab = 'ai' | 'editor' | 'style';

interface RightInspectorProps {
  cloudEngine: CloudAiEngine;
  onCloudEngineChange: (engine: CloudAiEngine) => void;
  focusMainSpeaker: boolean;
  onFocusMainSpeakerChange: (enabled: boolean) => void;
  customTerms: string;
  onCustomTermsChange: (terms: string) => void;
  aiStatusNotice?: string | null;
  whisperModel: WhisperModelId;
  activeLoadedModelId: WhisperModelId | null;
  onWhisperModelChange: (model: WhisperModelId) => void;
  isMobileLowRam: boolean;
  clipDurationSec: number;
  cachedModels: Record<string, boolean>;
  modelProgress: ModelLoadProgress;
  hardwareFallbackNotice: string | null;
  languageMode: LanguageMode;
  onLanguageModeChange: (mode: LanguageMode) => void;
  vocalFocus: VocalFocusOptions;
  onVocalFocusChange: (opts: VocalFocusOptions) => void;
  isTestingAiAudio: boolean;
  aiAudioTestInfo: {
    durationSec: number;
    sampleRate: number;
    sampleCount: number;
  } | null;
  aiAudioTestError: string | null;
  onToggleTestAiAudio: () => void;
  slangRules: SlangRule[];
  onSlangRulesChange: (rules: SlangRule[]) => void;
  onReapplySlangRules: () => void;
  transcriptionProgress: TranscriptionProgress;
  onGenerateCaptions: () => void;
  onCancelTranscription: () => void;
  onAutoSyncScript: (scriptText: string) => Promise<void>;
  syncOffsetMs: number;
  onSyncOffsetChange: (ms: number) => void;
  words: WordToken[];
  onWordsChange: (words: WordToken[], commitHistory?: boolean) => void;
  currentClipTime: number;
  onJumpToClipTime: (clipTimeSec: number) => void;
  captionStyle: CaptionStyle;
  onCaptionStyleChange: (style: CaptionStyle) => void;
  onSaveStylePreset?: () => void;
  stylePresetSaved?: boolean;
  /** Controlled active tab when driven by the 4-Tab Mobile Dock */
  forcedTab?: InspectorTab;
  hideTabBar?: boolean;
  onDownloadSrt?: () => void;
  onReselectClip?: () => void;
  clipMemoryWarning?: string | null;
}

const CLOUD_AI_ENGINES: Array<{
  id: CloudAiEngine;
  label: string;
  badge: string;
  note: string;
}> = [
  {
    id: 'nova-3',
    label: 'Cloudflare Nova-3 Pro',
    badge: 'Default · Best Sync',
    note: 'Deepgram Nova-3 + Index-Locked Gemma 3 · Native ms timestamps & auto-fallback',
  },
  {
    id: 'whisper-turbo',
    label: 'Cloudflare Whisper Turbo',
    badge: 'Fallback · Free',
    note: 'Whisper Large v3 Turbo + Gemma 3 Hinglish Proofreader (~120 free 60s clips/day)',
  },
  {
    id: 'local-offline',
    label: 'Offline Browser AI',
    badge: 'Zero Internet',
    note: 'In-browser Whisper ONNX fallback · Runs 100% locally on your device',
  },
];

function isLowConfidenceWord(word: WordToken): boolean {
  if (typeof word.confidence === 'number' && word.confidence < 0.78) {
    return true;
  }
  if (typeof word.avgLogProb === 'number' && word.avgLogProb < -0.65) {
    return true;
  }
  return false;
}

const WHISPER_MODELS: Array<{
  id: WhisperModelId;
  language: LanguageMode;
  label: string;
  size: string;
  note: string;
  recommendedBadge?: string;
  desktopHighRamOnly?: boolean;
  mobileWarning?: string;
}> = [
  {
    id: 'di12355/whisper-hinglish-swift-onnx',
    language: 'hinglish',
    label: 'Whisper Hinglish Swift',
    size: '~135 MB',
    note: '550h Indian Hinglish + English · fp32 encoder + q8 decoder · Native word sync',
    recommendedBadge: 'Best Hinglish',
  },
  {
    id: 'onnx-community/Whisper-Hindi2Hinglish-Apex-ONNX',
    language: 'hinglish',
    label: 'Hinglish Apex Pro (Desktop Ultra Accuracy)',
    size: '~540 MB',
    note: '700h noisy Indian Hinglish SOTA · Desktop PC with 8GB+ RAM',
    desktopHighRamOnly: true,
  },
  {
    id: 'onnx-community/whisper-base_timestamped',
    language: 'english',
    label: 'English Base Timestamped',
    size: '~135 MB',
    note: 'Fast & accurate English · fp32 encoder + q8 decoder · Native word sync',
    recommendedBadge: 'Mobile & PC',
  },
  {
    id: 'onnx-community/whisper-small_timestamped',
    language: 'english',
    label: 'English Small Pro',
    size: '~260 MB',
    note: 'Highest English precision · Desktop PC recommended',
    mobileWarning:
      'English Small Pro (~260MB) uses more RAM on phones. For instant crash-free mobile captions, English Base Timestamped is recommended.',
  },
  {
    id: 'onnx-community/whisper-hindi-small-ONNX',
    language: 'hindi',
    label: 'Hindi Small ONNX (हिन्दी)',
    size: '~260 MB',
    note: 'Native Devanagari Hindi · fp32 encoder + q8 decoder · Desktop PC recommended',
    mobileWarning:
      'Hindi Small ONNX (~260MB) uses higher RAM on phones. Keep mobile clips under 45s or use Hinglish Swift (~135MB) for lighter mobile processing.',
  },
];

const ANIMATION_PRESETS: Array<{
  id: AnimationPreset;
  name: string;
  desc: string;
  badge?: string;
}> = [
  {
    id: 'ae_elastic_pop',
    name: 'AE Elastic Pop + Motion Blur',
    desc: 'easeOutBack overshoot (0.65x→1.22x→1.04x), 90ms motion-blur trail & bloom',
  },
  {
    id: 'ae_mask_slide',
    name: 'AE Mask Slide-Up Reveal',
    desc: 'Track-matte clip mask reveal sliding upward with snappy easeOutExpo',
  },
  {
    id: 'ae_viral_impact',
    name: 'AE Viral Impact (Gaming / MrBeast)',
    desc: '1.28x burst, 3-frame micro impact shake, ±2.5° tilt & dual black outline',
  },
  {
    id: 'ae_neon_pill',
    name: 'AE Neon Glow Pill (Fluid Morph)',
    desc: 'Smoothly lerped neon pill box with layered outer glow bloom',
  },
  {
    id: 'ae_karaoke_wipe',
    name: 'AE Karaoke Wipe Fill',
    desc: 'Left-to-right color sweep clipped cleanly across active word progress',
  },
  {
    id: 'ae_rapid_hero',
    name: 'Rapid-Fire 1-Word Hero Pop',
    desc: 'Massive bold single-word focus dead-center with punchy zoom & radial glow',
    badge: 'NEW',
  },
  {
    id: 'ae_glass_box',
    name: 'Clean Glass Creator Box',
    desc: 'Frosted dark translucent card (1px glass border) behind crisp animated words',
    badge: 'NEW',
  },
  {
    id: 'ae_dual_hype',
    name: 'Dual-Color Alternating Hype',
    desc: 'Alternates active words between two neon colors with crisp spring pop',
    badge: 'NEW',
  },
];

const VIRAL_FONTS: CaptionFont[] = [
  'Montserrat',
  'Anton',
  'Poppins',
  'Rubik',
  'Bangers',
  'Oswald',
];

const ACTIVE_COLOR_PRESETS = [
  { hex: '#FFE600', label: 'Hormozi Yellow' },
  { hex: '#00FF66', label: 'Neon Green' },
  { hex: '#00E5FF', label: 'Electric Cyan' },
  { hex: '#FF3B6B', label: 'Hype Crimson' },
  { hex: '#A855F7', label: 'Studio Violet' },
];

const WATERMARK_POSITIONS: Array<{ id: WatermarkPosition; label: string }> = [
  { id: 'top_left', label: 'Top-Left' },
  { id: 'top_right', label: 'Top-Right' },
  { id: 'above_captions', label: 'Above Captions' },
  { id: 'bottom_center', label: 'Bottom-Center' },
];

export const RightInspector: React.FC<RightInspectorProps> = ({
  cloudEngine,
  onCloudEngineChange,
  focusMainSpeaker,
  onFocusMainSpeakerChange,
  customTerms,
  onCustomTermsChange,
  aiStatusNotice,
  whisperModel,
  activeLoadedModelId,
  onWhisperModelChange,
  isMobileLowRam,
  clipDurationSec,
  cachedModels,
  modelProgress,
  hardwareFallbackNotice,
  languageMode,
  onLanguageModeChange,
  vocalFocus,
  onVocalFocusChange,
  isTestingAiAudio,
  aiAudioTestInfo,
  aiAudioTestError,
  onToggleTestAiAudio,
  slangRules,
  onSlangRulesChange,
  onReapplySlangRules,
  transcriptionProgress,
  onGenerateCaptions,
  onCancelTranscription,
  onAutoSyncScript,
  syncOffsetMs,
  onSyncOffsetChange,
  words,
  onWordsChange,
  currentClipTime,
  onJumpToClipTime,
  captionStyle,
  onCaptionStyleChange,
  onSaveStylePreset,
  stylePresetSaved = false,
  forcedTab,
  hideTabBar = false,
  onDownloadSrt,
  onReselectClip,
  clipMemoryWarning,
}) => {
  const [internalTab, setInternalTab] = useState<InspectorTab>('ai');
  const activeTab = forcedTab ?? internalTab;
  const setActiveTab = setInternalTab;
  const [aiSubMode, setAiSubMode] = useState<'whisper' | 'script'>('whisper');
  const [scriptDraft, setScriptDraft] = useState('');
  const [isSyncingScript, setIsSyncingScript] = useState(false);
  const [scriptSyncNotice, setScriptSyncNotice] = useState<string | null>(null);
  const [slangOpen, setSlangOpen] = useState(false);
  const [newRuleFrom, setNewRuleFrom] = useState('');
  const [newRuleTo, setNewRuleTo] = useState('');

  // Word Editor state
  const [selectedWordId, setSelectedWordId] = useState<string | null>(null);
  const [findQuery, setFindQuery] = useState('');
  const [replaceQuery, setReplaceQuery] = useState('');
  const [replaceNotice, setReplaceNotice] = useState<string | null>(null);
  const [polishNotice, setPolishNotice] = useState<string | null>(null);

  const showPolishFeedback = (msg: string) => {
    setPolishNotice(msg);
    window.setTimeout(() => setPolishNotice(null), 2400);
  };

  const handleRemoveFillers = () => {
    if (!words.length) return;
    const cleaned = removeFillerWords(words);
    const removed = words.length - cleaned.length;
    if (removed > 0) {
      onWordsChange(cleaned, true);
      showPolishFeedback(`Removed ${removed} filler${removed > 1 ? 's' : ''}`);
    } else {
      showPolishFeedback('No fillers found');
    }
  };

  const handleFixCapitalization = () => {
    if (!words.length) return;
    const polished = fixWordsCapitalization(words);
    onWordsChange(polished, true);
    showPolishFeedback('Capitalization & terms polished');
  };

  const handleNudgeAll = (deltaMs: number) => {
    if (!words.length) return;
    const shifted = nudgeAllWordsTiming(words, deltaMs, Math.max(clipDurationSec, 1));
    onWordsChange(shifted, true);
    showPolishFeedback(
      `Shifted all words ${deltaMs > 0 ? `+${deltaMs}ms` : `${deltaMs}ms`}`,
    );
  };

  const visibleModels = useMemo(
    () => WHISPER_MODELS.filter((m) => m.language === languageMode),
    [languageMode],
  );
  const selectedModelMeta =
    visibleModels.find((m) => m.id === whisperModel) ?? visibleModels[0];
  const mobileClipTooLong = isMobileLowRam && clipDurationSec > 90;

  const handleRunScriptSync = async () => {
    const cleaned = scriptDraft.trim();
    if (!cleaned || isSyncingScript) return;
    setIsSyncingScript(true);
    setScriptSyncNotice(null);
    try {
      await onAutoSyncScript(cleaned);
      setScriptSyncNotice('Synced script to vocal peaks cleanly!');
    } catch (err) {
      setScriptSyncNotice(
        err instanceof Error ? err.message : 'Unable to auto-sync script.',
      );
    } finally {
      setIsSyncingScript(false);
    }
  };

  const phrases = useMemo(
    () => groupWordsIntoPhrases(words, captionStyle.wordsPerLine),
    [words, captionStyle.wordsPerLine],
  );
  const lowConfidenceCount = useMemo(
    () => words.filter((w) => isLowConfidenceWord(w)).length,
    [words],
  );

  const isBusy =
    transcriptionProgress.stage !== 'idle' &&
    transcriptionProgress.stage !== 'done' &&
    transcriptionProgress.stage !== 'error';

  const handleAddRule = (e: React.FormEvent) => {
    e.preventDefault();
    const from = newRuleFrom.trim();
    const to = newRuleTo.trim();
    if (!from || !to) return;
    onSlangRulesChange([
      ...slangRules,
      { id: `rule-${Date.now()}`, from, to },
    ]);
    setNewRuleFrom('');
    setNewRuleTo('');
  };

  const handleRemoveRule = (id: string) => {
    onSlangRulesChange(slangRules.filter((r) => r.id !== id));
  };

  const updateWordById = (
    id: string,
    updater: (w: WordToken) => WordToken,
    commit = true,
  ) => {
    onWordsChange(
      words.map((w) => (w.id === id ? updater(w) : w)),
      commit,
    );
  };

  const deleteWordById = (id: string) => {
    onWordsChange(
      words.filter((w) => w.id !== id),
      true,
    );
    if (selectedWordId === id) setSelectedWordId(null);
  };

  const insertWordAfter = (id: string) => {
    const idx = words.findIndex((w) => w.id === id);
    if (idx === -1) return;
    const cur = words[idx];
    const next = words[idx + 1];
    const newStart = Number(cur.end.toFixed(3));
    const newEnd = next
      ? Number(
          Math.max(newStart + 0.12, Math.min(next.start, newStart + 0.35)).toFixed(
            3,
          ),
        )
      : Number((newStart + 0.35).toFixed(3));
    const inserted: WordToken = {
      id: `word-${Date.now()}`,
      text: 'word',
      start: newStart,
      end: newEnd,
    };
    const nextList = [...words];
    nextList.splice(idx + 1, 0, inserted);
    onWordsChange(nextList, true);
    setSelectedWordId(inserted.id);
  };

  const nudgeWordTiming = (id: string, deltaMs: number) => {
    const deltaSec = deltaMs / 1000;
    updateWordById(id, (w) => {
      const nextStart = Math.max(0, Number((w.start + deltaSec).toFixed(3)));
      const nextEnd = Math.max(
        nextStart + 0.05,
        Number((w.end + deltaSec).toFixed(3)),
      );
      return { ...w, start: nextStart, end: nextEnd };
    });
  };

  const handleFindReplaceAll = (e: React.FormEvent) => {
    e.preventDefault();
    const target = findQuery.trim();
    if (!target) return;
    const escaped = target.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(escaped, 'gi');
    let count = 0;
    const updated = words.map((w) => {
      if (regex.test(w.text)) {
        count++;
        return { ...w, text: w.text.replace(regex, replaceQuery) };
      }
      return w;
    });
    if (count > 0) {
      onWordsChange(updated, true);
      setReplaceNotice(`Replaced ${count} occurrence${count > 1 ? 's' : ''}`);
    } else {
      setReplaceNotice('No matching words found');
    }
    window.setTimeout(() => setReplaceNotice(null), 2600);
  };

  const tabs: Array<{ id: InspectorTab; label: string; icon: React.ReactNode }> = [
    { id: 'ai', label: 'AI Captions', icon: <Wand2 className="h-3.5 w-3.5" /> },
    { id: 'editor', label: 'Word Editor', icon: <Edit3 className="h-3.5 w-3.5" /> },
    { id: 'style', label: 'Fonts & Motion', icon: <Palette className="h-3.5 w-3.5" /> },
  ];

  return (
    <aside
      aria-label="Caption and Animation Inspector"
      className="flex h-full min-h-0 flex-col bg-zinc-900/50"
    >
      {/* 3 Streamlined Pro Tabs with Spring Indicator (Hidden when driven by 4-Tab Mobile Dock) */}
      {!hideTabBar && (
        <div
          role="tablist"
          aria-label="Inspector Tabs"
          className="grid shrink-0 grid-cols-3 gap-1 border-b border-white/10 bg-zinc-950/70 p-2"
        >
          {tabs.map((tab) => {
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => setActiveTab(tab.id)}
                className={`relative flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                  isActive ? 'text-zinc-50' : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {isActive && (
                  <motion.span
                    layoutId="inspector-tab-indicator"
                    transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                    className="absolute inset-0 rounded-lg border border-white/15 bg-zinc-800/90"
                  />
                )}
                <span className="relative z-10 flex items-center gap-1.5">
                  <span className={isActive ? 'text-cyan-400' : 'text-zinc-500'}>
                    {tab.icon}
                  </span>
                  {tab.label}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {/* Mobile Quick .SRT Download Bar inside Word Editor */}
      {hideTabBar && activeTab === 'editor' && words.length > 0 && onDownloadSrt && (
        <div className="flex shrink-0 items-center justify-between border-b border-white/10 bg-zinc-950/60 px-3.5 py-2">
          <span className="text-xs font-medium text-zinc-300">
            {words.length} synced words
          </span>
          <button
            type="button"
            onClick={onDownloadSrt}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-md border border-cyan-500/35 bg-cyan-500/12 px-3 text-xs font-semibold text-cyan-200"
          >
            Download .SRT
          </button>
        </div>
      )}

      {/* Independent Scrollable Tab Content Area */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <div className="flex-1 overflow-y-auto p-3.5">
          {/* ================= TAB 1: UNLIMITED LOCAL AI CAPTIONS + INSTANT SCRIPT AUTO-SYNC ================= */}
          {activeTab === 'ai' && (
            <div className="space-y-3.5">
              {/* Sub-mode switcher: AI Captions vs Instant Script Auto-Sync */}
              <div
                role="tablist"
                aria-label="Caption generation mode"
                className="grid grid-cols-2 gap-1 rounded-lg border border-white/10 bg-zinc-950/80 p-1"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={aiSubMode === 'whisper'}
                  data-testid="subtab-ai-whisper"
                  onClick={() => setAiSubMode('whisper')}
                  className={`rounded-md py-1.5 text-xs font-semibold transition-colors ${
                    aiSubMode === 'whisper'
                      ? 'border border-cyan-500/40 bg-cyan-500/15 text-cyan-200'
                      : 'border border-transparent text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  AI Captions
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={aiSubMode === 'script'}
                  data-testid="subtab-instant-script"
                  onClick={() => setAiSubMode('script')}
                  className={`rounded-md py-1.5 text-xs font-semibold transition-colors ${
                    aiSubMode === 'script'
                      ? 'border border-violet-500/40 bg-violet-500/15 text-violet-200'
                      : 'border border-transparent text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  Instant Script Sync
                </button>
              </div>

              {/* Live Instant Sync Fine-Tuner Bar + Slider (-500ms to +500ms, Default -50ms) */}
              <div
                data-testid="live-sync-bar-ai"
                className="space-y-1.5 rounded-lg border border-white/10 bg-zinc-950/60 p-2.5"
              >
                <div className="flex items-center justify-between text-xs">
                  <label
                    htmlFor="sync-offset-slider"
                    className="font-medium text-zinc-300"
                  >
                    Live Audio Sync Fine-Tuner
                  </label>
                  <span
                    data-testid="sync-offset-readout-ai"
                    className="rounded-md border border-cyan-500/35 bg-cyan-500/12 px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-cyan-300"
                  >
                    Sync: {syncOffsetMs > 0 ? `+${syncOffsetMs}ms` : `${syncOffsetMs}ms`}
                  </span>
                </div>
                <div className="grid grid-cols-5 gap-1">
                  <button
                    type="button"
                    data-testid="sync-nudge-ai--100"
                    onClick={() =>
                      onSyncOffsetChange(Math.max(-500, syncOffsetMs - 100))
                    }
                    className="rounded-md border border-white/10 bg-zinc-900 py-1 font-mono text-[10px] font-medium text-zinc-200 transition-colors hover:border-cyan-500/45 hover:text-white"
                  >
                    -100ms
                  </button>
                  <button
                    type="button"
                    data-testid="sync-nudge-ai--25"
                    onClick={() =>
                      onSyncOffsetChange(Math.max(-500, syncOffsetMs - 25))
                    }
                    className="rounded-md border border-white/10 bg-zinc-900 py-1 font-mono text-[10px] font-medium text-zinc-200 transition-colors hover:border-cyan-500/45 hover:text-white"
                  >
                    -25ms
                  </button>
                  <button
                    type="button"
                    data-testid="sync-nudge-ai-+25"
                    onClick={() =>
                      onSyncOffsetChange(Math.min(500, syncOffsetMs + 25))
                    }
                    className="rounded-md border border-white/10 bg-zinc-900 py-1 font-mono text-[10px] font-medium text-zinc-200 transition-colors hover:border-cyan-500/45 hover:text-white"
                  >
                    +25ms
                  </button>
                  <button
                    type="button"
                    data-testid="sync-nudge-ai-+100"
                    onClick={() =>
                      onSyncOffsetChange(Math.min(500, syncOffsetMs + 100))
                    }
                    className="rounded-md border border-white/10 bg-zinc-900 py-1 font-mono text-[10px] font-medium text-zinc-200 transition-colors hover:border-cyan-500/45 hover:text-white"
                  >
                    +100ms
                  </button>
                  <button
                    type="button"
                    data-testid="sync-reset-ai"
                    onClick={() => onSyncOffsetChange(DEFAULT_SYNC_OFFSET_MS)}
                    className="rounded-md border border-white/10 bg-zinc-950 py-1 font-mono text-[10px] text-zinc-400 transition-colors hover:border-cyan-500/40 hover:text-zinc-100"
                  >
                    Reset
                  </button>
                </div>
                <input
                  id="sync-offset-slider"
                  data-testid="sync-offset-slider"
                  type="range"
                  min={-500}
                  max={500}
                  step={10}
                  value={syncOffsetMs}
                  onChange={(e) => onSyncOffsetChange(Number(e.target.value))}
                  className="studio-slider w-full"
                />
                <div className="flex justify-between font-mono text-[10px] text-zinc-500">
                  <span>-500ms earlier</span>
                  <span>Default {DEFAULT_SYNC_OFFSET_MS}ms</span>
                  <span>+500ms later</span>
                </div>
              </div>

              {aiSubMode === 'script' ? (
                <div className="space-y-3" data-testid="instant-script-panel">
                  <div className="rounded-lg border border-violet-500/25 bg-violet-500/8 px-3 py-2 text-[11px] leading-relaxed text-violet-200">
                    Zero model download · Instant 20ms vocal-peak alignment. Paste
                    your Hinglish, Hindi, or English lines below for 100% accurate
                    word-level sync.
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor="instant-script-textarea"
                      className="text-xs font-medium text-zinc-300"
                    >
                      Paste Spoken Script
                    </label>
                    <textarea
                      id="instant-script-textarea"
                      data-testid="instant-script-textarea"
                      rows={5}
                      value={scriptDraft}
                      onChange={(e) => setScriptDraft(e.target.value)}
                      placeholder="Example: Bhai dekho yeh insane 1v4 headshot clutch abhi..."
                      className="w-full resize-none rounded-lg border border-white/15 bg-zinc-950 p-2.5 text-xs leading-relaxed text-zinc-100 placeholder:text-zinc-600 focus:border-cyan-500 focus:outline-none"
                    />
                  </div>

                  <button
                    type="button"
                    disabled={!scriptDraft.trim() || isSyncingScript}
                    onClick={handleRunScriptSync}
                    data-testid="run-instant-script-sync-btn"
                    className="flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-violet-500 to-cyan-500 px-3.5 text-xs font-semibold text-zinc-950 shadow-sm transition-opacity hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    <Sparkles className="h-4 w-4" />
                    {isSyncingScript
                      ? 'Aligning to Vocal Peaks...'
                      : 'Auto-Sync Script to Voice'}
                  </button>

                  {scriptSyncNotice && (
                    <p
                      data-testid="script-sync-notice"
                      className="text-[11px] font-medium text-emerald-400"
                    >
                      {scriptSyncNotice}
                    </p>
                  )}
                </div>
              ) : (
                <>
                  {/* Mobile 90s Clip Duration Guard */}
                  {mobileClipTooLong && (
                    <div
                      data-testid="mobile-duration-warning"
                      className="flex items-start gap-2 rounded-lg border border-amber-500/35 bg-amber-500/12 px-2.5 py-2 text-[11px] leading-relaxed text-amber-200"
                    >
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
                      <span>
                        This cut is {clipDurationSec.toFixed(0)}s. On mobile phones,
                        please trim a shorter highlight (under 60s, max 90s) in Cut
                        Clip for instant crash-free processing.
                      </span>
                    </div>
                  )}

                  {/* Language Mode (drives purpose-built ONNX model below) */}
                  <div className="space-y-2">
                    <span className="text-xs font-medium text-zinc-300">
                      Caption Language Mode
                    </span>
                    <div className="grid grid-cols-3 gap-1.5">
                      {(
                        [
                          { id: 'hinglish', label: 'Hinglish' },
                          { id: 'english', label: 'English' },
                          { id: 'hindi', label: 'हिन्दी' },
                        ] as Array<{ id: LanguageMode; label: string }>
                      ).map((lang) => (
                        <button
                          key={lang.id}
                          type="button"
                          data-testid={`lang-mode-${lang.id}`}
                          onClick={() => onLanguageModeChange(lang.id)}
                          aria-pressed={languageMode === lang.id}
                          className={`rounded-lg border py-1.5 text-xs font-medium transition-colors ${
                            languageMode === lang.id
                              ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-200'
                              : 'border-white/10 bg-zinc-950/60 text-zinc-400 hover:text-zinc-200'
                          }`}
                        >
                          {lang.label}
                        </button>
                      ))}
                    </div>
                    <p className="text-[11px] leading-relaxed text-zinc-500">
                      {cloudEngine === 'local-offline'
                        ? languageMode === 'hinglish'
                          ? 'Offline Hinglish Swift emits natural Romanized Hinglish + English directly.'
                          : languageMode === 'english'
                            ? 'Timestamped English Whisper with fp32 acoustic encoder.'
                            : 'Dedicated Devanagari Hindi ONNX model for pure Hindi captions.'
                        : languageMode === 'hinglish'
                          ? '2-Stage Cloudflare AI hears Hinglish & uses Gemma 3 to output clean Romanized Hinglish.'
                          : languageMode === 'english'
                            ? '2-Stage Cloudflare AI with crisp English punctuation and custom streamer terms.'
                            : '2-Stage Cloudflare AI with clean Devanagari Hindi + gaming callouts.'}
                    </p>
                  </div>

                  {/* Cloudflare Workers AI Engine Picker */}
                  <div
                    data-testid="cloud-engine-picker"
                    className="space-y-2 border-t border-white/10 pt-3"
                  >
                    <div className="flex items-center justify-between">
                      <span className="flex items-center gap-1.5 text-xs font-medium text-zinc-300">
                        <Cloud className="h-3.5 w-3.5 text-cyan-400" />
                        <span>AI Transcription Engine</span>
                      </span>
                      <span className="text-[11px] text-zinc-500">
                        Zero API Keys
                      </span>
                    </div>

                    <div className="space-y-1.5">
                      {CLOUD_AI_ENGINES.map((eng) => {
                        const selected = cloudEngine === eng.id;
                        return (
                          <button
                            key={eng.id}
                            type="button"
                            data-testid={`engine-option-${eng.id}`}
                            onClick={() => onCloudEngineChange(eng.id)}
                            aria-pressed={selected}
                            className={`flex w-full items-start justify-between gap-2 rounded-lg border px-2.5 py-2 text-left transition-colors ${
                              selected
                                ? 'border-cyan-500/45 bg-cyan-500/10 text-zinc-100'
                                : 'border-white/10 bg-zinc-950/60 text-zinc-300 hover:border-white/20'
                            }`}
                          >
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5 text-xs font-semibold">
                                <span>{eng.label}</span>
                                <span
                                  className={`rounded px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide ${
                                    eng.id === 'nova-3'
                                      ? 'bg-emerald-500/15 text-emerald-300'
                                      : eng.id === 'whisper-turbo'
                                        ? 'bg-violet-500/20 text-violet-300'
                                        : 'bg-zinc-800 text-zinc-300'
                                  }`}
                                >
                                  {eng.badge}
                                </span>
                              </div>
                              <div className="mt-0.5 text-[11px] text-zinc-500">
                                {eng.note}
                              </div>
                            </div>
                          </button>
                        );
                      })}
                    </div>

                    {/* Focus Main Speaker toggle when Nova-3 Diarization is selected */}
                    {cloudEngine === 'nova-3' && (
                      <div className="flex items-center justify-between gap-2 rounded-lg border border-violet-500/30 bg-violet-500/8 px-2.5 py-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 text-xs font-semibold text-violet-200">
                            <Users className="h-3.5 w-3.5 text-violet-400" />
                            <span>Focus Main Speaker</span>
                          </div>
                          <p className="text-[10px] text-zinc-400">
                            Filters background game/teammate chatter via Nova-3 diarization
                          </p>
                        </div>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={focusMainSpeaker}
                          aria-label="Focus Main Speaker"
                          data-testid="focus-main-speaker-toggle"
                          onClick={() => onFocusMainSpeakerChange(!focusMainSpeaker)}
                          className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${
                            focusMainSpeaker ? 'bg-violet-500' : 'bg-zinc-700'
                          }`}
                        >
                          <span
                            className={`block h-4 w-4 rounded-full bg-zinc-950 transition-transform ${
                              focusMainSpeaker ? 'translate-x-[18px]' : 'translate-x-0.5'
                            }`}
                          />
                        </button>
                      </div>
                    )}

                    {/* Custom Streamer Terms / Names */}
                    {cloudEngine !== 'local-offline' && (
                      <div className="space-y-1 pt-0.5">
                        <label
                          htmlFor="custom-terms-input"
                          className="text-[11px] font-medium text-zinc-300"
                        >
                          Custom Terms / Streamer Names (Improves Spelling)
                        </label>
                        <input
                          id="custom-terms-input"
                          data-testid="custom-terms-input"
                          type="text"
                          value={customTerms}
                          onChange={(e) => onCustomTermsChange(e.target.value)}
                          placeholder="e.g. BGMI, Scout, Mortal, headshot, clutch, OP"
                          className="w-full rounded-lg border border-white/12 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-cyan-500 focus:outline-none"
                        />
                      </div>
                    )}

                    {/* Offline Local Browser ONNX Model Picker (shown when Offline Browser AI is active) */}
                    {cloudEngine === 'local-offline' && (
                      <div className="space-y-1.5 pt-1" data-testid="offline-onnx-models">
                        <div className="flex items-center justify-between text-[11px] text-zinc-400">
                          <span className="flex items-center gap-1">
                            <Cpu className="h-3 w-3 text-cyan-400" />
                            Offline Whisper Model
                          </span>
                          <span>Cached in Browser</span>
                        </div>
                        {visibleModels.map((m) => {
                          const selected = whisperModel === m.id;
                          const isCached = Boolean(cachedModels[m.id]);
                          const disabledOnMobile = Boolean(
                            m.desktopHighRamOnly && isMobileLowRam,
                          );
                          return (
                            <button
                              key={m.id}
                              type="button"
                              disabled={disabledOnMobile}
                              data-testid={`whisper-model-${m.id.split('/')[1]}`}
                              onClick={() => {
                                if (!disabledOnMobile) onWhisperModelChange(m.id);
                              }}
                              aria-pressed={selected}
                              className={`flex w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-left transition-colors ${
                                disabledOnMobile
                                  ? 'cursor-not-allowed border-white/8 bg-zinc-950/35 opacity-55'
                                  : selected
                                    ? 'border-cyan-500/45 bg-cyan-500/10 text-zinc-100'
                                    : 'border-white/10 bg-zinc-950/60 text-zinc-300 hover:border-white/20'
                              }`}
                            >
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-1.5 text-xs font-semibold">
                                  <span>{m.label}</span>
                                  {m.recommendedBadge && (
                                    <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-emerald-300">
                                      {m.recommendedBadge}
                                    </span>
                                  )}
                                  {disabledOnMobile && (
                                    <span
                                      data-testid="desktop-high-ram-badge"
                                      className="rounded border border-amber-500/35 bg-amber-500/12 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-amber-300"
                                    >
                                      PC High-RAM Only
                                    </span>
                                  )}
                                </div>
                                <div className="mt-0.5 text-[11px] text-zinc-500">
                                  {m.note}
                                </div>
                              </div>
                              <div className="shrink-0 text-right font-mono text-[11px]">
                                <div className="text-zinc-400">{m.size}</div>
                                {isCached && !disabledOnMobile && (
                                  <div className="text-[10px] text-emerald-400">
                                    Cached
                                  </div>
                                )}
                              </div>
                            </button>
                          );
                        })}

                        {isMobileLowRam && selectedModelMeta?.mobileWarning && (
                          <div
                            data-testid="mobile-small-ram-warning"
                            className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-2 text-[11px] leading-relaxed text-amber-200"
                          >
                            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
                            <span>{selectedModelMeta.mobileWarning}</span>
                          </div>
                        )}
                      </div>
                    )}

                    {aiStatusNotice && (
                      <div
                        data-testid="ai-fallback-notice"
                        className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-2 text-[11px] leading-relaxed text-amber-200"
                      >
                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
                        <span>{aiStatusNotice}</span>
                      </div>
                    )}

                    {hardwareFallbackNotice && cloudEngine === 'local-offline' && (
                      <div className="flex items-start gap-2 rounded-lg border border-amber-500/25 bg-amber-500/10 px-2.5 py-2 text-[11px] text-amber-200">
                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
                        <span>{hardwareFallbackNotice}</span>
                      </div>
                    )}

                    {modelProgress.status === 'downloading' && (
                      <div className="space-y-1.5 rounded-lg border border-cyan-500/25 bg-cyan-950/20 p-2.5">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="truncate text-cyan-200">
                            {modelProgress.message}
                          </span>
                          <span className="font-mono tabular-nums text-cyan-400">
                            {modelProgress.progress}%
                          </span>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
                          <div
                            style={{ width: `${modelProgress.progress}%` }}
                            className="h-full bg-gradient-to-r from-cyan-400 to-violet-400 transition-all duration-200"
                          />
                        </div>
                      </div>
                    )}
                  </div>
                </>
              )}

              {/* Gentle 80Hz Rumble Cut +2.5dB Vocal Clarity & 16kHz Audio Diagnostic */}
              <div className="space-y-2.5 border-t border-white/10 pt-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
                      <Volume2 className="h-3.5 w-3.5 text-cyan-400" />
                      <span>Vocal Clarity DSP (+2.5dB) &amp; Normalize</span>
                    </div>
                    <p className="mt-0.5 text-[11px] leading-relaxed text-zinc-500">
                      Gentle 80Hz rumble cut + 2.5dB clarity boost at 2500Hz +
                      0.92 safe peak normalize on exact 16kHz mono WAV
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={vocalFocus.enabled}
                    aria-label="Vocal Clarity DSP and Normalize"
                    data-testid="vocal-focus-toggle"
                    onClick={() =>
                      onVocalFocusChange({
                        ...vocalFocus,
                        enabled: !vocalFocus.enabled,
                      })
                    }
                    className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${
                      vocalFocus.enabled ? 'bg-cyan-500' : 'bg-zinc-700'
                    }`}
                  >
                    <span
                      className={`block h-4 w-4 rounded-full bg-zinc-950 transition-transform ${
                        vocalFocus.enabled ? 'translate-x-[18px]' : 'translate-x-0.5'
                      }`}
                    />
                  </button>
                </div>

                {/* Hear AI Audio Diagnostic Button */}
                <div className="space-y-1.5">
                  <button
                    type="button"
                    onClick={onToggleTestAiAudio}
                    disabled={isBusy}
                    data-testid="test-ai-audio-btn"
                    className={`flex w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-xs font-medium transition-colors disabled:opacity-50 ${
                      isTestingAiAudio
                        ? 'border-cyan-400/60 bg-cyan-500/15 text-cyan-100'
                        : 'border-white/10 bg-zinc-950/70 text-zinc-200 hover:border-cyan-500/40 hover:text-white'
                    }`}
                  >
                    <span className="flex items-center gap-1.5">
                      <Volume2 className="h-3.5 w-3.5 text-cyan-400" />
                      <span>
                        {isTestingAiAudio
                          ? 'Stop AI Audio Preview'
                          : '🔊 Hear AI Audio'}
                      </span>
                    </span>
                    <span
                      data-testid="test-ai-audio-meta"
                      className="font-mono text-[10px] tabular-nums text-zinc-400"
                    >
                      {aiAudioTestInfo
                        ? `${aiAudioTestInfo.sampleRate}Hz · ${aiAudioTestInfo.durationSec.toFixed(1)}s`
                        : `16kHz · ${clipDurationSec.toFixed(1)}s`}
                    </span>
                  </button>
                  {aiAudioTestError && (
                    <div
                      data-testid="test-ai-audio-error"
                      className="flex items-start justify-between gap-2 rounded-md border border-rose-500/35 bg-rose-950/45 px-2.5 py-2 text-[11px] text-rose-300"
                    >
                      <span className="break-words">{aiAudioTestError}</span>
                      {onReselectClip &&
                        /Re-select Clip|lost access/i.test(aiAudioTestError) && (
                          <button
                            type="button"
                            onClick={onReselectClip}
                            data-testid="audio-reselect-clip-btn"
                            className="inline-flex shrink-0 items-center gap-1 rounded border border-rose-400/50 bg-rose-500/20 px-2 py-1 text-[10px] font-semibold text-rose-100 hover:bg-rose-500/30"
                          >
                            <FolderOpen className="h-3 w-3" />
                            Re-select Clip
                          </button>
                        )}
                    </div>
                  )}
                  {clipMemoryWarning && (
                    <p
                      data-testid="mobile-ram-warning"
                      className="rounded-md border border-amber-500/30 bg-amber-950/35 px-2.5 py-1.5 text-[11px] leading-snug text-amber-200"
                    >
                      {clipMemoryWarning}
                    </p>
                  )}
                </div>
              </div>

              {/* Collapsible Custom Slang & Auto-Replace Rules (Instant Live Apply) */}
              <div className="border-t border-white/10 pt-3">
                <button
                  type="button"
                  onClick={() => setSlangOpen((v) => !v)}
                  aria-expanded={slangOpen}
                  className="flex w-full items-center justify-between text-xs font-medium text-zinc-300 hover:text-white"
                >
                  <span>Custom Slang &amp; Auto-Replace ({slangRules.length})</span>
                  {slangOpen ? (
                    <ChevronDown className="h-4 w-4 text-zinc-500" />
                  ) : (
                    <ChevronRight className="h-4 w-4 text-zinc-500" />
                  )}
                </button>

                {slangOpen && (
                  <div className="mt-2.5 space-y-2">
                    <form onSubmit={handleAddRule} className="flex gap-1.5">
                      <input
                        type="text"
                        aria-label="Word to replace"
                        placeholder="Heard (e.g. bye)"
                        value={newRuleFrom}
                        onChange={(e) => setNewRuleFrom(e.target.value)}
                        className="w-1/2 rounded-md border border-white/10 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-cyan-500 focus:outline-none"
                      />
                      <input
                        type="text"
                        aria-label="Replacement word"
                        placeholder="Fix (e.g. bhai)"
                        value={newRuleTo}
                        onChange={(e) => setNewRuleTo(e.target.value)}
                        className="w-1/2 rounded-md border border-white/10 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-cyan-500 focus:outline-none"
                      />
                      <button
                        type="submit"
                        aria-label="Add slang rule"
                        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-zinc-800 text-zinc-200 hover:bg-zinc-700"
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </button>
                    </form>

                    <div className="max-h-32 space-y-1 overflow-y-auto">
                      {slangRules.map((rule) => (
                        <div
                          key={rule.id}
                          className="flex items-center justify-between rounded-md border border-white/8 bg-zinc-950/60 px-2.5 py-1 text-xs"
                        >
                          <span className="font-mono text-[11px] text-zinc-300">
                            {rule.from}{' '}
                            <span className="text-zinc-600">→</span>{' '}
                            <span className="text-cyan-300">{rule.to}</span>
                          </span>
                          <button
                            type="button"
                            onClick={() => handleRemoveRule(rule.id)}
                            aria-label={`Remove rule ${rule.from} to ${rule.to}`}
                            className="text-zinc-500 hover:text-rose-400"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      ))}
                    </div>

                    {words.length > 0 && (
                      <button
                        type="button"
                        onClick={onReapplySlangRules}
                        className="inline-flex w-full items-center justify-center gap-1.5 rounded-md border border-white/10 bg-zinc-900 py-1.5 text-[11px] font-medium text-zinc-300 hover:border-cyan-500/40 hover:text-white"
                      >
                        <RefreshCw className="h-3 w-3" />
                        Re-Apply Rules to Captions
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ================= TAB 2: PRECISION WORD-BY-WORD EDITOR ================= */}
          {activeTab === 'editor' && (
            <div className="space-y-4">
              {/* Live Instant Sync Fine-Tuner Bar (Instant live offset while playing) */}
              <div
                data-testid="live-sync-bar-editor"
                className="space-y-2 rounded-lg border border-white/10 bg-zinc-950/60 p-2.5"
              >
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-zinc-300">
                    Live Audio Sync Nudge
                  </span>
                  <span
                    data-testid="sync-offset-readout-editor"
                    className="rounded-md border border-cyan-500/35 bg-cyan-500/12 px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-cyan-300"
                  >
                    Sync: {syncOffsetMs > 0 ? `+${syncOffsetMs}ms` : `${syncOffsetMs}ms`}
                  </span>
                </div>
                <div className="grid grid-cols-5 gap-1">
                  <button
                    type="button"
                    data-testid="sync-nudge-editor--100"
                    onClick={() =>
                      onSyncOffsetChange(Math.max(-500, syncOffsetMs - 100))
                    }
                    className="rounded-md border border-white/10 bg-zinc-900 py-1 font-mono text-[10px] font-medium text-zinc-200 transition-colors hover:border-cyan-500/45 hover:text-white"
                  >
                    -100ms
                  </button>
                  <button
                    type="button"
                    data-testid="sync-nudge-editor--25"
                    onClick={() =>
                      onSyncOffsetChange(Math.max(-500, syncOffsetMs - 25))
                    }
                    className="rounded-md border border-white/10 bg-zinc-900 py-1 font-mono text-[10px] font-medium text-zinc-200 transition-colors hover:border-cyan-500/45 hover:text-white"
                  >
                    -25ms
                  </button>
                  <button
                    type="button"
                    data-testid="sync-nudge-editor-+25"
                    onClick={() =>
                      onSyncOffsetChange(Math.min(500, syncOffsetMs + 25))
                    }
                    className="rounded-md border border-white/10 bg-zinc-900 py-1 font-mono text-[10px] font-medium text-zinc-200 transition-colors hover:border-cyan-500/45 hover:text-white"
                  >
                    +25ms
                  </button>
                  <button
                    type="button"
                    data-testid="sync-nudge-editor-+100"
                    onClick={() =>
                      onSyncOffsetChange(Math.min(500, syncOffsetMs + 100))
                    }
                    className="rounded-md border border-white/10 bg-zinc-900 py-1 font-mono text-[10px] font-medium text-zinc-200 transition-colors hover:border-cyan-500/45 hover:text-white"
                  >
                    +100ms
                  </button>
                  <button
                    type="button"
                    data-testid="sync-reset-editor"
                    onClick={() => onSyncOffsetChange(DEFAULT_SYNC_OFFSET_MS)}
                    className="rounded-md border border-white/10 bg-zinc-950 py-1 font-mono text-[10px] text-zinc-400 transition-colors hover:border-cyan-500/40 hover:text-zinc-100"
                  >
                    Reset
                  </button>
                </div>
              </div>

              {/* Find & Replace All Mini Bar */}
              <form
                onSubmit={handleFindReplaceAll}
                className="space-y-2 border-b border-white/10 pb-3.5"
              >
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-xs font-medium text-zinc-300">
                    <Search className="h-3.5 w-3.5 text-zinc-400" />
                    Find &amp; Replace All
                  </span>
                  {replaceNotice && (
                    <span className="text-[11px] text-cyan-400">
                      {replaceNotice}
                    </span>
                  )}
                </div>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    aria-label="Find word"
                    placeholder="Find (e.g. bye)"
                    value={findQuery}
                    onChange={(e) => setFindQuery(e.target.value)}
                    className="w-1/2 rounded-md border border-white/10 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-cyan-500 focus:outline-none"
                  />
                  <input
                    type="text"
                    aria-label="Replace with"
                    placeholder="Replace (e.g. bhai)"
                    value={replaceQuery}
                    onChange={(e) => setReplaceQuery(e.target.value)}
                    className="w-1/2 rounded-md border border-white/10 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-cyan-500 focus:outline-none"
                  />
                </div>
                <button
                  type="submit"
                  disabled={!findQuery.trim() || words.length === 0}
                  className="w-full rounded-md border border-white/10 bg-zinc-800/80 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:bg-zinc-800 disabled:opacity-40"
                >
                  Replace Across Entire Clip
                </button>
              </form>

              {/* Quick Accuracy Polish Bar */}
              <div
                data-testid="quick-accuracy-polish-bar"
                className="space-y-2 border-b border-white/10 pb-3.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-xs font-medium text-zinc-300">
                    <Sparkles className="h-3.5 w-3.5 text-cyan-400" />
                    Quick Accuracy Polish
                  </span>
                  {polishNotice && (
                    <span
                      data-testid="polish-notice"
                      className="text-[11px] font-medium text-emerald-400"
                    >
                      {polishNotice}
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    disabled={words.length === 0}
                    onClick={handleRemoveFillers}
                    data-testid="polish-remove-fillers-btn"
                    className="rounded-md border border-white/10 bg-zinc-900 px-2 py-1.5 text-[11px] font-medium text-zinc-200 transition-colors hover:border-cyan-500/40 hover:text-white disabled:opacity-40"
                  >
                    Remove Fillers (uh/um)
                  </button>
                  <button
                    type="button"
                    disabled={words.length === 0}
                    onClick={handleFixCapitalization}
                    data-testid="polish-fix-caps-btn"
                    className="rounded-md border border-white/10 bg-zinc-900 px-2 py-1.5 text-[11px] font-medium text-zinc-200 transition-colors hover:border-cyan-500/40 hover:text-white disabled:opacity-40"
                  >
                    Fix Capitalization
                  </button>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={words.length === 0}
                    onClick={() => handleNudgeAll(-50)}
                    data-testid="polish-nudge-minus-btn"
                    className="flex-1 rounded-md border border-white/10 bg-zinc-900 px-2 py-1 font-mono text-[11px] text-zinc-300 transition-colors hover:border-cyan-500/40 hover:text-white disabled:opacity-40"
                  >
                    Nudge All -50ms
                  </button>
                  <button
                    type="button"
                    disabled={words.length === 0}
                    onClick={() => handleNudgeAll(50)}
                    data-testid="polish-nudge-plus-btn"
                    className="flex-1 rounded-md border border-white/10 bg-zinc-900 px-2 py-1 font-mono text-[11px] text-zinc-300 transition-colors hover:border-cyan-500/40 hover:text-white disabled:opacity-40"
                  >
                    Nudge All +50ms
                  </button>
                </div>
              </div>

              {phrases.length === 0 ? (
                <div className="rounded-lg border border-dashed border-white/10 p-6 text-center">
                  <p className="text-xs font-medium text-zinc-300">
                    No captions generated yet
                  </p>
                  <p className="mt-1 text-[11px] text-zinc-500">
                    Run Local Whisper AI in the AI Captions tab to inspect and
                    edit every word and timestamp.
                  </p>
                </div>
              ) : (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2 text-[11px] text-zinc-500">
                    <span>Click phrase to jump · Click word to edit ±50ms</span>
                    <span className="font-mono tabular-nums">
                      {words.length} words
                    </span>
                  </div>

                  {/* Confidence Spotter Badge */}
                  {lowConfidenceCount > 0 && (
                    <div
                      data-testid="confidence-spotter-badge"
                      className="flex items-center justify-between gap-2 rounded-lg border border-amber-500/35 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-200"
                    >
                      <span className="flex items-center gap-1.5 font-medium">
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                        <span>
                          {lowConfidenceCount}{' '}
                          {lowConfidenceCount === 1 ? 'word' : 'words'} to double-check
                        </span>
                      </span>
                      <span className="font-mono text-[10px] text-amber-300/80">
                        Amber underline
                      </span>
                    </div>
                  )}

                  {phrases.map((phrase) => {
                    const isCurrentPhrase =
                      currentClipTime >= phrase.start &&
                      currentClipTime <= phrase.end + 0.06;
                    const activeEditWord = phrase.words.find(
                      (w) => w.id === selectedWordId,
                    );

                    return (
                      <div
                        key={phrase.id}
                        className={`rounded-lg border p-2.5 transition-colors ${
                          isCurrentPhrase
                            ? 'border-cyan-500/45 bg-cyan-500/8'
                            : 'border-white/10 bg-zinc-950/60 hover:border-white/15'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => onJumpToClipTime(phrase.start + 0.01)}
                          className="mb-2 flex w-full items-center justify-between text-left font-mono text-[10px] tabular-nums text-zinc-500 hover:text-cyan-400"
                        >
                          <span>
                            {formatTimecode(phrase.start)} →{' '}
                            {formatTimecode(phrase.end)}
                          </span>
                          <span>Jump</span>
                        </button>

                        <div className="flex flex-wrap gap-1.5">
                          {phrase.words.map((word) => {
                            const isSelected = selectedWordId === word.id;
                            const isSpokenNow =
                              currentClipTime >= word.start &&
                              currentClipTime <= word.end;
                            const lowConf = isLowConfidenceWord(word);

                            return (
                              <button
                                key={word.id}
                                type="button"
                                data-low-confidence={lowConf ? 'true' : undefined}
                                title={
                                  lowConf
                                    ? typeof word.confidence === 'number'
                                      ? `Low confidence (${Math.round(word.confidence * 100)}%) — click to verify`
                                      : `Low ASR logprob (${word.avgLogProb?.toFixed(2)}) — click to verify`
                                    : undefined
                                }
                                onClick={() => {
                                  setSelectedWordId(isSelected ? null : word.id);
                                  onJumpToClipTime(word.start + 0.01);
                                }}
                                className={`rounded-md border px-2 py-1 text-xs font-medium transition-colors ${
                                  isSelected
                                    ? 'border-cyan-400 bg-cyan-500/20 text-white'
                                    : word.emphasized
                                      ? 'border-amber-400/50 bg-amber-500/15 text-amber-200'
                                      : isSpokenNow
                                        ? 'border-violet-400/60 bg-violet-500/20 text-violet-100'
                                        : lowConf
                                          ? 'border-amber-500/45 bg-zinc-900 text-zinc-100 underline decoration-amber-400 decoration-2 underline-offset-4 hover:border-amber-400'
                                          : 'border-white/10 bg-zinc-900 text-zinc-200 hover:border-white/25'
                                } ${lowConf && !isSelected ? 'underline decoration-amber-400 decoration-2 underline-offset-4' : ''}`}
                              >
                                {word.text}
                              </button>
                            );
                          })}
                        </div>

                        {/* Inline Precision Editor for the selected word */}
                        {activeEditWord && (
                          <div className="mt-2.5 space-y-2 border-t border-white/10 pt-2.5">
                            <div className="flex items-center gap-1.5">
                              <input
                                type="text"
                                aria-label="Edit selected word text"
                                value={activeEditWord.text}
                                onChange={(e) =>
                                  updateWordById(
                                    activeEditWord.id,
                                    (w) => ({ ...w, text: e.target.value }),
                                    false,
                                  )
                                }
                                onBlur={() => onWordsChange(words, true)}
                                className="flex-1 rounded border border-cyan-500/50 bg-zinc-950 px-2 py-1 text-xs font-medium text-white focus:outline-none"
                              />
                              <button
                                type="button"
                                onClick={() =>
                                  updateWordById(activeEditWord.id, (w) => ({
                                    ...w,
                                    emphasized: !w.emphasized,
                                  }))
                                }
                                aria-pressed={Boolean(activeEditWord.emphasized)}
                                title="Toggle Emphasis / Hype color"
                                className={`inline-flex h-7 items-center gap-1 rounded border px-2 text-[11px] font-medium ${
                                  activeEditWord.emphasized
                                    ? 'border-amber-400/60 bg-amber-500/20 text-amber-200'
                                    : 'border-white/10 bg-zinc-900 text-zinc-400 hover:text-zinc-200'
                                }`}
                              >
                                <Flame className="h-3 w-3" />
                                Hype
                              </button>
                            </div>

                            <div className="flex flex-wrap items-center justify-between gap-1.5">
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() =>
                                    nudgeWordTiming(activeEditWord.id, -50)
                                  }
                                  className="rounded border border-white/10 bg-zinc-900 px-2 py-1 font-mono text-[10px] text-zinc-300 hover:border-cyan-500/40 hover:text-white"
                                >
                                  -50ms
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    nudgeWordTiming(activeEditWord.id, 50)
                                  }
                                  className="rounded border border-white/10 bg-zinc-900 px-2 py-1 font-mono text-[10px] text-zinc-300 hover:border-cyan-500/40 hover:text-white"
                                >
                                  +50ms
                                </button>
                                <span className="ml-1 font-mono text-[10px] tabular-nums text-zinc-500">
                                  {activeEditWord.start.toFixed(2)}s
                                </span>
                              </div>

                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() =>
                                    insertWordAfter(activeEditWord.id)
                                  }
                                  className="inline-flex items-center gap-1 rounded border border-white/10 bg-zinc-900 px-2 py-1 text-[10px] text-zinc-300 hover:text-white"
                                >
                                  <Plus className="h-3 w-3" />
                                  Insert
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    deleteWordById(activeEditWord.id)
                                  }
                                  aria-label={`Delete word ${activeEditWord.text}`}
                                  className="inline-flex items-center gap-1 rounded border border-rose-500/30 bg-rose-500/10 px-2 py-1 text-[10px] text-rose-300 hover:bg-rose-500/20"
                                >
                                  <Trash2 className="h-3 w-3" />
                                  Delete
                                </button>
                              </div>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* ================= TAB 3: AFTER EFFECTS KINETIC MOTION & TYPOGRAPHY ================= */}
          {activeTab === 'style' && (
            <div className="space-y-4">
              {/* Save My Style Preset Action Bar */}
              {onSaveStylePreset && (
                <div className="flex items-center justify-between gap-2 rounded-lg border border-white/10 bg-zinc-950/70 px-2.5 py-2">
                  <div className="min-w-0">
                    <span className="block text-xs font-medium text-zinc-200">
                      Creator Style Preset
                    </span>
                    <span className="block truncate text-[10px] text-zinc-500">
                      Auto-loads your font, animation, colors &amp; Y-position
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={onSaveStylePreset}
                    data-testid="save-style-preset-btn"
                    className={`inline-flex shrink-0 items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-[11px] font-semibold transition-colors ${
                      stylePresetSaved
                        ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
                        : 'border-cyan-500/40 bg-cyan-500/15 text-cyan-200 hover:bg-cyan-500/25'
                    }`}
                  >
                    {stylePresetSaved ? (
                      <>
                        <BookmarkCheck className="h-3.5 w-3.5" />
                        Saved!
                      </>
                    ) : (
                      <>
                        <Save className="h-3.5 w-3.5" />
                        Save My Style Preset
                      </>
                    )}
                  </button>
                </div>
              )}

              {/* 8 Real After Effects & Viral Reel 60fps Kinetic Presets */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-zinc-300">
                    After Effects &amp; Viral Presets (60fps)
                  </span>
                  <span className="font-mono text-[10px] text-zinc-500">
                    8 presets · 60ms fade
                  </span>
                </div>
                <div className="space-y-1.5">
                  {ANIMATION_PRESETS.map((preset) => {
                    const selected = captionStyle.animationPreset === preset.id;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        data-testid={`preset-${preset.id}`}
                        onClick={() =>
                          onCaptionStyleChange({
                            ...captionStyle,
                            animationPreset: preset.id,
                          })
                        }
                        aria-pressed={selected}
                        className={`flex w-full flex-col rounded-lg border px-3 py-2 text-left transition-colors ${
                          selected
                            ? 'border-cyan-500/50 bg-cyan-500/12 text-zinc-50'
                            : 'border-white/10 bg-zinc-950/60 text-zinc-300 hover:border-white/20'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold">
                            {preset.name}
                          </span>
                          {preset.badge && (
                            <span className="rounded bg-cyan-500/20 px-1.5 py-0.5 font-mono text-[9px] font-semibold uppercase tracking-wider text-cyan-300">
                              {preset.badge}
                            </span>
                          )}
                        </div>
                        <span className="mt-0.5 text-[11px] text-zinc-500">
                          {preset.desc}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Viral Font Picker */}
              <div className="space-y-2 border-t border-white/10 pt-3.5">
                <span className="text-xs font-medium text-zinc-300">
                  Caption Typography
                </span>
                <div className="grid grid-cols-2 gap-1.5">
                  {VIRAL_FONTS.map((font) => (
                    <button
                      key={font}
                      type="button"
                      onClick={() =>
                        onCaptionStyleChange({ ...captionStyle, font })
                      }
                      aria-pressed={captionStyle.font === font}
                      style={{ fontFamily: `"${font}", sans-serif` }}
                      className={`rounded-lg border py-1.5 text-sm tracking-wide transition-colors ${
                        captionStyle.font === font
                          ? 'border-cyan-500/50 bg-cyan-500/15 text-white'
                          : 'border-white/10 bg-zinc-950/60 text-zinc-300 hover:border-white/20'
                      }`}
                    >
                      {font}
                    </button>
                  ))}
                </div>
              </div>

              {/* Auto-Hype, Auto-Emoji Pop & ALL CAPS Toggles */}
              <div className="space-y-2.5 border-t border-white/10 pt-3.5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <span className="text-xs font-medium text-zinc-200">
                      Auto-Hype Word Coloring
                    </span>
                    <p className="text-[11px] text-zinc-500">
                      Highlights CLUTCH, OP, INSANE, HEADSHOT, BHAI
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={captionStyle.autoHype}
                    aria-label="Auto-Hype Word Coloring"
                    onClick={() =>
                      onCaptionStyleChange({
                        ...captionStyle,
                        autoHype: !captionStyle.autoHype,
                      })
                    }
                    className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${
                      captionStyle.autoHype ? 'bg-violet-500' : 'bg-zinc-700'
                    }`}
                  >
                    <span
                      className={`block h-4 w-4 rounded-full bg-zinc-950 transition-transform ${
                        captionStyle.autoHype
                          ? 'translate-x-[18px]'
                          : 'translate-x-0.5'
                      }`}
                    />
                  </button>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <div>
                    <span className="text-xs font-medium text-zinc-200">
                      Auto-Emoji Pop
                    </span>
                    <p className="text-[11px] text-zinc-500">
                      CLUTCH 🔥 · AIM 🎯 · GOD 👑 · LOL 😂 · RIP 💀 · BHAI 🙌
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={captionStyle.autoEmoji}
                    aria-label="Auto-Emoji Pop"
                    data-testid="toggle-auto-emoji"
                    onClick={() =>
                      onCaptionStyleChange({
                        ...captionStyle,
                        autoEmoji: !captionStyle.autoEmoji,
                      })
                    }
                    className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${
                      captionStyle.autoEmoji ? 'bg-cyan-500' : 'bg-zinc-700'
                    }`}
                  >
                    <span
                      className={`block h-4 w-4 rounded-full bg-zinc-950 transition-transform ${
                        captionStyle.autoEmoji
                          ? 'translate-x-[18px]'
                          : 'translate-x-0.5'
                      }`}
                    />
                  </button>
                </div>

                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-zinc-200">
                    ALL CAPS Styling
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={captionStyle.allCaps}
                    aria-label="ALL CAPS Styling"
                    onClick={() =>
                      onCaptionStyleChange({
                        ...captionStyle,
                        allCaps: !captionStyle.allCaps,
                      })
                    }
                    className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${
                      captionStyle.allCaps ? 'bg-cyan-500' : 'bg-zinc-700'
                    }`}
                  >
                    <span
                      className={`block h-4 w-4 rounded-full bg-zinc-950 transition-transform ${
                        captionStyle.allCaps
                          ? 'translate-x-[18px]'
                          : 'translate-x-0.5'
                      }`}
                    />
                  </button>
                </div>

                {/* Active Word Neon Underline Toggle */}
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <span className="text-xs font-medium text-zinc-200">
                      Active Word Neon Underline
                    </span>
                    <p className="text-[11px] text-zinc-500">
                      Animated glowing neon bar beneath the active spoken word
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={captionStyle.activeUnderline}
                    aria-label="Active Word Neon Underline"
                    data-testid="toggle-active-underline"
                    onClick={() =>
                      onCaptionStyleChange({
                        ...captionStyle,
                        activeUnderline: !captionStyle.activeUnderline,
                      })
                    }
                    className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${
                      captionStyle.activeUnderline ? 'bg-cyan-500' : 'bg-zinc-700'
                    }`}
                  >
                    <span
                      className={`block h-4 w-4 rounded-full bg-zinc-950 transition-transform ${
                        captionStyle.activeUnderline
                          ? 'translate-x-[18px]'
                          : 'translate-x-0.5'
                      }`}
                    />
                  </button>
                </div>

                {/* Kinetic Italic Slant (-7°) Toggle */}
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <span className="text-xs font-medium text-zinc-200">
                      Kinetic Italic Slant (-7°)
                    </span>
                    <p className="text-[11px] text-zinc-500">
                      Pro editor dynamic forward slant (-7° transform)
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={captionStyle.italicSlant}
                    aria-label="Kinetic Italic Slant"
                    data-testid="toggle-italic-slant"
                    onClick={() =>
                      onCaptionStyleChange({
                        ...captionStyle,
                        italicSlant: !captionStyle.italicSlant,
                      })
                    }
                    className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${
                      captionStyle.italicSlant ? 'bg-cyan-500' : 'bg-zinc-700'
                    }`}
                  >
                    <span
                      className={`block h-4 w-4 rounded-full bg-zinc-950 transition-transform ${
                        captionStyle.italicSlant
                          ? 'translate-x-[18px]'
                          : 'translate-x-0.5'
                      }`}
                    />
                  </button>
                </div>

                {/* Dual-Color Gradient Text Toggle */}
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <span className="text-xs font-medium text-zinc-200">
                      Dual-Color Gradient Text
                    </span>
                    <p className="text-[11px] text-zinc-500">
                      Glossy vertical highlight gradient on active word
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={captionStyle.gradientText}
                    aria-label="Dual-Color Gradient Text"
                    data-testid="toggle-gradient-text"
                    onClick={() =>
                      onCaptionStyleChange({
                        ...captionStyle,
                        gradientText: !captionStyle.gradientText,
                      })
                    }
                    className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${
                      captionStyle.gradientText ? 'bg-violet-500' : 'bg-zinc-700'
                    }`}
                  >
                    <span
                      className={`block h-4 w-4 rounded-full bg-zinc-950 transition-transform ${
                        captionStyle.gradientText
                          ? 'translate-x-[18px]'
                          : 'translate-x-0.5'
                      }`}
                    />
                  </button>
                </div>
              </div>

              {/* Creator Watermark / @Handle Overlay */}
              <div className="space-y-2.5 border-t border-white/10 pt-3.5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
                    <AtSign className="h-3.5 w-3.5 text-cyan-400" />
                    <span>Creator Watermark / @Handle</span>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={captionStyle.watermark.enabled}
                    aria-label="Creator Watermark"
                    data-testid="toggle-watermark"
                    onClick={() =>
                      onCaptionStyleChange({
                        ...captionStyle,
                        watermark: {
                          ...captionStyle.watermark,
                          enabled: !captionStyle.watermark.enabled,
                        },
                      })
                    }
                    className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${
                      captionStyle.watermark.enabled
                        ? 'bg-cyan-500'
                        : 'bg-zinc-700'
                    }`}
                  >
                    <span
                      className={`block h-4 w-4 rounded-full bg-zinc-950 transition-transform ${
                        captionStyle.watermark.enabled
                          ? 'translate-x-[18px]'
                          : 'translate-x-0.5'
                      }`}
                    />
                  </button>
                </div>

                {captionStyle.watermark.enabled && (
                  <div className="space-y-2.5 rounded-lg border border-white/10 bg-zinc-950/60 p-2.5">
                    <input
                      type="text"
                      aria-label="Creator handle watermark text"
                      placeholder="@YourChannel"
                      value={captionStyle.watermark.text}
                      onChange={(e) =>
                        onCaptionStyleChange({
                          ...captionStyle,
                          watermark: {
                            ...captionStyle.watermark,
                            text: e.target.value,
                          },
                        })
                      }
                      className="w-full rounded-md border border-white/10 bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-cyan-500 focus:outline-none"
                    />

                    <div className="space-y-1">
                      <div className="flex justify-between text-[11px]">
                        <label
                          htmlFor="watermark-opacity-slider"
                          className="text-zinc-400"
                        >
                          Opacity
                        </label>
                        <span className="font-mono tabular-nums text-zinc-300">
                          {Math.round(captionStyle.watermark.opacity * 100)}%
                        </span>
                      </div>
                      <input
                        id="watermark-opacity-slider"
                        type="range"
                        min={15}
                        max={100}
                        value={Math.round(captionStyle.watermark.opacity * 100)}
                        onChange={(e) =>
                          onCaptionStyleChange({
                            ...captionStyle,
                            watermark: {
                              ...captionStyle.watermark,
                              opacity: Number(e.target.value) / 100,
                            },
                          })
                        }
                        className="studio-slider w-full"
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-1.5">
                      {WATERMARK_POSITIONS.map((pos) => (
                        <button
                          key={pos.id}
                          type="button"
                          onClick={() =>
                            onCaptionStyleChange({
                              ...captionStyle,
                              watermark: {
                                ...captionStyle.watermark,
                                position: pos.id,
                              },
                            })
                          }
                          aria-pressed={
                            captionStyle.watermark.position === pos.id
                          }
                          className={`rounded-md border py-1 text-[11px] font-medium transition-colors ${
                            captionStyle.watermark.position === pos.id
                              ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-200'
                              : 'border-white/10 bg-zinc-900 text-zinc-400 hover:text-zinc-200'
                          }`}
                        >
                          {pos.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Active Word Color Presets & Base/Hype Color Pickers */}
              <div className="space-y-3 border-t border-white/10 pt-3.5">
                <div className="space-y-1.5">
                  <span className="text-xs font-medium text-zinc-300">
                    Active Spoken Word Color
                  </span>
                  <div className="flex items-center gap-2">
                    {ACTIVE_COLOR_PRESETS.map((c) => (
                      <button
                        key={c.hex}
                        type="button"
                        onClick={() =>
                          onCaptionStyleChange({
                            ...captionStyle,
                            activeColor: c.hex,
                          })
                        }
                        aria-label={`Select ${c.label}`}
                        title={c.label}
                        style={{ backgroundColor: c.hex }}
                        className={`h-6 w-6 rounded-full border-2 transition-transform hover:scale-110 ${
                          captionStyle.activeColor.toLowerCase() ===
                          c.hex.toLowerCase()
                            ? 'border-white scale-110'
                            : 'border-zinc-900'
                        }`}
                      />
                    ))}
                    <label className="ml-auto flex items-center gap-1.5 text-[11px] text-zinc-400">
                      <span>Custom</span>
                      <input
                        type="color"
                        aria-label="Custom active word color"
                        value={captionStyle.activeColor}
                        onChange={(e) =>
                          onCaptionStyleChange({
                            ...captionStyle,
                            activeColor: e.target.value,
                          })
                        }
                        className="h-6 w-6 cursor-pointer rounded border border-white/15 bg-transparent"
                      />
                    </label>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <label className="flex items-center justify-between rounded-md border border-white/10 bg-zinc-950/60 px-2.5 py-1.5 text-xs text-zinc-300">
                    <span>Base Text</span>
                    <input
                      type="color"
                      aria-label="Base text color"
                      value={captionStyle.textColor}
                      onChange={(e) =>
                        onCaptionStyleChange({
                          ...captionStyle,
                          textColor: e.target.value,
                        })
                      }
                      className="h-5 w-6 cursor-pointer rounded bg-transparent"
                    />
                  </label>

                  <label className="flex items-center justify-between rounded-md border border-white/10 bg-zinc-950/60 px-2.5 py-1.5 text-xs text-zinc-300">
                    <span>Hype Color</span>
                    <input
                      type="color"
                      aria-label="Hype accent color"
                      value={captionStyle.hypeColor}
                      onChange={(e) =>
                        onCaptionStyleChange({
                          ...captionStyle,
                          hypeColor: e.target.value,
                        })
                      }
                      className="h-5 w-6 cursor-pointer rounded bg-transparent"
                    />
                  </label>
                </div>
              </div>

              {/* Sliders: Font Size, Words Per Line, Outline, Shadow, Vertical Y-Position */}
              <div className="space-y-3 border-t border-white/10 pt-3.5">
                {/* Font Size */}
                <div className="space-y-1">
                  <div className="flex justify-between text-xs">
                    <label htmlFor="font-size-slider" className="text-zinc-300">
                      Font Size
                    </label>
                    <span className="font-mono text-[11px] tabular-nums text-zinc-400">
                      {captionStyle.fontSize}px
                    </span>
                  </div>
                  <input
                    id="font-size-slider"
                    type="range"
                    min={44}
                    max={115}
                    value={captionStyle.fontSize}
                    onChange={(e) =>
                      onCaptionStyleChange({
                        ...captionStyle,
                        fontSize: Number(e.target.value),
                      })
                    }
                    className="studio-slider w-full"
                  />
                </div>

                {/* Words Per Line */}
                <div className="space-y-1.5">
                  <div className="flex justify-between text-xs">
                    <span className="text-zinc-300">Words Per Line</span>
                    <span className="font-mono text-[11px] tabular-nums text-zinc-400">
                      {captionStyle.wordsPerLine}
                    </span>
                  </div>
                  <div className="grid grid-cols-4 gap-1.5">
                    {[1, 2, 3, 4].map((n) => (
                      <button
                        key={n}
                        type="button"
                        onClick={() =>
                          onCaptionStyleChange({
                            ...captionStyle,
                            wordsPerLine: n,
                          })
                        }
                        aria-pressed={captionStyle.wordsPerLine === n}
                        className={`rounded-md border py-1 font-mono text-xs transition-colors ${
                          captionStyle.wordsPerLine === n
                            ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-200'
                            : 'border-white/10 bg-zinc-950/60 text-zinc-400 hover:text-zinc-200'
                        }`}
                      >
                        {n}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Outline Thickness */}
                <div className="space-y-1">
                  <div className="flex justify-between text-xs">
                    <label htmlFor="outline-slider" className="text-zinc-300">
                      Outline Thickness
                    </label>
                    <span className="font-mono text-[11px] tabular-nums text-zinc-400">
                      {captionStyle.outlineWidth}px
                    </span>
                  </div>
                  <input
                    id="outline-slider"
                    type="range"
                    min={0}
                    max={16}
                    value={captionStyle.outlineWidth}
                    onChange={(e) =>
                      onCaptionStyleChange({
                        ...captionStyle,
                        outlineWidth: Number(e.target.value),
                      })
                    }
                    className="studio-slider w-full"
                  />
                </div>

                {/* 3D Extruded Shadow Depth */}
                <div className="space-y-1">
                  <div className="flex justify-between text-xs">
                    <label htmlFor="extrude-slider" className="text-zinc-300">
                      3D Extruded Shadow
                    </label>
                    <span className="font-mono text-[11px] tabular-nums text-zinc-400">
                      {captionStyle.extrudeDepth}px
                    </span>
                  </div>
                  <input
                    id="extrude-slider"
                    data-testid="extrude-depth-slider"
                    type="range"
                    min={0}
                    max={12}
                    value={captionStyle.extrudeDepth}
                    onChange={(e) =>
                      onCaptionStyleChange({
                        ...captionStyle,
                        extrudeDepth: Number(e.target.value),
                      })
                    }
                    className="studio-slider w-full"
                  />
                </div>

                {/* Outer Glow / Neon Bloom Intensity */}
                <div className="space-y-1">
                  <div className="flex justify-between text-xs">
                    <label htmlFor="shadow-slider" className="text-zinc-300">
                      Outer Glow / Neon Bloom
                    </label>
                    <span className="font-mono text-[11px] tabular-nums text-zinc-400">
                      {captionStyle.shadowIntensity}px
                    </span>
                  </div>
                  <input
                    id="shadow-slider"
                    data-testid="glow-intensity-slider"
                    type="range"
                    min={0}
                    max={30}
                    value={captionStyle.shadowIntensity}
                    onChange={(e) =>
                      onCaptionStyleChange({
                        ...captionStyle,
                        shadowIntensity: Number(e.target.value),
                      })
                    }
                    className="studio-slider violet-thumb w-full"
                  />
                </div>

                {/* Vertical Y-Position Slider + Quick Snap Buttons */}
                <div className="space-y-2 pt-1">
                  <div className="flex items-center justify-between text-xs">
                    <label htmlFor="pos-y-slider" className="text-zinc-300">
                      Vertical Y-Position (or drag on preview)
                    </label>
                    <span className="font-mono text-[11px] tabular-nums text-cyan-400">
                      {captionStyle.positionY}%
                    </span>
                  </div>
                  <input
                    id="pos-y-slider"
                    type="range"
                    min={14}
                    max={84}
                    value={captionStyle.positionY}
                    onChange={(e) =>
                      onCaptionStyleChange({
                        ...captionStyle,
                        positionY: Number(e.target.value),
                      })
                    }
                    className="studio-slider w-full"
                  />
                  <div className="grid grid-cols-3 gap-1.5">
                    {[
                      { label: 'Top', y: 24 },
                      { label: 'Center', y: 50 },
                      { label: 'Bottom', y: 74 },
                    ].map((snap) => (
                      <button
                        key={snap.label}
                        type="button"
                        onClick={() =>
                          onCaptionStyleChange({
                            ...captionStyle,
                            positionY: snap.y,
                          })
                        }
                        className={`rounded-md border py-1 text-[11px] font-medium transition-colors ${
                          captionStyle.positionY === snap.y
                            ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-200'
                            : 'border-white/10 bg-zinc-950/60 text-zinc-400 hover:text-zinc-200'
                        }`}
                      >
                        {snap.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Sticky Primary Action Footer for Tab 1 (Always visible above the fold in Whisper mode) */}
        {activeTab === 'ai' && aiSubMode === 'whisper' && (
          <div className="shrink-0 space-y-2 border-t border-white/10 bg-zinc-950/90 p-3.5">
            <div className="flex items-center gap-2">
              <motion.button
                whileTap={{ scale: 0.97 }}
                type="button"
                disabled={isBusy || mobileClipTooLong}
                onClick={onGenerateCaptions}
                data-testid="transcribe-captions-btn"
                className="flex h-10 flex-1 items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-cyan-500 to-violet-500 px-3.5 text-xs font-semibold text-zinc-950 shadow-sm transition-opacity hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-55"
              >
                <Sparkles className="h-4 w-4" />
                {isBusy
                  ? cloudEngine === 'local-offline'
                    ? 'Transcribing Locally...'
                    : 'Transcribing with AI...'
                  : 'Transcribe Captions'}
              </motion.button>

              {isBusy && (
                <button
                  type="button"
                  onClick={onCancelTranscription}
                  data-testid="cancel-transcription-btn"
                  aria-label="Cancel Transcription"
                  title="Cancel Transcription"
                  className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/15 px-3 text-xs font-medium text-rose-200 transition-colors hover:bg-rose-500/25"
                >
                  <Square className="h-3 w-3 fill-current" />
                  Cancel
                </button>
              )}
            </div>

            {/* Exact Active Engine/Model, Sample Rate & Audio Duration Status Bar */}
            <div
              data-testid="generate-model-status-bar"
              className="flex items-center justify-between gap-2 rounded-md border border-white/8 bg-zinc-900/70 px-2.5 py-1 font-mono text-[10px] text-zinc-400"
            >
              <span className="truncate">
                <span className="text-emerald-400">✓</span>{' '}
                {cloudEngine === 'whisper-turbo'
                  ? 'Workers AI: whisper-large-v3-turbo + gemma-3'
                  : cloudEngine === 'nova-3'
                    ? 'Workers AI: deepgram/nova-3 + gemma-3'
                    : activeLoadedModelId ?? whisperModel}
              </span>
              <span className="shrink-0 tabular-nums text-cyan-400">
                16kHz • {(aiAudioTestInfo?.durationSec ?? clipDurationSec).toFixed(1)}s
              </span>
            </div>

            {transcriptionProgress.stage === 'error' ? (
              <div
                role="alert"
                data-testid="transcription-error-alert"
                className="flex items-start justify-between gap-2.5 rounded-lg border border-rose-500/45 bg-rose-950/55 px-2.5 py-2 text-[11px] leading-relaxed text-rose-200"
              >
                <div className="flex items-start gap-2 min-w-0">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
                  <span className="break-words">
                    {transcriptionProgress.error ||
                      transcriptionProgress.message}
                  </span>
                </div>
                {onReselectClip &&
                /Re-select Clip|lost access/i.test(
                  transcriptionProgress.error || transcriptionProgress.message,
                ) ? (
                  <button
                    type="button"
                    onClick={onReselectClip}
                    data-testid="reselect-clip-btn"
                    className="inline-flex shrink-0 items-center gap-1 rounded-md border border-rose-400/50 bg-rose-500/20 px-2.5 py-1 text-[11px] font-semibold text-rose-100 transition-colors hover:bg-rose-500/30"
                  >
                    <FolderOpen className="h-3 w-3" />
                    Re-select Clip
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={mobileClipTooLong}
                    onClick={onGenerateCaptions}
                    data-testid="retry-transcription-btn"
                    className="inline-flex shrink-0 items-center gap-1 rounded-md border border-rose-400/50 bg-rose-500/20 px-2 py-1 text-[11px] font-semibold text-rose-100 transition-colors hover:bg-rose-500/30 disabled:opacity-45"
                  >
                    <RefreshCw className="h-3 w-3" />
                    Retry
                  </button>
                )}
              </div>
            ) : (
              transcriptionProgress.stage !== 'idle' && (
                <div
                  data-testid="transcription-progress-box"
                  className={
                    transcriptionProgress.stage === 'done'
                      ? 'space-y-1 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1.5'
                      : 'space-y-1'
                  }
                >
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span
                      data-testid="transcription-status-message"
                      className={
                        transcriptionProgress.stage === 'done'
                          ? 'font-medium text-emerald-300'
                          : 'text-zinc-300'
                      }
                    >
                      {transcriptionProgress.message}
                    </span>
                    <span className="shrink-0 font-mono tabular-nums text-zinc-400">
                      {transcriptionProgress.percent}%
                    </span>
                  </div>
                  {transcriptionProgress.stage !== 'done' && (
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
                      <div
                        style={{ width: `${transcriptionProgress.percent}%` }}
                        className="h-full bg-gradient-to-r from-cyan-400 to-violet-400 transition-all duration-300"
                      />
                    </div>
                  )}
                </div>
              )
            )}
          </div>
        )}
      </div>
    </aside>
  );
};
