import React, { useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  Check,
  Copy,
  Download,
  FileText,
  Film,
  RotateCcw,
  Sparkles,
  X,
} from 'lucide-react';
import type { ExportQuality, OutputAspectRatio } from '../types/studio';
import {
  EXPORT_QUALITY_ORDER,
  EXPORT_QUALITY_PRESETS,
  getAspectRatioSpec,
  getExportDimensions,
  getExportPresetSpec,
} from '../utils/aspectRatios';

export interface ExportReadyResult {
  blob: Blob;
  previewUrl: string;
  filename: string;
  width: number;
  height: number;
  fps: number;
  codecLabel: string;
  engine: 'webcodecs' | 'mediarecorder';
}

interface ExportModalProps {
  open: boolean;
  onClose: () => void;
  outputRatio: OutputAspectRatio;
  clipDurationSec: number;
  hasCleanedAudio: boolean;
  hasCaptions: boolean;
  hdClarity: boolean;
  onHdClarityChange: (enabled: boolean) => void;
  isExporting: boolean;
  exportProgress: {
    percent: number;
    etaSeconds: number;
    message: string;
  };
  exportError: string | null;
  exportResult: ExportReadyResult | null;
  onStartExport: (options: {
    quality: ExportQuality;
    useCleanedVocalAudio: boolean;
    hdClarity: boolean;
  }) => void;
  onDownloadResult: () => void;
  onClearExportResult: () => void;
  onCancelExport: () => void;
  onDownloadSrt: () => void;
  onCopyTranscript: () => Promise<void>;
}

export const ExportModal: React.FC<ExportModalProps> = ({
  open,
  onClose,
  outputRatio,
  clipDurationSec,
  hasCleanedAudio,
  hasCaptions,
  hdClarity,
  onHdClarityChange,
  isExporting,
  exportProgress,
  exportError,
  exportResult,
  onStartExport,
  onDownloadResult,
  onClearExportResult,
  onCancelExport,
  onDownloadSrt,
  onCopyTranscript,
}) => {
  // Always default to true Full HD 1080p 30fps (16 Mbps) on both PC and Mobile — never downgrade silently!
  const [quality, setQuality] = useState<ExportQuality>('1080p_30');
  const [useCleanedVocalAudio, setUseCleanedVocalAudio] = useState(false);
  const [copied, setCopied] = useState(false);

  const ratioSpec = getAspectRatioSpec(outputRatio);
  const activePreset = getExportPresetSpec(quality);
  const exportNoun = outputRatio === '9:16' ? 'Reel' : 'Video';

  const handleCopy = async () => {
    await onCopyTranscript();
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  };

  // SVG progress ring geometry
  const radius = 38;
  const circumference = 2 * Math.PI * radius;
  const dashOffset =
    circumference -
    (Math.min(100, Math.max(0, exportProgress.percent)) / 100) * circumference;

  const sizeMb = exportResult
    ? (exportResult.blob.size / (1024 * 1024)).toFixed(2)
    : null;

  return (
    <AnimatePresence>
      {open && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label={`Export ${outputRatio} ${exportNoun}`}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            className="w-full max-w-lg max-h-[92vh] overflow-y-auto rounded-2xl border border-white/10 bg-zinc-900/95 p-5 shadow-2xl backdrop-blur-xl"
          >
            <div className="mb-4 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-cyan-500/20 to-violet-500/20 text-cyan-400">
                  <Film className="h-4 w-4" />
                </div>
                <div>
                  <h2
                    data-testid="export-modal-title"
                    className="text-sm font-semibold text-zinc-100"
                  >
                    Export {outputRatio} {exportNoun}
                  </h2>
                  <p className="font-mono text-[11px] tabular-nums text-zinc-400">
                    Clip {clipDurationSec.toFixed(2)}s · {ratioSpec.shortLabel}
                  </p>
                </div>
              </div>
              {!isExporting && (
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close export modal"
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-zinc-400 hover:bg-white/10 hover:text-zinc-100"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>

            {isExporting ? (
              <div className="flex flex-col items-center py-6 text-center">
                <div className="relative mb-4 flex h-24 w-24 items-center justify-center">
                  <svg className="h-24 w-24 -rotate-90" viewBox="0 0 96 96">
                    <circle
                      cx="48"
                      cy="48"
                      r={radius}
                      fill="none"
                      stroke="rgba(255,255,255,0.1)"
                      strokeWidth="6"
                    />
                    <circle
                      cx="48"
                      cy="48"
                      r={radius}
                      fill="none"
                      stroke="url(#exportGrad)"
                      strokeWidth="6"
                      strokeLinecap="round"
                      strokeDasharray={circumference}
                      strokeDashoffset={dashOffset}
                      className="transition-all duration-150"
                    />
                    <defs>
                      <linearGradient id="exportGrad" x1="0" y1="0" x2="1" y2="1">
                        <stop offset="0%" stopColor="#06B6D4" />
                        <stop offset="100%" stopColor="#8B5CF6" />
                      </linearGradient>
                    </defs>
                  </svg>
                  <span className="absolute font-mono text-lg font-semibold tabular-nums text-zinc-100">
                    {exportProgress.percent}%
                  </span>
                </div>

                <p className="text-xs font-medium text-zinc-200">
                  {exportProgress.message}
                </p>
                <p className="mt-1 font-mono text-[11px] tabular-nums text-zinc-500">
                  Est. remaining: {exportProgress.etaSeconds.toFixed(1)}s
                </p>

                <button
                  type="button"
                  onClick={onCancelExport}
                  className="mt-5 rounded-lg border border-rose-500/35 bg-rose-500/10 px-4 py-2 text-xs font-medium text-rose-300 transition-colors hover:bg-rose-500/20"
                >
                  Cancel Export
                </button>
              </div>
            ) : exportResult ? (
              <div className="space-y-3.5" data-testid="export-complete-view">
                <div className="flex items-center justify-between gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
                  <div className="flex min-w-0 items-center gap-2">
                    <Check className="h-4 w-4 shrink-0" />
                    <span className="truncate font-medium">
                      Ready · {exportResult.filename}
                    </span>
                  </div>
                  {sizeMb && (
                    <span className="shrink-0 font-mono text-[11px] tabular-nums text-emerald-200/90">
                      {sizeMb} MB
                    </span>
                  )}
                </div>

                {/* Exact Output Stats Verification Badge */}
                <div
                  data-testid="export-stats-line"
                  className="rounded-lg border border-white/10 bg-zinc-950/80 px-3 py-2 text-center font-mono text-[11px] tabular-nums text-cyan-200"
                >
                  {exportResult.width}×{exportResult.height} • {exportResult.fps}
                  fps • {exportResult.codecLabel}
                  {sizeMb ? ` • ${sizeMb} MB` : ''}
                </div>

                {/* Working Preview Player for Completed Export */}
                <div className="overflow-hidden rounded-xl border border-white/10 bg-black">
                  <video
                    key={exportResult.previewUrl}
                    src={exportResult.previewUrl}
                    controls
                    playsInline
                    preload="metadata"
                    data-testid="export-preview-player"
                    className="mx-auto max-h-52 w-full bg-black object-contain"
                  />
                </div>

                <div className="flex gap-2">
                  <motion.button
                    whileTap={{ scale: 0.98 }}
                    type="button"
                    onClick={onDownloadResult}
                    data-testid="download-reel-btn"
                    className="flex h-10 flex-1 items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-cyan-500 to-violet-500 text-xs font-semibold text-zinc-950 transition-opacity hover:opacity-95"
                  >
                    <Download className="h-4 w-4" />
                    Download {outputRatio === '9:16' ? 'Reel' : `${outputRatio} Video`}
                  </motion.button>

                  <button
                    type="button"
                    onClick={onClearExportResult}
                    data-testid="render-again-btn"
                    className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg border border-white/10 bg-zinc-950 px-3.5 text-xs font-medium text-zinc-200 transition-colors hover:border-white/20 hover:bg-zinc-800"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Render Again
                  </button>
                </div>

                {/* Secondary Actions */}
                <div className="grid grid-cols-2 gap-2 border-t border-white/10 pt-3">
                  <button
                    type="button"
                    disabled={!hasCaptions}
                    onClick={onDownloadSrt}
                    className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-white/10 bg-zinc-950 text-xs font-medium text-zinc-200 transition-colors hover:border-white/20 hover:bg-zinc-800 disabled:opacity-40"
                  >
                    <FileText className="h-3.5 w-3.5 text-cyan-400" />
                    Download .SRT
                  </button>

                  <button
                    type="button"
                    disabled={!hasCaptions}
                    onClick={handleCopy}
                    className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-white/10 bg-zinc-950 text-xs font-medium text-zinc-200 transition-colors hover:border-white/20 hover:bg-zinc-800 disabled:opacity-40"
                  >
                    {copied ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-400" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5 text-violet-400" />
                        Copy Transcript
                      </>
                    )}
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                {/* Quality & FPS Presets (never secretly downgraded on mobile) */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-zinc-300">
                      Resolution &amp; Frame Rate
                    </span>
                    <span className="font-mono text-[10px] text-cyan-300">
                      H.264 MP4 · 192 kbps AAC
                    </span>
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {EXPORT_QUALITY_ORDER.map((presetId) => {
                      const preset = EXPORT_QUALITY_PRESETS[presetId];
                      const dims = getExportDimensions(outputRatio, presetId);
                      const selected = quality === presetId;
                      return (
                        <button
                          key={presetId}
                          type="button"
                          onClick={() => setQuality(presetId)}
                          aria-pressed={selected}
                          data-testid={`export-quality-${presetId}`}
                          className={`rounded-lg border px-3 py-2 text-left transition-colors ${
                            selected
                              ? 'border-cyan-500/50 bg-cyan-500/12 text-zinc-100'
                              : 'border-white/10 bg-zinc-950/60 text-zinc-400 hover:border-white/20'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1 text-xs font-semibold">
                            <span className="truncate">{preset.title}</span>
                            {preset.badge && (
                              <span
                                className={`shrink-0 rounded px-1.5 py-0.5 text-[9px] font-semibold uppercase ${
                                  presetId === '1440p_30'
                                    ? 'bg-violet-500/20 text-violet-200'
                                    : 'bg-cyan-500/15 text-cyan-300'
                                }`}
                              >
                                {preset.badge}
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 font-mono text-[10px] tabular-nums text-zinc-400">
                            {dims.w}×{dims.h} · {preset.bitrateMbps} Mbps
                          </div>
                          <div className="mt-0.5 text-[10px] text-zinc-500">
                            {preset.hint}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Visual Grade Toggle: Original vs HD Clarity & Color Pop */}
                <div className="space-y-1.5">
                  <span className="text-xs font-medium text-zinc-300">
                    Visual Clarity Grade
                  </span>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => onHdClarityChange(false)}
                      aria-pressed={!hdClarity}
                      data-testid="clarity-original-btn"
                      className={`rounded-lg border px-3 py-2 text-left transition-colors ${
                        !hdClarity
                          ? 'border-cyan-500/50 bg-cyan-500/12 text-zinc-100'
                          : 'border-white/10 bg-zinc-950/60 text-zinc-400 hover:border-white/20'
                      }`}
                    >
                      <div className="text-xs font-semibold">Original</div>
                      <div className="mt-0.5 text-[10px] text-zinc-500">
                        Untouched pixels
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => onHdClarityChange(true)}
                      aria-pressed={hdClarity}
                      data-testid="clarity-boost-btn"
                      className={`rounded-lg border px-3 py-2 text-left transition-colors ${
                        hdClarity
                          ? 'border-cyan-500/50 bg-cyan-500/12 text-zinc-100'
                          : 'border-white/10 bg-zinc-950/60 text-zinc-400 hover:border-white/20'
                      }`}
                    >
                      <div className="flex items-center gap-1 text-xs font-semibold">
                        <Sparkles className="h-3 w-3 text-cyan-400" />
                        HD Clarity &amp; Pop
                      </div>
                      <div className="mt-0.5 text-[10px] text-zinc-500">
                        Crisp contrast + color
                      </div>
                    </button>
                  </div>
                </div>

                {/* Cleaned Vocal Audio Option (Off by default) */}
                <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-white/10 bg-zinc-950/60 p-3">
                  <input
                    type="checkbox"
                    checked={useCleanedVocalAudio}
                    disabled={!hasCleanedAudio}
                    onChange={(e) => setUseCleanedVocalAudio(e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded border-white/20 bg-zinc-900 accent-cyan-500"
                  />
                  <div className="text-xs">
                    <span className="font-medium text-zinc-200">
                      Export with Cleaned Vocal Audio
                    </span>
                    <p className="mt-0.5 text-[11px] text-zinc-500">
                      {hasCleanedAudio
                        ? 'Replaces original audio with the vocal-isolated DSP track.'
                        : 'Off by default to keep original 48kHz stereo audio. Run AI Captions first to enable.'}
                    </p>
                  </div>
                </label>

                {exportError && (
                  <p role="alert" className="text-xs text-rose-400">
                    {exportError}
                  </p>
                )}

                <motion.button
                  whileTap={{ scale: 0.98 }}
                  type="button"
                  onClick={() =>
                    onStartExport({
                      quality,
                      useCleanedVocalAudio,
                      hdClarity,
                    })
                  }
                  data-testid="render-export-btn"
                  className="flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-cyan-500 to-violet-500 text-xs font-semibold text-zinc-950 transition-opacity hover:opacity-95"
                >
                  <Download className="h-4 w-4" />
                  Render {activePreset.shortTitle} {outputRatio} MP4
                </motion.button>

                {/* 1-Click Secondary Actions: Download .SRT + Copy Transcript */}
                <div className="grid grid-cols-2 gap-2 border-t border-white/10 pt-3.5">
                  <button
                    type="button"
                    disabled={!hasCaptions}
                    onClick={onDownloadSrt}
                    className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-white/10 bg-zinc-950 text-xs font-medium text-zinc-200 transition-colors hover:border-white/20 hover:bg-zinc-800 disabled:opacity-40"
                  >
                    <FileText className="h-3.5 w-3.5 text-cyan-400" />
                    Download .SRT
                  </button>

                  <button
                    type="button"
                    disabled={!hasCaptions}
                    onClick={handleCopy}
                    className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-white/10 bg-zinc-950 text-xs font-medium text-zinc-200 transition-colors hover:border-white/20 hover:bg-zinc-800 disabled:opacity-40"
                  >
                    {copied ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-400" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5 text-violet-400" />
                        Copy Transcript
                      </>
                    )}
                  </button>
                </div>
              </div>
            )}
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};
